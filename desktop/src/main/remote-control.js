"use strict";

const { randomUUID } = require("node:crypto");
const { EventEmitter } = require("node:events");

/** Commands that read or change the keychain or macOS privacy grants: answered on this Mac only, never from another device. */
const MAC_ONLY = [
  /\bsecurity\s+(?:find|dump|export|delete|add|import|set|unlock)-/,
  /\btccutil\b/,
];

/** Whether a command waiting for approval may be answered from another device. */
function answerableRemotely(command) {
  return typeof command === "string" && !MAC_ONLY.some((pattern) => pattern.test(command));
}

const DEVICE_KINDS = ["session", "channel", "api_key", "sky"];
const ID = /^dctl_[A-Za-z0-9_-]{1,200}$/;
/** How long Claude Code waits on a command's question before it denies the command (the PreToolUse hook's timeout). */
const PROMPT_LIFETIME_MS = 600_000;

/**
 * The open prompts as the relay takes them: only prompts of chats this Mac syncs (`sessionFor(chatId)` names the synced
 * copy, sess_…), with the moment the command is denied anyway. Nothing while control from other devices is off.
 */
function promptReport({ enabled, prompts, sessionFor }) {
  if (!enabled) return [];
  return prompts.flatMap((prompt) => {
    const sessionId = sessionFor(prompt.chatId);
    if (!sessionId) return [];
    return [{ prompt_id: prompt.id, session_id: sessionId, command: prompt.command.slice(0, 4000), deadline_at: new Date(Date.parse(prompt.openedAt) + PROMPT_LIFETIME_MS).toISOString(), answerable_remotely: prompt.remote }];
  });
}
function chatReport({ enabled, chats, sessionFor, running, limitFor = () => null, pressure = null }) {
  const listed = chats.flatMap((chat) => {
    const sessionId = sessionFor(chat);
    if (!sessionId) return [];
    const limit = limitFor(chat.chatId);
    return [{ session_id: sessionId, run: running(chat.chatId) ? "running" : "idle", ...(limit ? { limit } : {}) }];
  });
  return { phone_control: enabled, channel_controllers: true, chats: listed.slice(0, 500), ...(pressure ? { pressure } : {}) };
}

/** A plan limit as the relay stores it: `planLevel`'s reading with its reset time as an ISO date, or null when absent. */
function limitReport(plan) {
  if (!plan) return null;
  const at = plan.resetsAt ? new Date(typeof plan.resetsAt === "number" && plan.resetsAt < 1e12 ? plan.resetsAt * 1000 : plan.resetsAt) : null;
  return { level: plan.level, window: plan.window ?? null, utilization: plan.utilization ?? null, resets_at: at && !Number.isNaN(at.getTime()) ? at.toISOString() : null };
}

const RECEIPT_TEXT = {
  stopped: ({ label }) => `Stopped from ${label}`,
  taken_back: () => "Stopped: this Mac took too long to pick it up",
  allowed: ({ label, command }) => `Allowed from ${label}: ${command}`,
  denied: ({ label, command }) => `Denied from ${label}: ${command}`,
};

function receiptRows({ kind, label: who, command = "", at }) {
  const text = RECEIPT_TEXT[kind]?.({ label: label(who), command: command.length > 200 ? `${command.slice(0, 199)}…` : command });
  return text ? [{ type: "agentsky.remote_receipt", id: `remote-control:${kind}:${at}`, kind, controller: label(who), text, at }] : [];
}
const label = (value) => (typeof value === "string" && value.trim() ? value.trim().slice(0, 80) : "A device");

/**
 * The devices the person allowed, on this Mac, to control its local agents from elsewhere, and the permission prompts
 * those devices may answer. Kept in the settings store as `remoteControl: { enabled, controllers: [{ id, label, kind,
 * addedAt, lastUsedAt, canApprove }] }`; off and empty by default. A control naming a device this Mac never allowed
 * is refused here whatever the platform says. A phone or browser may answer permission prompts; an API key only when
 * the person ticked "Can also approve commands" on its pairing card; Sky (kind `sky`, the person's cloud orchestrator,
 * which starts and stops chats here) never. Emits "changed" whenever the list, the switch or
 * the open prompts change, and "allowed" (`{ label, command }`) when a device allows a command.
 */
class RemoteControl extends EventEmitter {
  /**
   * @param {{ settings: { read(): object, write(patch: object): void }, askPerson: (ask: { label: string, code: string, kind: string, enabled: boolean }) => Promise<boolean | { allowed: boolean, canApprove?: boolean }> }} options
   */
  constructor({ settings, askPerson }) {
    super();
    this.settings = settings;
    this.askPerson = askPerson;
    this.prompts = new Map();
    this.asking = new Map();
  }

  /** `{ enabled, controllers }` as the person sees it in Settings. */
  state() {
    const stored = this.settings.read().remoteControl ?? {};
    const controllers = Array.isArray(stored.controllers) ? stored.controllers.filter((entry) => entry && ID.test(entry.id)) : [];
    return { enabled: stored.enabled === true, controllers };
  }

  /** Turns control from other devices on or off; off refuses every control but keeps the list. */
  setEnabled(enabled) {
    this._save({ ...this.state(), enabled: enabled === true });
  }

  /** Whether a relayed control from this device may act now. */
  allows(controllerId) {
    const { enabled, controllers } = this.state();
    return enabled && controllers.some((entry) => entry.id === controllerId);
  }

  /** Records that a device just used its pairing. */
  touch(controllerId) {
    const current = this.state();
    this._save({ ...current, controllers: current.controllers.map((entry) => entry.id === controllerId ? { ...entry, lastUsedAt: new Date().toISOString() } : entry) });
  }

  /**
   * A device asks to control this Mac: the person answers on this Mac, with the code the device shows. Allow also turns
   * control on. Answers `{ accepted: true }` or `{ accepted: false, reason: "denied" }`; one ask is asked once.
   */
  async pair({ controllerId, label: name, code, kind }) {
    if (!ID.test(String(controllerId ?? "")) || !/^\d{6}$/.test(String(code ?? ""))) return { accepted: false, reason: "invalid_request" };
    if (this.allows(controllerId)) return { accepted: true };
    if (this.asking.has(controllerId)) return this.asking.get(controllerId);
    const asked = (async () => {
      const deviceKind = DEVICE_KINDS.includes(kind) ? kind : "session";
      const answer = await this.askPerson({ label: label(name), code, kind: deviceKind, enabled: this.state().enabled }).catch(() => false);
      const allowed = answer === true || answer?.allowed === true;
      if (!allowed) return { accepted: false, reason: "denied" };
      const current = this.state();
      const entry = { id: controllerId, label: label(name), kind: deviceKind, addedAt: new Date().toISOString(), lastUsedAt: null, canApprove: deviceKind === "session" || ((deviceKind === "api_key" || deviceKind === "channel") && answer?.canApprove === true) };
      this._save({ enabled: true, controllers: [...current.controllers.filter((existing) => existing.id !== controllerId), entry] });
      return { accepted: true };
    })();
    this.asking.set(controllerId, asked);
    try {
      return await asked;
    } finally {
      this.asking.delete(controllerId);
    }
  }

  /** Forgets a device, from this Mac's Settings or because it was removed elsewhere. */
  forget(controllerId) {
    const current = this.state();
    if (!current.controllers.some((entry) => entry.id === controllerId)) return false;
    this._save({ ...current, controllers: current.controllers.filter((entry) => entry.id !== controllerId) });
    return true;
  }

  /**
   * A command in chat `chatId` waits for the person. Returns `{ id, answered, answeredHere, close }`: `answered`
   * resolves with true or false when a paired device answers first, `answeredHere` when the person answers the chat's
   * Ask card on this Mac (`answerHere`), and `close()` ends the prompt once it was answered anywhere. `reaches` names
   * what the command can do beyond its folder; `undoable` is false for a command that deletes or overwrites; `mode` is
   * the chat's permission mode ("bypass", "auto" or "manual"), which the card names.
   */
  openPrompt({ chatId, command, reaches = null, undoable = true, mode = null }) {
    const id = `prm_${randomUUID()}`;
    let resolve;
    let resolveHere;
    const answered = new Promise((done) => { resolve = done; });
    const answeredHere = new Promise((done) => { resolveHere = done; });
    const prompt = { id, chatId, command: String(command ?? ""), remote: answerableRemotely(command), reaches: Array.isArray(reaches) && reaches.length ? [...reaches] : null, undoable: undoable !== false, mode: ["bypass", "auto", "manual"].includes(mode) ? mode : null, openedAt: new Date().toISOString(), resolve, resolveHere };
    this.prompts.set(id, prompt);
    this.emit("changed");
    return { id, answered, answeredHere, close: () => { if (this.prompts.delete(id)) this.emit("changed"); } };
  }

  /** The prompts waiting now, for the chat they belong to: `[{ id, chatId, command, remote, reaches, undoable, mode, openedAt }]`. */
  openPrompts() {
    return [...this.prompts.values()].map(({ resolve: _resolve, resolveHere: _resolveHere, ...prompt }) => prompt);
  }

  /**
   * The person answers a waiting prompt of chat `chatId` from that chat's Ask card on this Mac. Resolves the prompt's
   * `answeredHere`, so the asker verifies an Allow exactly as after its dialog. The first answer wins; later ones are refused.
   */
  answerHere({ promptId, decision, chatId }) {
    const prompt = this.prompts.get(promptId);
    if (!prompt || prompt.chatId !== chatId) return { accepted: false, reason: "prompt_gone" };
    if (decision !== "allow" && decision !== "deny") return { accepted: false, reason: "invalid_request" };
    this.prompts.delete(promptId);
    prompt.resolveHere(decision === "allow");
    this.emit("changed");
    return { accepted: true };
  }

  /** A paired device answers a waiting prompt of chat `chatId`. The first answer wins; later ones are refused. */
  answerPrompt({ promptId, decision, controllerId, chatId }) {
    if (!this.allows(controllerId)) return { accepted: false, reason: "controller_not_paired" };
    const prompt = this.prompts.get(promptId);
    if (!prompt || prompt.chatId !== chatId) return { accepted: false, reason: "prompt_gone" };
    if (!prompt.remote) return { accepted: false, reason: "mac_only" };
    if (decision !== "allow" && decision !== "deny") return { accepted: false, reason: "invalid_request" };
    const device = this.state().controllers.find((entry) => entry.id === controllerId);
    if (device.kind === "sky" || ((device.kind === "api_key" || device.kind === "channel") && device.canApprove !== true)) return { accepted: false, reason: "not_allowed_to_approve" };
    this.prompts.delete(promptId);
    prompt.resolve(decision === "allow");
    this.touch(controllerId);
    if (decision === "allow") this.emit("allowed", { label: device.label, command: prompt.command });
    this.emit("answered", { label: device.label, command: prompt.command, chatId: prompt.chatId, decision });
    this.emit("changed");
    return { accepted: true };
  }

  _save(value) {
    this.settings.write({ remoteControl: value });
    this.emit("changed");
  }
}

module.exports = { RemoteControl, answerableRemotely, promptReport, chatReport, limitReport, receiptRows };

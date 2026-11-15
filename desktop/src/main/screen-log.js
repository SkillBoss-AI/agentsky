"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");

const DIR_NAME = "computer-use";
const SHOTS = "shots";
const MASKED = "[typed text omitted from the record]";
const ROW_TOOL = "computer_use";
const TYPING_TOOLS = /(^|__)(type_text|set_value)$/;
const ENDED_BY = {
  stopped: "Stopped by you (Stop)",
  escape: "Stopped by you (Esc)",
  off: "Stopped: computer use was turned off",
  closed: "Ended with the turn",
  revoked: "Ended: the chat or AgentSky ended it",
};
const ANSWERS = {
  allow: (app) => `You allowed ${app} for this task`,
  always: (app) => `You always allow ${app} now`,
  "always-allowed": (app) => `${app} is always allowed`,
  cancel: (app) => `You did not allow ${app}`,
};

function dayOf(at) {
  return new Date(at).toISOString().slice(0, 10);
}

/** Append-only computer-use metadata and screenshot thumbnails, kept until explicitly removed. */
class ScreenLog {
  constructor({ dataDir, now = Date.now }) {
    this.dir = path.join(dataDir, DIR_NAME);
    this.now = now;
  }

  ensure() {
    fs.mkdirSync(path.join(this.dir, SHOTS), { recursive: true, mode: 0o700 });
  }

  /** Records one entry (`{ at, reach, chatId, kind, … }`); a screenshot's `thumbnail.jpeg` is saved beside it and named. */
  write(entry) {
    try {
      this.ensure();
      const { secret, screenshot, ...rest } = entry ?? {};
      // Never persist typed secrets or their hashes.
      const line = { at: this.now(), ...rest };
      if (TYPING_TOOLS.test(String(line.tool ?? "")) && line.args !== undefined) line.args = this.maskArgs(line.args);
      if (screenshot) {
        const { thumbnail, ...size } = screenshot;
        let file = null;
        if (thumbnail?.jpeg) {
          file = `${dayOf(line.at)}-${randomUUID()}.jpg`;
          fs.writeFileSync(path.join(this.dir, SHOTS, file), thumbnail.jpeg, { mode: 0o600 });
        }
        line.screenshot = { ...size, ...(file ? { thumbnail: `${SHOTS}/${file}` } : {}) };
      }
      fs.appendFileSync(path.join(this.dir, `${dayOf(line.at)}.jsonl`), `${JSON.stringify(line)}\n`, { mode: 0o600 });
      return line;
    } catch {
      return null;
    }
  }

  /** Every entry recorded on the given day (`YYYY-MM-DD`, today by default), oldest first; `chatId` keeps one chat's. */
  read({ day = dayOf(this.now()), chatId = null } = {}) {
    let text = "";
    try { text = fs.readFileSync(path.join(this.dir, `${day}.jsonl`), "utf8"); } catch { return []; }
    return text.split("\n").filter(Boolean).flatMap((line) => {
      try { return [JSON.parse(line)]; } catch { return []; }
    }).filter((entry) => chatId === null || entry.chatId === chatId);
  }

  maskArgs(args) {
    if (typeof args === "string") {
      try {
        const parsed = JSON.parse(args);
        const masked = this.maskArgs(parsed);
        return masked === parsed ? args : JSON.stringify(masked);
      } catch {
        return MASKED;
      }
    }
    if (args == null) return args;
    // These events are persisted before MCP validates their arguments. Invalid
    // shapes may still carry typed content; omit the whole payload instead.
    const plain = typeof args === "object" && !Array.isArray(args)
      && (Object.getPrototypeOf(args) === Object.prototype || Object.getPrototypeOf(args) === null);
    if (!plain) return MASKED;
    const valid = {
      app: (value) => typeof value === "string",
      element_index: (value) => Number.isInteger(value) && value >= 0,
      length: (value) => Number.isInteger(value) && value >= 0,
      text: (value) => typeof value === "string",
      value: (value) => typeof value === "string" || typeof value === "boolean" || (typeof value === "number" && Number.isFinite(value)),
    };
    if (Object.entries(args).some(([key, value]) => !Object.hasOwn(valid, key) || !valid[key](value))) return MASKED;
    // Tool events precede execution and focus can change via Tab or coordinates.
    const hidden = ["text", "value"].filter((key) => typeof args[key] === "string");
    return hidden.length ? { ...args, ...Object.fromEntries(hidden.map((key) => [key, MASKED])) } : args;
  }

  /**
   * Message parts with all typed strings omitted before display or mirror upload.
   */
  maskParts(parts) {
    if (!Array.isArray(parts)) return parts;
    return parts.map((part) => this.maskPart(part));
  }

  maskPart(part) {
    if (!part || typeof part !== "object" || !TYPING_TOOLS.test(String(part.tool_name ?? part.name ?? ""))) return part;
    const args = this.maskArgs(part.args ?? part.input);
    if (args === (part.args ?? part.input)) return part;
    return part.args !== undefined ? { ...part, args } : { ...part, input: args };
  }

  /** A local chat event with any password typed through computer use hidden. */
  maskEvent(event) {
    if ((event?.type === "agent.tool_use" || event?.type === "agent.tool_result") && event.part) {
      const part = this.maskPart(event.part);
      return part === event.part ? event : { ...event, part };
    }
    return event;
  }
}

/**
 * The compact tool rows a local chat shows for what happened on this Mac's
 * side of computer use, which the agent's own transcript does not hold: the
 * person's answer to the first-use question, and the end of the reach with who
 * ended it. Answers `[]` for anything else.
 */
function chatRowsOf(entry) {
  const text = entry?.kind === "approval" ? ANSWERS[entry.answer]?.(entry.app ?? "the app")
    : entry?.kind === "end" ? ENDED_BY[entry.reason] ?? ENDED_BY.revoked
      : null;
  if (!text) return [];
  const callId = `computer-use:${entry.reach}:${entry.at}:${entry.kind}`;
  const args = entry.kind === "approval" ? { event: "app_approval", app: entry.app, answer: entry.answer } : { event: "end", reason: entry.reason };
  const failed = entry.kind === "approval" && entry.answer === "cancel";
  return [
    { type: "agent.tool_use", id: `tool:${callId}`, part: { call_id: callId, tool_name: ROW_TOOL, args, done: true } },
    { type: "agent.tool_result", id: `toolr:${callId}`, part: { call_id: callId, tool_name: ROW_TOOL, args: null, done: true, result: text, status: failed ? "error" : "ok" } },
  ];
}

module.exports = { ScreenLog, chatRowsOf, MASKED };

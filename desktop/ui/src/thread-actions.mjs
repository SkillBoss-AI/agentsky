import { html, useEffect, useRef, useState } from "htm/preact/standalone";
import { t } from "./i18n.mjs";
import * as bridge from "./bridge.mjs";
import { AgentModelChoice, Choice, EngineChoice } from "./engine-choice.mjs";
import { Icon, Spinner } from "./icons.mjs";
import { Avatar, ConfirmDialog, StatePanel, Tabs } from "./parts.mjs";
import { VoteBar } from "./comparison.mjs";
import { watchSavedAgents, withSavedAgents } from "./my-agents.mjs";
import { emptyThread, mergeHistory } from "./thread.mjs";
import { carriedTurns, forkTarget, macCanContinue } from "./fork-model.mjs";
import { AssignSheet } from "./thread-people.mjs";
import { DEAD_THREAD_COPY } from "./web-app-copy.mjs";
import { archiveHidesChat } from "./rail-scope.mjs";
import { linkUnavailable } from "../../src/shared/link-places.cjs";

const WORKSPACE_KEY = "agentsky:team-workspace";

const GLYPHS = {
  more: "M6 12h.01M12 12h.01M18 12h.01",
  pin: "M9 4h6l-1 6 3 3H7l3-3zM12 13v7",
  hand: "M8 12V6a1.500 1.500 0 0 1 3 0v5V4.500a1.500 1.500 0 0 1 3 0V11V6a1.500 1.500 0 0 1 3 0v8a6 6 0 0 1-6 6h-.500A5.500 5.500 0 0 1 6 17l-2-3.500a1.400 1.400 0 0 1 2.400-1.400z",
};

/** A small line drawing used by thread rows and menus: `more`, `pin` or `hand`. */
export function Glyph({ name, size = 14, filled = false }) {
  return html`<svg class="glyph" width=${size} height=${size} viewBox="0 0 24 24" fill=${filled ? "currentColor" : "none"} stroke="currentColor" stroke-width=${name === "more" ? 2.6 : 1.7} stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d=${GLYPHS[name]} /></svg>`;
}

let host = { refresh() {}, leave() {}, adopt() {}, selected: () => null };
const listeners = new Set();
const renameListeners = new Set();
const sendModes = new Map();
let compared = [];
const compareListeners = new Set();

const stub = (fields) => ({ title: t("New chat"), agentType: "", llm: "", agentCount: 1, updatedAt: new Date().toISOString(), working: false, statusLine: null, sessionId: null, pinned: false, archived: false, attention: null, agents: [], ...fields });

let workspace = (() => {
  if (bridge.bootstrap && typeof bridge.bootstrap.workspace === "string") return bridge.bootstrap.workspace;
  try { return localStorage.getItem(WORKSPACE_KEY) ?? ""; } catch { return ""; }
})();
const workspaceListeners = new Set();
const sharedOpenListeners = new Set();
void bridge.threads.selectWorkspace({ slug: workspace }).catch(() => {});

/** The slug of the workspace this Mac is working in, or "" for the person's default one. */
export function currentWorkspace() {
  return workspace;
}

/** Switches the workspace this Mac works in ("" for the default one); it is kept on this Mac, new chats start
 *  there, and every other request the app makes acts there. */
export function chooseWorkspace(slug) {
  workspace = slug || "";
  const selected = bridge.threads.selectWorkspace({ slug: workspace });
  selected.catch(() => {});
  try {
    if (workspace) localStorage.setItem(WORKSPACE_KEY, workspace);
    else localStorage.removeItem(WORKSPACE_KEY);
  } catch {}
  workspaceListeners.forEach((listener) => listener(workspace));
  return selected;
}

/** Calls `listener(slug)` when the workspace is switched; returns the function that stops it. */
export function onWorkspaceChanged(listener) {
  workspaceListeners.add(listener);
  return () => workspaceListeners.delete(listener);
}

/** The workspace a new chat starts in, as the start call takes it; nothing for the default one. */
export function startWorkspace() {
  return workspace ? { workspace } : {};
}

/**
 * Opens a thread someone else started (a teammate's, or one shared to read)
 * in the app. A member gets a chat of their own on that conversation; a
 * reader gets it read-only.
 */
export async function openTeamThread(thread) {
  const owner = host;
  const workspace = currentWorkspace();
  let changed = false;
  let auth = null;
  const stop = onWorkspaceChanged(() => { changed = true; });
  const stopAuth = bridge.on("auth:changed", (next) => { if (!auth || next.generation !== auth.generation) changed = true; });
  const sameScope = () => !changed && owner === host && workspace === currentWorkspace();
  const current = async () => {
    if (!sameScope() || !auth?.signedIn) return false;
    const next = await bridge.auth.state().catch(() => null);
    return sameScope() && next?.signedIn === true && next.generation === auth.generation;
  };
  try {
    auth = await bridge.auth.state();
    if (!sameScope() || !auth.signedIn) return;
    const opened = await bridge.threads.openTeam({ sessionId: thread.sessionId ?? thread.id });
    if (!await current()) return;
    owner.adopt(stub({ ...(opened.readOnly
      ? { id: opened.id, title: opened.title ?? thread.title, agentType: opened.agentType ?? thread.agentType ?? "", sessionId: opened.sessionId, readOnly: true, sharedBy: opened.owner, sharedFrom: opened.workspace }
      : { id: opened.id, title: thread.title, agentType: thread.agentType ?? "", columnId: opened.columnId, sessionId: opened.sessionId }),
      ...(thread.messageId && thread.callId ? { requestTarget: { sessionId: thread.sessionId, messageId: thread.messageId, callId: thread.callId } } : {}),
    }));
    if (opened.readOnly) sharedOpenListeners.forEach((listener) => listener(opened.sessionId));
    else owner.refresh();
    announce({ id: opened.id, command: "opened" });
  } catch (cause) {
    if (!await current()) return;
    if (cause?.code === "not_found") await unavailableChat(auth?.email ?? null);
    else await failed("AgentSky could not open this chat")(cause);
  } finally { stop(); stopAuth(); }
}

const forkListeners = new Set();
const addListeners = new Set();
const assignListeners = new Set();
const continueHereListeners = new Set();

/** Calls `listener(chat)` when a cloud chat should continue on this Mac; returns the function that stops it. */
export function requestContinueHere(chat) {
  continueHereListeners.forEach((listener) => listener(chat));
}

export function onContinueHereRequested(listener) {
  continueHereListeners.add(listener);
  return () => continueHereListeners.delete(listener);
}

// Per-source-chat fork state: { pending: bool, failed: string|null }
const forkStateMap = new Map();
const forkStateWatchers = new Set();

function setForkState(chatId, state) {
  if (state === null) forkStateMap.delete(chatId);
  else forkStateMap.set(chatId, state);
  for (const watcher of forkStateWatchers) watcher();
}

/** Returns the fork state `{ pending, failed }` for the given chat, or null when no fork is in-flight. */
export function useForkState(chatId) {
  const [, redraw] = useState(0);
  useEffect(() => {
    const watcher = () => redraw((count) => count + 1);
    forkStateWatchers.add(watcher);
    return () => forkStateWatchers.delete(watcher);
  }, []);
  return forkStateMap.get(chatId) ?? null;
}

/** Clears the fork state for `chatId`, e.g. when the person dismisses the failure notice. */
export function clearForkState(chatId) {
  setForkState(chatId, null);
}

/**
 * Continues a chat's conversation in a new chat. `target`
 * (`{ agentType, llm, reasoningEffort? }` or `{ agentId, llm? }`) puts it on
 * another agent or model, and `messageId` stops the carried conversation at
 * that message; with neither it is the same agent and the whole conversation.
 * Resolves to the new chat's id, or null when it could not be made.
 * While the fork is in-flight, sets a `{ pending: true }` state readable via
 * `useForkState(chat.id)`. On failure sets `{ failed: message }` instead of
 * showing a modal alert.
 */
export async function forkThread(chat, { target, messageId } = {}) {
  setForkState(chat.id, { pending: true, failed: null });
  try {
    const forked = await bridge.threads.fork({ id: chat.id, columnId: chat.columnId, ...(target ? { target } : {}), ...(messageId ? { messageId } : {}) });
    setForkState(chat.id, null);
    host.adopt(stub({ id: forked.id, title: t("Forked from “{title}”", { title: chat.title }), agentType: target?.agentType ?? chat.agentType, llm: target?.llm ?? chat.llm }));
    announce({ id: chat.id, command: "fork" });
    host.refresh();
    return forked.id;
  } catch (cause) {
    setForkState(chat.id, { pending: false, failed: cause?.message ?? String(cause) });
    return null;
  }
}

/** Asks where the chat continues (agent and model, or this Mac), then continues it there; `messageId` continues from that message instead of the end. */
export function forkFromMessage(chat, messageId = null) {
  forkListeners.forEach((listener) => listener({ chat, messageId }));
}

/** Connects thread actions to the window: refresh, leave, adopt, the selected chat and the current list filter (Active by default). */
export function bindThreadHost(next) {
  host = next;
  return () => { if (host === next) host = { refresh() {}, leave() {}, adopt() {}, selected: () => null }; };
}

/** Calls `listener(change)` after a thread was organized (`{ id, command }`); returns the function that stops it. */
export function onThreadsChanged(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Calls `listener(sessionId)` when a thread shared with the person was opened, so its row stops being unread; returns the function that stops it. */
export function onSharedThreadOpened(listener) {
  sharedOpenListeners.add(listener);
  return () => sharedOpenListeners.delete(listener);
}

/** Calls `listener(id)` when a thread's name should become editable in the list; returns the function that stops it. */
export function onRenameRequested(listener) {
  renameListeners.add(listener);
  return () => renameListeners.delete(listener);
}

const announce = (change) => listeners.forEach((listener) => listener(change));

/**
 * What a thread's row says about it, as the web rail does: a question waiting
 * on the reader outranks running work, which outranks a result not yet opened.
 * The open chat never reads as unopened.
 */
export function attentionOf(chat, { working = false, unread = false, current = false } = {}) {
  if (chat.archived) return null;
  if (chat.attention === "needs_you") return chat.failed === true ? "failed" : "needs_you";
  if (working || chat.attention === "working") return "working";
  if (!current && (unread || chat.attention === "done")) return "done";
  return null;
}

/** Tells the reader of a chat link they cannot see so, in the words the web shows for the same link. */
export function unavailableChat(email) {
  const words = linkUnavailable("chat");
  return bridge.threads.alert({ title: t(words.title), message: t(words.body, { account: email ?? t("this account") }) }).catch(() => {});
}

const failed = (title) => (cause) => bridge.threads.alert({ title, message: cause?.message ?? String(cause) }).catch(() => {});

/** Leaves the selected chat for New chat only when its new archived state hides it under the current rail filter. */
export function leaveIfArchiveHidden(id, archived) {
  if (host.selected() === id && archiveHidesChat(host.filter?.() ?? "active", archived)) host.leave();
}

/** Carries out one command of a thread's menu or row (`pin`, `unpin`, `continue`, `add-agent`, `rename`, `assign`, `unread`, `archive`, `unarchive`, `deleted`). */
export async function performCommand(chat, command) {
  const id = chat.id;
  try {
    if (command === "open-window") {
      await bridge.app.openWindow({ view: chat.local ? "local" : "chat", id });
      return;
    }
    if (command === "rename") {
      renameListeners.forEach((listener) => listener(id));
      return;
    }
    if (command === "pin" || command === "unpin") await bridge.threads.update({ id, pinned: command === "pin" });
    else if (command === "unread") {
      if (host.selected() === id) host.leave();
      await bridge.threads.update({ id, seen: false });
    } else if (command === "archive" || command === "unarchive") {
      const archived = command === "archive";
      await bridge.threads.update({ id, archived });
      leaveIfArchiveHidden(id, archived);
    } else if (command === "continue") {
      forkFromMessage(chat);
      return;
    } else if (command === "add-agent") {
      const mac = await bridge.thisMac.status();
      const lent = [...(mac?.browsers ?? []), ...(mac?.screens ?? []), ...(mac?.mounts ?? [])].some((reach) => reach.chatId === id && reach.state !== "ended");
      if (lent) {
        await bridge.threads.alert({ title: t("This chat is using your Mac"), message: t("Press Stop on its pill or in Settings › This Mac, then compare.") });
        return;
      }
      addListeners.forEach((listener) => listener(id));
      return;
    } else if (command === "assign") {
      if (chat.sessionId) assignListeners.forEach((listener) => listener({ sessionId: chat.sessionId }));
      return;
    }
    announce({ id, command });
    host.refresh();
  } catch (cause) {
    await failed("AgentSky could not update this chat")(cause);
  }
}

/**
 * What a chat shows when the platform says its thread or session is gone: plain
 * words and the way to put it away, never the platform's own answer. Null for
 * any other failure, which keeps its message and Try again.
 */
export function goneNotice(chatId, cause, archive = (id) => performCommand({ id }, "archive")) {
  if (cause?.code !== "not_found") return null;
  return { message: t(DEAD_THREAD_COPY.body), retry: () => archive(chatId), retryLabel: t(DEAD_THREAD_COPY.action) };
}

/** Shows a thread's native menu and carries out what was chosen. */
export async function openThreadMenu(chat) {
  const command = await bridge.threads.menu({ id: chat.id, title: chat.title, archived: chat.archived === true, assignable: Boolean(chat.sessionId) && !chat.local && !chat.readOnly }).catch(() => null);
  if (command) await performCommand(chat, command);
}

/** Saves a new name for a thread; resolves to whether it was saved. */
export async function renameThread(chat, title) {
  const next = title.trim();
  if (!next || next === chat.title) return false;
  try {
    await bridge.threads.update({ id: chat.id, title: next });
    announce({ id: chat.id, command: "renamed" });
    host.refresh();
    return true;
  } catch (cause) {
    await failed("AgentSky could not rename this chat")(cause);
    return false;
  }
}

/** A thread's name as a text field: Return or leaving the field saves, Escape keeps the old name. */
export function RenameField({ chat, onDone }) {
  const [value, setValue] = useState(chat.title);
  const field = useRef(null);
  const settled = useRef(false);
  useEffect(() => {
    field.current?.focus();
    field.current?.select();
  }, []);
  const finish = async (save) => {
    if (settled.current) return;
    settled.current = true;
    if (save) await renameThread(chat, value);
    onDone();
  };
  return html`<input ref=${field} class="rename-field" type="text" aria-label=${t("Chat name")} maxlength="120" value=${value}
    onInput=${(event) => setValue(event.target.value)}
    onClick=${(event) => event.stopPropagation()}
    onKeyDown=${(event) => {
      event.stopPropagation();
      if (event.key === "Enter") { event.preventDefault(); void finish(true); }
      if (event.key === "Escape") { event.preventDefault(); void finish(false); }
    }}
    onBlur=${() => void finish(true)} />`;
}

function TurnPreview({ chat, messageId }) {
  const [turns, setTurns] = useState(null);
  useEffect(() => {
    if (!chat.sessionId) { setTurns([]); return undefined; }
    let live = true;
    bridge.sessions.history({ id: chat.sessionId }).then(({ events, session }) => {
      if (live) setTurns(carriedTurns(mergeHistory(emptyThread(), events, session).items, messageId));
    }, () => { if (live) setTurns([]); });
    return () => { live = false; };
  }, [chat.sessionId, messageId]);
  if (turns === null) return html`<p class="quiet fork-preview"><${Spinner} /> ${t("Reading the conversation…")}</p>`;
  if (turns.length === 0) return null;
  return html`
    <ol class="fork-preview" aria-label=${t("What the fork carries")} data-fork-preview>
      ${turns.map((turn) => html`<li key=${turn.key} class=${`fork-turn is-${turn.who}`}><span class="fork-who">${turn.who === "user" ? t("You") : t("Agent")}</span><span class="fork-text">${turn.text}</span></li>`)}
    </ol>
  `;
}

function ContinueSheet({ request, onClose }) {
  const { chat, messageId } = request;
  const [engines, setEngines] = useState(null);
  const [saved, setSaved] = useState([]);
  const [agentType, setAgentType] = useState("");
  const [llm, setLlm] = useState("");
  const [effort, setEffort] = useState(null);
  const [macReady, setMacReady] = useState(false);
  const [place, setPlace] = useState("cloud");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const options = engines ? withSavedAgents(engines, saved) : null;
  const modelOf = (agent, wanted) => agent?.models.find((entry) => entry.id === wanted) ?? agent?.models.find((entry) => entry.id === agent.defaultModel) ?? agent?.models[0] ?? null;
  useEffect(() => {
    bridge.composer.options().then((list) => {
      const agent = list.find((entry) => entry.agentType === chat.agentType) ?? list[0] ?? null;
      const model = modelOf(agent, chat.llm);
      setEngines(list);
      setAgentType(agent?.agentType ?? "");
      setLlm(model?.id ?? "");
      setEffort(model?.efforts.some((entry) => entry.value === chat.reasoningEffort) ? chat.reasoningEffort : model?.defaultEffort ?? null);
    }, (cause) => setError(cause.message));
    if (!messageId) bridge.local.detect().then((detected) => setMacReady(macCanContinue(chat, detected)), () => {});
    return watchSavedAgents(setSaved);
  }, []);
  const onMac = place === "mac" && macReady;
  const agent = options?.find((entry) => entry.agentType === agentType) ?? null;
  const model = agent?.models.find((entry) => entry.id === llm) ?? null;
  const efforts = agent?.agentId ? [] : model?.efforts ?? [];
  const pickModel = (chosen) => {
    setLlm(chosen?.id ?? "");
    setEffort(chosen?.efforts.some((entry) => entry.value === effort) ? effort : chosen?.defaultEffort ?? null);
  };
  const pickAgent = (next) => {
    const chosen = options.find((entry) => entry.agentType === next);
    setAgentType(next);
    pickModel(modelOf(chosen, chosen?.agentId ? chosen.defaultModel : llm));
  };
  const submit = async () => {
    if (onMac) {
      onClose();
      continueHereListeners.forEach((listener) => listener(chat));
      return;
    }
    setBusy(true);
    await forkThread(chat, { target: forkTarget(agent, llm, efforts.length ? effort : null), ...(messageId ? { messageId } : {}) });
    onClose();
  };
  const description = onMac
    ? "The same agent continues this conversation on this Mac, with its files copied into a folder in ~/AgentSky. The cloud chat stops taking new messages."
    : `A new chat continues with the agent below and carries ${messageId ? "the conversation up to this message" : "the whole conversation"}; this chat stays as it is.`;
  return html`
    <${ConfirmDialog} title=${messageId ? t("Continue from this message") : t("Continue in…")} size="wide" busy=${busy} disabled=${!onMac && (!agentType || !llm)} error=${error}
      description=${description}
      confirmLabel=${t("Continue")} busyLabel=${html`<${Spinner} /> ${t("Continuing…")}`} confirmProps=${{ "data-fork-submit": true }} onClose=${onClose} onConfirm=${() => void submit()}>
      <div class="form" data-fork-sheet>
        ${macReady ? html`
          <div class="field"><span>${t("Where it runs")}</span>
            <${Tabs} label=${t("Where it runs")} value=${place} onChange=${setPlace} disabled=${busy}
              tabs=${[{ id: "cloud", label: t("In the cloud") }, { id: "mac", label: t("On this Mac") }]} />
          </div>
        ` : null}
        ${onMac ? null : html`
          <${TurnPreview} chat=${chat} messageId=${messageId} />
          ${options === null && !error ? html`<p class="quiet"><${Spinner} /> ${t("Loading agents…")}</p>` : null}
          ${options ? html`
            <div class="field"><span>${t("Continue with")}</span>
              <${EngineChoice} agents=${options} agent=${agent} llm=${llm} effort=${effort} disabled=${busy} showEffort=${!agent?.agentId}
                labels=${{ agent: "Continue with agent", model: "Continue with model" }}
                onAgent=${pickAgent} onModel=${(id) => pickModel(agent?.models.find((entry) => entry.id === id) ?? null)} onEffort=${setEffort} />
            </div>
          ` : null}
        `}
      </div>
    </${ConfirmDialog}>
  `;
}

/** The toolbar's button for the open chat's menu; it also hosts the sheets that ask where the chat continues
 *  (agent, model, this Mac or the cloud) and which teammate the chat is assigned to. */
export function ThreadMenuButton({ chat }) {
  const [request, setRequest] = useState(null);
  const [assigning, setAssigning] = useState(null);
  useEffect(() => {
    forkListeners.add(setRequest);
    assignListeners.add(setAssigning);
    return () => { forkListeners.delete(setRequest); assignListeners.delete(setAssigning); };
  }, []);
  if (chat.readOnly) return null;
  return html`
    <button type="button" class="ui-button" data-variant="ghost" data-size="icon-sm" aria-label=${t("Chat options")} data-tooltip=${t("More: continue, compare, rename, assign, archive")} onClick=${() => void openThreadMenu(chat)}><${Glyph} name="more" size=${16} /></button>
    ${request ? html`<${ContinueSheet} request=${request} onClose=${() => setRequest(null)} />` : null}
    ${assigning ? html`<${AssignSheet} key=${assigning.sessionId} sessionId=${assigning.sessionId} onClose=${() => setAssigning(null)} />` : null}
  `;
}

/** Marks the open chat read once the server says it holds a result not yet opened, or a run that stopped for good, so
 *  the web and this Mac agree on what is unread and a failure the person has looked at leaves Needs you. A chat that
 *  asks a question stays until it is answered. */
export function useMarkSeen(chat, refresh) {
  const id = chat?.id ?? null;
  const unseen = chat?.attention === "done" || (chat?.attention === "needs_you" && chat?.failed === true);
  useEffect(() => {
    if (!id || !unseen) return;
    bridge.threads.update({ id, seen: true }).then(refresh, () => {});
  }, [id, unseen, refresh]);
}

/** Which agents of a comparison the next message is for: nothing (all of them) or the one being shown. */
export function sendTarget(chat) {
  return sendModes.get(chat.id) === "one" && chat.columnId ? { columnIds: [chat.columnId] } : {};
}

const busy = (status) => status === "running" || status === "provisioning";

/** Makes one agent of a comparison the one the chat shows and its controls follow. */
export async function focusAgent(chat, column, onChat) {
  if (column.id === chat.columnId && column.sessionId === chat.sessionId) return;
  await bridge.threads.showColumn({ id: chat.id, columnId: column.id });
  onChat({ columnId: column.id, sessionId: column.sessionId, agentType: column.agentType, llm: column.llm, reasoningEffort: column.reasoningEffort });
}

/**
 * The agents of a thread that compares several: one segment per agent with
 * its own status (hidden when `railed`, where the seat rail beside the chat
 * lists them), a choice of whether the next message goes to all of them or only
 * the one shown, adding and removing an agent, and the comparison's vote. An
 * agent whose identity the comparison hides shows as its letter until the vote.
 */
export function AgentSwitcher({ chat, onChat, options = null, railed = false }) {
  const [statuses, setStatuses] = useState({});
  const [error, setError] = useState(null);
  const [mode, setMode] = useState(() => sendModes.get(chat.id) ?? "all");
  const [adding, setAdding] = useState(false);
  const [offered, setOffered] = useState(false);
  const [picking, setPicking] = useState(0);
  useEffect(() => {
    const listener = (id) => { if (id === chat.id) { setOffered(true); setPicking((count) => count + 1); } };
    addListeners.add(listener);
    return () => addListeners.delete(listener);
  }, [chat.id]);
  const columns = chat.columns ?? null;
  const several = (chat.agentCount ?? 0) > 1 || (columns?.length ?? 0) > 1;

  const read = () => bridge.threads.columns({ id: chat.id }).then(
    (answer) => onChat({ columns: answer.columns, columnId: answer.columnId, comparison: answer.comparison, agentCount: answer.columns.length }),
    (cause) => setError(cause.message),
  );

  useEffect(() => {
    if (!several || columns) return;
    void read();
  }, [several, columns, chat.id]);

  useEffect(() => {
    if (!columns) return undefined;
    setStatuses((known) => ({ ...known, ...Object.fromEntries(columns.map((column) => [column.sessionId, column.status])) }));
    return bridge.on("session:event", ({ sessionId, event }) => {
      if (!columns.some((column) => column.sessionId === sessionId)) return;
      if (event.type === "session.status_running") setStatuses((known) => ({ ...known, [sessionId]: "running" }));
      if (event.type === "session.status_idle") setStatuses((known) => ({ ...known, [sessionId]: "idle" }));
    });
  }, [columns]);

  const undecided = chat.comparison?.pending === true && (columns ?? []).some((column) => busy(statuses[column.sessionId] ?? column.status));
  useEffect(() => {
    if (!undecided) return undefined;
    const timer = setInterval(() => void read(), 9000);
    return () => clearInterval(timer);
  }, [undecided, chat.id]);

  if (chat.readOnly && chat.local) return null;
  if (chat.readOnly) return html`<div class="agent-switcher" data-read-only><span class="quiet">${chat.sharedBy ? t("{sharedBy} shared this chat with you to read.", { sharedBy: chat.sharedBy }) : t("This chat was shared with you to read.")}</span></div>`;
  if (!several && !offered) return null;
  if (several && !columns) return html`<div class="agent-switcher">${error ? html`<${StatePanel} kind="error" inline>${error}</${StatePanel}>` : html`<span class="quiet"><${Spinner} /> ${t("Loading agents…")}</span>`}</div>`;
  const shown = columns ? columns.find((column) => column.id === chat.columnId) ?? columns[0] : null;
  const show = (column) => focusAgent(chat, column, onChat).catch((cause) => setError(cause.message));
  const choose = (next) => {
    sendModes.set(chat.id, next);
    setMode(next);
  };
  const hidden = chat.comparison?.hidden === true;
  const add = async ({ agentType, llm }) => {
    setAdding(true);
    setError(null);
    try {
      const answer = await bridge.threads.addAgent({ id: chat.id, agentType, llm });
      onChat({ columns: answer.columns, agentCount: answer.columns.length });
      host.refresh();
    } catch (cause) {
      setError(cause.message);
    } finally {
      setAdding(false);
    }
  };
  const remove = async () => {
    try {
      const answer = await bridge.threads.removeAgent({ id: chat.id, columnId: shown.id, name: shown.name });
      if (!answer) return;
      const next = answer.columns.find((column) => column.id === answer.columnId) ?? answer.columns[0];
      onChat({ columns: answer.columns, agentCount: answer.columns.length, ...(next ? { columnId: next.id, sessionId: next.sessionId, agentType: next.agentType, llm: next.llm, reasoningEffort: next.reasoningEffort } : {}) });
      host.refresh();
    } catch (cause) {
      setError(cause.message);
    }
  };
  const addControl = options?.length && !hidden ? html`
    <${AgentModelChoice} label=${t("Add an agent to this chat")} placeholder=${adding ? t("Adding…") : t("Add agent…")} disabled=${adding} open=${picking}
      agents=${options.filter((agent) => !agent.agentId)} onPick=${(picked) => void add(picked)} />
  ` : null;
  if (!several) {
    return html`<div class="agent-switcher agent-switcher-single">${addControl}${error ? html`<${StatePanel} kind="error" inline>${error}</${StatePanel}>` : null}</div>`;
  }
  return html`
    <div class="agent-switcher">
      ${railed ? null : html`
        <${Tabs} label=${t("Agents in this chat")} value=${shown.id} onChange=${(id) => void show(columns.find((column) => column.id === id))}
          tabs=${columns.map((column) => ({
            id: column.id,
            attrs: { "data-status": busy(statuses[column.sessionId]) ? "working" : "idle" },
            label: html`<${Avatar} seed=${column.agentType} name=${column.name} size=${16} /><span>${column.name}</span>${busy(statuses[column.sessionId]) ? html`<${Spinner} />` : null}`,
          }))} />
      `}
      <span class="send-to"><span>${t("Send to")}</span>
        <${Choice} label=${t("Send to")} value=${mode} entries=${[{ value: "all", name: `All ${columns.length} agents` }, { value: "one", name: `Only ${shown.name}` }]} onChange=${choose} />
      </span>
      ${addControl}
      ${hidden ? null : html`<button type="button" class="ui-button" data-variant="secondary" data-size="sm" data-tooltip=${t("Remove {name} from this chat", { name: shown.name })} onClick=${() => void remove()}>${t("Remove {name}", { name: shown.name })}</button>`}
      ${error ? html`<${StatePanel} kind="error" inline>${error}</${StatePanel}>` : null}
    </div>
    <${VoteBar} chat=${chat} columns=${columns} statuses=${statuses} onDecided=${() => { void read(); host.refresh(); }} />
  `;
}

/** The other agents a new chat will be compared with, as the start call takes them. */
export function comparedAgents() {
  return compared.length ? { compare: compared.map(({ agentType, llm }) => ({ agentType, llm })) } : {};
}

/** Forgets the agents chosen to compare with, once the chat that used them has started. */
export function clearCompared() {
  compared = [];
  compareListeners.forEach((listener) => listener());
}

/** The current comparison choices, subscribed to the existing comparison writer. */
export function useCompared() {
  const [, redraw] = useState(0);
  useEffect(() => {
    const listener = () => redraw((count) => count + 1);
    compareListeners.add(listener);
    return () => compareListeners.delete(listener);
  }, []);
  return compared;
}

const changeCompared = (next) => {
  compared = next;
  compareListeners.forEach((listener) => listener());
};

/** The new-chat control that adds agents to compare with the chosen one: a labelled "+ Compare" button that opens a menu of agents and models; each added agent answers the same first message in the same chat. */
export function CompareControl({ options, disabled, open = 0, onClose = null }) {
  const list = useCompared();
  if (!options?.length || (!open && list.length === 0)) return null;
  const full = list.length >= 7;
  const add = ({ agentType, llm }) => {
    const agent = options.find((entry) => entry.agentType === agentType);
    const model = agent?.models.find((entry) => entry.id === llm);
    if (!agent || !model || full) return;
    changeCompared([...list, { agentType, llm, name: `${agent.name} · ${model.name}` }]);
  };
  return html`
    <${AgentModelChoice} class="compare-control" agents=${options} label=${t("Compare with")} placeholder=${t("Compare with another agent")} open=${open} onClose=${onClose} disabled=${disabled || full}
      title=${full ? t("A chat compares at most eight agents.") : t("Run this same request on another agent and model, side by side.")}
      face=${html`<${Icon} name="plus" size=${14} /><span>${t(list.length ? "Add agent" : "Compare")}</span>`} onPick=${add} />
  `;
}

/** The agents a new chat will be compared with, one removable chip each; nothing when there are none. */
export function ComparedChips({ disabled }) {
  const list = useCompared();
  if (list.length === 0) return null;
  return html`
    <div class="compare-chips" aria-label=${t("Compared agents")}>
      ${list.map((entry, index) => html`<span class="chip" key=${`${entry.agentType}|${entry.llm}|${index}`}>${t("vs {name}", { name: entry.name })}<button type="button" aria-label=${t("Remove {name}", { name: entry.name })} disabled=${disabled} onClick=${() => changeCompared(list.filter((_, at) => at !== index))}>×</button></span>`)}
    </div>
  `;
}

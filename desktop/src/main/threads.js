"use strict";

const crypto = require("node:crypto");
const { withoutAppContext } = require("./app-context");
const { createConfirm } = require("./confirm");
const { promptTitleLine } = require("./import-redact");
const { listedThread } = require("./thread-list");

const UNTITLED = "New chat";
const FORK_TRIES = 8;
const FORK_WAIT_MS = 2500;
const ATTENTION = new Set(["needs_you", "working", "done", "idle"]);
const SLUG = /^[a-z0-9][a-z0-9-]{0,80}$/i;
const SESSION_PATH = /^\/(?:consumer\/)?sessions\/([^/?]+)/;

const threadPath = (id) => `/threads/${encodeURIComponent(String(id))}`;
const firstLine = (text) => (promptTitleLine(String(text)) ?? "").slice(0, 80);

/** The name a thread is listed under: its title, or the start of its first message while it has only a placeholder one. */
function titleOf(thread) {
  return /^Playground \d+$/.test(thread.title ?? "") && thread.openerText ? firstLine(withoutAppContext(thread.openerText)) || UNTITLED : thread.title || UNTITLED;
}

const shownType = (agent) => (agent?.blind ? agent.displayName || "Agent" : agent?.agentType ?? "");

/**
 * Teammates' threads as rows the attention watch can follow beside the
 * person's own chats, under an id that says which session to open. Only a
 * thread waiting on this person counts (`needs_you`); a teammate's run that
 * merely works or finishes is theirs, and never announced here. A row that
 * asks nothing yet is kept so a wait that begins later is still noticed.
 */
function teamAttentionRows(team) {
  if (!Array.isArray(team)) return [];
  return team.filter((thread) => thread && typeof thread.id === "string" && thread.id).map((thread) => ({
    id: `team:${thread.id}`,
    sessionId: thread.id,
    title: thread.title || UNTITLED,
    attention: thread.attention === "needs_you" ? "needs_you" : null,
    working: false,
    statusLine: typeof thread.statusLine === "string" ? thread.statusLine : null,
  }));
}

/** What a thread's row shows beyond its title and time: where it is filed and what it asks of the reader. */
function organization(thread) {
  return {
    pinned: thread.pinned === true,
    archived: thread.archived === true,
    attention: ATTENTION.has(thread.attention) ? thread.attention : null,
    failed: thread.attention === "needs_you" && thread.failed === true,
    openerText: typeof thread.openerText === "string" ? withoutAppContext(thread.openerText) : null,
    // The Mac a synced chat runs on, as the web rail's hover card names it.
    mac: typeof thread.mac === "string" && thread.mac ? thread.mac : null,
    routineId: typeof thread.routineId === "string" && thread.routineId ? thread.routineId : null,
    agents: Array.isArray(thread.agents) ? thread.agents.map((agent) => ({ id: agent.id, agentType: shownType(agent), llm: agent.llm, blind: agent.blind === true })) : [],
  };
}

/** One listed thread as the sidebar draws it. */
function summary(thread) {
  return {
    id: thread.id,
    title: titleOf(thread),
    agentType: shownType(thread.agents?.[0]),
    llm: thread.agents?.[0]?.llm ?? "",
    agentCount: thread.columnCount ?? thread.agents?.length ?? 0,
    updatedAt: thread.updatedAt,
    working: thread.working === true,
    statusLine: thread.statusLine ?? null,
    sessionId: null,
    ...organization(thread),
  };
}

/**
 * The commands a thread's menu offers, in order, with `null` for a divider.
 * A live thread can continue elsewhere (another agent or model, from a message, or on this Mac, chosen in one
 * sheet), be compared with another agent, renamed, marked unread and archived; one whose cloud session is known
 * (`assignable`) can also be assigned to a teammate. Pinning is the row's own pin button.
 * An archived one is renamed and brought back. Nothing here deletes a chat: putting one away is archiving it.
 */
function menuCommands({ archived = false, assignable = false } = {}) {
  if (archived) return [{ id: "rename", label: "Rename…", glyph: "lucide-pencil" }, null, { id: "unarchive", label: "Unarchive", glyph: "lucide-archive-restore" }];
  return [
    { id: "open-window", label: "Open in New Window", glyph: "lucide-app-window" },
    { id: "continue", label: "Continue in…", glyph: "lucide-git-fork" },
    { id: "add-agent", label: "Compare with Another Agent…", glyph: "lucide-columns-2" },
    { id: "rename", label: "Rename…", glyph: "lucide-pencil" },
    ...(assignable ? [{ id: "assign", label: "Assign to…", glyph: "lucide-user-plus" }] : []),
    { id: "unread", label: "Mark as Unread", glyph: "lucide-mail" },
    null,
    { id: "archive", label: "Archive", glyph: "lucide-archive" },
  ];
}

/** The change a thread's row asks for, as the consumer app's route takes it; null when it names nothing valid. */
function changeOf({ title, pinned, archived, seen } = {}) {
  const change = {
    ...(typeof title === "string" && title.trim() ? { title: title.trim().slice(0, 120) } : {}),
    ...(typeof pinned === "boolean" ? { pinned } : {}),
    ...(typeof archived === "boolean" ? { archived } : {}),
    ...(typeof seen === "boolean" ? { seen } : {}),
  };
  return Object.keys(change).length ? change : null;
}

/** The other agents a new chat compares its first one with and the team workspace it starts in, as the consumer app's start route takes them. */
function startFields({ compare, workspace } = {}) {
  const place = typeof workspace === "string" && SLUG.test(workspace) ? { workspace } : {};
  if (!Array.isArray(compare)) return place;
  const agents = compare
    .filter((entry) => entry && typeof entry.agentType === "string" && entry.agentType)
    .map((entry) => ({
      agentType: entry.agentType,
      ...(typeof entry.llm === "string" && entry.llm ? { llm: entry.llm } : {}),
      ...(typeof entry.reasoningEffort === "string" && entry.reasoningEffort ? { reasoningEffort: entry.reasoningEffort } : {}),
    }));
  return agents.length ? { ...place, compare: agents } : place;
}

/** The agents of a comparison a message is for; nothing when it is for all of them. */
function sendFields({ columnIds } = {}) {
  const ids = Array.isArray(columnIds) ? columnIds.filter((id) => typeof id === "string" && id) : [];
  return ids.length ? { columnIds: ids } : {};
}

/** One agent of a thread as the conversation draws it; an agent whose identity a comparison still hides carries its letter and nothing else. */
function columnOf(column) {
  const blind = column.blind === true;
  return {
    id: column.id,
    sessionId: column.sessionId,
    name: column.name,
    agentType: blind ? column.name : column.agentType,
    llm: blind ? "" : column.llm,
    reasoningEffort: blind ? null : column.reasoningEffort ?? null,
    status: column.status ?? null,
    blind,
    label: typeof column.label === "string" ? column.label : null,
    universe: typeof column.universe === "string" && column.universe ? column.universe : null,
  };
}

/** The other agent or model a fork runs on and the message it stops at, as the consumer app's fork route takes them; nothing for a plain fork. */
function forkFields({ target, messageId } = {}) {
  const wanted = target && typeof target === "object" ? {
    ...(typeof target.agentId === "string" && target.agentId ? { agentId: target.agentId } : {}),
    ...(typeof target.agentType === "string" && target.agentType ? { agentType: target.agentType } : {}),
    ...(typeof target.llm === "string" && target.llm ? { llm: target.llm } : {}),
    ...(typeof target.reasoningEffort === "string" && target.reasoningEffort ? { reasoningEffort: target.reasoningEffort } : {}),
  } : {};
  return {
    ...(wanted.agentId || wanted.agentType ? { target: wanted } : {}),
    ...(typeof messageId === "string" && messageId ? { messageId } : {}),
  };
}

const SCREENSHOT_MAX = 6 * 1024 * 1024;

/** A browser's last screenshot as the renderer can show it: a data URL kept, an address read here (with the token only on the platform's own origin) and returned as one; null when it cannot be read. */
async function screenshotData(api, shot) {
  if (typeof shot !== "string" || !shot) return null;
  if (/^data:image\/(png|jpeg|webp);base64,/.test(shot)) return shot;
  let url;
  try { url = new URL(shot, api.apiBase); } catch { return null; }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  const own = url.origin === new URL(api.apiBase).origin;
  const response = await api.fetch(url.href, own ? { headers: api.headers() } : {}).catch(() => null);
  const type = (response?.headers.get("content-type") ?? "").split(";", 1)[0].trim();
  if (!response?.ok || !/^image\/(png|jpeg|webp)$/.test(type)) return null;
  const bytes = Buffer.from(await response.arrayBuffer());
  return bytes.length > SCREENSHOT_MAX ? null : `data:${type};base64,${bytes.toString("base64")}`;
}

/**
 * Registers what the sidebar and a conversation's menu ask the main process
 * for: organizing a thread, the archive, history search, a thread's agents,
 * forking, and the person's workspaces. `rememberSession(threadId, sessionId, title)` records which agent's
 * conversation a thread is showing.
 */
/**
 * The workspaces this person belongs to and their own, as the consumer app
 * lists them: `{ own, workspaces }`. Every list of workspaces in the app is
 * this one read; probes that only check a sign-in works are not lists.
 */
function readWorkspaces(api, context = {}) {
  return api.request("GET", "/consumer/workspaces", undefined, { ...context, workspace: null });
}

function register({ handle, api, authorized, sendToPage, streams, window, menu, dialog, rememberSession, openOutside, appBase, beforeAddAgent = () => {}, threadRemoved = () => {}, wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) }) {
  const confirm = createConfirm({ dialog, window });
  const shownWindows = new Map();
  const columns = new Map();
  const universes = new Map();
  const comparisons = new Map();
  const pendingForks = new Map();
  const selectedWorkspaces = new Map();
  const selectionKey = () => window()?.webContents?.id ?? "default";
  const selectedWorkspace = () => selectedWorkspaces.get(selectionKey()) ?? "";
  const seedWorkspace = (contentsId, slug) => {
    if (typeof slug !== "string" || (slug && !SLUG.test(slug))) throw new Error("Invalid window workspace.");
    selectedWorkspaces.set(contentsId, slug);
  };
  const shownForWindow = () => {
    const key = selectionKey();
    if (!shownWindows.has(key)) shownWindows.set(key, new Map());
    return shownWindows.get(key);
  };

  const note = (thread) => {
    for (const column of thread?.columns ?? []) {
      universes.set(column.sessionId, typeof column.universe === "string" ? column.universe : "");
    }
  };
  const universeOf = (path) => {
    const id = SESSION_PATH.exec(String(path))?.[1];
    return id ? universes.get(decodeURIComponent(id)) : undefined;
  };
  const started = (created, { workspace } = {}) => {
    if (typeof workspace !== "string" || !SLUG.test(workspace)) return;
    for (const column of created?.columns ?? []) universes.set(column.sessionId, workspace);
  };
  const readColumns = async (id) => {
    const thread = await api.request("GET", threadPath(id));
    note(thread);
    const list = thread.columns.map(columnOf);
    columns.set(thread.id, list);
    comparisons.set(thread.id, thread.comparison ?? null);
    if (!list.some((column) => column.id === shownForWindow().get(thread.id))) shownForWindow().delete(thread.id);
    return { thread, list };
  };

  const forget = (id) => {
    shownForWindow().delete(id);
    columns.delete(id);
    comparisons.delete(id);
  };

  const rowFields = (thread) => {
    const known = columns.get(thread.id);
    const current = known?.find((column) => column.id === shownForWindow().get(thread.id)) ?? null;
    const filed = organization(thread);
    const hidden = filed.agents.find((agent) => agent.id === (current?.id ?? filed.agents[0]?.id))?.blind === true;
    return {
      ...filed,
      ...(known ? { columns: known, comparison: comparisons.get(thread.id) ?? null } : {}),
      ...(current ? { columnId: current.id, sessionId: current.sessionId, agentType: hidden ? current.name : current.agentType, llm: hidden ? "" : current.llm } : hidden ? { agentType: filed.agents[0].agentType, llm: "" } : {}),
    };
  };

  const update = async (payload) => {
    const change = changeOf(payload);
    if (!change) throw new Error("Nothing to change.");
    const id = String(payload.id);
    await authorized(() => api.request("PATCH", threadPath(id), change));
    if (change.archived === true) { threadRemoved(id); sendToPage("chats:changed", { removed: id }); }
    if (change.title) sendToPage("chats:changed", { renamed: id, title: change.title });
    return change;
  };

  handle("threads:archived", () => authorized(async () => {
    const { threads } = await api.request("GET", "/threads?archived=true&scope=all_workspaces", undefined, { workspace: null });
    return threads.filter((thread) => !thread.deleting).map((thread) => summary(listedThread(thread)));
  }));

  handle("threads:update", update);

  handle("threads:menu", ({ archived, assignable }) => new Promise((resolve) => {
    let chosen = null;
    const template = menuCommands({ archived, assignable: assignable === true }).map((command) => (command ? { label: command.label, glyph: command.glyph, click: () => { chosen = command.id; } } : { type: "separator" }));
    menu.buildFromTemplate(template).popup({
      window: window(),
      callback: () => setImmediate(() => resolve(chosen)),
    });
  }));

  handle("threads:alert", ({ title, message }) => {
    dialog.showErrorBox(String(title ?? "AgentSky"), String(message ?? ""));
  });

  handle("threads:search", ({ q, filter, cursor }) => authorized(() => {
    const query = new URLSearchParams({ q: String(q ?? ""), threads: filter === "archived" || filter === "all" ? filter : "active" });
    if (cursor) query.set("cursor", String(cursor));
    return api.request("GET", `/threads/search?${query}`);
  }));

  handle("threads:context-search", ({ q, limit, cursor, scope }) => authorized(() => {
    const query = new URLSearchParams({ q: String(q ?? ""), limit: String(Math.min(100, Math.max(1, Number(limit) || 20))) });
    if (cursor) query.set("cursor", String(cursor));
    if (scope) query.set("scope", String(scope));
    return api.request("GET", `/consumer/context/search?${query}`);
  }));
  handle("threads:context-read", ({ ref, offset, sessionId }) => authorized(() => {
    const query = new URLSearchParams({ ref: JSON.stringify(ref ?? null), offset: String(Number.isSafeInteger(offset) && offset > 0 ? offset : 0) });
    return api.request("GET", `/consumer/context/read?${query}`, undefined, sessionId && universes.has(String(sessionId)) ? { workspace: universes.get(String(sessionId)) } : undefined);
  }));

  handle("threads:helpers", ({ sessionId }) => authorized(async () => {
    const id = String(sessionId);
    const helpers = await api.request("GET", `/sessions/${encodeURIComponent(id)}/helpers`);
    const universe = universes.get(id);
    if (universe !== undefined) {
      for (const helper of helpers?.helpers ?? []) universes.set(helper.id, universe);
      for (const trace of helpers?.traces ?? []) if (typeof trace.session_id === "string") universes.set(trace.session_id, universe);
    }
    return helpers;
  }));
  handle("threads:browser", ({ sessionId }) => authorized(async () => {
    const browser = (await api.request("GET", `/sessions/${encodeURIComponent(String(sessionId))}/browser`))?.browser ?? null;
    return browser ? { ...browser, lastScreenshot: await screenshotData(api, browser.lastScreenshot) } : null;
  }));
  handle("threads:stop-browser", ({ id, columnId, sessionId }) => authorized(async () => {
    const outcomes = await Promise.allSettled([
      api.request("POST", `${threadPath(id)}/interrupt`, { columnId: String(columnId) }),
      api.request("DELETE", `/sessions/${encodeURIComponent(String(sessionId))}/browser`),
    ]);
    const failed = outcomes.find((outcome) => outcome.status === "rejected");
    if (failed) throw failed.reason;
    return { stopped: true };
  }));
  handle("threads:columns", ({ id }) => authorized(async () => {
    const { thread, list } = await readColumns(id);
    await Promise.all(list.map((column) => Promise.resolve(streams.watch(column.sessionId)).catch(() => {})));
    return { columns: list, columnId: shownForWindow().get(thread.id) ?? list[0]?.id ?? null, comparison: thread.comparison ?? null };
  }));

  handle("threads:add-agent", ({ id, agentType, llm, reasoningEffort }) => authorized(async () => {
    const { list: current } = await readColumns(id);
    await beforeAddAgent(String(id), current.map(column => column.sessionId));
    await api.request("POST", `${threadPath(id)}/agents`, {
      requestId: crypto.randomUUID(),
      agentType: String(agentType),
      ...(llm ? { llm: String(llm) } : {}),
      ...(reasoningEffort ? { reasoningEffort: String(reasoningEffort) } : {}),
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    });
    const { list } = await readColumns(id);
    await Promise.all(list.map((column) => Promise.resolve(streams.watch(column.sessionId)).catch(() => {})));
    return { columns: list };
  }));

  handle("threads:remove-agent", ({ id, columnId, name }) => authorized(async () => {
    if (!(await confirm({ message: `Remove ${String(name ?? "this agent")} from this chat?`, detail: "Its conversation leaves this chat. The other agents stay.", action: "Remove" }))) return null;
    await api.request("DELETE", `${threadPath(id)}/agents/${encodeURIComponent(String(columnId))}`);
    const { list } = await readColumns(id);
    const first = list[0] ?? null;
    if (first && !shownForWindow().has(String(id))) rememberSession(String(id), first.sessionId);
    return { columns: list, columnId: shownForWindow().get(String(id)) ?? first?.id ?? null };
  }));

  handle("threads:open-team", ({ sessionId }) => authorized(async () => {
    const opened = await api.request("POST", "/threads/joinable", { sessionId: String(sessionId) });
    if (opened.universe) universes.set(opened.sessionId, opened.universe);
    if (!opened.readOnly) {
      shownForWindow().set(opened.playgroundId, opened.columnId);
      rememberSession(opened.playgroundId, opened.sessionId);
      return { id: opened.playgroundId, readOnly: false, columnId: opened.columnId, sessionId: opened.sessionId };
    }
    await Promise.resolve(streams.watch(opened.sessionId)).catch(() => {});
    return { id: `shared:${opened.sessionId}`, readOnly: true, sessionId: opened.sessionId, title: opened.title || UNTITLED, agentType: opened.agentType ?? "", owner: opened.owner ?? null, workspace: opened.workspace ?? null };
  }));

  handle("threads:shared-seed", ({ sessionId }) => authorized(async () => {
    const opened = await api.request("POST", "/threads/joinable", { sessionId: String(sessionId), forkSeed: true });
    if (typeof opened.forkSeed !== "string") throw new Error("This chat could not be read. Try again.");
    return { seed: opened.forkSeed };
  }));

  handle("threads:show-column", ({ id, columnId }) => {
    const column = columns.get(String(id))?.find((candidate) => candidate.id === columnId);
    if (!column) throw new Error("This chat has no such agent.");
    shownForWindow().set(String(id), column.id);
    rememberSession(String(id), column.sessionId);
    return column;
  });

  handle("threads:fork", ({ id, columnId, ...extra }) => authorized(async () => {
    const fields = { ...(typeof columnId === "string" && columnId ? { columnId } : {}), ...forkFields(extra) };
    const key = JSON.stringify([id, fields]);
    const requestId = pendingForks.get(key) ?? crypto.randomUUID();
    pendingForks.set(key, requestId);
    for (let attempt = 0; ; attempt += 1) {
      try {
        const forked = await api.request("POST", `${threadPath(id)}/fork`, { requestId, ...fields });
        pendingForks.delete(key);
        return { id: forked.playgroundId };
      } catch (error) {
        if (error?.code !== "fork_pending") { pendingForks.delete(key); throw error; }
        if (attempt + 1 >= FORK_TRIES) throw error;
        await wait(FORK_WAIT_MS);
      }
    }
  }));

  handle("threads:workspaces", () => authorized(() => readWorkspaces(api)));
  handle("threads:create-workspace", ({ name } = {}) => authorized(() => api.request("POST", "/consumer/workspaces", { name: String(name ?? "").slice(0, 80) }, { workspace: null })));
  handle("threads:select-workspace", ({ slug } = {}) => { selectedWorkspaces.set(selectionKey(), typeof slug === "string" && SLUG.test(slug) ? slug : ""); });
  handle("threads:team", ({ workspace, filter, cursor } = {}) => authorized(() => {
    const params = new URLSearchParams({ ...(workspace ? { workspace: String(workspace) } : {}), ...(filter === "needs_you" ? { threads: "needs_you", ...(typeof cursor === "string" && cursor ? { cursor } : {}) } : {}) });
    return api.request("GET", `/threads/joinable${params.size ? `?${params}` : ""}`);
  }));

  return { rowFields, forget, note, started, universeOf, selectedWorkspace, seedWorkspace, selectedSession: (id) => { const list = columns.get(String(id)); return list?.find((entry) => entry.id === shownForWindow().get(String(id)))?.sessionId ?? list?.[0]?.sessionId ?? null; }, shownColumn: (id) => shownForWindow().get(String(id)) ?? null, signedOut: () => { selectedWorkspaces.clear(); shownWindows.clear(); columns.clear(); universes.clear(); comparisons.clear(); pendingForks.clear(); } };
}

module.exports = { screenshotData, register, readWorkspaces, summary, organization, teamAttentionRows, titleOf, menuCommands, changeOf, startFields, sendFields, forkFields, columnOf };

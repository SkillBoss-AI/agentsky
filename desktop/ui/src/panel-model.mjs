import { LANGUAGE, t } from "./i18n.mjs";
// The address rules are shared with the web (scripts/sync-web-browser-address.js).
export { formatBrowserAddress, parseBrowserAddress } from "./web-browser-address.mjs";
const PORT_MIN = 1024;
const PORT_MAX = 65535;
const LOOPBACK = /\b(?:localhost|127\.0\.0\.1|0\.0\.0\.0):(\d{4,5})\b/g;
const SUGGESTION_LIMIT = 6;
const SCAN_LIMIT = 4000;
const SCAN_DEPTH = 3;
const TAB_LIMIT = 12;
const STORAGE_PREFIX = "browser-tabs:";
const DETAIL_MAX = 120;
const WRITE_TOOLS = new Set(["write", "write_file", "writefile", "create_file", "save_file"]);

const validPort = (port) => Number.isInteger(port) && port >= PORT_MIN && port <= PORT_MAX;

/** The host a pop-up's address names, for the line that says one is open; the address itself when it has none. */
export function popupSite(url) {
  try {
    return new URL(url).host || url;
  } catch {
    return url;
  }
}

/** The agent's browser a chat's Browser tab shows: the newest that chat opened, else the newest no chat owns. */
export function agentBrowserFor(browsers, chatId) {
  const newest = (owner) => [...browsers].reverse().find((browser) => browser.chatId === owner) ?? null;
  return (chatId ? newest(String(chatId)) : null) ?? newest(null);
}

function collect(value, depth, out) {
  if (typeof value === "string") out.push(value.slice(-SCAN_LIMIT));
  else if (depth > 0 && Array.isArray(value)) for (const entry of value) collect(entry, depth - 1, out);
  else if (depth > 0 && value && typeof value === "object") for (const entry of Object.values(value)) collect(entry, depth - 1, out);
}

/**
 * The loopback ports a conversation has mentioned, most recent first: what the
 * agent said it started and what its commands printed. A mention is a
 * suggestion to try, not a claim that something still listens there.
 */
export function mentionedPorts(items) {
  const ports = [];
  for (let index = items.length - 1; index >= 0 && ports.length < SUGGESTION_LIMIT; index -= 1) {
    const item = items[index];
    const texts = [];
    if (item.kind === "agent") collect(item.text, SCAN_DEPTH, texts);
    else if (item.kind === "tool") {
      collect(item.args, SCAN_DEPTH, texts);
      collect(item.result, SCAN_DEPTH, texts);
    }
    for (const text of texts) {
      for (const match of text.matchAll(LOOPBACK)) {
        const port = Number(match[1]);
        if (validPort(port) && !ports.includes(port)) ports.push(port);
      }
    }
  }
  return ports.slice(0, SUGGESTION_LIMIT);
}

const record = (value) => (value && typeof value === "object" && !Array.isArray(value) ? value : {});
const pick = (args, keys) => keys.map((key) => args[key]).find((value) => typeof value === "string" && value) ?? "";
const clamp = (text) => (text.length > DETAIL_MAX ? `${text.slice(0, DETAIL_MAX - 1)}…` : text);
const toolKey = (item) => String(item.key ?? "").replace(/^tool:/, "");
const toolStatus = (item) => (item.outcome === "error" || item.outcome === "cancelled" || item.outcome === "ok" ? item.outcome : "executing");

/** Whether a tool is the agent driving a browser of its own. */
export function isBrowserTool(name) {
  return name === "tinyfish.browser" || /^browser[_-]/i.test(String(name));
}

/** How many of a thread's steps are the agent driving its browser. */
export function browserSteps(items) {
  return (items ?? []).filter((item) => item?.kind === "tool" && isBrowserTool(item.name)).length;
}

/**
 * Whether the browser view opens by itself, as Claude's browser pane does when its agent starts browsing: once per
 * chat, when a browser step arrives while the chat runs. A chat's history never opens it, and once opened (or closed
 * again by the person) it is not opened a second time. `seen` is the last reading, `{ chatId, steps }`, or null;
 * `opened` is the set of chats it already opened for. Answers the next reading and whether to open now.
 */
export function browserAutoOpen(seen, { chatId, steps, running }, opened) {
  if (!chatId) return { seen: null, open: false };
  if (seen?.chatId !== chatId) return { seen: { chatId, steps }, open: false };
  const open = steps > seen.steps && running && !opened.has(chatId);
  return { seen: { chatId, steps }, open };
}

function browserStep(name, args) {
  const action = String(name).replace(/^browser[_-]/i, "").toLowerCase();
  if (action.startsWith("navigate")) return action.includes("back") ? [t("Go back"), ""] : [t("Browse"), pick(args, ["url"])];
  if (action.startsWith("click") || action.startsWith("select") || action.startsWith("press")) return [t("Click"), pick(args, ["element", "selector", "text", "ref"])];
  if (action.startsWith("type") || action.startsWith("fill")) return [LANGUAGE === "en" ? "Type" : t("Type text"), pick(args, ["text", "value"])];
  if (action.startsWith("hover") || action.startsWith("scroll")) return [t("Scroll"), pick(args, ["element", "selector"])];
  if (action.includes("screenshot") || action.startsWith("snapshot")) return [t("Read the page"), ""];
  if (action.startsWith("console")) return [t("Check the page for errors"), ""];
  if (action.startsWith("vision")) return [t("Look at the page"), ""];
  if (action.startsWith("wait")) return [t("Wait"), ""];
  if (action.startsWith("tab")) return [t("Switch tab"), pick(args, ["url"])];
  if (action.startsWith("close")) return [t("Close browser"), ""];
  return [t("Browser"), pick(args, ["url", "element", "text", "selector"])];
}

function imageSource(raw) {
  if (typeof raw !== "string" || raw.length < 20) return null;
  return raw.startsWith("data:") ? raw : `data:image/png;base64,${raw}`;
}

function screenshotOf(result) {
  for (const key of ["base64_image", "screenshot_data", "screenshot", "image"]) {
    const src = imageSource(result[key]);
    if (src) return src;
  }
  for (const part of Array.isArray(result.content) ? result.content : []) {
    const src = imageSource(record(part).base64_image ?? record(part).data);
    if (src) return src;
  }
  return null;
}

const pageUrl = (value) => pick(value, ["url", "href", "current_url"]);

/**
 * What the agent did in its own browser, from the conversation's tool calls:
 * the screenshots it took, in order, and every step with the screenshot that
 * was current when it ran (`frameIndex`, -1 before the first).
 */
export function browserActivity(items) {
  const frames = [];
  const actions = [];
  let current = "";
  for (const item of items) {
    if (item.kind !== "tool" || !isBrowserTool(item.name)) continue;
    const args = record(item.args);
    const result = record(item.result);
    const done = item.outcome !== undefined;
    current = pageUrl(args) || current;
    let frameIndex = frames.length - 1;
    if (/screenshot|snapshot/i.test(item.name) && done) {
      current = pageUrl(result) || current;
      const src = screenshotOf(result);
      if (src) {
        frames.push({ id: toolKey(item), at: item.at ?? "", url: pageUrl(result) || current, src });
        frameIndex = frames.length - 1;
      }
    }
    const [verb, detail] = browserStep(item.name, args);
    actions.push({ id: toolKey(item), at: item.at ?? "", verb, detail: clamp(detail), frameIndex, status: toolStatus(item), url: current });
  }
  return { frames, actions };
}

const commandOf = (args) => [args.command, args.cmd, args.script, args.shell].find((value) => typeof value === "string" && value.trim()) ?? "";

function outputOf(result) {
  if (typeof result === "string") return result;
  const fields = record(result);
  const value = [fields.output, fields.stdout, fields.text].find((entry) => typeof entry === "string");
  return value ?? "";
}

/** The git and gh commands the agent ran directly, with what each printed: a record, never the repository's current state. */
const knownGitCommands = new WeakMap();

export function gitCommands(items) {
  if (!knownGitCommands.has(items)) knownGitCommands.set(items, items.flatMap((item) => {
    if (item.kind !== "tool") return [];
    const command = commandOf(record(item.args));
    if (!/^(git|gh)\s+/.test(command.trimStart())) return [];
    return [{ id: toolKey(item), command, status: toolStatus(item), output: item.outcome === undefined ? "" : outputOf(item.result).slice(0, 4000) }];
  }));
  return knownGitCommands.get(items);
}

const lineCount = (text) => (text === "" ? 0 : text.split("\n").length);

function editsOf(item) {
  const args = record(item.args);
  const path = pick(args, ["file_path", "path", "filename", "target_file"]);
  if (!path) return [];
  const name = String(item.name).toLowerCase().replace(/[\s-]+/g, "_");
  const content = [args.content, args.text, args.contents].find((value) => typeof value === "string");
  if (WRITE_TOOLS.has(name) && content !== undefined) return [{ path, added: lineCount(content), removed: 0, content }];
  const pairs = Array.isArray(args.edits) ? args.edits.map(record) : [args];
  const changes = pairs.filter((pair) => typeof pair.old_string === "string" || typeof pair.new_string === "string" || typeof pair.old_str === "string" || typeof pair.new_str === "string");
  if (changes.length === 0) return [];
  return [{
    path,
    added: changes.reduce((sum, pair) => sum + lineCount(String(pair.new_string ?? pair.new_str ?? "")), 0),
    removed: changes.reduce((sum, pair) => sum + lineCount(String(pair.old_string ?? pair.old_str ?? "")), 0),
    content: null,
  }];
}

/**
 * The files the agent wrote or edited in this conversation, in the order it
 * first touched them, from its completed tool calls. `added` and `removed`
 * count lines the calls wrote and replaced, not a net diff. `lines` holds the
 * file as last written when the latest call wrote it whole, else null.
 */
export function recordedFiles(items) {
  const files = new Map();
  for (const item of items) {
    if (item.kind !== "tool" || item.outcome !== "ok") continue;
    for (const edit of editsOf(item)) {
      const known = files.get(edit.path) ?? { path: edit.path, added: 0, removed: 0, lines: null };
      files.set(edit.path, {
        path: edit.path,
        added: known.added + edit.added,
        removed: known.removed + edit.removed,
        lines: edit.content === null ? null : edit.content === "" ? [] : edit.content.split("\n"),
      });
    }
  }
  return [...files.values()];
}

const RECORDED_INSTEAD = {
  session_parked: t("This chat's cloud computer is asleep, so this shows what the conversation recorded."),
  workspace_unsupported: t("This chat's cloud computer can't be read without waking it, so this shows what the conversation recorded."),
};

/**
 * The line shown above the recorded view when a live workspace read was
 * refused because reading it would wake the chat's cloud computer; null for
 * any other failure, which stays an error the person can retry. `starting`
 * says the computer is already on its way up for a running task.
 */
export function recordedInstead(error, { starting = false } = {}) {
  const line = RECORDED_INSTEAD[error?.code] ?? null;
  return line && starting && error.code === "session_parked" ? t("This chat's cloud computer is starting up, so this shows what the conversation recorded.") : line;
}

const STATUS_WORDS = { M: "Modified", A: "Added", D: "Deleted", R: "Renamed", C: "Copied", U: "Conflict", "?": "New", "!": "Ignored", T: "Type changed" };

/** `git status --porcelain=v1` as rows: the file and one word for what happened to it. */
export function statusRows(status) {
  return String(status ?? "").split("\n").filter((line) => line.length > 3).map((line) => {
    const code = line.slice(0, 2);
    const letter = code.includes("U") ? "U" : code[1] !== " " && code[1] !== "?" ? code[1] : code[0];
    return { code, path: line.slice(3), word: STATUS_WORDS[letter] ?? "Changed", staged: code[0] !== " " && code[0] !== "?" };
  });
}

/** A file size in the units a person reads. */
export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10240 ? 1 : 0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function readStored(storage, key) {
  try {
    const parsed = JSON.parse(storage?.getItem(key) ?? "null");
    const kept = (Array.isArray(parsed?.tabs) ? parsed.tabs : [])
      .filter((tab) => typeof tab?.id === "string" && tab.id && validPort(tab.port) && typeof tab.path === "string" && tab.path.startsWith("/"))
      .map((tab) => ({ id: tab.id, port: tab.port, path: tab.path }))
      .slice(0, TAB_LIMIT);
    return { tabs: kept, activeId: kept.some((tab) => tab.id === parsed?.activeId) ? parsed.activeId : kept[0]?.id ?? null };
  } catch {
    return { tabs: [], activeId: null };
  }
}

/**
 * The tabs of one session's browser. Which pages are open is kept in
 * `storage`; a tab restored from an earlier run is not `live` and loads only
 * when the person asks, because loading it wakes a sleeping sandbox. `pages`
 * does the loading: `open({tabId, sessionId, port, path})`, `command`, `close`.
 */
export function createTabsStore(sessionId, storage, pages) {
  const key = `${STORAGE_PREFIX}${sessionId}`;
  const stored = readStored(storage, key);
  const blank = { title: "", live: false, ready: false, loading: false, canGoBack: false, canGoForward: false, problem: null };
  let tabs = stored.tabs.map((tab) => ({ ...tab, ...blank }));
  let activeId = stored.activeId;
  let sequence = 0;
  let cached = null;
  const listeners = new Set();

  const commit = () => {
    cached = null;
    try {
      storage?.setItem(key, JSON.stringify({ tabs: tabs.map(({ id, port, path }) => ({ id, port, path })), activeId }));
    } catch {}
    for (const listener of listeners) listener();
  };
  const patch = (id, change) => {
    tabs = tabs.map((tab) => (tab.id === id ? { ...tab, ...change } : tab));
    commit();
  };
  const load = (id, target) => {
    patch(id, { ...target, live: true, ready: false, loading: true, title: "", problem: null });
    Promise.resolve(pages.open({ tabId: id, sessionId, ...target })).catch((error) => {
      if (tabs.some((tab) => tab.id === id && tab.port === target.port)) patch(id, { ready: true, loading: false, problem: { kind: "failed", message: error?.message ?? t("The port could not be opened right now.") } });
    });
  };

  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    snapshot() {
      cached ??= { tabs, activeId };
      return cached;
    },
    /** Opens a page in a new tab and brings it forward. */
    open(target) {
      const id = `tab-${Date.now().toString(36)}-${(sequence++).toString(36)}`;
      for (const dropped of tabs.length >= TAB_LIMIT ? tabs.slice(0, 1) : []) void pages.close({ tabId: dropped.id });
      tabs = [...(tabs.length >= TAB_LIMIT ? tabs.slice(1) : tabs), { id, ...target, ...blank }];
      activeId = id;
      load(id, target);
      return id;
    },
    /** Takes a tab to another page; its own history keeps where it was for Back. */
    navigate(id, target) {
      if (tabs.some((tab) => tab.id === id)) load(id, target);
    },
    /** Loads the tab's page through a fresh entry link; also what starts a restored tab. */
    reconnect(id) {
      const tab = tabs.find((entry) => entry.id === id);
      if (tab) load(id, { port: tab.port, path: tab.path });
    },
    command(id, command) {
      const tab = tabs.find((entry) => entry.id === id);
      if (!tab) return;
      if (!tab.live || tab.problem) this.reconnect(id);
      else void pages.command({ tabId: id, command });
    },
    select(id) {
      if (activeId === id || !tabs.some((tab) => tab.id === id)) return;
      activeId = id;
      commit();
    },
    close(id) {
      const at = tabs.findIndex((tab) => tab.id === id);
      if (at < 0) return;
      void pages.close({ tabId: id });
      tabs = tabs.filter((tab) => tab.id !== id);
      if (activeId === id) activeId = (tabs[at] ?? tabs[at - 1])?.id ?? null;
      commit();
    },
    /** Takes what the page's own view reported: where it is, its title, and whether it can travel. */
    reported(state) {
      const tab = tabs.find((entry) => entry.id === state.tabId);
      if (!tab || !tab.live) return;
      patch(state.tabId, {
        port: state.port, path: state.path, title: state.title ?? "", ready: state.ready === true, loading: state.loading === true,
        canGoBack: state.canGoBack === true, canGoForward: state.canGoForward === true, problem: state.problem ?? null, popup: state.popup ?? null,
      });
    },
  };
}

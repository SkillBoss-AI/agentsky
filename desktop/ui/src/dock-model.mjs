import { PANEL_PLACES as PLACES, installedPlaces } from "./web-display-map.mjs";
import { shownOnHost } from "./web-view-contract.mjs";
import { artifactChip } from "./web-chat-artifacts.mjs";

/** The Summary: the panel's pinned first tab, where a chat that has one opens. */
export const OVERVIEW = "status-update";

/** The New tab: the launcher the strip's + opens. */
export const NEW_TAB = "new-tab";

/**
 * The panel's five fixed places and the views each one holds, from the display map shared with the web: the order the
 * views are listed in, and what an agent's panel command names. A view is a tool registered with `registerDockTab`.
 */
export const PANEL_PLACES = PLACES;

const DOCUMENT_PREFIX = "doc:";
const MODE_SEPARATOR = ":";
const PLUGIN_PREFIX = "plugin:";
const DOCUMENT_LIMIT = 12;
const RECENT_LIMIT = 10;

/** The panel key of an opened document. */
export const documentKey = (id) => `${DOCUMENT_PREFIX}${id}`;

/** Whether a panel key names an opened document. */
export const isDocumentKey = (key) => typeof key === "string" && key.startsWith(DOCUMENT_PREFIX);

/** The identity of an opened file or artifact: one entry per artifact, whatever version it shows. */
export function documentId(source) {
  if (!source) return null;
  if (source.artifactId) return `artifact:${source.artifactId}`;
  if (source.fileId) return `file:${source.fileId}`;
  if (source.platformArtifactId) return `published:${source.platformArtifactId}`;
  if (source.noteFile) return `note:${source.noteFile}`;
  if (source.liveDraft) return `live:${source.liveDraft}`;
  if (source.url) return `url:${source.url}`;
  if (source.data) return `data:${source.data.slice(0, 64)}`;
  return null;
}

/**
 * The tab key of a view: its id, or for a view that draws several modes (the Code view's Code, Changes, Repository,
 * Code Review and Folder) the id and the mode, so each mode is a tab of its own.
 */
export function viewKey(id, mode = null) {
  return mode ? `${id}${MODE_SEPARATOR}${mode}` : id;
}

/** The view id and mode a tab key names: `{ id, mode }`. A document's key names no view. */
export function parseViewKey(key) {
  if (typeof key !== "string" || isDocumentKey(key)) return { id: null, mode: null };
  // A plugin's view (`plugin:<plugin id>:<view id>`) has colons of its own and no modes.
  if (key.startsWith(PLUGIN_PREFIX)) return { id: key, mode: null };
  const at = key.indexOf(MODE_SEPARATOR);
  return at < 0 ? { id: key, mode: null } : { id: key.slice(0, at), mode: key.slice(at + 1) };
}

/** A closed panel that has opened nothing: the state of a conversation before its panel is used. */
export function initialDock() {
  return { open: false, active: null, strip: [], pinned: [], labels: {}, split: null, documents: [], closed: [], recent: [], visited: [], payloads: {} };
}

const without = (list, value) => list.filter((entry) => entry !== value);
const withOne = (list, value) => (list.includes(value) ? list : [...list, value]);
const stripOf = (state) => state.strip ?? [];

const placeOf = (id) => PANEL_PLACES.find((place) => place.views.includes(id)) ?? null;
const relevantHere = (tool, context) => !tool.relevant || tool.relevant(context) !== false;

function show(state, key) {
  return { ...state, open: true, active: key, visited: withOne(state.visited, key) };
}

/** The views a pre-installed view plugin the workspace switched off or uninstalled leaves out (`context.viewsOff`,
 *  from `useViewsOff`); none while that is not known. The Summary is the panel's own tab and is never switched off. */
const viewsOffIn = (context) => context?.viewsOff ?? [];

function availableTools(tools, context) {
  const off = viewsOffIn(context);
  const usable = tools.filter((tool) => shownOnHost(tool, "mac") && (tool.id === OVERVIEW || !off.includes(tool.id)) && (!tool.available || tool.available(context)));
  const placed = installedPlaces(off.filter((id) => id !== OVERVIEW)).flatMap((place) => place.views.map((id) => usable.find((tool) => tool.id === id)).filter(Boolean));
  return [...placed, ...usable.filter((tool) => !placeOf(tool.id))];
}

/** Whether this chat's panel pins a Summary first. A chat that withholds it (a blind comparison, which must not name
 *  its agents) has only the tabs it opens. */
export function hasOverview(tools, context) {
  return availableTools(tools, context).some((tool) => tool.id === OVERVIEW);
}

function toolOf(key, tools, context) {
  const { id, mode } = parseViewKey(key);
  if (!id) return null;
  const tool = availableTools(tools, context).find((entry) => entry.id === id) ?? null;
  if (!tool || !mode) return tool;
  return !tool.views || tool.views(context).some((entry) => entry.id === mode) ? tool : null;
}

/**
 * The views this chat can open as tabs, in place order, for the New tab: every view the chat offers (a view hidden
 * until it has something to show is offered once it has, `relevant`, when it is opted in, or while its tab is `open`),
 * and for a view with modes each mode once. The Summary and the New tab itself are not among them.
 */
export function launcherViews(tools, context, open = []) {
  const opened = new Set(open.map((key) => parseViewKey(key).id));
  return availableTools(tools, context)
    .filter((tool) => tool.id !== OVERVIEW && tool.id !== NEW_TAB && (tool.optIn || tool.launch || opened.has(tool.id) || relevantHere(tool, context)))
    .flatMap((tool) => {
      const modes = tool.views?.(context) ?? [];
      return modes.length > 1
        ? modes.map((mode) => ({ key: viewKey(tool.id, mode.id), id: tool.id, mode: mode.id, title: mode.label, icon: mode.icon ?? tool.icon, shortcut: mode.shortcut ?? null }))
        : [{ key: tool.id, id: tool.id, mode: null, title: tool.title, icon: tool.icon, shortcut: tool.shortcut ?? null }];
    });
}

/**
 * The strip, left to right: the Summary pinned first where the chat has one, then every tab opened, in the order it
 * was opened. A tab whose view stopped being available here (a plugin switched off, a review the chat can no longer
 * take) leaves the strip; a document always stays.
 */
export function panelKeys(state, tools, context) {
  const opened = stripOf(state).filter((key) => key !== OVERVIEW && (isDocumentKey(key) ? state.documents.some((entry) => documentKey(entry.id) === key) : key === NEW_TAB || toolOf(key, tools, context)));
  const pinned = (state.pinned ?? []).filter((key) => opened.includes(key));
  return [...(hasOverview(tools, context) ? [OVERVIEW] : []), ...pinned, ...opened.filter((key) => !pinned.includes(key))];
}

/** Whether a tab is pinned: kept at the front after the Summary, and left open by Close others, to the right and all. */
export const isPinned = (state, key) => (state.pinned ?? []).includes(key);

/** Pins a tab, or unpins it. The Summary is always first and is not pinned or unpinned. */
export function togglePin(state, key) {
  if (key === OVERVIEW || key === NEW_TAB) return state;
  const pinned = state.pinned ?? [];
  return { ...state, pinned: pinned.includes(key) ? without(pinned, key) : [...pinned, key] };
}

/** Names a tab as the person chose; an empty name gives the tab its own name back. */
export function renameTab(state, key, label) {
  const labels = { ...(state.labels ?? {}) };
  const name = typeof label === "string" ? label.trim().slice(0, 80) : "";
  if (name) labels[key] = name;
  else delete labels[key];
  return { ...state, labels };
}

/**
 * Shows a second tab beside the one on screen, as Codex's split view: `key` takes the right half until the split is
 * closed or either tab closes. Splitting the tab already on screen, or the New tab, does nothing.
 */
export function splitWith(state, key) {
  if (!key || key === state.active || key === NEW_TAB) return state;
  return { ...state, open: true, split: key, visited: withOne(state.visited, key) };
}

/** Closes the split view; both tabs stay open. */
export function closeSplit(state) {
  return state.split ? { ...state, split: null } : state;
}

/** The tab shown beside the one on screen, or null. */
export function splitKey(state, tools, context) {
  const active = activeKey(state, tools, context);
  const keys = panelKeys(state, tools, context);
  return state.split && state.split !== active && keys.includes(state.split) ? state.split : null;
}

/** Whether a tab can be closed: every tab but the pinned Summary. */
export const closable = (key) => key !== OVERVIEW;

/**
 * What the panel is showing, or null when it shows nothing. A selection that is no longer on the strip falls to the
 * Summary, or without one to the first tab, rather than an empty panel.
 */
export function activeKey(state, tools, context) {
  if (!state.open) return null;
  const keys = panelKeys(state, tools, context);
  if (keys.includes(state.active)) return state.active;
  return keys[0] ?? null;
}

/**
 * The header's one panel switch. Closing keeps every tab and what it holds. Opening while the agent drives its
 * browser (`context.agentBrowsing`) shows the Browser tab. Otherwise it returns to the tab that was showing, else the
 * Summary, else the latest document (already opened, or `context.latestArtifact`: `{ source, label }`), else the first
 * tab, else the New tab to choose one from. A panel opened for the first time holding nothing but the Summary opens on
 * one New tab beside it, so the browser's address field is what it shows, as in Codex; the Summary stays pinned first
 * and closing the New tab returns to it.
 */
export function togglePanel(state, tools, context) {
  if (state.open) return { ...state, open: false };
  if (context?.agentBrowsing && toolOf("browser", tools, context)) return openTool(state, "browser", null, tools, context);
  const keys = panelKeys(state, tools, context);
  if (keys.length === 1 && keys[0] === OVERVIEW && state.active == null) return openNewTab(state);
  if (keys.includes(state.active)) return show(state, state.active);
  if (keys.includes(OVERVIEW)) return show(state, OVERVIEW);
  const latest = state.documents.at(-1);
  if (latest) return show(state, documentKey(latest.id));
  if (context.latestArtifact) return openDocument(state, context.latestArtifact.source, context.latestArtifact.label);
  if (keys[0]) return show(state, keys[0]);
  return launcherViews(tools, context).length ? openNewTab(state) : state;
}

/** Moves the panel to a tab it already holds. A tab keeps what it held (a draft, a scroll position) across the trip. */
export function selectTab(state, key) {
  return show(state.split === key ? { ...state, split: state.active } : state, key);
}

/** The key a view opens under for a request: its mode's tab when it draws modes and `payload.view` names one, else
 *  the tab of that view already showing, else its first mode's. */
function keyForRequest(asked, payload, tools, context) {
  // A built-in view a plugin stands in for (F27 `replaces`) opens the stand-in: the built-in one is not on the strip.
  const id = tools.some((entry) => entry.id === asked) ? asked : tools.find((entry) => entry.replaces === asked)?.id ?? asked;
  const tool = tools.find((entry) => entry.id === id);
  const modes = tool?.views?.(context) ?? [];
  if (modes.length < 2) return id;
  const mode = payload?.view;
  if (modes.some((entry) => entry.id === mode)) return viewKey(id, mode);
  return viewKey(id, modes[0].id);
}

/**
 * Opens a view as a tab and brings it forward; a tab already open comes forward with the new request. `payload` is
 * what the view is asked to show (a file, a pull request, a mode); each request counts, so asking twice for the same
 * thing still reaches the view. For a view with modes, the mode named by `payload.view` opens its own tab.
 */
export function openTool(state, id, payload = null, tools = [], context = {}) {
  const key = keyForRequest(id, payload, tools, context);
  const request = (state.payloads[key]?.request ?? 0) + 1;
  const strip = key === OVERVIEW ? stripOf(state) : withOne(stripOf(state), key);
  return show({ ...state, strip, payloads: { ...state.payloads, [key]: { payload, request } } }, key);
}

/** The New tab: opens it, or brings forward the one already open. */
export function openNewTab(state) {
  return show({ ...state, strip: withOne(stripOf(state), NEW_TAB) }, NEW_TAB);
}

/**
 * Turns the New tab into what was chosen on it: the view (or a browser page, `id` "browser" with the page as
 * `payload`) takes the New tab's place on the strip, or comes forward where it already is, and the New tab goes.
 */
export function replaceNewTab(state, id, payload = null, tools = [], context = {}) {
  const key = keyForRequest(id, payload, tools, context);
  const strip = stripOf(state);
  const placed = key === OVERVIEW || strip.includes(key) ? without(strip, NEW_TAB) : strip.map((entry) => (entry === NEW_TAB ? key : entry));
  const next = { ...state, strip: placed, visited: without(state.visited, NEW_TAB), split: state.split === NEW_TAB ? null : state.split ?? null };
  return openTool(next, id, payload, tools, context);
}

/** Opens a place for an agent's panel command: the tab of that place on screen, else its first view with something
 *  to show; the Preview place opens the latest document when one is open. */
export function openPlace(state, id, tools, context) {
  const views = availableTools(tools, context).filter((tool) => tool.id !== OVERVIEW && placeOf(tool.id)?.id === id);
  if (id === "preview" && state.documents.length) return show(state, documentKey(state.documents.at(-1).id));
  if (views.length === 0) return state;
  const onScreen = parseViewKey(state.active ?? "").id;
  const view = views.find((tool) => tool.id === onScreen) ?? views.find((tool) => !tool.optIn && relevantHere(tool, context)) ?? views[0];
  if (view.id === onScreen) return show(state, state.active);
  return openTool(state, view.id, null, tools, context);
}

/**
 * Opens a file or artifact as a tab and brings it forward: the one way anything is read, from a chat, the Library or
 * a note. Opening one already open brings it forward with the version asked for. `replace` swaps the document on
 * screen for this one instead of adding a tab (a list's click; ⌘-click adds one), `toggle` closes it when it is
 * already the one on screen (a list row clicked again), and `chat` is the conversation it belongs to. Past the limit
 * the document opened longest ago that is not on screen gives way. `returnTo` names the list that opened this
 * document. `agent` says the agent opened it, not the person: what they closed stays closed. `background` keeps the
 * document ready without opening the panel or changing what it shows.
 */
export function openDocument(state, source, label = "", { replace = false, toggle = false, chat = null, returnTo = null, agent = false, background = false } = {}) {
  const id = documentId(source);
  if (!id || (agent && state.closed?.includes(id))) return state;
  const key = documentKey(id);
  if (toggle && state.open && state.active === key) return closeTab(state, key, [], {});
  const existing = state.documents.find((entry) => entry.id === id);
  const entry = { id, source, ...(returnTo ? { returnTo } : {}), label: label || existing?.label || source.name || "", chat: chat ?? existing?.chat ?? null };
  const shown = state.open && isDocumentKey(state.active) ? state.documents.find((other) => documentKey(other.id) === state.active) : null;
  let documents;
  let strip = stripOf(state);
  let visited = state.visited;
  if (existing) documents = state.documents.map((other) => (other.id === id ? entry : other));
  else if (replace && shown) {
    documents = state.documents.map((other) => (other.id === shown.id ? entry : other));
    strip = strip.map((other) => (other === state.active ? key : other));
    visited = without(visited, state.active);
  } else {
    documents = [...state.documents, entry];
    strip = withOne(strip, key);
  }
  while (documents.length > DOCUMENT_LIMIT) {
    const leaving = documents.find((other) => documentKey(other.id) !== state.active && other.id !== id) ?? documents[0];
    documents = documents.filter((other) => other !== leaving);
    strip = without(strip, documentKey(leaving.id));
    visited = without(visited, documentKey(leaving.id));
  }
  strip = withOne(strip, key);
  const next = { ...state, documents, strip, visited, closed: without(state.closed ?? [], id) };
  return background ? next : show(next, key);
}

/** The document on screen, or null: what a list highlights. */
export function shownDocument(state) {
  if (!state.open || !isDocumentKey(state.active)) return null;
  return state.documents.find((entry) => documentKey(entry.id) === state.active) ?? null;
}

/**
 * Moves the panel to another place (a conversation, or a page such as the Library). Each place keeps its own panel,
 * open or hidden, with its tabs and what they held, and gets it back on return.
 */
export function enterScope(state, memory, from, to) {
  if (from === to) return { state, memory };
  if (from == null) return { state: memory[to] ?? state, memory };
  const kept = { ...memory, [from]: state };
  return { state: kept[to] ?? initialDock(), memory: kept };
}

/** Names an opened document once its title is known. */
export function labelDocument(state, id, label) {
  if (!label || !state.documents.some((entry) => entry.id === id && entry.label !== label)) return state;
  return { ...state, documents: state.documents.map((entry) => (entry.id === id ? { ...entry, label } : entry)) };
}

function remember(recent, closed) {
  return [closed, ...recent.filter((entry) => entry.key !== closed.key)].slice(0, RECENT_LIMIT);
}

/**
 * Closes tabs. A closed document is remembered as closed, so the agent does not open it again, and every closed tab
 * can be reopened from the New tab or with ⇧⌘T. When the tab on screen closes, its right-hand neighbour comes forward,
 * else the left; with no tab left the panel closes. The Summary never closes.
 */
export function closeTabs(state, keys, tools, context) {
  const leaving = new Set(keys.filter(closable));
  if (leaving.size === 0) return state;
  const before = panelKeys(state, tools, context);
  let recent = state.recent ?? [];
  let closed = state.closed ?? [];
  for (const key of before.filter((entry) => leaving.has(entry)).reverse()) {
    if (key === NEW_TAB) continue;
    const document = isDocumentKey(key) ? state.documents.find((entry) => documentKey(entry.id) === key) : null;
    recent = remember(recent, document ? { key, document: { source: document.source, label: document.label, chat: document.chat } } : { key, payload: state.payloads[key]?.payload ?? null });
    if (document) closed = withOne(closed, document.id);
  }
  const next = {
    ...state,
    strip: stripOf(state).filter((key) => !leaving.has(key)),
    documents: state.documents.filter((entry) => !leaving.has(documentKey(entry.id))),
    visited: state.visited.filter((key) => !leaving.has(key)),
    payloads: Object.fromEntries(Object.entries(state.payloads).filter(([key]) => !leaving.has(key))),
    pinned: (state.pinned ?? []).filter((key) => !leaving.has(key)),
    labels: Object.fromEntries(Object.entries(state.labels ?? {}).filter(([key]) => !leaving.has(key))),
    split: leaving.has(state.split) ? null : state.split ?? null,
    recent,
    closed,
  };
  if (!leaving.has(state.active)) return next;
  const at = before.indexOf(state.active);
  const remaining = before.filter((key) => !leaving.has(key));
  const neighbour = before.slice(at + 1).find((key) => !leaving.has(key)) ?? before.slice(0, at).reverse().find((key) => !leaving.has(key)) ?? remaining[0];
  return neighbour ? show(next, neighbour) : { ...next, open: false, active: null };
}

/** Closes one tab (its ×, middle-click, ⌘W). */
export function closeTab(state, key, tools, context) {
  return closeTabs(state, [key], tools, context);
}

/** Closes every tab but `key` (and the Summary). */
export function closeOtherTabs(state, key, tools, context) {
  return closeTabs(state, panelKeys(state, tools, context).filter((entry) => entry !== key && !isPinned(state, entry)), tools, context);
}

/** Closes the tabs to the right of `key`. */
export function closeTabsToTheRight(state, key, tools, context) {
  const keys = panelKeys(state, tools, context);
  return closeTabs(state, keys.slice(keys.indexOf(key) + 1).filter((entry) => !isPinned(state, entry)), tools, context);
}

/** Closes every tab but the Summary and the pinned ones. */
export function closeAllTabs(state, tools, context) {
  return closeTabs(state, panelKeys(state, tools, context).filter((entry) => !isPinned(state, entry)), tools, context);
}

/** Closes a document, wherever it is open (the thing was deleted, or Esc on it). */
export function closeDocument(state, id, tools, context) {
  return closeTab(state, documentKey(id), tools, context);
}

/** Esc: the document on screen is closed. Anything else stays. */
export function closeShownDocument(state, tools, context) {
  const shown = shownDocument(state);
  return shown ? closeDocument(state, shown.id, tools, context) : state;
}

/** The tabs closed most recently, newest first, that this chat can open again: what the New tab lists and ⇧⌘T reopens. */
export function recentlyClosed(state, tools, context) {
  return (state.recent ?? []).filter((entry) => entry.document || toolOf(entry.key, tools, context));
}

/** Reopens a closed tab: the newest when `key` is not given (⇧⌘T). */
export function reopenTab(state, tools, context, key = null) {
  const entry = recentlyClosed(state, tools, context).find((candidate) => key === null || candidate.key === key);
  if (!entry) return state;
  const recent = (state.recent ?? []).filter((candidate) => candidate.key !== entry.key);
  if (entry.document) return openDocument({ ...state, recent }, entry.document.source, entry.document.label, { chat: entry.document.chat });
  const { id, mode } = parseViewKey(entry.key);
  return openTool({ ...state, recent }, id, mode ? { ...(entry.payload ?? {}), view: mode } : entry.payload, tools, context);
}

/** The panel's own close: the panel goes away and every tab keeps what it holds. */
export function closePanel(state) {
  return state.open ? { ...state, open: false } : state;
}

/** The keys that keep a mounted body: every tab shown since it was opened, and the one on screen. */
export function mountedKeys(state, tools, context) {
  const keys = panelKeys(state, tools, context);
  const active = activeKey(state, tools, context);
  const split = splitKey(state, tools, context);
  return keys.filter((key) => key === active || key === split || state.visited.includes(key));
}

/**
 * Views the Mac draws inside another view, by the display map's view id: Changes, Repository, Code Review and the
 * Folder (with the shared files) are modes of the Code view, each a tab of its own, and Automations holds the
 * scheduled routines. Every other view is a tab of its own id.
 */
export const NESTED_VIEWS = {
  scheduled: { tab: "schedules", view: null },
  diffstat: { tab: "code", view: "diffstat" },
  git: { tab: "code", view: "git" },
  pr: { tab: "code", view: "pr" },
  files: { tab: "code", view: "files" },
  "task-files": { tab: "code", view: "files" },
};

function viewTarget(view, tools, context) {
  const nested = NESTED_VIEWS[view];
  const tab = nested?.tab ?? view;
  const tool = availableTools(tools, context).find((entry) => entry.id === tab);
  if (!tool) return null;
  if (nested?.view && tool.views && !tool.views(context).some((entry) => entry.id === nested.view)) return null;
  return { tab, payload: nested?.view ? { view: nested.view } : null };
}

/**
 * The view and payload that carry out an agent's show of `resource` on the Mac, from the display map's `SHOW_VIEWS`:
 * `{ tab, payload }`, or null when this chat has no such view (a pull request's review needs a cloud chat that can
 * take one; a blind comparison has no Summary). A pull request opens its review on that URL.
 */
export function showTarget(resource, showViews, tools, context) {
  const view = resource?.kind ? showViews[resource.kind] : undefined;
  const target = view ? viewTarget(view, tools, context) : null;
  if (!target) return null;
  return resource.kind === "pull_request" && resource.url && target.payload ? { tab: target.tab, payload: { ...target.payload, prUrl: resource.url } } : target;
}

/** The views a row of the Summary may land on, first offered wins: a Session with no helper has no Background
 *  tasks, so its runs open Story. The web's panel makes the same choices. */
const OPEN_CHOICES = {
  story: ["task-story"],
  background_tasks: ["subagents", "task-story"],
  files: ["task-files", "files", "code"],
  code: ["diffstat", "pr", "git", "code"],
  code_pr: ["pr", "diffstat", "git", "code"],
  browser: ["browser"],
  terminal: ["code", "browser"],
};

/**
 * The view and payload a row of the Summary opens as a tab, from the row's `open`: `{ tab, payload }`, or null for
 * what opens outside the panel (the conversation, Settings) or has no view in this chat. A pull request opens its
 * review on that URL and an output opens the shared files.
 */
export function overviewTarget(open, tools, context) {
  if (!open) return null;
  const choices = OPEN_CHOICES[open.to === "code" && open.url ? "code_pr" : open.to] ?? [];
  for (const view of choices) {
    const target = viewTarget(view, tools, context);
    if (!target) continue;
    if (view === "pr" && open.url) return { tab: target.tab, payload: { ...target.payload, prUrl: open.url } };
    if (view === "task-files") return { tab: target.tab, payload: { ...target.payload, source: "shared" } };
    return target;
  }
  return null;
}

/** The title and icon of a tab: a document's label, a mode's word (a pull request's number on its review), or the view's. */
export function tabLabel(key, state, tools, context, words = {}) {
  const named = state.labels?.[key];
  if (named) return { ...tabLabel(key, { ...state, labels: {} }, tools, context, words), title: named };
  if (isDocumentKey(key)) {
    const entry = state.documents.find((candidate) => documentKey(candidate.id) === key);
    const chip = entry ? artifactChip({ name: entry.source?.name || entry.label, mediaType: entry.source?.mediaType, format: entry.source?.format }) : null;
    return { title: entry?.label || words.preview || "Preview", icon: chip && chip.kind !== "file" ? chip.icon : "lucide-file-text" };
  }
  if (key === NEW_TAB) return { title: words.newTab ?? "New tab", icon: "lucide-square-plus" };
  const { id, mode } = parseViewKey(key);
  const tool = tools.find((entry) => entry.id === id);
  if (!tool) return { title: key, icon: "lucide-panel-right" };
  if (!mode) return { title: tool.title, icon: tool.icon };
  const found = tool.views?.(context).find((entry) => entry.id === mode);
  const prUrl = state.payloads[key]?.payload?.prUrl;
  const number = mode === "pr" && typeof prUrl === "string" ? prUrl.match(/\/pull\/(\d+)/)?.[1] : null;
  const path = mode === "code" ? state.payloads[key]?.payload?.path : null;
  const title = number ? `PR #${number}` : path ? path.split("/").pop() : found?.label ?? tool.title;
  return { title, icon: found?.icon ?? tool.icon };
}

/** The dock's views: the built-in ones and the plugin views, a plugin view that stands in for a built-in one (F27
 *  `replaces`) taking that view's order and the built-in one left out. */
export function withViewReplacements(builtIn, plugins) {
  const standIns = new Map(plugins.flatMap((tab) => (tab.replaces && builtIn.some((entry) => entry.id === tab.replaces) ? [[tab.replaces, tab]] : [])));
  return [
    ...builtIn.map((tab) => (standIns.has(tab.id) ? { ...standIns.get(tab.id), order: tab.order } : tab)),
    ...plugins.filter((tab) => !(tab.replaces && standIns.get(tab.replaces) === tab)),
  ];
}

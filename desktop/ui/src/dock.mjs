import { firstShow, showFits } from "./web-panel-show.mjs";
import { DISPLAY_MAP, SHOW_VIEWS, byPlace } from "./web-display-map.mjs";
import { isBlindChat } from "./comparison-result-model.mjs";
import { html, useEffect, useRef, useState } from "htm/preact/standalone";
import { Icon } from "./icons.mjs";
import { app, auth, on } from "./bridge.mjs";
import { notify } from "./notices.mjs";
import { Steps } from "./transcript.mjs";
import { BrowserPanel, browserPages } from "./browser-panel.mjs";
import { hasAgentBrowser } from "./agent-browser.mjs";
import { browserActivity, browserAutoOpen, browserSteps } from "./panel-model.mjs";
import { documentCloseGuard, waitForDocumentDrafts } from "./drafts.mjs";
import { CLOSE_GUARD_COPY } from "./web-view-contract.mjs";
import { DOCK_MIN_PX, clampDockWidth, dockMaxWidth, readDockWidth, steppedDockWidth, writeDockWidth } from "./dock-width.mjs";
import { ConfirmDialog, IconButton, StatePanel } from "./parts.mjs";
import { BrowserStart, BrowserToolbar, useSignedInSites } from "./browser-toolbar.mjs";
import { ResourceItem } from "./resource-item.mjs";
import { showMenu } from "./menu.mjs";
import { readRecentPages, rememberPage, resolveAddress } from "./web-browser-address.mjs";
import { t } from "./i18n.mjs";
import { openPage } from "./pages.mjs";
import {
  NEW_TAB, OVERVIEW, activeKey, closable, closeAllTabs, closeDocument, closeOtherTabs, closePanel, closeShownDocument, closeTab, closeTabsToTheRight, documentId, documentKey, enterScope, hasOverview,
  initialDock, isDocumentKey, isPinned, labelDocument, launcherViews, mountedKeys, openDocument, openNewTab, openPlace, openTool, overviewTarget, panelKeys, parseViewKey, recentlyClosed, renameTab, reopenTab, replaceNewTab, selectTab,
  NESTED_VIEWS, closeSplit, showTarget, shownDocument, splitKey, splitWith, tabLabel, togglePanel, togglePin, viewKey, withViewReplacements,
} from "./dock-model.mjs";

let documentRenderer = null;

function registeredTabs() {
  return (registeredTabs.list ??= []);
}

// One panel state on screen at a time: each chat and page keeps its own, with what its views held, and gets it back (`enterScope`).
let dock = initialDock();
let scope = null;
let scopeChat = null;
let scopeContext = { chat: null };
let toolMemory = {};
const watchers = new Set();
let documentOpener = null;
const setDock = (change) => {
  const next = typeof change === "function" ? change(dock) : change;
  if (next === dock) return;
  const leavingDocument = shownDocument(dock) && !shownDocument(next);
  const focus = document.activeElement;
  const opener = documentOpener;
  dock = next;
  watchers.forEach((watch) => watch(dock));
  if (leavingDocument && opener && (focus === document.body || focus?.closest(".dock-panel"))) {
    requestAnimationFrame(() => {
      if (shownDocument(dock) || !opener.isConnected || !opener.getClientRects().length) return;
      if (document.activeElement !== document.body && document.activeElement !== focus) return;
      opener.focus({ preventScroll: true });
    });
  }
};
let closing = null;
const redrawDock = () => watchers.forEach((watch) => watch(dock));
const closeDocumentAsking = (id, close) => {
  if (documentCloseGuard.verdict([id]).close) close();
  else {
    closing = { id, close };
    redrawDock();
  }
};
const toolsFor = (context) => (context?.chat ? withViewReplacements(registeredTabs(), context.pluginViews ?? []) : []);

let accountGeneration;
void auth.state().then(({ generation }) => { accountGeneration ??= generation; }, () => {});
on("auth:changed", ({ generation }) => {
  if (generation === accountGeneration && generation !== undefined) return;
  accountGeneration = generation;
  scope = null;
  scopeChat = null;
  scopeContext = { chat: null };
  toolMemory = {};
  documentOpener = null;
  closing = null;
  setDock(initialDock());
});

/**
 * Adds a view to the panel beside a conversation: a tab of its own once opened. `render` receives
 * `{ chat, agentName, modelName, thread, payload, active, close, openTool, navigation }`, where `navigation` is the
 * panel's own (`open(row.open, title)`: what a row of the Summary opens); `icon` names an icon in icons.mjs;
 * `available({ chat, thread })`, when given, keeps the view out of the panel while it is false; `relevant(context)`
 * keeps it out of the New tab until there is something to show; `optIn` and `launch` list it there whatever it holds;
 * `views(context)` are its modes (`[{ id, label, icon }]`), each a tab of its own; `flush` hands the view the whole
 * body, with no padding and no scrolling of its own; `ownHeader` means the view draws a toolbar row of its own under
 * the strip (the browser's), and on a page with no strip gets `panelControls` (`fullscreen`, `toggleFullscreen`,
 * `close`) to put in it; `headerAside(context)` is drawn at the end of the strip while the view is on screen (the
 * Summary's people); `badge(context)` and `live(context)` mark its tab with a count or a running dot; `size` is
 * `narrow` or `medium` for a view that opens narrower than a page; `shortcut` is the key the New tab shows beside it;
 * `order` places it among the views (lower first; the web's order); `hosts`, when given, names the apps that list it,
 * and one that leaves out the Mac is not listed here. A view the shared display map names (`view.<id>`) takes its
 * word and icon from there, so it reads the same on the Mac as on the web.
 */
export function registerDockTab(tab) {
  const registered = registeredTabs();
  if (registered.some((existing) => existing.id === tab.id)) return;
  const shared = DISPLAY_MAP[`view.${tab.id}`];
  registered.push(shared ? { ...tab, title: t(shared.label), icon: shared.icon } : tab);
  registered.sort((a, b) => (a.order ?? 500) - (b.order ?? 500));
}

/**
 * Sets what an opened document shows. `render` receives the view context plus
 * `{ source, active, close, onLabel }`, where `onLabel(title)` names the document.
 */
export function registerDocumentRenderer(render) {
  documentRenderer = render;
}

/** Opens a view as a tab of the panel beside the conversation on screen, handing `payload` to its `render`. */
export function openDockTab(id, payload = null) {
  if (!scopeChat) return;
  setDock((current) => openTool(current, id, payload, toolsFor(scopeContext), scopeContext));
}

/**
 * Opens a file, artifact or note in the panel, from anywhere. `options` are
 * the model's: `replace` swaps the document on screen, `toggle` closes it when
 * it is already showing, `chat` names the conversation it belongs to (the one
 * on screen when not given).
 */
export function openDockDocument(source, label = "", options = {}) {
  // The panel opens for the agent only for a finished result, and only where it fits beside the chat (RFC-0182).
  if (options.agent && !options.background && !showFits(window.innerWidth)) options = { ...options, background: true };
  const focus = document.activeElement;
  if (options.agent) keepFocus(focus);
  else if (focus && focus !== document.body && !focus.closest(".dock-panel")) documentOpener = focus;
  setDock((current) => openDocument(current, source, label, { ...options, chat: options.chat ?? scopeChat }));
}

const FOCUS_HELD_MS = 2000;

function keepFocus(element) {
  if (!element || element === document.body || element.closest(".dock-panel")) return;
  const back = (event) => { if (event.target?.closest?.(".dock-panel") && element.isConnected) element.focus({ preventScroll: true }); };
  const stop = () => {
    document.removeEventListener("focusin", back);
    document.removeEventListener("pointerdown", stop, true);
  };
  document.addEventListener("focusin", back);
  document.addEventListener("pointerdown", stop, true);
  setTimeout(stop, FOCUS_HELD_MS);
}

/** Closes a document, wherever it is open: the thing was deleted. */
export function closeDockDocument(source) {
  const id = documentId(source);
  if (id) setDock((current) => (current.documents.some((entry) => entry.id === id) ? closeDocument(current, id, toolsFor(scopeContext), scopeContext) : current));
}

/** Returns to the page behind the panel, keeping its documents. */
export async function hideDockPanel(canLeave = () => true) {
  const leaving = dock;
  const receipt = await waitForDocumentDrafts();
  if (!receipt.ready || dock !== leaving || !canLeave()) return false;
  setDock(closePanel);
  return true;
}

/** The document the panel is showing, or null; lists highlight its row. */
export function useShownDocument() {
  const [state] = useDock();
  return shownDocument(state);
}

/**
 * The window's one panel state, bound to the place on screen: `place` is the
 * conversation's id, or a page's; `chat` is that conversation, or null on a
 * page. Moving to another place keeps the documents and brings back that
 * place's own views.
 */
let pendingTab = null;

/**
 * Opens a tab in the panel of the chat `id` names (its own id or its session's) once that chat is on screen: what a
 * window opened by Open in new window carries. `{ tab, payload, document }` as the tab's menu sent it.
 */
export function openTabWhenShown(id, spec) {
  pendingTab = { id, spec };
}

function takePendingTab(chat, context) {
  if (!pendingTab || !chat || (chat.id !== pendingTab.id && chat.sessionId !== pendingTab.id)) return;
  if (context?.pluginViews?.loading) return;
  const { spec } = pendingTab;
  pendingTab = null;
  queueMicrotask(() => {
    if (spec.document?.source) openDockDocument(spec.document.source, spec.document.label ?? "", { chat });
    else {
      const { id, mode } = parseViewKey(spec.tab);
      if (id) setDock((current) => openTool(current, id, mode ? { ...(spec.payload ?? {}), view: mode } : spec.payload ?? null, toolsFor(context), context));
    }
  });
}

export function useDock(place = null, chat = null, context = null) {
  const [, redraw] = useState(0);
  useEffect(() => {
    const watch = () => redraw((count) => count + 1);
    watchers.add(watch);
    return () => watchers.delete(watch);
  }, []);
  if (place !== null) {
    if (place !== scope) {
      const moved = enterScope(dock, toolMemory, scope, place);
      toolMemory = moved.memory;
      scope = place;
      if (moved.state !== dock) {
        dock = moved.state;
        queueMicrotask(() => watchers.forEach((watch) => watch(dock)));
      }
    }
    scopeChat = chat;
    scopeContext = context ?? { chat };
    takePendingTab(chat, scopeContext);
  }
  return [dock, setDock];
}

/**
 * A page's reader: documents only, since tools belong to conversations. A document fills the page's own reading space
 * and Back returns to the page, so it reads the same from Files, Plugins › Skills, Settings › Memory or a listing.
 */
export function PlaceDock({ place }) {
  const [state, setState] = useDock(place, null, PAGE_CONTEXT);
  const origin = shownDocument(state)?.returnTo;
  const files = place === "page:library";
  const back = {
    label: origin?.label ? t("Back to {folder}", { folder: origin.label }) : files ? t("Back to Files") : t("Back"),
    onClick: async () => {
      if (!await hideDockPanel()) return;
      if (files && origin?.section) openPage("library", { section: origin.section });
    },
  };
  return html`<${Dock} state=${state} setState=${setState} context=${PAGE_CONTEXT} back=${back} />`;
}

const PANEL_EXPAND_EVENT = "agentsky:panel-expand";
const RENAME_EVENT = "agentsky:panel-rename";
const PANEL_WIDTH_EVENT = "agentsky:panel-width";
const PAGE_CONTEXT = { chat: null };
const UNFILED = { id: "library" };

window.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
  const target = event.target instanceof Element ? event.target : null;
  if (target?.closest("input, textarea, select, [contenteditable=''], [contenteditable='true'], [role='dialog'], .menu")) return;
  if (document.querySelector("[aria-modal='true']")) return;
  const shown = shownDocument(dock);
  if (!shown) return;
  event.preventDefault();
  closeDocumentAsking(shown.id, () => setDock((current) => closeShownDocument(current, toolsFor(scopeContext), scopeContext)));
});

let firstDockShow;

/** Carries out a request to show something in the panel of the chat on screen, leaving the person's focus where it is. */
export function showInDock(event) {
  const resource = event.resource;
  // A new version already opens through the chat's artifact list; a second opener would open it twice.
  firstDockShow ??= firstShow();
  if (!resource || resource.automatic || !firstDockShow(event.id) || !showFits(window.innerWidth)) return;
  if (resource.kind === "artifact") {
    openDockDocument({ platformArtifactId: resource.id, ...(resource.version ? { version: resource.version } : {}) }, "", { agent: true });
    return;
  }
  const target = showTarget(resource, SHOW_VIEWS, toolsFor(scopeContext), scopeContext);
  if (!target) return;
  // The agent's show never takes the person's focus: whatever they were typing in keeps it.
  keepFocus(document.activeElement);
  openDockTab(target.tab, target.payload);
}

/** Shows or hides the panel beside the chat on screen: the switch's job, for the View menu. */
export function toggleDockPanel() {
  if (scopeContext.chat) setDock((current) => togglePanel(current, toolsFor(scopeContext), scopeContext));
}

const TAB_ACTIONS = {
  new_tab: (state) => openNewTab(state),
  close_tab: (state, tools, context) => { const key = activeKey(state, tools, context); return key ? closeTab(state, key, tools, context) : state; },
  close_other_tabs: (state, tools, context) => { const key = activeKey(state, tools, context); return key ? closeOtherTabs(state, key, tools, context) : state; },
  close_tabs_to_the_right: (state, tools, context) => { const key = activeKey(state, tools, context); return key ? closeTabsToTheRight(state, key, tools, context) : state; },
  close_all_tabs: (state, tools, context) => closeAllTabs(state, tools, context),
  reopen_tab: (state, tools, context) => reopenTab(state, tools, context),
  pin_tab: (state, tools, context) => { const key = activeKey(state, tools, context); return key && !isPinned(state, key) ? togglePin(state, key) : state; },
  unpin_tab: (state, tools, context) => { const key = activeKey(state, tools, context); return key && isPinned(state, key) ? togglePin(state, key) : state; },
  rename_tab: (state, tools, context, command) => { const key = activeKey(state, tools, context); return key && closable(key) ? renameTab(state, key, command.name ?? "") : state; },
  close_split: (state) => closeSplit(state),
  split: (state, tools, context, command) => {
    const nested = NESTED_VIEWS[command.tab];
    const key = nested?.view ? viewKey(nested.tab, nested.view) : command.tab;
    const found = panelKeys(state, tools, context).find((entry) => entry === key || entry.startsWith(`${key}:`));
    return found ? splitWith(state, found) : state;
  },
};

/** Carries out what an agent asked of the panel beside the chat on screen: the switch, a place, a mode of the view on screen, Expand and the width. */
export function panelCommand({ action, place, panelView, width, name, tab }) {
  if (!scopeContext.chat) return;
  const tools = toolsFor(scopeContext);
  if (action === "close") setDock(closePanel);
  if (TAB_ACTIONS[action]) {
    setDock((current) => TAB_ACTIONS[action](current.open ? current : togglePanel(current, tools, scopeContext), tools, scopeContext, { name, tab }));
    return;
  }
  if (place) setDock((current) => openPlace(current, place, tools, scopeContext));
  else if (action === "open" || action === "expand") setDock((current) => (current.open ? current : togglePanel(current, tools, scopeContext)));
  if (panelView) setDock((current) => {
    const { id } = parseViewKey(activeKey(current, tools, scopeContext) ?? "");
    const modes = tools.find((tool) => tool.id === id)?.views?.(scopeContext) ?? [];
    return modes.some((mode) => mode.id === panelView) ? openTool(current, id, { view: panelView }, tools, scopeContext) : current;
  });
  if (width) window.dispatchEvent(new CustomEvent(PANEL_WIDTH_EVENT, { detail: width }));
  if (action === "expand" || action === "collapse") window.dispatchEvent(new CustomEvent(PANEL_EXPAND_EVENT, { detail: action === "expand" }));
}

/** The chat header's one panel switch, in the same place on every chat; it reads pressed while the panel is open. */
export function DockToggle({ state, setState, context }) {
  const tabs = toolsFor(context);
  const offered = state.documents.length > 0 || Boolean(context.latestArtifact) || panelKeys(state, tabs, context).length > 0 || launcherViews(tabs, context).length > 0;
  const words = !offered ? t("Nothing to show in the side panel yet") : state.open ? t("Hide side panel (⌥⌘B)") : t("Show side panel (⌥⌘B)");
  return html`
    <button type="button" class=${`ui-button ${state.open ? "is-on" : ""}`} data-variant="ghost" data-size="icon-sm" data-panel-toggle aria-label=${words} aria-pressed=${state.open} aria-disabled=${!offered} data-tooltip=${words} onClick=${() => { if (offered) setState((current) => togglePanel(current, tabs, context)); }}>
      <${Icon} name="lucide-panel-right" />
    </button>
  `;
}

function useDockWidth(panel, shown) {
  const [width, setWidth] = useState(() => readDockWidth(localStorage));
  const [measured, setMeasured] = useState(null);
  useEffect(() => {
    const element = panel.current;
    const row = element?.parentElement;
    if (!shown || !element || !row) return undefined;
    const measure = () => setMeasured({ panel: Math.round(element.getBoundingClientRect().width), row: Math.round(row.getBoundingClientRect().width) });
    const sizes = new ResizeObserver(measure);
    sizes.observe(element);
    sizes.observe(row);
    measure();
    return () => sizes.disconnect();
  }, [shown]);

  const keep = (next) => {
    setWidth(next);
    writeDockWidth(localStorage, next);
  };
  const reset = () => keep(null);
  useEffect(() => {
    const asked = (event) => { if (panel.current) keep(clampDockWidth(event.detail, panel.current.parentElement.getBoundingClientRect().width)); };
    window.addEventListener(PANEL_WIDTH_EVENT, asked);
    return () => window.removeEventListener(PANEL_WIDTH_EVENT, asked);
  }, []);

  const onPointerDown = (event) => {
    if (event.button !== 0 || !panel.current) return;
    event.preventDefault();
    const handle = event.currentTarget;
    const right = panel.current.getBoundingClientRect().right;
    const rowPx = panel.current.parentElement.getBoundingClientRect().width;
    let latest = null;
    const move = (moved) => {
      latest = clampDockWidth(right - moved.clientX, rowPx);
      setWidth(latest);
    };
    const end = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", end);
      handle.removeEventListener("pointercancel", end);
      handle.removeEventListener("lostpointercapture", end);
      delete document.documentElement.dataset.panelResizing;
      if (latest != null) writeDockWidth(localStorage, latest);
    };
    handle.setPointerCapture(event.pointerId);
    document.documentElement.dataset.panelResizing = "";
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", end);
    handle.addEventListener("pointercancel", end);
    handle.addEventListener("lostpointercapture", end);
  };

  const onKeyDown = (event) => {
    if (!panel.current) return;
    const rowPx = panel.current.parentElement.getBoundingClientRect().width;
    const next = steppedDockWidth(event.key, panel.current.getBoundingClientRect().width, rowPx);
    if (next === null) return;
    event.preventDefault();
    if (next === "reset") reset();
    else keep(next);
  };

  return { width, measured, reset, onPointerDown, onKeyDown };
}

function ResizeHandle({ sizing }) {
  const { measured } = sizing;
  return html`
    <div class="dock-resize" role="separator" aria-orientation="vertical" aria-label=${t("Resize panel")} tabindex="0"
      aria-valuenow=${measured?.panel} aria-valuemin=${DOCK_MIN_PX} aria-valuemax=${measured ? Math.max(measured.panel, dockMaxWidth(measured.row)) : undefined}
      data-tooltip=${t("Drag to resize · double-click to reset")}
      onPointerDown=${sizing.onPointerDown} onKeyDown=${sizing.onKeyDown} onDblClick=${sizing.reset}></div>
  `;
}

/** Expands the panel over the chat, or returns it. It lives in the shown view's own header. */
export function ExpandPanelButton({ fullscreen, onToggle }) {
  return html`<${IconButton} icon=${fullscreen ? "lucide-minimize-2" : "lucide-maximize-2"} label=${fullscreen ? t("Exit full-screen panel") : t("Expand panel to full screen")} aria-pressed=${fullscreen} class=${fullscreen ? "is-on" : ""} onClick=${onToggle} />`;
}

function DraftCloseQuestion() {
  const [, redraw] = useState(0);
  useEffect(() => documentCloseGuard.subscribe(() => redraw((count) => count + 1)), []);
  if (!closing) return null;
  const { id, close } = closing;
  const verdict = documentCloseGuard.verdict([id]);
  const saving = !verdict.close && verdict.saving;
  const dismiss = () => {
    closing = null;
    redrawDock();
  };
  const confirm = async () => {
    if (documentCloseGuard.verdict([id]).saving) return;
    closing = null;
    await documentCloseGuard.discard([id]);
    close();
  };
  return html`<${ConfirmDialog} title=${t(CLOSE_GUARD_COPY.title)} description=${t(CLOSE_GUARD_COPY.description)} tone="danger" cancelAutoFocus
    confirmLabel=${saving ? t(CLOSE_GUARD_COPY.saving) : t(CLOSE_GUARD_COPY.confirm)} disabled=${saving} onClose=${dismiss} onConfirm=${confirm} />`;
}

let overviewOpener = () => false;

/** Sets how a row of the Summary that leaves the panel is carried out: `open(row.open, context)` answers whether it
 *  went anywhere (the card in the conversation, or the page that settles it). */
export function registerOverviewOpener(open) {
  overviewOpener = open;
}

function closeKeyAsking(key, close) {
  if (!isDocumentKey(key)) {
    close();
    return;
  }
  const entry = dock.documents.find((candidate) => documentKey(candidate.id) === key);
  if (entry) closeDocumentAsking(entry.id, close);
  else close();
}

function newWindowTarget(key, state, context) {
  const chat = context.chat;
  if (!chat || key === NEW_TAB) return null;
  const target = chat.local ? { view: "local", id: chat.id } : chat.sessionId ? { view: "session", id: chat.sessionId } : { view: "chat", id: chat.id };
  if (isDocumentKey(key)) {
    const entry = state.documents.find((candidate) => documentKey(candidate.id) === key);
    return entry ? { ...target, tab: key, document: { source: entry.source, label: entry.label } } : null;
  }
  return { ...target, tab: key, payload: state.payloads[key]?.payload ?? null };
}

/** The chats whose browser view already opened by itself once. */
const autoOpenedBrowsers = new Set();

function sizeOf(key, tools, keys) {
  if (!key) return null;
  if (key === OVERVIEW) return keys.length > 1 ? null : "narrow";
  const tool = tools.find((entry) => entry.id === parseViewKey(key).id);
  return tool?.size ?? null;
}

function useStripEdges(strip, changes) {
  const [edges, setEdges] = useState({ left: false, right: false });
  useEffect(() => {
    const node = strip.current;
    if (!node) return undefined;
    const measure = () => {
      const left = node.scrollLeft > 1;
      const right = node.scrollLeft + node.clientWidth < node.scrollWidth - 1;
      setEdges((current) => (current.left === left && current.right === right ? current : { left, right }));
    };
    const wheel = (event) => {
      if (Math.abs(event.deltaY) <= Math.abs(event.deltaX) || node.scrollWidth <= node.clientWidth) return;
      node.scrollLeft += event.deltaY;
      event.preventDefault();
    };
    measure();
    node.addEventListener("scroll", measure, { passive: true });
    node.addEventListener("wheel", wheel, { passive: false });
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    for (const child of node.children) observer.observe(child);
    return () => {
      node.removeEventListener("scroll", measure);
      node.removeEventListener("wheel", wheel);
      observer.disconnect();
    };
  }, changes);
  return edges;
}

function Tab({ tabKey, title, icon, badge, live, on, fixed, pinned, split, onSelect, onClose, onMenu, onRename }) {
  const [editing, setEditing] = useState(false);
  const field = useRef(null);
  useEffect(() => { if (editing) field.current?.select(); }, [editing]);
  useEffect(() => {
    const ask = (event) => { if (event.detail === tabKey && onRename) setEditing(true); };
    window.addEventListener(RENAME_EVENT, ask);
    return () => window.removeEventListener(RENAME_EVENT, ask);
  }, [tabKey, onRename]);
  const finish = (value) => {
    setEditing(false);
    if (value !== null) onRename?.(value);
  };
  return html`
    <div class=${`dock-tab ${on ? "is-on" : ""} ${fixed ? "is-fixed" : ""} ${pinned ? "is-pinned" : ""} ${split ? "is-split" : ""}`} role="presentation" data-dock-tab=${tabKey}
      onAuxClick=${(event) => { if (event.button === 1 && !fixed) { event.preventDefault(); onClose(); } }}
      onContextMenu=${(event) => { event.preventDefault(); onMenu(event); }}>
      ${editing ? html`<input ref=${field} class="dock-tab-rename" value=${title} aria-label=${t("Tab name")} maxlength="80"
          onKeyDown=${(event) => { if (event.key === "Enter") finish(event.currentTarget.value); else if (event.key === "Escape") { event.stopPropagation(); finish(null); } }}
          onBlur=${(event) => finish(event.currentTarget.value)} />`
        : html`<button type="button" role="tab" class="dock-tab-label" aria-selected=${on} data-tooltip-overflow=${title} onClick=${onSelect} onDblClick=${() => { if (onRename) setEditing(true); }}>
        <${Icon} name=${icon} size=${14} />
        <span class="dock-tab-title">${title}</span>
        ${pinned ? html`<${Icon} name="lucide-pin" size=${11} class="dock-tab-pin" aria-label=${t("Pinned")} />` : null}
        ${live ? html`<span class="dock-tab-live" role="img" aria-label=${t("Running")}></span>` : null}
        ${badge ? html`<span class="chip">${badge}</span>` : null}
      </button>`}
      ${fixed || editing ? null : html`<button type="button" class="dock-tab-close" tabindex="-1" aria-label=${t("Close {name} tab", { name: title })} data-tooltip=${t("Close tab (⌘W)")} onClick=${(event) => { event.stopPropagation(); onClose(); }}>
        <${Icon} name="close" size=${12} />
      </button>`}
    </div>
  `;
}

/**
 * The New tab, as Codex's: a browser start page. The browser's one toolbar row with the caret in its address field,
 * then one scroll: the sites an empty browser lists (`BrowserStart`), and under them the views this chat can open, the
 * plugin views and the tabs closed lately, in the overview's row style. An address and Return turn this tab into a
 * browser page; a row turns it into that view. Where the chat has no browser, Return says why in one line.
 */
function NewTab({ views, plugins, open, closed, signedIn, session, canBrowse, onView, onBrowser, onReopen }) {
  const [query, setQuery] = useState("");
  const [notice, setNotice] = useState(null);
  const input = useRef(null);
  useEffect(() => { input.current?.focus({ preventScroll: true }); }, []);
  const match = (title) => !query.trim() || title.toLowerCase().includes(query.trim().toLowerCase());
  const go = (text) => {
    const address = resolveAddress(text);
    if (!address) return;
    if (!canBrowse) { setNotice(t("The browser opens once this chat has started.")); return; }
    if (address.kind === "page") rememberPage({ url: address.url, title: address.title, openedAt: Date.now() });
    onBrowser(address.kind === "session" ? { port: address.port, path: address.path } : { url: address.url });
  };
  const row = ({ key, icon, title, mark = null, shortcut = null, onSelect }) => html`
    <${ResourceItem} key=${key} class="overview-row">
      <button type="button" class="row" data-new-tab-view=${key} data-tooltip-overflow=${title} onClick=${onSelect}>
        <${Icon} name=${icon} size=${16} />
        <span class="overview-text"><strong>${title}</strong></span>
        ${mark ? html`<span class="overview-mark">${mark}</span>` : null}
        ${shortcut ? html`<kbd class="overview-mark">${shortcut}</kbd>` : null}
      </button>
    </${ResourceItem}>`;
  const viewRow = (view, mark) => row({ key: view.key, icon: view.icon, title: view.title, mark: open.includes(view.key) ? t("Open") : mark, shortcut: view.shortcut, onSelect: () => onView(view) });
  const sections = [
    ...byPlace(views.filter((view) => match(view.title))).map((group) => ({ id: group.place ?? "other", title: group.title ?? "Views", rows: group.items.map((view) => viewRow(view, null)) })),
    { id: "plugins", title: "Plugins", rows: plugins.filter((view) => match(view.title)).map((view) => viewRow(view, null)) },
    { id: "closed", title: "Recently closed", rows: closed.filter((entry) => match(entry.title)).map((entry, at) => row({ key: `closed:${entry.key}`, icon: entry.icon, title: entry.title, shortcut: at === 0 ? "⇧⌘T" : null, onSelect: () => onReopen(entry.key) })) },
  ].filter((section) => section.rows.length > 0);
  return html`
    <div class="browser new-tab" data-new-tab>
      <${BrowserToolbar} address=${{ value: query, inputRef: input, invalid: Boolean(notice), onInput: (value) => { setQuery(value); setNotice(null); }, onSubmit: () => go(query) }} />
      <div class="browser-content">
        ${notice ? html`<${StatePanel} kind="error" inline data-new-tab-notice>${notice}</${StatePanel}>` : null}
        <${BrowserStart} signedIn=${signedIn} session=${session} recent=${readRecentPages(localStorage)} query=${query} onOpen=${go}>
          ${sections.map((section) => html`<section key=${section.id} class="overview-section new-tab-views" data-new-tab-place=${section.id} aria-labelledby=${`new-tab-${section.id}`}>
            <h3 id=${`new-tab-${section.id}`}>${t(section.title)}</h3>
            <ul class="overview-rows">${section.rows}</ul>
          </section>`)}
        </${BrowserStart}>
      </div>
    </div>
  `;
}

/**
 * The panel itself, beside the messages: a strip of tabs, as Codex's side panel. A chat with a Summary pins it first;
 * every view, document, pull request and plugin view it opens is a tab of its own after it, closed with its × (or
 * middle-click, ⌘W), the strip's menu closes others, to the right or all, and the + opens the New tab. A page's reader
 * shows documents only, with `back` to the page.
 */
export function Dock({ state, setState, context, back = null }) {
  const tabs = toolsFor(context);
  const [fullscreen, setFullscreen] = useState(false);
  const [askCloseAll, setAskCloseAll] = useState(false);
  const signedIn = useSignedInSites();
  const panel = useRef(null);
  const strip = useRef(null);
  const keys = panelKeys(state, tabs, context);
  const active = activeKey(state, tabs, context);
  const selected = activeKey({ ...state, open: true }, tabs, context);
  const sizing = useDockWidth(panel, Boolean(active) && !fullscreen);
  const mounted = mountedKeys(state, tabs, context);
  const showStrip = Boolean(context.chat);
  const browserTool = tabs.find((tool) => tool.id === "browser");
  const pages = keys.includes("browser") ? browserTool?.pages?.(context) ?? null : null;
  const [, redrawPages] = useState(0);
  useEffect(() => pages?.subscribe(() => redrawPages((count) => count + 1)), [pages]);
  const pageList = pages?.snapshot().tabs ?? [];
  const split = splitKey(state, tabs, context);
  const edges = useStripEdges(strip, [active, keys.length, pageList.length]);
  useEffect(() => { if (!state.open) setFullscreen(false); }, [state.open]);
  useEffect(() => {
    if (state.open) strip.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [active, keys.length, state.open]);
  const steps = browserSteps(context.thread?.items);
  const browsing = useRef(null);
  useEffect(() => {
    const reading = browserAutoOpen(browsing.current, { chatId: context.chat?.id ?? null, steps, running: context.thread?.status === "running" }, autoOpenedBrowsers);
    browsing.current = reading.seen;
    if (!reading.open) return;
    autoOpenedBrowsers.add(context.chat.id);
    openDockTab("browser");
  }, [context.chat?.id, steps]);
  useEffect(() => {
    const expand = (event) => setFullscreen(event.detail === true);
    window.addEventListener(PANEL_EXPAND_EVENT, expand);
    return () => window.removeEventListener(PANEL_EXPAND_EVENT, expand);
  }, []);
  useEffect(() => {
    if (!fullscreen) return undefined;
    const exit = (event) => {
      if (event.key !== "Escape" || event.isComposing || document.querySelector("[aria-modal='true']")) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      setFullscreen(false);
    };
    window.addEventListener("keydown", exit, true);
    return () => window.removeEventListener("keydown", exit, true);
  }, [fullscreen]);
  const update = (change) => setState((current) => change(current));
  const close = () => update(closePanel);
  if (!selected || mounted.length === 0) return null;

  const words = { preview: t("Preview"), newTab: t("New tab") };
  const labelOf = (key) => tabLabel(key, state, tabs, context, words);
  const closeOne = (key) => closeKeyAsking(key, () => update((current) => closeTab(current, key, tabs, context)));
  const navigation = {
    open: (open, title = "") => {
      if (open?.to === "files" && open.artifact_id) {
        update((current) => openDocument(current, { platformArtifactId: open.artifact_id, ...(open.version ? { version: open.version } : {}) }, title, { chat: context.chat }));
        return true;
      }
      if (open?.to === "artifact" && open.artifact_id) {
        update((current) => openDocument(current, { artifactId: open.artifact_id, ...(open.version ? { version: open.version } : {}) }, title, { chat: context.chat }));
        return true;
      }
      const target = overviewTarget(open, tabs, context);
      if (!target) return overviewOpener(open, context);
      update((current) => openTool(current, target.tab, target.payload, tabs, context));
      return true;
    },
  };

  const tabMenu = (key, event) => {
    const at = keys.indexOf(key);
    const outside = newWindowTarget(key, state, context);
    const others = keys.some((entry) => entry !== key && closable(entry) && !isPinned(state, entry));
    const right = keys.slice(at + 1).some((entry) => closable(entry) && !isPinned(state, entry));
    const rows = [
      ...(closable(key) ? [{ label: t("Close"), detail: "⌘W", action: () => closeOne(key) }] : []),
      ...(others ? [{ label: t("Close other tabs"), action: () => update((current) => closeOtherTabs(current, key, tabs, context)) }] : []),
      ...(right ? [{ label: t("Close tabs to the right"), action: () => update((current) => closeTabsToTheRight(current, key, tabs, context)) }] : []),
      ...(others ? [{ label: t("Close all tabs…"), action: () => setAskCloseAll(true) }] : []),
      ...(closable(key) && key !== NEW_TAB ? [
        { separator: true },
        { label: isPinned(state, key) ? t("Unpin tab") : t("Pin tab"), action: () => update((current) => togglePin(current, key)) },
        { label: t("Rename…"), action: () => window.dispatchEvent(new CustomEvent(RENAME_EVENT, { detail: key })) },
      ] : []),
      ...(split === key || (split && key === active)
        ? [{ label: t("Close split view"), action: () => update(closeSplit) }]
        : key !== active && key !== NEW_TAB ? [{ label: t("Open in split view"), action: () => update((current) => splitWith(current, key)) }] : []),
      ...(outside ? [{ label: t("Open in new window"), action: () => void app.openWindow(outside).catch(() => notify("That tab could not be opened in a new window.", { tone: "danger" })) }] : []),
    ];
    void showMenu({ anchor: new DOMRect(event.clientX, event.clientY, 0, 0), rows, inlineDetail: true, label: labelOf(key).title });
  };

  const body = (key) => {
    const on = key === active || key === split;
    if (isDocumentKey(key)) {
      const entry = state.documents.find((candidate) => documentKey(candidate.id) === key);
      return html`
        <div key=${key} class="dock-body dock-body-flush" hidden=${!on} data-split-pane=${key === split ? "" : undefined}>
          ${documentRenderer?.({ ...context, chat: entry.chat && entry.chat.id !== context.chat?.id ? entry.chat : context.chat ?? entry.chat ?? UNFILED, source: entry.source, active: on, panelControls: showStrip ? { showTabs: true } : { showTabs: false, fullscreen, toggleFullscreen: () => setFullscreen(!fullscreen), back }, close: () => closeOne(key), onLabel: (label) => update((current) => labelDocument(current, entry.id, label)) })}
        </div>
      `;
    }
    if (key === NEW_TAB) {
      const views = launcherViews(tabs, context, keys);
      const closed = recentlyClosed(state, tabs, context).map((entry) => ({ key: entry.key, ...(entry.document ? { title: entry.document.label || t("Preview"), icon: "lucide-file-text" } : labelOf(entry.key)) }));
      const session = [...browserActivity(context.thread?.items ?? []).actions.map((action) => ({ url: action.url })).reverse(), ...pageList.map((page) => ({ url: `http://${pages.label(page)}`, title: page.title }))].filter((site) => site.url);
      const into = (id, payload) => update((current) => replaceNewTab(current, id, payload, tabs, context));
      return html`<div key=${key} class="dock-body dock-body-flush" hidden=${!on} data-split-pane=${key === split ? "" : undefined}>
        <${NewTab} views=${views.filter((view) => !view.id.startsWith("plugin:"))} plugins=${views.filter((view) => view.id.startsWith("plugin:"))} open=${keys} closed=${closed}
          signedIn=${signedIn} session=${session} canBrowse=${views.some((view) => view.id === "browser")}
          onView=${(view) => into(view.id, view.mode ? { view: view.mode } : null)}
          onBrowser=${(payload) => into("browser", payload)}
          onReopen=${(reopen) => update((current) => reopenTab(closeTab(current, NEW_TAB, tabs, context), tabs, context, reopen))} />
      </div>`;
    }
    const { id, mode } = parseViewKey(key);
    const tool = tabs.find((candidate) => candidate.id === id);
    if (!tool) return null;
    const asked = state.payloads[key]?.payload ?? null;
    const payload = mode ? { ...(asked ?? {}), view: mode } : asked;
    const panelControls = tool.ownHeader && !showStrip ? { back: null, fullscreen, toggleFullscreen: () => setFullscreen(!fullscreen), close } : undefined;
    const content = tool.render({ ...context, payload, active: on, close, openTool: (next, nextPayload) => update((current) => openTool(current, next, nextPayload, tabs, context)), navigation, panelControls });
    return html`<div key=${key} class=${`dock-body ${tool.flush ? "dock-body-flush" : ""}`} hidden=${!on} data-split-pane=${key === split ? "" : undefined}>${content}</div>`;
  };

  const shownTool = active && !isDocumentKey(active) ? tabs.find((tool) => tool.id === parseViewKey(active).id) : null;
  return html`
    <aside ref=${panel} hidden=${!state.open} class=${`inspector inspector-flush inspector-wide dock-panel ${fullscreen ? "is-fullscreen" : ""}`} aria-label=${t("Side panel")}
      data-dock-size=${sizing.width == null && !split ? sizeOf(active, tabs, keys) ?? undefined : undefined}
      style=${!fullscreen && sizing.width != null ? `width:${sizing.width}px` : undefined}>
      ${fullscreen ? null : html`<${ResizeHandle} sizing=${sizing} />`}
      ${showStrip ? html`<div class="dock-strip">
        <div class="dock-tabs" role="tablist" aria-label=${t("Panel tabs")} ref=${strip} data-more-left=${edges.left ? "" : undefined} data-more-right=${edges.right ? "" : undefined}>
          ${keys.flatMap((key) => {
            const { title, icon } = labelOf(key);
            const tool = isDocumentKey(key) ? null : tabs.find((entry) => entry.id === parseViewKey(key).id);
            if (key === "browser" && pageList.length > 0) {
              const current = pages.snapshot().activeId;
              return pageList.map((page) => html`<${Tab} key=${`browser#${page.id}`} tabKey=${`browser#${page.id}`} title=${page.title || pages.label(page)} icon="lucide-globe"
                on=${active === key && current === page.id} split=${split === key && current === page.id} pinned=${isPinned(state, key)} live=${page.loading === true}
                onSelect=${() => { pages.select(page.id); update((state0) => selectTab(state0, key)); }}
                onClose=${() => { pages.close(page.id); if (pages.snapshot().tabs.length === 0) update((state0) => closeTab(state0, key, tabs, context)); }}
                onMenu=${(event) => tabMenu(key, event)} />`);
            }
            return [html`<${Tab} key=${key} tabKey=${key} title=${title} icon=${icon} on=${active === key} split=${split === key} fixed=${!closable(key)} pinned=${isPinned(state, key)}
              badge=${tool?.badge?.(context) ?? null} live=${Boolean(tool?.live?.(context))}
              onSelect=${() => update((current) => selectTab(current, key))} onClose=${() => closeOne(key)} onMenu=${(event) => tabMenu(key, event)}
              onRename=${closable(key) && key !== NEW_TAB ? (label) => update((current) => renameTab(current, key, label)) : null} />`];
          })}
        </div>
        <${IconButton} icon="plus" label=${t("New tab")} tooltip=${t("New tab (⌘T)")} class="dock-new" onClick=${() => update(openNewTab)} />
        <span class="toolbar-space"></span>
        ${shownTool?.headerAside ? shownTool.headerAside(context) : null}
        ${split ? html`<${IconButton} icon="lucide-columns-2" label=${t("Close split view")} class="is-on" aria-pressed="true" data-split-close onClick=${() => update(closeSplit)} />` : null}
        <${ExpandPanelButton} fullscreen=${fullscreen} onToggle=${() => setFullscreen(!fullscreen)} />
        <${IconButton} icon="close" label=${t("Close panel")} tooltip=${t("Close panel (⌥⌘B)")} data-panel-close onClick=${close} />
      </div>` : null}
      <div class=${`dock-bodies ${split ? "is-split" : ""}`}>
        ${mounted.map(body)}
      </div>
      ${closing ? html`<${DraftCloseQuestion} key=${closing.id} />` : null}
      ${askCloseAll ? html`<${ConfirmDialog} title=${t("Close all tabs?")} description=${hasOverview(tabs, context) ? t("Summary stays open. You can reopen closed tabs from the New tab.") : t("You can reopen closed tabs from the New tab.")}
        confirmLabel=${t("Close")} onClose=${() => setAskCloseAll(false)} onConfirm=${() => { setAskCloseAll(false); update((current) => closeAllTabs(current, tabs, context)); }} />` : null}
    </aside>
  `;
}

function ComputerPanel({ chat, agentName, modelName, thread }) {
  const hidden = isBlindChat(chat);
  const steps = thread.items.filter((item) => item.kind === "tool").slice(-40).reverse();
  const working = thread.status === "running" || thread.status === "provisioning";
  return html`
    <div>
      <h2>${t("Computer")}</h2>
      <div class="facts">
        <div><span>${t("Status")}</span><strong class=${working ? "is-working" : ""}>${thread.status === "provisioning" ? t("Starting up") : working ? t("Working") : thread.status === "terminated" ? t("Shut down") : t("Idle")}</strong></div>
        <div><span>${t("Agent")}</span><strong>${hidden ? t("Hidden until the vote") : agentName}</strong></div>
        <div><span>${t("Model")}</span><strong>${hidden ? t("Hidden until the vote") : modelName || t("Default")}</strong></div>
      </div>
      <p class="quiet">${t("This chat has its own computer in the cloud. It keeps working when this Mac is closed.")}</p>
      <h2>${t("Activity")}</h2>
      ${steps.length === 0 ? html`<p class="quiet">${t("Nothing yet in this conversation.")}</p>` : html`<${Steps} steps=${steps} />`}
    </div>
  `;
}

window.addEventListener("keydown", (event) => {
  if (event.defaultPrevented || event.repeat || !event.ctrlKey || !event.shiftKey || event.metaKey || event.altKey || event.code !== "KeyG") return;
  event.preventDefault();
  openDockTab("code", { view: "diffstat" });
});

/**
 * The panel's tab commands, from the File menu: `new` opens the New tab, `reopen` the tab closed last, and `close`
 * the tab on screen (⌘W). With no tab to close, ⌘W closes the window, as it does everywhere else.
 */
export function panelTabCommand(action) {
  const tools = toolsFor(scopeContext);
  if (action === "close") {
    const key = dock.open && scopeContext.chat ? activeKey(dock, tools, scopeContext) : null;
    if (key && closable(key)) {
      closeKeyAsking(key, () => setDock((current) => closeTab(current, key, tools, scopeContext)));
      return;
    }
    window.close();
    return;
  }
  if (!scopeContext.chat) return;
  if (action === "new") setDock(openNewTab);
  if (action === "reopen") setDock((current) => reopenTab(current, tools, scopeContext));
}

const hasSession = ({ chat }) => Boolean(chat?.sessionId);
const pageSources = new Map();
const pageSourceFor = (sessionId) => {
  if (!pageSources.has(sessionId)) pageSources.set(sessionId, browserPages(sessionId));
  return pageSources.get(sessionId);
};

on("agentBrowser:opened", ({ chatId }) => { if (!chatId || scopeChat?.id === chatId) openDockTab("browser"); });

registerDockTab({ id: "browser", order: 10, title: t("Browser"), icon: "lucide-globe", flush: true, ownHeader: true, optIn: true, pages: ({ chat }) => (chat?.sessionId && !chat.local ? pageSourceFor(chat.sessionId) : null), live: ({ chat, thread }) => thread?.status === "running" && hasAgentBrowser(chat?.id), available: ({ chat }) => hasSession({ chat }) || Boolean(chat?.local), relevant: ({ chat, thread }) => hasAgentBrowser(chat?.id) || thread.items.some((item) => item.kind === "tool" && /^browser[_-]/i.test(item.name ?? "")), render: (context) => html`<${BrowserPanel} key=${context.chat.sessionId} ...${context} />` });
registerDockTab({ id: "computer", order: 130, title: t("Computer"), icon: "lucide-monitor", optIn: true, render: (context) => html`<${ComputerPanel} ...${context} />` });

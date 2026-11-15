// PanelDock — right-side tabbed panel driven by registered ToolModules.
// The dock collapses when all enabled modules return relevance.show=false,
// and opens when any enabled module returns show=true.
//
// The host supplies presentation preferences. Tool enablement remains the
// Agent's responsibility and historical events remain renderable by the same
// ToolRendererProvider registry even after a capability is disabled.
//
// Mounted by each app's dock host, which projects its session into a
// ReducerState and chooses which modules, documents and preferences apply.

"use client";

import {type ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState} from "react";
import {flushSync} from "react-dom";
import {Activity, ArrowLeft, Bot, Braces, Clock3, CodeXml, FileDiff, FileText, GitBranch, GitPullRequest,
        Columns2, Globe, Maximize2, MessagesSquare, Minimize2, PanelRight, Pin, Plus, SquarePlus, SquareTerminal, StickyNote, X} from "lucide-react";
import type {LucideIcon} from "lucide-react";
import {Menu} from "@base-ui/react/menu";
import {ContextMenu} from "@base-ui/react/context-menu";
import {cn} from "@uikit/components/utils";
import {useCopyTranslate} from "@uikit/components/copy-translate";
import {shownOnHost, type ViewHost} from "@uikit/components/view-contract";
import {
  Button,
  ConfirmDialog,
  RightSideFloatingSurfaceFrame,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@uikit/components/ds";
import type {ToolModule} from "./tool-module";
import type {ReducerState} from "@agent/trace-store";
import type {PanelDockStore} from "./dock-store";
import {DockChromeProvider, DockLauncherProvider, DockNavigationProvider, NEW_TAB_ID, TOOL_SHORTCUTS, type DockChrome, type DockLauncher, type DockNavigation} from "./launcher-context";

// Panel header actions share the tone of the host's preview header controls.
const DOCK_HEADER_BUTTON = "text-secondary-ink hover:bg-muted hover:text-ink";

// ---------------------------------------------------------------------------
// Props
// ---------------------------------------------------------------------------

export type PanelDockProps = {
  /** Current session state forwarded to every panel Component. */
  sessionState: ReducerState;
  /**
   * Registered modules available for display.
   * Modules without a `panel` field contribute nothing to the dock.
   */
  modules: readonly ToolModule[];
  /** Bidirectional dock store — from usePanelDockStore(). */
  store: PanelDockStore;
  /**
   * Presentation preference owned and persisted by the host. Omitted or null
   * means every module with panel UI may present; it never changes tool
   * enablement. Use useDockVisibility() to derive this from user preferences.
   */
  visibleToolIds?: readonly string[] | null;
  /**
   * Called when the user clicks the close (×) button on a tab.
   * The host is responsible for persisting the preference.
   * When omitted, no close button is rendered (read-only presentation).
   */
  /** `behind-document`: the tab was replaced by a document the reader just
   *  opened, so whatever selection is restored must stay behind that document. */
  onHideTab?: (moduleId: string, reason?: "behind-document") => void;
  /**
   * Brings a hidden tool tab back. Supplying it puts a `+` at the end of the
   * strip listing what is hidden; without it, hiding a tab is one-way and the
   * host must not offer `onHideTab` either.
   */
  onShowTab?: (moduleId: string) => void;
  /**
   * The module that is the panel's Summary. With one, it is pinned first on the strip and has no close; a row of it
   * opens or brings forward another tab through `useDockNavigation()`, as Codex's side panel does.
   */
  overviewId?: string | null;
  /**
   * Opens a tool tab in a new browser window, with the same conversation and that tab on screen. Without it the tab
   * menu offers no new window.
   */
  onOpenInNewWindow?: (moduleId: string) => void;
  /**
   * Opens one New tab beside the Summary and brings it forward, the caret in its address field. The panel asks for it
   * the first time it opens for a session holding nothing but its Summary, so the browser's address field is what the
   * panel shows, as in Codex's side panel; a later opening returns to the tab last shown. The Summary stays pinned
   * first, closing the New tab returns to it, and it never opens the panel.
   */
  onOfferNewTab?: () => void;
  className?: string;
  /**
   * The session whose trace this dock is showing. A tool panel is a projection
   * of one session's trace, so a panel built for one must never be handed
   * another's: the dock is mounted once for the whole surface, and without this
   * the same Code panel would be reused across sessions, showing the new one's
   * work through the filter and scroll of the one before. Artifacts are
   * different — they hold what their session cannot recreate, so they stay
   * mounted across the switch through `retainedDocuments`.
   */
  owner?: string | null;
  /**
   * Artifacts the host has open for this session. They are tabs of this same
   * panel: the right-hand side of a session is one panel with tabs in it, and
   * what the active tab is decides what the header offers. Before this, a
   * document and the tool workspace took turns on the same strip of screen and
   * could not both be open.
   */
  documents?: readonly { id: string; label: string }[];
  activeDocumentId?: string | null;
  /** null selects no document, which hands the panel back to the tool tabs. */
  onSelectDocument?: (id: string | null) => void;
  /** Receives the row the active document's own controls render into. */
  documentSlotRef?: (element: HTMLDivElement | null) => void;
  /** The pane for one artifact tab. The panel keeps every tab's pane mounted. */
  documentBodyFor?: (id: string) => ReactNode;
  /**
   * Every artifact the panel is holding, this session's and every other
   * session's, **in an order that does not change when the panel changes
   * session**. That order is the whole point: React reorders keyed children by
   * moving the DOM nodes, and a moved iframe is detached and reinserted, which
   * reloads it — the element survives and what it was showing does not. Which
   * of them has a tab is `documents`, and that may reorder freely.
   */
  mountedDocuments?: readonly string[];
  /** An artifact tab's own ✕ — closes that one document and leaves the rest.
   *  The panel's ✕ puts the whole panel away; this dismisses a single tab, the
   *  way the preview pane's Close used to before artifacts became tabs.
   *  Omitted, artifact tabs carry no dismiss control. */
  onCloseDocument?: (id: string) => void;
  /** The panel's ✕ — puts the whole panel away, keeping every tab's state.
   *  Dismissing a single tab is that tab's own ✕. */
  onClosePanel?: () => void;
  /** The app this dock is drawn in: a module whose `hosts` leave it out is not listed. Default web. */
  host?: ViewHost;
};

/** A tab's glyph. Drawing the strip is the strip's job, so the shape a module
 *  wears here lives here — not in the relevance descriptor, which is data the
 *  store hands over and has no business naming a React icon. A module absent
 *  from this map is drawn with the neutral panel glyph rather than a gap: a
 *  strip where only some tabs are indented reads worse than one with none. */
const TAB_GLYPH: Readonly<Record<string, LucideIcon>> = {
  api: Braces,
  browser: Globe,
  code: CodeXml,
  diffstat: FileDiff,
  file: FileText,
  git: GitBranch,
  notes: StickyNote,
  pdf: FileText,
  schedules: Clock3,
  "side-chat": MessagesSquare,
  "status-update": Activity,
  "new-tab": SquarePlus,
  pr: GitPullRequest,
  subagents: Bot,
  terminal: SquareTerminal,
};
/** Artifacts are documents whatever they render as. */
const DOCUMENT_GLYPH = FileText;

const NO_DOCUMENTS: readonly { id: string; label: string }[] = [];
/** Document tab ids are namespaced so they cannot collide with a module id. */
const DOCUMENT_TAB = "document:";

// ---------------------------------------------------------------------------
// Sub-components
// ---------------------------------------------------------------------------

/** A tab's name on one line, ending in an ellipsis when it is too long for the tab. */
function TabLabel({children}: {children: string}): ReactNode {
  return <span className="min-w-0 truncate text-left">{children}</span>;
}

const RENAME_AFTER_MENU_MS = 60;

const PAGE_TAB = "#page:";

type TabMenuItem = "separator" | {label: string; shortcut?: string; disabled?: boolean; run: () => void};

function TabBar({
  tabs,
  activeId,
  hiddenTabs,
  onShowTab,
  onNewTab,
  pressedActiveIdRef,
  onTabSelect,
  menuFor,
  splitId = null,
  renaming = null,
  onRename,
  onStartRename,
}: {
  /** A tab carrying `dismiss` renders a hover-revealed control beside its
   *  label. What dismissing means is the tab's own business — an artifact is
   *  closed, a tool is hidden — so the caller names the act and supplies it. */
  tabs: Array<{id: string; label: string; Icon: LucideIcon; badge?: string; badgeVariant?: string; pinned?: boolean;
    dismiss?: {label: string; run: () => void}}>;
  activeId: string | null;
  /** Tabs the reader has put away, offered back through the strip's `+`.
   *  A dismissal a product cannot undo is a trap, not a preference — Codex
   *  ships the same ✕ without one and has the open bugs to show for it
   *  (openai/codex#27716, #21583). Empty means the `+` does not render:
   *  a control that opens an empty menu is worse than no control. */
  hiddenTabs: ReadonlyArray<{id: string; label: string; Icon: LucideIcon; optIn?: boolean}>;
  onShowTab?: (moduleId: string) => void;
  /** When set, the `+` opens a New tab (Codex's launcher) instead of a menu:
   *  closed tabs and opt-in tools are offered there. */
  onNewTab?: () => void;
  /** Ref populated by TabBar on pointer-down so onClick reads the pre-event activeId. */
  pressedActiveIdRef: React.MutableRefObject<string | null>;
  onTabSelect: (id: string | null) => void;
  /** A tab's right-click menu, as Codex's: close it, the others, those to the right or all. */
  menuFor?: (id: string) => ReadonlyArray<TabMenuItem>;
  /** The tab shown beside the one on screen in split view, marked on the strip. */
  splitId?: string | null;
  /** The tab whose name is being edited in place, and what a finished edit does (null: cancelled). */
  renaming?: string | null;
  onRename?: (id: string, name: string | null) => void;
  onStartRename?: (id: string) => void;
}): ReactNode {
  const t = useCopyTranslate();
  const strip = useRef<HTMLDivElement>(null);
  const tabIds = tabs.map(tab => tab.id).join("|");
  useEffect(() => {
    // A narrow strip can mount with its selected tab beyond the visible edge.
    // Keep that tab's label and close control in view without moving focus.
    const container = strip.current;
    if (!container) return;
    const reveal = () => {
      const selected = container.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.parentElement;
      if (!selected || !container.clientWidth) return;
      const bounds = container.getBoundingClientRect();
      const tab = selected.getBoundingClientRect();
      if (tab.left < bounds.left) container.scrollLeft -= bounds.left - tab.left;
      else if (tab.right > bounds.right) container.scrollLeft += tab.right - bounds.right;
    };
    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(container);
    return () => observer.disconnect();
  }, [activeId, tabIds]);
  return (
    <TabsList
      ref={strip}
      variant="pill"
      aria-label={t("Panel tabs")}
      className="flex min-w-0 flex-1 items-center justify-start overflow-x-auto bg-transparent px-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
    >
      {tabs.map((tab) => {
        const isActive = tab.id === activeId;
        // Codex's tab strip: every closable tab owns its ✕ at the right end.
        // The selected tab shows it; the rest reveal it on hover or keyboard
        // focus, so a reader can close a background tab without selecting it.
        const closable = Boolean(tab.dismiss);
        const menu = menuFor?.(tab.id) ?? [];
        return (
          <ContextMenu.Root key={tab.id} disabled={menu.length === 0}>
          <ContextMenu.Trigger
            render={<div role="presentation" data-dock-tab={tab.id} onAuxClick={(event) => { if (event.button === 1 && tab.dismiss) { event.preventDefault(); tab.dismiss.run(); } }} />}
            className={cn(
              "group/tab relative flex h-11 max-w-44 shrink-0 select-none items-center rounded-card [@media(hover:hover)_and_(pointer:fine)]:h-8",
              "has-[[role=tab]:focus-visible]:ring-2 has-[[role=tab]:focus-visible]:ring-ring/40",
              isActive ? "text-ink" : "text-muted-ink",
            )}
          >
            {/* The selected surface is its own layer, as in Codex: a hairline
                ring and a 1px lift on the panel colour, and a faint ink wash
                behind a hovered tab. */}
            <span
              aria-hidden
              className={cn(
                "pointer-events-none absolute inset-0 rounded-control border-[0.5px] transition-colors",
                isActive
                  ? "border-line-strong bg-panel shadow-[0_1px_2px_-1px_rgb(0_0_0/0.1)] dark:bg-ink/10"
                  : "border-transparent group-hover/tab:bg-ink/[0.06]",
              )}
            />
            {renaming === tab.id ? <input autoFocus defaultValue={tab.label} aria-label={t("Tab name")} maxLength={80}
              className="relative z-30 h-full w-36 rounded-control bg-panel px-2 text-ui text-ink outline-2 outline-ring/40"
              onKeyDown={(event) => { if (event.key === "Enter") onRename?.(tab.id, event.currentTarget.value); else if (event.key === "Escape") { event.stopPropagation(); onRename?.(tab.id, null); } }}
              onBlur={(event) => onRename?.(tab.id, event.currentTarget.value)} /> : null}
            <TabsTrigger
              value={tab.id}
              onDoubleClick={() => onStartRename?.(tab.id)}
              data-split={splitId === tab.id ? "" : undefined}
              hidden={renaming === tab.id}
              onPointerDown={() => {
                pressedActiveIdRef.current = activeId;
              }}
              onClick={() => {
                const wasActive =
                  pressedActiveIdRef.current !== null
                    ? pressedActiveIdRef.current === tab.id
                    : activeId === tab.id;
                pressedActiveIdRef.current = null;
                if (wasActive) {
                  onTabSelect(null);
                }
              }}
              className={cn(
                "relative z-10 h-full min-w-0! flex-1 justify-start gap-1.5 rounded-control text-ui font-normal",
                "group-data-[variant=pill]/tabs-list:flex-1 group-data-[variant=pill]/tabs-list:px-2 data-active:bg-transparent hover:bg-transparent! hover:text-current!",
                "focus-visible:outline-none",
                "text-current",
                // On a fine pointer the ✕ floats over the tab's right end. Its
                // room is kept whether or not it shows, so revealing it on hover
                // never widens the tab and shoves its neighbours along.
                closable && "[@media(hover:hover)_and_(pointer:fine)]:group-data-[variant=pill]/tabs-list:pe-7",
              )}
            >
              <tab.Icon aria-hidden className="size-3.5 shrink-0" />
              <TabLabel>{tab.label}</TabLabel>
              {tab.pinned ? <Pin aria-label={t("Pinned")} className="size-3 shrink-0 text-faint" /> : null}
              {tab.badge != null && (
                <span
                  data-badge-variant={tab.badgeVariant ?? "default"}
                  className={cn(
                    "shrink-0 text-eyebrow leading-none tabular-nums",
                    tab.badgeVariant === "running" && "text-[var(--color-brand-ink)]",
                    tab.badgeVariant === "error" && "text-[var(--color-destructive)]",
                    (!tab.badgeVariant || tab.badgeVariant === "default") &&
                      "text-muted-foreground",
                  )}
                >
                  {tab.badge}
                </span>
              )}
            </TabsTrigger>
            {closable ? (
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                className={cn(
                  "relative z-20 mr-0.5 size-5 shrink-0 rounded-control text-muted-ink hover:bg-ink/[0.08] hover:text-ink",
                  "[@media(hover:hover)_and_(pointer:fine)]:absolute [@media(hover:hover)_and_(pointer:fine)]:end-1.5 [@media(hover:hover)_and_(pointer:fine)]:top-1/2 [@media(hover:hover)_and_(pointer:fine)]:mr-0 [@media(hover:hover)_and_(pointer:fine)]:-translate-y-1/2",
                  !isActive && "[@media(hover:hover)_and_(pointer:fine)]:pointer-events-none [@media(hover:hover)_and_(pointer:fine)]:opacity-0 group-hover/tab:pointer-events-auto group-hover/tab:opacity-100 group-focus-within/tab:pointer-events-auto group-focus-within/tab:opacity-100",
                )}
                aria-label={tab.dismiss!.label}
                title={tab.dismiss!.label}
                onClick={(e) => {
                  e.stopPropagation();
                  tab.dismiss!.run();
                }}
              >
                <X aria-hidden className="size-3.5" />
              </Button>
            ) : null}
          </ContextMenu.Trigger>
          <Menu.Portal>
            <Menu.Positioner className="z-50" sideOffset={4}>
              <Menu.Popup className="min-w-52 overflow-hidden rounded-card border border-line-strong bg-panel py-1 shadow-[var(--ast-shadow-float)] outline-none">
                {menu.map((item, index) => item === "separator"
                  ? <Menu.Separator key={`separator-${index}`} className="my-1 h-px bg-line" />
                  : <Menu.Item key={item.label} disabled={item.disabled} onClick={item.run}
                      className="flex cursor-default select-none items-center justify-between gap-6 px-3 py-1.5 text-ui text-ink outline-none data-disabled:text-faint data-highlighted:bg-ink/5">
                      {item.label}
                      {item.shortcut ? <kbd className="font-sans text-meta text-muted-ink">{item.shortcut}</kbd> : null}
                    </Menu.Item>)}
              </Menu.Popup>
            </Menu.Positioner>
          </Menu.Portal>
          </ContextMenu.Root>
        );
      })}
      {onNewTab ? (
        <Tooltip>
          <TooltipTrigger
            render={<Button variant="ghost" size="icon-xs" aria-label={t("New tab")} className="ml-0.5 shrink-0" onClick={onNewTab} />}
          >
            <Plus aria-hidden className="size-4" />
          </TooltipTrigger>
          <TooltipContent>{t("New tab")}</TooltipContent>
        </Tooltip>
      ) : hiddenTabs.length > 0 && onShowTab && (() => {
        // Two different asks share one `+`: tools the reader has never added
        // (opt-in, off by default) and tabs they put away. Naming the control
        // by what it holds keeps "Reopen" honest when nothing was closed.
        const tools = hiddenTabs.filter((hidden) => hidden.optIn);
        const closed = hiddenTabs.filter((hidden) => !hidden.optIn);
        const label = tools.length > 0 ? t("Add a tool") : t("Reopen a closed tab");
        const item = (hidden: (typeof hiddenTabs)[number]) => (
          <Menu.Item
            key={hidden.id}
            onClick={() => onShowTab(hidden.id)}
            className="flex cursor-default select-none items-center gap-2 px-3 py-1.5 text-ui text-ink outline-none data-highlighted:bg-ink/5"
          >
            <hidden.Icon aria-hidden className="size-4 shrink-0 opacity-70" />
            {hidden.label}
          </Menu.Item>
        );
        const heading = (text: string) => (
          <Menu.GroupLabel className="px-3 pb-1 pt-1.5 text-meta text-muted-ink">{text}</Menu.GroupLabel>
        );
        return (
          <Menu.Root>
            <Tooltip>
              <TooltipTrigger
                render={
                  <Menu.Trigger
                    render={
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        aria-label={label}
                        className="ml-0.5 shrink-0"
                      />
                    }
                  />
                }
              >
                <Plus aria-hidden className="size-4" />
              </TooltipTrigger>
              <TooltipContent>{label}</TooltipContent>
            </Tooltip>
            <Menu.Portal>
              <Menu.Positioner side="bottom" align="end" sideOffset={6} collisionPadding={16} className="z-50">
                <Menu.Popup className="min-w-52 overflow-hidden rounded-card border border-line-strong bg-panel py-1 shadow-[var(--ast-shadow-float)] outline-none">
                  {tools.length > 0 && closed.length > 0 ? <>
                    <Menu.Group>{heading(t("Tools"))}{tools.map(item)}</Menu.Group>
                    <Menu.Separator className="my-1 h-px bg-line" />
                    <Menu.Group>{heading(t("Closed tabs"))}{closed.map(item)}</Menu.Group>
                  </> : hiddenTabs.map(item)}
                </Menu.Popup>
              </Menu.Positioner>
            </Menu.Portal>
          </Menu.Root>
        );
      })()}
    </TabsList>
  );
}

// ---------------------------------------------------------------------------
// Inline vs overlay presentation
// ---------------------------------------------------------------------------

type DockSizeKey = "narrow" | "default";

/** Fallback only: the real width comes from the rendered panel. */
const DOCK_SIZE_PX: Record<DockSizeKey, number> = { narrow: 520, default: 760 };
/** The smallest conversation width the dock may leave when it sits inline.
 *  The dock's width is capped so the conversation always keeps this much;
 *  what used to push past the floor now shrinks the dock instead. */
const CHAT_MIN_PX = 420;
/** The smallest width the dock itself stays usable at. With less than this
 *  for the dock once the conversation keeps its floor, the dock takes over
 *  the conversation's column instead of squeezing either side. */
const DOCK_MIN_PX = 360;
/** Returning to inline needs slightly more room than leaving it, so a drag that
 *  lands on the threshold cannot oscillate between the two presentations. */
const HYSTERESIS_PX = 32;

/**
 * Docking inline is only honest when the host can seat the conversation AND the
 * panel; otherwise the same panel presents through the shared floating surface.
 *
 * Geometry is observed, never inferred. A window `resize` listener is not
 * enough: dragging the panel's edge, collapsing the sidebar and resizing a
 * consumer deck column all change the available width without firing one, and
 * a document that writes its own persisted width is never notified by the
 * `storage` event. So this observes the two boxes that actually decide the
 * question — the host row the dock shares with the transcript, and the rendered
 * panel itself, whose measured width already accounts for the persisted value
 * and any in-progress drag.
 *
 * Below `md` the surface already presents fullscreen, so this stays out of the
 * way there.
 */
const RESIZE_CONTROL = '[role="separator"][aria-label="Resize panel"]';
const PANEL_DIALOG = '[role="dialog"][aria-label="Panel dock"]';
/** A host marks the element the conversation actually lays out in with
 *  `data-dock-transcript` when that is narrower than "the row minus the dock"
 *  — the consumer playground seats its navigation rail and a resizable deck
 *  in the same row, so without the mark a 952px window measured 432px of room
 *  and kept the dock inline over a 187px transcript. Unmarked hosts (the
 *  console session view, whose row holds only the transcript and the dock)
 *  keep the row arithmetic.
 *
 *  The mark belongs on the conversation's whole column, not on whichever view
 *  that column currently shows: the dock measures it, anchors the takeover at
 *  its left edge and withdraws it while covered. A host that marks a subtree
 *  it hides between views hands the dock a zero-width column — anchoring the
 *  takeover at the row's edge, over the rail — and withdraws something already
 *  hidden while the visible view stays focusable behind the panel. */
const TRANSCRIPT_MARK = "[data-dock-transcript]";

/**
 * The space neither the conversation nor the dock claims — the navigation
 * rail and any deck chrome. It can only be measured inline: floated, the
 * rail reflows into the dock's freed space, and reading it then would
 * mistake released space for room the inline layout actually has. Exported
 * for the unit test that pins the hosts' geometry.
 */
export function dockReservedPx({ rowPx, transcriptPx, dockPx }: {
  rowPx: number;
  transcriptPx: number | null;
  dockPx: number;
}): number {
  if (transcriptPx === null) return 0;
  return Math.max(0, rowPx - dockPx - transcriptPx);
}

/**
 * The width the dock may claim inline: the row minus the reservation, minus
 * the conversation's floor. The same number caps the dock's rendered width
 * inline and, against DOCK_MIN_PX, decides whether inline is honest at all.
 */
export function dockInlineCapacityPx({ rowPx, reservedPx }: {
  rowPx: number;
  reservedPx: number;
}): number {
  return Math.max(0, rowPx - reservedPx - CHAT_MIN_PX);
}

/**
 * The reservation the decision reads while the dock is overlaid.
 *
 * The takeover leaves the rail on screen and usable, so collapsing or dragging
 * it there is a real change to what an inline layout would reserve and has to
 * reach the decision — otherwise the dock stays taken over until some
 * unrelated resize happens to cross the stale threshold. What must NOT reach
 * it is the reflow the takeover itself causes, where the rail resizes only
 * because the dock left the row; that is the flip-flop the frozen inline
 * reservation exists to prevent.
 *
 * The two are told apart by when they happen. The reflow belongs to the
 * transition, so `floatedLeftPx` — the rail once the takeover has settled — is
 * the baseline, and only movement away from that baseline is the reader's
 * doing. Before the first inline measurement there is no reservation to hold
 * and the live edge stands in.
 */
export function dockOverlayReservedPx({ inlineReservedPx, floatedLeftPx, liveLeftPx }: {
  inlineReservedPx: number | null;
  floatedLeftPx: number | null;
  liveLeftPx: number;
}): number {
  if (inlineReservedPx === null) return liveLeftPx;
  if (floatedLeftPx === null) return inlineReservedPx;
  return Math.max(0, inlineReservedPx + (liveLeftPx - floatedLeftPx));
}

/**
 * The inline/overlay decision with its hysteresis: leaving inline happens the
 * moment the capacity can no longer seat a usable dock; coming back waits for
 * a little more, so a width hovering on the threshold cannot oscillate.
 */
export function dockShouldOverlay({ capacityPx, overlay }: {
  capacityPx: number;
  overlay: boolean;
}): boolean {
  return overlay
    ? capacityPx < DOCK_MIN_PX + HYSTERESIS_PX
    : capacityPx < DOCK_MIN_PX;
}

/** `open` and `fullscreen` are part of the measurement's lifecycle, not only
 *  `sizeKey`: PanelDock stays mounted while closed and while full-screen, and
 *  a measurement attached at one open has to be re-attached at the next. */
function useOverlayDock(sizeKey: DockSizeKey, open: boolean, fullscreen: boolean) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [overlay, setOverlay] = useState(false);
  // Mirrors `overlay` for the observer callback, which must not close over a
  // stale value between renders.
  const overlayRef = useRef(false);
  // The rail-and-chrome reservation, measured only while inline (floated, the
  // rail reflows into the dock's freed space and the number would lie). Null
  // until the first inline measurement; the live left edge stands in then.
  const inlineReservedPx = useRef<number | null>(null);
  // The rail as it stands once a takeover has settled — the baseline explicit
  // rail moves during the takeover are measured against. Null while inline and
  // until the takeover's own reflow has come to rest.
  const floatedLeftPx = useRef<number | null>(null);
  // The edge a following measurement has to confirm before it becomes that
  // baseline. Null while inline and once the baseline is settled.
  const settlingLeftPx = useRef<number | null>(null);
  // The two numbers the frame renders from: how wide the dock may go inline,
  // and — overlaid — the viewport x its left edge anchors at. State, not a
  // ref: the frame's style reads them, so a change has to re-render.
  const [metrics, setMetrics] = useState<{
    inlineMaxWidthPx: number | null;
    overlayLeftPx: number | null;
  }>({ inlineMaxWidthPx: null, overlayLeftPx: null });
  // The conversation column the takeover covers — the same element the
  // reservation is measured from. The frame makes exactly this subtree inert
  // while the takeover is up, so the transcript and composer hidden behind the
  // panel stop answering Tab and typing. A ref, not state: it is read when the
  // takeover engages, and by then the measurement has already found it.
  const coveredRef = useRef<HTMLElement | null>(null);
  const fullscreenCoveredRef = useRef<HTMLElement | null>(null);
  const returnFocusToResize = useRef(false);

  // This dock's own resize control. The panel frame is rendered as the
  // sentinel's next sibling in both presentations (the floating form is
  // position:fixed, which does not move it in the DOM), so scoping the lookup
  // here keeps a split-deck host with several docks from handing focus to a
  // different dock's separator.
  const ownResizeControl = useCallback(
    () => hostRef.current?.nextElementSibling?.querySelector<HTMLElement>(RESIZE_CONTROL) ?? null,
    [],
  );

  useLayoutEffect(() => {
    if (!returnFocusToResize.current) return;
    returnFocusToResize.current = false;
    const target = ownResizeControl()
      ?? hostRef.current?.nextElementSibling?.querySelector<HTMLElement>(PANEL_DIALOG);
    target?.focus({ preventScroll: true });
  }, [overlay, ownResizeControl]);

  useEffect(() => {
    // Full-screen the frame spans the window, and measured as the dock it reads
    // the whole window as taken, so the flag stands down and the exit from
    // full-screen starts from a fresh measurement of the frame actually on
    // screen instead of one carried over from a shape that is gone.
    if (fullscreen) {
      if (overlayRef.current) {
        overlayRef.current = false;
        setOverlay(false);
      }
      return;
    }
    // Closed, the panel is hidden and measures zero — which would read as "the
    // conversation has all the room it needs", drop the overlay, and move the
    // whole subtree out of the portal back into the row. That move remounts it
    // and reloads the very iframe the retained tabs exist to keep. A closed
    // dock therefore holds the presentation it had and measures again when it
    // is shown.
    if (!open) return;
    const sentinel = hostRef.current;
    if (!sentinel || typeof ResizeObserver === "undefined") return;
    // The dock can be nested inside `display: contents` wrappers, which report
    // a zero client width. Walk up to the first ancestor that actually lays out
    // — that is the row the transcript and the dock share.
    let row = sentinel.parentElement;
    while (row && row.clientWidth === 0) row = row.parentElement;
    if (!row) return;
    fullscreenCoveredRef.current = row;
    let frame = 0;
    // This dock's own panel, never the document's first one: a split-deck host
    // mounts several, and measuring or observing a sibling dock would size this
    // one against the wrong box. The frame sits next to the sentinel — it is the
    // dialog when inline, and the fixed container holding it when overlaid.
    const panel = () => {
      const frame = hostRef.current?.nextElementSibling;
      if (!(frame instanceof HTMLElement)) return null;
      return frame.matches(PANEL_DIALOG)
        ? frame
        : frame.querySelector<HTMLElement>(PANEL_DIALOG);
    };
    // The transcript column, when the host marks it. A host whose row also
    // seats a navigation rail or a resizable deck cannot be measured as
    // "row minus dock": that counts the rail as room for the conversation.
    const transcript = () => row.querySelector<HTMLElement>(TRANSCRIPT_MARK);
    const measure = () => {
      frame = 0;
      if (document.documentElement.clientWidth < 768) {
        if (overlayRef.current) {
          overlayRef.current = false;
          setOverlay(false);
        }
        setMetrics((prev) =>
          prev.inlineMaxWidthPx === null && prev.overlayLeftPx === null
            ? prev
            : { inlineMaxWidthPx: null, overlayLeftPx: null },
        );
        return;
      }
      const aside = panel();
      const dockPx = aside ? aside.getBoundingClientRect().width : DOCK_SIZE_PX[sizeKey];
      const transcriptEl = transcript();
      coveredRef.current = transcriptEl;
      const rowRect = row.getBoundingClientRect();
      const transcriptRect = transcriptEl?.getBoundingClientRect();
      const transcriptPx = transcriptRect?.width ?? null;
      if (!overlayRef.current) {
        inlineReservedPx.current = dockReservedPx({ rowPx: rowRect.width, transcriptPx, dockPx });
        floatedLeftPx.current = null;
        settlingLeftPx.current = null;
      }
      // The conversation's live left edge inside the row — where the
      // conversation starts *now*. Floated, the rail has reflowed into the
      // dock's freed space, so this describes the overlaid layout and nothing
      // else: it anchors the takeover, and the inline cap must never be
      // derived from it. A cap read off the floated edge counts the rail's
      // released space as the dock's, and the frame would render it on the
      // first frame back inline — squeezing the conversation under its floor
      // before the next observer pass could correct it.
      const rowLeftPx = rowRect.left;
      const liveLeftPx = transcriptRect
        ? Math.max(0, transcriptRect.left - rowLeftPx)
        : 0;
      if (overlayRef.current && floatedLeftPx.current === null) {
        // The takeover's reflow is still in flight for the first frames after
        // the switch, so the edge measured now is part of that reflow and not
        // where the rail comes to rest. Taken as the baseline, the remainder of
        // the reflow reads as the reader moving the rail, which frees the
        // reservation, carries the capacity back over the return threshold and
        // docks inline — where the reservation is measured afresh and the whole
        // thing repeats, every frame, for as long as the width sits near the
        // threshold. So a reading only becomes the baseline once a following
        // measurement finds the edge in the same place; until then the frozen
        // inline reservation stands, which is what dockOverlayReservedPx
        // already falls back to.
        if (settlingLeftPx.current === liveLeftPx) {
          floatedLeftPx.current = liveLeftPx;
        } else {
          settlingLeftPx.current = liveLeftPx;
          schedule();
        }
      }
      // One number caps the dock inline and decides whether inline is honest,
      // and it is measured against the inline reservation in both roles.
      const capacityPx = dockInlineCapacityPx({
        rowPx: rowRect.width,
        reservedPx: overlayRef.current
          ? dockOverlayReservedPx({
              inlineReservedPx: inlineReservedPx.current,
              floatedLeftPx: floatedLeftPx.current,
              liveLeftPx,
            })
          : inlineReservedPx.current ?? liveLeftPx,
      });
      const overlayLeftPx = Math.max(0, Math.round(rowLeftPx + liveLeftPx));
      setMetrics((prev) => {
        const previousCap = prev.inlineMaxWidthPx;
        const inlineMaxWidthPx = previousCap !== null
          && capacityPx > previousCap && capacityPx < previousCap + 1
          ? previousCap
          : capacityPx;
        return prev.inlineMaxWidthPx === inlineMaxWidthPx && prev.overlayLeftPx === overlayLeftPx
          ? prev
          : { inlineMaxWidthPx, overlayLeftPx };
      });
      const next = dockShouldOverlay({ capacityPx, overlay: overlayRef.current });
      if (next === overlayRef.current) return;
      // Only this dock's own control counts: another dock's separator holding
      // focus must not cause this one to steal it on a switch.
      returnFocusToResize.current = document.activeElement !== null
        && document.activeElement === ownResizeControl();
      overlayRef.current = next;
      setOverlay(next);
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    // A resize is measured in the same frame it is observed, and the cap it
    // produces is committed before that frame paints. ResizeObserver runs
    // after layout and before paint, so a synchronous measurement here reads
    // the row as it will be painted — a host that corrects its own columns in
    // its observer has already done so — and `flushSync` lands the new cap in
    // the DOM before the reader sees anything. Deferring to the next frame
    // painted the dock a frame wide, the cap a frame later, and, with the
    // host's columns settling on their own schedule, a chase of corrections
    // that read as the panel bouncing open. The settling baseline above still
    // asks for a following frame through `schedule`, which stays deferred:
    // that one has to see the layout at rest, not the one being changed.
    let measuring = false;
    const measureNow = () => {
      if (measuring) return;
      measuring = true;
      try {
        flushSync(measure);
      } finally {
        measuring = false;
      }
    };
    const observer = new ResizeObserver(measureNow);
    observer.observe(row);
    const aside = panel();
    if (aside) observer.observe(aside);
    const column = transcript();
    if (column) observer.observe(column);
    // The first measurement after attaching stays deferred: this effect runs
    // inside React's own commit, which cannot be flushed from within, and the
    // host's columns may still be settling in this same commit.
    schedule();
    return () => {
      observer.disconnect();
      if (frame) cancelAnimationFrame(frame);
    };
  }, [sizeKey, overlay, open, fullscreen, ownResizeControl]);
  return { overlay, hostRef, coveredRef, fullscreenCoveredRef, ...metrics };
}

// ---------------------------------------------------------------------------
// PanelDock
// ---------------------------------------------------------------------------

/**
 * Whose sizing the panel wears. Sizing follows the VISIBLE tab: an artifact
 * opened while Background tasks happened to be the active module would
 * otherwise inherit that tool's narrow layout and — worse — resize into that
 * tool's saved width, changing a width the reader set for something else.
 */
export function dockSizingId(activeDocumentId: string | null, activeModuleId: string | null): string | null {
  return activeDocumentId !== null ? null : activeModuleId;
}

export function PanelDock({
  sessionState,
  modules,
  store,
  visibleToolIds,
  owner = null,
  onHideTab,
  className,
  documents = NO_DOCUMENTS,
  activeDocumentId = null,
  onSelectDocument,
  documentSlotRef,
  documentBodyFor,
  mountedDocuments,
  onCloseDocument,
  onClosePanel,
  onShowTab,
  overviewId = null,
  onOpenInNewWindow,
  onOfferNewTab,
  host = "web",
}: PanelDockProps): ReactNode {
  const t = useCopyTranslate();
  const visibleIds = useMemo(
    () => (visibleToolIds != null ? new Set(visibleToolIds) : null),
    [visibleToolIds],
  );

  // Registration order is presentation order. The dock receives a preference
  // projection; it never persists or derives tool enablement itself.
  //
  // relevance() is asked once per module per render and the answer is reused
  // by everything below, because its contract is to be cheap and this is the
  // one place that would quietly stop honouring that.
  const panelModules = useMemo(
    () => modules
      .filter((module) => module.panelRenderer != null && shownOnHost(module, host))
      .map((module) => ({module, relevance: module.panelRenderer!.relevance(sessionState)})),
    [modules, sessionState, host],
  );

  const orderedModules = useMemo(
    () => visibleIds === null ? panelModules : panelModules.filter(({module}) => visibleIds.has(module.id)),
    [panelModules, visibleIds],
  );

  // What the preference has put away. Derived from the same module list and
  // the same relevance() the strip reads, so a tab can never be missing from
  // both — hidden is exactly "has panel UI, and the preference excludes it".
  const hiddenTabs = useMemo(() => {
    if (visibleIds === null) return [];
    return panelModules
      .filter(({module}) => !visibleIds.has(module.id))
      .sort((a, b) => {
        const priority = ({module, relevance}: typeof a) => {
          if (!relevance.show) return 0;
          if (module.id === store.activeModuleId) return 2;
          return 1;
        };
        return priority(b) - priority(a);
      })
      .map(({module, relevance}) => {
        return {
          id: module.id,
          label: t(relevance.tabLabel ?? module.id),
          Icon: TAB_GLYPH[module.id] ?? PanelRight,
          optIn: module.optIn === true,
        };
      });
  }, [panelModules, visibleIds, store.activeModuleId, t]);

  // The `+` opens the New tab when the host offers one; it lists everything
  // the old menu did — tabs put away and opt-in tools not yet added — so the
  // menu stays only as the fallback for a host without a New tab.
  const strippedHiddenTabs = useMemo(() => hiddenTabs.filter((tab) => tab.id !== NEW_TAB_ID), [hiddenTabs]);
  const hasNewTab = Boolean(onShowTab) && panelModules.some(({module}) => module.id === NEW_TAB_ID);
  const launcher = useMemo<DockLauncher | null>(() => !hasNewTab || !onShowTab ? null : {
    tools: strippedHiddenTabs.map((tab) => ({id: tab.id, label: tab.label, Icon: tab.Icon, shortcut: TOOL_SHORTCUTS[tab.id], closed: !tab.optIn})),
    openTool: (id) => onShowTab(id),
    closeLauncher: () => onHideTab?.(NEW_TAB_ID, "behind-document"),
  }, [hasNewTab, onShowTab, onHideTab, strippedHiddenTabs]);

  // Filter to modules that have content right now.
  const relevantTabs = useMemo(
    () => orderedModules.filter(({relevance}) => relevance.show),
    [orderedModules],
  );

  // An explicit null is the dock store's closed state. A non-null value that
  // no longer maps to a relevant module becomes null — the panel closes rather
  // than auto-jumping to the first tab, which would make the toggle guard fire
  // against a tab the reader never chose and prevent switching to it while a
  // document is showing.
  const recoveringHiddenPanel = Boolean(onShowTab) && store.activeModuleId !== null && visibleIds !== null &&
    !visibleIds.has(store.activeModuleId) && panelModules.some(({module}) => module.id === store.activeModuleId);
  const activeId = relevantTabs.some((t) => t.module.id === store.activeModuleId)
    ? store.activeModuleId
    : null;

  // Reconcile stale store.activeModuleId with what is actually displayed.
  // When the store holds a removed module id the selection is cleared: left set,
  // it is a selection pointing at nothing, and the column's own switch goes on
  // reading open over a panel that is not there.
  useEffect(() => {
    if (store.activeModuleId !== activeId && !recoveringHiddenPanel) {
      store.setActiveModule(activeId);
    }
  }, [store, activeId, recoveringHiddenPanel]);

  // The dock does not open itself. A tab becoming relevant used to throw the
  // pane open mid-turn, and it takes half a 1440px window — a two-file diff
  // measured 960px — so a turn that touched a file rearranged the screen while
  // the reader was reading it
  // (ruling, 2026-09-03: the panel took half the screen and forced itself open;
  // Claude Code has no standing side rail — the diff sits in the conversation).
  // The work is already in the conversation — edits render inline through
  // EditDiff — and the Playground's session header carries a control that opens
  // the panel for anyone who wants the bigger view.
  //
  // A host may still open it deliberately. The sessions page does, because a
  // finished session's whole transcript is history by the time its dock mounts,
  // so nothing there ever BECOMES relevant and the pane would never appear at
  // all. That is the host's call to make with its own knowledge, not something
  // this component decides on behalf of every surface that mounts it.

  // Artifacts first, then the tools: what the session produced reads before
  // what it is doing, and the order stays put as tool tabs come and go.
  // An artifact tab closes; a tool tab hides. Both are the strip's own ✕, and
  // neither is the panel's — that one puts the whole panel away and keeps every
  // tab. Without a per-tab close, artifacts opened during a session could only
  // accumulate: the pane's own Close is gone once a document is a tab.
  const documentTabs = documents.map((document) => ({
    id: `${DOCUMENT_TAB}${document.id}`,
    label: document.label,
    Icon: DOCUMENT_GLYPH,
    dismiss: onCloseDocument
      ? {
          label: t("Close {name}", {name: document.label}),
          run: () => {
            onCloseDocument(document.id);
            // A strip with tabs left in it shows one of them. Closing the tab
            // being read hands the panel to the next artifact, or to a tool if
            // that was the last artifact; only an empty strip closes the panel,
            // and then there is nothing left to show anyway.
            if (activeDocumentId !== document.id) return;
            const next = documents.find((other) => other.id !== document.id);
            if (next) { onSelectDocument?.(next.id); return; }
            // A tool selected before the document was opened is still selected
            // behind it, and revealing that one is what the reader expects.
            // Re-selecting it would toggle it closed, and reaching for the
            // first tool instead would move them to a tab they never chose.
            if (activeId !== null) return;
            const tool = relevantTabs[0]?.module.id;
            if (tool) selectTab(tool);
          },
        }
      : undefined,
  }));
  const pageSources = useMemo(() => new Map(relevantTabs.flatMap(({module}) => {
    const source = module.pageTabs?.(owner) ?? null;
    return source ? [[module.id, source] as const] : [];
  })), [relevantTabs, owner]);
  const [, setPageRevision] = useState(0);
  useEffect(() => {
    const stops = [...pageSources.values()].map((source) => source.subscribe(() => setPageRevision((count) => count + 1)));
    return () => { for (const stop of stops) stop(); };
  }, [pageSources]);
  const pagesOf = (moduleId: string) => {
    const source = pageSources.get(moduleId);
    const snapshot = source?.snapshot();
    return source && snapshot && snapshot.tabs.length > 0 ? {source, snapshot} : null;
  };
  const [arranged, setArranged] = useState<{owner: string | null; pins: readonly string[]; names: Readonly<Record<string, string>>; split: string | null}>({owner, pins: [], names: {}, split: null});
  const arrangement = arranged.owner === owner ? arranged : {owner, pins: [], names: {}, split: null};
  const arrange = (change: Partial<Omit<typeof arrangement, "owner">>) => setArranged({...arrangement, ...change});
  const nameOf = (id: string, fallback: string) => arrangement.names[id] ?? fallback;
  const pinned = relevantTabs.filter(({module}) => module.id === overviewId);
  const userPinned = arrangement.pins.flatMap((id) => relevantTabs.filter(({module}) => module.id === id && module.id !== overviewId));
  const toolTabs = [...userPinned, ...relevantTabs.filter(({module}) => module.id !== overviewId && !arrangement.pins.includes(module.id))];
  const tabs = [
    ...pinned.map(({module, relevance}) => ({id: module.id, label: t(relevance.tabLabel ?? module.id), Icon: TAB_GLYPH[module.id] ?? PanelRight, badge: relevance.badge, badgeVariant: relevance.badgeVariant, dismiss: undefined})),
    ...documentTabs,
    ...toolTabs.flatMap(({module, relevance}) => {
      const pages = pagesOf(module.id);
      if (!pages) return [];
      return pages.snapshot.tabs.map((page) => ({
        id: `${module.id}${PAGE_TAB}${page.id}`,
        label: page.label,
        Icon: TAB_GLYPH[module.id] ?? PanelRight,
        pinned: arrangement.pins.includes(module.id),
        badge: undefined,
        badgeVariant: undefined,
        dismiss: {
          label: t("Close {name} tab", {name: page.label}),
          run: () => {
            pages.source.close(page.id);
            if (pages.source.snapshot().tabs.length === 0 && onHideTab) onHideTab(module.id);
          },
        },
      }));
    }),
    ...toolTabs.filter(({module}) => !pagesOf(module.id)).map(({module, relevance}) => ({
      id: module.id,
      label: nameOf(module.id, t(relevance.tabLabel ?? module.id)),
      pinned: arrangement.pins.includes(module.id),
      Icon: TAB_GLYPH[module.id] ?? PanelRight,
      badge: relevance.badge,
      badgeVariant: relevance.badgeVariant,
      // The empty panel retains its restore menu, including after the last tab closes.
      dismiss: onHideTab && onShowTab
        ? {
            label: t("Close {name} tab", {name: t(relevance.tabLabel ?? module.id)}),
            run: () => {
              onHideTab(module.id);
              // The New tab's host returns to whatever stood behind it.
              if (module.id === NEW_TAB_ID) return;
              // A tool's ✕ is on the tab being read, so the tab being put away
              // is the selected one, and leaving the selection on it closes the
              // whole panel. Hand the panel to the next tool instead — the same
              // move closing an artifact already makes.
              if (activeId !== module.id) return;
              const at = relevantTabs.findIndex(({module: other}) => other.id === module.id);
              const next = relevantTabs.slice(at + 1).find(({module: other}) => other.id !== module.id) ?? relevantTabs.slice(0, at).reverse()[0];
              if (next) selectTab(next.module.id);
            },
          }
        : undefined,
    })),
  ];
  const activePages = activeId !== null ? pagesOf(activeId) : null;
  const activeTabId = activeDocumentId !== null ? `${DOCUMENT_TAB}${activeDocumentId}` : activePages?.snapshot.activeId ? `${activeId}${PAGE_TAB}${activePages.snapshot.activeId}` : activeId;
  const [askCloseAll, setAskCloseAll] = useState(false);
  const closeTabs = (ids: readonly string[], keep: string | null) => {
    if (arrangement.split !== null && ids.includes(arrangement.split)) arrange({split: null});
    for (const tab of tabs) if (ids.includes(tab.id)) tab.dismiss?.run();
    if (keep !== null && keep !== activeTabId) selectTab(keep);
  };
  const [renaming, setRenaming] = useState<string | null>(null);
  const loose = (tab: (typeof tabs)[number]) => Boolean(tab.dismiss) && !arrangement.pins.includes(tab.id);
  const isTool = (id: string) => relevantTabs.some(({module}) => module.id === id) && id !== NEW_TAB_ID;
  const splitId = arrangement.split !== null && arrangement.split !== activeTabId && relevantTabs.some(({module}) => module.id === arrangement.split) ? arrangement.split : null;
  const menuFor = (id: string): ReadonlyArray<TabMenuItem> => {
    const at = tabs.findIndex((tab) => tab.id === id);
    const others = tabs.filter((tab) => tab.id !== id && loose(tab)).map((tab) => tab.id);
    const right = tabs.slice(at + 1).filter(loose).map((tab) => tab.id);
    const all = tabs.filter(loose).map((tab) => tab.id);
    const own = isTool(id) && id !== overviewId;
    return [
      {label: t("Close"), disabled: !tabs[at]?.dismiss, run: () => tabs[at]?.dismiss?.run()},
      {label: t("Close other tabs"), disabled: others.length === 0, run: () => closeTabs(others, id)},
      {label: t("Close tabs to the right"), disabled: right.length === 0, run: () => closeTabs(right, id)},
      {label: t("Close all tabs…"), disabled: all.length === 0, run: () => setAskCloseAll(true)},
      "separator",
      ...(own ? [
        {label: arrangement.pins.includes(id) ? t("Unpin tab") : t("Pin tab"), run: () => arrange({pins: arrangement.pins.includes(id) ? arrangement.pins.filter((pin) => pin !== id) : [...arrangement.pins, id]})},
        {label: t("Rename…"), run: () => { window.setTimeout(() => setRenaming(id), RENAME_AFTER_MENU_MS); }},
      ] : []),
      splitId === id || (splitId !== null && id === activeTabId)
        ? {label: t("Close split view"), run: () => arrange({split: null})}
        : {label: t("Open in split view"), disabled: !isTool(id) || id === activeTabId, run: () => arrange({split: id})},
      ...(onOpenInNewWindow ? [{label: t("Open in new window"), disabled: !isTool(id), run: () => onOpenInNewWindow(id)}] : []),
    ];
  };
  /** The tool the reader is actually looking at — none, while a document is. */
  const visibleToolId = activeDocumentId !== null ? null : activeId;

  // A host that holds nothing beyond the tabs it is showing need not say so:
  // then the tabs are everything the panel has mounted.
  const mountedIds = useMemo(
    () => mountedDocuments ?? documents.map((document) => document.id),
    [mountedDocuments, documents],
  );



  const [fullscreen, setFullscreen] = useState(false);
  const setActiveModule = useCallback(
    (id: string | null) => {
      if (id === null) setFullscreen(false);
      store.setActiveModule(id);
    },
    [store],
  );

  // A tab keeps what it holds; it holds nothing until it has been read. Tools
  // are therefore mounted on first visit and kept from then on, rather than all
  // of them being built the moment they become relevant — a session with a
  // dozen relevant tools should not pay for twelve panels nobody opened.
  //
  // What has been visited is state, committed after the render that showed it;
  // what is being read right now is derived from `activeId`, so the tab the
  // reader just chose is mounted in the very render that chooses it. Keeping
  // the record in a ref written during render would let a render React
  // discarded — a transition that never committed — leave a tool marked
  // visited, and a later render would mount it, and its effects, behind the
  // reader's back.
  const [visitedTools, setVisitedTools] = useState<{ owner: string | null; tools: ReadonlySet<string> }>(
    () => ({ owner, tools: new Set() }),
  );
  useEffect(() => {
    setVisitedTools((current) => {
      if (current.owner !== owner) return { owner, tools: activeId === null ? new Set() : new Set([activeId]) };
      if (activeId === null || current.tools.has(activeId)) return current;
      return { owner, tools: new Set(current.tools).add(activeId) };
    });
  }, [activeId, owner]);
  const mountedTools = useMemo(() => {
    const mounted = new Set(visitedTools.owner === owner ? visitedTools.tools : []);
    if (activeId !== null) mounted.add(activeId);
    return mounted;
  }, [visitedTools, owner, activeId]);

  // "Show me this call" is addressed to one tab. The dock latches each request
  // against the module it named, so re-keying that panel — which is how a
  // repeat request for the same call makes it scroll again — leaves every other
  // tab's key, and therefore its mounted panel, exactly as it was. Keying every
  // panel off the live request instead would rebuild the tool the reader just
  // stepped away from, which is the state the tabs exist to keep.
  //
  // Same division as above: the latch is state, and the request arriving in
  // this render is read from the store, so the panel it names is rebuilt at
  // once and settles on the same key when the latch commits.
  const [focusLatch, setFocusLatch] = useState<{ seen: number; requests: ReadonlyMap<string, number> }>(
    () => ({ seen: store.focusRequestId, requests: activeId === null ? new Map() : new Map([[activeId, store.focusRequestId]]) }),
  );
  useEffect(() => {
    if (store.focusRequestId === focusLatch.seen) return;
    // "Show me this call" names a tool, and a document in front of it would
    // otherwise stay in front: the request would reach a panel nobody can see.
    // Opening a resource goes through the store rather than the tab strip, so
    // this is where the document gives way — the one selection path, whichever
    // control started it.
    if (activeDocumentId !== null && store.activeModuleId !== null) onSelectDocument?.(null);
    setFocusLatch((current) => {
      if (store.focusRequestId === current.seen) return current;
      const requests = new Map(current.requests);
      if (activeId !== null) requests.set(activeId, store.focusRequestId);
      return { seen: store.focusRequestId, requests };
    });
  }, [store.focusRequestId, store.activeModuleId, activeId, activeDocumentId, onSelectDocument, focusLatch.seen]);
  const focusKeyFor = (moduleId: string): string =>
    moduleId === activeId && store.focusRequestId !== focusLatch.seen
      ? String(store.focusRequestId)
      : String(focusLatch.requests.get(moduleId) ?? "");

  // Ref captures the visually-active tab id at pointer-down time.
  // Passed into TabBar so onClick can compare against it without reading
  // stale state from the closure (see D2 fix in TabBar).
  const pressedActiveIdRef = useRef<string | null>(null);

  // One meaning for one control: ✕ puts the panel away and every tab keeps
  // what it holds. It used to destroy the artifact's tab when an artifact was
  // showing and merely hide the panel when a tool was — the same button, two
  // incompatible acts.
  const closePanel = () => {
    if (onClosePanel) { onClosePanel(); return; }
    setActiveModule(null);
  };

  const sizingId = dockSizingId(activeDocumentId, activeId);
  const sizeKey: DockSizeKey = sizingId === "subagents" ? "narrow" : "default";
  const resizeStorageKey = sizingId === "subagents" ? "background-tasks-dock-width" : "panel-dock-width";
  // A document keeps the panel open on its own; before this the panel existed
  // only for tool modules and a document had to displace it entirely.
  const open = (relevantTabs.length > 0 && activeId !== null) || activeDocumentId !== null || recoveringHiddenPanel;
  const onlySummary = overviewId !== null && tabs.length === 1 && tabs[0]?.id === overviewId;
  const wasOpen = useRef(false);
  const openedFor = useRef(new Set<string | null>());
  useEffect(() => {
    const opened = open && !wasOpen.current;
    wasOpen.current = open;
    if (!opened) return;
    const first = !openedFor.current.has(owner ?? null);
    openedFor.current.add(owner ?? null);
    if (first && onlySummary && hasNewTab) onOfferNewTab?.();
  }, [open, onlySummary, hasNewTab, onOfferNewTab, owner]);
  // Full screen is a way of showing the panel, so it ends when the panel stops
  // showing — whether the store toggled it, a document tab was dismissed, or
  // the column switched away. Watching the selected tool instead missed the
  // artifact-only panel, whose `activeId` is already null while it is open:
  // expanding one and then closing it left full screen set, and the next open
  // came back spanning the window without anyone asking.
  useEffect(() => {
    if (!open) setFullscreen(false);
  }, [open]);
  const selectAnyTab = (id: string | null) => {
    const at = id?.indexOf(PAGE_TAB) ?? -1;
    if (id === null || at < 0) { selectTab(id); return; }
    const moduleId = id.slice(0, at);
    pageSources.get(moduleId)?.select(id.slice(at + PAGE_TAB.length));
    if (activeId !== moduleId || activeDocumentId !== null) selectTab(moduleId);
  };
  const selectTab = (id: string | null) => {
    if (id !== null && id.startsWith(DOCUMENT_TAB)) {
      onSelectDocument?.(id.slice(DOCUMENT_TAB.length));
      return;
    }
    // Leaving a document for a tool does not throw the document away: it is
    // still a tab, and coming back finds it where it was left.
    onSelectDocument?.(null);
    // A tool selected before the document was opened is still the store's
    // selection, sitting behind it. Asking for it again is what the store reads
    // as "close this one", so clearing the document is the whole of revealing
    // it — the same reason dismissing the last document does not re-select it.
    if (id !== null && id === store.activeModuleId && activeDocumentId !== null) return;
    setActiveModule(id);
  };
  const { overlay, hostRef, coveredRef, fullscreenCoveredRef, inlineMaxWidthPx, overlayLeftPx } = useOverlayDock(sizeKey, open, fullscreen);

  const hasOverview = overviewId !== null && relevantTabs.some(({module}) => module.id === overviewId);
  const openResource = store.openResource;
  const selectModule = store.setActiveModule;
  const selectedModuleId = store.activeModuleId;
  const viewIds = useMemo(() => relevantTabs.map(({module, relevance}) => ({id: module.id, label: relevance.tabLabel ?? module.id})), [relevantTabs]);
  const navigation = useMemo<DockNavigation | null>(() => !hasOverview || overviewId === null ? null : {
    overviewId,
    views: viewIds,
    open: (id, focus) => {
      onSelectDocument?.(null);
      if (focus?.callId || focus?.path) { onShowTab?.(id); openResource(id, focus.callId, undefined, focus.path); }
      else if (onShowTab) onShowTab(id);
      else if (selectedModuleId !== id) selectModule(id);
    },
    back: () => { onSelectDocument?.(null); if (selectedModuleId !== overviewId) selectModule(overviewId); },
  }, [hasOverview, overviewId, viewIds, onSelectDocument, onShowTab, openResource, selectModule, selectedModuleId]);
  const shownModule = visibleToolId === null ? null : relevantTabs.find(({module}) => module.id === visibleToolId)?.module ?? null;
  const HeaderAside = shownModule?.HeaderAside ?? null;

  // A closed panel is hidden, not torn down: an artifact tucked away by the
  // column switch keeps its frame, scroll position and unsent draft, and a tool
  // panel keeps whatever the reader typed into it. Re-parenting is not an
  // alternative — moving an iframe between parents reloads it.
  //
  // The presentation follows the room available and nothing else. It used to
  // follow `open` and `fullscreen` too, and each of those swapped one frame
  // component for another in the same place, which remounts everything below.
  // Now all four states are one host — see the frame's `presentation` prop.
  const floating = overlay && !fullscreen;

  const panelContent = (
    <DockLauncherProvider value={launcher}><DockNavigationProvider value={navigation}><DockChromeProvider value={null}>
      {/* onValueChange handles keyboard navigation (Arrow/Home/End).
          Pointer interactions flow through TabBar's onClick via pressedActiveIdRef
          to detect toggles, but those events do not conflict with onValueChange:
          Radix fires onValueChange on pointer-down before onClick, so the store
          updates first and the ref comparison in onClick uses the post-update
          value. Net result: keyboard and mouse both update the active tab. */}
      <Tabs
        value={activeTabId}
        onValueChange={selectAnyTab}
        className="min-h-0 flex-1 gap-0"
      >
        <div className="flex h-[var(--app-rail-header-height)] shrink-0 items-center border-b border-line bg-panel">
          {/* The background tasks panel titles itself instead of carrying a tab,
              but only while it is the dock's single panel AND nothing is waiting
              to be restored. With other panels present the tab strip has to
              stay, or opening background tasks strands the reader with no way
              back to Code, Changes or API — and the same is true of a strip that
              looks single only because the rest were put away: the `+` rides in
              the strip, so a title where the strip should be is a one-way door
              wearing a different shape. */}
          {activeTabId === "subagents" && tabs.length === 1 && hiddenTabs.length === 0 && !(onHideTab && onShowTab) ? <span className="min-w-0 flex-1 px-3 py-2 text-ui text-muted-ink">Background tasks</span> : <TabBar
            tabs={tabs}
            activeId={activeTabId}
            hiddenTabs={strippedHiddenTabs}
            onShowTab={onShowTab}
            onNewTab={launcher ? () => onShowTab?.(NEW_TAB_ID) : undefined}
            pressedActiveIdRef={pressedActiveIdRef}
            onTabSelect={selectAnyTab}
            menuFor={onHideTab && onShowTab ? menuFor : undefined}
            splitId={splitId}
            renaming={renaming}
            onRename={(id, name) => { setRenaming(null); if (name === null) return; const names = {...arrangement.names}; const trimmed = name.trim().slice(0, 80); if (trimmed) names[id] = trimmed; else delete names[id]; arrange({names}); }}
            onStartRename={(id) => { if (isTool(id) && id !== overviewId) setRenaming(id); }}
          />}
          <div className="flex shrink-0 items-center gap-0.5 px-2">
            {HeaderAside && activeDocumentId === null ? <HeaderAside /> : null}
            {splitId !== null ? <Tooltip>
              <TooltipTrigger render={<Button variant="icon" size="icon-sm" aria-label={t("Close split view")} tooltip={t("Close split view")} title={undefined} aria-pressed onClick={() => arrange({split: null})} className={cn("size-7", DOCK_HEADER_BUTTON)}><Columns2 className="size-3.5" /></Button>} />
              <TooltipContent>Close split view</TooltipContent>
            </Tooltip> : null}
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    variant="icon"
                    size="icon-sm"
                    aria-label={fullscreen ? t("Exit full-screen panel") : t("Expand panel to full screen")}
                    tooltip={fullscreen ? t("Exit full-screen panel") : t("Expand panel to full screen")}
                    title={undefined}
                    aria-pressed={fullscreen}
                    onClick={() => setFullscreen((value) => !value)}
                    className={cn("size-7", DOCK_HEADER_BUTTON)}
                  >
                    {fullscreen ? <Minimize2 className="size-3.5" /> : <Maximize2 className="size-3.5" />}
                  </Button>
                }
              />
              <TooltipContent>{fullscreen ? t("Exit full-screen panel") : t("Expand panel to full screen")}</TooltipContent>
            </Tooltip>
            <Button type="button" variant="ghost" size="sm" onClick={closePanel} className={cn("h-11", floating ? "sm:h-7" : "sm:hidden")} data-panel-back-to-chat>
              <ArrowLeft className="size-4" aria-hidden />
              Back to chat
            </Button>
            <Tooltip>
              <TooltipTrigger render={
                <Button
                  variant="icon"
                  size="icon-sm"
                  aria-label={t("Close panel")}
                  tooltip={t("Close panel")}
                  title={undefined}
                  onClick={closePanel}
                  className={cn("size-7 max-sm:hidden", floating && "hidden", DOCK_HEADER_BUTTON)}
                >
                  <X className="size-3.5" />
                </Button>
              } />
              <TooltipContent>{t("Close panel")}</TooltipContent>
            </Tooltip>
          </div>
        </div>
        {recoveringHiddenPanel && activeDocumentId === null && (
          <p className="px-3 py-4 text-ui text-muted-ink">Panel hidden. Use + to reopen a panel.</p>
        )}
        <div
          ref={documentSlotRef}
          className="flex min-w-0 shrink-0 flex-wrap items-center gap-2 border-b border-line bg-panel px-3 py-2 empty:hidden"
        />
        {/* Every tab keeps its own panel mounted. An artifact's iframe, scroll
            position and unsent draft — and a tool's typed filter or selection —
            are the whole reason a tab is better than a swap, and the primitive
            already owns the tab-to-panel relationship that makes it navigable. */}
        {/* Every artifact body lives here, under this one parent, whether or
            not it currently has a tab: React cannot carry a subtree that moves
            between parents, so an artifact that changed places when the panel
            changed session would be rebuilt — the iframe reloaded, the draft
            gone — which is the opposite of what keeping it mounted is for. The
            ones belonging to another session simply match no tab and stay
            hidden until the panel looks at that session again. */}
        {/* A panel that is not the selected one is hidden by this strip's own
            selection, in the same commit that moves the selection. The tabs
            primitive hides a panel it has left only after a frame — it keeps
            the outgoing panel mounted and visible until its exit transition
            is found to be over — so relying on its `data-hidden` alone painted
            one frame with the old panel and the new one stacked, and the new
            panel's content jumping up when the old one went. */}
        <div className={cn("flex min-h-0 flex-1", splitId !== null ? "flex-row" : "flex-col")} data-split-view={splitId !== null ? "" : undefined}>
        {documentBodyFor && mountedIds.map((id) => (
          <TabsContent
            key={id}
            value={`${DOCUMENT_TAB}${id}`}
            keepMounted
            className={cn(
              "flex min-h-0 flex-1 flex-col data-[hidden]:hidden",
              activeTabId !== `${DOCUMENT_TAB}${id}` && "hidden",
            )}
          >
            {documentBodyFor(id)}
          </TabsContent>
        ))}
        {/* Every tool the reader has opened keeps its own panel, not just the
            selected one: a typed filter, a selection or a scroll position in
            Code survives a trip through Browser the same way an artifact's
            does. Only the active tab carries the focus request, so asking one
            panel to focus a call does not rebuild the others.

            Within one session. A tool panel reads that session's trace, so it
            is built fresh for each — carrying one across would show the new
            session's work through the old one's filter and scroll. */}
        {relevantTabs.filter(({ module }) => mountedTools.has(module.id) || module.id === splitId).map(({ module }) => {
          const Component = module.panelRenderer!.Component;
          // The tab on screen, not merely the selected module: with a document
          // in front, no tool is the one being read, so none of them takes the
          // focus request or the live call.
          const activeHere = module.id === visibleToolId;
          return (
            <TabsContent
              key={module.id}
              value={module.id === visibleToolId && activeTabId !== null ? activeTabId : module.id}
              keepMounted
              className={cn(
                "min-h-0 min-w-0 flex-1 basis-0 overflow-auto data-[hidden]:hidden",
                visibleToolId !== module.id && module.id !== splitId && "hidden",
                module.id === splitId && "order-last flex! border-l border-line",
              )}
              data-split-pane={module.id === splitId ? "" : undefined}
            >
              <Component
                key={`${owner ?? ""}:${module.id}:${focusKeyFor(module.id)}`}
                sessionState={sessionState}
                active={activeHere && open}
                focusedCallId={activeHere ? store.focusedCallId : null}
                focusedPath={activeHere ? store.focusedPath : null}
              />
            </TabsContent>
          );
        })}
        </div>
      </Tabs>
      <ConfirmDialog open={askCloseAll} onOpenChange={setAskCloseAll} title={t("Close all tabs?")}
        description={hasOverview ? t("Summary stays open. You can reopen closed tabs from the New tab.") : t("You can reopen closed tabs from the New tab.")}
        confirmLabel={t("Close")} onConfirm={() => { setAskCloseAll(false); closeTabs(tabs.filter((tab) => tab.dismiss).map((tab) => tab.id), null); }} />
    </DockChromeProvider></DockNavigationProvider></DockLauncherProvider>
  );

  // One mounted host for all four presentations. The dock changes shape often —
  // it floats when the conversation runs out of room, sits inline when there is
  // room, spans the window full-screen, and hides when closed — and every one
  // of those used to be a different component in the same place, which React
  // resolves by throwing the panel away and building a new one. That is what
  // reloads an artifact's iframe and loses a tool's typed filter. The frame
  // takes the presentation as a prop instead, so the panel below is the same
  // element in every one of them.
  return (
    <>
    <div ref={hostRef} aria-hidden className="w-0 shrink-0" />
    <RightSideFloatingSurfaceFrame
      presentation={floating ? "floating" : "inline"}
      open={open}
      size={fullscreen ? "full" : sizeKey}
      ariaLabel="Panel dock"
      resizeStorageKey={resizeStorageKey}
      // Inline, the measured cap keeps a persisted drag width from squeezing
      // the conversation below its floor. Overlaid, the measured anchor puts
      // the takeover's left edge exactly where the conversation starts, so the
      // rail beside it stays visible and untouched.
      inlineMaxWidthPx={inlineMaxWidthPx}
      overlayLeftPx={floating ? overlayLeftPx : undefined}
      // The takeover covers this column completely, so the frame takes it out
      // of the tab order and the accessibility tree for as long as it does.
      takeoverCoveredRef={coveredRef}
      fullscreenCoveredRef={fullscreenCoveredRef}
      // Full screen is a fixed box spanning the window: a drag handle on its
      // left edge would fight the positioning, and a width saved from an
      // earlier drag would keep it from filling the space it just claimed.
      resizable={!fullscreen}
      // The dock's width follows the room beside the conversation, and room
      // does not animate: a cap applied as the panel opens must land at once,
      // the way a window's columns settle when it is resized. Animating it
      // read as the panel bouncing — it opened wide, then eased narrower
      // while the columns beside it were still moving.
      widthTransition={false}
      modalOnMobile
      onDismiss={closePanel}
      onEscape={closePanel}
      className={cn(
        "flex flex-col",
        // Inline, the dock is a column of the row rather than a card floating
        // over it: left border only, no shadow, flush corners.
        !floating && "shadow-none md:rounded-none md:border-0 md:border-l md:border-line",
        fullscreen && "md:fixed md:inset-y-0 md:left-[var(--sidebar-width)] md:right-0 md:z-50 md:h-dvh md:w-auto md:border-l-0",
        className,
      )}
    >
      {panelContent}
    </RightSideFloatingSurfaceFrame>
    </>
  );
}

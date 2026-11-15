// Panel-dock ToolModule contract — the one registration unit every app's
// right-side panel is built from.
//
// A module is one of three kinds, told apart by where its content comes from:
// - a trace module (Browser, Code, Changes, Git, PDF, Background tasks, any
//   builder capability): admitted when its toolName is declared or appears in
//   the trace, and shows a tab once `relevance` says there is something to see;
// - a host module (API, Side chat, New tab, shared files): a workspace tool the
//   host registers directly, named by a `__host_*` sentinel no tool call ever
//   matches, so neither capabilities nor the trace admit it;
// - an opt-in module (`optIn`): a host module off by default until the reader
//   adds it from the strip's `+`.
// Documents (artifacts) are not modules: the host hands them to PanelDock as
// tabs of their own.

import type {SessionStreamEvent, ResourceDescriptor} from "@agent/trace-store";
import type {ViewHost} from "@uikit/components/view-contract";
import type {ManifestPanelProps, ToolManifest} from "../tool-manifest";

// ---------------------------------------------------------------------------
// Event vocabulary
// ---------------------------------------------------------------------------

/**
 * String discriminants of the session stream events the current protocol
 * emits.
 *
 * The trailing `(string & Record<never, never>)` keeps the type an open
 * string union (auto-complete still works; arbitrary strings are accepted),
 * so a module that starts consuming a newly protocolled event does not need
 * this type widened first.
 */
export type EventKind =
  | SessionStreamEvent['type']
  | (string & Record<never, never>);

// ---------------------------------------------------------------------------
// Relevance descriptor
// ---------------------------------------------------------------------------

/**
 * Return value of panel.relevance(). Controls whether the PanelDock renders
 * a tab for this module and how the tab is labelled.
 */
export type PanelRelevance = {
  /** When false, the tab is hidden. The dock collapses when all tabs hide. */
  show: boolean;
  /**
   * Short badge string (count or indicator) shown on the tab chip.
   * Omit when there is nothing worth counting (e.g. static content panels).
   */
  badge?: string;
  /**
   * Human-readable label on the tab. Falls back to module id when omitted.
   * Keep under 12 chars; longer values are truncated on narrow docks.
   */
  tabLabel?: string;
  /**
   * Visual variant applied to the badge chip.
   * - "default"  neutral (gray) — stable or complete state
   * - "running"  animated / highlighted — work in progress
   * - "error"    red — failure state
   */
  badgeVariant?: 'default' | 'running' | 'error';
};

// ---------------------------------------------------------------------------
// Panel component props (framework-agnostic portion)
// ---------------------------------------------------------------------------

/**
 * Props injected by PanelDock into every panel Component.
 *
 * Panels must not read session state directly; all data flows through these
 * props so panels can be unit-tested without a live session or a mounted dock.
 */
export type PanelComponentProps = ManifestPanelProps;

// ---------------------------------------------------------------------------
// React-narrowed ToolModule
// ---------------------------------------------------------------------------

/**
 * ToolModule narrowed to React ComponentType<P> for inline and panel
 * components. This is the type an app registers its dock modules as.
 *
 * Defined as a standalone type (not an intersection with a generic form)
 * so that Component slots correctly accept both function components (FC<P>)
 * and class components (ComponentClass<P>).
 */
export type ToolModule = ToolManifest & {
  /** Stable unique identifier. Used as PanelDock store key. */
  id: string;
  /** Related views share one dock tab and visibility preference. */
  panelGroup?: {id: string; label: string};
  /**
   * An opt-in tool is off until the reader adds it from the strip's `+`
   * ("Add a tool"). It is not admitted by capabilities or the trace — it is
   * a workspace tool the person asks for, not a view of what the agent did.
   */
  optIn?: true;
  /** A plugin view that stands in for a built-in one (F27 `replaces`): the built-in module with this id gives up its
   *  slot to this one. */
  replacesView?: string;
  /** The apps that list this view; absent, every app does. A dock leaves out a view not for its app. */
  hosts?: readonly ViewHost[];
  /**
   * Right-side dock panel.
   * relevance() is called on every render; keep it cheap and side-effect-free.
   */
  /**
   * The view draws the panel's one header row itself (the browser's toolbar): with an overview, the panel draws no
   * header above it and hands it the back, expand and close controls through `useDockChrome()`.
   */
  ownsHeader?: true;
  /**
   * The pages this view holds for the session `owner` (the browser's), each drawn as a tab of its own on the strip
   * in place of the view's one tab, or null when it holds none.
   */
  pageTabs?: (owner: string | null) => DockPageSource | null;
  /** Drawn after the panel's title while this view is on screen (the overview's people). */
  HeaderAside?: import("react").ComponentType;
  /** EventKind values this module consumes; used for static analysis. */
  consumes: readonly EventKind[];
};

/** App-owned navigation can name the panel already selected by its control. */
export type PanelResourceRequest = ResourceDescriptor & {
  moduleId?: string;
  /** Asked for by name (an agent's explicit show): opens the view even when the session does not offer it yet. */
  shown?: true;
};

/** Pages a view draws as tabs of their own: what they are, which is on screen, and selecting or closing one. */
export type DockPageSource = {
  subscribe(listener: () => void): () => void;
  snapshot(): { tabs: readonly { id: string; label: string }[]; activeId: string | null };
  select(id: string): void;
  close(id: string): void;
};

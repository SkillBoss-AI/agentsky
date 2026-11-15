// @agent/trace-ui-react — React-typed ToolManifest surface (TraceKit P2).
//
// Narrows ToolManifestBase<TInlineProps, TPanelProps> to concrete React
// ComponentType<P> slots, producing the ToolManifest type that app code
// and third-party developers register.
//
// Re-exports all framework-agnostic contracts from @agent/trace-store so
// consumers need only one import path:
//
//   import type { ToolManifest, ManifestRendererProps } from '@agent/trace-ui-react';

import type {ComponentType} from 'react';
import type {ReducerState, OpenResourceHandler as StoreOpenResourceHandler} from '@agent/trace-store';

// Re-export all framework-agnostic manifest contracts verbatim.
export type {
  ManifestPanelRelevance,
  RenderTarget,
  ResourceDescriptor,
  TrustTier,
} from '@agent/trace-store';
export {
  effectiveRenderTarget,
  resolveManifest,
  resolveManifests,
} from '@agent/trace-store';

export type OpenResourceHandler = StoreOpenResourceHandler<HTMLElement>;

// ---------------------------------------------------------------------------
// React-typed component props
// ---------------------------------------------------------------------------

/**
 * Props received by every inline transcript row renderer registered via
 * ToolManifest.inlineRenderer.Component.
 *
 * The renderer must be pure: produce a deterministic element from these props
 * with no side effects. State for animation or expansion lives inside the
 * Component; cross-call coordination belongs in the session store.
 */
export type ManifestRendererProps = {
  /** Historical view: use recorded output without live lookups or resource actions. */
  readOnly?: boolean;
  /**
   * Canonical tool name for this call (e.g. 'browser_take_screenshot').
   * Use this rather than hard-coding a string — a predicate manifest may
   * match several distinct tool names.
   */
  toolName: string;
  /** Arguments supplied to the tool call. */
  args: Record<string, unknown>;
  /** Tool result, present once the call completes. */
  result?: Record<string, unknown>;
  /** Completion status. 'ok' | 'error' when done=true; undefined while in-flight. */
  status?: 'ok' | 'error';
  /** True when the tool call has received its result. */
  done: boolean;
  /** ISO timestamp of when the call started; drives elapsed-time counters. */
  startedAt?: string;
  /**
   * Called when the user interaction should open the right-side dock panel.
   * The host wires this to its dock store via OpenResourceHandler; the renderer
   * knows nothing about how the dock is shown.
   * undefined when the manifest has no panelRenderer.
   */
  onOpenPanel?: (invokingControl?: HTMLElement) => void;
};

/**
 * Props injected by the dock into every panel Component registered via
 * ToolManifest.panelRenderer.Component.
 *
 * Panels must not read session state directly. All data flows through these
 * props so panels are testable without a live session or a mounted dock.
 */
export type ManifestPanelProps = {
  /** Whether this retained panel is currently visible to the reader. */
  active?: boolean;
  /**
   * Current session transcript and metadata from the trace-store reducer.
   * Panels derive their display state from items, totals, and status here.
   */
  sessionState: ReducerState;
  /**
   * The callId the dock is asking the panel to scroll/highlight.
   * Populated when an inline row called onOpenPanel(); null otherwise.
   */
  focusedCallId?: string | null;
  /**
   * The file within focusedCallId's call the dock is asking the panel to
   * select, for calls that touch several files. null/undefined otherwise.
   */
  focusedPath?: string | null;
};

// ---------------------------------------------------------------------------
// React-narrowed ToolManifest
// ---------------------------------------------------------------------------

/**
 * ToolManifest — the canonical registration unit for TraceKit P2.
 *
 * Narrowed to React ComponentType<P> for both inline and panel renderers.
 * This is the type app code and third-party developers register.
 *
 * A manifest connects two things:
 *   1. Execution identity:  toolName          (what tool this manifest covers)
 *   2. Frontend rendering:  inlineRenderer + panelRenderer
 *
 * Minimal example — panel-only manifest:
 *
 *   const browserManifest: ToolManifest = {
 *     toolName: (name) => name.startsWith('browser_'),
 *     panelRenderer: {
 *       relevance: (state) => deriveBrowserRelevance(state),
 *       Component: BrowserPanel,
 *     },
 *     trustTier: 'firstParty',
 *   };
 *
 * Full example — inline thumbnail + panel:
 *
 *   const browserManifest: ToolManifest = {
 *     toolName: (name) => name.startsWith('browser_'),
 *     inlineRenderer: { Component: BrowserInlineThumbnail },
 *     panelRenderer: {
 *       relevance: deriveBrowserRelevance,
 *       Component: BrowserPanel,
 *     },
 *     trustTier: 'firstParty',
 *   };
 *
 * Session-level resolution:
 *
 *   const activeManifests = resolveManifests(allManifests, session.toolNames);
 *   // activeManifests contains only the manifests relevant to this session.
 *   // Pass activeManifests.map(m => m.panelRenderer).filter(Boolean) to
 *   // PanelDock for registration-driven tab rendering.
 */
export type ToolManifest = {
  /**
   * Canonical tool identifier.
   * - String: exact match against ToolItem.toolName.
   * - Function predicate: match the name and optional call input; discovery has no input.
   *
   * Last-registered manifest wins for string toolNames (resolveManifest
   * scans in reverse). Predicate manifests match any qualifying name.
   */
  toolName: string | ((name: string, input?: Record<string, unknown>) => boolean);

  /**
   * Inline transcript row renderer.
   * Renders a compact row for each tool call matching this manifest.
   * For browser tools: renders a thumbnail of the latest screenshot.
   */
  inlineRenderer?: {
    Component: ComponentType<ManifestRendererProps>;
  };

  /**
   * Right-side dock panel renderer.
   * When present, the dock shows a tab for this manifest whenever
   * panelRenderer.relevance() returns show=true.
   */
  panelRenderer?: {
    relevance(state: ReducerState): import('@agent/trace-store').ManifestPanelRelevance;
    Component: ComponentType<ManifestPanelProps>;
  };

  /**
   * Explicit render target. When omitted, derived automatically:
   *   both renderers → 'both' | panel only → 'panel' | otherwise → 'inline'.
   */
  renderTarget?: import('@agent/trace-store').RenderTarget;

  /**
   * Trust tier. Third-party contributions use host-owned constrained adapters.
   */
  trustTier: import('@agent/trace-store').TrustTier;
};

// ---------------------------------------------------------------------------
// Compile-time assignability proof
// ---------------------------------------------------------------------------
// Verify that the React ToolManifest is assignable to the resolver parameters.
// resolveManifests and resolveManifest require T extends {toolName: ...} —
// a structural constraint that ToolManifest satisfies. If the types below
// produce a type error, the resolver signatures are incompatible with the
// React ToolManifest and this file must be updated.
//
// ComponentType<P> = FC<P> | ComponentClass<P>. ComponentClass<P> is
// constructable-not-callable, so it is incompatible with (props: P) => unknown.
// The resolver's structural constraint ({toolName: ...}) avoids touching
// the Component slot entirely, which is why this assignment is safe.
//
type _AssertToolManifestResolvable =
  // resolveManifests: T extends {toolName}; ToolManifest satisfies this.
  ToolManifest extends Parameters<typeof import('@agent/trace-store').resolveManifests>[0][number]
    ? true
    : never;
// If the line above causes a type error, update the resolver constraints.
// eslint-disable-next-line @typescript-eslint/no-unused-vars
declare const _assertResolvable: _AssertToolManifestResolvable;

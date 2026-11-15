// @agent/trace-store — ToolManifest contracts (TraceKit P2).
//
// Framework-agnostic manifest type and session-level resolver.
// Consumers that need React-typed component slots should import the
// narrowed ToolManifest from @agent/trace-ui-react instead.
//
// Design principle: the public surface is intentionally small.
//   - renderTarget is DERIVED from the presence of inlineRenderer / panelRenderer,
//     so callers rarely need to declare it.
//   - consumes[] and capabilities[] are internal runtime concerns; the manifest
//     omits them to keep the third-party authoring API minimal.
//   - thirdParty renderers are host-owned adapters for validated contributions.
//     Untrusted manifests never supply Component functions.

import type {ReducerState} from './reducer';

// ---------------------------------------------------------------------------
// Primitive types
// ---------------------------------------------------------------------------

/**
 * Declares where a manifest's renderers are shown.
 * When omitted, derived from the presence of inlineRenderer / panelRenderer:
 *   both present → 'both' | only panel → 'panel' | otherwise → 'inline'.
 */
export type RenderTarget = 'inline' | 'panel' | 'both';

/**
 * Trust tier for the manifest's tool.
 * Third-party contributions use a trusted host adapter with a constrained
 * resource contract. This label never grants permission to execute code.
 */
export type TrustTier = 'firstParty' | 'thirdParty';

// ---------------------------------------------------------------------------
// Panel-relevance descriptor
// ---------------------------------------------------------------------------

/**
 * Return value of ToolManifest.panelRenderer.relevance().
 * Controls whether the dock renders a tab for this manifest and how it appears.
 */
export type ManifestPanelRelevance = {
  /** When false, the dock tab is hidden. Dock collapses when all tabs hide. */
  show: boolean;
  /**
   * Short badge string shown on the tab chip (e.g. "3" for screenshot count).
   * Omit when there is nothing worth counting.
   */
  badge?: string;
  /**
   * Human-readable tab label. Falls back to the manifest's toolName string
   * (or "Tool" for predicate manifests) when omitted. Keep under 12 chars.
   */
  tabLabel?: string;
  /**
   * Visual variant applied to the badge chip.
   * - 'default' (gray) — stable or complete state
   * - 'running' (animated) — work in progress
   * - 'error' (red) — failure state
   */
  badgeVariant?: 'default' | 'running' | 'error';
};

// ---------------------------------------------------------------------------
// Right-panel resource descriptor
// ---------------------------------------------------------------------------

/**
 * Descriptor emitted by an inline renderer to request the right-side dock
 * panel to open and focus a particular resource.
 *
 * The host's onOpenResource handler receives this and switches the dock to
 * the manifest's panel tab (if any). The actual panel Component stays in the
 * app; the kit side only defines the descriptor shape.
 */
export type ResourceDescriptor = {
  /**
   * The manifest's toolName (string form) that owns this resource.
   * For predicate manifests, use the canonical label you want the dock to use
   * (e.g. 'browser' when the predicate matches all browser_* tools).
   */
  toolName: string;
  /** Optional: ask the panel to scroll/highlight a specific call. */
  focusCallId?: string;
  /**
   * Optional: with focusCallId, the file a multi-file call touched that the
   * panel should select. A call that edits several files is one call id.
   */
  focusPath?: string;
};

/**
 * Callback the host passes to inline renderers to open the right panel.
 * The host wires this to its dock store; the renderer knows nothing about
 * how the panel is shown.
 */
export type OpenResourceHandler<InvokingControl = unknown> = (resource: ResourceDescriptor, invokingControl?: InvokingControl) => void;

// ---------------------------------------------------------------------------
// ToolManifest — framework-agnostic generic form
// ---------------------------------------------------------------------------

/**
 * ToolManifest<TInlineProps, TPanelProps> — generic, framework-agnostic form.
 *
 * Third-party consumers using React should import the narrowed ToolManifest
 * from @agent/trace-ui-react, which fixes TInlineProps → ManifestRendererProps
 * and TPanelProps → ManifestPanelProps.
 *
 * Key design comparisons (documented in TraceKit P2 PR body):
 *
 * **Design A (chosen): ToolManifest as a standalone type**
 *   One type for both registration and runtime use. renderTarget is derived,
 *   not declared, hiding that complexity from the caller. No conversion layer.
 *   Pro: smallest public interface; existing module code adapts directly.
 *   Con: exposes the full Component slot to callers who only want panel or inline.
 *
 * **Design B: Separate ToolManifest + ToolModule conversion**
 *   ToolManifest = slim external surface (no consumes, no capabilities).
 *   ToolModule = internal runtime type. createManifest() converts between them.
 *   Pro: cleanest external API; internal runtime fields invisible to third parties.
 *   Con: indirection layer; two types to maintain; conversion at every registration.
 *
 * Design A wins because: single type = smallest public interface; renderTarget
 * derivation hides the complexity that Design B avoids via separation; and the
 * conversion layer in Design B adds indirection without hiding enough to justify it.
 */
export type ToolManifestBase<TInlineProps = object, TPanelProps = object> = {
  /**
   * Canonical tool identifier.
   * - String: exact match against ToolItem.toolName.
   * - Function predicate: match the name and, optionally, a specific call input.
   *   Session capability discovery supplies no input.
   *   (e.g. (name) => name.startsWith('browser_') for all browser_* tools).
   *
   * Last-registered manifest wins for string toolNames (resolveManifest scans
   * in reverse). Predicate manifests match any qualifying name.
   */
  toolName: string | ((name: string, input?: Record<string, unknown>) => boolean);

  /**
   * Inline transcript row renderer.
   * Renders a compact row for each tool call whose name matches this manifest.
   * The Component receives ManifestRendererProps (React-narrowed) or TInlineProps
   * in non-React contexts.
   *
   * For the browser sample: renders a thumbnail of the latest screenshot with
   * a click handler that calls onOpenPanel() to open the right-side dock.
   */
  inlineRenderer?: {
    Component: (props: TInlineProps) => unknown;
  };

  /**
   * Right-side dock panel renderer.
   * When present, the dock shows a tab for this manifest whenever
   * panelRenderer.relevance() returns show=true.
   *
   * relevance() is called on every render cycle; keep it pure and cheap.
   * The Component receives ManifestPanelProps (React-narrowed) or TPanelProps.
   */
  panelRenderer?: {
    relevance(state: ReducerState): ManifestPanelRelevance;
    Component: (props: TPanelProps) => unknown;
  };

  /**
   * Explicit render target declaration.
   * When omitted, derived from the presence of inlineRenderer / panelRenderer:
   *   both present → 'both'
   *   only panelRenderer → 'panel'
   *   only inlineRenderer or neither → 'inline'
   *
   * Declare explicitly only when the derived value is wrong for your use case
   * (e.g. a manifest with no inlineRenderer that still wants renderTarget='both'
   * because it plans to add one later).
   */
  renderTarget?: RenderTarget;

  /**
   * Trust tier. 'firstParty' is the only valid value in this release.
   * All first-party manifests have full access to PanelHost capabilities.
   * Third-party manifests (future) will receive a restricted PanelHost.
   */
  trustTier: TrustTier;
};

// ---------------------------------------------------------------------------
// Session-level resolver
// ---------------------------------------------------------------------------

/**
 * Resolve which manifests are active for a given session's declared tool set.
 *
 * A manifest is active if its toolName matches at least one name in
 * sessionToolNames (exact string equality, or predicate returning true).
 *
 * Call this once when the session's tool list is known (e.g. on session init
 * or when the tool list changes). The resolved set configures the dock and
 * the inline renderer registry for that session.
 *
 * Order is preserved. Last-registered-wins for string toolNames is enforced
 * by resolveManifest, not here — resolveManifests is a filter, not a deduplicator.
 *
 * @param allManifests  The full registered manifest set (application-scoped).
 * @param sessionToolNames  Tool names declared as available in this session.
 */
// Minimal structural constraint for the resolver functions.
// The resolvers only read toolName; they do not inspect component slots.
// Using a minimal structural type (instead of ToolManifestBase<any, any>) means
// any type whose toolName matches — including React's ToolManifest, which uses
// ComponentType<P> that includes ComponentClass<P> (constructable, not callable) —
// is accepted without a type error.
type WithToolName = {toolName: string | ((name: string, input?: Record<string, unknown>) => boolean)};
// Minimal structural constraint for effectiveRenderTarget.
// Only the three optional fields it reads are required.
type WithRenderers = {
  renderTarget?: RenderTarget;
  inlineRenderer?: unknown;
  panelRenderer?: unknown;
};

export function resolveManifests<T extends WithToolName>(
  allManifests: readonly T[],
  sessionToolNames: readonly string[],
): T[] {
  return allManifests.filter(manifest =>
    sessionToolNames.some(name => manifestMatchesTool(manifest, name)),
  );
}

/**
 * Find the first matching manifest for a specific tool name, with
 * last-registered-wins semantics (scans from the end).
 *
 * Returns undefined when no manifest matches — callers should fall back
 * to a generic renderer.
 *
 * @param allManifests  The full registered manifest set.
 * @param toolName  Exact tool name from a ToolItem.toolName.
 */
export function resolveManifest<T extends WithToolName>(
  allManifests: readonly T[],
  toolName: string,
  input?: Record<string, unknown>,
): T | undefined {
  for (let i = allManifests.length - 1; i >= 0; i--) {
    if (manifestMatchesTool(allManifests[i], toolName, input)) return allManifests[i];
  }
  return undefined;
}

/**
 * Derive the effective render target from a manifest's declared renderers.
 * When manifest.renderTarget is set, it takes precedence; otherwise inferred.
 */
export function effectiveRenderTarget(manifest: WithRenderers): RenderTarget {
  if (manifest.renderTarget !== undefined) return manifest.renderTarget;
  const hasInline = manifest.inlineRenderer !== undefined;
  const hasPanel = manifest.panelRenderer !== undefined;
  if (hasInline && hasPanel) return 'both';
  if (hasPanel) return 'panel';
  return 'inline';
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

function manifestMatchesTool(manifest: WithToolName, toolName: string, input?: Record<string, unknown>): boolean {
  if (typeof manifest.toolName === 'function') return manifest.toolName(toolName, input);
  return manifest.toolName === toolName;
}

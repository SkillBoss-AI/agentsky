// @agent/trace-ui-react — React component layer for session transcripts.
//
// Phase 1 scaffold: re-exports from @agent/trace-store so importers can start
// depending on this package before the UI components are migrated in Phase 2
// (after PR #481 merges).
//
// Phase 2 will add:
//   MessageRow, ThinkingBlock, ToolRenderer, TurnIndicator,
//   ToolRendererProvider, chat-markdown, chat-media, edit-diff,
//   long-text-collapse, preview-pane, session-metrics,
//   playground-composer, playground-comparison, comparison-frame,
//   playground-result-view, background-tasks, right-side-surface.

import { createElement, Fragment, type ReactNode } from "react";

/**
 * Owns transcript iteration while the host keeps its existing visual renderers.
 * This is the Phase 1 rendering seam: products supply presentation through one
 * callback instead of copying a second transcript traversal.
 */
export function TraceTranscript<Item>({
  items,
  renderItem,
}: {
  items: readonly Item[];
  renderItem: (item: Item, index: number) => ReactNode;
}) {
  return createElement(Fragment, null, items.map(renderItem));
}

export type {
  ChatTurn,
  ReasoningItem,
  ReducerState,
  SessionStreamEvent,
  SessionTotals,
  ToolItem,
  TranscriptItem,
  TurnUsage,
  UsageItem,
} from '@agent/trace-store';

export {
  EMPTY_TOTALS,
  applyEvent,
  emptyState,
  feedSseText,
  isActivityItem,
  replayEvents,
  replayTransport,
  sessionCostUsd,
  sseTransport,
} from '@agent/trace-store';

// Phase 2: chat UI components
// DIFF_RENDERABLE_NAMES is intentionally NOT re-exported here — it is a
// renderer-coverage test aid (import from './edit-diff' directly in tests
// that need it). Exposing it through the public index would add a test-only
// surface to the production API.
//
// renderedLines, by contrast, is a production shared contract: both the
// transcript's EditDiffSnippet and the Code dock use it to choose and fold
// diff lines. It is deliberately part of the public index.
export { EditDiffSnippet, editDiffHunks, editDiffFiles, looksLikeEdit, renderedLines } from './edit-diff';
export type { DiffLine, RenderedLine } from './edit-diff';

// Phase 2: ToolManifest registration interface and session resolver.
export type {ToolManifest, ManifestRendererProps, ManifestPanelProps} from './tool-manifest';
export {effectiveRenderTarget, resolveManifest, resolveManifests} from './tool-manifest';
export type {
  ManifestPanelRelevance,
  OpenResourceHandler,
  RenderTarget,
  ResourceDescriptor,
  TrustTier,
} from './tool-manifest';

// Fenced-block DSL types and parsers (re-exported from @agent/trace-store).
export type {
  ChartDsl,
  ChartDataPoint,
  ChartType,
  TableDsl,
  TableAlign,
  ParseError,
} from '@agent/trace-store';
export {parseChartDsl, parseTableDsl} from '@agent/trace-store';

// Fenced-block rendering components.
export {FencedChart} from './fenced-chart';
export type {FencedChartProps} from './fenced-chart';
export {DataTable} from './fenced-table';
export type {DataTableProps} from './fenced-table';

// Activity-lines: tool event → locale-keyed display line pipeline.
// Pure layer (no React dependency) — safe to use in workers and tests.
export type { ActivityEvent, ActivityLine, ActivityRenderer } from './activity-lines/core';
export {
  CANONICAL_TOOL_ALIASES,
  TOOL_LOOKUP,
  toCanonical,
  toCanonicalApp,
  registerActivity,
  renderActivity,
  getRenderer,
  getRendererUsageCounts,
  getZeroUseCanonicals,
  createTranslate,
  resolveLocale,
  registerLocale,
  getRegisteredLocales,
  activityLinesToDisplay,
  traceTurnSummary,
  traceWordingFamily,
  hasTraceSummaryPhrase,
} from './activity-lines/index';

export type { ToolRenderCall, ToolRenderStatus } from "./tool-render-call";
export {
  ToolRendererProvider,
  useToolRendererRegistry,
  useToolResourceOpener,
  useRenderTool,
  resolveToolRenderer,
} from "./tool-renderer-registry";
export type {
  ToolRendererDensity,
  ToolRendererProps,
  ToolRendererRegistration,
} from "./tool-renderer-registry";
export { groupToolRuns, traceCardRowClass, traceWorkLogClass, TraceToolGroup, TraceToolRow } from "./tool-work-group";
export { traceTriggerClass, TraceChevron } from "./trace-tool-disclosure";
export type { TraceCallOptions, TraceCallRenderer } from "./tool-work-group";
export { TraceToolDisclosure } from "./trace-tool-disclosure";
export { traceToolFamilyIcon, traceGroupFamilyIcon, TraceToolIconSlot } from "./trace-tool-icon";
export { TranscriptRow } from "./transcript-row";
export type { TranscriptMarker } from "./transcript-row";
export { useVerboseTranscript, __resetVerboseTranscript } from "./use-verbose-transcript";

export {
  isCommandLikeName,
  isShellToolName,
  redactCommandSecrets,
  humanizeCommandLine,
  todoChecklistLines,
  pickToolSummaryString,
} from "./tool-summary-helpers";
export type { TodoChecklistLine } from "./tool-summary-helpers";

export { NO_RESULT_RECORDED } from "./tool-render-state";
export { publicPayloadText } from "./tool-payload-text";
export { formatPayload } from "./tool-payload-format";
export { ToolPayload } from "./tool-payload";
export { coalesceConsecutiveToolCalls } from "./tool-render-call-coalescing";
export { hasUnrecoveredFailure, isRetryOf, isRetryRun, retryNote, retryNoteFor, retryRunSummary, sameAction } from "./trace-tool-retry";
export { traceObject } from "./trace-tool-object";
export { fillTracePhrase, traceActionPhrase, traceActionSentence, traceToolIdentity, traceWorkStepPhrase, traceWorkStepSentence, type TracePhrase } from "./trace-tool-wording";
export { inflectDescription, workRunTitle } from "./activity-lines/work-summary";
export type { WorkRunStep } from "./activity-lines/work-summary";
export { readableToolName } from "./reach-tool-wording";
export { declaredFailureReason, traceFailure } from "./trace-tool-failure";

export { manifestRendererProps } from "./manifest-tool-props";
export { buildReadDisplayEntries, type ReadDisplayEntry } from "./read-display-entries";
export { ToolCallRenderer, ToolCallList } from "./tool-renderer";

export { deriveChildSnapshots, type ChildSnapshot } from "./child-snapshots";
export { BackgroundTasksPanel, BackgroundTasksButton, type BackgroundTaskEntry } from "./background-tasks-panel";
export { TodoPlanProvider, latestRecordedPlan } from "./todo-plan-context";

export { ChildCallRow } from "./child-call-row";
export {SessionStreamProvider, useSessionStreamHost, type ObservedSession, type SessionStreamSubscription} from './session-stream-provider';

export { getBrowserNotificationPermission, requestBrowserNotificationPermission, type BrowserNotificationPermission } from "./browser-session-notifications";

// The standing goal's moments, drawn between turns in every transcript that
// renders one. Shared so the console and the consumer app say the same thing
// about why a session took a turn nobody asked for.
export {GoalMarkRow} from './goal-mark-row';

// The right-side panel dock: one tabbed panel, its selection and visibility
// store, and the module contract every app's dock registers against.
export type {EventKind, PanelRelevance, PanelComponentProps, ToolModule, PanelResourceRequest, DockPageSource} from "./panel-dock/tool-module";
export {resolveSessionToolManifests} from "./panel-dock/session-manifests";
export {
  dockReducer, initialDockState, usePanelDockStore,
  DOCK_VISIBILITY_STORAGE_KEY, DOCK_ADDED_TOOLS_STORAGE_KEY, DOCK_REVEAL_EVENT,
  revealDockModule, readDockVisibility, writeDockVisibility, computeVisibleIds, useDockVisibility,
} from "./panel-dock/dock-store";
export type {DockSelection, DockAction, PanelDockStore, DockVisibility} from "./panel-dock/dock-store";
export {DockLauncherProvider, useDockLauncher, DockNavigationProvider, useDockNavigation, DockChromeProvider, useDockChrome, NEW_TAB_ID, TOOL_SHORTCUTS} from "./panel-dock/launcher-context";
export type {LauncherTool, DockLauncher, DockNavigation, DockChrome} from "./panel-dock/launcher-context";
export {PanelDock, dockSizingId, dockReservedPx, dockInlineCapacityPx, dockOverlayReservedPx, dockShouldOverlay} from "./panel-dock/PanelDock";
export type {PanelDockProps} from "./panel-dock/PanelDock";
export {PanelDockToggle} from "./panel-dock/panel-dock-toggle";

// Streaming markdown renderer for agent Response turns.
// Uses the existing react-markdown + remark-gfm/remark-math/rehype stack —
// no second markdown engine.
export { ResponseMarkdown } from "./response-markdown";
export type { ResponseMarkdownProps } from "./response-markdown";
// Plugin pipeline and streaming preprocessor exported so host apps can compose
// them with their own render surfaces (e.g. a chat overlay that is not a full
// ResponseMarkdown).
export {
  fenceUnfencedDiffHunks,
  normalizeLatexDelimiters,
  preprocessResponseMarkdown,
  remarkTrimCjkAutolinks,
  remarkGuardInlineMath,
  RESPONSE_REMARK_PLUGINS,
  RESPONSE_REHYPE_PLUGINS,
} from "./response-markdown-plugins";
export { closeIncompleteFences } from "./streaming-markdown-preprocessor";

export { READING_COLUMN, READING_COLUMN_ROWS } from './reading-column';
export * from './code-diff-sides';
export { AnnotationModeHint } from './annotation-mode-hint';
export * from './annotation-design-types';
export { MessageRow } from './message-row';
export { communicationTimestampMs } from './communication-timestamp';

export { PluginViewFrame, type PluginViewRead } from "./plugin-view-frame";

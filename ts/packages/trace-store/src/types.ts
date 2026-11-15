// @agent/trace-store — framework-agnostic session transcript types.
//
// Extracted from ts/apps/asteroids/src/components/chat/session-chat.tsx so the
// same vocabulary is available in the package layer without a React dependency.
// The originating file owns the authoritative JSDoc; keep these in lock-step.

import type {
  MessagePart,
  ReasoningPart,
  StatusPart,
  ToolCallPart,
  ToolResultPart,
} from '@agent/spec';
import type {TurnRun} from './turn-run';

// ---------------------------------------------------------------------------
// Turn types
// ---------------------------------------------------------------------------

/** One priced turn's usage receipt (RFC-0060 §6.3). */
export type TurnUsage = {
  kind?: string;
  provenance?: string;
  id: string;
  /** When the platform recorded this receipt, where the builder had it. A
   *  reader that places receipts in time must handle its absence rather than
   *  substitute a moment of its own. */
  at?: string;
  tokens: {
    input: number;
    output: number;
    cachedInput: number;
    cacheCreation: number;
  };
  listCostUsd: number | null;
  billedCostUsd: number;
  basis: string | null;
  /** Who covered a turn booked at $0, when the ledger can name them.
   *  `subscription` = the reader's own model plan paid for it. */
  coveredBy?: 'subscription' | 'arena' | null;
  model: string | null;
  durationMs: number | null;
  interrupted: boolean;
};

export type ChatTurn = {
  /** Stable key: ledger message id, or a local- key for optimistic sends. */
  key: string;
  role: 'user' | 'agent';
  /** When the platform recorded this turn. It travels with the turn so a reader
   *  that places turns in time keeps the moment wherever the item is carried;
   *  absent for a turn this reader sent and the platform has not confirmed. */
  at?: string;
  parts: MessagePart[];
  /** True when the turn arrived while another turn was in flight (steering). */
  steered?: boolean;
  source?: string;
  runMessageId?: string;
  nativeFork?: { turnId: string; itemId: string };
  /** Who sent a person turn; owner marks the session owner independently of the viewer. */
  actor?: { id: string; name: string | null; owner?: true };
  /** Where a person turn was sent from, where it ran and in what environment. */
  run?: TurnRun;
  /** True on a person turn whose run someone stopped, so the work it started
   *  still reads as stopped once a later turn follows it. */
  stopped?: true;
  /** The execution run this turn belongs to, when several runs share the Session (`run_id`). */
  runId?: string;
  /** The Agent of that run. */
  agentId?: string;
};

/** A native reply identity is usable only when both opaque IDs are present. */
export function nativeForkIdentity(metadata: unknown): ChatTurn['nativeFork'] | undefined {
  if (!metadata || typeof metadata !== 'object' || !('nativeFork' in metadata)) return;
  const native = metadata.nativeFork;
  if (!native || typeof native !== 'object' || !('turnId' in native) || !('itemId' in native)) return;
  if (typeof native.turnId !== 'string' || !native.turnId || typeof native.itemId !== 'string' || !native.itemId) return;
  return {turnId: native.turnId, itemId: native.itemId};
}

/** Collapsed thinking lines rendered between bubbles. */
export type ReasoningItem = {
  key: string;
  kind: 'reasoning';
  /** When the platform recorded this thought, carried with it so a reader that
   *  places a conversation in time does not have to guess where it belongs. */
  at?: string;
  text: string;
  redacted: boolean;
  stream_id?: string | null;
  stream_index?: number | null;
  runId?: string;
  agentId?: string;
  /** Engine duration from the following turn receipt, projected by
   *  bindReasoningDurations. Null until the receipt arrives. */
  durationSeconds?: number | null;
};

/** Compact expandable tool rows rendered between bubbles. */
export type ToolItem = {
  key: string;
  kind: 'tool';
  callId: string;
  runMessageId?: string;
  /** The run that made this call: a call id pairs only with a result of the same run. */
  runId?: string;
  agentId?: string;
  toolName: string;
  args: Record<string, unknown>;
  /**
   * The input JSON written so far while the engine is still writing it;
   * `args` is what that text says up to here. Gone once the complete input
   * arrives.
   */
  argsText?: string;
  result?: Record<string, unknown>;
  status?: 'ok' | 'error';
  done: boolean;
  /** Delivery failure for one submitted answer; native completion remains authoritative. */
  questionReplyError?: {message: string; replyMessageId: string};
  /** ISO timestamp of first appearance; drives a live elapsed counter. */
  startedAt?: string;
  /**
   * ISO timestamp when the tool call completed (done became true). Used to
   * derive a stable elapsed duration for history lanes without relying on
   * render-time Date.now(). Set by the reducer on the first done transition.
   */
  completedAt?: string;
  /**
   * Key of the result event folded into this call. A later delivery of that
   * same event is already applied, even once a newer user turn stands between
   * it and the call. Set wherever a result is folded: the reducer and any
   * history reader that seeds items without a seen set.
   */
  resultKey?: string;
};

/** Per-turn cost/token receipt rendered inline below the agent turn. */
export type UsageItem = {
  key: string;
  kind: 'usage';
  usage: TurnUsage;
};

/** What the grader said about one criterion on one iteration. */
export type GoalCriterionVerdict = {id: string; met: boolean; reason: string};

/**
 * A moment in the session's standing goal, rendered between turns: the loop
 * taking a turn, the grader's read of it, or the goal reaching an end. These
 * are not conversation — the turn the loop takes is not a message the person
 * sent — so they render as their own marks rather than as bubbles.
 */
export type GoalItem = {
  key: string;
  kind: 'goal';
  event: 'defined' | 'iteration' | 'evaluation' | 'status';
  goalId: string | null;
  /** Creation request identity; older stored definitions may omit it. */
  requestId?: string;
  iteration: number | null;
  maxIterations: number | null;
  /** The objective on `defined`; the text the loop sent on `iteration`. */
  text?: string;
  result?: 'satisfied' | 'needs_revision' | 'failed';
  explanation?: string;
  criteria?: GoalCriterionVerdict[];
  status?: 'active' | 'paused' | 'completed' | 'stopped';
  stopReason?: string | null;
  /** When the platform recorded this moment. */
  at?: string;
};

/**
 * A line the platform leaves in the transcript where a turn ended other than by
 * finishing: a terminal error, a stop reason, or a stop. It belongs to a run
 * when one is named, so concurrent runs each read their own ending.
 */
export type NoticeItem = {
  key: string;
  kind: 'notice';
  notice: 'error' | 'stop-reason' | 'stopped';
  text: string;
  /** Values for the `{name}` placeholders in `text`. */
  params?: Record<string, number>;
  code?: string | null;
  runId?: string;
  agentId?: string;
  at?: string;
};

export type TranscriptItem =
  | ChatTurn
  | ReasoningItem
  | ToolItem
  | UsageItem
  | GoalItem
  | NoticeItem;

/** True for work-record items (reasoning, tool, usage, goal, notice) vs. conversation turns. */
export function isActivityItem(
  item: TranscriptItem,
): item is ReasoningItem | ToolItem | UsageItem | GoalItem | NoticeItem {
  return 'kind' in item;
}

// ---------------------------------------------------------------------------
// Session totals
// ---------------------------------------------------------------------------

export type SessionTotals = {
  /** The cumulative usage request failed; numeric defaults are not cost evidence. */
  costUnavailable?: boolean;
  costBreakdownUnavailable?: boolean;
  unclassifiedCostUsd?: number;
  /** The ledger answered and the surface is withholding it — a blind Arena
   *  contestant's price names it. Distinct from `costUnavailable` (nobody
   *  knows) and from a real zero (a free match costs the reader nothing). */
  costHidden?: boolean;
  costUsd: number;
  listCostUsd: number;
  modelListCostUsd?: number | null;
  billedCostUsd: number;
  /** Set when a receipt in this session was covered by the reader's own model
   *  subscription. Only consulted where the session was billed nothing, so it
   *  answers "who paid the zero", never "was anything charged". */
  coveredBy?: 'subscription' | 'arena' | null;
  runtimeCostUsd?: number;
  capabilityCallCostUsd?: number;
  /** Connector-call cost for this session (CONNECTOR_CALL ledger kind). */
  connectorCallCostUsd?: number;
  /** Runtime is still accruing or waiting for the runtime billing window. */
  costFinalizing?: boolean;
  tokens: number;
  tokenParts?: {
    input: number;
    output: number;
    cachedInput: number;
    cacheCreation: number;
  };
  /** Original ledger allocations; null/absent means some model charges lack them. */
  tokenCostsUsd?: { input: number; output: number; cachedInput: number; cacheCreation: number } | null;
  turns: number;
  /** Sum of reported receipt durations; session active time comes from SessionActivity. */
  durationMs: number;
  /** True only when every turn receipt contributing to duration is measured. */
  durationComplete?: boolean;
};

export const EMPTY_TOTALS: SessionTotals = {
  costUsd: 0,
  listCostUsd: 0,
  billedCostUsd: 0,
  runtimeCostUsd: 0,
  capabilityCallCostUsd: 0,
  connectorCallCostUsd: 0,
  costFinalizing: false,
  tokens: 0,
  tokenParts: {input: 0, output: 0, cachedInput: 0, cacheCreation: 0},
  turns: 0,
  durationMs: 0,
};

/** The total amount actually charged: billed turn cost + runtime + capability calls. */
export function sessionCostUsd(totals: SessionTotals): number {
  return (
    totals.billedCostUsd +
    (totals.unclassifiedCostUsd ?? 0) +
    (totals.runtimeCostUsd ?? 0) +
    (totals.capabilityCallCostUsd ?? 0) +
    (totals.connectorCallCostUsd ?? 0)
  );
}

// ---------------------------------------------------------------------------
// Stream event vocabulary (keep in lock-step with session-chat.tsx)
// ---------------------------------------------------------------------------

/** How a turn stopped, carried by `session.status_idle`. An interrupted turn
 *  idles with `end_turn`; a turn the host gave up on after retries idles with
 *  `retries_exhausted`, preceded by an exhausted `session.error`. */
export type SessionStopReason = {type: 'end_turn' | 'retries_exhausted' | 'budget_reached' | (string & {})};

/** An engine or host failure inside a turn. `retrying` means the turn is still
 *  running and will continue; `exhausted` (or no retry status) means the turn
 *  is over and a `session.status_idle` follows. */
export type SessionError = {
  type: string;
  message: string;
  retry_status?: 'retrying' | 'exhausted';
  question_call_id?: string;
  reply_message_id?: string;
};

export type SessionStreamEvent = {
  /** Stable lifecycle/event identity, preserved across reconnect replay. */
  id?: string;
  /** The execution run this event belongs to, when the platform names one. */
  run_id?: string;
  /** The Agent of that run. */
  agentId?: string | null;
  /** SSE adapters may expose the frame id under this legacy field. */
  messageId?: string;
  /** Event timestamp from the session API; never the client receipt time. */
  at?: string;
  runMessageId?: string;
} & (
  | {
      type: 'agent.message' | 'user.message';
      messageId?: string;
      rowId?: number;
      parts: MessagePart[];
      source?: string;
      nativeFork?: { turnId: string; itemId: string };
      /** Who sent a person turn; owner marks the session owner independently of the viewer. */
      actor?: { id: string; name: string | null; owner?: true };
      /** The turn was sent by this viewer, so it may settle this client's pending send. */
      ownTurn?: boolean;
      /** A person turn's run record as the platform sent it; read with `parseTurnRun` before it reaches a turn. */
      run?: unknown;
      /** Other-channel echoes are filtered at the renderer level. */
      channel?: string;
    }
  | {type: 'agent.status'; rowId?: number; part: StatusPart}
  | {type: 'agent.reasoning'; messageId?: string; rowId?: number; part: ReasoningPart}
  | {type: 'agent.tool_use'; messageId?: string; rowId?: number; part: ToolCallPart}
  /** The next chunk (`part.args_partial`) of a call's input JSON at character `offset`, live-only. */
  | {type: 'agent.tool_use_delta'; messageId?: string; part: ToolCallPart; offset: number}
  | {type: 'agent.tool_result'; messageId?: string; rowId?: number; part: ToolResultPart}
  | {type: 'session.status_running'}
  | {type: 'session.status_idle'; stop_reason?: SessionStopReason}
  | {type: 'session.error'; error: SessionError}
  | {type: 'session.status_terminated'}
  | {type: 'user.interrupt'; by?: string; all?: boolean}
  /** What became of a question other than an answer (F29); `callId` is the question's request id. */
  | {type: 'question.expired' | 'question.withdrawn' | 'question.reassigned'; callId?: string; questionMessageId?: string; requiredUserId?: string}
  | {
      type: 'goal.defined';
      request_id?: string;
      goal_id?: string | null;
      objective?: string;
      criteria?: {id: string; text: string}[];
      criteria_source?: 'user' | 'derived';
      max_iterations?: number;
    }
  | {
      type: 'goal.iteration';
      goal_id?: string | null;
      iteration?: number | null;
      max_iterations?: number;
      text?: string;
    }
  | {
      type: 'goal.evaluation';
      goal_id?: string | null;
      iteration?: number;
      result?: 'satisfied' | 'needs_revision' | 'failed';
      explanation?: string;
      criteria?: GoalCriterionVerdict[];
    }
  | {
      type: 'goal.status';
      goal_id?: string | null;
      status?: 'active' | 'paused' | 'completed' | 'stopped';
      stop_reason?: string | null;
      iteration?: number;
      max_iterations?: number;
    }
);

// Re-export spec parts used by renderers so they need not depend on @agent/spec directly.
export type {
  MessagePart,
  ReasoningPart,
  StatusPart,
  ToolCallPart,
  ToolResultPart,
};

/** Names add context once a teammate speaks. Keep owner identity even while
 * their label is hidden so a later teammate turn reveals earlier labels too. */
export function hasTeammateTurns(items: readonly TranscriptItem[]): boolean {
  return items.some(item => !isActivityItem(item) && item.role === 'user' && Boolean(item.actor) && !item.actor?.owner);
}

export function turnActorName(turn: ChatTurn, hasTeammate: boolean): string | null {
  if (turn.role !== 'user' || (turn.actor?.owner && !hasTeammate)) return null;
  return turn.actor?.name ?? null;
}

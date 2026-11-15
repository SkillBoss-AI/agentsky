// @agent/trace-store — pure transcript reducer.
//
// What each event does is decided once, in ./transcript-core (shared with the
// Mac as desktop/ui/src/web-transcript-core.mjs); this file applies those
// decisions to the web's item shape.
//
// applyEvent() is the framework-agnostic core of useSessionChatState in
// ts/apps/asteroids/src/components/chat/session-chat.tsx. React hooks add
// the rendering layer; this module owns the state-transition logic so it can
// be tested without a DOM or a React render cycle.
//
// Invariants:
//   - State is immutable (every transition returns a new object).
//   - The seen set deduplicates by message/usage id.
//   - Tool results merge into their call by call_id, searching back to the
//     user turn boundary (call ids repeat across turns; within one turn the
//     engine keeps them unique, and narration between call and result must
//     not orphan the result — see findToolCallIndex).
//   - A result already folded into a call (ToolItem.resultKey) is never
//     applied again, so redelivered history cannot draw it a second row.

import {
  type ChatTurn,
  EMPTY_TOTALS,
  type GoalItem,
  type NoticeItem,
  type ReasoningItem,
  type SessionError,
  type SessionStreamEvent,
  type SessionTotals,
  type ToolItem,
  type TranscriptItem,
  type TurnUsage,
  type UsageItem,
  isActivityItem,
} from './types';
import {parseTurnRun} from './turn-run';
import {parsePartialJson} from './partial-json';
import {
  type RunStream,
  TRANSCRIPT_WORDS,
  agentStatusEndsTurn,
  applyQuestionOutcome,
  eventAgentId,
  eventRunId,
  foldRunStreams,
  foldToolInput,
  questionOutcomeOf,
  sameRun,
  sessionErrorEffect,
  statusLevelWords,
  stopReasonNote,
} from './transcript-core';

/** Attach a failed answer delivery to its waiting question without completing the native tool. */
export function projectQuestionReplyError(items: readonly TranscriptItem[], error?: SessionError): readonly TranscriptItem[] {
  if (error?.type !== 'acp_question_reply_failed' || error.retry_status !== 'retrying' ||
      typeof error.question_call_id !== 'string' || typeof error.reply_message_id !== 'string') return items;
  const replyMessageId = error.reply_message_id;
  return items.map(item =>
    'kind' in item && item.kind === 'tool' && item.toolName === 'ask_user' && !item.done &&
    item.callId === error.question_call_id
      ? {...item, questionReplyError: {message: error.message, replyMessageId}}
      : item,
  );
}

// ---------------------------------------------------------------------------
// Reducer state
// ---------------------------------------------------------------------------

export type ReducerState = {
  items: readonly TranscriptItem[];
  status: string | null;
  error: {message: string; code?: string} | null;
  busy: boolean;
  totals: SessionTotals;
  /** Unix ms epoch when the current turn started, or null between turns. */
  turnStartedAt: number | null;
  /** The open turn was read from agent events alone, with no `session.status_running`. */
  inferred?: boolean;
  /** The Session's run streams: which runs are open and how each ended. */
  runs?: readonly RunStream[];
  /** Internal: deduplication set (message ids, usage ids, reasoning keys). */
  seen: ReadonlySet<string>;
  /** Internal: monotonic counter for anonymous item keys. */
  localSeq: number;
};

/** Marks the newest person turn as stopped: a stop belongs to the turn in
 *  flight, and that turn outlives the flag that says the latest one stopped. */
export function stopLatestPersonTurn(items: readonly TranscriptItem[]): TranscriptItem[] {
  const next = [...items];
  for (let index = next.length - 1; index >= 0; index -= 1) {
    const item = next[index]!;
    if ('kind' in item || item.role !== 'user') continue;
    next[index] = {...item, stopped: true};
    break;
  }
  return next;
}

export function emptyState(): ReducerState {
  return {
    items: [],
    status: null,
    error: null,
    busy: false,
    totals: EMPTY_TOTALS,
    turnStartedAt: null,
    inferred: false,
    runs: [],
    seen: new Set(),
    localSeq: 0,
  };
}

// ---------------------------------------------------------------------------
// Status label map (mirrors session-chat.tsx STATUS_LABEL)
// ---------------------------------------------------------------------------


// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Stable fingerprint of a message's conversational parts (text, image, video,
 * file, error) for deduplication. Non-conversational parts (reasoning,
 * tool_call, tool_result, status) are excluded — they are not rendered as chat
 * bubbles and must not influence the dedup decision.
 *
 * The encoding is structural rather than delimiter-based: each part becomes a
 * `[label, ...values]` tuple and the tuple array is JSON-serialized. Tuple and
 * field boundaries are therefore carried by JSON's own grammar, and
 * `JSON.stringify` escapes whatever a value contains — quotes, backslashes,
 * control characters such as NUL and SOH, lone surrogates. Since that escaping
 * is reversible, distinct part arrays always serialize to distinct strings.
 *
 * A delimiter-based encoding cannot make that guarantee here: message text is
 * arbitrary user/model content that reaches us over JSON, and a JSON Unicode
 * escape for U+0000 or U+0001 decodes into a real NUL or SOH character in the
 * field value. No byte is reserved in practice, so no separator is safe.
 *
 * Previously this function only hashed text parts, which caused two problems:
 *   1. Adjacent agent messages with identical text but different attachments
 *      were collapsed into one (the second was silently dropped).
 *   2. Pure-attachment messages (no text) all produced an empty signature, so
 *      every subsequent one was dropped after the first.
 */
export function partsSignature(
  parts: readonly {
    type: string;
    text?: string | null;
    media_type?: string | null;
    uri?: string | null;
    data?: string | null;
    name?: string | null;
    message?: string | null;
  }[],
): string {
  const entries: string[][] = [];
  for (const p of parts) {
    if (p.type === 'text') {
      entries.push(['t', p.text ?? '']);
    } else if (p.type === 'image' || p.type === 'video') {
      // uri and data are kept as separate columns so an inline data-URI and a
      // remote URL carrying the same string value do not collide.
      entries.push([p.type, p.media_type ?? '', p.uri ?? '', p.data ?? '']);
    } else if (p.type === 'file') {
      entries.push(['file', p.media_type ?? '', p.name ?? '', p.uri ?? '', p.data ?? '']);
    } else if (p.type === 'error') {
      entries.push(['err', p.message ?? '']);
    }
    // reasoning / tool_call / tool_result / status: work record, not chat.
  }
  return JSON.stringify(entries);
}

function wordsSignature(parts: readonly {type: string; text?: string | null}[]): string {
  const words = parts.filter((p) => p.type === 'text').map((p) => p.text ?? '');
  const attachments = parts.filter((p) => p.type === 'image' || p.type === 'video' || p.type === 'file').length;
  return JSON.stringify([words, attachments]);
}

/**
 * Find the open call for `callId` in the current turn: search backwards,
 * skipping agent narration and other activity items, stopping at the user
 * turn boundary.
 *
 * Real engine streams interleave a text part between a call and its result —
 * pi and kimi_code post "observed the failure, continuing" narration mid-run
 * (see the real-pi/real-kimi-code fixtures), and the part→event mapping emits
 * the typed tool events before the grouped agent.message from the same engine
 * message. An agent ChatTurn between the two must therefore not orphan the
 * result into a duplicate row. User messages bound the search, except ACP
 * question replies and host-bound native answers for the call's same run:
 * these answer pending calls within the existing turn.
 * History requests missing results; live updates also match completed calls.
 */
export function findToolCallIndex(
  items: readonly TranscriptItem[],
  callId: string,
  result: 'any' | 'missing' = 'any',
  runId: string | null = null,
): number {
  const isAcpQuestion = /^acp-question-[a-f0-9]{32}$/.test(callId);
  let answeringTurn: string | undefined;
  for (let i = items.length - 1; i >= 0; i -= 1) {
    const item = items[i];
    if (!isActivityItem(item)) {
      // Another run's person turn does not end this run's turn: concurrent runs interleave.
      if (item.role === 'user' && !sameRun(item.runId, runId)) continue;
      if (item.role === 'user') {
        if (item.runMessageId) {
          if (answeringTurn && answeringTurn !== item.runMessageId) return -1;
          answeringTurn = item.runMessageId;
          continue;
        }
        const firstText = item.parts.find(part => part.type === 'text');
        if (!isAcpQuestion || !firstText || !('text' in firstText) ||
            !/^In response to "[\s\S]*" \[acp-question-[a-f0-9]{32}\]:\n/.test(firstText.text)) return -1;
      }
      continue;
    }
    if (
      item.kind === 'tool' &&
      item.callId === callId &&
      sameRun(item.runId, runId) &&
      (result === 'any' || item.result === undefined)
    ) return !answeringTurn || item.runMessageId === answeringTurn ? i : -1;
  }
  return -1;
}

/** Settle any pending tool spinners when a turn ends: the named run's, or every run's when none is named. */
function settlePendingTools(items: readonly TranscriptItem[], runId: string | null = null): readonly TranscriptItem[] {
  const pending = (item: TranscriptItem) => isActivityItem(item) && item.kind === 'tool' && !item.done && (!runId || item.runId === runId);
  if (!items.some(pending)) {
    return items;
  }
  return items.map((item) => {
    if (!pending(item) || !isActivityItem(item) || item.kind !== 'tool') return item;
    // A call cut off while its input was still being written keeps what it says so far.
    const {argsText: _cutOff, ...settled} = item;
    return {...settled, done: true};
  });
}

/** One goal stream event as the transcript item that renders it. Every field
 *  is optional on the wire, so a payload from an older writer degrades to a
 *  mark with less detail rather than to a crash. */
export function goalItem(key: string, event: SessionStreamEvent & {type: `goal.${string}`}): GoalItem {
  const base = {
    key,
    kind: 'goal' as const,
    event: event.type.slice('goal.'.length) as GoalItem['event'],
    goalId: 'goal_id' in event ? (event.goal_id ?? null) : null,
    iteration: 'iteration' in event ? (event.iteration ?? null) : null,
    maxIterations: 'max_iterations' in event ? (event.max_iterations ?? null) : null,
    ...(event.at ? {at: event.at} : {}),
  };
  if (event.type === 'goal.defined') {
    return {...base, text: event.objective, ...(event.request_id ? {requestId: event.request_id} : {})};
  }
  if (event.type === 'goal.iteration') {
    return {...base, text: event.text};
  }
  if (event.type === 'goal.evaluation') {
    return {
      ...base,
      result: event.result,
      explanation: event.explanation,
      criteria: event.criteria,
    };
  }
  return {...base, status: event.status, stopReason: event.stop_reason ?? null};
}

function isFoldedResult(items: readonly TranscriptItem[], key: string): boolean {
  return items.some((item) => isActivityItem(item) && item.kind === 'tool' && item.resultKey === key);
}

function addToSeen(seen: ReadonlySet<string>, key: string): ReadonlySet<string> {
  const next = new Set(seen);
  next.add(key);
  return next;
}

// ---------------------------------------------------------------------------
// Core reducer
// ---------------------------------------------------------------------------

/**
 * Pure state transition: apply one SessionStreamEvent to the current state.
 *
 * Use this to drive a transcript outside React (tests, server-side replay,
 * CLI renderers). Inside React, session-chat.tsx wraps this logic with
 * useState/useCallback.
 */
/** What a call's input says so far; the last readable value when the text is not JSON yet. */
function draftArgs(text: string, previous: Record<string, unknown>): Record<string, unknown> {
  const value = parsePartialJson(text);
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : previous;
}

/** The run fields every row of a named run carries. */
function runFields(event: SessionStreamEvent): {runId?: string; agentId?: string} {
  const runId = eventRunId(event);
  if (!runId) return {};
  const agentId = eventAgentId(event);
  return {runId, ...(agentId ? {agentId} : {})};
}

function opened(state: ReducerState, now: number): Pick<ReducerState, 'turnStartedAt' | 'inferred'> {
  return state.turnStartedAt === null ? {turnStartedAt: now, inferred: true} : {turnStartedAt: state.turnStartedAt, inferred: state.inferred ?? false};
}

function notice(state: ReducerState, event: SessionStreamEvent, item: Omit<NoticeItem, 'key' | 'kind'>, prefix: string): ReducerState {
  const id = event.id ?? event.messageId;
  const key = id ? `${prefix}:${id}` : `${prefix}:anon-${state.localSeq}`;
  if (state.seen.has(key)) return state;
  return {
    ...state,
    items: [...state.items, {key, kind: 'notice', ...item, ...runFields(event), ...(event.at ? {at: event.at} : {})}],
    seen: addToSeen(state.seen, key),
    localSeq: id ? state.localSeq : state.localSeq + 1,
  };
}

/** The tool parts an agent message carries, as the typed events the live stream sends for them. */
function partEvents(event: Extract<SessionStreamEvent, {type: 'agent.message' | 'user.message'}>, key: string): SessionStreamEvent[] {
  const run = {...(event.run_id ? {run_id: event.run_id} : {}), ...(event.agentId ? {agentId: event.agentId} : {})};
  return event.parts.flatMap((part, index): SessionStreamEvent[] => {
    const messageId = `${key}#${'index' in part && typeof part.index === 'number' ? part.index : index}`;
    const at = event.at ? {at: event.at} : {};
    if (part.type === 'tool_call') return [{type: 'agent.tool_use', messageId, part, ...at, ...run, ...(event.runMessageId ? {runMessageId: event.runMessageId} : {})}];
    if (part.type === 'tool_result') return [{type: 'agent.tool_result', messageId, part, ...at, ...run}];
    return [];
  });
}

const CONVERSATIONAL = new Set(['text', 'image', 'video', 'file', 'error']);

export function applyEvent(state: ReducerState, event: SessionStreamEvent): ReducerState {
  const next = applyTranscriptEvent(state, event);
  const runs = foldRunStreams(state.runs ?? [], event);
  return runs === (next.runs ?? []) ? next : {...next, runs};
}

function applyTranscriptEvent(state: ReducerState, event: SessionStreamEvent): ReducerState {
  const now = Date.now();
  const run = runFields(event);

  switch (event.type) {
    case 'agent.message': {
      const {messageId, parts} = event;
      const key = messageId ?? `anon-${state.localSeq}`;
      const tools = partEvents(event, key);
      const words = parts.filter(part => CONVERSATIONAL.has(part.type));
      if (messageId && state.seen.has(messageId)) {
        // The same message delivered again with different words replaces them in place.
        const index = state.items.findIndex(item => !isActivityItem(item) && item.key === messageId);
        let next = state;
        if (index !== -1) {
          const turn = state.items[index] as ChatTurn;
          if (partsSignature(turn.parts) !== partsSignature(parts)) {
            const items = [...state.items];
            items[index] = {...turn, parts};
            next = {...state, items};
          }
        }
        const replayed = tools.reduce(applyTranscriptEvent, next);
        // A redelivery that changes nothing leaves the state as it was (callers compare identity).
        return replayed === state ? state : {...replayed, turnStartedAt: state.turnStartedAt, inferred: state.inferred ?? false};
      }
      const seen = messageId ? addToSeen(state.seen, messageId) : state.seen;
      const localSeq = messageId ? state.localSeq : state.localSeq + 1;

      // Dedup consecutive identical anonymous frames (no messageId only).
      // When a messageId is present the id-check above already guards against
      // re-delivery, so a content comparison is not needed — and would
      // incorrectly suppress a legitimately repeated message (same text,
      // different attachment) that carries a distinct id.
      if (!messageId) {
        const lastMessage = [...state.items]
          .reverse()
          .find((t): t is ChatTurn => !isActivityItem(t));
        if (
          lastMessage?.role === 'agent' &&
          partsSignature(lastMessage.parts) === partsSignature(parts)
        ) {
          return {...state, seen, localSeq, status: null};
        }
      }

      const turn: ChatTurn = {key, role: 'agent', parts, ...(event.at ? {at: event.at} : {}), ...(event.source ? {source: event.source} : {}), ...(event.source === 'runtime' && event.nativeFork?.turnId && event.nativeFork?.itemId ? {nativeFork: event.nativeFork} : {}), ...run};
      let next: ReducerState = {...state, status: null, seen, localSeq};
      // The message and its tool rows read in the order the parts came: the bubble where its first words are.
      const firstWords = parts.findIndex(part => CONVERSATIONAL.has(part.type));
      const before = firstWords === -1 ? tools : tools.filter(tool => Number(String(tool.messageId).split('#').pop()) < Number(('index' in parts[firstWords]! && typeof parts[firstWords]!.index === 'number') ? parts[firstWords]!.index : firstWords));
      next = before.reduce(applyTranscriptEvent, next);
      if (words.length > 0 || tools.length === 0) next = {...next, items: [...next.items, turn]};
      next = tools.filter(tool => !before.includes(tool)).reduce(applyTranscriptEvent, next);
      // Agent words arriving while nothing runs read as a turn in progress (inferred), so it can be stopped.
      return {...next, ...opened(state, now)};
    }

    case 'user.message': {
      // Every channel's person messages are conversation (Slack, email, the Mac, the web).
      const {messageId, parts} = event;
      const turnRun = parseTurnRun(event.run);
      if (messageId && state.seen.has(messageId)) {
        // History can supply the sender or the run after the live message arrived. Fill
        // those missing details without replaying content or changing authors.
        if (!event.actor && !turnRun) return state;
        const index = state.items.findIndex(item =>
          !isActivityItem(item) && item.role === 'user' && item.key === messageId && ((event.actor && !item.actor) || (turnRun && !item.run)));
        if (index === -1) return state;
        const items = [...state.items];
        const turn = items[index] as ChatTurn;
        items[index] = {...turn, ...(event.actor && !turn.actor ? {actor: event.actor} : {}), ...(turnRun && !turn.run ? {run: turnRun} : {})};
        return {...state, items};
      }

      // Reconcile optimistic send: replace local- key in place. A send that
      // carried files draws them from the upload's own URL, while the ledger
      // stores the session's copy under another; the words and the number of
      // attachments are what both sides share.
      const sig = partsSignature(parts);
      const pending = (t: TranscriptItem): t is ChatTurn =>
        !isActivityItem(t) && t.key.startsWith('local-') && t.role === 'user';
      // A turn another person sent is never this client's pending send.
      const someoneElse = Boolean(event.actor) && !event.ownTurn;
      let optIdx = someoneElse ? -1 : state.items.findIndex((t) => pending(t) && partsSignature(t.parts) === sig);
      if (optIdx === -1 && !someoneElse) {
        const words = wordsSignature(parts);
        optIdx = state.items.findIndex((t) => pending(t) && wordsSignature(t.parts) === words);
      }

      if (optIdx !== -1) {
        const key = messageId ?? `anon-${state.localSeq}`;
        const seen = messageId ? addToSeen(state.seen, messageId) : state.seen;
        const localSeq = messageId ? state.localSeq : state.localSeq + 1;
        const items = [...state.items];
        items[optIdx] = {...(items[optIdx] as ChatTurn), key, role: 'user', parts, source: event.source, ...(event.runMessageId ? {runMessageId: event.runMessageId} : {}), ...(event.at ? {at: event.at} : {}), ...(event.actor ? {actor: event.actor} : {}), ...(turnRun ? {run: turnRun} : {}), ...run};
        return {...state, items, seen, localSeq};
      }

      const key = messageId ?? `anon-${state.localSeq}`;
      const seen = messageId ? addToSeen(state.seen, messageId) : state.seen;
      const localSeq = messageId ? state.localSeq : state.localSeq + 1;
      return {
        ...state,
        items: [...state.items, {key, role: 'user', parts, ...(event.runMessageId ? {runMessageId: event.runMessageId} : {}), ...(event.source ? {source: event.source} : {}), ...(event.at ? {at: event.at} : {}), ...(event.actor ? {actor: event.actor} : {}), ...(turnRun ? {run: turnRun} : {}), ...run}],
        seen,
        localSeq,
      };
    }

    case 'agent.status': {
      const {part} = event;
      const settled = part.level === 'idle' || part.level === 'done';
      if (settled && agentStatusEndsTurn(part.level, Boolean(state.inferred) && state.turnStartedAt !== null)) {
        return {...state, status: null, turnStartedAt: null, inferred: false, items: settlePendingTools(state.items)};
      }
      if (settled) return {...state, status: null};
      return {
        ...state,
        status: statusLevelWords(part.level, part.text),
        ...opened(state, now),
      };
    }

    case 'agent.reasoning': {
      const key = event.messageId ?? `anon-${state.localSeq}`;
      if (state.seen.has(key)) return state;
      const item: ReasoningItem = {
        key,
        kind: 'reasoning',
        ...(event.at ? {at: event.at} : {}),
        text: event.part.text,
        redacted: event.part.redacted,
        ...(event.part.stream_id !== undefined ? {stream_id: event.part.stream_id} : {}),
        ...(event.part.stream_index !== undefined ? {stream_index: event.part.stream_index} : {}),
        ...run,
      };
      return {
        ...state,
        items: [...state.items, item],
        seen: addToSeen(state.seen, key),
        localSeq: event.messageId ? state.localSeq : state.localSeq + 1,
        ...opened(state, now),
      };
    }

    case 'agent.tool_use': {
      const key = event.messageId ?? `anon-${state.localSeq}`;
      const {part} = event;
      const existingIdx = findToolCallIndex(state.items, part.call_id, 'any', run.runId ?? null);

      if (existingIdx !== -1) {
        const existing = state.items[existingIdx] as ToolItem;
        if (existing.done) return state;
        const items = [...state.items];
        items[existingIdx] = {...existing, toolName: part.tool_name, args: part.args, argsText: undefined};
        return {
          ...state,
          items,
          ...opened(state, now),
          localSeq: event.messageId ? state.localSeq : state.localSeq + 1,
        };
      }

      if (state.seen.has(key)) return state;
      const newTool: ToolItem = {
        key,
        kind: 'tool',
        callId: part.call_id,
        ...(event.runMessageId ? {runMessageId: event.runMessageId} : {}),
        toolName: part.tool_name,
        args: part.args,
        done: false,
        startedAt: event.at ?? new Date().toISOString(),
        ...run,
      };
      return {
        ...state,
        items: [...state.items, newTool],
        seen: addToSeen(state.seen, key),
        localSeq: event.messageId ? state.localSeq : state.localSeq + 1,
        ...opened(state, now),
      };
    }

    case 'agent.tool_use_delta': {
      const {part, offset} = event;
      const chunk = part.args_partial;
      if (typeof chunk !== 'string' || !chunk) return state;
      const existingIdx = findToolCallIndex(state.items, part.call_id, 'any', run.runId ?? null);
      if (existingIdx === -1) {
        // A chunk from the middle of a call this reader never saw begin
        // cannot be read; the complete input will arrive with the call.
        if (foldToolInput(null, chunk, offset) === null) return state;
        const draft: ToolItem = {
          key: `draft-${run.runId ? `${run.runId}:` : ''}${part.call_id}`,
          kind: 'tool',
          callId: part.call_id,
          toolName: part.tool_name,
          args: draftArgs(chunk, {}),
          argsText: chunk,
          done: false,
          startedAt: event.at ?? new Date().toISOString(),
          ...run,
        };
        return {...state, items: [...state.items, draft], ...opened(state, now)};
      }
      const existing = state.items[existingIdx] as ToolItem;
      const argsText = foldToolInput({text: existing.argsText, finished: existing.done}, chunk, offset);
      if (argsText === null) return state;
      const items = [...state.items];
      items[existingIdx] = {...existing, argsText, args: draftArgs(argsText, existing.args)};
      return {...state, items};
    }

    case 'agent.tool_result': {
      const key = event.messageId ?? `anon-${state.localSeq}`;
      if (state.seen.has(key) || isFoldedResult(state.items, key)) return state;
      const {part} = event;
      const existingIdx = findToolCallIndex(state.items, part.call_id, 'any', run.runId ?? null);

      if (existingIdx !== -1) {
        const items = [...state.items];
        const existing = items[existingIdx] as ToolItem;
        const completed = {
          ...existing,
          result: part.result,
          status: part.status,
          ...(event.messageId ? {resultKey: event.messageId} : {}),
          done: true,
          // Capture completion timestamp on first done transition so consumers
          // can derive stable elapsed durations without relying on render-time
          // Date.now() (which would grow on remount and every re-render). The
          // platform's own stamp is preferred: a replay that places this call
          // in time must not date it by when this reader happened to receive it.
          completedAt: existing.completedAt ?? event.at ?? new Date().toISOString(),
        };
        delete completed.questionReplyError;
        items[existingIdx] = completed;
        return {
          ...state,
          items,
          seen: addToSeen(state.seen, key),
          localSeq: event.messageId ? state.localSeq : state.localSeq + 1,
        };
      }

      // A result whose call frame was missed bounds both ends at the only moment
      // there is. Read once: two reads of the clock can straddle a millisecond
      // and invent the duration this is here to avoid.
      const settledAt = event.at ?? new Date().toISOString();
      const fallback: ToolItem = {
        key,
        kind: 'tool',
        callId: part.call_id,
        toolName: part.tool_name,
        args: {},
        result: part.result,
        status: part.status,
        done: true,
        startedAt: settledAt,
        completedAt: settledAt,
        ...run,
      };
      return {
        ...state,
        items: [...state.items, fallback],
        seen: addToSeen(state.seen, key),
        localSeq: event.messageId ? state.localSeq : state.localSeq + 1,
      };
    }

    case 'session.status_running':
      return {...state, turnStartedAt: state.turnStartedAt ?? now, inferred: false};

    // The standing goal's own moments. They are marks between turns, never
    // bubbles: the turn the loop takes is not a message the person sent, and
    // the grader's read is not the agent speaking.
    case 'goal.defined':
    case 'goal.iteration':
    case 'goal.evaluation':
    case 'goal.status': {
      const key = event.id ?? event.messageId ?? `anon-${state.localSeq}`;
      if (state.seen.has(key)) return state;
      const item = goalItem(key, event);
      return {
        ...state,
        items: [...state.items, item],
        seen: addToSeen(state.seen, key),
        localSeq: event.id ?? event.messageId ? state.localSeq : state.localSeq + 1,
      };
    }

    case 'user.interrupt':
      return {...notice(state, event, {notice: 'stopped', text: TRANSCRIPT_WORDS.stopped}, 'stop'), status: TRANSCRIPT_WORDS.stopping};

    case 'question.expired':
    case 'question.withdrawn':
    case 'question.reassigned': {
      const outcome = questionOutcomeOf(event);
      if (!outcome?.callId) return state;
      let changed = false;
      const items = state.items.map(item => {
        if (!isActivityItem(item) || item.kind !== 'tool' || item.toolName !== 'ask_user' || item.callId !== outcome.callId) return item;
        if (outcome.messageId && item.key !== outcome.messageId) return item;
        changed = true;
        return {...item, args: applyQuestionOutcome(item.args, outcome)};
      });
      return changed ? {...state, items} : state;
    }

    case 'session.status_idle':
    case 'session.status_terminated': {
      // A named run's idle ends that run's stream; the Session's own idle ends the turn.
      if (run.runId && (state.runs ?? []).some(other => other.runId !== run.runId && (other.state === 'active' || other.state === 'stopping'))) {
        return {...state, items: settlePendingTools(state.items, run.runId)};
      }
      const note = event.type === 'session.status_idle' ? stopReasonNote(event.stop_reason) : null;
      const ended: ReducerState = {
        ...state,
        turnStartedAt: null,
        inferred: false,
        status: null,
        items: settlePendingTools(state.items),
      };
      // A failure with its own card already says why the turn stopped.
      const last = state.items.at(-1);
      const carded = last && isActivityItem(last) && last.kind === 'notice' && last.notice === 'error';
      return note && !carded ? notice(ended, event, {notice: 'stop-reason', text: note.words, ...(note.params ? {params: note.params} : {})}, 'stop') : ended;
    }

    case 'session.error': {
      const {error} = event;
      const effect = sessionErrorEffect(error);
      if (effect.kind === 'question-reply') {
        return {
          ...state,
          items: projectQuestionReplyError(state.items, error),
        };
      }
      if (effect.kind === 'retrying') return {...state, status: effect.words};
      const failed = notice(state, event, {notice: 'error', text: effect.words, code: effect.code}, 'error');
      const othersOpen = run.runId && (state.runs ?? []).some(other => other.runId !== run.runId && (other.state === 'active' || other.state === 'stopping'));
      if (othersOpen) return {...failed, items: settlePendingTools(failed.items, run.runId!)};
      return {
        ...failed,
        error: {message: error.message, code: error.type},
        turnStartedAt: null,
        inferred: false,
        status: null,
        items: settlePendingTools(failed.items),
      };
    }

    default:
      // Unknown event type — pass through unchanged (forward compatibility).
      return state;
  }
}

/**
 * Merge per-turn usage receipts (polled from the billing ledger, or seated by
 * server hydration) into the transcript: each unseen receipt appends a
 * UsageItem and accumulates the session totals. Ids already in the seen set
 * are skipped, so polling overlaps and hydration re-delivery are safe.
 */
export function applyUsage(state: ReducerState, usage: readonly TurnUsage[]): ReducerState {
  let next = state;
  for (const receipt of usage) {
    if (!receipt.id || next.seen.has(receipt.id)) continue;
    const {tokens} = receipt;
    const prev = next.totals;
    const totals: SessionTotals = {
      ...prev,
      costUsd: prev.costUsd + (receipt.listCostUsd ?? receipt.billedCostUsd),
      listCostUsd: prev.listCostUsd + (receipt.listCostUsd ?? 0),
      modelListCostUsd: null,
      billedCostUsd: prev.billedCostUsd + receipt.billedCostUsd,
      coveredBy: prev.turns === 0 ? receipt.coveredBy ?? null : prev.coveredBy === receipt.coveredBy ? prev.coveredBy : null,
      // This new receipt has no category allocation. Await the next complete
      // ledger snapshot rather than retaining a partial previous breakdown.
      ...(prev.tokenCostsUsd ? { tokenCostsUsd: null } : {}),
      tokens: prev.tokens + tokens.input + tokens.output,
      tokenParts: prev.tokenParts
        ? {
            input: prev.tokenParts.input + tokens.input,
            output: prev.tokenParts.output + tokens.output,
            cachedInput: prev.tokenParts.cachedInput + tokens.cachedInput,
            cacheCreation: prev.tokenParts.cacheCreation + tokens.cacheCreation,
          }
        : prev.tokenParts,
      turns: prev.turns + 1,
      durationMs: prev.durationMs + (receipt.durationMs ?? 0),
    };
    const usageItem: UsageItem = {key: receipt.id, kind: 'usage', usage: receipt};
    next = {
      ...next,
      items: [...next.items, usageItem],
      totals,
      seen: addToSeen(next.seen, receipt.id),
    };
  }
  return next;
}

/**
 * Replay a sequence of events from a starting state.
 * Useful in tests and server-side transcript reconstruction.
 */
export function replayEvents(
  events: readonly SessionStreamEvent[],
  initial: ReducerState = emptyState(),
): ReducerState {
  return events.reduce(applyEvent, initial);
}

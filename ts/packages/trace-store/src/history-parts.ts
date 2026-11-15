// @agent/trace-store — one stored message's work record, as transcript rows.
//
// Every reader that seeds a transcript from stored history (agent-use's
// thread and share loaders, asteroids' share links and Quick Chat) folds a
// message's reasoning, tool_call and tool_result parts here, so a reload draws
// the rows the live reducer drew: keyed `<message id>#<part index>`, attributed
// to the message's run, and a result paired with its own run's call.

import type {MessagePart} from '@agent/spec';
import {findToolCallIndex, partsSignature} from './reducer';
import {conversationalParts, isStreamFragment} from './stream-projection';
import {carriesCard, messagePartEvents} from './message-part-events';
import type {ChatTurn, ToolItem, TranscriptItem} from './types';

export type HistoryPartsContext = {
  /** When the platform recorded the message. */
  at?: string;
  runMessageId?: string;
  /** The execution run the message belongs to (`run_id`). */
  runId?: string | null;
  agentId?: string | null;
  /**
   * Whether a call with no result in history still waits: by default only an ACP question does (its answer
   * arrives later); `'settled'` reads every stored call as done.
   */
  openCalls?: 'questions' | 'settled';
  /** Whether a call carries its recorded time (`startedAt`). Share links leave it out: a stored time is not a duration. */
  stampCalls?: boolean;
};

const ACP_QUESTION = /^acp-question-[a-f0-9]{32}$/;

/** Append one stored message's reasoning and tool rows to `items` (mutated, as history readers build in place). */
export function foldHistoryParts(items: TranscriptItem[], eventKey: string, parts: readonly MessagePart[], context: HistoryPartsContext = {}): void {
  const run = context.runId ? {runId: context.runId, ...(context.agentId ? {agentId: context.agentId} : {})} : {};
  const at = context.at;
  const stamp = context.stampCalls !== false;
  parts.forEach((part, position) => {
    const key = `${eventKey}#${'index' in part && typeof part.index === 'number' ? part.index : position}`;
    if (part.type === 'reasoning') {
      items.push({key, kind: 'reasoning', text: part.text, redacted: part.redacted, ...(at ? {at} : {}),
        ...(part.stream_id !== undefined ? {stream_id: part.stream_id} : {}),
        ...(part.stream_index !== undefined ? {stream_index: part.stream_index} : {}),
        ...run,
      });
    } else if (part.type === 'tool_call') {
      const waiting = context.openCalls !== 'settled' && part.tool_name === 'ask_user' && ACP_QUESTION.test(part.call_id);
      items.push({key, kind: 'tool', callId: part.call_id, ...(context.runMessageId ? {runMessageId: context.runMessageId} : {}), toolName: part.tool_name, args: part.args,
        done: !waiting, ...(stamp && at ? {startedAt: at} : {}), ...run});
    } else if (part.type === 'tool_result') {
      const open = items[findToolCallIndex(items, part.call_id, 'missing', context.runId ?? null)] as ToolItem | undefined;
      if (open) {
        open.result = part.result;
        open.status = part.status;
        open.resultKey = key;
        open.done = true;
        if (stamp && at) open.completedAt = at;
        delete open.questionReplyError;
      } else {
        items.push({key, kind: 'tool', callId: part.call_id, toolName: part.tool_name, args: {}, result: part.result, status: part.status, done: true,
          ...(stamp && at ? {startedAt: at, completedAt: at} : {}), ...run});
      }
    }
  });
}

/** One stored person or agent message, as a history reader hands it to `historyMessageRows`. */
export type HistoryMessage = {
  /** The message's row key: its message id, else its id. Work rows are keyed `<key>#<part index>`. */
  key: string;
  role: 'user' | 'agent';
  /** Every part as stored: the work record folds into rows, the conversational parts become the turn. */
  parts: readonly MessagePart[];
  /** How the work record folds (when, which run, whether calls are settled). */
  fold?: HistoryPartsContext;
  /** What the reader carries on the turn beyond its key, role and conversational parts. */
  turn?: Omit<Partial<ChatTurn>, 'key' | 'role' | 'parts'>;
};

/** The last agent turn a repeat would fold into: its content signature and row key. */
export type RepeatState = {signature: string; key: string};

export type DrawnMessage = {
  /** The message's own row key. */
  eventKey: string;
  /** The row that shows it: its own, or the earlier agent row it repeats. */
  rowKey: string;
  /** The turn the message added, or null when it repeats the previous agent turn. */
  turn: ChatTurn | null;
};

/**
 * Draws stored messages into a thread's rows the way every Web history reader draws them (agent-use's threads and
 * shares, asteroids' share links): the work record as rows keyed like the live stream, the conversational parts as a
 * turn, and an agent message that repeats the previous agent turn word for word (a runtime record of a reply the
 * agent also posted) as no turn. A new goal iteration calls `resetRepeats`. A reader that draws one page at a time
 * passes the previous page's `repeat()` on, so a repeat across the page boundary folds as it does in one pass.
 * `digest` shortens the signature a reader keeps between pages.
 */
export function historyMessageRows(from?: RepeatState, digest: (signature: string) => string = (signature) => signature) {
  let lastAgentSig: string | null = from?.signature ?? null;
  let lastAgentKey = from?.key ?? '';
  const rows = {
    resetRepeats(): void {
      lastAgentSig = null;
    },
    repeat(): RepeatState | undefined {
      return lastAgentSig === null ? undefined : {signature: lastAgentSig, key: lastAgentKey};
    },
    draw(items: TranscriptItem[], message: HistoryMessage): DrawnMessage | null {
      if (carriesCard([...message.parts])) return rows.drawCardRow(items, message);
      foldHistoryParts(items, message.key, message.parts, message.fold);
      const parts = conversationalParts([...message.parts]);
      if (parts.length === 0) return null;
      const sig = message.role === 'agent' && !parts.some(isStreamFragment) ? digest(partsSignature(parts)) : null;
      if (message.role === 'agent' && lastAgentSig !== null && sig === lastAgentSig) return {eventKey: message.key, rowKey: lastAgentKey, turn: null};
      const turn: ChatTurn = {key: message.key, role: message.role, parts, ...message.turn};
      items.push(turn);
      if (message.role === 'agent') lastAgentKey = message.key;
      lastAgentSig = sig;
      return {eventKey: message.key, rowKey: message.key, turn};
    },
    /**
     * Draws a stored message that carries a question or secret card in the order it was written, as the live stream
     * does: the words that lead to the card, the card, then any words after it. Each run of words is a turn keyed as
     * the live stream keys it, so a reload and a live frame draw the same rows.
     */
    drawCardRow(items: TranscriptItem[], message: HistoryMessage): DrawnMessage | null {
      const projections = messagePartEvents(message.key, [...message.parts], message.role);
      const before = lastAgentKey;
      const turns = rows.drawRow(items, {key: message.key, role: message.role, fold: message.fold, turn: message.turn, projections});
      const last = turns.at(-1);
      if (last) return {eventKey: message.key, rowKey: last.key, turn: last};
      const spoke = projections.some((projected) => (projected.parts?.length ?? 0) > 0);
      return spoke ? {eventKey: message.key, rowKey: before, turn: null} : null;
    },
    /**
     * Draws one stored row that a reader has split into ordered projections (`messagePartEvents`: a question card's
     * row is prose, the card's call, prose). Work parts fold under the row's key and each prose projection becomes a
     * turn under its own id, in order; whether the row repeats the previous agent turn is judged on the whole row, so
     * equal fragments inside one row both stay and a copied card row folds as a whole. Returns the turns it added.
     */
    drawRow(items: TranscriptItem[], row: Omit<HistoryMessage, 'parts'> & {projections: readonly {messageId: string; part?: MessagePart; parts?: MessagePart[]}[]}): ChatTurn[] {
      const conversation = row.projections.flatMap((projected) => projected.parts ?? []);
      const sig = row.role === 'agent' && !conversation.some(isStreamFragment) ? digest(partsSignature(conversation)) : null;
      const repeated = row.role === 'agent' && lastAgentSig !== null && sig === lastAgentSig;
      if (conversation.length > 0) lastAgentSig = sig;
      const turns: ChatTurn[] = [];
      for (const projected of row.projections) {
        if (projected.part) foldHistoryParts(items, row.key, [projected.part], row.fold);
        const parts = projected.parts ?? [];
        if (parts.length === 0 || repeated) continue;
        const turn: ChatTurn = {key: projected.messageId, role: row.role, parts, ...row.turn};
        items.push(turn);
        turns.push(turn);
        if (row.role === 'agent') lastAgentKey = projected.messageId;
      }
      return turns;
    },
  };
  return rows;
}

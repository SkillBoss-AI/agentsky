import {describe, expect, it} from 'vitest';
import type {MessagePart} from '@agent/spec';
import {historyMessageRows} from '../history-parts';
import {expandMessageEvent} from '../message-part-events';
import type {TranscriptItem} from '../types';

const ask: MessagePart[] = [
  {index: 0, type: 'text', text: 'Three areas fit the budget.'},
  {index: 1, type: 'tool_call', call_id: 'ask_area', tool_name: 'ask_user', args: {question: 'Which area?', options: []}},
] as MessagePart[];

const order = (items: TranscriptItem[]) => items.map((item) => ('kind' in item ? `${item.kind}:${item.key}` : `turn:${item.key}`));

describe('historyMessageRows', () => {
  it('draws a stored question after the words that lead to it, keyed as the live stream keys them', () => {
    const items: TranscriptItem[] = [];
    const drawn = historyMessageRows().draw(items, {key: 'm1', role: 'agent', parts: ask});
    expect(order(items)).toEqual(['turn:m1:text:0', 'tool:m1#1']);
    expect(drawn).toMatchObject({eventKey: 'm1', rowKey: 'm1:text:0'});
    const live = expandMessageEvent({type: 'agent.message', messageId: 'm1', parts: ask} as never);
    expect(live.map((event) => event.messageId)).toEqual(['m1:text:0', 'm1#1']);
  });

  it('keeps the work-first order for a message with no card', () => {
    const items: TranscriptItem[] = [];
    historyMessageRows().draw(items, {key: 'm2', role: 'agent', parts: [
      {index: 0, type: 'text', text: 'Done.'},
      {index: 1, type: 'tool_call', call_id: 'c1', tool_name: 'terminal', args: {command: 'ls'}},
    ] as MessagePart[]});
    expect(order(items)).toEqual(['tool:m2#1', 'turn:m2']);
  });
});

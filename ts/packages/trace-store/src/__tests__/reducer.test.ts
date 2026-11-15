// Regression tests for the partsSignature deduplication fix.
//
// Previously partsSignature only hashed text parts, which caused:
//   • Adjacent agent messages with same text but different attachments → second silently dropped.
//   • Pure-attachment messages (no text) → second and beyond silently dropped.
//
// The fix: hash all conversational parts (text, image, video, file, error) and
// skip content-based dedup for frames that carry a messageId (the id-check
// upstream already guards against re-delivery for those).

import {describe, expect, it} from 'vitest';
import {applyEvent, applyUsage, emptyState, replayEvents} from '../reducer.js';
import {isActivityItem} from '../types.js';
import type {MessagePart, SessionStreamEvent} from '../types.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function agentMsg(parts: MessagePart[], messageId?: string): SessionStreamEvent {
  return {type: 'agent.message', parts, messageId} as SessionStreamEvent;
}

function chatTurns(state: ReturnType<typeof emptyState>) {
  return state.items.filter((i) => !isActivityItem(i));
}

it('invalidates an older category-cost snapshot when a new receipt changes totals', () => {
  const state = emptyState();
  state.totals = {...state.totals, tokenCostsUsd: {input: 1, output: 2, cachedInput: 0, cacheCreation: 0}};
  const next = applyUsage(state, [{
    id: 'new-charge', tokens: {input: 1, output: 1, cachedInput: 0, cacheCreation: 0},
    listCostUsd: 0.1, billedCostUsd: 0.1, basis: null, model: null, durationMs: null, interrupted: false,
  }]);
  expect(next.totals.tokenCostsUsd).toBeNull();
  expect(next.totals.billedCostUsd).toBe(0.1);
});

// ---------------------------------------------------------------------------
// (a) Same text, different attachment → both turns preserved
// ---------------------------------------------------------------------------

describe('partsSignature deduplication fix', () => {
  it('(a) preserves adjacent agent messages with identical text but different image attachments', () => {
    const s0 = emptyState();
    const s1 = applyEvent(
      s0,
      agentMsg(
        [
          {type: 'text', index: 0, text: 'Here is the chart'},
          {type: 'image', index: 1, media_type: 'image/png', uri: 'https://cdn/chart-v1.png'},
        ],
        'msg_1',
      ),
    );
    const s2 = applyEvent(
      s1,
      agentMsg(
        [
          {type: 'text', index: 0, text: 'Here is the chart'},
          {type: 'image', index: 1, media_type: 'image/png', uri: 'https://cdn/chart-v2.png'},
        ],
        'msg_2',
      ),
    );

    expect(chatTurns(s2)).toHaveLength(2);
    const [first, second] = chatTurns(s2);
    if (!isActivityItem(first) && !isActivityItem(second)) {
      expect(first.parts[1]).toMatchObject({uri: 'https://cdn/chart-v1.png'});
      expect(second.parts[1]).toMatchObject({uri: 'https://cdn/chart-v2.png'});
    }
  });

  // -------------------------------------------------------------------------
  // (b) Adjacent pure-attachment messages → both preserved
  // -------------------------------------------------------------------------

  it('(b) preserves adjacent pure-image agent messages (no text)', () => {
    const s0 = emptyState();
    const s1 = applyEvent(
      s0,
      agentMsg([{type: 'image', index: 0, media_type: 'image/png', uri: 'https://cdn/screenshot-1.png'}], 'msg_img_1'),
    );
    const s2 = applyEvent(
      s1,
      agentMsg([{type: 'image', index: 0, media_type: 'image/png', uri: 'https://cdn/screenshot-2.png'}], 'msg_img_2'),
    );

    expect(chatTurns(s2)).toHaveLength(2);
  });

  it('(b2) preserves adjacent pure-file messages', () => {
    const s0 = emptyState();
    const s1 = applyEvent(
      s0,
      agentMsg([{type: 'file', index: 0, media_type: 'application/pdf', name: 'report-a.pdf', uri: 'https://cdn/a.pdf'}], 'msg_f1'),
    );
    const s2 = applyEvent(
      s1,
      agentMsg([{type: 'file', index: 0, media_type: 'application/pdf', name: 'report-b.pdf', uri: 'https://cdn/b.pdf'}], 'msg_f2'),
    );

    expect(chatTurns(s2)).toHaveLength(2);
  });

  it('(b3) preserves adjacent pure-image messages separated by a tool activity item', () => {
    const toolEvent: SessionStreamEvent = {
      type: 'agent.tool_use',
      messageId: 'msg_tool',
      part: {type: 'tool_call', index: 0, call_id: 'call_x', tool_name: 'screenshot', args: {}, args_partial: ''},
    };
    const s0 = emptyState();
    const s1 = applyEvent(s0, agentMsg([{type: 'image', index: 0, media_type: 'image/png', uri: 'https://cdn/a.png'}], 'msg_i1'));
    const s2 = applyEvent(s1, toolEvent);
    const s3 = applyEvent(s2, agentMsg([{type: 'image', index: 0, media_type: 'image/png', uri: 'https://cdn/b.png'}], 'msg_i2'));

    // The tool activity item sits between the two turns; both must survive.
    expect(chatTurns(s3)).toHaveLength(2);
  });

  // -------------------------------------------------------------------------
  // (c) Same messageId re-delivery → still deduped by id
  // -------------------------------------------------------------------------

  it('(c) deduplicates agent messages with the same messageId (re-delivery)', () => {
    const s0 = emptyState();
    const event = agentMsg([{type: 'text', index: 0, text: 'Hello'}], 'msg_dup');
    const s1 = applyEvent(s0, event);
    const s2 = applyEvent(s1, event); // exact same event

    expect(chatTurns(s2)).toHaveLength(1);
  });

  it('(c2) a re-delivery under the same id replaces the content in place (one row, the later parts)', () => {
    const s0 = emptyState();
    const s1 = applyEvent(s0, agentMsg([{type: 'text', index: 0, text: 'Hi'}, {type: 'image', index: 1, media_type: 'image/png', uri: 'u1'}], 'msg_x'));
    // Same id, different attachment — still one row (the id wins), now showing the later delivery, as the Mac does.
    const s2 = applyEvent(s1, agentMsg([{type: 'text', index: 0, text: 'Hi'}, {type: 'image', index: 1, media_type: 'image/png', uri: 'u2'}], 'msg_x'));

    expect(chatTurns(s2)).toHaveLength(1);
    const [turn] = chatTurns(s2);
    if (!isActivityItem(turn)) {
      expect(turn.parts[1]).toMatchObject({uri: 'u2'});
    }
  });

  // -------------------------------------------------------------------------
  // (d) Anonymous frames with identical full content → still deduped
  // -------------------------------------------------------------------------

  it('(d) deduplicates adjacent anonymous frames with identical text (no messageId)', () => {
    const s0 = emptyState();
    const s1 = applyEvent(s0, agentMsg([{type: 'text', index: 0, text: 'Same text'}]));
    const s2 = applyEvent(s1, agentMsg([{type: 'text', index: 0, text: 'Same text'}]));

    expect(chatTurns(s2)).toHaveLength(1);
  });

  it('(d2) deduplicates adjacent anonymous pure-image frames with the same URI', () => {
    const s0 = emptyState();
    const s1 = applyEvent(s0, agentMsg([{type: 'image', index: 0, media_type: 'image/png', uri: 'https://cdn/same.png'}]));
    const s2 = applyEvent(s1, agentMsg([{type: 'image', index: 0, media_type: 'image/png', uri: 'https://cdn/same.png'}]));

    expect(chatTurns(s2)).toHaveLength(1);
  });

  it('(d3) preserves anonymous frames with identical text but different images', () => {
    const s0 = emptyState();
    // No messageId — the old code would dedup these because both signatures
    // were "Same" (text-only); the new code keeps both because the image URIs differ.
    const s1 = applyEvent(
      s0,
      agentMsg([{type: 'text', index: 0, text: 'Same'}, {type: 'image', index: 1, media_type: 'image/png', uri: 'https://cdn/img1.png'}]),
    );
    const s2 = applyEvent(
      s1,
      agentMsg([{type: 'text', index: 0, text: 'Same'}, {type: 'image', index: 1, media_type: 'image/png', uri: 'https://cdn/img2.png'}]),
    );

    expect(chatTurns(s2)).toHaveLength(2);
  });

  // -------------------------------------------------------------------------
  // (e) Signature encoding is unambiguous when values contain separator bytes
  // -------------------------------------------------------------------------

  it('(e.1) text containing the old "|" separator does not collide with an attachment pair', () => {
    // The first encoding labelled text "t:" and joined entries with "|", so a
    // lone text part "x|image:y" and the pair [text "x", image "y"] both
    // produced the signature "t:x|image:y".
    const s1 = applyEvent(emptyState(), agentMsg([{type: 'text', index: 0, text: 'x|image:y'}]));
    const s2 = applyEvent(
      s1,
      agentMsg([
        {type: 'text', index: 0, text: 'x'},
        {type: 'image', index: 1, media_type: 'image/png', uri: 'y'},
      ]),
    );

    expect(chatTurns(s2)).toHaveLength(2);
  });

  it('(e.2) text carrying NUL and SOH from the wire does not collide with an attachment pair', () => {
    // The second encoding put SOH between a label and its value and NUL between
    // entries, on the claim that neither byte can occur in a field value. It
    // can: JSON carries both through Unicode escapes, so the text part decoded
    // below and the attachment pair after it produced the same signature.
    const wire = '{"text":"x\\u0000image\\u0001https://cdn/y.png"}';
    const {text: collidingText} = JSON.parse(wire) as {text: string};
    // The premise of this test: those control characters really do survive JSON.
    expect(collidingText).toBe('x\u0000image\u0001https://cdn/y.png');

    const s1 = applyEvent(emptyState(), agentMsg([{type: 'text', index: 0, text: collidingText}]));
    const s2 = applyEvent(
      s1,
      agentMsg([
        {type: 'text', index: 0, text: 'x'},
        {type: 'image', index: 1, media_type: 'image/png', uri: 'https://cdn/y.png'},
      ]),
    );

    expect(chatTurns(s2)).toHaveLength(2);
  });

  it('(e.3) still dedups consecutive anonymous frames whose control-character text is identical', () => {
    // The encoding must separate different content, not merely make every
    // signature unique — identical parts must still collapse into one turn.
    const text = 'x\u0000image\u0001https://cdn/y.png';
    const s1 = applyEvent(emptyState(), agentMsg([{type: 'text', index: 0, text}]));
    const s2 = applyEvent(s1, agentMsg([{type: 'text', index: 0, text}]));

    expect(chatTurns(s2)).toHaveLength(1);
  });

  it('(e.4) image with uri "x" and image with data "x" are distinct (no uri/data collapse)', () => {
    // uri (remote URL) and data (base64 payload) are different storage forms.
    // Projecting both through `uri ?? data` makes them collide when both carry
    // the same string, causing the second message to be silently dropped.
    const s1 = applyEvent(
      emptyState(),
      agentMsg([{type: 'image', index: 0, media_type: 'image/png', uri: 'x'}]),
    );
    const s2 = applyEvent(
      s1,
      agentMsg([{type: 'image', index: 0, media_type: 'image/png', data: 'x'}]),
    );

    expect(chatTurns(s2)).toHaveLength(2);
  });

  it('(e.5) images with same uri but different media_type are distinct', () => {
    // media_type is part of the identity of an attachment; a PNG and a JPEG
    // pointing at the same URI are different content descriptions.
    const s1 = applyEvent(
      emptyState(),
      agentMsg([{type: 'image', index: 0, media_type: 'image/png', uri: 'https://cdn/img.bin'}]),
    );
    const s2 = applyEvent(
      s1,
      agentMsg([{type: 'image', index: 0, media_type: 'image/jpeg', uri: 'https://cdn/img.bin'}]),
    );

    expect(chatTurns(s2)).toHaveLength(2);
  });

  // -------------------------------------------------------------------------
  // (f) Golden replay snapshot is unaffected
  // -------------------------------------------------------------------------

  it('(f) replayEvents on the golden fixture produces the expected item sequence', async () => {
    // Import the same fixture used by golden-replay.test.ts to confirm the fix
    // does not regress any existing documented behaviour.
    const {readFileSync} = await import('node:fs');
    const {join} = await import('node:path');
    const {replayTransport} = await import('../transport.js');

    const fixturePath = join(import.meta.dirname, '../../fixtures/golden-session.jsonl');
    const jsonl = readFileSync(fixturePath, 'utf-8');

    const transport = replayTransport(jsonl);
    const events: SessionStreamEvent[] = [];
    for await (const evt of transport.events()) {
      events.push(evt);
    }

    const finalState = replayEvents(events);
    // Five conversation and work rows, then the stop and the terminal error notices.
    expect(finalState.items).toHaveLength(7);

    // Verify the two agent turns survived intact (msg_a1 and msg_a2 have
    // different content, so the full-part signature must distinguish them).
    const turns = chatTurns(finalState);
    const agentTurns = turns.filter((t) => !isActivityItem(t) && (t as {role: string}).role === 'agent');
    expect(agentTurns).toHaveLength(2);
  });
});

describe('optimistic user send with attachments', () => {
  it.each(['api', 'runtime', undefined])('preserves the host source on new and optimistic user echoes: %s', source => {
    const parts: MessagePart[] = [{type: 'text', index: 0, text: 'Answer'}];
    const event = {type: 'user.message', messageId: 'saved-answer', source, parts} as SessionStreamEvent;
    expect(chatTurns(applyEvent(emptyState(), event))[0]).toMatchObject({key: 'saved-answer', ...(source ? {source} : {})});
    const optimistic = {...pendingWith(parts), items: [{key: 'local-1', role: 'user' as const, source: 'optimistic', parts}]};
    const next = chatTurns(applyEvent(optimistic, event));
    expect(next).toHaveLength(1);
    expect(next[0]).toMatchObject({key: 'saved-answer', source});
  });

  function pendingWith(parts: MessagePart[]) {
    const state = emptyState();
    return {
      ...state,
      items: [{key: 'local-1', role: 'user' as const, parts}],
      seen: new Set([...state.seen, 'local-1']),
    };
  }

  it('reconciles the ledger echo by the words and the attachment count when the file URLs differ', () => {
    const optimistic = pendingWith([
      {type: 'text', index: 0, text: 'Summarize this'},
      {type: 'file', index: 1, name: 'report.md', media_type: 'text/markdown', uri: '/api/files/file_upload/content'},
    ]);
    const next = applyEvent(optimistic, {
      type: 'user.message',
      messageId: 'msg_1',
      channel: 'web',
      parts: [
        {type: 'text', index: 0, text: 'Summarize this'},
        {type: 'file', index: 1, name: 'report.md', media_type: 'application/octet-stream', uri: '/api/files/file_copy/content'},
      ],
    } as SessionStreamEvent);
    const users = chatTurns(next).filter((t) => (t as {role: string}).role === 'user');
    expect(users).toHaveLength(1);
    expect(users[0].key).toBe('msg_1');
  });

  it('does not fold a different send into the pending one', () => {
    const optimistic = pendingWith([
      {type: 'text', index: 0, text: 'Summarize this'},
      {type: 'file', index: 1, name: 'report.md', media_type: 'text/markdown', uri: '/api/files/file_upload/content'},
    ]);
    const next = applyEvent(optimistic, {
      type: 'user.message',
      messageId: 'msg_2',
      channel: 'web',
      parts: [{type: 'text', index: 0, text: 'Summarize this'}],
    } as SessionStreamEvent);
    expect(chatTurns(next).filter((t) => (t as {role: string}).role === 'user')).toHaveLength(2);
  });
});

describe('tool lifecycle timestamps', () => {
  const toolCall = (at?: string): SessionStreamEvent =>
    ({type: 'agent.tool_use', messageId: 'call', at,
      part: {type: 'tool_call', index: 0, call_id: 'c1', tool_name: 'Bash', args: {}, args_partial: ''}} as unknown as SessionStreamEvent);
  const toolResult = (at?: string): SessionStreamEvent =>
    ({type: 'agent.tool_result', messageId: 'result', at,
      part: {type: 'tool_result', index: 0, call_id: 'c1', tool_name: 'Bash', result: {output: 'ok'}, status: 'ok'}} as unknown as SessionStreamEvent);
  const tool = (state: ReturnType<typeof emptyState>) =>
    state.items.find((item) => 'kind' in item && item.kind === 'tool') as {startedAt?: string; completedAt?: string};

  it('dates a call by the moment the platform recorded, not by when this reader received it', () => {
    let state = applyEvent(emptyState(), toolCall('2026-09-18T00:00:04Z'));
    state = applyEvent(state, toolResult('2026-09-18T00:00:11Z'));
    expect(tool(state).startedAt).toBe('2026-09-18T00:00:04Z');
    expect(tool(state).completedAt).toBe('2026-09-18T00:00:11Z');
  });

  it('falls back to this reader’s clock only when the event carries no moment', () => {
    let state = applyEvent(emptyState(), toolCall(undefined));
    state = applyEvent(state, toolResult(undefined));
    expect(Date.parse(tool(state).startedAt!)).toBeGreaterThan(0);
    expect(Date.parse(tool(state).completedAt!)).toBeGreaterThan(0);
  });

  it('bounds a result whose call never arrived at both ends by the same moment', () => {
    const dated = applyEvent(emptyState(), toolResult('2026-09-18T00:00:09Z'));
    expect(tool(dated).startedAt).toBe('2026-09-18T00:00:09Z');
    expect(tool(dated).completedAt).toBe('2026-09-18T00:00:09Z');

    const undated = applyEvent(emptyState(), toolResult(undefined));
    expect(tool(undated).startedAt).toBeDefined();
    expect(tool(undated).startedAt).toBe(tool(undated).completedAt);
  });

  it('dates a turn by the moment the platform recorded it, either side of the conversation', () => {
    const said = (type: 'user.message' | 'agent.message', id: string, at?: string): SessionStreamEvent =>
      ({type, messageId: id, at, parts: [{type: 'text', index: 0, text: id}]} as unknown as SessionStreamEvent);
    let state = applyEvent(emptyState(), said('user.message', 'asked', '2026-09-18T00:00:01Z'));
    state = applyEvent(state, said('agent.message', 'answered', '2026-09-18T00:00:09Z'));
    expect(state.items.map((item) => (item as {at?: string}).at)).toEqual(['2026-09-18T00:00:01Z', '2026-09-18T00:00:09Z']);

    const undated = applyEvent(emptyState(), said('user.message', 'asked', undefined));
    expect((undated.items[0] as {at?: string}).at).toBeUndefined();
  });

  it('dates a thought by the moment the platform recorded it', () => {
    const thought = (at?: string): SessionStreamEvent =>
      ({type: 'agent.reasoning', messageId: 'think', at,
        part: {type: 'reasoning', index: 0, text: 'Checking.', redacted: false}} as unknown as SessionStreamEvent);
    const dated = applyEvent(emptyState(), thought('2026-09-18T00:00:02Z'));
    expect((dated.items[0] as {at?: string}).at).toBe('2026-09-18T00:00:02Z');
    const undated = applyEvent(emptyState(), thought(undefined));
    expect((undated.items[0] as {at?: string}).at).toBeUndefined();
  });
});

describe('redelivered tool results', () => {
  const call = (messageId: string, callId: string): SessionStreamEvent =>
    ({type: 'agent.tool_use', messageId,
      part: {type: 'tool_call', index: 0, call_id: callId, tool_name: 'Bash', args: {command: 'ls'}}} as unknown as SessionStreamEvent);
  const result = (messageId: string, callId: string): SessionStreamEvent =>
    ({type: 'agent.tool_result', messageId,
      part: {type: 'tool_result', index: 0, call_id: callId, tool_name: 'Bash', result: {output: 'ok'}, status: 'ok'}} as unknown as SessionStreamEvent);
  const user = (messageId: string): SessionStreamEvent =>
    ({type: 'user.message', messageId, parts: [{type: 'text', index: 0, text: 'next'}]} as SessionStreamEvent);
  const tools = (state: ReturnType<typeof emptyState>) =>
    state.items.filter((item) => isActivityItem(item) && item.kind === 'tool');

  it('records which event settled a call', () => {
    const state = replayEvents([call('a1#0', 'c1'), result('a2#0', 'c1')]);
    expect(tools(state)).toMatchObject([{key: 'a1#0', resultKey: 'a2#0', status: 'ok'}]);
  });

  it('ignores a folded result redelivered after a later user turn, even when the seen set never held it', () => {
    const folded = replayEvents([call('a1#0', 'c1'), result('a2#0', 'c1'), user('u2')]);
    const seeded = {...folded, seen: new Set(folded.items.map((item) => item.key))};
    expect(seeded.seen.has('a2#0')).toBe(false);
    const replayed = replayEvents([call('a1#0', 'c1'), result('a2#0', 'c1'), user('u2')], seeded);
    expect(tools(replayed)).toHaveLength(1);
    expect(replayed.items).toBe(seeded.items);
  });

  it('still draws a new result for a reused call id in a later turn', () => {
    const state = replayEvents([call('a1#0', 'c1'), result('a2#0', 'c1'), user('u2'), result('a3#0', 'c1')]);
    expect(tools(state).map((item) => item.key)).toEqual(['a1#0', 'a3#0']);
  });
});

describe('agent.tool_use_delta', () => {
  const input = JSON.stringify({file_path: '/workspace/notes.md', content: '# Notes\n\nFirst line\n'});
  const delta = (callId: string, offset: number, chunk: string): SessionStreamEvent => ({
    type: 'agent.tool_use_delta', offset,
    part: {type: 'tool_call', index: 0, call_id: callId, tool_name: 'Write', args: {}, args_partial: chunk},
  });
  const chunks = (callId: string, size: number) => {
    const events: SessionStreamEvent[] = [];
    for (let at = 0; at < input.length; at += size) events.push(delta(callId, at, input.slice(at, at + size)));
    return events;
  };
  const tool = (state: ReturnType<typeof emptyState>) => state.items.find((item) => item.kind === 'tool') as
    {args: Record<string, unknown>; argsText?: string; done: boolean} | undefined;

  it('shows the input written so far and settles on the complete call', () => {
    const events = chunks('toolu_w', 9);
    const partway = replayEvents(events.slice(0, 7));
    expect(tool(partway)?.argsText).toBe(input.slice(0, 63));
    expect(tool(partway)?.args.file_path).toBe('/workspace/notes.md');
    const content = tool(partway)?.args.content;
    expect(typeof content === 'string' && content.length > 0 && JSON.parse(input).content.startsWith(content)).toBe(true);

    const written = replayEvents(events);
    expect(tool(written)?.args).toEqual(JSON.parse(input));

    const settled = applyEvent(written, {type: 'agent.tool_use', messageId: 'm1',
      part: {type: 'tool_call', index: 0, call_id: 'toolu_w', tool_name: 'Write', args: JSON.parse(input)}} as SessionStreamEvent);
    expect(settled.items.filter((item) => item.kind === 'tool')).toHaveLength(1);
    expect(tool(settled)?.argsText).toBeUndefined();
    expect(applyEvent(settled, delta('toolu_w', input.length, ' late'))).toBe(settled);
  });

  it('stops being written when the turn ends without the complete call', () => {
    const cutOff = applyEvent(replayEvents(chunks('toolu_cut', 9).slice(0, 7)), {type: 'session.status_idle'} as SessionStreamEvent);
    expect(tool(cutOff)?.done).toBe(true);
    expect(tool(cutOff)?.argsText).toBeUndefined();
    expect(tool(cutOff)?.args.file_path).toBe('/workspace/notes.md');
  });

  it('ignores a call joined midway and a chunk that leaves a gap', () => {
    const [first, second, third] = chunks('toolu_gap', 9);
    expect(replayEvents([second!]).items).toEqual([]);
    const gap = replayEvents([first!, third!]);
    expect(tool(gap)?.argsText).toBe(input.slice(0, 9));
  });
});

describe('a turn that ended without a final reply', () => {
  it('leaves a note saying how far it got, with the step count as a placeholder value', () => {
    const state = replayEvents([
      {type: 'session.status_running'},
      {type: 'session.status_idle', id: 'idle-1', stop_reason: {type: 'unfinished', cause: 'stopped', steps: 4}},
    ] as SessionStreamEvent[]);
    const notes = state.items.filter(item => isActivityItem(item) && item.kind === 'notice');
    expect(notes).toEqual([expect.objectContaining({notice: 'stop-reason', text: 'Stopped after {count} steps, before a final reply. Send a message to continue.', params: {count: 4}})]);
  });

  it('uses the one-step and no-step words without placeholders, and ignores an unknown cause', () => {
    const note = (stop_reason: unknown) => replayEvents([
      {type: 'session.status_running'},
      {type: 'session.status_idle', id: 'idle', stop_reason},
    ] as SessionStreamEvent[]).items.filter(item => isActivityItem(item) && item.kind === 'notice');
    expect(note({type: 'unfinished', cause: 'empty', steps: 1})).toEqual([expect.objectContaining({text: 'Ended after 1 step without a written reply. Ask it to sum up what it did.'})]);
    expect(note({type: 'unfinished', cause: 'cap', steps: 0})[0]).not.toHaveProperty('params');
    expect(note({type: 'unfinished', cause: 'other', steps: 3})).toEqual([]);
  });
});

import {afterEach, describe, it, expect, vi, beforeEach} from 'vitest';
import {feedSseText, replayTransport, sseTransport} from '../transport.js';
import type {SessionStreamEvent} from '../types.js';

// ---------------------------------------------------------------------------
// feedSseText — SSE frame parser
// ---------------------------------------------------------------------------

describe('feedSseText', () => {
  it('parses a single complete frame and returns empty residual', () => {
    const events: SessionStreamEvent[] = [];
    const residual = feedSseText(
      '',
      'event: agent.status\ndata: {"type":"agent.status","status":"working"}\n\n',
      (e) => events.push(e),
    );
    expect(residual).toBe('');
    expect(events).toHaveLength(1);
    expect(events[0].type).toBe('agent.status');
  });

  it('returns partial frame as residual and emits nothing', () => {
    const events: SessionStreamEvent[] = [];
    const residual = feedSseText(
      '',
      'event: agent.status\ndata: {"type":"agent.status",',
      (e) => events.push(e),
    );
    expect(events).toHaveLength(0);
    expect(residual).toContain('agent.status');
  });

  it('reassembles frame split across two chunks', () => {
    const events: SessionStreamEvent[] = [];
    const buf1 = feedSseText(
      '',
      'event: user.message\ndata: {"type":"user.message","text":"hi"',
      (e) => events.push(e),
    );
    expect(events).toHaveLength(0);
    const buf2 = feedSseText(buf1, '}\n\n', (e) => events.push(e));
    expect(events).toHaveLength(1);
    expect(events[0].type).toBe('user.message');
    expect(buf2).toBe('');
  });

  it('uses the SSE id: field as messageId fallback when payload omits it', () => {
    const events: SessionStreamEvent[] = [];
    feedSseText(
      '',
      'id: row-42\nevent: session.status_idle\ndata: {"type":"session.status_idle","stop_reason":{"type":"end_turn"}}\n\n',
      (e) => events.push(e),
    );
    expect(events[0]).toMatchObject({type: 'session.status_idle', messageId: 'row-42', stop_reason: {type: 'end_turn'}});
  });

  it('skips malformed (non-JSON) data frames without throwing', () => {
    const events: SessionStreamEvent[] = [];
    expect(() =>
      feedSseText(
        '',
        'event: agent.status\ndata: NOT_JSON\n\n',
        (e) => events.push(e),
      ),
    ).not.toThrow();
    expect(events).toHaveLength(0);
  });

  it('skips frames that have no event: or data: field', () => {
    const events: SessionStreamEvent[] = [];
    feedSseText('', 'comment: ignored\n\n', (e) => events.push(e));
    expect(events).toHaveLength(0);
  });

  it('emits multiple frames from one chunk', () => {
    const events: SessionStreamEvent[] = [];
    feedSseText(
      '',
      [
        'event: agent.status\ndata: {"type":"agent.status","status":"working"}\n\n',
        'event: agent.status\ndata: {"type":"agent.status","status":"idle"}\n\n',
      ].join(''),
      (e) => events.push(e),
    );
    expect(events).toHaveLength(2);
  });
});

// ---------------------------------------------------------------------------
// sseTransport — live SSE (fetch-mocked)
// ---------------------------------------------------------------------------

function makeReadableStream(chunks: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  let i = 0;
  return new ReadableStream({
    pull(ctrl) {
      if (i < chunks.length) {
        ctrl.enqueue(encoder.encode(chunks[i++]));
      } else {
        ctrl.close();
      }
    },
  });
}

describe('sseTransport', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('happy path: yields events from a single SSE response', async () => {
    const sse =
      'event: agent.status\ndata: {"type":"agent.status","status":"working"}\n\n' +
      'event: session.status_idle\ndata: {"type":"session.status_idle","stop_reason":{"type":"end_turn"}}\n\n';

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        body: makeReadableStream([sse]),
      }),
    );

    const transport = sseTransport(() => 'http://test/stream');
    const collected: SessionStreamEvent[] = [];
    for await (const evt of transport.events()) {
      collected.push(evt);
      if (collected.length === 2) transport.close();
    }
    expect(collected.map((e) => e.type)).toEqual(['agent.status', 'session.status_idle']);
  });

  it('close() called before events() start prevents any fetch', async () => {
    const fetchSpy = vi.fn().mockResolvedValue({
      ok: true,
      body: new ReadableStream({pull() {/* never closes */}}),
    });
    vi.stubGlobal('fetch', fetchSpy);

    const transport = sseTransport(() => 'http://test/stream');
    transport.close(); // close before any iteration
    const collected: SessionStreamEvent[] = [];
    for await (const evt of transport.events()) {
      collected.push(evt);
    }
    expect(collected).toHaveLength(0);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('close() during active stream stops iteration and prevents reconnect', async () => {
    let fetchCallCount = 0;
    const sse =
      'event: agent.status\ndata: {"type":"agent.status","status":"working"}\n\n';

    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(() => {
        fetchCallCount++;
        return Promise.resolve({ok: true, body: makeReadableStream([sse])});
      }),
    );

    const transport = sseTransport(() => 'http://test/stream');
    const collected: SessionStreamEvent[] = [];
    for await (const evt of transport.events()) {
      collected.push(evt);
      transport.close(); // close after first event, while generator is active
    }
    // Received the event; close() prevented any reconnect attempt
    expect(collected).toHaveLength(1);
    expect(collected[0].type).toBe('agent.status');
    expect(fetchCallCount).toBe(1); // exactly one fetch — no reconnect
  });

  it('reconnects after a fetch failure and yields from next connection', async () => {
    const sse =
      'event: agent.status\ndata: {"type":"agent.status","status":"idle"}\n\n';

    let callCount = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(() => {
        callCount++;
        if (callCount === 1) return Promise.reject(new Error('network error'));
        return Promise.resolve({ok: true, body: makeReadableStream([sse])});
      }),
    );

    // Shorten reconnect delay so the test completes quickly.
    vi.useFakeTimers();

    const transport = sseTransport(() => 'http://test/stream');
    const iter = transport.events()[Symbol.asyncIterator]();

    // First call fails, schedules 1.5 s reconnect.
    const firstNext = iter.next();
    await vi.runAllTimersAsync();
    const result = await firstNext;
    expect(result.value?.type).toBe('agent.status');
    transport.close();

    vi.useRealTimers();
  });

  it('waits 1.5 seconds after a normal EOF before reconnecting', async () => {
    const fetchSpy = vi.fn().mockResolvedValue({
      ok: true,
      body: makeReadableStream([]),
    });
    vi.stubGlobal('fetch', fetchSpy);
    vi.useFakeTimers();

    const transport = sseTransport(() => 'http://test/stream');
    const iterator = transport.events()[Symbol.asyncIterator]();
    const pending = iterator.next();
    await vi.advanceTimersByTimeAsync(1_499);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    transport.close();
    await vi.runAllTimersAsync();
    await pending;
    vi.useRealTimers();
  });

  it('null-url: does not call fetch and terminates cleanly when closed before start', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);

    // Close before iterating — the generator should exit the while loop immediately.
    const transport = sseTransport(() => null);
    transport.close();

    const collected: SessionStreamEvent[] = [];
    for await (const evt of transport.events()) {
      collected.push(evt);
    }
    expect(collected).toHaveLength(0);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});


describe('sseTransport host lifecycle', () => {
  it('allows the authenticated host to stop on 401 or gone without reconnect', async () => {
    for (const status of [401, 403, 404]) {
      const fetchSpy = vi.fn().mockResolvedValue({status, ok: false});
      vi.stubGlobal('fetch', fetchSpy);
      const response = vi.fn(() => 'stop' as const);
      const disconnected = vi.fn();
      const transport = sseTransport(() => '/stream', 0, {onResponse: response, onDisconnected: disconnected});
      for await (const _ of transport.events()) throw new Error('unexpected event');
      expect(response).toHaveBeenCalledWith(status);
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(disconnected).not.toHaveBeenCalled();
    }
  });

  it('reports the first byte once and preserves existing request headers', async () => {
    const sse = 'event: agent.status\ndata: {"rowId":12}\n\n';
    const fetchSpy = vi.fn().mockResolvedValue({status: 200, ok: true, body: makeReadableStream([': connected\n\n', sse])});
    vi.stubGlobal('fetch', fetchSpy);
    const first = vi.fn();
    const transport = sseTransport(() => '/stream', 0, {headers: {'x-session': 'owned'}, onFirstByte: first});
    for await (const _ of transport.events()) transport.close();
    expect(first).toHaveBeenCalledTimes(1);
    expect(fetchSpy.mock.calls[0][1].headers).toEqual({accept: 'text/event-stream', 'x-session': 'owned'});
  });
});

describe('sseTransport liveness', () => {
  const pageListeners = new Map<string, Set<(event: {persisted?: boolean}) => void>>();
  const target = {
    addEventListener: (type: string, fn: (event: {persisted?: boolean}) => void) => {
      if (!pageListeners.has(type)) pageListeners.set(type, new Set());
      pageListeners.get(type)!.add(fn);
    },
    removeEventListener: (type: string, fn: (event: {persisted?: boolean}) => void) => pageListeners.get(type)?.delete(fn),
  };
  const fire = (type: string, event: {persisted?: boolean} = {}) => {
    for (const fn of pageListeners.get(type) ?? []) fn(event);
  };
  let visibility = 'visible';

  function silentStream(signal: AbortSignal, chunks: string[] = []) {
    const encoder = new TextEncoder();
    return new ReadableStream<Uint8Array>({
      start(ctrl) {
        for (const chunk of chunks) ctrl.enqueue(encoder.encode(chunk));
        signal.addEventListener('abort', () => ctrl.error(Object.assign(new Error('aborted'), {name: 'AbortError'})));
      },
    });
  }

  beforeEach(() => {
    pageListeners.clear();
    visibility = 'visible';
    vi.stubGlobal('document', {...target, get visibilityState() { return visibility; }});
    vi.stubGlobal('window', target);
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('reopens a connection that stays silent past stallMs, resuming from the cursor', async () => {
    const urls: string[] = [];
    vi.stubGlobal('fetch', vi.fn((url: string, init: {signal: AbortSignal}) => {
      urls.push(url);
      return Promise.resolve({ok: true, status: 200, body: silentStream(init.signal, urls.length === 1 ? ['event: agent.status\ndata: {"rowId":7}\n\n'] : [])});
    }));
    const disconnected = vi.fn();
    const transport = sseTransport((cursor) => `/stream?since=${cursor}`, 0, {stallMs: 60_000, onDisconnected: disconnected});
    const iterator = transport.events()[Symbol.asyncIterator]();
    await iterator.next();
    const pending = iterator.next();
    await vi.advanceTimersByTimeAsync(59_999);
    expect(urls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1 + 1_500);
    expect(disconnected).toHaveBeenCalledWith(true);
    expect(urls).toEqual(['/stream?since=0', '/stream?since=7']);
    transport.close();
    await vi.runAllTimersAsync();
    await pending;
  });

  it('keeps a silent connection open when no stallMs is given', async () => {
    const fetchSpy = vi.fn((_url: string, init: {signal: AbortSignal}) => Promise.resolve({ok: true, status: 200, body: silentStream(init.signal)}));
    vi.stubGlobal('fetch', fetchSpy);
    const transport = sseTransport(() => '/stream');
    const pending = transport.events()[Symbol.asyncIterator]().next();
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    fire('visibilitychange');
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    transport.close();
    await pending;
  });

  it('skips the reconnect delay when the page comes back', async () => {
    const fetchSpy = vi.fn().mockRejectedValueOnce(new Error('offline'))
      .mockImplementation((_url: string, init: {signal: AbortSignal}) => Promise.resolve({ok: true, status: 200, body: silentStream(init.signal)}));
    vi.stubGlobal('fetch', fetchSpy);
    const transport = sseTransport(() => '/stream');
    const pending = transport.events()[Symbol.asyncIterator]().next();
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    fire('online');
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    transport.close();
    await pending;
  });

  it('on coming back, reopens a connection silent past stallMs at once and leaves a fresh one alone', async () => {
    const fetchSpy = vi.fn((_url: string, init: {signal: AbortSignal}) => Promise.resolve({ok: true, status: 200, body: silentStream(init.signal)}));
    vi.stubGlobal('fetch', fetchSpy);
    const transport = sseTransport(() => '/stream', 0, {stallMs: 60_000});
    const pending = transport.events()[Symbol.asyncIterator]().next();
    await vi.advanceTimersByTimeAsync(10_000);
    fire('visibilitychange');
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    visibility = 'hidden';
    vi.setSystemTime(Date.now() + 5 * 60_000);
    fire('visibilitychange');
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    visibility = 'visible';
    fire('pageshow', {persisted: true});
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    transport.close();
    await pending;
  });

  it('stops listening to the page once closed', async () => {
    vi.stubGlobal('fetch', vi.fn((_url: string, init: {signal: AbortSignal}) => Promise.resolve({ok: true, status: 200, body: silentStream(init.signal)})));
    const transport = sseTransport(() => '/stream', 0, {stallMs: 60_000});
    const pending = transport.events()[Symbol.asyncIterator]().next();
    await vi.advanceTimersByTimeAsync(0);
    expect(pageListeners.get('visibilitychange')?.size).toBe(1);
    transport.close();
    await pending;
    expect(pageListeners.get('visibilitychange')?.size).toBe(0);
    expect(pageListeners.get('online')?.size).toBe(0);
    expect(pageListeners.get('pageshow')?.size).toBe(0);
  });
});

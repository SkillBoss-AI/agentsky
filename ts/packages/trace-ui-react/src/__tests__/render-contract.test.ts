/**
 * Rendering-contract replay test — every fixture, every harness.
 *
 * render-snapshots.test.ts freezes what the markup looks like; this suite
 * asserts what the transcript must GUARANTEE, over every fixture in
 * RENDER_FIXTURES — including the real captures from engines that joined
 * after the snapshots were written. The clauses:
 *
 *   1. A finished session rests collapsed: after a full replay every tool
 *      row is done, renders exactly one activity line, and that line is an
 *      `.end` resolution — no `.start` spinner survives the replay.
 *   2. A failed call keeps its own row: an error line never coalesces into
 *      a repeat group, resolves its own `.end.error` key with the error
 *      tone, and the error text on the item stays readable.
 *   3. No raw tool identifier reaches a rendered sentence: every tool a
 *      real harness emitted resolves to a family renderer, never to the
 *      `__generic__` fallback (whose sentence carries the tool label). The
 *      check is structural — family wording may legitimately use an English
 *      verb that coincides with a tool name ("Read x" for kimi's `Read`).
 *      This is the line that goes red the day a harness is added and the
 *      alias table is not.
 *   4. An unknown tool renders a neutral humanised sentence — the raw
 *      identifier itself never appears.
 *
 * The adapter below mirrors what a host adapter extracts from a ToolItem
 * (tool name, phase, ok, and a display target from the common arg keys).
 */

import {describe, expect, it} from 'vitest';

import {
  activityLinesToDisplay,
  createTranslate,
  renderActivity,
  applyEvent,
  emptyState,
} from '../index.js';
import type {ActivityEvent, ToolItem} from '../index.js';
import {
  RENDER_FIXTURES,
  fixtureItems,
  renderFixture,
  toolItemsOf,
} from './render-fixture-harness.js';

// Ensure built-in activity renderers are loaded.
import '../activity-lines/index.js';

const translate = createTranslate('en');

/** Mirror of a host adapter: ToolItem → normalized ActivityEvent. */
function toActivityEvent(item: ToolItem): ActivityEvent {
  const target = ['file_path', 'path', 'command', 'filePath'].
    map((k) => item.args[k]).
    find((v): v is string => typeof v === 'string');
  return {
    tool: item.toolName,
    phase: item.done ? 'end' : 'start',
    target,
    ok: item.status === undefined ? undefined : item.status === 'ok',
  };
}

describe('settled tool rendering', () => {
  it.each([
    {type: 'session.status_idle', stop_reason: {type: 'end_turn'}},
    {type: 'session.status_terminated'},
    {type: 'session.error', error: {type: 'stream', message: 'Connection failed', retry_status: 'exhausted'}},
  ] as const)('keeps missing results neutral after $type, then accepts a late result', ending => {
    const active = applyEvent(emptyState(), {type: 'agent.tool_use', messageId: 'call', part: {
      type: 'tool_call', index: 0, call_id: 'edit-one', tool_name: 'Edit',
      args: {file_path: 'a.ts', old_string: 'before', new_string: 'after'},
    }});
    const settled = applyEvent(active, ending);
    const tools = toolItemsOf(settled.items);
    expect(tools).toHaveLength(1);
    expect(tools[0]!.done).toBe(true);
    expect(tools[0]!.status).toBeUndefined();
    const line = renderActivity(toActivityEvent(tools[0]!));
    expect(translate(line.key, line.params)).toBe('No result recorded');
    expect(line.tone).toBe('default');
    const html = renderFixture(settled.items);
    expect(html).toContain('No result recorded');
    expect(html).not.toContain('data-done="false"');
    expect(html).toContain('data-hunk-count="0"');

    for (const status of ['ok', 'error'] as const) {
      const recovered = applyEvent(settled, {type: 'agent.tool_result', messageId: `result-${status}`, part: {
        type: 'tool_result', index: 0, call_id: 'edit-one', tool_name: 'Edit', status, result: {},
      }});
      const received = toolItemsOf(recovered.items);
      expect(received).toHaveLength(1);
      const result = renderActivity(toActivityEvent(received[0]!));
      expect(result.key).toBe(status === 'ok' ? 'activity.edit.end' : 'activity.edit.end.error');
      expect(result.tone ?? 'default').toBe(status === 'ok' ? 'default' : 'error');
    }
  });
});

describe.each(RENDER_FIXTURES)('rendering contract: $name', ({name, items: declared}) => {
  it('replays to its declared item count', async () => {
    const items = await fixtureItems(name);
    expect(items.length).toBe(declared);
  });

  it('rests collapsed: every tool row is done and resolves one .end line', async () => {
    const items = await fixtureItems(name);
    const tools = toolItemsOf(items);
    for (const t of tools) {
      expect(t.done, `call ${t.callId} settled after replay`).toBe(true);
      const line = renderActivity(toActivityEvent(t));
      expect(line.key, `call ${t.callId} resolves an end key`).toMatch(/\.end(\.|$)/);
      expect(line.key, `call ${t.callId} left no spinner`).not.toMatch(/\.start$/);
    }
    // Markup level: one tool row per tool item, none still running.
    const html = renderFixture(items);
    expect(html.match(/data-item="tool"/g)?.length ?? 0).toBe(tools.length);
    expect(html).not.toContain('data-done="false"');
  });

  it('keeps every failed call on its own row with readable error text', async () => {
    const items = await fixtureItems(name);
    const tools = toolItemsOf(items);
    const failed = tools.filter((t) => t.status === 'error');
    for (const t of failed) {
      const line = renderActivity(toActivityEvent(t));
      expect(line.tone, `failed call ${t.callId} carries the error tone`).toBe('error');
      expect(line.key, `failed call ${t.callId} resolves its own error key`).toMatch(
        /\.end\.error$/,
      );
      // The error text the engine produced survives to the item the row
      // expands into — non-empty, not blanked by the reducer.
      const readable = JSON.stringify(t.result ?? {});
      expect(readable.replace(/[{}":\s]/g, '').length, `error text of ${t.callId}`).
        toBeGreaterThan(0);
    }
    // Coalescing never folds an error into a repeat group.
    const display = activityLinesToDisplay(tools.map(toActivityEvent));
    const errorLines = display.filter((l) => l.tone === 'error');
    expect(errorLines.length, 'every failure keeps its own display line').toBe(failed.length);
    for (const l of errorLines) {
      expect(l.repeatCount, 'an error line never counts repeats').toBe(1);
    }
    // No row disappears in coalescing: repeat counts add back up.
    expect(display.reduce((n, l) => n + l.repeatCount, 0)).toBe(tools.length);
  });

  it('never lets a raw tool identifier reach a rendered sentence', async () => {
    const tools = toolItemsOf(await fixtureItems(name));
    // golden-session is the synthetic fixture and deliberately includes an
    // unregistered tool ("computer") to cover the generic fallback; the
    // family-renderer requirement applies to real harness vocabulary.
    const realHarness = name.startsWith('real-');
    for (const t of tools) {
      const line = renderActivity(toActivityEvent(t));
      if (realHarness) {
        // Every tool a real harness emitted must resolve a family renderer —
        // the generic fallback in a fixture replay means a missing alias.
        expect(
          line.key.startsWith('activity.generic'),
          `${t.toolName} resolves a family renderer, not the generic fallback`,
        ).toBe(false);
      }
      const sentence = translate(line.key, line.params);
      expect(sentence.trim().length, `sentence for ${t.toolName}`).toBeGreaterThan(0);
      expect(sentence, `no unresolved placeholder for ${t.toolName}`).not.toMatch(/\{\w+\}/);
    }
  });
});

describe('rendering contract: unknown tool', () => {
  const RAW = 'totally_unknown_xyz';

  it.each([
    {phase: 'end' as const, ok: true},
    {phase: 'end' as const, ok: false},
    {phase: 'start' as const, ok: undefined},
  ])('renders a neutral sentence for $phase ok=$ok, never the identifier', ({phase, ok}) => {
    const line = renderActivity({tool: RAW, phase, ok});
    const sentence = translate(line.key, line.params);
    expect(line.key.startsWith('activity.generic')).toBe(true);
    expect(sentence).not.toContain(RAW);
    expect(sentence.trim().length).toBeGreaterThan(0);
    expect(sentence).not.toMatch(/\{\w+\}/);
  });
});

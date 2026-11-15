/**
 * Shared render-fixture harness for the trace-ui-react rendering layer.
 *
 * This module holds the fixture list, the fixture→items loader, the item
 * renderer, and the `renderToStaticMarkup` wrapper that the render-snapshot
 * tests are built from. It is a test helper, not part of the package's public
 * API: nothing in `src/index.ts` re-exports it and no production module
 * imports it.
 *
 * It exists so the same fixtures and the same rendered-output pipeline can be
 * executed by `src/__tests__/render-contract.test.ts`.
 *
 * `src/**\/__tests__/*.test.ts` is this package's vitest `include` pattern, so
 * this file (no `.test.` segment) is loaded as a module by those suites and is
 * never collected as a suite itself.
 */

import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {type ComponentType, type ReactNode, createElement} from 'react';
// react-dom/server works in Node without a browser DOM.
// react-dom is a peer of @agent/trace-ui-react via the asteroids app
// hoisted into the workspace node_modules.
import {renderToStaticMarkup} from 'react-dom/server';

import {emptyState, replayEvents, replayTransport} from '../index.js';
import {TraceTranscript} from '../index.js';
import {
  EditDiffSnippet,
  createTranslate,
  editDiffHunks,
  getRendererUsageCounts,
  looksLikeEdit,
  renderActivity,
} from '../index.js';
import type {ToolItem, TranscriptItem} from '../index.js';

// Ensure built-in activity renderers are loaded.
import '../activity-lines/index.js';

// ---------------------------------------------------------------------------
// Fixture helpers
// ---------------------------------------------------------------------------

const FIXTURES_DIR = join(
  import.meta.dirname,
  '../../../trace-store/fixtures',
);

/**
 * The fixture files the rendering layer is frozen against, with the item count
 * each one replays to. The counts are asserted by every caller so a fixture
 * that stops replaying (renamed, truncated, or a reducer regression) fails
 * loudly instead of silently snapshotting an empty transcript.
 */
export const RENDER_FIXTURES: readonly {name: string; items: number}[] = [
  // Hand-crafted; covers 9 part × 10 event types.
  {name: 'golden-session.jsonl', items: 5},
  // Real hermes session with its native intermediate events replayed.
  {name: 'real-hermes.jsonl', items: 5},
  // Real claude-code session; tool_call + tool_result coverage.
  {name: 'real-claude-code.jsonl', items: 6},
  // 2026-09-04 capture batch (provenance in trace-store real-fixtures.test.ts):
  // tool success + failure + multi-call turns from three tool-capable engines…
  {name: 'real-opencode.jsonl', items: 7},
  {name: 'real-pi.jsonl', items: 8},
  {name: 'real-kimi-code.jsonl', items: 10},
  // …and the no-tool-events engine: text and a file attachment only.
  {name: 'real-openclaw.jsonl', items: 4},
];

export async function fixtureItems(name: string): Promise<readonly TranscriptItem[]> {
  const jsonl = readFileSync(join(FIXTURES_DIR, name), 'utf-8');
  const transport = replayTransport(jsonl);
  const events = [];
  for await (const evt of transport.events()) {
    events.push(evt);
  }
  return replayEvents(events, emptyState()).items;
}

/** Narrow a TranscriptItem list to its tool items. */
export function toolItemsOf(
  items: readonly TranscriptItem[],
): readonly Extract<TranscriptItem, {kind: 'tool'}>[] {
  return items.filter(
    (i): i is Extract<TranscriptItem, {kind: 'tool'}> =>
      'kind' in i && i.kind === 'tool',
  );
}

// ---------------------------------------------------------------------------
// Item renderer — uses trace-ui-react's own exports to produce markup.
//
// renderItem is the seam between TraceTranscript (structural iteration) and
// the item-specific rendering components.  Any change to a component or
// helper it calls will appear in the snapshot.
// ---------------------------------------------------------------------------

/**
 * The locale resolver the host apps use in production
 * (asteroids: src/lib/communication/tool-invocation-summary.ts). Running the
 * ActivityLine through it puts the resolved English string into the rendered
 * markup, so a change to a locale bundle fails the snapshots — the key alone
 * cannot catch that.
 */
const translate = createTranslate('en');

export function renderItem(item: TranscriptItem): ReactNode {
  // ToolItem — may have an edit-diff view and always has an activity line.
  if ('kind' in item && item.kind === 'tool') {
    const hasDiff = item.status === 'ok' && looksLikeEdit(item.toolName, item.args);
    const hunks = hasDiff ? editDiffHunks(item.toolName, item.args) : null;

    const activityPhase = item.done ? 'end' : 'start';
    const line = renderActivity({
      tool: item.toolName,
      phase: activityPhase,
      target: typeof item.args.file_path === 'string' ? item.args.file_path
            : typeof item.args.path === 'string' ? item.args.path
            : typeof item.args.command === 'string' ? item.args.command
            : undefined,
      ok: item.status === undefined ? undefined : item.status === 'ok',
    });

    const diffEl = hasDiff
      ? createElement(EditDiffSnippet, {toolName: item.toolName, args: item.args})
      : null;

    return createElement(
      'div',
      {key: item.key, 'data-item': 'tool', 'data-tool': item.toolName, 'data-done': item.done},
      createElement(
        'span',
        {
          'data-activity-key': line.key,
          'data-activity-tone': line.tone ?? '',
          'data-hunk-count': hunks ? hunks.length : 0,
        },
        translate(line.key, line.params),
      ),
      diffEl,
    );
  }

  // ReasoningItem
  if ('kind' in item && item.kind === 'reasoning') {
    return createElement(
      'div',
      {key: item.key, 'data-item': 'reasoning', 'data-redacted': item.redacted},
      item.text.slice(0, 200),
    );
  }

  // UsageItem
  if ('kind' in item && item.kind === 'usage') {
    const {tokens, billedCostUsd} = item.usage;
    return createElement('div', {
      key: item.key,
      'data-item': 'usage',
      'data-tokens': tokens.input + tokens.output,
      'data-billed-usd': billedCostUsd,
    });
  }

  // ChatTurn (no 'kind' discriminant)
  const turn = item as Extract<TranscriptItem, {role: string}>;
  return createElement(
    'div',
    {key: turn.key, 'data-item': 'chat', 'data-role': turn.role},
    createElement('span', {'data-parts': turn.parts.map((p) => p.type).join(',')}),
  );
}

// Render a full fixture through TraceTranscript and return stable HTML.
// TraceTranscript is generic; cast to a concrete ComponentType so TypeScript
// can verify the props without having to infer the type parameter from a
// createElement call (JSX inference handles this automatically; createElement
// does not).
type TraceTranscriptProps = {
  items: readonly TranscriptItem[];
  renderItem: (item: TranscriptItem, index: number) => ReactNode;
};
const TypedTraceTranscript = TraceTranscript as ComponentType<TraceTranscriptProps>;

export function renderFixture(items: readonly TranscriptItem[]): string {
  return renderToStaticMarkup(
    createElement(TypedTraceTranscript, {items, renderItem}),
  );
}

/** Minimal ToolItem factory for deterministic rendering tests. */
export function toolItem(toolName: string, args: Record<string, unknown>): ToolItem {
  return {
    key: `test-${toolName}`,
    kind: 'tool',
    callId: `call-${toolName}`,
    toolName,
    done: true,
    status: 'ok',
    args,
  };
}

/** The one target every canonical in the synthetic transcript is given. */
const CANONICAL_TARGET_ARGS: Record<string, unknown> = {path: 'src/example.ts'};

/** Tool name with no entry in the canonical table — exercises the fallback. */
const UNREGISTERED_TOOL = 'totally_unknown_xyz';

/**
 * A transcript covering every registered canonical in the three states the
 * transcript shows: running, succeeded, and failed. The trailing entries do
 * the same for a tool name that is not in the canonical table, so the
 * `__generic__` fallback is rendered from a real unregistered name rather
 * than from its own registry key.
 *
 * The fixture files only reach the handful of tools those sessions happened
 * to call, so on their own they leave most canonical renderers unrendered.
 * This is what puts every renderer's markup and translated string under the
 * snapshot.
 *
 * Derived from the live registry, so a canonical added without a fixture is
 * covered the moment it is registered.
 */
export function canonicalTranscript(): readonly ToolItem[] {
  const names = [...getRendererUsageCounts().keys()].sort();
  names.push(UNREGISTERED_TOOL);

  return names.flatMap((toolName): ToolItem[] => [
    {
      key: `${toolName}-running`,
      kind: 'tool',
      callId: `${toolName}-running`,
      toolName,
      done: false,
      args: CANONICAL_TARGET_ARGS,
    },
    {
      key: `${toolName}-ok`,
      kind: 'tool',
      callId: `${toolName}-ok`,
      toolName,
      done: true,
      status: 'ok',
      args: CANONICAL_TARGET_ARGS,
    },
    {
      key: `${toolName}-error`,
      kind: 'tool',
      callId: `${toolName}-error`,
      toolName,
      done: true,
      status: 'error',
      args: CANONICAL_TARGET_ARGS,
    },
  ]);
}

/**
 * The canonical-alignment cases: aliases whose activity key and diff output are
 * asserted directly because no fixture file exercises them.
 */
export const CANONICAL_ALIGNMENT_CASES: readonly {
  tool: string;
  args: Record<string, unknown>;
  activityKey: string;
  hunkCount: number;
}[] = [
  {
    tool: 'str_replace',
    args: {old_string: 'before line', new_string: 'after line'},
    activityKey: 'activity.edit.end',
    hunkCount: 1,
  },
  {
    tool: 'save_file',
    args: {content: 'line one\nline two'},
    activityKey: 'activity.write.end',
    hunkCount: 1,
  },
  {
    tool: 'writefile',
    args: {content: 'hello world'},
    activityKey: 'activity.write.end',
    hunkCount: 1,
  },
];

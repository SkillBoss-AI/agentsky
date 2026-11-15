import { t } from "./i18n.mjs";
const MIN_CLIP_MS = 5_000;
const MAX_CLIP_MS = 8_000;
const IDEAL_CLIP_MS = 7_000;
const DEFAULT_HOLD_MS = 2_000;
const SPEEDUP_LADDER = [2, 3, 4, 5, 6, 8, 10, 12, 15, 20, 25, 30, 40, 50, 60, 80, 100, 120, 150, 200, 250, 300, 400, 500, 600, 800, 1000];

const millis = (value) => {
  if (!value) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
};

/**
 * The factor that fits a run into a clip of five to eight seconds including its closing hold:
 * a round number wherever one lands in that window; a run already short enough plays at 1x.
 */
export function conversationSpeedup(runMs, holdMs = DEFAULT_HOLD_MS) {
  const maxMs = Math.max(0, MAX_CLIP_MS - holdMs);
  const minMs = Math.max(0, MIN_CLIP_MS - holdMs);
  const idealMs = Math.max(0, IDEAL_CLIP_MS - holdMs);
  if (!(runMs > 0)) return { speedup: 1, playbackMs: 0 };
  if (runMs <= maxMs) return { speedup: 1, playbackMs: runMs };
  const rounded = SPEEDUP_LADDER
    .map((speedup) => ({ speedup, playbackMs: runMs / speedup }))
    .filter((candidate) => candidate.playbackMs >= minMs && candidate.playbackMs <= maxMs)
    .sort((left, right) => Math.abs(left.playbackMs - idealMs) - Math.abs(right.playbackMs - idealMs))[0];
  return rounded ?? { speedup: runMs / idealMs, playbackMs: idealMs };
}

/**
 * Recorded conversations on one shared real-time axis, from the first moment either agent recorded. An item
 * with no recorded time is placed with the one before it and counted. A tool call ends at the next moment its
 * column recorded. Null unless every column can be placed, so part of a comparison never replays as the whole.
 *
 * @param sources `{ id, label, items, usage? }` per agent, items as the thread holds them (`at` where recorded).
 * `usage` is the optional `{ receipts, complete }` recorded-cost snapshot, kept separate from transcript rows.
 */
export function buildTimeline(sources, { holdMs = DEFAULT_HOLD_MS } = {}) {
  if (!sources.length) return null;
  const dated = sources.map((source) => {
    const times = source.items.map((item) => ({ item, known: millis(item.at) }));
    return { source, times, first: times.find((entry) => entry.known !== null)?.known ?? null };
  });
  if (dated.some((entry) => entry.first === null)) return null;
  const origin = Math.min(...dated.map((entry) => entry.first));
  const tracks = dated.map(({ source, times, first }) => {
    let carried = first;
    let undated = 0;
    const placed = times.map(({ item, known }) => {
      if (known === null) undated += 1;
      else carried = Math.max(carried, known);
      return { item, atMs: carried - origin, dated: known !== null };
    });
    const lastMs = placed.reduce((latest, entry) => (entry.dated ? Math.max(latest, entry.atMs) : latest), first - origin);
    const entries = placed.map((entry, index) => ({
      ...entry,
      endedAtMs: entry.item.kind === "tool" ? Math.max(entry.atMs, placed.slice(index + 1).find((next) => next.dated)?.atMs ?? lastMs) : null,
    }));
    const receipts = (Array.isArray(source.usage?.receipts) ? source.usage.receipts : []).map((receipt) => {
      const at = millis(receipt?.at);
      return { atMs: at === null ? null : Math.max(0, at - origin), billedCostUsd: receipt?.billedCostUsd };
    });
    return { id: source.id, label: source.label, entries, startMs: first - origin, endMs: entries.reduce((latest, entry) => Math.max(latest, entry.atMs, entry.endedAtMs ?? 0), first - origin), undated,
      receipts, costComplete: source.usage?.complete === true && Array.isArray(source.usage.receipts) };
  });
  const runMs = Math.max(...tracks.flatMap((track) => [track.endMs, ...track.receipts.map((receipt) => receipt.atMs ?? 0)]), 0);
  const { speedup, playbackMs } = conversationSpeedup(runMs, holdMs);
  return { tracks, runMs, playbackMs, speedup, holdMs, totalMs: playbackMs + holdMs };
}

function recordedCost(track, runElapsedMs, onCard) {
  const arrived = track.receipts.filter((receipt) => receipt.atMs === null ? onCard : receipt.atMs <= runElapsedMs);
  const known = arrived.every((receipt) => Number.isFinite(receipt.billedCostUsd) && receipt.billedCostUsd >= 0);
  const sum = known ? arrived.reduce((total, receipt) => total + receipt.billedCostUsd, 0) : null;
  const complete = track.costComplete && known && Number.isFinite(sum);
  return { costUsd: complete ? sum : null, costComplete: complete, costUndated: arrived.filter((receipt) => receipt.atMs === null).length };
}

function endingOf(shown) {
  let ending = "finished";
  for (const { item } of shown) {
    if (item.kind === "error") ending = "failed";
    else if (item.kind === "agent") ending = "finished";
    else if (item.kind === "note" && item.text === t("Stopped")) ending = "stopped";
  }
  return ending;
}

/** The comparison as it stood at `playbackMs` into the clip: per column the items shown (a tool call still running drawn without its result), whether it started or finished, how it ended, its elapsed time and tool calls. */
export function frameAt(timeline, playbackMs) {
  const clamped = Math.min(Math.max(playbackMs, 0), timeline.totalMs);
  const onCard = clamped >= timeline.playbackMs;
  const runElapsedMs = onCard ? timeline.runMs : Math.min(clamped * timeline.speedup, timeline.runMs);
  return {
    runElapsedMs,
    columns: timeline.tracks.map((track) => {
      const shown = track.entries.filter((entry) => entry.atMs <= runElapsedMs);
      const finished = runElapsedMs >= track.endMs;
      return {
        id: track.id,
        label: track.label,
        items: shown.map((entry) => {
          if (entry.endedAtMs === null || runElapsedMs >= entry.endedAtMs) return entry.item;
          const { outcome, failure, result, ...running } = entry.item;
          return running;
        }),
        ending: endingOf(shown),
        elapsedMs: Math.max(0, (finished ? track.endMs : runElapsedMs) - track.startMs),
        started: runElapsedMs >= track.startMs,
        finished,
        toolCalls: shown.filter((entry) => entry.item.kind === "tool").length,
        undated: shown.filter((entry) => !entry.dated).length,
        ...recordedCost(track, runElapsedMs, onCard),
      };
    }),
  };
}

/** A clip position from the wall clock: looping wraps, otherwise it rests on the closing hold. */
export function replayPositionAt(startedAtMs, nowMs, totalMs, loop = true) {
  if (!(totalMs > 0)) return 0;
  const elapsed = Math.max(0, nowMs - startedAtMs);
  return loop ? elapsed % totalMs : Math.min(elapsed, totalMs);
}

/** "4.2s" under a minute, "3:07" after. */
export function formatElapsed(ms) {
  const seconds = Math.max(0, ms) / 1000;
  if (seconds < 60) return `${seconds.toFixed(1)}s`;
  return `${Math.floor(seconds / 60)}:${Math.floor(seconds % 60).toString().padStart(2, "0")}`;
}

/** "12×", or one decimal for an uneven factor. */
export function formatSpeed(speedup) {
  return Number.isInteger(speedup) ? `${speedup}×` : `${speedup.toFixed(1)}×`;
}

/** Whether a comparison can be replayed: exactly two agents, both named, neither still working. */
export function replayable(columns, statuses = {}) {
  return (columns ?? []).length === 2 && columns.every((column) => !column.blind && !["running", "provisioning"].includes(statuses[column.sessionId] ?? column.status));
}

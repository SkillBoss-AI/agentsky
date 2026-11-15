/**
 * Pure coalescing logic for ActivityLine display.
 *
 * Converts a stream of ActivityEvent values into a display list where
 * consecutive events for the same canonical tool that render to the same
 * key+tone are merged into a single ActivityLine with `repeatCount > 1`. The
 * `target` param of the merged line reflects the most recent event.
 *
 * This is a pure function with no React dependency. UI layers that need
 * reactive coalescing can wrap it in a useMemo or a custom hook.
 */

import type { ActivityEvent, ActivityLine } from "./core";
import { toCanonical } from "./canonical-tools";
import { renderActivity } from "./registry";

type DisplayLine = ActivityLine & { repeatCount: number };

/**
 * Render and coalesce `events` into a display list.
 *
 * Two consecutive lines are merged when their canonical tool identity, `key`,
 * and `tone` match. An error tone always breaks the group (errors are never
 * silently counted).
 */
export function activityLinesToDisplay(events: readonly ActivityEvent[]): DisplayLine[] {
  const out: DisplayLine[] = [];
  let previousTool: string | undefined;
  for (const event of events) {
    const tool = toCanonical(event.tool);
    const line = renderActivity(event);
    const prev = out[out.length - 1];
    if (
      prev !== undefined &&
      previousTool === tool &&
      prev.key === line.key &&
      prev.tone === line.tone &&
      line.tone !== "error"
    ) {
      prev.repeatCount += 1;
      // Advance target to the most recent event.
      if (line.params !== undefined) prev.params = line.params;
    } else {
      out.push({ ...line, repeatCount: 1 });
      previousTool = tool;
    }
  }
  return out;
}

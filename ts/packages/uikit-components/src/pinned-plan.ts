/**
 * The plan pinned above the composer, as data: which checklist it shows, how far it has got, and whether it sits
 * open or folds to one quiet line. It belongs to the latest turn only: once the person speaks again it is gone until
 * the agent writes a new plan. While the turn runs with steps left it is open, each step ticking as it finishes; once
 * the turn has finished, or every step is done, it folds to "{done}/{total} done", which the person may open again.
 *
 * The model is shared: this file is copied to the Mac by desktop/ui/scripts/sync-web-pinned-plan.js, and no framework
 * reads it but the two that draw it (React on the web, Preact on the Mac).
 */

/** One step of a plan as both apps draw it: done is a check, `in_progress` a spinner, anything else a dashed circle. */
export type PinnedPlanStep = { readonly text: string; readonly done: boolean; readonly status: string };

/** What one transcript entry says about the plan: the person spoke (`"user"`), the agent wrote a plan, or neither (`null`). */
export type PlanMark = "user" | { readonly steps: readonly PinnedPlanStep[]; readonly failed?: boolean } | null;

/** The pinned plan as drawn: its steps, how many are done of how many, and whether it folds to its count line. */
export type PinnedPlan = {
  steps: readonly PinnedPlanStep[];
  done: number;
  total: number;
  collapsed: boolean;
};

/**
 * The newest plan the agent wrote since the person last spoke: a plan whose write failed, or that names no step, is
 * passed over for an earlier one of the same turn.
 *
 * @param marks One mark per transcript entry, oldest first.
 * @returns The plan's steps, or null when the latest turn has none.
 */
export function latestTurnPlan(marks: readonly PlanMark[]): readonly PinnedPlanStep[] | null {
  for (let index = marks.length - 1; index >= 0; index -= 1) {
    const mark = marks[index];
    if (mark === "user") return null;
    if (mark && !mark.failed && mark.steps.length > 0) return mark.steps;
  }
  return null;
}

/**
 * The plan to pin above the composer.
 *
 * @param steps The latest turn's plan, from `latestTurnPlan`.
 * @param running Whether that turn is still running.
 * @returns Null when there is nothing to pin; else the steps, the count done, and `collapsed` once the turn has
 *   finished or every step is done.
 */
export function pinnedPlan(steps: readonly PinnedPlanStep[] | null, { running }: { running: boolean }): PinnedPlan | null {
  if (!steps || steps.length === 0) return null;
  const done = steps.filter((step) => step.done).length;
  return { steps, done, total: steps.length, collapsed: !running || done === steps.length };
}

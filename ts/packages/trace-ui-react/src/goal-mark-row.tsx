"use client";

import { Check, CircleSlash, Flag, Target, X } from "lucide-react";
import type {GoalItem} from '@agent/trace-store';

const STOP_LABELS: Record<string, string> = {
  max_iterations: "reached its turn limit",
  spend_budget: "reached its spend limit",
  token_budget: "reached its usage limit",
  time_budget: "reached its time limit",
  no_progress: "stopped making changes",
  failed: "could not be judged against its criteria",
  session_ended: "lost the computer it ran on",
  cleared: "was cleared",
};

/**
 * One moment of the standing goal, drawn between turns.
 *
 * These read as thin rules rather than bubbles on purpose: nobody said them.
 * The loop took a turn, or something checked the work — the transcript should
 * show that it happened and get out of the way of what the agent actually did.
 */
export function GoalMarkRow({ item }: { item: GoalItem }) {
  if (item.event === "iteration") {
    return (
      <p className="flex items-center gap-2 text-meta text-muted-ink">
        <Target className="size-3.5 shrink-0" aria-hidden="true" />
        <span>
          {item.iteration === null
            ? "Continuing toward the goal"
            : item.maxIterations === null
              ? `Goal · continuing, turn ${item.iteration}`
              : `Goal · continuing, turn ${item.iteration} of ${item.maxIterations}`}
        </span>
      </p>
    );
  }

  if (item.event === "defined") {
    return (
      <p className="flex items-start gap-2 text-meta text-muted-ink">
        <Flag className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
        <span>
          Goal set{item.text ? ": " : ""}
          {item.text && <span className="text-ink">{item.text}</span>}
        </span>
      </p>
    );
  }

  if (item.event === "evaluation") {
    const unmet = (item.criteria ?? []).filter((c) => !c.met);
    const satisfied = item.result === "satisfied";
    return (
      <div className="flex items-start gap-2 text-meta text-muted-ink">
        {satisfied ? (
          <Check className="mt-0.5 size-3.5 shrink-0 text-success" aria-hidden="true" />
        ) : (
          <X className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
        )}
        <div className="min-w-0">
          <p>
            {satisfied
              ? "Checked · every criterion met"
              : item.result === "failed"
                ? "Checked · the criteria do not fit this objective"
                : `Checked · ${unmet.length} ${unmet.length === 1 ? "criterion" : "criteria"} still open`}
          </p>
          {item.explanation && <p className="mt-0.5 break-words">{item.explanation}</p>}
        </div>
      </div>
    );
  }

  if (item.status === "completed") {
    return (
      <p className="flex items-center gap-2 text-meta text-success">
        <Check className="size-3.5 shrink-0" aria-hidden="true" />
        <span>Goal met</span>
      </p>
    );
  }
  if (item.status === "stopped") {
    return (
      <p className="flex items-center gap-2 text-meta text-muted-ink">
        <CircleSlash className="size-3.5 shrink-0" aria-hidden="true" />
        <span>Goal stopped — it {STOP_LABELS[item.stopReason ?? ""] ?? "stopped"}.</span>
      </p>
    );
  }
  return (
    <p className="flex items-center gap-2 text-meta text-muted-ink">
      <Target className="size-3.5 shrink-0" aria-hidden="true" />
      <span>{item.status === "paused" ? "Goal paused" : "Goal resumed"}</span>
    </p>
  );
}

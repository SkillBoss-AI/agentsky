"use client";

import { createContext, useContext, type ReactNode } from "react";
import type { ToolRenderCall } from "./tool-render-call";
import { planUpdateLabel } from "./tool-render-state";
import { todoChecklistLines } from "./tool-summary-helpers";

const TodoPlanContext = createContext<string | null | undefined>(undefined);

/** A partial parse is not a trustworthy replacement for the recorded plan. */
export function recordedPlanChecklist(input: ToolRenderCall["input"]) {
  const list = Array.isArray(input.todos) ? input.todos : input.plan;
  if (!Array.isArray(list)) return null;
  const checklist = todoChecklistLines(input);
  return checklist.length === list.length ? checklist : null;
}

/** Latest successful plan among the caller's chronologically ordered recorded calls. */
export function latestRecordedPlan(calls: readonly ToolRenderCall[]): string | null {
  for (let index = calls.length - 1; index >= 0; index--) {
    const call = calls[index];
    if (call.name !== "todo" || call.status !== "complete" || call.failure) continue;
    if (recordedPlanChecklist(call.input) !== null) return call.sourceKey ?? call.id;
  }
  return null;
}

/** Scope latest/history labels to one transcript; recomputed from persisted or live calls. */
export function TodoPlanProvider({ calls, children }: { calls: readonly ToolRenderCall[]; children: ReactNode }) {
  return <TodoPlanContext.Provider value={latestRecordedPlan(calls)}>{children}</TodoPlanContext.Provider>;
}

export function useRecordedPlanPosition(call: ToolRenderCall): string | null {
  const latest = useContext(TodoPlanContext);
  const updateLabel = planUpdateLabel(call);
  if (updateLabel) return updateLabel;
  if (latest === undefined || latest === null || recordedPlanChecklist(call.input) === null) return null;
  return latest === (call.sourceKey ?? call.id) ? "Latest recorded plan" : "Previous plan";
}

import { describe, expect, it } from "vitest";
import { latestTurnPlan, pinnedPlan, type PlanMark } from "./pinned-plan";

const step = (text: string, status: string) => ({ text, done: status === "completed", status });
const first = [step("Read", "completed"), step("Edit", "in_progress"), step("Test", "pending")];
const second = [step("Read", "completed"), step("Edit", "completed"), step("Test", "in_progress")];

describe("which plan is pinned", () => {
  it("is the newest plan since the person last spoke", () => {
    expect(latestTurnPlan([null, "user", { steps: first }, null, { steps: second }, null])).toBe(second);
  });

  it("is none once the person speaks again and the agent has written no plan yet", () => {
    expect(latestTurnPlan(["user", { steps: first }, "user", null])).toBeNull();
    expect(latestTurnPlan([])).toBeNull();
  });

  it("passes over a failed or empty write for an earlier plan of the same turn", () => {
    const marks: PlanMark[] = ["user", { steps: first }, { steps: second, failed: true }, { steps: [] }];
    expect(latestTurnPlan(marks)).toBe(first);
  });
});

describe("how the pinned plan reads", () => {
  it("stays open while the turn runs with steps left, and counts the done ones", () => {
    expect(pinnedPlan(first, { running: true })).toEqual({ steps: first, done: 1, total: 3, collapsed: false });
  });

  it("folds to its count once the turn has finished or every step is done", () => {
    expect(pinnedPlan(first, { running: false })?.collapsed).toBe(true);
    const finished = second.map((entry) => ({ ...entry, done: true, status: "completed" }));
    expect(pinnedPlan(finished, { running: true })).toMatchObject({ done: 3, total: 3, collapsed: true });
  });

  it("pins nothing without steps", () => {
    expect(pinnedPlan(null, { running: true })).toBeNull();
    expect(pinnedPlan([], { running: false })).toBeNull();
  });
});

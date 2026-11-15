import { describe, expect, it } from "vitest";
import { MODEL_REFUSAL_TTL_MS, mergeObservedLimits, rankSubscriptionCandidates, refusedModel } from "./subscription-limits";

const now = new Date("2026-11-10T12:00:00.000Z");
const refused = (model: string, at: Date) => ({ refusedModels: { [model]: at.toISOString() } });

describe("refusedModel", () => {
  it("holds for the refused model only, until the refusal is a day old", () => {
    const limits = refused("gpt-5.6-sol", now);
    expect(refusedModel(limits, "gpt-5.6-sol", now)).toBe(true);
    expect(refusedModel(limits, "gpt-6-astra", now)).toBe(false);
    expect(refusedModel(limits, "gpt-5.6-sol", new Date(now.getTime() + MODEL_REFUSAL_TTL_MS))).toBe(false);
  });

  it("reads anything else as no refusal", () => {
    for (const value of [null, undefined, "x", [], { refusedModels: [] }, { refusedModels: { "gpt-5.6-sol": "not a date" } }]) {
      expect(refusedModel(value, "gpt-5.6-sol", now)).toBe(false);
    }
  });
});

describe("rankSubscriptionCandidates", () => {
  it("leaves out an account that refused the model, and only when a model is named", () => {
    const accounts = [{ id: "a", observedLimits: refused("gpt-5.6-sol", now) }, { id: "b", observedLimits: null }];
    expect(rankSubscriptionCandidates(accounts, now, "gpt-5.6-sol").map((account) => account.id)).toEqual(["b"]);
    expect(rankSubscriptionCandidates(accounts, now, "gpt-6-astra").map((account) => account.id)).toEqual(["a", "b"]);
    expect(rankSubscriptionCandidates(accounts, now).map((account) => account.id)).toEqual(["a", "b"]);
  });
});

describe("mergeObservedLimits", () => {
  it("keeps the refused models when a usage report merges new windows", () => {
    const merged = mergeObservedLimits(refused("gpt-5.6-sol", now), [{ window: "primary", usedPercent: 20, resetsAt: null, windowMinutes: 300 }], now);
    expect(merged.windows).toHaveLength(1);
    expect(refusedModel(merged, "gpt-5.6-sol", now)).toBe(true);
  });
});

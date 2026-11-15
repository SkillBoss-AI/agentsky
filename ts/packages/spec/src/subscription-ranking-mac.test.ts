import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { rankSubscriptionCandidates } from "./subscription-limits";

type Account = { id: string; observedLimits: unknown };

const mac = createRequire(import.meta.url)("../../../../desktop/src/shared/subscription-ranking.cjs") as {
  rankSubscriptionCandidates: (accounts: Account[], now?: Date) => Account[];
};

const now = new Date("2026-11-10T12:00:00Z");
const seen = (...windows: Array<{ window: string; usedPercent: number; resetsAt?: string | null; windowMinutes?: number | null; observedAt?: string }>) => ({
  observedAt: "2026-11-10T11:00:00Z",
  windows: windows.map((w) => ({ observedAt: "2026-11-10T11:00:00Z", ...w })),
});

const readings: unknown[] = [
  null,
  undefined,
  "not a record",
  { observedAt: "2026-11-10T11:00:00Z", windows: [] },
  { windows: [{ window: "five_hour", usedPercent: 10 }] },
  seen({ window: "five_hour", usedPercent: 90, resetsAt: "2026-11-10T15:00:00Z" }),
  seen({ window: "five_hour", usedPercent: 100, resetsAt: "2026-11-10T13:00:00Z" }),
  seen({ window: "five_hour", usedPercent: 100, resetsAt: "2026-11-10T11:30:00Z" }),
  seen({ window: "seven_day", usedPercent: 40, resetsAt: null, windowMinutes: 10080 }),
  seen({ window: "five_hour", usedPercent: 100, resetsAt: null, windowMinutes: 30, observedAt: "2026-11-10T11:00:00Z" }),
  seen({ window: "five_hour", usedPercent: 20 }, { window: "seven_day", usedPercent: 70, resetsAt: "2026-11-12T00:00:00Z" }),
  seen({ window: "five_hour", usedPercent: 50 }),
  seen({ window: "five_hour", usedPercent: 101 }),
];

describe("the Mac's copy of rankSubscriptionCandidates", () => {
  it("ranks every combination of readings exactly as the cloud does", () => {
    for (let a = 0; a < readings.length; a++) for (let b = 0; b < readings.length; b++) for (let c = 0; c < readings.length; c += 3) {
      const accounts = [a, b, c].map((index, order) => ({ id: `${order}:${index}`, observedLimits: readings[index] }));
      expect(mac.rankSubscriptionCandidates(accounts, now).map((x) => x.id), `${a},${b},${c}`)
        .toEqual(rankSubscriptionCandidates(accounts, now).map((x) => x.id));
    }
  });
});

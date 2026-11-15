import { expect, it } from "vitest";
import { canRenewWorkerLease, parseWorkerLease, sameWorkerLeaseIdentity } from "./worker-lease";
const lease = { runId: "run", bindingId: "binding", podId: "pod", executorId: "worker", fence: 2, generation: 3, expiresAt: "2026-11-10T00:00:00Z" };
it("validates the server lease without accepting missing identity or an invalid deadline", () => {
  expect(parseWorkerLease(lease)).toEqual(lease);
  for (const value of [null, {}, { ...lease, fence: -1 }, { ...lease, generation: 0 }, { ...lease, expiresAt: "invalid" }]) expect(() => parseWorkerLease(value)).toThrow();
});
it("renews monotonically within one runtime and fences replaced executors and native turns", () => {
  const now = Date.parse("2026-11-09T00:00:00Z");
  expect(canRenewWorkerLease(lease, lease, now)).toBe(true);
  expect(canRenewWorkerLease(lease, { ...lease, generation: 4, bindingId: "next" }, now)).toBe(true);
  expect(canRenewWorkerLease(lease, { ...lease, fence: 3, executorId: "replacement" }, now)).toBe(true);
  for (const patch of [{ runId: "other" }, { podId: "other" }, { fence: 1 }, { generation: 2 }, { executorId: "other" }, { bindingId: "other" }, { expiresAt: "2026-11-08T00:00:00Z" }]) {
    expect(canRenewWorkerLease(lease, { ...lease, ...patch }, now)).toBe(false);
  }
  expect(sameWorkerLeaseIdentity(lease, { ...lease, expiresAt: "2026-11-11T00:00:00Z" })).toBe(true);
  expect(sameWorkerLeaseIdentity(lease, { ...lease, generation: 4 })).toBe(false);
});

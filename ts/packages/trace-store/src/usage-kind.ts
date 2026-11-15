/** Model receipts include observations as well as charges; runtime is separate. */
export function isModelUsageKind(kind: unknown): boolean {
  return kind === "chat_turn" || kind === "model_call" || kind === "native_usage";
}

export type UsageCoverage = "subscription" | "arena" | null;
/** Coverage is authoritative only when the aggregate names it. Never infer it from one page. */
export function usageCoverage(value: unknown): UsageCoverage {
  return value === "subscription" || value === "arena" ? value : null;
}

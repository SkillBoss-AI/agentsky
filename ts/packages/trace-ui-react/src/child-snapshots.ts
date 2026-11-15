import { isActivityItem, type ReducerState } from "@agent/trace-store";
import type { ToolRenderStatus } from "./tool-render-call";
import { publicPayloadText } from "./tool-payload-text";

export type ChildSnapshot = {
  callId: string;
  childId: string;
  sourceCallIds: string[];
  name: string;
  prompt: string;
  status: ToolRenderStatus;
  statusLabel: string;
  result?: string;
};

const statuses: Record<string, { status: ToolRenderStatus; label: string }> = {
  pendingInit: { status: "streaming", label: "Starting" },
  running: { status: "executing", label: "Running" },
  completed: { status: "complete", label: "Completed" },
  interrupted: { status: "settled", label: "Interrupted" },
  errored: { status: "error", label: "Failed" },
  shutdown: { status: "settled", label: "Closed" },
  notFound: { status: "error", label: "Not found" },
};

/** Read native child snapshots in trace order; invocation status is not child status. */
export function deriveChildSnapshots(state: ReducerState): ChildSnapshot[] {
  const children = new Map<string, ChildSnapshot>();
  for (const item of state.items) {
    if (!isActivityItem(item) || item.kind !== "tool") continue;
    const payload = item.result;
    if (payload?.type !== "collabAgentToolCall" || !Array.isArray(payload.receiverThreadIds)) continue;
    const snapshots = payload.agentsStates;
    for (const childId of payload.receiverThreadIds) {
      if (typeof childId !== "string" || !childId) continue;
      const previous = children.get(childId);
      const snapshot = snapshots && typeof snapshots === "object" && !Array.isArray(snapshots)
        ? (snapshots as Record<string, unknown>)[childId] : undefined;
      const record = snapshot && typeof snapshot === "object" && !Array.isArray(snapshot)
        ? snapshot as Record<string, unknown> : undefined;
      const phase = typeof record?.status === "string" && Object.hasOwn(statuses, record.status) ? statuses[record.status] : undefined;
      const prompt = typeof payload.prompt === "string" ? publicPayloadText(payload.prompt) ?? "" : previous?.prompt ?? "";
      const sourceCallIds = [...new Set([...(previous?.sourceCallIds ?? []), item.callId])];
      children.set(childId, {
        callId: `child:${childId}`,
        childId, sourceCallIds,
        name: publicPayloadText(childId) ?? "Subtask",
        prompt,
        status: phase?.status ?? "settled",
        statusLabel: phase?.label ?? "Status unavailable",
        result: typeof record?.message === "string" ? publicPayloadText(record.message) ?? undefined : undefined,
      });
    }
  }
  return [...children.values()];
}

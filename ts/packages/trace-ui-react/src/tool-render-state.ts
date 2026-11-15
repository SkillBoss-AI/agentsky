import type { ToolRenderCall } from "./tool-render-call";
import { createTranslate } from "./activity-lines/index";

export const NO_RESULT_RECORDED = createTranslate("en")("activity.end.unknown");

export function planUpdateLabel(call: Partial<Pick<ToolRenderCall, "status" | "failure">>): string | null {
  if (call.failure || call.status === "error") return "Plan update failed";
  if (call.status === "streaming" || call.status === "executing") return "Updating plan";
  return call.status === "complete" ? null : "Plan update unconfirmed";
}

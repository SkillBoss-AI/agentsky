import { type ToolRenderCall } from "./tool-render-call";
import { isRetryOf } from "./trace-tool-retry";

function stableInputKey(call: ToolRenderCall, index: number): string {
  const provenance = (call.rawName ?? "").trim().toLowerCase();
  try {
    return `${call.name}\u0000${provenance}\u0000${JSON.stringify(call.input)}`;
  } catch {
    return `${call.name}\u0000${provenance}\u0000[non-serializable-${index}]`;
  }
}

export function coalesceConsecutiveToolCalls(calls: readonly ToolRenderCall[]): ToolRenderCall[] {
  const merged: Array<ToolRenderCall & { mergeKey: string }> = [];
  calls.forEach((call, index) => {
    const mergeKey = stableInputKey(call, index);
    const previous = merged[merged.length - 1];

    // A failed attempt followed by the same action again is a retry, not a
    // second operation. Collapsing it is what keeps a recovered turn from
    // reading as a broken one: three red rows and a fourth that worked said
    // "this product is failing" when it had actually succeeded.
    if (previous && isRetryOf(previous, call)) {
      // The row shows the attempt it ended on, whole. Keeping the first
      // attempt's input beside the last one's result was worse than either:
      // expanding the row paired the payload that failed with the result that
      // worked. Only the retry count is carried over from what came before.
      const retryCount = (previous.retryCount ?? 0) + 1;
      merged[merged.length - 1] = { ...call, retryCount, mergeKey };
      return;
    }

    if (!previous || previous.mergeKey !== mergeKey || previous.retryCount) {
      merged.push({ ...call, repeatCount: call.repeatCount ?? 1, mergeKey });
      return;
    }
    previous.repeatCount = (previous.repeatCount ?? 1) + (call.repeatCount ?? 1);
    previous.status = call.status;
    previous.output = call.output;
    previous.error = call.error;
    previous.failure = call.failure;
  });
  return merged.map(({ mergeKey: _mergeKey, ...call }) => call);
}

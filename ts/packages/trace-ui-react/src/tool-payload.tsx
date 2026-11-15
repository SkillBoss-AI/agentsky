"use client";

import { TypeMeta } from "@uikit/components/ds";
import { NO_RESULT_RECORDED } from "./tool-render-state";
import { type ToolRenderCall } from "./tool-render-call";
import { traceToolIdentity } from "./trace-tool-wording";
import { formatPayload, formatResultPayload } from "./tool-payload-format";
import { PayloadBlock } from "./tool-payload-block";

export function defaultPayloadRendersFailure(call: ToolRenderCall): boolean {
  if (call.failure === null) return false;
  return Boolean(formatResultPayload(call.status === "error" ? call.error : call.output));
}

export function emptyPayloadCopy(call: ToolRenderCall): string {
  if (call.status === "streaming") return "Receiving arguments…";
  if (call.status === "executing") return "Waiting for a result…";
  if (call.status === "settled") return NO_RESULT_RECORDED;
  if (call.status === "error") return "The tool failed without a recorded error.";
  return "Finished without a recorded output.";
}

export function ToolPayload({ call }: { call: ToolRenderCall }) {
  const input = formatPayload(call.input, Number.MAX_SAFE_INTEGER);
  const output = formatResultPayload(call.status === "error" ? call.error : call.output);

  const failed = call.failure !== null && !call.failure.cancelled;

  const identity = traceToolIdentity(call);
  if (!input && !output) {
    return (
      <div className="space-y-2">
        {identity ? <TypeMeta className="text-muted-foreground">Tool: {identity}</TypeMeta> : null}
        <TypeMeta className="text-muted-foreground">{emptyPayloadCopy(call)}</TypeMeta>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {identity ? <TypeMeta className="text-muted-foreground">Tool: {identity}</TypeMeta> : null}
      {input ? <PayloadBlock label="input" text={input} /> : null}
      {output ? (
        <PayloadBlock
          label={failed ? "error" : "result"}
          text={output}
          tone={failed ? "error" : "neutral"}
        />
      ) : null}
    </div>
  );
}

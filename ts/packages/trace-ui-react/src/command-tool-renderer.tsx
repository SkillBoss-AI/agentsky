"use client";

import { TypeMeta } from "@uikit/components/ds";
import { type ToolRendererProps } from "./tool-renderer-registry";
import { publicPayloadText } from "./tool-payload-text";
import { declaredFailureReason } from "./trace-tool-failure";
import { resultText, leftoverResultFields, nativeCommandOutput } from "./tool-payload-format";
import { PayloadBlock } from "./tool-payload-block";
import { emptyPayloadCopy } from "./tool-payload";
import { ToolCallShell } from "./tool-call-shell";

export const PLATFORM_STEP_COPY = "This step ran inside the workspace platform.";

export function DefaultToolRenderer(props: ToolRendererProps) {
  return <ToolCallShell {...props} />;
}

export function CommandRenderer(props: ToolRendererProps) {
  const { call } = props;
  const command = ["command", "cmd", "script", "shell"]
    .map((key) => call.input[key])
    .find((value): value is string => typeof value === "string" && value.trim().length > 0);
  const raw = call.status === "error" ? call.error : call.output;
  const failed = call.failure !== null && !call.failure.cancelled;

  const declaredReason = failed ? declaredFailureReason(raw) : "";
  const nativeOutput = nativeCommandOutput(raw);
  const body = declaredReason || (nativeOutput ?? resultText(raw));
  if (!command) return <ToolCallShell {...props} />;
  const publicCommand = publicPayloadText(command);
  const publicBody = publicPayloadText(body);
  const publicRest = publicBody && nativeOutput === null ? leftoverResultFields(raw, body) : null;

  if (!publicCommand) {
    return (
      <ToolCallShell {...props}>
        <TypeMeta className="text-muted-foreground">{PLATFORM_STEP_COPY}</TypeMeta>
      </ToolCallShell>
    );
  }
  return (
    <ToolCallShell {...props} bodyRendersFailure={Boolean(publicBody)}>
      <div className="space-y-3">
        <PayloadBlock label="Command" text={publicCommand} />
        {publicBody ? (
          <PayloadBlock
            label={failed ? "Error" : "Output"}
            text={publicBody}
            tone={failed ? "error" : "neutral"}
          />
        ) : (
          <TypeMeta className="text-muted-foreground">{emptyPayloadCopy(call)}</TypeMeta>
        )}
        {publicRest && (
          <PayloadBlock label="Details" text={publicRest} tone={failed ? "error" : "neutral"} />
        )}
      </div>
    </ToolCallShell>
  );
}

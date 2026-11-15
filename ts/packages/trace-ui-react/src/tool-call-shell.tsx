"use client";

import { useContext, useState, type ReactNode } from "react";
import { cn } from "@uikit/components/utils";
import { TraceToolDisclosure, TraceWorkSteps } from "./trace-tool-disclosure";
import { type ToolRendererProps } from "./tool-renderer-registry";
import { useVerboseTranscript } from "./use-verbose-transcript";
import { editDiffHunks } from "./edit-diff";
import { type ToolRenderCall } from "./tool-render-call";
import { traceActionPhrase, traceWorkStepPhrase } from "./trace-tool-wording";
import { useCopyTranslate } from "@uikit/components/copy-translate";
import { retryNoteFor } from "./trace-tool-retry";
import { defaultPayloadRendersFailure, ToolPayload } from "./tool-payload";
import { traceToolFamilyIcon } from "./trace-tool-icon";
import { traceWordingFamily } from "./activity-lines/index";

const BROWSER_PREFIX = /^browser(?:[_-]|$)/i;

export function statusLabel(call: ToolRenderCall): string {
  return call.status === "streaming" ? "Preparing" : "Working";
}

export function ToolCallShell({
  call,
  density,
  defaultExpanded = false,
  onExpandedChange,
  children,
  bodyRendersFailure = false,
}: ToolRendererProps & { children?: ReactNode; bodyRendersFailure?: boolean }) {
  const active = call.status === "streaming" || call.status === "executing";
  const [userExpanded, setUserExpanded] = useState<boolean | null>(null);

  const verbose = useVerboseTranscript();

  const expanded =
    userExpanded === true || ((defaultExpanded || verbose) && userExpanded !== false);

  const failureLine = call.failure?.line ?? "";
  const retryNote = retryNoteFor(call);

  const bodyOwnsFailure =
    children === undefined ? defaultPayloadRendersFailure(call) : bodyRendersFailure;

  const diffLines =
    call.name === "edit" && call.status === "complete" && !call.failure
      ? editDiffHunks(call.name, call.input)?.flat()
      : null;
  const workStep = useContext(TraceWorkSteps);
  const translate = useCopyTranslate();
  const phrase = (workStep ? traceWorkStepPhrase : traceActionPhrase)(
    call,
    diffLines?.some((line) => line.kind === "add" || line.kind === "del")
      ? {
          added: diffLines.filter((line) => line.kind === "add").length,
          removed: diffLines.filter((line) => line.kind === "del").length,
        }
      : undefined,
  );
  const sentence = translate(phrase.text, phrase.values);

  const iconFamily = BROWSER_PREFIX.test(call.name)
    ? call.name
    : traceWordingFamily({ name: call.name, rawName: call.rawName });
  const icon = traceToolFamilyIcon(iconFamily);
  const cancelled = call.failure?.cancelled === true;
  const hasFailed = Boolean(failureLine) && !cancelled;

  const row = (
    <TraceToolDisclosure
      open={expanded}
      onToggle={() => {
        setUserExpanded(!expanded);
        onExpandedChange?.(!expanded);
      }}
      data-tool-renderer={call.name || "*"}
      data-tool-call-id={call.id}
      data-tool-status={call.status}
      className="bg-transparent"
      variant="work-log"
      icon={icon}
      iconFailed={hasFailed}
      title={
        <span className={cn("min-w-0 truncate", active && "thinking-shimmer")}>
          {sentence}
          {active && <span className="sr-only">{statusLabel(call)}</span>}
        </span>
      }
      supporting={
        hasFailed && expanded && !bodyOwnsFailure ? (
          <p className="truncate pl-2 text-meta leading-[16px] text-destructive">{failureLine}</p>
        ) : undefined
      }
      meta={
        <>
          {retryNote ? (
            <span className="text-meta text-muted-foreground">{retryNote}</span>
          ) : cancelled ? (
            <span className="text-meta text-muted-foreground">{failureLine}</span>
          ) : (call.repeatCount ?? 1) > 1 ? (
            <span
              aria-label={`${call.repeatCount} matching operations`}
              className="font-mono text-meta text-muted-foreground"
            >
              ×{call.repeatCount}
            </span>
          ) : null}
        </>
      }
    >
      {children ?? <ToolPayload call={call} />}
    </TraceToolDisclosure>
  );

  return row;
}

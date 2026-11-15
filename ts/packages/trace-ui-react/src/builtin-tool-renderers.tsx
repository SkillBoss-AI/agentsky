"use client";

import { useLayoutEffect, useRef, type ReactNode } from "react";
import { TypeMeta } from "@uikit/components/ds";
import { cn } from "@uikit/components/utils";
import { type ToolRendererProps } from "./tool-renderer-registry";
import { EditDiffSnippet, editDiffHunks } from "./edit-diff";
import { recordedPlanChecklist, useRecordedPlanPosition } from "./todo-plan-context";
import { resultText } from "./tool-payload-format";
import { PAYLOAD_BLOCK_CLASS } from "./tool-payload-block";
import { defaultPayloadRendersFailure, ToolPayload } from "./tool-payload";
import { ToolCallShell } from "./tool-call-shell";

export function SearchRenderer(props: ToolRendererProps) {
  const { call } = props;
  if (call.failure) return <ToolCallShell {...props} />;
  const body = resultText(call.output);
  const matches = body.split("\n").filter((line) => line.trim().length > 0);
  if (matches.length === 0) return <ToolCallShell {...props} />;
  return (
    <ToolCallShell {...props}>
      <div className="space-y-1">
        <TypeMeta className="text-muted-foreground">
          {`${matches.length} ${matches.length === 1 ? "match" : "matches"}`}
        </TypeMeta>
        <pre
          data-search-matches="true"
          className={cn(PAYLOAD_BLOCK_CLASS, "bg-muted/55 text-ink")}
        >
          {matches.slice(0, 300).join("\n")}
          {matches.length > 300 ? `\n… ${matches.length - 300} more` : null}
        </pre>
      </div>
    </ToolCallShell>
  );
}

export function FileChangeRenderer(props: ToolRendererProps) {
  const { call } = props;
  // A call whose input is still being written shows the change as it grows.
  const streaming = call.status === "streaming";
  const hunks =
    (call.status === "complete" || streaming) && !call.failure ? editDiffHunks(call.name, call.input) : null;
  const hasDiff = hunks !== null;

  const SMALL_DIFF_THRESHOLD = 16;
  const totalDiffLines = hunks?.reduce((sum, hunk) => sum + hunk.length, 0) ?? 0;
  const isSmallDiff = hasDiff && totalDiffLines <= SMALL_DIFF_THRESHOLD;
  return (
    <ToolCallShell
      {...props}
      defaultExpanded={props.defaultExpanded || isSmallDiff || streaming}
      bodyRendersFailure={!hasDiff && defaultPayloadRendersFailure(call)}
    >
      {hasDiff ? (
        <FollowLatest active={streaming}>
          <EditDiffSnippet toolName={call.name} args={call.input} />
        </FollowLatest>
      ) : (
        <ToolPayload call={call} />
      )}
    </ToolCallShell>
  );
}

/** Keeps the newest line of a change that is still being written in view. */
function FollowLatest({ active, children }: { active: boolean; children: ReactNode }) {
  const box = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const scroller = box.current?.querySelector("pre:last-of-type");
    if (active && scroller) scroller.scrollTop = scroller.scrollHeight;
  });
  return <div ref={box}>{children}</div>;
}

export function TodoRenderer(props: ToolRendererProps) {
  const checklist = recordedPlanChecklist(props.call.input);
  const position = useRecordedPlanPosition(props.call);
  return (
    <ToolCallShell {...props} defaultExpanded={position !== "Previous plan"}>
      {(position === "Latest recorded plan" || position === "Previous plan") && <TypeMeta className="text-muted-foreground">{position}</TypeMeta>}
      {checklist && checklist.length > 0 ? (
        <div className="space-y-1">
          {checklist.map((item, index) => (
            <div
              key={`${item.text}-${index}`}
              className="flex items-start gap-2 text-ui text-ink"
            >
              <span
                aria-hidden
                className={cn(
                  "mt-px font-mono text-muted-foreground",
                  item.done && "text-success-foreground",
                )}
              >
                {item.done ? "☒" : item.status === "in_progress" ? "◉" : "☐"}
              </span>
              <span className={cn("min-w-0", item.done && "text-muted-foreground line-through")}>
                {item.text}
                <span className={cn("ml-2 text-meta text-muted-foreground", (item.status === "pending" || item.status === "completed") && "sr-only")}>
                  {{ pending: "Pending", in_progress: "In progress", completed: "Completed", cancelled: "Canceled", failed: "Failed", unknown: "Status not reported" }[item.status]}
                </span>
              </span>
            </div>
          ))}
        </div>
      ) : checklist !== null ? (
        <TypeMeta className="text-muted-foreground">No steps in this plan.</TypeMeta>
      ) : (
        <ToolPayload call={props.call} />
      )}
    </ToolCallShell>
  );
}

export function MethodRenderer(props: ToolRendererProps) {
  return <ToolCallShell {...props} />;
}

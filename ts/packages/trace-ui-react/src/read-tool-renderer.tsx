"use client";

import { useState } from "react";
import { TypeMeta, Button } from "@uikit/components/ds";
import { cn } from "@uikit/components/utils";
import { type ToolRendererProps } from "./tool-renderer-registry";
import { resultText } from "./tool-payload-format";
import { PAYLOAD_BLOCK_CLASS, PayloadBlock } from "./tool-payload-block";
import { ToolCallShell } from "./tool-call-shell";
import { buildReadDisplayEntries } from "./read-display-entries";
import { publicPayloadText } from "./tool-payload-text";

export function ReadRenderer(props: ToolRendererProps) {
  const { call } = props;
  const [showContent, setShowContent] = useState(false);

  if (call.status === "error") {
    const diagnostic = publicPayloadText(resultText(call.error ?? call.output));
    if (!diagnostic) return <ToolCallShell {...props} />;
    return (
      <ToolCallShell {...props}>
        <PayloadBlock label="Error" text={diagnostic} tone="error" />
      </ToolCallShell>
    );
  }

  const full = publicPayloadText(resultText(call.output));
  if (!full) return <ToolCallShell {...props} />;

  const allLines = full.split("\n");
  const lineCount = allLines.length;

  const offsetArg = typeof call.input?.offset === "number" ? call.input.offset : null;
  const rangeNote = offsetArg !== null ? `lines ${offsetArg + 1}–${offsetArg + lineCount}` : null;

  const summaryParts = [`${lineCount} ${lineCount === 1 ? "line" : "lines"}`, rangeNote].filter(
    Boolean,
  );

  if (!showContent) {
    return (
      <ToolCallShell {...props}>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <TypeMeta className="text-muted-foreground">{summaryParts.join(" · ")}</TypeMeta>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            data-read-view-content="true"
            className="h-7 px-2 text-meta font-normal text-muted-foreground"
            onClick={() => setShowContent(true)}
          >
            View content
          </Button>
        </div>
      </ToolCallShell>
    );
  }

  const displayEntries = buildReadDisplayEntries(allLines);
  const gutter = String(lineCount).length;

  return (
    <ToolCallShell {...props}>
      <div className="space-y-1">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <TypeMeta className="text-muted-foreground">{summaryParts.join(" · ")}</TypeMeta>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            data-read-view-content="true"
            className="h-7 px-2 text-meta font-normal text-muted-foreground"
            onClick={() => setShowContent(false)}
          >
            Collapse content
          </Button>
        </div>
        <pre
          data-read-lines="true"
          className={cn(PAYLOAD_BLOCK_CLASS, "bg-muted/55 text-ink")}
        >
          {displayEntries.map((entry, index) => {
            if (entry.kind === "elision") {
              return (
                <div key={`elision-${index}`} className="py-0.5 text-faint select-none">
                  {entry.note}
                </div>
              );
            }
            return (
              <div key={index} className="flex gap-3">
                <span className="shrink-0 select-none tabular-nums text-faint">
                  {String(entry.lineNum).padStart(gutter, " ")}
                </span>
                <span className="min-w-0">{entry.content}</span>
              </div>
            );
          })}
        </pre>
      </div>
    </ToolCallShell>
  );
}

"use client";

import { useState } from "react";
import { TypeMeta, Button } from "@uikit/components/ds";
import { cn } from "@uikit/components/utils";
import { PAYLOAD_PREVIEW_CHARS } from "./tool-payload-format";

export const PAYLOAD_HEAD_CHARS = Math.round(PAYLOAD_PREVIEW_CHARS * 0.6);

export const PAYLOAD_TAIL_CHARS = PAYLOAD_PREVIEW_CHARS - PAYLOAD_HEAD_CHARS;

export const PAYLOAD_BLOCK_CLASS =
  "max-h-[320px] overflow-auto rounded-control p-3 font-mono text-meta leading-[1.55] whitespace-pre-wrap break-words [overflow-wrap:anywhere]";

export function PayloadBlock({
  label,
  text,
  tone = "neutral",
}: {
  label: string;
  text: string;
  tone?: "neutral" | "error";
}) {
  const [showAll, setShowAll] = useState(false);
  const [copied, setCopied] = useState(false);
  const clipped = text.length > PAYLOAD_PREVIEW_CHARS;
  const elided = text.length - PAYLOAD_PREVIEW_CHARS;
  const shown =
    clipped && !showAll
      ? `${text.slice(0, PAYLOAD_HEAD_CHARS)}\n\n… [${elided} chars elided] …\n\n${text.slice(-PAYLOAD_TAIL_CHARS)}`
      : text;
  return (
    <div>
      <TypeMeta className="mb-1 font-medium uppercase tracking-wider text-muted-foreground">
        {label}
      </TypeMeta>
      <pre
        data-payload-block={label.toLowerCase()}
        className={cn(
          PAYLOAD_BLOCK_CLASS,
          tone === "error"
            ? "bg-destructive/5 text-destructive"
            : "bg-muted/55 text-ink",
        )}
      >
        {shown}
      </pre>
      <div className="mt-1 flex items-center gap-1">
        {clipped && !showAll ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            data-payload-show-all="true"
            className="h-7 px-2 text-meta font-normal text-muted-foreground"
            onClick={() => setShowAll(true)}
          >
            {`Show full content (${elided} chars hidden)`}
          </Button>
        ) : null}
        <Button
          type="button"
          variant="ghost"
          size="sm"
          data-payload-copy="true"
          aria-label={`Copy ${label.toLowerCase()}`}
          className="h-7 px-2 text-meta font-normal text-muted-foreground"
          onClick={() => {
            void navigator.clipboard?.writeText(text).then(
              () => setCopied(true),
              () => setCopied(false),
            );
          }}
        >
          {copied ? "Copied" : "Copy"}
        </Button>
      </div>
    </div>
  );
}

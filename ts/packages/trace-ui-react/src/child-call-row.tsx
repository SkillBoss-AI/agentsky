"use client";

import { useState, type ReactNode } from "react";
import { emptyState, type ToolItem } from "@agent/trace-store";
import { Row, TypeMeta } from "@uikit/components/ds";
import { deriveChildSnapshots } from "./child-snapshots";
import { publicPayloadText } from "./tool-payload-text";

/** A completed invocation is a snapshot observation, not a completed child. */
export function ChildCallRow({ item, action }: { item: ToolItem; action?: ReactNode }) {
  const [open, setOpen] = useState(false);
  const children = deriveChildSnapshots({ ...emptyState(), items: [item] });
  const prompt = typeof item.result?.prompt === "string" ? publicPayloadText(item.result.prompt) : null;
  const stateLabels = [...new Set(children.map(child => child.statusLabel))].join(" · ");
  return <div data-agent-call={item.callId}>
    <Row layout="trace" open={open} onToggle={() => setOpen(value => !value)}
      title={<span className="truncate text-muted-ink">{prompt || "Subagent update"}</span>}
      supporting={<TypeMeta className="block text-muted-ink">{stateLabels || "Status unavailable"}</TypeMeta>}
      action={action}>
      {children.map(child => <div key={child.childId} className="space-y-1 py-1 text-ui text-muted-ink">
        <TypeMeta>{child.statusLabel}</TypeMeta>
        {child.result ? <p className="whitespace-pre-wrap break-words text-ink">{child.result}</p> : null}
        <TypeMeta className="block break-all">Agent ID: {child.name}</TypeMeta>
      </div>)}
    </Row>
  </div>;
}

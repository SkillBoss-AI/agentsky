"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState, type RefObject, type MouseEvent, type ReactNode } from "react";
import { Row, Button, TypeMeta, Card } from "@uikit/components/ds";
import type { ToolRenderStatus } from "./tool-render-call";

export type BackgroundTaskEntry = {
  callId: string;
  childId?: string;
  sourceCallIds?: string[];
  name: string;
  prompt: string;
  status: ToolRenderStatus;
  statusLabel?: string;
  startedAt?: string;
  durationMs?: number;
  result?: string;
  sourceLabel?: string;
  displayRevision?: string;
  identifierLabel?: string;
  identifier?: string;
  waiting?: boolean;
  statusUnconfirmed?: boolean;
};

const running = (entry: BackgroundTaskEntry) => !entry.statusUnconfirmed && (entry.status === "executing" || entry.status === "streaming");

export function BackgroundTasksButton({ count, onClick }: { count: number; onClick: (event: MouseEvent<HTMLButtonElement>) => void }) {
  if (!count) return null;
  return <Button variant="ghost" size="sm" onClick={onClick} className="w-fit justify-start px-0 text-muted-ink">
    {count} running subagent{count === 1 ? "" : "s"}
  </Button>;
}
function label(entry: BackgroundTaskEntry) {
  return entry.statusLabel ?? ({ executing: "Running", streaming: "Starting", complete: "Result received", error: "Failed", settled: "No result recorded" }[entry.status]);
}
function elapsed(entry: BackgroundTaskEntry, now: number) {
  const ms = running(entry) && entry.startedAt ? now - Date.parse(entry.startedAt) : entry.durationMs;
  if (ms === undefined || !Number.isFinite(ms)) return null;
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

function TaskRow({ entry, open, onToggle, now, focus, action, details, identity }: {
  entry: BackgroundTaskEntry; open: boolean; onToggle: () => void; now: number;
  focus: RefObject<string | null>;
  action?: ReactNode; details?: ReactNode; identity?: ReactNode;
}) {
  const row = useRef<HTMLDivElement>(null);
  const detailsId = useId();
  useLayoutEffect(() => {
    const node = row.current;
    if (focus.current === entry.callId) {
      focus.current = null;
      node?.scrollIntoView?.({ block: "nearest" });
      node?.querySelector<HTMLButtonElement>("[data-slot=task-transcript-trigger]")?.focus({ preventScroll: true });
    }
    return () => { if (node?.contains(document.activeElement)) focus.current = entry.callId; };
  }, [entry.callId, focus]);
  const title = entry.prompt.trim() || (entry.childId ? "Background task" : entry.name);
  const duration = elapsed(entry, now);
  return <div ref={row} data-task-id={entry.callId} data-child-thread={entry.childId}>
    <Card variant="panel" tone="subtle" className="space-y-1 px-3 py-2">
      <div className="flex min-w-0 items-start justify-between gap-2">
        <span data-task-title className="line-clamp-2 min-w-0 break-words text-ui text-ink" title={title}>{title}</span>
        {action ? <span className="shrink-0">{action}</span> : null}
      </div>
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <TypeMeta className="inline-flex items-center gap-2 text-muted-ink" data-task-identity>
            {identity ?? <span>{entry.sourceLabel ?? (entry.childId ? "Subagent" : "Delegate")}</span>}
            {duration ? <span className="tabular-nums">{duration}</span> : null}
          </TypeMeta>
          {entry.status !== "complete" || entry.waiting || entry.statusUnconfirmed
            ? <TypeMeta className="text-muted-ink" data-task-status>{label(entry)}</TypeMeta> : null}
        </div>
        <Button variant="link" size="sm" className="h-auto shrink-0 px-0 py-0 text-ui" data-slot="task-transcript-trigger"
          aria-expanded={open} aria-controls={detailsId} onClick={onToggle}>View transcript</Button>
      </div>
      <div id={detailsId} hidden={!open} className="space-y-2 break-words text-ui text-muted-ink">
        {open ? details ?? <>
        {entry.prompt ? <p className="whitespace-pre-wrap">{entry.prompt}</p> : null}
        {entry.result ? <p className="whitespace-pre-wrap text-ink">{entry.result}</p> : null}
        <TypeMeta className="block break-all">{entry.identifierLabel ?? (entry.childId ? "Agent ID" : "Tool call")}: {entry.identifier ?? entry.childId ?? entry.callId}</TypeMeta>
        </> : null}
      </div>
    </Card>
  </div>;
}

/** Shared presentation of recorded work; no execution or trace-deletion authority. */
export function BackgroundTasksPanel({ entries, focusedCallId, renderAction, renderDetails, renderIdentity }: {
  entries: BackgroundTaskEntry[]; focusedCallId?: string | null;
  renderAction?: (entry: BackgroundTaskEntry) => ReactNode;
  renderDetails?: (entry: BackgroundTaskEntry) => ReactNode;
  renderIdentity?: (entry: BackgroundTaskEntry) => ReactNode;
}) {
  const focused = entries.find(entry => entry.callId === focusedCallId || entry.sourceCallIds?.includes(focusedCallId ?? ""));
  const focus = useRef(focused?.callId ?? null);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(focused ? [focused.callId] : []));
  const [finishedOpen, setFinishedOpen] = useState(() =>
    (!!focused && !running(focused) && !focused.waiting && !focused.statusUnconfirmed)
    || (entries.length > 0 && entries.every(entry => !running(entry) && !entry.waiting && !entry.statusUnconfirmed)));
  const [now, setNow] = useState(Date.now);
  const active = entries.filter(running);
  const unconfirmed = entries.filter(entry => entry.statusUnconfirmed);
  const waiting = entries.filter(entry => !running(entry) && entry.waiting && !entry.statusUnconfirmed);
  const finished = entries.filter(entry => !running(entry) && !entry.waiting && !entry.statusUnconfirmed);
  const previousActive = useRef(new Set([...active, ...unconfirmed].map(entry => entry.callId)));
  useLayoutEffect(() => {
    // A task the reader was watching must not vanish when it settles: reveal the
    // history group if the task that just finished was the focused one, or had
    // its details open. Everything else stays collapsed.
    if (finished.some(entry => previousActive.current.has(entry.callId)
      && (expanded.has(entry.callId) || entry.callId === focused?.callId))) setFinishedOpen(true);
    previousActive.current = new Set([...active, ...unconfirmed].map(entry => entry.callId));
  }, [active, unconfirmed, finished, expanded]);
  useEffect(() => {
    if (!active.length) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active.length]);
  const toggle = (id: string) => setExpanded(current => {
    const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next;
  });
  const rows = (items: BackgroundTaskEntry[]) => <div className="space-y-2">
    {items.map(entry => <TaskRow key={entry.callId} entry={entry} open={expanded.has(entry.callId)} onToggle={() => toggle(entry.callId)} now={now} focus={focus} action={renderAction?.(entry)} details={expanded.has(entry.callId) ? renderDetails?.(entry) : null} identity={renderIdentity?.(entry)} />)}
  </div>;
  return <div className="h-full overflow-y-auto p-3" aria-label="Background tasks">
    {active.length ? <section aria-label="Running tasks" className="space-y-2 pb-3">
      <TypeMeta className="block text-muted-ink">Running</TypeMeta>{rows(active)}
    </section> : null}
    {unconfirmed.length ? <section aria-label="Unconfirmed tasks" className="space-y-2 pb-3">
      <TypeMeta className="block text-muted-ink">Status unconfirmed</TypeMeta>{rows(unconfirmed)}
    </section> : null}
    {waiting.length ? <section aria-label="Waiting tasks" className="space-y-2 pb-3">
      <TypeMeta className="block text-muted-ink">Waiting</TypeMeta>{rows(waiting)}
    </section> : null}
    {finished.length ? <Row layout="disclosure" open={finishedOpen} onToggle={() => setFinishedOpen(value => !value)} contentPadding="none"
      title={<TypeMeta>Finished {finished.length}</TypeMeta>}>
      {rows(finished)}
    </Row> : null}
    {!active.length && !unconfirmed.length && !waiting.length && !finished.length ? <TypeMeta className="text-muted-ink">No background tasks</TypeMeta> : null}
  </div>;
}

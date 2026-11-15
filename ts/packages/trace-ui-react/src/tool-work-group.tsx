"use client";

import { Collapsible } from "@base-ui/react/collapsible";
import { Button } from "@uikit/components/ds";
import { Fragment, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { isActivityItem, type ToolItem, type TranscriptItem } from "@agent/trace-store";
import { traceTurnSummary, traceWordingFamily } from "./activity-lines/trace-summary";
import { isRetryOf, retryRunSummary } from "./trace-tool-retry";
import { TranscriptRow } from "./transcript-row";
import { TraceChevron, TraceWorkSteps, traceWorkLogTriggerClass } from "./trace-tool-disclosure";
import { TraceToolIconSlot, traceGroupFamilyIcon } from "./trace-tool-icon";
import type { LucideIcon } from "lucide-react";
import { cn } from "./cn";

const BROWSER_PREFIX = /^browser[_-]/i;

export type TraceCallOptions = {
  defaultExpanded?: boolean;
  onExpandedChange?: (expanded: boolean) => void;
};
export type TraceCallRenderer = (item: ToolItem, options: TraceCallOptions) => ReactNode;
type PresentedCall = {
  name: string;
  rawName: string | undefined;
  status: string;
  input?: Record<string, unknown>;
  failure: unknown | null;
};

export function TraceToolRow({
  item,
  renderCall,
  ...options
}: TraceCallOptions & {
  item: ToolItem;
  renderCall: TraceCallRenderer;
}) {
  return <TranscriptRow marker="none">{renderCall(item, options)}</TranscriptRow>;
}

function SummaryControl({
  open,
  panelIds,
  onToggle,
  summary,
  icon,
}: {
  open: boolean;
  panelIds: string[];
  onToggle: () => void;
  summary: string;
  icon: LucideIcon;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const controlledIds = panelIds.join(" ");
  useLayoutEffect(() => {
    if (open || !trigger.current) return;
    const document = trigger.current.ownerDocument;
    if (
      controlledIds
        .split(" ")
        .some((id) => document.getElementById(id)?.contains(document.activeElement))
    ) {
      trigger.current.focus();
    }
  }, [open, controlledIds]);
  return (
    <TranscriptRow marker="none">
      <div data-folded-turn="true">
        <Button
          ref={trigger}
          variant="ghost"
          className={traceWorkLogTriggerClass}
          data-slot="app-disclosure-trigger"
          aria-expanded={open}
          aria-controls={controlledIds}
          onClick={onToggle}
        >
          <TraceToolIconSlot icon={icon} />
          <span className="min-w-0 flex-1 truncate">{summary}</span>
          <TraceChevron open={open} variant="work-log" />
        </Button>
      </div>
    </TranscriptRow>
  );
}

export function groupToolRuns(
  items: TranscriptItem[],
  isDelegateItem: (item: ToolItem) => boolean,
): Array<TranscriptItem | ToolItem[]> {
  const out: Array<TranscriptItem | ToolItem[]> = [];
  // A fold covers one UNBROKEN run of calls. Any row that renders outside the
  // fold — the person's message, prose, a thought, a delegate's own row —
  // restarts the run, so collapsing can never move an event across a visible
  // row: a turn-wide collector rendered a failure BEFORE the prose that
  // preceded it. Usage receipts draw no transcript row and do not split.
  let run: ToolItem[] = [];
  const flush = () => {
    if (run.length > 0) out.push(run);
    run = [];
  };
  for (const item of items) {
    if (isActivityItem(item) && item.kind === "tool") {
      if (isDelegateItem(item)) {
        flush();
        out.push(item);
        continue;
      }
      run.push(item);
      continue;
    }
    if (isActivityItem(item) && item.kind === "usage") {
      out.push(item);
      continue;
    }
    flush();
    out.push(item);
  }
  flush();
  return out;
}

/**
 * The work log's type step inside a reading transcript.
 *
 * A turn's prose is the reading measure — it is what the agent SAYS. The record
 * of what it DID sits one step down, on the scale the design system keeps for
 * dense surfaces. Sharing the reading step made a one-line shell command as
 * loud as the sentence explaining it, and a turn stacked sixteen of them on a
 * 28px line (chairman, 2026-09-10: “行间距太大”).
 *
 * A dense transcript already sets a dense body and its log inherits it; only a
 * reading column needs this. Nothing else in the log names a step of its own —
 * the folded summary used to name `text-ui` for itself, so a fold read a size
 * smaller than the rows it stood for. `trace` is the step the design system
 * keeps one below the reading body for exactly this log.
 */
export const traceWorkLogClass = "text-trace";

/**
 * The space a card-shaped tool (a question, a secret request) keeps from the
 * rows around it in a transcript.
 *
 * Trace rows sit on the transcript's tight row gap because each is one line of
 * a log. A card is a bordered block the person acts on; on that same gap it sat
 * closer to the prose above and below it than two paragraphs of that prose sit
 * to each other, so it read as wedged into the text. With this margin a card
 * stands a paragraph break plus the row gap away from its neighbours, and two
 * cards in a row are one such distance apart, not two. `trace-card-row` names
 * the row for a host whose neighbouring rows already reserve clearance of
 * their own, so it can drop the margin there instead of stacking it.
 */
export const traceCardRowClass = "trace-card-row my-2.5 first:mt-0 last:mb-0 [&+&]:mt-0";

/** A folded run says what it is: a retry run names its action and its outcome,
 *  any other run counts the work it hides. */
function runSummary(items: ToolItem[], toCall: (item: ToolItem) => PresentedCall): string {
  const retry = retryRunSummary(items.map(toCall));
  if (retry) return retry;
  const settled = items.filter(item => item.done).map(toCall);
  const running = items.filter(item => !item.done).map(toCall);
  return [traceTurnSummary(settled), traceTurnSummary(running, true)].filter(Boolean).join(" · ");
}

export function TraceToolGroup({
  items,
  verbose,
  flat = false,
  toCall,
  renderCall,
}: {
  items: ToolItem[];
  verbose: boolean;
  /** One row per call, with no folded summaries inside: the caller's own line already summarizes them. */
  flat?: boolean;
  toCall: (item: ToolItem) => PresentedCall;
  renderCall: TraceCallRenderer;
}) {
  const panelPrefix = useId();
  const [focusedCall, setFocusedCall] = useState<string | null>(null);
  const [expandedCalls, setExpandedCalls] = useState<ReadonlySet<string>>(() => new Set());
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});
  const segments: ToolItem[][] = [];
  let ordinaryRun: ToolItem[] | null = null;
  let currentRun: ToolItem[] | null = null;
  let previousCall: PresentedCall | null = null;
  for (const item of items) {
    const call = toCall(item);
    // Another go at what just failed belongs with it. Isolating each attempt
    // showed a turn that recovered on its fourth try as three red rows and a
    // success — a product that looks broken while it is working.
    if (currentRun && isRetryOf(previousCall, call)) {
      currentRun.push(item);
      ordinaryRun = null;
    } else if (!item.done) {
      // The call in flight is the turn's live edge and keeps a row of its own,
      // which is what lets the settled calls above it fold WHILE the turn runs.
      // Folding used to wait on the whole turn — one unfinished call held every
      // settled sibling open, so a turn that ran sixteen commands drew sixteen
      // rows for as long as it ran and collapsed them only once it was over,
      // the one moment the log no longer mattered.
      segments.push((currentRun = [item]));
      ordinaryRun = null;
    } else if (call.failure !== null) {
      // A failure nothing retries stays on its own, so its error stays in the
      // timeline rather than folding into a neighbour's summary.
      segments.push((currentRun = [item]));
      ordinaryRun = null;
    } else {
      if (!ordinaryRun) segments.push((ordinaryRun = []));
      ordinaryRun.push(item);
      currentRun = ordinaryRun;
    }
    previousCall = call;
  }
  const presentation = new Map<string, { run: ToolItem[]; folded: boolean; open: boolean }>();
  for (const run of segments) {
    const folded = !flat && run.length > 1 && run.every((item) => item.done);
    const open =
      !folded ||
      run.some((item) => focusedCall === item.key) ||
      (openGroups[run[0]!.key] ?? (verbose || run.some((item) => expandedCalls.has(item.key))));
    for (const item of run) presentation.set(item.key, { run, folded, open });
  }
  const panelId = (key: string) => `${panelPrefix}-${encodeURIComponent(key)}`;
  return (
    <TraceWorkSteps.Provider value={flat}>
    <div className="flex min-w-0 flex-col">
      {items.map((item) => {
        const { run, folded, open } = presentation.get(item.key)!;
        return (
          <Fragment key={item.key}>
            {folded && run[0] === item && (
              <SummaryControl
                open={open}
                onToggle={() => {
                  setFocusedCall(null);
                  setOpenGroups((previous) => {
                    const next = { ...previous };
                    for (const entry of run) next[entry.key] = !open;
                    return next;
                  });
                }}
                panelIds={run.map((entry) => panelId(entry.key))}
                summary={runSummary(run, toCall)}
                icon={traceGroupFamilyIcon(
                  run.map((entry) => {
                    const c = toCall(entry);
                    return BROWSER_PREFIX.test(c.name)
                      ? c.name
                      : traceWordingFamily({ name: c.name, rawName: c.rawName });
                  }),
                )}
              />
            )}
            {/* A closed row leaves the flow entirely. `hidden` on the panel
                alone left its wrapper as a zero-height flex item that still
                claimed the column's gap, so a fold over fourteen calls drew
                fifty-six pixels of nothing between the summary and the next
                visible row. */}
            <Collapsible.Root open={open} className={cn(!open && "hidden")}>
              <Collapsible.Panel
                keepMounted
                id={panelId(item.key)}
                className={cn(
                  folded && "px-2",
                  folded && run.at(-1) === item && "pb-1",
                )}
                inert={!open}
                onFocusCapture={() => setFocusedCall(item.key)}
                onBlurCapture={(event) => {
                  if (!event.currentTarget.contains(event.relatedTarget)) setFocusedCall(null);
                }}
              >
                <TraceToolRow
                  renderCall={renderCall}
                  item={item}
                  defaultExpanded={verbose}
                  onExpandedChange={(expanded) => {
                    if (expanded && !folded) {
                      setOpenGroups((previous) => {
                        const next = { ...previous };
                        for (const entry of run) {
                          if (next[entry.key] === false) delete next[entry.key];
                        }
                        return next;
                      });
                    }
                    setExpandedCalls((previous) => {
                      const next = new Set(previous);
                      if (expanded) next.add(item.key);
                      else next.delete(item.key);
                      return next;
                    });
                  }}
                />
              </Collapsible.Panel>
            </Collapsible.Root>
          </Fragment>
        );
      })}
    </div>
    </TraceWorkSteps.Provider>
  );
}

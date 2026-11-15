import { html, useEffect, useMemo, useRef, useState } from "htm/preact/standalone";
import * as bridge from "./bridge.mjs";
import { Spinner } from "./icons.mjs";
import { formatElapsed, formatSpeed, frameAt, replayPositionAt } from "./replay-model.mjs";
import { layout, withoutAppContext } from "./thread.mjs";
import { loadComparisonReplay } from "./comparison-replay-source.mjs";
import { formatUsd } from "./cost-readout.mjs";
import { t } from "./i18n.mjs";
import { Transcript } from "./transcript.mjs";

const ENDING_WORDS = { finished: "Finished in", stopped: "Stopped after", failed: "Ended after" };
const STILL = "(prefers-reduced-motion: reduce)";

function useClock(totalMs) {
  const [position, setPosition] = useState(0);
  const started = useRef(null);
  useEffect(() => {
    if (!(totalMs > 0)) return undefined;
    if (window.matchMedia(STILL).matches) { setPosition(totalMs); return undefined; }
    let frame = 0;
    started.current = null;
    const tick = (now) => {
      started.current ??= now;
      setPosition(replayPositionAt(started.current, now, totalMs));
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [totalMs]);
  return position;
}

function ReplayColumn({ column, chat }) {
  const rows = useMemo(() => layout(column.items, { running: !column.finished }), [column.items, column.finished]);
  const scroller = useRef(null);
  useEffect(() => { if (scroller.current) scroller.current.scrollTop = scroller.current.scrollHeight; }, [rows.length]);
  return html`
    <section class="replay-column" aria-label=${t("{label} conversation", { label: column.label })}>
      <div class="replay-column-head">
        <h2>${column.label}</h2>
        <span data-replay-status=${column.finished ? column.ending : column.started ? "running" : "waiting"} class=${column.finished && column.ending === "finished" ? "is-done" : ""}>
          ${column.finished ? `${ENDING_WORDS[column.ending]} ${formatElapsed(column.elapsedMs)}` : column.started ? formatElapsed(column.elapsedMs) : t("Waiting")}
        </span>
      </div>
      <div class="replay-transcript" ref=${scroller}>
        ${rows.length ? html`<${Transcript} rows=${rows} agentName=${column.label} chat=${{ ...chat, readOnly: true }} onSend=${() => Promise.resolve(false)} busy=${true} />` : html`<p class="system">${t("This agent has not said anything yet.")}</p>`}
      </div>
      <p class="replay-column-foot">
        <span data-replay-cost title=${t("Recorded model charges received so far; tools and runtime are excluded.")}>
          ${column.costUsd === null ? t("Model cost unavailable") : t("Model cost {amount}", { amount: formatUsd(column.costUsd, { precision: 4 }) })}
        </span>
        <span data-replay-tools>${column.toolCalls} ${column.toolCalls === 1 ? t("tool call") : t("tool calls")}</span>
        ${column.costUndated > 0 ? html`<span data-replay-cost-undated>${t("Charges without a recorded time: {count}", { count: column.costUndated })}</span>` : null}
        ${column.undated > 0 ? html`<span data-replay-undated>${t("{undated} shown with the step before", { undated: column.undated })}</span>` : null}
      </p>
    </section>
  `;
}

function Stage({ timeline, prompt, chat }) {
  const position = useClock(timeline.totalMs);
  const frame = frameAt(timeline, position);
  return html`
    <div class="replay-stage" data-conversation-replay>
      <header class="replay-head">
        <p title=${prompt}>${prompt || t("Agent comparison")}</p>
        <span data-replay-elapsed>${formatElapsed(frame.runElapsedMs)}</span>
        ${timeline.speedup > 1 ? html`<span class="replay-speed" data-replay-speed>${t("{value} speed", { value: formatSpeed(timeline.speedup) })}</span>` : null}
      </header>
      <div class="replay-columns" role="region" aria-label=${t("Agent replay conversations")} tabIndex="0">${frame.columns.map((column) => html`<${ReplayColumn} key=${column.id} column=${column} chat=${chat} />`)}</div>
    </div>
  `;
}

/** A finished two-agent comparison played back on one clock at the speed it is reported at, looping, as the web's Replay shows it: each agent's conversation as it stood, with its elapsed time and how it ended. */
export function ComparisonReplay({ chat, columns }) {
  const [timeline, setTimeline] = useState(undefined);
  const [prompt, setPrompt] = useState("");
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    setTimeline(undefined);
    setFailed(false);
    loadComparisonReplay(columns, { history: bridge.sessions.history, turnReceipts: bridge.transcript.turnReceipts }).then((read) => {
      if (!live) return;
      setPrompt(withoutAppContext(read.prompt) || chat.openerText || chat.title || "");
      setTimeline(read.timeline);
    }, () => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [columns.map((column) => column.sessionId).join(","), attempt]);
  if (failed) return html`<p class="system">${t("Could not load the replay.")} <button type="button" class="ui-button" data-variant="secondary" data-size="sm" onClick=${() => setAttempt((value) => value + 1)}>${t("Try again")}</button></p>`;
  if (timeline === undefined) return html`<p class="system"><${Spinner} /> ${t("Preparing the replay…")}</p>`;
  if (timeline === null) return html`<p class="system">${t("This comparison has no recorded times to replay.")}</p>`;
  return html`<${Stage} timeline=${timeline} prompt=${prompt} chat=${chat} />`;
}

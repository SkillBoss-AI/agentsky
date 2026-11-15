import { isBlindChat } from "./comparison-result-model.mjs";
import { SubscriptionRecoveryNotice, subscriptionReason } from "./subscription-recovery.mjs";
import { Component, html, useCallback, useEffect, useRef, useState } from "htm/preact/standalone";
import * as bridges from "./bridge.mjs";
import { openDockTab } from "./dock.mjs";
import { Icon, Spinner } from "./icons.mjs";
import { AskCard } from "./ask-card.mjs";
import { displayEntry } from "./web-display-map.mjs";
import { Markdown } from "./markdown.mjs";
import { needsYouMessage } from "./web-needs-you.mjs";
import { openPage } from "./pages.mjs";
import { Button, Dialog, Input, LongTextCollapse, StatePanel, Textarea, timeLabel } from "./parts.mjs";
import { ArtifactStrip, MediaTiles, useArtifactList } from "./artifacts.mjs";
import { CreditsNotice } from "./notices.mjs";
import { ComposerNotice } from "./composer-notice.mjs";
import { editFiles } from "./diff-model.mjs";
import { readableToolName } from "./web-reach-wording.mjs";
import { DiffHunk } from "./diff-panel.mjs";
import { goalStopLine, isOutOfCredits } from "./rich-text.mjs";
import { foldRepeats, isOpenAsk, resultText, thoughtSteps, toolFamily, toolSentence, workedFor } from "./thread.mjs";
import { liveLine, stepLine, workDiffStat, workTitle } from "./work-summary.mjs";
import { LocalApprovalCard, useLocalApprovals } from "./local-approvals.mjs";
import * as threadActions from "./thread-actions.mjs";
import { scheduleLabel } from "./settings-schedule.mjs";
import { automationReceipt, hookReceipt, isHookTool, scheduleCard } from "./tool-receipts.mjs";
import { cacheHitText, costReadout, formatElapsed, formatTokens, formatUsd } from "./cost-readout.mjs";
import { Question, SecretRequest } from "./request-cards.mjs";
import { t } from "./i18n.mjs";
import { TurnRunRecord } from "./turn-run.mjs";
import { useVerboseTranscript } from "./verbose-transcript.mjs";
import { isSkyThread } from "./sky-thread.mjs";
import { clearMessageFocus, messageFocusSelector, peekMessageFocus } from "./message-focus.mjs";
import { nextStepButtons } from "./web-next-steps.mjs";

const bridge = bridges.artifacts;
const CONTINUE_AFTER_FAILURE = "Continue.";
const ANSWER_REPLY = /^In response to "[\s\S]*" \[[^\]\n]+\]:\n([\s\S]*)$/;
const EARLIER_ROWS = 40;
const EARLIER_STEP = 4;
const MOST_DRAWN_ROWS = 200;
const FIRST_ROWS_KEPT = 3;
const PREVIEW_CHARS = 2400;
// What the person sent folds past about eight lines; the web transcript uses the same height.
const USER_MESSAGE_FOLD_PX = 216;
const HEAD_CHARS = 1440;
const TAIL_CHARS = 960;
const GLYPHS = {
  up: ["M7 10v12", "M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2a3.13 3.13 0 0 1 3 3.88Z"],
  down: ["M17 14V2", "M9 18.12 10 14H4.17a2 2 0 0 1-1.92-2.56l2.33-8A2 2 0 0 1 6.5 2H20a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-2.76a2 2 0 0 0-1.79 1.11L12 22a3.13 3.13 0 0 1-3-3.88Z"],
  fork: ["M12 15a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM6 3a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM18 3a3 3 0 1 0 0 6 3 3 0 0 0 0-6z", "M18 9v2a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V9M12 12v3"],
  target: ["M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM12 12h.01"],
  check: ["M5 12.5l4.5 4.5L19 7.5"],
  done: ["M20 6 9 17l-5-5"],
  copy: ["M10 8h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H10a2 2 0 0 1-2-2V10a2 2 0 0 1 2-2z", "M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"],
};

function Glyph({ name, filled = false }) {
  return html`<svg class="icon" width="14" height="14" viewBox="0 0 24 24" fill=${filled ? "currentColor" : "none"} stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${GLYPHS[name].map((path) => html`<path d=${path} />`)}</svg>`;
}

function CopyIconButton({ text }) {
  const [copied, setCopied] = useState(false);
  const copy = () => {
    bridge.copy({ text }).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    }, () => {});
  };
  return html`<button type="button" class=${`ui-button ${copied ? "is-done" : ""}`} data-variant="ghost" data-size="icon-sm" data-copy-message aria-label=${copied ? t("Copied") : t("Copy")} data-tooltip=${copied ? t("Copied") : t("Copy")} onClick=${copy}><${Glyph} name=${copied ? "done" : "copy"} /></button>`;
}

/** The line a running turn shows while the agent works: the web's turn indicator. */
/** The running turn's status line; `since` (the person's message) adds how long the turn has run, as the web does. */
export function WorkingLine({ label, since = null }) {
  return html`<div class="line typing" role="status" aria-live="polite"><span class="typing-star" aria-hidden="true"></span><span class="typing-word">${label}…</span>${since ? html` <${WorkTime} from=${since} />` : null}</div>`;
}

function CopyButton({ text, label = t("Copy"), done = t("Copied") }) {
  const [copied, setCopied] = useState(false);
  const copy = (event) => {
    event.preventDefault();
    event.stopPropagation();
    bridge.copy({ text }).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    }, () => {});
  };
  return html`<button type="button" class="ui-button" data-variant="ghost" data-size="sm" onClick=${copy}>${copied ? done : label}</button>`;
}

function Payload({ label, text, error = false }) {
  const [full, setFull] = useState(false);
  const long = text.length > PREVIEW_CHARS;
  const shown = long && !full ? `${text.slice(0, HEAD_CHARS)}

${t("… [{count} chars elided] …", { count: text.length - HEAD_CHARS - TAIL_CHARS })}

${text.slice(-TAIL_CHARS)}` : text;
  return html`
    <div class=${`payload ${error ? "is-error" : ""}`}>
      <div class="payload-head"><span>${label}</span><${CopyButton} text=${text} /></div>
      <pre>${shown}</pre>
      ${long && !full ? html`<button type="button" class="ui-button" data-variant="ghost" data-size="sm" onClick=${() => setFull(true)}>${t("Show full content ({count} chars hidden)", { count: text.length - HEAD_CHARS - TAIL_CHARS })}</button>` : null}
    </div>
  `;
}

/** An edit or write call's changes, parsed and drawn exactly as the Changes panel draws them. */
function editChanges({ step, family }) {
  const files = editFiles(step.name, step.args);
  const shown = files.length ? files : editFiles(family, step.args);
  if (!shown.length) return null;
  return html`${shown.map((file) => html`
    <div class="payload diff" data-diff key=${file.path}>
      <p class="tool-path" title=${file.path}>${file.path}</p>
      ${file.hunks.map((lines, index) => html`<${DiffHunk} key=${index} lines=${lines} index=${index} />`)}
    </div>
  `)}`;
}

const firstOf = (args, keys) => keys.map((key) => args?.[key]).find((value) => typeof value === "string" && value) ?? "";

function inputText(step, family) {
  const command = family === "terminal" ? firstOf(step.args, ["command", "cmd", "script"]) : "";
  return command || (step.args && Object.keys(step.args).length ? JSON.stringify(step.args, null, 2) : "");
}

const MARKS = { ok: ["✓", t("Done")], error: ["✗", t("Failed")], cancelled: ["⊘", t("Cancelled")] };

function Mark({ step, quiet = false }) {
  if (quiet && step.outcome === "ok") return null;
  const mark = MARKS[step.outcome];
  return mark
    ? html`<span class="step-mark" data-outcome=${step.outcome} role="img" aria-label=${t(mark[1])}>${mark[0]}</span>`
    : html`<span class="step-mark" data-outcome="running"><${Spinner} /></span>`;
}

function Ending({ step }) {
  return step.outcome === "error" || step.outcome === "cancelled" ? html`<span class=${`step-ending is-${step.outcome}`} title=${step.failure || undefined}>${step.failure || t(MARKS[step.outcome][1])}</span>` : null;
}

function isRawData(text) {
  if (!/^\s*[{[]/.test(text ?? "")) return false;
  try { JSON.parse(text); return true; } catch { return false; }
}

function ToolInput({ step, family, verbose }) {
  const path = firstOf(step.args, ["file_path", "path", "filePath", "file", "filename"]);
  if (family === "edit" || family === "write") {
    const changes = editChanges({ step, family });
    if (changes) return changes;
  }
  if (family === "read" && path) return html`<p class="tool-path" title=${path}>${path}</p>`;
  if (family === "grep" || family === "glob" || family === "search" || family === "web_search") {
    const pattern = firstOf(step.args, ["pattern", "query", "q", "glob"]);
    const where = firstOf(step.args, ["path", "include", "glob"]);
    if (pattern) return html`<p class="tool-path"><code>${pattern}</code>${where && where !== pattern ? t(" in {where}", { where }) : ""}</p>`;
  }
  const input = inputText(step, family);
  if (!verbose && isRawData(input)) return null;
  return input ? html`<${Payload} label=${family === "terminal" ? t("Command") : t("Input")} text=${input} />` : html`<p class="quiet">${t("No arguments.")}</p>`;
}

const RESULT_LABELS = { terminal: t("Output"), read: t("File"), grep: t("Matches"), glob: t("Files"), search: t("Matches"), web_search: t("Results") };

function HookCall({ step }) {
  const hook = hookReceipt(step);
  const input = inputText(step, "hook");
  const output = resultText(step.result);
  const verbose = useVerboseTranscript();
  return html`
    <details class=${`tool ${hook.failed ? "is-error" : ""}`} data-hook-activity data-hook-state=${hook.state} open=${hook.failed || verbose}>
      <summary><span class="step-name">${t(hook.title)}</span><span class=${`step-state ${hook.failed ? "is-error" : ""}`}>${t(hook.state)}</span>${hook.done ? null : html`<${Spinner} />`}</summary>
      <div class="tool-detail">
        ${hook.feedback.map((line, index) => html`<p class="tool-said" key=${index}>${line}</p>`)}
        <details class="tool-more">
          <summary>${t("Details")}</summary>
          ${input ? html`<${Payload} label=${t("Input")} text=${input} />` : null}
          ${output ? html`<${Payload} label=${hook.failed ? t("Error") : t("Result")} text=${output} error=${hook.failed} />` : null}
        </details>
      </div>
    </details>
  `;
}

function AutomationCall({ step, receipt, readOnly }) {
  const verbose = useVerboseTranscript();
  return html`
    <details class=${`tool ${receipt.failed ? "is-error" : ""}`} data-automation-api data-automation-resource=${receipt.request.resource} open=${receipt.failed || verbose}>
      <summary><span class="step-name">${t(receipt.title)}</span><span class=${`step-state ${receipt.failed ? "is-error" : ""}`}>${t(receipt.state)}</span>${receipt.done ? null : html`<${Spinner} />`}</summary>
      <div class="tool-detail">
        ${receipt.failed ? html`<${StatePanel} kind="error" inline>${receipt.feedback ?? t("The operation failed.")}</${StatePanel}>` : null}
        ${receipt.confirmed && receipt.rows.length === 0 && receipt.request.operation !== "Deleted" ? html`<p class="quiet">${t("No {what} found.", { what: t(receipt.empty) })}</p>` : null}
        ${receipt.confirmed ? receipt.rows.map((pairs, index) => html`
          <dl class="tool-fields" key=${index}>${pairs.map(([label, value]) => html`<div key=${label}><dt>${t(label)}</dt><dd>${value}</dd></div>`)}</dl>
        `) : null}
        ${!receipt.confirmed && !receipt.failed && receipt.done ? html`<p class="quiet">${t("No recognized API result was recorded.")}</p>` : null}
        ${!readOnly && receipt.confirmed && receipt.request.resource === "routines" ? html`<button type="button" class="ui-button" data-variant="secondary" data-size="sm" onClick=${() => openPage("settings", { section: "automations", routine: receipt.request.id ?? null })}>${t("Open automations")}</button>` : null}
      </div>
    </details>
  `;
}

/** One tool call: a sentence for what it did, opening to what it was given and what came back; an edit opens to its diff. A hook run and a call to AgentSky's automations API read as the web reads them. */
const SCREENSHOT_NOTE = /\n?\[(\d+) screenshots?, kept on the Mac that took (?:it|them)\]$/;

function ToolScreenshots({ step, chat, count }) {
  const [images, setImages] = useState(null);
  useEffect(() => {
    let live = true;
    bridges.transcript.toolImages({ sessionId: chat?.local ? null : chat?.sessionId ?? null, chatId: chat?.local ? chat.id : null, callId: step.callId })
      .then((answer) => { if (live) setImages(answer.images); }, () => { if (live) setImages([]); });
    return () => { live = false; };
  }, [step.callId]);
  if (images === null) return html`<p class="quiet"><${Spinner} /></p>`;
  if (images.length === 0) return html`<p class="quiet">${count === 1 ? t("The screenshot stays on the Mac that took it.") : t("The screenshots stay on the Mac that took them.")}</p>`;
  const name = t("Screenshot");
  return html`<${MediaTiles} media=${images.map(({ data, mediaType }) => ({ type: "image", name, mediaType, source: { data, mediaType, name } }))} />`;
}

export function ToolCall({ step, readOnly = false, chat = null }) {
  if (isHookTool(step.name)) return html`<${HookCall} step=${step} />`;
  const receipt = automationReceipt(step);
  if (receipt) return html`<${AutomationCall} step=${step} receipt=${receipt} readOnly=${readOnly} />`;
  const family = toolFamily(step.name, step.args);
  const recorded = resultText(step.result);
  const screenshots = Number(SCREENSHOT_NOTE.exec(recorded)?.[1] ?? 0);
  const output = recorded.replace(SCREENSHOT_NOTE, "");
  const failed = step.outcome === "error";
  const cancelled = step.outcome === "cancelled";
  const verbose = useVerboseTranscript();
  // The person's own open or close outranks Ctrl+O, as on the web.
  const [chosen, setChosen] = useState(null);
  // A file still being written opens, so its content can be watched as it grows.
  const open = chosen ?? (verbose || step.draft !== undefined);
  const shown = useRef(open);
  shown.current = open;
  return html`
    <details class=${`tool ${failed ? "is-error" : cancelled ? "is-cancelled" : ""}`} data-tool=${step.name ?? ""} data-family=${family} data-outcome=${step.outcome ?? "running"} open=${open} onToggle=${(event) => { if (event.currentTarget.open !== shown.current) setChosen(event.currentTarget.open); }}>
      <summary><${Mark} step=${step} quiet /><span class="step-name">${stepLine(step)}</span><${Ending} step=${step} /></summary>
      ${open ? html`<div class="tool-detail">
        ${verbose && step.name ? html`<p class="tool-name">${readableToolName(step.name)}</p>` : null}
        <${ToolInput} step=${step} family=${family} verbose=${verbose} />
        ${step.draft !== undefined ? html`<p class="quiet">${t("Writing…")}</p>`
          : step.outcome === undefined ? html`<p class="quiet">${t("Waiting for a result…")}</p>`
          : output && !failed && !verbose && isRawData(output) ? null
          : output ? html`<${Payload} label=${failed ? t("Error") : t(RESULT_LABELS[family] ?? t("Result"))} text=${output} error=${failed} />`
          : screenshots ? null
          : html`<p class="quiet">${failed ? t("The tool failed without a recorded error.") : t("Finished without a recorded output.")}</p>`}
        ${screenshots ? html`<${ToolScreenshots} step=${step} chat=${chat} count=${screenshots} />` : null}
      </div>` : null}
    </details>
  `;
}

/** A loop of tool calls the agent repeated back to back, as one line that opens to every call. */
function RepeatedCalls({ entry, readOnly, chat }) {
  const verbose = useVerboseTranscript();
  const [open, setOpen] = useState(false);
  const shown = open || verbose;
  return html`
    <details class="tool" data-repeat=${entry.count} data-outcome="done" open=${shown} onToggle=${(event) => setOpen(event.currentTarget.open)}>
      <summary><${Mark} step=${entry.items[0]} /><span class="step-name">${t("{line} · {count} times", { line: entry.line, count: entry.count })}</span></summary>
      ${shown ? html`<div class="tool-detail">${entry.items.map((item) => html`<${ToolCall} key=${item.key} step=${item} readOnly=${readOnly} chat=${chat} />`)}</div>` : null}
    </details>
  `;
}

/** A compact list of tool calls, one line each. */
export function Steps({ steps }) {
  return html`
    <div class="steps">
      ${steps.map((step) => html`
        <div class=${`step ${step.outcome === "error" ? "is-error" : step.outcome === "cancelled" ? "is-cancelled" : ""}`} key=${step.key} data-outcome=${step.outcome ?? "running"}>
          <${Mark} step=${step} />
          <span class="step-name">${toolSentence(step)}</span>
          <${Ending} step=${step} />
        </div>
      `)}
    </div>
  `;
}

function workEnding(tools) {
  const failed = tools.filter((tool) => tool.outcome === "error").length;
  const cancelled = tools.filter((tool) => tool.outcome === "cancelled").length;
  return [failed ? t("{count} failed", { count: failed }) : "", cancelled ? t("{count} cancelled", { count: cancelled }) : ""].filter(Boolean).join(", ");
}

function WorkTime({ from }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const started = from ? new Date(from).getTime() : NaN;
  return Number.isFinite(started) ? html`<span class="work-time">${formatElapsed(now - started)}</span>` : null;
}

const THUMBNAILS_SHOWN = 2;

function WorkThumbnails({ tools, chat }) {
  const sources = tools.filter((tool) => SCREENSHOT_NOTE.test(resultText(tool.result))).slice(-THUMBNAILS_SHOWN);
  const ids = sources.map((tool) => tool.callId).join(" ");
  const [images, setImages] = useState([]);
  useEffect(() => {
    if (!ids) return undefined;
    let live = true;
    Promise.all(sources.map((tool) => bridges.transcript.toolImages({ sessionId: chat?.local ? null : chat?.sessionId ?? null, chatId: chat?.local ? chat.id : null, callId: tool.callId }).then((answer) => answer.images[0] ?? null, () => null)))
      .then((found) => { if (live) setImages(found.filter(Boolean)); });
    return () => { live = false; };
  }, [ids]);
  return images.length ? html`<span class="work-thumbs" aria-hidden="true">${images.map(({ data, mediaType }, index) => html`<img key=${index} alt="" src=${`data:${mediaType};base64,${data}`} />`)}</span>` : null;
}

function WorkDiff({ tools }) {
  const { added, removed } = workDiffStat(tools);
  if (!added && !removed) return null;
  const open = (event) => { event.preventDefault(); openDockTab("code", null); };
  return html`<button type="button" class="work-diff" aria-label=${t("View diff")} onClick=${open}>${added ? html`<span class="diff-added">+${added}</span>` : null}${removed ? html`<span class="diff-removed">−${removed}</span>` : null}</button>`;
}

/**
 * One run of tool calls between the agent's words, as one line that opens to
 * its steps. Finished, the line says what the run did; while it is the newest
 * thing happening, it says what is being done now and for how long, and is the
 * conversation's only working status. Thinking appears only with Ctrl+O.
 */
function Work({ row, active, last, readOnly, chat }) {
  const tools = row.items.filter((item) => item.kind === "tool");
  const verbose = useVerboseTranscript();
  const [chosen, setChosen] = useState(null);
  const approvals = useLocalApprovals();
  const open = chosen ?? verbose;
  const shown = useRef(open);
  shown.current = open;
  if (!tools.length && !verbose) return null;
  const working = tools.length > 0 && !row.stopped && (active || (last && tools.some((tool) => tool.outcome === undefined)));
  const waitingFor = working && chat?.local ? approvals.get(chat.id) : undefined;
  // A finished turn's line says only how long it worked, as Claude Code and Codex do; a step that failed and was retried
  // is in the steps and the answer, not counted in red on the line.
  const tookSeconds = row.settled && row.startedAt && row.endedAt ? (new Date(row.endedAt) - new Date(row.startedAt)) / 1000 : null;
  const ending = row.stopped || working || row.settled ? "" : workEnding(tools);
  const steps = foldRepeats(row.items.filter((item) => item.kind === "tool" || item.kind === "agent" || verbose));
  return html`
    <div class="line">
      <details class=${`work work-folded ${working ? "work-live" : ""}`} data-work-state=${waitingFor !== undefined ? "waiting" : working ? "working" : row.stopped ? "stopped" : ending ? "failed" : "done"} open=${open} onToggle=${(event) => { if (event.currentTarget.open !== shown.current) setChosen(event.currentTarget.open); }}>
        <summary>
          ${waitingFor !== undefined ? html`<span class="row-need-dot" aria-hidden="true"></span>` : working ? html`<span class="typing-star" aria-hidden="true"></span>` : null}
          <span class="step-name" role=${working ? "status" : undefined}>${tools.length ? (waitingFor !== undefined ? t("Waiting for you") : working ? liveLine(tools.at(-1)) : Number.isFinite(tookSeconds) && tookSeconds >= 1 ? workedFor(tookSeconds) : workTitle(tools)) : t("Thought")}</span>
          ${waitingFor !== undefined ? null : working ? html`<${WorkTime} from=${row.startedAt} />` : html`<${WorkDiff} tools=${tools} />`}
          ${row.stopped ? html`<span class="step-state">${t("Stopped")}</span>` : ending ? html`<span class="step-state is-error">${ending}</span>` : null}
          ${working ? null : html`<${WorkThumbnails} tools=${tools} chat=${chat} />`}
        </summary>
        ${open ? html`<div class="work-body">
          ${steps.map((item) => html`
            <div class="work-step" key=${item.key}>
              ${item.kind === "repeat" ? html`<${RepeatedCalls} entry=${item} readOnly=${readOnly} chat=${chat} />`
                : item.kind === "tool" ? html`<${ToolCall} step=${item} readOnly=${readOnly} chat=${chat} />`
                : item.kind === "agent" ? html`<p class="work-said">${item.text}</p>`
                : html`<div class="thought">${thoughtSteps(item.text).map((step, at) => html`<p key=${at}>${step}</p>`)}</div>`}
            </div>
          `)}
        </div>` : null}
      </details>
    </div>
    ${waitingFor !== undefined ? html`<${LocalApprovalCard} chatId=${chat.id} />` : null}
  `;
}

/** The latest turn's plan above the composer: open while it runs, folded to its count once finished, which opens on a press. */
export function PinnedPlan({ plan }) {
  const [opened, setOpened] = useState(false);
  useEffect(() => { if (!plan.collapsed) setOpened(false); }, [plan.collapsed]);
  const open = !plan.collapsed || opened;
  return html`
    <section class=${plan.collapsed ? "plan-card pinned-plan is-collapsed" : "plan-card pinned-plan"} data-plan data-collapsed=${plan.collapsed ? "" : undefined} aria-label=${t("Plan")}>
      ${plan.collapsed ? html`<${Button} variant="ghost" size="sm" class="plan-count" aria-expanded=${opened ? "true" : "false"} onClick=${() => setOpened(!opened)}>
        <${Icon} name="lucide-chevron-right" size=${14} />${t("{done}/{total} done", { done: plan.done, total: plan.total })}
      </${Button}>` : null}
      ${open ? html`<ul class="plan-steps" role="list">
        ${plan.steps.map((step, index) => html`
          <li key=${index} class=${`plan-step is-${step.status}`} data-status=${step.status}>
            <span class="plan-box" aria-hidden="true">${step.done ? html`<${Icon} name="lucide-check" size=${10} stroke=${3} />` : step.status === "in_progress" ? html`<${Spinner} />` : null}</span>
            <span class="plan-text">${step.text}</span>
            ${step.word ? html`<span class="visually-hidden">${step.word}</span>` : null}
          </li>
        `)}
      </ul>` : null}
    </section>
  `;
}

function ScheduleRow({ row, chat }) {
  const card = scheduleCard(row.item);
  const [routine, setRoutine] = useState(null);
  useEffect(() => {
    if (!card.routineId || chat?.readOnly) return undefined;
    let live = true;
    bridges.routines.get({ id: card.routineId }).then((found) => { if (live) setRoutine(found); }, () => {});
    return () => { live = false; };
  }, [card.routineId]);
  const title = routine?.name ?? card.title;
  return html`
    <div class="line">
      <section class="schedule-card" data-schedule-card aria-label=${title}>
        <span class="schedule-card-icon"><${Icon} name="lucide-clock-3" size=${24} /></span>
        <span class="schedule-card-text"><strong>${title}</strong><span class=${card.failed ? "alert" : ""}>${routine ? scheduleLabel(routine) : t(card.subtitle)}</span></span>
        ${card.pending ? html`<${Spinner} />` : null}
        ${chat?.readOnly ? null : html`<button type="button" class="ui-button" data-variant="secondary" data-size="sm" aria-label=${t("Open {name}", { name: title })} onClick=${() => openPage("settings", { section: "automations", routine: routine?.id ?? card.routineId ?? null })}>${t(displayEntry("view.schedules").verb)}</button>`}
      </section>
    </div>
  `;
}

function useFeedback(sessionId) {
  const [state, setState] = useState({ reports: {}, reasons: null });
  const chain = useRef(Promise.resolve());
  useEffect(() => {
    setState({ reports: {}, reasons: null });
    if (!sessionId) return undefined;
    let live = true;
    bridges.transcript.feedback({ sessionId }).then((body) => { if (live) setState({ reports: body.reports ?? {}, reasons: body.reasons ?? null }); }, () => {});
    return () => { live = false; };
  }, [sessionId]);
  const put = (reports, messageId, report) => {
    const next = { ...reports };
    if (report) next[messageId] = report;
    else delete next[messageId];
    return next;
  };
  const save = (messageId, report) => {
    const before = state.reports[messageId] ?? null;
    setState((current) => ({ ...current, reports: put(current.reports, messageId, report) }));
    const written = chain.current.then(() => bridges.transcript.setFeedback({ sessionId, messageId, feedback: report })).then(() => true, () => {
      setState((current) => ({ ...current, reports: put(current.reports, messageId, before) }));
      return false;
    });
    chain.current = written;
    return written;
  };
  return { available: Boolean(sessionId), reports: state.reports, reasons: state.reasons, save };
}

/**
 * One quiet line under a finished reply asking whether the agent did the job, as the web asks it: Yes or No, and the
 * answer can be changed. Draws nothing until the platform says the question is offered for this conversation.
 */
export function CompletionQuestion({ sessionId }) {
  const [loaded, setLoaded] = useState(null);
  const [changing, setChanging] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setLoaded(null);
    let live = true;
    bridges.transcript.completion({ sessionId }).then((body) => { if (live) setLoaded({ answer: typeof body?.didTheJob === "boolean" ? body.didTheJob : null }); }, () => {});
    return () => { live = false; };
  }, [sessionId]);
  if (!loaded) return null;
  const answer = async (didTheJob) => {
    setSaving(true);
    setFailed(false);
    try {
      await bridges.transcript.setCompletion({ sessionId, didTheJob });
      setLoaded({ answer: didTheJob });
      setChanging(false);
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  };
  const asking = loaded.answer === null || changing;
  return html`
    <div class="completion-question quiet" data-completion-question data-completion-answer=${loaded.answer === null ? "none" : loaded.answer ? "yes" : "no"}>
      ${asking ? html`
        <span>${t("Did this do the job?")}</span>
        <button type="button" class="ui-button" data-variant="ghost" data-size="sm" disabled=${saving} data-completion-yes onClick=${() => answer(true)}>${t("Yes")}</button>
        <button type="button" class="ui-button" data-variant="ghost" data-size="sm" disabled=${saving} data-completion-no onClick=${() => answer(false)}>${t("No")}</button>
      ` : html`
        <span>${loaded.answer ? t("You said this did the job.") : t("You said this did not do the job.")}</span>
        <button type="button" class="ui-button" data-variant="ghost" data-size="sm" data-completion-change onClick=${() => setChanging(true)}>${t("Change")}</button>
      `}
      ${failed ? html`<span role="alert">${t("Your answer was not saved. Try again.")}</span>` : null}
    </div>
  `;
}

const PRIVACY_URL = "https://agentsky.dev/privacy";

function FeedbackDialog({ reasons, onSubmit, onClose }) {
  const [picked, setPicked] = useState([]);
  const [details, setDetails] = useState("");
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const submit = async () => {
    if (saving) return;
    setSaving(true);
    setFailed(false);
    if (await onSubmit(picked, details.trim())) onClose();
    else {
      setSaving(false);
      setFailed(true);
    }
  };
  const toggle = (id) => setPicked((current) => (current.includes(id) ? current.filter((entry) => entry !== id) : [...current, id]));
  return html`
    <${Dialog} title=${t("Share feedback")} size="wide" class="feedback-dialog" onClose=${onClose}
      footer=${html`<${Button} class="feedback-submit" disabled=${saving} onClick=${submit}>${saving ? t("Submitting…") : t("Submit")}</${Button}>`}>
      <div data-feedback-dialog>
        <div class="feedback-reasons" role="group" aria-label=${t("Reasons")}>
          ${(reasons ?? []).map((reason) => html`
            <button type="button" key=${reason.id} class=${`feedback-reason ${picked.includes(reason.id) ? "is-picked" : ""}`} aria-pressed=${picked.includes(reason.id)} disabled=${saving} onClick=${() => toggle(reason.id)}>
              <${Icon} name=${picked.includes(reason.id) ? "lucide-check" : "lucide-plus"} size=${12} />${reason.label}
            </button>
          `)}
        </div>
        <${Textarea} class="feedback-note" rows="4" maxlength="2000" value=${details} disabled=${saving} aria-label=${t("Share details (optional)")} placeholder=${t("Share details (optional)")} onInput=${(event) => setDetails(event.target.value)} />
        <p class="feedback-fine">${t("Your feedback can be used to improve AgentSky.")} <button type="button" class="link" onClick=${() => bridges.app.openExternal({ url: PRIVACY_URL })}>${t("Learn more")}</button>.</p>
        ${failed ? html`<${StatePanel} kind="error" inline>${t("Couldn't save your feedback.")}</${StatePanel}>` : null}
      </div>
    </${Dialog}>
  `;
}

function MessageActions({ row, chat, feedback }) {
  const [detail, setDetail] = useState(null);
  const [failed, setFailed] = useState(false);
  const vote = feedback.reports[row.messageId]?.vote ?? null;
  const fork = typeof threadActions.forkFromMessage === "function" ? threadActions.forkFromMessage : null;
  const cast = (next) => {
    setFailed(false);
    if (vote === next) {
      setDetail(null);
      void feedback.save(row.messageId, null).then((saved) => setFailed(!saved));
      return;
    }
    if (next === "down") {
      setDetail(next);
      return;
    }
    void feedback.save(row.messageId, { vote: next, reasons: [], details: "" }).then((saved) => setFailed(!saved));
  };
  const thumb = (kind, label, undo) => html`
    <button type="button" class=${`ui-button ${vote === kind ? "is-on" : ""}`} data-variant="ghost" data-size="icon-sm" data-feedback=${kind} aria-pressed=${vote === kind} aria-label=${vote === kind ? undo : label} data-tooltip=${vote === kind ? undo : label} onClick=${() => cast(kind)}><${Glyph} name=${kind} filled=${vote === kind} /></button>
  `;
  return html`
    <div class=${`message-actions ${row.achieved || detail ? "is-pinned" : ""}`}>
      <${CopyIconButton} text=${row.text} />
      ${feedback.available && row.messageId && vote !== "down" ? thumb("up", t("Good response"), t("Remove good response feedback")) : null}
      ${feedback.available && row.messageId && vote !== "up" ? thumb("down", t("Bad response"), t("Remove bad response feedback")) : null}
      ${fork && !chat?.local && row.messageId ? html`<button type="button" class="ui-button" data-variant="ghost" data-size="icon-sm" data-fork-from=${row.messageId} aria-label=${t("Continue from here")} data-tooltip=${t("Continue from here")} onClick=${() => fork(chat, row.messageId)}><${Glyph} name="fork" /></button>` : null}
      ${row.at ? html`<time>${timeLabel(row.at)}</time>` : null}
      ${row.achieved ? html`<span class="goal-achieved" data-goal-achieved><${Glyph} name="check" />${row.achieved}</span>` : null}
      ${failed ? html`<${StatePanel} kind="error" inline>${t("Couldn't save your feedback.")}</${StatePanel}>` : null}
    </div>
    ${detail ? html`<${FeedbackDialog} key=${detail} reasons=${feedback.reasons?.[detail]} onClose=${() => setDetail(null)} onSubmit=${(reasons, details) => feedback.save(row.messageId, { vote: detail, reasons, details })} />` : null}
  `;
}

function AgentMessage({ row, chat, feedback }) {
  const needsYou = needsYouMessage(row.text);
  const files = useArtifactList(chat?.id);
  return html`
    <article class="message message-agent" data-message-key=${row.key} aria-label=${t("Agent reply")} tabIndex="0">
      ${needsYou ? html`<${AskCard} icon="lucide-hand" title=${needsYou.label} data-needs-you="true"><div class="needs-you-body"><${Markdown} text=${needsYou.body} /></div></${AskCard}>`
        : row.text ? html`<div class="line"><div class="bubble"><${Markdown} text=${row.text} files=${files} /></div></div>` : null}
      <${MediaTiles} media=${row.media} />
      ${row.text && !row.narration ? html`<${MessageActions} row=${row} chat=${chat} feedback=${feedback} />` : null}
    </article>
  `;
}

function AnnotationChip({ comments }) {
  const items = comments.some((comment) => comment.targets.length > 1) ? comments.reduce((count, comment) => count + comment.targets.length, 0) : 0;
  const label = `${comments.length === 1 ? t("{count} annotation", { count: comments.length }) : t("{count} annotations", { count: comments.length })}${items ? ` · ${t("{count} selected items", { count: items })}` : ""}`;
  return html`
    <details class="annotation-sent" data-annotation-record>
      <summary aria-label=${label}><${Icon} name="chat" size=${13} />${label}</summary>
      <ol class="annotation-sent-list" aria-label=${t("Annotations")}>
        ${comments.map((comment, index) => html`
          <li key=${index}>
            ${comment.targets.length ? html`<span class="annotation-sent-target">${comment.targets.length > 1 ? t("{count} selected items: {targets}", { count: comment.targets.length, targets: comment.targets.join(", ") }) : comment.targets[0]}</span>` : null}
            <p>${comment.text}</p>
          </li>
        `)}
      </ol>
    </details>
  `;
}

function Row({ row, agentName, chat, onSend, busy, feedback, active, last, onResend, onRetry, subscriptionBlocked, onSubscriptionResolved, subscriptionRunning }) {
  if (row.kind === "time") return null;
  if (row.kind === "import-origin") return html`<p class="import-origin" data-import-origin role="note">${t("Continued from an imported conversation")}</p>`;
  if (row.kind === "user") {
    const answer = ANSWER_REPLY.exec(row.text ?? "")?.[1] ?? null;
    return html`
      <div class="message message-me" data-message-key=${row.key}>
        ${row.actor && (row.text || row.media?.length || row.annotations) ? html`<p class="actor" data-turn-actor>${row.actor}</p>` : null}
        ${row.annotations ? html`<${AnnotationChip} comments=${row.annotations} />` : null}
        <${MediaTiles} media=${row.media} mine />
        ${row.text ? html`<div class="line line-me"><div class="bubble bubble-me"><${LongTextCollapse} collapsedHeight=${USER_MESSAGE_FOLD_PX}>${answer ?? row.text}</${LongTextCollapse}></div></div>` : null}
        ${answer !== null ? html`<p class="sent-as-goal" data-sent-as-answer><${Icon} name="lucide-circle-help" size=${14} />${t("Sent as answer")}</p>` : null}
        ${row.run ? html`<${TurnRunRecord} run=${row.run} chat=${chat} actor=${row.actor ?? null} tookMs=${row.tookMs ?? null} />` : null}
      </div>
    `;
  }
  if (row.kind === "goal-objective") {
    return html`
      <div class="message message-me">
        <div class="line line-me"><div class="bubble bubble-me" data-goal-objective><${LongTextCollapse} collapsedHeight=${USER_MESSAGE_FOLD_PX}>${row.text}</${LongTextCollapse}></div></div>
        <p class="sent-as-goal" data-sent-as-goal><${Glyph} name="target" />${t("Sent as goal")}</p>
      </div>
    `;
  }
  if (row.kind === "goal-stop") return html`<p class="system goal-mark" data-goal-stop>${goalStopLine(row.stopReason)}</p>`;
  if (row.kind === "run-heading") return html`<p class="run-heading" data-run-heading=${row.runId}>${row.text}</p>`;
  if (row.kind === "platform-notice") return html`<p class="platform-notice" data-platform-notice>${row.text}</p>`;
  if (row.kind === "agent") return html`<${AgentMessage} row=${row} chat=${chat} feedback=${feedback} />`;
  if (row.kind === "work") return html`<${Work} row=${row} active=${active} last=${last} readOnly=${chat?.readOnly === true} chat=${chat} />`;
  if (row.kind === "schedule") return html`<${ScheduleRow} row=${row} chat=${chat} />`;
  if (row.kind === "question") return html`<${Question} row=${row} chat=${chat} onSend=${onSend} busy=${busy} />`;
  if (row.kind === "secret") return html`<${SecretRequest} row=${row} chat=${chat} onSend=${onSend} busy=${busy} />`;
  if (row.kind === "artifacts") return html`<${ArtifactStrip} items=${row.items} />`;
  if (row.kind === "error") {
    if (subscriptionBlocked) return html`<${SubscriptionRecoveryNotice} key=${`${chat.sessionId}:${row.key}`} sessionId=${chat.sessionId} reason=${row.code} failureKey=${row.key} onResolved=${onSubscriptionResolved} running=${subscriptionRunning} />`;
    if (isOutOfCredits(row.code)) {
      return html`<div class="line"><${CreditsNotice} note=${t("The agent stopped because the account ran out of credit.")} onResend=${onResend} /></div>`;
    }
    return html`<div class="line" data-turn-failure=${row.code ?? ""}><${ComposerNotice} tone="danger" mark="lucide-circle-alert" title=${t("The agent stopped")} words=${row.text}
      action=${onRetry ? { label: t("Try again"), run: onRetry } : null} /></div>`;
  }
  if (row.kind === "note" && row.text === "Stopped") return html`<div class="line"><p class="work-stopped" data-turn-outcome="stopped">${row.text}</p></div>`;
  return html`<p class="system">${row.text}</p>`;
}

function sameValue(a, b, depth) {
  if (a === b) return true;
  if (depth === 0 || !a || !b || typeof a !== "object" || typeof b !== "object" || Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => sameValue(a[key], b[key], depth - 1));
}

const ROW_DEPTH = 3;
const SAME_BY_VALUE = new Set(["row", "feedback", "onSubscriptionResolved", "onSend"]);

/** Keeps a row's drawn output while nothing it shows has changed, so a keystroke or a streamed event redraws only the rows it touches. */
class SettledRow extends Component {
  shouldComponentUpdate(next) {
    const now = this.props;
    if (!sameValue(now.row, next.row, ROW_DEPTH)) return true;
    if (now.feedback.reports !== next.feedback.reports || now.feedback.reasons !== next.feedback.reasons) return true;
    return Object.keys(next).some((key) => !SAME_BY_VALUE.has(key) && now[key] !== next[key]);
  }

  render(props) {
    return html`<${Row} ...${props} />`;
  }
}

/**
 * The rows a conversation draws: the newest `EARLIER_ROWS` when it opens, and
 * `EARLIER_STEP` more each time the person asks for earlier ones, so a long
 * chat paints as fast as a short one. Asked for more once every row is drawn,
 * it waits for older rows to arrive above the first and draws the newest
 * `EARLIER_STEP` of them. Rows that arrive afterwards always draw, but while
 * the person stays at the latest (`atLatest`), the oldest fall away past
 * `MOST_DRAWN_ROWS`, so a long stream does not grow the page without bound.
 * `topKey` reopens at the row the person last read from.
 * `key` names the conversation; null while its history is still loading.
 */
function rowsAbove(rows, first) {
  for (const [offset, key] of first.entries()) {
    const at = rows.findIndex((row) => row.key === key);
    if (at >= 0) return at - offset;
  }
  return -1;
}

export function useEarlierRows(rows, key, { topKey = null, atLatest = false } = {}) {
  const held = useRef({ key: null, hidden: 0 });
  const [, redraw] = useState(0);
  if (key !== null && held.current.key !== key) {
    const top = topKey === null ? -1 : rows.findIndex((row) => row.key === topKey);
    held.current = { key, hidden: top >= 0 ? top : Math.max(0, rows.length - EARLIER_ROWS) };
  }
  const prepended = held.current.key === key && held.current.above ? rowsAbove(rows, held.current.above) : -1;
  if (prepended > 0) held.current = { key, hidden: Math.max(0, prepended - EARLIER_STEP) };
  if (atLatest && held.current.key === key && rows.length - held.current.hidden > MOST_DRAWN_ROWS) held.current = { key, hidden: rows.length - EARLIER_ROWS };
  const hidden = key !== null && held.current.key === key ? Math.min(held.current.hidden, rows.length) : 0;
  const showEarlier = () => {
    held.current = hidden ? { key, hidden: Math.max(0, hidden - EARLIER_STEP) } : { key, hidden: 0, above: rows.slice(0, FIRST_ROWS_KEPT).map((row) => row.key) };
    redraw((count) => count + 1);
  };
  const reveal = (rowKey) => {
    const index = rows.findIndex((row) => row.key === rowKey);
    if (index < 0 || index >= hidden) return;
    held.current = { key, hidden: index };
    redraw((count) => count + 1);
  };
  return { shown: hidden ? rows.slice(hidden) : rows, hidden, showEarlier, reveal };
}

/** The key of the reply whose next steps are offered: the last agent reply of a finished turn, with nothing the person sent after it. */
export function nextStepRowKey(rows, { running = false, busy = false } = {}) {
  if (running || busy) return null;
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    const row = rows[index];
    if (row.kind === "user" || row.kind === "goal-objective" || row.kind === "error" || row.kind === "note" || row.kind === "question" || row.kind === "secret") return null;
    if (row.kind === "agent") return row.last && row.text ? row.key : null;
  }
  return null;
}

/** The next steps a finished reply ends with, as one or two small buttons under it: a click sends the suggestion, or opens a new chat with it in the composer. */
export function NextSteps({ text, onSend, onNewChat }) {
  const [used, setUsed] = useState(false);
  const buttons = nextStepButtons(text ?? "").filter((button) => button.kind === "send" || onNewChat);
  if (used || !buttons.length) return null;
  return html`
    <div class="next-steps" data-next-steps role="group" aria-label=${t("Suggested next steps")}>
      ${buttons.map((button) => button.kind === "send"
        ? html`<${Button} key=${`send:${button.message}`} variant="secondary" size="sm" data-next-step="send" title=${button.message} onClick=${() => { setUsed(true); void Promise.resolve(onSend(button.message, {})).catch(() => {}); }}><span class="next-step-label">${button.label}</span></${Button}>`
        : html`<${Button} key=${`new:${button.message}`} variant="secondary" size="sm" data-next-step="new-chat" title=${t("Start a new chat with “{message}”", { message: button.message })} onClick=${() => onNewChat(button.message)}>${t("New chat")}</${Button}>`)}
    </div>
  `;
}

/** The rows of a conversation, as `layout` in thread.mjs arranged them. */
/** Scrolls to and briefly marks the message a search hit named, once its row is drawn; renders nothing. */
function RevealSearchedMessage({ chatId, rowCount }) {
  useEffect(() => {
    const messageId = peekMessageFocus(chatId);
    if (!messageId) return undefined;
    const row = document.querySelector(messageFocusSelector(messageId));
    if (!row) return undefined; // Its page of history is not drawn yet; the next row count tries again.
    clearMessageFocus();
    row.scrollIntoView({ block: "center" });
    row.classList.add("message-found");
    const timer = setTimeout(() => row.classList.remove("message-found"), 2400);
    return () => clearTimeout(timer);
  }, [chatId, rowCount]);
  return null;
}

export function Transcript({ rows, agentName, chat, onSend, busy, running = false, onNewChat = null }) {
  const feedback = useFeedback(chat?.sessionId ?? null);
  const [subscriptionResolved, setSubscriptionResolved] = useState(new Set());
  let subscriptionKey = null;
  for (const row of rows) {
    if (row.kind === "user") subscriptionKey = null;
    else if (row.kind === "error") subscriptionKey = subscriptionReason(row.code) ? row.key : null;
  }
  const recoveryAllowed = chat?.sessionId && !chat.local && !chat.readOnly && !isBlindChat(chat);
  const retrying = useRef(false);
  // A retry belongs to the current blocked turn, never to an older error row.
  let text = null;
  let blockedKey = null;
  let failedKey = null;
  for (const row of rows) {
    if (row.kind === "user") {
      text = row.text?.trim() ? row.text : null;
      blockedKey = null;
      failedKey = null;
    } else if (row.kind === "agent") {
      blockedKey = null;
      failedKey = null;
    } else if (row.kind === "error") {
      blockedKey = isOutOfCredits(row.code) && text ? row.key : null;
      failedKey = !isOutOfCredits(row.code) && !subscriptionReason(row.code) ? row.key : null;
    }
  }
  const resend = !busy && !running && onSend && blockedKey ? async () => {
    if (retrying.current) return;
    retrying.current = true;
    try { return await onSend(text, {}); }
    catch { return false; } // The send path already records the actionable refusal.
    finally { retrying.current = false; }
  } : null;
  const retry = recoveryAllowed && !busy && !running && onSend && failedKey ? async () => {
    if (retrying.current) return;
    retrying.current = true;
    try { return await onSend(CONTINUE_AFTER_FAILURE, {}); }
    catch { return false; }
    finally { retrying.current = false; }
  } : null;
  const shown = rows.filter((row) => !subscriptionResolved.has(`${chat?.sessionId}:${row.key}`)
    && !(recoveryAllowed && row.kind === "error" && subscriptionReason(row.code) && row.key !== subscriptionKey));
  const sender = useRef(onSend);
  sender.current = onSend;
  const send = useCallback((...values) => sender.current(...values), []);
  const askCompletion = recoveryAllowed && !running && !busy && shown.some((row) => row.kind === "agent") && !shown.some(isOpenAsk) && !isSkyThread(chat?.id);
  const nextStepKey = chat && !chat.readOnly && onSend ? nextStepRowKey(shown, { running, busy }) : null;
  const nextStepRow = nextStepKey ? shown.find((row) => row.key === nextStepKey) : null;
  return [
    ...shown.flatMap((row, index) => [html`<${SettledRow} key=${row.key} row=${row} agentName=${agentName} chat=${chat} onSend=${send} busy=${busy} feedback=${feedback} active=${running && index === shown.length - 1} last=${index === shown.length - 1} subscriptionBlocked=${recoveryAllowed && row.key === subscriptionKey} subscriptionRunning=${running || busy} onSubscriptionResolved=${() => setSubscriptionResolved((known) => new Set([...known, `${chat?.sessionId}:${row.key}`]))} onResend=${row.key === blockedKey ? resend : null} onRetry=${row.key === failedKey ? retry : null} />`,
      ...(row === nextStepRow ? [html`<${NextSteps} key=${`next-steps:${row.key}`} text=${row.text} onSend=${send} onNewChat=${onNewChat} />`] : [])]),
    ...(askCompletion ? [html`<${CompletionQuestion} key="completion-question" sessionId=${chat.sessionId} />`] : []),
    html`<${RevealSearchedMessage} key="reveal-searched-message" chatId=${chat?.id} rowCount=${shown.length} />`,
  ];
}

function CostLine({ label, value, quiet = false, strong = false }) {
  return html`<span class=${`cost-line ${quiet ? "is-quiet" : ""} ${strong ? "is-strong" : ""}`}><span>${label}</span><span>${value}</span></span>`;
}

function CostBreakdown({ totals, readout, sessionId }) {
  const costs = totals.tokenCostsUsd;
  const tokenRows = [
    [t("Input"), totals.tokens.input, costs?.input],
    [t("Cached input"), totals.tokens.cachedInput, costs?.cachedInput],
    [t("Output"), totals.tokens.output, costs?.output],
    [t("Saved for reuse"), totals.tokens.cacheCreation, costs?.cacheCreation],
  ];
  const tokenTotal = totals.tokens.input + totals.tokens.output;
  const cacheHit = cacheHitText(totals.tokens);
  const { showCost, covered } = readout;
  return html`
    <div class="cost-breakdown">
      ${readout.showCost && totals.budget ? html`
        <section class="cost-section">
          <h3><span>${t("Chat budget")}</span>${totals.budget.reached ? html`<span>${t("Paused")}</span>` : null}</h3>
          <${CostLine} label=${t("Budget amount")} value=${formatUsd(totals.budget.limitUsd)} />
          <${CostLine} strong label=${t("Billed so far")} value=${totals.budget.billedUsd == null ? t("Unavailable") : formatUsd(totals.budget.billedUsd)} />
          <p class="cost-note">${totals.budget.reached ? t("New calls are paused. Calls already running may exceed the budget.") : t("New calls stop after the budget is reached. Calls already running may exceed it.")}</p>
        </section>
      ` : null}
      ${showCost ? html`
        <section class="cost-section">
          <h3><span>${t("Cost")}</span></h3>
          ${covered ? html`
            <${CostLine} label=${t("Model · API equivalent")} value=${totals.modelListUsd == null ? t("Unavailable") : formatUsd(totals.modelListUsd)} />
            <${CostLine} quiet label=${t("Covered by your subscription")} value=${totals.modelListUsd == null ? t("Unavailable") : `−${formatUsd(Math.max(0, totals.modelListUsd - totals.modelUsd))}`} />
          ` : html`<${CostLine} label=${t("Model")} value=${formatUsd(totals.modelUsd)} />`}
          <${CostLine} label=${t("Tools")} value=${formatUsd(totals.toolsUsd)} />
          <${CostLine} label=${t("Apps")} value=${formatUsd(totals.connectorsUsd)} />
          <${CostLine} label=${t("Cloud compute")} value=${formatUsd(totals.runtimeUsd)} />
          <${CostLine} strong label=${covered ? t("You pay") : t("Total")} value=${formatUsd(totals.billedUsd)} />
        </section>
      ` : null}
      <section class="cost-section">
        <h3><span>${t("Tokens")}</span>${tokenTotal > 0 ? html`<span>${t("{tokens} total", { tokens: formatTokens(tokenTotal) })}</span>` : null}</h3>
        <table aria-label=${t("Token breakdown")}>
          <tbody>
            ${tokenRows.map(([label, value, cost]) => html`
              <tr key=${label}><th scope="row">${label}</th><td>${value.toLocaleString()}</td>${showCost ? html`<td class="cost-usd">${cost == null ? "—" : formatUsd(cost)}</td>` : null}</tr>
            `)}
          </tbody>
        </table>
        ${cacheHit ? html`<${CostLine} quiet label=${t("Cache hit")} value=${cacheHit} />` : null}
        ${showCost && !costs ? html`<p class="cost-note">${t("Per-type costs were not recorded for all calls.")}</p>` : null}
      </section>
      <section class="cost-section">
        <h3><span>${t("Time")}</span></h3>
        <${CostLine} label=${t("Duration")} value=${totals.durationMs !== null ? formatElapsed(totals.durationMs) : totals.turns > 0 ? t("Unavailable") : "—"} />
        <${CostLine} label=${totals.turns === 1 ? t("Turn") : t("Turns")} value=${String(totals.turns)} />
      </section>
      <button type="button" class="link cost-usage" onClick=${() => bridges.transcript.openUsage({ sessionId }).catch(() => {})}>${t("View usage →")}</button>
    </div>
  `;
}

/** The session's cost in the conversation's toolbar, as the web's column header shows it: the price, opening to what it was spent on and how long it took. */
/**
 * A session's per-turn usage receipts (`[{ at, durationMs }]`), read when the
 * session is opened and again each time it stops working, for the "Worked
 * for …" label on each turn.
 */
export function useTurnReceipts(sessionId, working) {
  const [receipts, setReceipts] = useState({ sessionId: null, list: [] });
  useEffect(() => {
    if (!sessionId || working) return undefined;
    let live = true;
    bridges.transcript.turnReceipts({ sessionId }).then((list) => { if (live) setReceipts({ sessionId, list }); }, () => {});
    return () => { live = false; };
  }, [sessionId, working]);
  return receipts.sessionId === sessionId ? receipts.list : [];
}

export function SessionCost({ sessionId, working = false, activeMs = null, hidden = false }) {
  const [read, setTotals] = useState(null);
  const totals = read && activeMs !== null ? { ...read, durationMs: activeMs } : read;
  const [open, setOpen] = useState(false);
  const anchor = useRef(null);
  useEffect(() => {
    setTotals(null);
    if (!sessionId) return undefined;
    let live = true;
    const read = () => bridges.transcript.sessionCost({ sessionId }).then((next) => { if (live) setTotals(next); }, () => {});
    read();
    const timer = working ? setInterval(read, 15000) : null;
    return () => {
      live = false;
      if (timer) clearInterval(timer);
    };
  }, [sessionId, working]);
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (event) => { if (!anchor.current?.contains(event.target)) setOpen(false); };
    const onKey = (event) => { if (event.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  const readout = costReadout(totals, working, { hidden });
  if (!readout) return null;
  const price = !hidden && totals.budget?.reached ? t("Paused · {price}", { price: readout.price }) : readout.price;
  return html`
    <span class="session-cost" ref=${anchor}>
      <button type="button" class="ui-button session-cost-button" data-variant="ghost" data-size="sm" data-session-cost aria-expanded=${open} aria-label=${`${!hidden && totals.budget?.reached ? t("Paused. ") : ""}${readout.label} ${readout.value}${readout.hint ? ` — ${readout.hint}` : ""}${t(". Show details")}`} onClick=${() => setOpen(!open)}>
        <${Icon} name="lucide-receipt" size=${16} /><span aria-hidden="true" data-session-cost-price>${price}</span>
      </button>
      ${open ? html`
        <div class="popover is-end session-cost-popover" role="dialog" aria-label=${t("Chat cost")}>
          <div class="session-cost-summary"><span>${readout.label}</span><strong>${readout.price}</strong>${readout.hint && readout.showHint ? html`<p>${readout.hint}</p>` : null}</div>
          <${CostBreakdown} totals=${totals} readout=${readout} sessionId=${sessionId} />
        </div>
      ` : null}
    </span>
  `;
}

import { ContextReader } from "./context-reader.mjs";
import { isBlindChat } from "./comparison-result-model.mjs";
import { html, useEffect, useLayoutEffect, useMemo, useRef, useState } from "htm/preact/standalone";
import * as bridge from "./bridge.mjs";
import { registerDockTab } from "./dock.mjs";
import { Icon, Spinner } from "./icons.mjs";
import { openDocument } from "./artifacts.mjs";
import { openPage } from "./pages.mjs";
import { EngineMark } from "./engine-mark.mjs";
import { formatUsd } from "./cost-readout.mjs";
import { emptyThread, layout, mergeHistory } from "./thread.mjs";
import { Transcript } from "./transcript.mjs";
import { copyText } from "./notices.mjs";
import { StatePanel, Tabs } from "./parts.mjs";
import { backgroundTasks, formatDuration, helperStoppable, helperTasks, pdfEntries, sessionSnippets } from "./panel-tools-model.mjs";
import { t } from "./i18n.mjs";

const STATUS_WORDS = { running: "Running", done: "Result received", failed: "Failed", stopped: "Stopped" };
/** The task dot colours only running and done; a task that waits or failed says so in its words, as no colour carries
 *  attention. */
const TASK_DOT_STATES = new Set(["running", "done"]);
const HELPERS_LIVE_MS = 5000;
const HELPERS_IDLE_MS = 15000;

function useAuthRevision(invalidate) {
  const epoch = useRef(0);
  const callback = useRef(invalidate); callback.current = invalidate;
  const [account, setAccount] = useState({ revision: 0, allowed: true });
  useLayoutEffect(() => bridge.on("auth:changed", (auth) => {
    epoch.current += 1;
    callback.current();
    setAccount((current) => ({ revision: current.revision + 1, allowed: auth.signedIn !== false }));
  }), []);
  return { ...account, epoch };
}

/**
 * The helpers the open chat's session hired, kept as fresh as the web keeps
 * them: read when the chat opens, every 5 s while the chat or a helper is
 * working, every 15 s while a helper is still around, and again when the
 * window comes back into view. Null until a helper exists.
 */
export function useTaskHelpers(chat, working) {
  const [mirror, setMirror] = useState(null);
  const [loaded, setLoaded] = useState(null);
  const scope = useAuthRevision(() => { setMirror(null); setLoaded(null); });
  useEffect(() => {
    if (!chat?.local || !scope.allowed) return undefined;
    let alive = true, revision = 0;
    const epoch = scope.epoch.current;
    const read = () => {
      if (!alive || epoch !== scope.epoch.current) return Promise.resolve();
      const request = ++revision;
      return bridge.localSync.thread({ chatId: chat.id }).then((next) => {
        if (alive && epoch === scope.epoch.current && request === revision) setMirror({ chatId: chat.id, sessionId: next?.sessionId ?? null, scopeRevision: scope.revision, revision });
      }, () => { if (alive && epoch === scope.epoch.current && request === revision) setMirror(null); });
    };
    void read();
    const stop = bridge.on("localSync:changed", read);
    return () => { alive = false; stop(); };
  }, [chat?.id, chat?.local, scope.revision, scope.allowed]);
  const sessionId = chat?.local ? (mirror?.chatId === chat.id && mirror.scopeRevision === scope.revision ? mirror.sessionId : null) : chat?.sessionId ?? null;
  const data = loaded?.sessionId === sessionId && loaded.scopeRevision === scope.revision ? loaded.data : null;
  const live = working || Boolean(data?.helpers.some((helper) => helper.state === "working"));
  const retained = Boolean(data?.helpers.some((helper) => helper.state !== "stopped"));
  useEffect(() => {
    if (!sessionId || !scope.allowed) return undefined;
    const epoch = scope.epoch.current;
    let alive = true;
    let timer = null;
    let inFlight = false;
    const load = async () => {
      if (inFlight || !alive || epoch !== scope.epoch.current) return;
      inFlight = true;
      try {
        if (document.visibilityState === "hidden") return;
        const next = await bridge.threads.helpers({ sessionId });
        if (alive && epoch === scope.epoch.current && Array.isArray(next?.helpers)) setLoaded({ sessionId, data: next, scopeRevision: scope.revision });
      } catch {
        // Keep the last read through a passing failure.
      } finally {
        inFlight = false;
        if (alive && epoch === scope.epoch.current && (live || retained)) timer = setTimeout(load, live ? HELPERS_LIVE_MS : HELPERS_IDLE_MS);
      }
    };
    const resume = () => { if (document.visibilityState !== "hidden") { clearTimeout(timer); void load(); } };
    void load();
    document.addEventListener("visibilitychange", resume);
    return () => { alive = false; clearTimeout(timer); document.removeEventListener("visibilitychange", resume); };
  }, [sessionId, live, retained, scope.revision, scope.allowed, mirror?.revision]);
  return sessionId && data && (data.helpers.length > 0 || data.traces?.length) ? data : null;
}

function HelperTranscript({ chat, task, agentName }) {
  const [read, setRead] = useState({ rows: null, failed: false });
  const [attempt, setAttempt] = useState(0);
  const scope = useAuthRevision(() => setRead({ rows: null, failed: false }));
  const running = task.status === "running";
  useEffect(() => {
    if (!scope.allowed) return undefined;
    const epoch = scope.epoch.current;
    let alive = true;
    let timer = null;
    const load = () => {
      if (!alive || epoch !== scope.epoch.current) return Promise.resolve();
      return bridge.sessions.history({ id: task.id }).then(({ events, session }) => {
        if (!alive || epoch !== scope.epoch.current) return;
        const merged = mergeHistory(emptyThread(), events, session);
        setRead({ rows: layout(merged.items, { running: merged.status === "running" }), failed: false });
      }, () => { if (alive && epoch === scope.epoch.current) setRead((current) => ({ ...current, failed: true })); }).finally(() => {
        if (alive && epoch === scope.epoch.current && running) timer = setTimeout(load, HELPERS_LIVE_MS);
      });
    };
    load();
    return () => { alive = false; clearTimeout(timer); };
  }, [task.id, running, attempt, scope.revision, scope.allowed]);
  return html`
    <div class="task-transcript" aria-label=${t("Task execution")}>
      ${read.failed ? html`<p class="file-meta" role="status">${t("Execution could not be loaded.")} <button type="button" class="ui-button" data-variant="secondary" data-size="sm" onClick=${() => setAttempt(attempt + 1)}>${t("Try again")}</button></p>` : null}
      ${!read.rows && !read.failed ? html`<${StatePanel} kind="loading">${t("Loading execution…")}</${StatePanel}>` : null}
      ${read.rows ? (read.rows.length ? html`
        <div class="task-transcript-body">
          <${Transcript} rows=${read.rows} agentName=${agentName} chat=${{ ...chat, id: `helper:${task.id}`, sessionId: task.id, readOnly: true }} onSend=${() => Promise.resolve(false)} busy=${true} running=${running} />
        </div>
      ` : html`<p class="file-meta">${t("This helper has not said anything yet.")}</p>`) : null}
    </div>
  `;
}

function StopTask({ task, onSend, busy }) {
  const [state, setState] = useState("idle");
  const stop = async () => {
    if (state === "pending" || busy) return;
    setState("pending");
    const sent = await onSend(`Stop only the background task with id ${JSON.stringify(task.childId ?? task.id)} in this conversation. If it has already ended, report its recorded state.`).catch(() => false);
    setState(sent ? "requested" : "failed");
  };
  if (state === "requested") return html`<span class="file-meta" role="status">${t("Stop requested")}</span>`;
  return html`
    <span class="task-stop">
      <button type="button" class="ui-button" data-variant="ghost" data-size="icon-sm" aria-label=${t("Request stop for {name}", { name: task.name })} data-tooltip=${t("Ask the parent agent to stop this task")} disabled=${state === "pending" || busy} onClick=${stop}>
        ${state === "pending" ? html`<${Spinner} />` : html`<${Icon} name="lucide-square" size=${13} />`}
      </button>
      ${state === "failed" ? html`<${StatePanel} kind="error" inline>${t("Could not request stop. Retry.")}</${StatePanel}>` : null}
    </span>
  `;
}

/** Background tasks, as the web's: what the agent handed to other agents and the helpers it hired, each with its state, time or cost and result. */
export function BackgroundTasksPanel({ chat, thread, helpers = null, onSend, busy, agentNames = null }) {
  const tasks = useMemo(() => [...backgroundTasks(thread.items), ...helperTasks(helpers)], [thread.items, helpers]);
  const [open, setOpen] = useState(null);
  const [reading, setReading] = useState(null);
  useAuthRevision(() => { setOpen(null); setReading(null); });
  const traces = helpers?.traces ?? [];
  const sourceRow = reading ? { key: reading.trace_id, title: reading.title || t("Saved trace"), workspace: "Task source", sessionId: reading.session_id, open: { kind: "reader", ref: reading.ref } } : null;
  if (tasks.length === 0 && traces.length === 0) return html`<${StatePanel}>${t("No background tasks yet.")}</${StatePanel}>`;
  const nameOf = (agentType) => agentNames?.(agentType) ?? agentType;
  return html`
    <div>
    <ol class="tasks" aria-label=${t("Background tasks")}>
      ${tasks.map((task) => html`
        <li key=${task.id} class=${`task is-${task.status}`} data-helper-session=${task.helper ? task.id : null}>
          <div class="task-row">
            <button type="button" class="task-main" aria-expanded=${open === task.id} aria-label=${task.helper ? t("View transcript of {name}", { name: task.name }) : null} onClick=${() => setOpen(open === task.id ? null : task.id)}>
              <span class=${`task-dot${TASK_DOT_STATES.has(task.status) ? ` is-${task.status}` : ""}`} aria-hidden="true"></span>
              <span class="task-text">
                <strong>${task.name}</strong>
                ${task.helper && !isBlindChat(chat) ? html`<span class="task-identity"><${EngineMark} agentType=${task.agentType} size=${14} />${nameOf(task.agentType)}</span>` : null}
                ${task.prompt && task.prompt !== task.name ? html`<span>${task.prompt}</span>` : null}
              </span>
              <span class="task-meta">${task.statusWord ? t(task.statusWord) : t(STATUS_WORDS[task.status])}${task.durationMs !== null ? ` · ${formatDuration(task.durationMs)}` : ""}${task.helper && task.costCents > 0 ? ` · ${formatUsd(task.costCents / 100)}` : ""}</span>
            </button>
            ${(task.helper ? !chat.local && helperStoppable(task) : task.status === "running") && onSend ? html`<${StopTask} task=${task} onSend=${onSend} busy=${busy} />` : null}
          </div>
          ${open === task.id ? html`
            <div class="task-details">
              ${task.helper ? html`
                ${task.result ? html`<p class="task-result">${task.result}</p>` : null}
                <${HelperTranscript} key=${task.id} chat=${chat} task=${task} agentName=${nameOf(task.agentType)} />
              ` : html`
                ${task.result ? html`<p class="task-result">${task.result}</p>` : html`<p class="file-meta">${task.status === "running" ? t("Still running.") : t("No result recorded.")}</p>`}
              `}
            </div>
          ` : null}
        </li>
      `)}
    </ol>
    ${traces.map((trace) => html`<p class="panel-foot file-meta" key=${trace.trace_id}><button type="button" class="ui-button" data-variant="ghost" data-size="sm" onClick=${() => setReading(trace)}>${t("Saved trace")}${trace.title ? ` · ${trace.title}` : ""}</button></p>`)}
    ${sourceRow ? html`<${ContextReader} row=${sourceRow} returnToTask=${true} onClose=${() => setReading(null)} />` : null}
    </div>
  `;
}

/** PDF, as the web's: the PDFs attached in the conversation open in a tab of their own; paths the agent mentioned are named. */
export function PdfPanel({ thread }) {
  const entries = useMemo(() => pdfEntries(thread.items), [thread.items]);
  return html`
    <div class="pdf-list">
      ${entries.length === 0 ? html`<p class="file-meta">${t("No PDFs in this chat.")}</p>` : null}
      ${entries.map((entry) => entry.attached ? html`
        <button type="button" key=${entry.key} class="file-open" onClick=${() => openDocument(entry.source)}>
          <${Icon} name="lucide-file-text" size=${16} /><span>${entry.name}</span><span class="file-meta">${t("Open")}</span>
        </button>
      ` : html`
        <div key=${entry.key} class="pdf-mention"><p>${entry.name}</p><p class="file-meta">${t("File reference only. Attach the PDF to read its pages.")}</p></div>
      `)}
    </div>
  `;
}

const SNIPPET_TABS = [["curl", "curl", "Terminal · curl 7.76+"], ["python", "Python", "Python · requests"], ["javascript", "JavaScript", "Node.js 18+"]];

/** API, as the web's: the samples that send this session a message from your own code. */
export function ApiPanel({ chat }) {
  const [baseUrl, setBaseUrl] = useState(null);
  const [tab, setTab] = useState("curl");
  useEffect(() => { bridge.app.info().then((info) => setBaseUrl(info.apiBase), () => setBaseUrl("https://api.agentsky.dev/v1")); }, []);
  const snippets = baseUrl ? sessionSnippets({ sessionId: chat.sessionId, baseUrl }) : null;
  const [, , label] = SNIPPET_TABS.find(([id]) => id === tab);
  const copy = () => void copyText(snippets[tab]);
  const keys = () => openPage("settings", { section: "api" });
  return html`
    <section class="api-panel">
      <div class="api-head">
        <div><h2>API</h2><p>${t("Run this chat from your own code.")}</p></div>
        <button type="button" class="link" onClick=${keys}>${t("API keys")}</button>
      </div>
      <${Tabs} size="sm" label=${t("API sample language")} value=${tab} onChange=${setTab} tabs=${SNIPPET_TABS.map(([id, name]) => ({ id, label: name }))} />
      ${snippets ? html`
        <div class="api-snippet">
          <div class="api-snippet-head"><span>${label}</span><button type="button" class="ui-button" data-variant="secondary" data-size="sm" aria-label=${t("Copy {label}", { label })} onClick=${copy}><${Icon} name="lucide-copy" size=${13} />${t("Copy")}</button></div>
          <pre><code>${snippets[tab].split("$SKY_API_TOKEN").map((piece, at) => html`${at > 0 ? html`<span class="api-token">$SKY_API_TOKEN</span>` : null}${piece}`)}</code></pre>
        </div>
      ` : html`<${StatePanel} kind="loading">${t("Loading…")}</${StatePanel}>`}
    </section>
  `;
}

const cloudSession = ({ chat }) => Boolean(chat?.sessionId) && !chat.local;

registerDockTab({ id: "subagents", order: 20, title: t("Background tasks"), icon: "lucide-bot", flush: true, size: "medium", live: ({ thread, helpers }) => backgroundTasks(thread.items).some((task) => task.status === "running") || helperTasks(helpers).some((task) => task.status === "running"), available: (context) => cloudSession(context) || Boolean(context.helpers), relevant: ({ thread, helpers }) => backgroundTasks(thread.items).length > 0 || helperTasks(helpers).length > 0 || Boolean(helpers?.traces?.length), render: (context) => html`<${BackgroundTasksPanel} ...${context} />` });
registerDockTab({ id: "pdf", order: 60, title: "PDF", icon: "lucide-file-text", flush: true, available: cloudSession, relevant: ({ thread }) => pdfEntries(thread.items).length > 0, badge: ({ thread }) => { const count = pdfEntries(thread.items).length; return count > 1 ? String(count) : null; }, render: (context) => html`<${PdfPanel} ...${context} />` });
registerDockTab({ id: "api", order: 110, title: "API", icon: "lucide-braces", optIn: true, flush: true, available: (context) => cloudSession(context) && !context.chat.readOnly, render: (context) => html`<${ApiPanel} key=${context.chat.sessionId} ...${context} />` });

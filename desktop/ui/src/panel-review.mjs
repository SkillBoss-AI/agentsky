import { html, useEffect, useMemo, useRef, useState } from "htm/preact/standalone";
import * as bridge from "./bridge.mjs";
import { t } from "./i18n.mjs";
import { registerDockTab } from "./dock.mjs";
import { useVerboseTranscript } from "./verbose-transcript.mjs";
import { Icon, Spinner } from "./icons.mjs";
import { Markdown } from "./markdown.mjs";
import { automationRequest, automationRoutineId, isAutomationCall, isScheduleTool, routineCommand, routineReceiptId, scheduleSummary } from "./automations-model.mjs";
import { pullRequests } from "./panel-tools-model.mjs";
import { Button, DiffCount, StatePanel, Tabs } from "./parts.mjs";
import { manageRoutine } from "./routine-links.mjs";
import { CODE_VIEWS, CodePanel, FilesPanel, RepositoryPanel, codeSelector } from "./files-panel.mjs";
import { DISPLAY_MAP } from "./web-display-map.mjs";
import { changedFiles } from "./diff-model.mjs";
import { gitCommands } from "./panel-model.mjs";
import { composerVerbsIn } from "./web-composer-plan.mjs";
import { setComposerTarget, useComposerTarget } from "./composer-target.mjs";

const PR_URL = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+\/?$/;

function Payload({ item }) {
  const [open, setOpen] = useState(false);
  if (!useVerboseTranscript()) return null;
  return html`
    <div class="automation-raw">
      <button type="button" class="disclosure" aria-expanded=${open} onClick=${() => setOpen(!open)}><${Icon} name="chevron" size=${11} /> ${t("Tool details")}</button>
      ${open ? html`
        <pre class="stat">${JSON.stringify({ input: item.args ?? null, output: item.result ?? null }, null, 2)}</pre>
      ` : null}
    </div>
  `;
}

const ManageRoutine = ({ routine }) => html`<${Button} size="sm" variant="secondary" onClick=${() => void manageRoutine(routine ?? null)}>${routine ? t("Manage") : t("All automations")}</${Button}>`;

function ScheduleDetails({ item, routine = null }) {
  const summary = scheduleSummary(item);
  const failed = summary.failed;
  const frequency = summary.kind === "Next wakeup" ? t("Next wakeup") : summary.kind === "One-time" ? t("Run once") : t("Repeat");
  return html`
    <section class="automation" data-schedule-details>
      <div class="automation-head"><h2>${t(summary.title)}</h2><${ManageRoutine} routine=${routine} /></div>
      ${summary.prompt ? html`<div class="automation-card automation-prompt">${summary.prompt}</div>` : null}
      <section aria-label=${t("Details")}>
        <h3>${t("Details")}</h3>
        <div class="automation-card"><div class="automation-fact"><span>${t("Runs in")}</span><span>${t("This conversation")}</span></div></div>
      </section>
      <section aria-label=${t("Frequency")}>
        <h3>${t("Frequency")}</h3>
        <div class="automation-card">
          <div class="automation-fact"><span>${frequency}</span><span>${summary.action === "Stopped" && !failed ? t("Stopped") : summary.schedule ?? t("Not recorded")}</span></div>
          ${summary.notifications ? html`<div class="automation-fact"><span>${t("Notifications")}</span><span>${t(summary.notifications)}</span></div>` : null}
        </div>
      </section>
      ${summary.lifetime ? html`<p class="file-meta">${t("{lifetime}. This schedule requires the agent session to stay running.", { lifetime: t(summary.lifetime) })}</p>` : null}
      ${!summary.done ? html`<${StatePanel} kind="loading">${routineCommand(item.args) ? t("Updating schedule…") : summary.action}</${StatePanel}>` : null}
      ${summary.done && !failed && !summary.confirmed ? html`<p class="file-meta" role="status">${t("No result recorded.")}</p>` : null}
      ${failed ? html`<${StatePanel} kind="error" inline>${t("Schedule failed")}${item.failure ? `: ${item.failure}` : ""}</${StatePanel}>` : null}
      ${summary.proposed ? html`<p class="file-meta" role="status">${t("Proposed only. This schedule was not activated.")}</p>` : null}
      <${Payload} item=${item} />
    </section>
  `;
}

function ApiCall({ item, routine = null }) {
  const request = automationRequest(item.name, item.args);
  const noun = { routines: t("automation"), "routine-runs": t("automation run"), webhooks: t("webhook") }[request.resource];
  return html`
    <section class="automation">
      <div class="automation-head"><h2>${t("{operation} {noun}", { operation: t(request.operation), noun })}</h2><${ManageRoutine} routine=${routine} /></div>
      ${item.outcome === undefined ? html`<${StatePanel} kind="loading">${t("Saving…")}</${StatePanel}>` : item.outcome === "ok" ? null : html`<${StatePanel} kind="error" inline>${t("The automation could not be changed")}${item.failure ? `: ${item.failure}` : ""}</${StatePanel}>`}
      <${Payload} item=${item} />
    </section>
  `;
}

/**
 * Automations, as the web's: the schedule the agent set up in this conversation (the one asked for, else the latest),
 * or the automation API call it made, read-only. Editing happens on the agent's details: Manage goes there.
 */
export function AutomationsPanel({ thread, payload }) {
  const items = useMemo(() => thread.items.filter(isAutomationCall), [thread.items]);
  const focus = payload?.callId ?? "";
  const item = items.find((entry) => String(entry.key).replace(/^tool:/, "") === focus) ?? items.at(-1);
  if (!item) return html`<${StatePanel}>${t("No automation recorded")}</${StatePanel}>`;
  if (isScheduleTool(item.name, item.args)) {
    const routine = routineCommand(item.args) && item.outcome === "ok" ? routineReceiptId(item.args, item.result) ?? null : null;
    return html`<${ScheduleDetails} key=${item.key} item=${item} routine=${routine} />`;
  }
  return html`<${ApiCall} key=${item.key} item=${item} routine=${automationRoutineId(item)} />`;
}

function PatchLines({ patch }) {
  const lines = String(patch ?? "").split("\n");
  return html`<pre class="diff-lines review-patch">${lines.map((line, at) => {
    const kind = line.startsWith("@@") ? "note" : line.startsWith("+") ? "add" : line.startsWith("-") ? "del" : "ctx";
    return html`<div key=${at} class=${`diff-line is-${kind}`}><span class="code-text">${line || " "}</span></div>`;
  })}</pre>`;
}

function ReviewFile({ file }) {
  const [open, setOpen] = useState(true);
  const slash = file.filename.lastIndexOf("/");
  return html`
    <div class="review-file">
      <button type="button" class="review-file-head" aria-expanded=${open} onClick=${() => setOpen(!open)}>
        <span class=${`tree-chevron ${open ? "is-open" : ""}`}><${Icon} name="chevron" size=${11} /></span>
        <${Icon} name="lucide-file-code" size=${13} />
        <span class="review-file-name" title=${file.filename}><span class="file-meta">${file.filename.slice(0, slash + 1)}</span>${file.filename.slice(slash + 1)}</span>
        <${DiffCount} added=${file.additions} removed=${file.deletions} />
      </button>
      ${open ? file.patch ? html`<${PatchLines} patch=${file.patch} />` : html`<p class="panel-foot">${t("GitHub did not provide a patch for this file. Inspect the complete file on GitHub.")}</p>` : null}
    </div>
  `;
}

const reviews = new Map();

/** Max rounds of CI polling (30 s each = 10 minutes). */
const CI_POLL_MAX = 20;
const CI_POLL_MS = 30_000;

/** Coarse CI status derived from a snapshot's checks section. */
function checksStatus(snapshot) {
  if (!snapshot?.checks?.ok) return null;
  const checks = snapshot.checks.value;
  if (!checks?.length) return null;
  if (checks.some((c) => c.conclusion === "failure" || c.conclusion === "cancelled" || c.conclusion === "timed_out")) return "failing";
  if (checks.some((c) => !c.conclusion || c.status !== "completed")) return "pending";
  return "passing";
}

/**
 * Code Review, as the web's: open a GitHub pull request beside the
 * conversation — its files, CI checks and discussion — ask the agent for a
 * private review, ask it to fix failing CI, or post a review on the head that
 * was read. Opening a PR remembers it on the Session, so web and Mac reopen it.
 */
export function CodeReviewPanel({ chat, thread, onSend, busy: sendBusy, payload }) {
  const sessionId = chat.sessionId;
  const recorded = useMemo(() => pullRequests(thread.items), [thread.items]);
  const kept = reviews.get(sessionId);
  // payload.prUrl is set when the tab is opened programmatically (e.g. after gh pr create).
  const requestedPrUrl = typeof payload?.prUrl === "string" ? payload.prUrl : null;
  const [url, setUrl] = useState(requestedPrUrl ?? kept?.url ?? recorded.at(-1)?.url ?? "");
  const [snapshot, setSnapshot] = useState(null);
  const [phase, setPhase] = useState("idle");
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [tab, setTab] = useState("files");
  const [reviewOpen, setReviewOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  // CI status derived after a snapshot loads; drives the bounded CI poll.
  const [ciStatus, setCiStatus] = useState(null);
  // Tracks which PR+head combination has already triggered the "CI failed" card.
  const ciCardSentRef = useRef(null);
  const generation = useRef(0);
  const busy = phase !== "idle";
  useEffect(() => { reviews.set(sessionId, { url }); }, [sessionId, url]);

  const load = async (target = url, action = "read") => {
    const wanted = String(target ?? "").trim();
    if (!PR_URL.test(wanted)) { setSnapshot(null); setError(t("Enter a GitHub pull request URL.")); return; }
    const revision = ++generation.current;
    setUrl(wanted); setSnapshot(null); setPhase("loading"); setError(null); setNotice(null);
    try {
      const result = await bridge.transcript.codeReview({ sessionId, request: { action, url: wanted } });
      if (generation.current !== revision) return;
      if (!result.snapshot || result.snapshot.target?.url?.replace(/\/$/, "") !== wanted.replace(/\/$/, "")) throw new Error(t("GitHub returned an incomplete review. Refresh to try again."));
      setSnapshot(result.snapshot); setEditing(false);
      setCiStatus(checksStatus(result.snapshot));
    } catch (cause) {
      if (generation.current === revision) setError(cause.message || t("Could not load this pull request."));
    } finally {
      if (generation.current === revision) setPhase("idle");
    }
  };
  useEffect(() => {
    if (requestedPrUrl) void load(requestedPrUrl, "open");
    else if (kept?.url) void load(kept.url);
    else {
      // Nothing chosen in this window: reopen the pull request the Session remembers from any client.
      const revision = generation.current;
      bridge.transcript.codeReview({ sessionId, request: { action: "current" } }).then((answer) => {
        if (generation.current === revision && typeof answer?.url === "string") void load(answer.url);
      }, () => {});
    }
    return () => { generation.current += 1; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestedPrUrl]);

  // Bounded CI poll: runs while CI is "pending", stops on settle or CI_POLL_MAX rounds.
  useEffect(() => {
    if (!snapshot || ciStatus !== "pending") return;
    let rounds = 0;
    let tid;
    let cancelled = false;
    const poll = async () => {
      if (cancelled || rounds >= CI_POLL_MAX) return;
      rounds++;
      try {
        const result = await bridge.transcript.codeReview({ sessionId, request: { action: "read", url: snapshot.target.url } });
        if (cancelled || !result.snapshot) return;
        const next = checksStatus(result.snapshot);
        setCiStatus(next);
        setSnapshot(result.snapshot);
        if (next === "pending") tid = setTimeout(() => { void poll(); }, CI_POLL_MS);
      } catch { if (!cancelled) tid = setTimeout(() => { void poll(); }, CI_POLL_MS); }
    };
    tid = setTimeout(() => { void poll(); }, CI_POLL_MS);
    return () => { cancelled = true; clearTimeout(tid); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snapshot?.target?.url, snapshot?.head, ciStatus === "pending"]);

  const sendCiFixCard = async () => {
    if (!snapshot || !onSend || sendBusy || busy) return;
    const cardKey = `${snapshot.target.url}:${snapshot.head}`;
    if (ciCardSentRef.current === cardKey) return;
    ciCardSentRef.current = cardKey;
    const failing = (snapshot.checks?.ok ? snapshot.checks.value : [])
      .filter((c) => c.conclusion === "failure" || c.conclusion === "cancelled" || c.conclusion === "timed_out")
      .map((c) => c.name).join(", ");
    await onSend(`CI failed on ${snapshot.target.url} (head ${snapshot.head.slice(0, 7)})${failing ? ` — failing checks: ${failing}` : ""}. Please investigate and fix the failures.`).catch(() => {});
  };

  const askAgent = async () => {
    if (!snapshot || !onSend || sendBusy || busy) return;
    setPhase("reviewing"); setError(null);
    const sent = await onSend(`Review pull request #${snapshot.target.number}`, { context: [`Review GitHub pull request ${snapshot.target.url} at head ${snapshot.head}, base ${snapshot.base}. Read the complete changes and relevant surrounding code, and give me actionable findings with file and line references. Keep this review private: do not post comments, approve, merge, or change files. If you cannot access complete evidence, say what is missing. Read the PR through the installed actl ApiClient: POST /api/v1/agent/code-review with action='read' and the PR URL. Use action='open' only if showing the pane helps. Keep the original head and base bound to this review, and stop if the PR changed.`] }).catch(() => false);
    setPhase("idle");
    if (sent) setNotice(t("Review requested — your agent will reply in this chat."));
    else setError(t("The review request could not be sent."));
  };
  const post = async (body, event) => {
    if (!snapshot || busy || (!body.trim() && event !== "APPROVE")) return false;
    setPhase("posting"); setError(null); setNotice(null);
    try {
      await bridge.transcript.codeReview({ sessionId, request: { action: "review", url: snapshot.target.url, head: snapshot.head, body, event } });
      setReviewOpen(false); setNotice(t("Review posted on GitHub for {sha}.", { sha: snapshot.head.slice(0, 7) }));
      return true;
    } catch (cause) {
      setError(cause.message || t("The review could not be confirmed. Check GitHub before posting again."));
      return false;
    } finally {
      setPhase("idle");
    }
  };

  useEffect(() => {
    if (!reviewOpen || !snapshot) return undefined;
    setComposerTarget(chat.id, {
      label: `${t("Post review")} · #${snapshot.target.number}`, placeholder: t("Leave a comment"),
      verbs: composerVerbsIn("review", t), send: (text, verb) => post(text, verb),
    });
    return () => setComposerTarget(chat.id, null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reviewOpen, chat.id, snapshot?.target?.url, snapshot?.head, busy]);
  const pointed = useComposerTarget(chat.id);
  useEffect(() => { if (reviewOpen && !pointed) setReviewOpen(false); }, [pointed]);

  const section = (part, render) => (part?.ok ? render(part.value) : html`<p class="panel-foot" role="alert">${part?.error ?? t("Not available.")}</p>`);
  return html`
    <div class="review">
      ${!snapshot || editing ? html`
        <form class="review-url" onSubmit=${(submit) => { submit.preventDefault(); if (!busy) void load(url, "open"); }}>
          <input aria-label=${t("GitHub pull request URL")} placeholder=${t("Paste a GitHub PR URL")} value=${url} disabled=${busy} onInput=${(input) => setUrl(input.target.value)} />
          <button type="submit" class="ui-button" data-variant="default" data-size="sm" disabled=${busy || !url.trim()}>${phase === "loading" ? html`<${Spinner} />` : t("Open")}</button>
        </form>
      ` : null}
      ${error ? html`<p class="alert review-line" role="alert">${error} <button type="button" class="link" onClick=${() => bridge.app.openExternal({ url: "https://agentsky.dev/connectors?q=github" })}>${t("GitHub connection")}</button></p>` : null}
      ${notice ? html`<p class="file-meta review-line" role="status">${notice}</p>` : null}
      ${phase === "loading" ? html`<${StatePanel} kind="loading">${t("Loading from GitHub…")}</${StatePanel}>` : null}
      ${snapshot ? html`
        <header class="review-head">
          <div class="review-repo">
            <${Icon} name="lucide-git-pull-request" size=${13} />
            <span class="file-meta">${snapshot.target.owner}/${snapshot.target.repo} <strong>#${snapshot.target.number}</strong></span>
            <span class="toolbar-space"></span>
            <button type="button" class="ui-button" data-variant="ghost" data-size="icon-sm" aria-label=${t("Change pull request")} data-tooltip=${t("Change pull request")} disabled=${busy} onClick=${() => setEditing(!editing)}><${Icon} name="lucide-link" size=${13} /></button>
            <button type="button" class="ui-button" data-variant="ghost" data-size="icon-sm" aria-label=${t("Refresh pull request")} data-tooltip=${t("Refresh pull request")} disabled=${busy} onClick=${() => load(snapshot.target.url)}><${Icon} name="reload" size=${13} /></button>
            <button type="button" class="ui-button" data-variant="ghost" data-size="icon-sm" aria-label=${t("Open pull request on GitHub")} data-tooltip=${t("Open pull request on GitHub")} onClick=${() => bridge.app.openExternal({ url: snapshot.target.url })}><${Icon} name="external" size=${13} /></button>
          </div>
          <h2>${snapshot.title}</h2>
          <div class="review-meta">
            <span class="chip" data-tone=${!snapshot.draft && snapshot.state === "open" ? "success" : "neutral"}>${snapshot.draft ? t("Draft") : snapshot.state === "open" ? t("Open") : snapshot.state === "merged" ? t("Merged") : t("Closed")}</span>
            <code>${String(snapshot.head).slice(0, 7)}</code>
            <span class="toolbar-space"></span>
            <span>${t("{changedFiles} files", { changedFiles: snapshot.changedFiles })}</span><${DiffCount} added=${snapshot.additions} removed=${snapshot.deletions} />
          </div>
          <div class="review-actions">
            <button type="button" class="ui-button" data-variant="secondary" data-size="sm" disabled=${busy || !onSend || sendBusy} onClick=${askAgent}><${Icon} name="sparkle" size=${13} /> ${t("Ask agent to review")}</button>
            <button type="button" class="ui-button" data-variant="secondary" data-size="sm" aria-pressed=${reviewOpen} disabled=${busy} onClick=${() => setReviewOpen(!reviewOpen)}><${Icon} name="chat" size=${13} /> ${t("Post review")}</button>
          </div>
        </header>
        ${ciStatus === "failing" ? html`
          <p class="alert review-line review-ci" role="alert">
            <span>${t("CI failed on #{number}", { number: snapshot.target.number })}</span>
            <button type="button" class="ui-button" data-variant="secondary" data-size="sm" disabled=${busy || !onSend || sendBusy} onClick=${() => void sendCiFixCard()}>${t("Ask agent to fix")}</button>
          </p>
        ` : null}
        <${Tabs} class="review-tabs" size="sm" label=${t("Pull request sections")} value=${tab} onChange=${setTab}
          tabs=${[["files", t("Files")], ["checks", t("CI checks")], ["discussion", t("Discussion")]].map(([id, label]) => ({ id, label: html`${label}${id === "checks" && ciStatus === "failing" ? html`<span class="review-ci-dot" aria-label=${t("CI failing")}></span>` : null}` }))} />
        <div class="review-body">
          ${tab === "files" ? section(snapshot.files, (files) => files.map((file) => html`<${ReviewFile} key=${file.filename} file=${file} />`)) : null}
          ${tab === "checks" ? section(snapshot.checks, (checks) => checks.length ? checks.map((check, at) => html`
            <div key=${at} class="review-check"><span class=${`review-check-mark is-${check.conclusion ?? "pending"}`}>${check.conclusion === "success" ? "✓" : check.conclusion === "failure" ? "✗" : "•"}</span><span class="review-check-name">${check.name}</span><span class="file-meta">${check.conclusion ?? check.status}</span></div>
          `) : html`<p class="panel-foot">${t("No CI checks reported by GitHub.")}</p>`) : null}
          ${tab === "discussion" ? html`
            <div class="review-discussion">
              <${Markdown} text=${snapshot.body ?? ""} />
              ${[snapshot.reviews, snapshot.comments].map((part, at) => section(part, (comments) => comments.map((comment, index) => html`
                <div key=${`${at}:${index}`} class="review-comment"><p class="file-meta">${comment.user?.login ?? "GitHub"}${comment.state ? ` · ${comment.state}` : ""}</p><${Markdown} text=${comment.body ?? ""} /></div>
              `)))}
            </div>
          ` : null}
        </div>
      ` : html`
        <${StatePanel} icon="lucide-git-pull-request" title=${t("Review a pull request")} action=${html`${recorded.map((entry) => html`<button type="button" key=${entry.url} class="link" disabled=${busy} onClick=${() => load(entry.url, "open")}>PR #${entry.number}</button>`)}`}>${t("Open a PR to read its changes, CI and discussion, or ask your agent for a private review.")}</${StatePanel}>
      `}
    </div>
  `;
}

const GROUPS = [["file", t("Files")], ["skill", t("Skills")], ["vault", t("Saved secrets")], ["memory_store", t("Memory")], ["environment", t("Environment")]];

function startedSummary(items) {
  const count = (type, one, many) => {
    const total = items.filter((item) => item.type === type).length;
    return total ? t(total === 1 ? `{count} ${one}` : `{count} ${many}`, { count: total }) : null;
  };
  return [count("file", "file", "files"), count("skill", "skill", "skills"), items.some((item) => item.type === "vault") ? t("saved secrets") : null, items.some((item) => item.type === "memory_store") ? t("memory") : null].filter(Boolean).join(" · ");
}

const secretKey = (row) => `${row.vault}\u0000${row.name}`;

function secretOutcome(row) {
  if (row.outcome === "clash") return t("Not moved. Your workspace keeps its own secret with this name.");
  if (row.outcome === "blocked") return row.reason === "full" ? t("Not moved. Your workspace has no room for more secrets.") : t("Not moved. It cannot be used together with a secret already in your workspace.");
  const where = row.outcome === "already" ? t("Already in your workspace.") : t("Moved to your workspace.");
  return row.keepsCopy ? `${where} ${t("The conversation keeps a copy while it is open.")}` : where;
}

/** The secrets saved in earlier conversations, by name, with one action that moves them to the workspace, as the web's. */
export function MoveSecrets() {
  const [plan, setPlan] = useState(null);
  const [replace, setReplace] = useState(() => new Set());
  const [state, setState] = useState("idle");
  const [done, setDone] = useState(null);
  useEffect(() => {
    bridge.transcript.secretMovePlan().then((answer) => setPlan((answer.secrets ?? []).filter((row) => typeof row?.name === "string" && typeof row.vault === "string")), () => {});
  }, []);
  if (!plan || plan.length === 0) return null;
  const move = async () => {
    setState("moving");
    try {
      const choices = plan.filter((row) => row.outcome === "clash" && replace.has(secretKey(row))).map(({ vault, name }) => ({ vault, name }));
      const answer = await bridge.transcript.secretMove({ replace: choices });
      const planned = new Set(plan.map(secretKey));
      setDone((answer.secrets ?? []).filter((row) => planned.has(secretKey(row))));
      setState("idle");
    } catch {
      setState("failed");
    }
  };
  const rows = done ?? plan;
  const movable = plan.filter((row) => row.outcome === "moved" || row.outcome === "already" || (row.outcome === "clash" && replace.has(secretKey(row)))).length;
  return html`
    <div class="move-secrets" role="group" aria-label=${t("Secrets saved in earlier conversations")}>
      <p class="file-meta">${t("Secrets saved in earlier conversations")}</p>
      <p class="file-meta">${done ? t("Done. New conversations start with the secrets in your workspace.") : t("Move them to your workspace and every new conversation starts with them. Only names are shown.")}</p>
      <ul>
        ${rows.map((row) => {
          const key = secretKey(row);
          const replacing = replace.has(key);
          return html`
            <li key=${key} role="group" aria-label=${row.name}>
              <span class="move-secret-row"><strong>${row.name}</strong><span class="file-meta">${row.conversation}</span></span>
              ${done ? html`<span class="file-meta" role="status">${secretOutcome(row)}</span>`
                : row.outcome === "clash" ? html`
                  <span class="move-secret-choice">
                    <span class="file-meta">${t("Your workspace already has a different secret with this name.")}</span>
                    <button type="button" class=${`ui-button ${replacing ? "" : "is-on"}`} data-variant="secondary" data-size="sm" aria-pressed=${!replacing} onClick=${() => setReplace((now) => { const next = new Set(now); next.delete(key); return next; })}>${t("Keep the one in my workspace")}</button>
                    <button type="button" class=${`ui-button ${replacing ? "is-on" : ""}`} data-variant="secondary" data-size="sm" aria-pressed=${replacing} onClick=${() => setReplace((now) => new Set(now).add(key))}>${t("Replace it with this one")}</button>
                  </span>`
                : row.outcome === "blocked" ? html`<span class="file-meta">${secretOutcome(row)}</span>`
                : row.keepsCopy ? html`<span class="file-meta">${t("The conversation keeps a copy while it is open.")}</span>` : null}
            </li>
          `;
        })}
      </ul>
      ${done ? null : html`
        <span class="move-secret-actions">
          <button type="button" class="ui-button" data-variant="secondary" data-size="sm" disabled=${state === "moving" || movable === 0} onClick=${move}>${state === "moving" ? t("Moving…") : t("Move {movable} {value} to my workspace", { movable, value: movable === 1 ? "secret" : "secrets" })}</button>
          ${state === "failed" ? html`<${StatePanel} kind="error" inline>${t("The secrets could not be moved. Nothing was lost. Try again.")}</${StatePanel}>` : null}
        </span>
      `}
    </div>
  `;
}

/** What this conversation started with, as the web shows it under Shared files: names only, with what came from the workspace marked. */
export function StartedWith({ sessionId }) {
  const [loaded, setLoaded] = useState(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let live = true;
    bridge.transcript.startedWith({ sessionId }).then((answer) => { if (live && Array.isArray(answer.items)) setLoaded({ sessionId, items: answer.items, movesSecrets: answer.movesSecrets === true, contextFiles: answer.contextFiles ?? null }); }, () => {});
    return () => { live = false; };
  }, [sessionId]);
  const current = loaded?.sessionId === sessionId ? loaded : null;
  const context = current?.contextFiles;
  if (!current || (current.items.length === 0 && !context)) return null;
  const contextSummary = context ? [t(context.files.length === 1 ? "{count} workspace file" : "{count} workspace files", { count: context.files.length }), context.missing.length ? t("{count} not found", { count: context.missing.length }) : null].filter(Boolean).join(" · ") : null;
  return html`
    <div class="started-with" role="group" aria-label=${t("What this conversation started with")}>
      <button type="button" class="started-with-head" aria-expanded=${open} onClick=${() => setOpen(!open)}>
        <${Icon} name="lucide-package-open" size=${15} />
        <span class="started-with-title"><strong>${t("What this conversation started with")}</strong><span class="file-meta">${[startedSummary(current.items), contextSummary].filter(Boolean).join(" · ")}</span></span>
        <span class=${`tree-chevron ${open ? "is-open" : ""}`}><${Icon} name="chevron" size=${11} /></span>
      </button>
      ${open ? html`
        <div class="started-with-body">
          ${context ? html`<div role="group" aria-label=${t("Workspace context")}>
            <p class="file-meta">${t("Workspace context")}</p>
            <p class="file-meta">${t("Recorded when the agent last started.")}</p>
            ${context.files.length === 0 && context.missing.length === 0 ? html`<p class="file-meta">${t("No workspace files were loaded.")}</p>` : null}
            <ul>
              ${context.files.map(file => html`<li key=${file.path}><span>${file.path}</span><span class="file-meta">${t(file.truncated ? "Truncated · {bytes} bytes total" : "Loaded · {bytes} bytes", { bytes: file.bytes.toLocaleString() })}</span></li>`)}
              ${context.missing.map(path => html`<li key=${path}><span>${path}</span><span class="file-meta">${t("Not found at startup")}</span></li>`)}
            </ul>
          </div>` : null}
          ${GROUPS.map(([type, label]) => {
            const rows = current.items.filter((item) => item.type === type);
            return rows.length ? html`
              <div key=${type} role="group" aria-label=${t(label)}>
                <p class="file-meta">${t(label)}</p>
                <ul>${rows.map((row, at) => html`<li key=${`${row.name}:${at}`}><span>${row.name}</span>${row.source === "default" ? html`<span class="file-meta">${t("From your workspace")}</span>` : null}</li>`)}</ul>
              </div>
            ` : null;
          })}
          ${current.movesSecrets ? html`<${MoveSecrets} />` : null}
        </div>
      ` : null}
    </div>
  `;
}

const hasSession = ({ chat }) => Boolean(chat?.sessionId);
const cloudSession = ({ chat }) => Boolean(chat?.sessionId) && !chat.local;
const reviewable = (context) => cloudSession(context) && !context.chat.readOnly && (context.chat.columns?.length ?? 0) < 2;
const changedByItems = new WeakMap();
const changedOf = (items) => {
  if (!changedByItems.has(items)) changedByItems.set(items, changedFiles(items));
  return changedByItems.get(items);
};

/**
 * The Code area's views after Code and Changes, by the display map's view ids: the repository, a pull request's
 * review where the chat can take one, and the folder (the files the chat touched, and for a cloud chat what it
 * started with). The folder used to be a second tab of the Code place; it is one more mode of the one row now.
 */
export function codeViews(context) {
  return [
    { id: "git", render: (inner) => html`<${RepositoryPanel} key=${inner.chat.sessionId} ...${inner} />` },
    ...(reviewable(context) ? [{ id: "pr", render: (inner) => html`<${CodeReviewPanel} key=${inner.chat.sessionId} ...${inner} />` }] : []),
    { id: "files", render: (inner) => html`<${FilesPanel} key=${inner.chat.sessionId} ...${inner} sharedExtra=${cloudSession(inner) ? html`<${StartedWith} key=${`started:${inner.chat.sessionId}`} sessionId=${inner.chat.sessionId} />` : null} />` },
  ];
}

/** The Code area's modes the workspace's view plugins leave on: Code, Changes, Repository and Code Review are the Code
 *  view plugin's, the Folder the Files plugin's (`context.viewsOff`). */
const offeredCode = (context) => [...CODE_VIEWS, ...codeViews(context)].filter((entry) => !(context?.viewsOff ?? []).includes(entry.id));

registerDockTab({ id: "code", order: 30, title: t("Code"), icon: "lucide-code-xml", flush: true, launch: true, shortcut: "⌃⇧G", available: (context) => hasSession(context) && offeredCode(context).length > 0,
  views: (context) => codeSelector(offeredCode(context)),
  relevant: ({ thread }) => changedOf(thread.items).length > 0 || gitCommands(thread.items).length > 0 || pullRequests(thread.items).length > 0,
  render: (context) => html`<${CodePanel} key=${context.chat.sessionId} ...${context} views=${codeViews(context).filter((entry) => !(context?.viewsOff ?? []).includes(entry.id))} />` });
registerDockTab({ id: "schedules", order: 70, title: t("Automations"), icon: "lucide-clock-3", flush: true, available: cloudSession, relevant: ({ thread }) => thread.items.some(isAutomationCall), render: (context) => html`<${AutomationsPanel} ...${context} />` });

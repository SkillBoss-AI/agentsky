// The runs of one cloud chat's Session, when several people's Agents run in it at once, as the web draws them
// (agent-use components/chat/run-streams.tsx): one line per run, Retry on a failed or stopped run for the person who
// started it, and a run's own Stop and the Session owner's or a workspace owner's/admin's Stop all shown only while the
// pointer or focus is on the lines, so the composer's Stop is the one at rest. Which controls appear is decided by the shared fold (web-transcript-core.mjs); the platform enforces
// the policy and a refusal shows its words.
import { createContext, html, useCallback, useContext, useEffect, useMemo, useRef, useState } from "htm/preact/standalone";
import { keepsReadingRuns } from "./run-poll-model.mjs";
import * as bridge from "./bridge.mjs";
import { Button } from "./parts.mjs";
import { t } from "./i18n.mjs";
import { mergeActiveRuns, runControls, runIsOpen, sessionRunning, viewerMayStop } from "./web-transcript-core.mjs";

/** What a run's line says about where it stands, in the web's words. */
export const RUN_STATE_WORDS = { active: "Running", stopping: "Stopping…", completed: "Finished", failed: "Failed", stopped: "Stopped" };

/** What a run's line says about where it stands: a run waiting on its person's answer says whom it waits for. */
export function runStateWords(run, names, viewerUserId) {
  if (!run.waiting) return t(RUN_STATE_WORDS[run.state]);
  if (run.initiatorUserId && run.initiatorUserId === viewerUserId) return t("Waiting for your reply");
  const name = run.initiatorUserId ? names?.[run.initiatorUserId] : undefined;
  return name ? t("Waiting for {name} to answer", { name }) : t("Waiting for an answer");
}

/**
 * How a run is named: by the person who started it, the same words for every reader and the same name the
 * transcript puts over that person's message; "Your run" only when the reader's own name is not known yet, else the
 * Agent's run.
 */
export function runName(run, names, viewerUserId) {
  const name = run.initiatorUserId ? names?.[run.initiatorUserId] : undefined;
  if (name) return t("{name}’s run", { name });
  return run.initiatorUserId && run.initiatorUserId === viewerUserId ? t("Your run") : t("Agent run");
}

const NOBODY = { userId: null, sessionOwnerId: null, workspaceRole: null };
const POLL_MS = 5_000;

/** Who reads a chat and what runs in it, for the question cards below the transcript. */
export const SessionRunsContext = createContext(null);
export const useSessionRunsContext = () => useContext(SessionRunsContext);

/**
 * The Session's runs: the transcript's run streams joined with the platform's list of active runs, read again while
 * anything runs. `streams` is the shared fold's output (thread.streams); the platform's list is the truth for which
 * runs are open.
 */
export function useSessionRuns(sessionId, streams, { read = bridge.sessions?.runs, stopRun = bridge.sessions?.stopRun, retryRun = bridge.sessions?.retryRun } = {}) {
  const [server, setServer] = useState(null);
  const [settled, setSettled] = useState(false);
  const [refusal, setRefusal] = useState(null);
  const generation = useRef(0);
  const refresh = useCallback(async () => {
    if (!sessionId || !read) return;
    const asked = ++generation.current;
    const answer = await read({ sessionId }).catch(() => null);
    if (asked !== generation.current) return;
    if (answer) setServer(answer);
    setSettled(true);
  }, [sessionId, read]);
  const runs = useMemo(() => {
    const waiting = new Set((server?.activeRuns ?? []).filter((record) => record?.status === "waiting_input").map((record) => record.run_id));
    return mergeActiveRuns(streams ?? [], server?.activeRuns ?? null).map((run) => (run.state === "active" && waiting.has(run.runId) ? { ...run, waiting: true } : run));
  }, [streams, server]);
  const open = runs.some(runIsOpen);
  const named = (streams ?? []).map((run) => `${run.runId}:${run.state}`).join(",");
  useEffect(() => { void refresh(); }, [refresh, named]);
  const polling = keepsReadingRuns(open, server?.status ?? null);
  useEffect(() => {
    if (!polling || !sessionId) return undefined;
    const timer = setInterval(() => void refresh(), POLL_MS);
    return () => clearInterval(timer);
  }, [polling, sessionId, refresh]);
  const viewer = server?.viewer ?? NOBODY;
  const act = async (call) => {
    setRefusal(null);
    const result = await call().catch((cause) => ({ ok: false, error: cause?.message || t("Couldn't stop the run. Try again.") }));
    if (!result?.ok) setRefusal(result?.error ?? t("Couldn't stop the run. Try again."));
    void refresh();
    return result;
  };
  const active = runs.filter(runIsOpen);
  return {
    runs,
    viewer,
    names: server?.names ?? {},
    /** Whether the platform's first read has answered: until then who started each run is not known, so no run is named or offered a Stop. */
    known: settled || !sessionId || !read,
    refusal,
    /** Running whenever the Session says so or any run of it is active. */
    running: sessionRunning(server?.status ?? null, runs),
    /** Whether the composer offers Stop: always until the platform says who reads, then only when the reader may stop one. */
    mayStop: !server?.viewer || viewerMayStop(viewer, runs),
    /** The run a plain Stop is attached to: the reader's own open run, else the only open run, else none. */
    stopTarget: active.find((run) => run.initiatorUserId && run.initiatorUserId === viewer.userId)?.runId ?? (active.length === 1 ? active[0].runId : null),
    stop: (runId) => act(() => stopRun({ sessionId, runId })),
    stopAll: () => act(() => stopRun({ sessionId, all: true })),
    retry: (runId) => act(() => retryRun({ runId })),
    refresh,
  };
}

/** The run lines. Drawn only when the Session has named runs, once `known` says whose they are. */
export function RunStreams({ runs, viewer, names, known = true, refusal = null, onStop, onStopAll, onRetry }) {
  const [pending, setPending] = useState(null);
  const controls = useMemo(() => runControls(viewer, runs), [viewer, runs]);
  const shown = runs.filter((run) => runIsOpen(run) || controls.retry.includes(run.runId) || run.state === "failed");
  if (shown.length === 0 || !known) return null;
  const act = (key, run) => async () => {
    setPending(key);
    try { await run(); } finally { setPending(null); }
  };
  return html`
    <section class="run-streams" data-run-streams aria-label=${t("Runs in this chat")}>
      ${shown.map((run, index) => {
        const name = runName(run, names, viewer.userId);
        return html`<div class="run-stream" key=${run.runId} data-run-stream=${run.runId} data-run-state=${run.state}>
          <span class="run-stream-what"><span class="run-stream-name">${name}</span><span class="run-stream-state"> · ${runStateWords(run, names, viewer.userId)}</span>${run.state === "failed" && run.error ? html`<span class="run-stream-error"> · ${run.error}</span>` : null}</span>
          ${controls.stop.includes(run.runId) ? html`<${Button} size="sm" variant="ghost" disabled=${pending !== null} data-run-stop=${run.runId} aria-label=${t("Stop {run}", { run: name })} onClick=${act(`stop:${run.runId}`, () => onStop(run.runId))}>${t("Stop")}</${Button}>` : null}
          ${controls.retry.includes(run.runId) ? html`<${Button} size="sm" variant="secondary" disabled=${pending !== null} data-run-retry=${run.runId} onClick=${act(`retry:${run.runId}`, () => onRetry(run.runId))}>${t("Try again")}</${Button}>` : null}
          ${controls.stopAll && index === 0 ? html`<${Button} size="sm" variant="ghost" disabled=${pending !== null} data-run-stop-all onClick=${act("stop-all", onStopAll)}>${t("Stop all")}</${Button}>` : null}
        </div>`;
      })}
      ${refusal ? html`<p class="run-streams-refusal" role="alert" data-run-refusal>${refusal}</p>` : null}
    </section>
  `;
}

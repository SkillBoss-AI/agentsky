"use strict";

const { EventEmitter } = require("node:events");
const { randomUUID } = require("node:crypto");

const { LOCAL_HARNESS_IDS, harnessName } = require("../../shared/local-run.cjs");
const { codexSignInCommand } = require("../local-codex-server");
const AGENT_NAMES = Object.fromEntries(LOCAL_HARNESS_IDS.map((id) => [id, harnessName(id)]));
const MAX_WAIT_MS = 50_000;
const RESULT_TEXT_BUDGET_BYTES = 256 * 1024;
const RECENT_TOOLS = 10;
const KEPT_FINISHED_RUNS = 50;

function relayedBytes(text) {
  return Buffer.byteLength(JSON.stringify(JSON.stringify(JSON.stringify(text))), "utf8");
}

/**
 * Cuts `text` so that, carried as a tool result through the relay (three
 * levels of JSON encoding), it stays within `budget` bytes. A cut text ends
 * with a note saying how much was left on the Mac.
 */
function fitText(text, budget = RESULT_TEXT_BUDGET_BYTES) {
  if (relayedBytes(text) <= budget) return text;
  let low = 0;
  let high = text.length;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (relayedBytes(text.slice(0, mid)) <= budget - 256) low = mid;
    else high = mid - 1;
  }
  return `${text.slice(0, low)}\n\n[Truncated: ${text.length - low} more characters stayed on the Mac.]`;
}

/**
 * The person's own Claude Code or Codex runs that cloud sessions start on a
 * mounted folder of this Mac. A run lives only in this process, belongs to
 * one mount, and ends when it finishes, is cancelled, its mount goes away or
 * the app quits.
 *
 * `createRun` builds a `LocalRun`-shaped object for `{ agent, folder, text, confirm }`,
 * `resolveBinary(agent)` answers the CLI's path or null when it is not installed, and
 * `isSignedIn(agent, bin)` answers whether the CLI is signed in (defaults to true when
 * the binary is present, so existing callers that do not wire sign-in checks still work).
 *
 * Emits "started" (run), "event" (run, event) and "finished" (run).
 */
class LocalAgentRuns extends EventEmitter {
  constructor({ createRun, resolveBinary, isSignedIn = async (_agent, bin) => Boolean(bin), maxWaitMs = MAX_WAIT_MS }) {
    super();
    this.createRun = createRun;
    this.resolveBinary = resolveBinary;
    this.isSignedIn = isSignedIn;
    this.maxWaitMs = maxWaitMs;
    this.runs = new Map();
  }

  /**
   * The agent a run would use. Returns the agent name string when an agent is
   * available. When `agent` is given and not installed → returns a structured
   * `{ error: { code: "agent_not_installed", agent, installed, message } }` so the
   * caller (the cloud session) can start that engine in the cloud instead. When
   * installed but not signed in → `{ error: { code: "agent_not_signed_in", ... } }`.
   * When `agent` is omitted, picks the first installed+signed-in engine, or throws
   * when none is available on this Mac.
   */
  async choose(requested) {
    // Collect every agent that is both installed and signed in.
    const installedAndSignedIn = [];
    for (const agent of Object.keys(AGENT_NAMES)) {
      const bin = await this.resolveBinary(agent);
      if (bin && await this.isSignedIn(agent, bin)) installedAndSignedIn.push(agent);
    }

    if (requested !== undefined && requested !== null && requested !== "") {
      if (!(requested in AGENT_NAMES)) {
        return { error: { code: "agent_not_installed", agent: requested, installed: installedAndSignedIn, message: `Unknown agent "${requested}". Use "claude_code" or "codex".` } };
      }
      const bin = await this.resolveBinary(requested);
      if (!bin) {
        return { error: { code: "agent_not_installed", agent: requested, installed: installedAndSignedIn, message: `${AGENT_NAMES[requested]} is not installed on this Mac. The cloud can start it instead.` } };
      }
      if (!await this.isSignedIn(requested, bin)) {
        const command = requested === "codex" ? codexSignInCommand(bin) : "claude login";
        return { error: { code: "agent_not_signed_in", agent: requested, installed: installedAndSignedIn, message: `${AGENT_NAMES[requested]} is not signed in on this Mac. Run \`${command}\` in Terminal to sign in.` } };
      }
      return requested;
    }

    if (installedAndSignedIn.length > 0) return installedAndSignedIn[0];
    throw new Error("Neither Claude Code nor Codex is installed and signed in on this Mac.");
  }

  /** Starts one run in `folder` for `mountId`; `confirm` checks the caller's current authorization for Claude Code shell commands. Returns the run. */
  start({ mountId, folder, label, agent, prompt, confirm }) {
    const run = {
      id: `lar_${randomUUID().replace(/-/g, "")}`,
      mountId,
      folder,
      label,
      agent,
      agentName: AGENT_NAMES[agent],
      prompt,
      status: "running",
      text: "",
      error: null,
      events: 0,
      toolCalls: 0,
      tools: [],
      startedAt: Date.now(),
      endedAt: null,
      process: null,
      waiters: new Set(),
    };
    const guardedConfirm = async (details) => run.status === "running" && Boolean(await confirm(details));
    const child = this.createRun({ agent, folder, text: prompt, confirm: guardedConfirm });
    run.process = child;
    this.runs.set(run.id, run);
    const onEvent = (event) => {
      if (run.status !== "running") {
        child.stop();
        return;
      }
      run.events += 1;
      if (event?.type === "agent.message" && typeof event.text === "string") run.text = event.text;
      if (event?.type === "agent.tool_use" && event.part?.tool_name) {
        run.toolCalls += 1;
        run.tools = [...run.tools, event.part.tool_name].slice(-RECENT_TOOLS);
      }
      this.emit("event", run, event);
    };
    const onDone = ({ stopped } = {}) => this.finish(run, stopped ? "cancelled" : "completed");
    const onError = (error) => this.finish(run, "failed", error?.message ?? String(error));
    child.on("event", onEvent);
    child.on("done", onDone);
    child.on("error", onError);
    try { this.emit("started", run); }
    catch (error) {
      run.status = "failed";
      run.error = error?.message ?? String(error);
      run.endedAt = Date.now();
      this.runs.delete(run.id);
      child.removeListener("event", onEvent);
      child.removeListener("done", onDone);
      child.removeListener("error", onError);
      for (const wake of run.waiters) { try { wake(); } catch {} }
      run.waiters.clear();
      throw error;
    }
    Promise.resolve()
      .then(() => child.start())
      .catch((error) => this.finish(run, "failed", error?.message ?? String(error)));
    return run;
  }

  finish(run, status, error = null) {
    if (run.status !== "running") return;
    run.status = status;
    run.error = error;
    run.endedAt = Date.now();
    for (const wake of run.waiters) wake();
    run.waiters.clear();
    this.emit("finished", run);
    this.forgetOldRuns();
  }

  forgetOldRuns() {
    const finished = [...this.runs.values()].filter((run) => run.status !== "running");
    for (const run of finished.slice(0, Math.max(0, finished.length - KEPT_FINISHED_RUNS))) this.runs.delete(run.id);
  }

  /** The run `id` when it belongs to `mountId`, else null. */
  get(mountId, id) {
    const run = this.runs.get(String(id));
    return run && run.mountId === mountId ? run : null;
  }

  /** Waits up to `waitMs` (capped) for the run to end; answers the run, or null when it is not this mount's. */
  async wait(mountId, id, waitMs) {
    const run = this.get(mountId, id);
    if (!run) return null;
    const budget = Math.max(0, Math.min(Number.isFinite(waitMs) ? waitMs : 0, this.maxWaitMs));
    if (run.status !== "running" || budget === 0) return run;
    await new Promise((resolve) => {
      const wake = () => { clearTimeout(timer); run.waiters.delete(wake); resolve(); };
      const timer = setTimeout(wake, budget);
      run.waiters.add(wake);
    });
    return run;
  }

  /** Cancels the run `id` of `mountId`; answers the run, or null when it is not this mount's. */
  cancel(mountId, id) {
    const run = this.get(mountId, id);
    if (!run) return null;
    this.stop(run);
    return run;
  }

  /** Cancels the run `id` whichever mount it belongs to. */
  cancelRun(id) {
    const run = this.runs.get(String(id));
    if (run) this.stop(run);
  }

  /** Cancels every running run on `mountId`. */
  cancelMount(mountId) {
    for (const run of [...this.runs.values()]) if (run.mountId === mountId) this.stop(run);
  }

  /** Cancels every running run. */
  cancelAll() {
    for (const run of [...this.runs.values()]) this.stop(run);
  }

  stop(run) {
    if (run.status !== "running") return;
    this.finish(run, "cancelled");
    try { run.process?.stop(); } catch {}
  }

  /** What a cloud session is told about a run. */
  view(run) {
    const summary = {
      events: run.events,
      tool_calls: run.toolCalls,
      recent_tools: run.tools,
      elapsed_seconds: Math.round(((run.endedAt ?? Date.now()) - run.startedAt) / 1000),
    };
    return {
      run_id: run.id,
      agent: run.agent,
      status: run.status,
      text: fitText(run.text),
      ...(run.error ? { error: run.error } : {}),
      events_summary: summary,
    };
  }
}

module.exports = { LocalAgentRuns, fitText, AGENT_NAMES, MAX_WAIT_MS };

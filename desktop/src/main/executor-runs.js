"use strict";

const { RunLease } = require("./executor-lease");
const { harnessForProvider } = require("../shared/local-run.cjs");

// Runs the platform admitted for this Mac (F15): a teammate's Agent run on a Mac its owner lends them, or the owner's
// own run sent to this Mac. Each run is claimed under the execution lease, and its local agent talks to the model
// gateway with the run's own credential (mrun_…), so every model call acts as the person who started the run and is
// paid by the run's admitted payer — never with this Mac owner's signed-in key. When the lease is lost (the lending
// or the Mac was revoked, the run was stopped) the local agent is stopped at once.

const DEFAULT_POLL_MS = 15_000;
/** The local harness a run's agent type names ("<provider>/<harness>", the harness id with "-" for "_"), from the table. */
function harnessOf(agentType) {
  const [provider, product] = typeof agentType === "string" ? agentType.split("/") : [];
  const id = harnessForProvider(provider);
  return id && id.replaceAll("_", "-") === product ? id : null;
}

/** The first user message of a run's admitted input, as text. */
function inputText(input) {
  if (typeof input === "string") return input;
  const event = input?.events?.find?.((entry) => entry?.type === "user.message");
  return (event?.content ?? []).filter((part) => part?.type === "text" && typeof part.text === "string").map((part) => part.text).join("\n").trim();
}

class ExecutorRuns {
  /**
   * `call` is MachineLink.executorCall. `startRun({ runId, sessionId, agent, text, gateway })` starts the local agent
   * and answers an emitter of "done"/"error" with `stop()`; `gateway` is the run's credential for gatewayLaunch.
   * `gatewayEndpoint()` / `apiBase()` are the platform's model gateway and API, as for the owner's own gateway turns.
   */
  constructor({ call, startRun, gatewayEndpoint, apiBase = () => undefined, leaseMs, pollMs = DEFAULT_POLL_MS, Lease = RunLease, setTimer = setTimeout, clearTimer = clearTimeout, log = () => {} }) {
    Object.assign(this, { call, startRun, gatewayEndpoint, apiBase, leaseMs, pollMs, Lease, setTimer, clearTimer, log });
    this.active = new Map();
    this.timer = null;
    this.stopped = false;
  }

  start() {
    this.stopped = false;
    const tick = async () => {
      try { await this.poll(); } catch (error) { this.log("executor poll failed", error?.code ?? error?.message); }
      if (!this.stopped) { this.timer = this.setTimer(tick, this.pollMs); this.timer?.unref?.(); }
    };
    void tick();
  }

  /** Stop polling; runs in progress keep their leases until they end or the app quits. */
  stop() {
    this.stopped = true;
    this.clearTimer(this.timer);
  }

  /** Claim and start every run waiting for this Mac. Answers the run ids started. */
  async poll() {
    const answer = await this.call("GET", "/executor/runs");
    if (answer.status !== 200 || !Array.isArray(answer.body?.runs)) return [];
    const started = [];
    for (const { run_id: runId, reconcile } of answer.body.runs) {
      if (typeof runId !== "string" || this.active.has(runId)) continue;
      if (reconcile === true) { await this.settleLapsed(runId); continue; }
      if (await this.take(runId)) started.push(runId);
    }
    return started;
  }

  /**
   * A run of this Mac whose lease lapsed (the app slept or lost its network). Its local agent was stopped when the
   * lease was lost, so this Mac takes the run back under a new fence and ends it as interrupted, rather than leaving it
   * for the platform's bound. Answers whether it settled the run.
   */
  async settleLapsed(runId) {
    const lease = new this.Lease({ call: this.call, runId, ...(this.leaseMs ? { leaseMs: this.leaseMs } : {}) });
    try { await lease.claim({ reconcile: true }); } catch (error) { this.log("executor reclaim refused", runId, error?.code); return false; }
    try {
      await lease.finish("interrupted", { error: { code: "local_run_lost" } });
      return true;
    } catch (error) { this.log("executor reclaim settle failed", runId, error?.code); return false; }
  }

  async take(runId) {
    const lease = new this.Lease({ call: this.call, runId, ...(this.leaseMs ? { leaseMs: this.leaseMs } : {}) });
    try { await lease.claim(); } catch (error) { this.log("executor claim refused", runId, error?.code); return false; }
    const agent = harnessOf(lease.credential?.agentType);
    const text = inputText(lease.input);
    if (!lease.credential || !agent || !text) {
      await lease.finish("failed", { error: { code: !lease.credential ? "no_run_credential" : !agent ? "harness_unavailable" : "empty_input" } }).catch(() => {});
      return false;
    }
    const entry = { lease, run: null };
    this.active.set(runId, entry);
    lease.on("lost", () => {
      try { entry.run?.stop(); } catch {}
      this.active.delete(runId);
    });
    try {
      entry.run = await this.startRun({ runId, sessionId: lease.identity.sessionId, agent, text,
        gateway: { token: lease.credential.token, model: lease.credential.model, baseUrl: this.gatewayEndpoint(), apiBase: this.apiBase() } });
    } catch (error) {
      this.active.delete(runId);
      await lease.finish("failed", { error: { code: "local_start_failed" } }).catch(() => {});
      return false;
    }
    if (lease.state !== "held") { try { entry.run.stop(); } catch {} return false; }
    const end = (status, error) => {
      if (this.active.get(runId) !== entry) return;
      this.active.delete(runId);
      void lease.finish(status, error ? { error } : {}).catch(() => {});
    };
    entry.run.on("done", ({ stopped } = {}) => end(stopped ? "interrupted" : "completed", stopped ? { code: "stopped_on_mac" } : undefined));
    entry.run.on("error", (error) => end("failed", { code: error?.code ?? "local_run_failed" }));
    return true;
  }
}

module.exports = { ExecutorRuns, inputText };

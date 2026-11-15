"use strict";

const { EventEmitter } = require("node:events");

// This Mac as an executor (F15): the owner lends it for a teammate's Agent runs, and a run on it holds the same
// execution lease a cloud worker holds. `call(method, path, body)` is MachineLink.executorCall: it answers
// `{ status, body }`, status 0 when the platform could not be reached.

const DEFAULT_LEASE_MS = 30_000;
const ID = /^[A-Za-z0-9_-]{1,200}$/;

class LeaseError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "LeaseError";
    this.code = code;
  }
}

function refusal(answer, fallback) {
  const code = answer?.body?.error?.code;
  return new LeaseError(typeof code === "string" ? code : answer?.status === 0 ? "unreachable" : fallback, answer?.body?.error?.message || "The platform refused this.");
}

function id(value, what) {
  if (typeof value !== "string" || !ID.test(value)) throw new LeaseError("invalid_request", `Give ${what}.`);
  return value;
}

/**
 * Lend this Mac to one teammate for Agent runs. The owner approves it here, in the foreground: `confirm` shows them
 * who and which workspace and answers true only when they agree. Nothing is sent without that.
 */
async function lendForRuns({ call, confirm }, { teammateUserId, workspaceId = null, workspace = null, teammateName = null, workspaceName = null, expiresAt = null }) {
  id(teammateUserId, "the teammate"); id(workspaceId ?? workspace, "the workspace");
  if (typeof confirm !== "function") throw new LeaseError("approval_required", "Lending this Mac needs its owner's approval on this Mac.");
  const approved = await confirm({ teammateUserId, workspaceId, ...(workspace ? { workspace } : {}), teammateName, workspaceName, expiresAt });
  if (approved !== true) throw new LeaseError("not_approved", "The owner did not lend this Mac.");
  const answer = await call("POST", "/executor/lendings", { teammate_user_id: teammateUserId, ...(workspaceId ? { workspace_id: workspaceId } : { workspace }), ...(expiresAt ? { expires_at: new Date(expiresAt).toISOString() } : {}) });
  if (answer.status !== 201) throw refusal(answer, "lend_failed");
  return answer.body.lending;
}

/** End a lending; the platform fences that teammate's runs on this Mac and says which. */
async function endLending({ call }, teammateUserId) {
  const answer = await call("DELETE", `/executor/lendings/${id(teammateUserId, "the teammate")}`);
  if (answer.status !== 200) throw refusal(answer, "end_failed");
  return answer.body;
}

async function listLendings({ call }) {
  const answer = await call("GET", "/executor/lendings");
  if (answer.status !== 200) throw refusal(answer, "list_failed");
  return answer.body.lendings;
}

/**
 * One run's lease on this Mac. `claim()` takes the run; it then heartbeats every third of the lease. The lease is
 * "lost" (emitted once, with a reason) when the platform refuses a heartbeat — the lending or the Mac was revoked,
 * the run was stopped or reconciled — or when no heartbeat landed before the lease ran out. The local run must stop
 * on "lost": its fence no longer writes anything.
 *
 * `identity` is the run's own: actor and payer stay the person who started it, never this Mac's owner, unless they
 * started it.
 */
class RunLease extends EventEmitter {
  constructor({ call, runId, leaseMs = DEFAULT_LEASE_MS, now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout }) {
    super();
    this.call = call;
    this.runId = id(runId, "the run");
    this.leaseMs = leaseMs;
    this.now = now;
    this.setTimer = setTimer;
    this.clearTimer = clearTimer;
    this.state = "idle";
    this.fence = null;
    this.leaseUntil = 0;
    this.identity = null;
    this.lostReason = null;
    this.timer = null;
  }

  /** Take the run; with `reconcile`, take back this Mac's own run whose lease lapsed, under a new fence, to settle it. */
  async claim({ reconcile = false } = {}) {
    if (this.state !== "idle") throw new LeaseError("invalid_state", "This lease was already claimed.");
    const answer = await this.call("POST", `/executor/runs/${this.runId}/claim`, { lease_ms: this.leaseMs, ...(reconcile ? { reconcile: true } : {}) });
    if (answer.status !== 200) {
      this.state = "refused";
      throw refusal(answer, "claim_failed");
    }
    const claim = answer.body.claim;
    if (!claim || claim.run_id !== this.runId || !Number.isSafeInteger(claim.fence) || typeof claim.actor_user_id !== "string") {
      this.state = "refused";
      throw new LeaseError("invalid_claim", "The platform answered a claim this Mac cannot use.");
    }
    this.state = "held";
    this.fence = claim.fence;
    this.leaseUntil = Date.parse(claim.lease_until) || this.now() + this.leaseMs;
    this.identity = Object.freeze({
      actorUserId: claim.actor_user_id, payerUserId: claim.payer_user_id ?? null, deviceOwnerUserId: claim.device_owner_user_id,
      lendingId: claim.lending_id ?? null, sessionId: claim.session_id ?? null, bindingId: claim.binding_id,
    });
    // The run's own model credential and work, kept off `identity` so it is never logged with it.
    this.credential = typeof claim.gateway_token === "string" && claim.gateway_token.startsWith("mrun_")
      ? Object.freeze({ token: claim.gateway_token, model: typeof claim.model === "string" ? claim.model : null, agentType: claim.agent_type ?? null }) : null;
    this.input = claim.input ?? null;
    this.schedule();
    return this.identity;
  }

  schedule() {
    this.clearTimer(this.timer);
    if (this.state !== "held") return;
    this.timer = this.setTimer(() => { void this.beat(); }, Math.max(1, Math.floor(this.leaseMs / 3)));
    this.timer?.unref?.();
  }

  /** One heartbeat. Answers whether the lease is still held. */
  async beat() {
    if (this.state !== "held") return false;
    const answer = await this.call("POST", `/executor/runs/${this.runId}/heartbeat`, { fence: this.fence, lease_ms: this.leaseMs });
    if (this.state !== "held") return false;
    if (answer.status === 200) {
      this.leaseUntil = Date.parse(answer.body?.lease_until) || this.now() + this.leaseMs;
      this.schedule();
      return true;
    }
    if (answer.status === 0 || answer.status >= 500) {
      if (this.now() >= this.leaseUntil) return this.lose("lease_expired");
      this.schedule();
      return true;
    }
    return this.lose(answer.body?.error?.code || "refused");
  }

  lose(reason) {
    if (this.state !== "held") return false;
    this.state = "lost";
    this.lostReason = reason;
    this.clearTimer(this.timer);
    this.emit("lost", reason);
    return false;
  }

  /** End the run from this Mac with its fence. A refused end means the run was already fenced: the lease is lost. */
  async finish(status, { output, error } = {}) {
    if (this.state !== "held") throw new LeaseError("not_held", "This Mac no longer holds the run.");
    this.clearTimer(this.timer);
    const answer = await this.call("POST", `/executor/runs/${this.runId}/transition`, { fence: this.fence, status, ...(output !== undefined ? { output } : {}), ...(error !== undefined ? { error } : {}) });
    if (answer.status !== 200) {
      this.lose(answer.body?.error?.code || "refused");
      throw refusal(answer, "finish_failed");
    }
    if (["completed", "interrupted", "failed", "blocked"].includes(answer.body.status)) {
      this.state = "ended";
    } else {
      this.schedule();
    }
    return answer.body.status;
  }

  /** Stop heartbeating without ending the run (the app is quitting); the platform's sweep reconciles it. */
  release() {
    this.clearTimer(this.timer);
    if (this.state === "held") this.state = "released";
  }
}

module.exports = { RunLease, LeaseError, lendForRuns, endLending, listLendings, DEFAULT_LEASE_MS };

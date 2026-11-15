"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { RunLease, LeaseError, lendForRuns, endLending, listLendings } = require("../src/main/executor-lease");

const CLAIM = { run_id: "run_1", session_id: "sess_1", fence: 3, binding_id: "binding_1", lease_until: new Date(60_000).toISOString(), actor_user_id: "mate", payer_user_id: "mate", device_owner_user_id: "owner", lending_id: "lend_1" };

/** A stand-in platform: answers each call from `answers` (a function of method and path) and records it. */
function platform(answers) {
  const calls = [];
  const call = async (method, path, body) => {
    calls.push({ method, path, body });
    return answers(method, path, body, calls.length);
  };
  return { call, calls };
}

/** Manual timers, so heartbeats happen only when the test fires them. */
function clock() {
  const state = { now: 0, pending: null };
  return {
    state,
    now: () => state.now,
    setTimer: (fn, ms) => { state.pending = { fn, ms }; return state.pending; },
    clearTimer: (timer) => { if (state.pending === timer) state.pending = null; },
    async fire() { const next = state.pending; state.pending = null; state.now += next.ms; next.fn(); await new Promise((resolve) => setImmediate(resolve)); },
  };
}

test("lending this Mac needs the owner's approval here; nothing is sent when they decline", async () => {
  const { call, calls } = platform(() => ({ status: 201, body: { lending: { id: "lend_1", teammate_user_id: "mate", workspace_id: "team" } } }));
  await assert.rejects(lendForRuns({ call }, { teammateUserId: "mate", workspaceId: "team" }), (error) => error.code === "approval_required");
  await assert.rejects(lendForRuns({ call, confirm: async () => false }, { teammateUserId: "mate", workspaceId: "team" }), (error) => error.code === "not_approved");
  await assert.rejects(lendForRuns({ call, confirm: async () => "yes" }, { teammateUserId: "mate", workspaceId: "team" }), (error) => error.code === "not_approved");
  assert.equal(calls.length, 0);
  const asked = [];
  const lending = await lendForRuns({ call, confirm: async (details) => { asked.push(details); return true; } }, { teammateUserId: "mate", workspaceId: "team", teammateName: "Ana", workspaceName: "Acme" });
  assert.equal(lending.id, "lend_1");
  assert.deepEqual(asked, [{ teammateUserId: "mate", workspaceId: "team", teammateName: "Ana", workspaceName: "Acme", expiresAt: null }]);
  assert.deepEqual(calls, [{ method: "POST", path: "/executor/lendings", body: { teammate_user_id: "mate", workspace_id: "team" } }]);
});

test("the Mac can name the workspace by its slug, since clients never see a workspace's id", async () => {
  const { call, calls } = platform(() => ({ status: 201, body: { lending: { id: "lend_2", teammate_user_id: "mate", workspace_id: "ws_1" } } }));
  await lendForRuns({ call, confirm: async () => true }, { teammateUserId: "mate", workspace: "team-test" });
  assert.deepEqual(calls, [{ method: "POST", path: "/executor/lendings", body: { teammate_user_id: "mate", workspace: "team-test" } }]);
  await assert.rejects(lendForRuns({ call, confirm: async () => true }, { teammateUserId: "mate" }), (error) => error.code === "invalid_request");
});

test("a refused lending, end or list says why, and ids are checked before anything is sent", async () => {
  const { call, calls } = platform((method) => method === "POST" ? { status: 403, body: { error: { code: "not_a_member", message: "Both people must belong to this workspace." } } } : { status: 0, body: null });
  await assert.rejects(lendForRuns({ call, confirm: async () => true }, { teammateUserId: "mate", workspaceId: "team" }), (error) => error instanceof LeaseError && error.code === "not_a_member");
  await assert.rejects(endLending({ call }, "mate"), (error) => error.code === "unreachable");
  await assert.rejects(listLendings({ call }), (error) => error.code === "unreachable");
  await assert.rejects(endLending({ call }, "../x"), (error) => error.code === "invalid_request");
  assert.equal(calls.length, 3);
});

test("a claimed run carries its own actor and payer, heartbeats every third of the lease, and ends with its fence", async () => {
  const time = clock();
  const { call, calls } = platform((method, path) => {
    if (path.endsWith("/claim")) return { status: 200, body: { claim: CLAIM } };
    if (path.endsWith("/heartbeat")) return { status: 200, body: { lease_until: new Date(time.now() + 30_000).toISOString() } };
    return { status: 200, body: { status: "completed" } };
  });
  const lease = new RunLease({ call, runId: "run_1", leaseMs: 30_000, ...time });
  const identity = await lease.claim();
  assert.deepEqual({ ...identity }, { actorUserId: "mate", payerUserId: "mate", deviceOwnerUserId: "owner", lendingId: "lend_1", sessionId: "sess_1", bindingId: "binding_1" });
  assert.equal(time.state.pending.ms, 10_000);
  await time.fire();
  await time.fire();
  assert.deepEqual(calls.slice(1).map((entry) => [entry.path, entry.body]), [
    ["/executor/runs/run_1/heartbeat", { fence: 3, lease_ms: 30_000 }],
    ["/executor/runs/run_1/heartbeat", { fence: 3, lease_ms: 30_000 }],
  ]);
  assert.equal(await lease.finish("completed", { output: { text: "done" } }), "completed");
  assert.deepEqual(calls.at(-1), { method: "POST", path: "/executor/runs/run_1/transition", body: { fence: 3, status: "completed", output: { text: "done" } } });
  assert.equal(lease.state, "ended");
  assert.equal(time.state.pending, null);
});

test("a revoked lending is lost at the next heartbeat, once, and the run cannot be ended with the old fence", async () => {
  const time = clock();
  const { call } = platform((method, path) => path.endsWith("/claim") ? { status: 200, body: { claim: CLAIM } }
    : { status: 409, body: { error: { code: "stale_executor", message: "This Mac may no longer run this execution" } } });
  const lease = new RunLease({ call, runId: "run_1", ...time });
  const lost = [];
  lease.on("lost", (reason) => lost.push(reason));
  await lease.claim();
  await time.fire();
  assert.deepEqual(lost, ["stale_executor"]);
  assert.equal(lease.state, "lost");
  assert.equal(time.state.pending, null);
  assert.equal(await lease.beat(), false);
  await assert.rejects(lease.finish("completed"), (error) => error.code === "not_held");
  assert.deepEqual(lost, ["stale_executor"]);
});

test("an unreachable platform keeps the lease until it runs out, then it is lost as expired", async () => {
  const time = clock();
  const { call } = platform((method, path) => path.endsWith("/claim") ? { status: 200, body: { claim: { ...CLAIM, lease_until: new Date(30_000).toISOString() } } } : { status: 0, body: null });
  const lease = new RunLease({ call, runId: "run_1", leaseMs: 30_000, ...time });
  const lost = [];
  lease.on("lost", (reason) => lost.push(reason));
  await lease.claim();
  await time.fire();
  await time.fire();
  assert.deepEqual(lost, []);
  await time.fire();
  assert.deepEqual(lost, ["lease_expired"]);
});

test("a run that is not lent, or not waiting, is refused at claim and never heartbeats", async () => {
  for (const [answer, code] of [
    [{ status: 403, body: { error: { code: "not_lent", message: "not lent" } } }, "not_lent"],
    [{ status: 409, body: { error: { code: "not_claimable", message: "taken" } } }, "not_claimable"],
    [{ status: 200, body: { claim: { ...CLAIM, run_id: "run_other" } } }, "invalid_claim"],
  ]) {
    const time = clock();
    const lease = new RunLease({ call: async () => answer, runId: "run_1", ...time });
    await assert.rejects(lease.claim(), (error) => error.code === code);
    assert.equal(lease.state, "refused");
    assert.equal(time.state.pending, null);
  }
});

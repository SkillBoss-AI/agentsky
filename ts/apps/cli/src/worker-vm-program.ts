import { canRenewWorkerLease, parseWorkerLease, sameWorkerLeaseIdentity, workerLeaseIdentityFollows } from "@agent/spec/worker-lease";

/** The VM supervisor is the only writer of accepted execution leases. */
export function workerVmProgram(): string {
  return `
const parseWorkerLease = ${parseWorkerLease.toString()};
const sameWorkerLeaseIdentity = ${sameWorkerLeaseIdentity.toString()};
const workerLeaseIdentityFollows = ${workerLeaseIdentityFollows.toString()};
const canRenewWorkerLease = ${canRenewWorkerLease.toString()};
` + String.raw`
const fs = require("node:fs");
const http = require("node:http");
const crypto = require("node:crypto");
const directory = process.env.WORKER_STATE_DIRECTORY || "/state";
const config = JSON.parse(fs.readFileSync(directory + "/supervisor-config.json", "utf8"));
if (!/^[a-f0-9]{32}$/.test(config.nonce) || config.name !== "sky-worker-" + config.nonce || !/^[a-f0-9]{64}$/.test(config.token)) throw new Error("Invalid supervisor configuration");
const statePath = directory + "/supervisor-state.json";
// Exactly one process may write this journal. A restart of the same container keeps its
// hostname and takes the lock over; any other process on the same directory is refused.
const writer = process.env.WORKER_WRITER_ID || require("node:os").hostname();
function acquireWriter() {
  const path = directory + "/writer.lock";
  try {
    const file = fs.openSync(path, "wx", 0o600);
    try { fs.writeFileSync(file, JSON.stringify({ writer, nonce: config.nonce })); fs.fsyncSync(file); } finally { fs.closeSync(file); }
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    const owner = JSON.parse(fs.readFileSync(path, "utf8"));
    if (owner.writer !== writer || owner.nonce !== config.nonce) throw new Error("Another lease writer owns this execution");
  }
  const parent = fs.openSync(directory, "r");
  try { fs.fsyncSync(parent); } finally { fs.closeSync(parent); }
}
acquireWriter();
let state = fs.existsSync(statePath) ? JSON.parse(fs.readFileSync(statePath, "utf8")) : {
  nonce: config.nonce, name: config.name, phase: "pending", createAdmitted: false, lease: parseWorkerLease(config.lease), observed: [],
};
if (state.nonce !== config.nonce || state.name !== config.name) throw new Error("Supervisor journal identity changed");
let queue = Promise.resolve();
function serial(work) {
  const pending = queue.then(work);
  queue = pending.catch(() => {});
  return pending;
}
// The absolute deadline the target's PID-namespace holder enforces on its own. It only
// mirrors the committed lease, after the journal, so a crash can shorten but never extend it.
const deadlineDirectory = directory + "/deadline";
function publishDeadline(lease) {
  fs.mkdirSync(deadlineDirectory, { recursive: true, mode: 0o755 });
  const temporary = deadlineDirectory + "/at.next";
  const file = fs.openSync(temporary, "w", 0o644);
  try {
    fs.writeFileSync(file, String(Date.parse(lease.expiresAt)));
    if (Number.isInteger(config.uid) && Number.isInteger(config.gid)) fs.fchownSync(file, config.uid, config.gid);
    fs.fsyncSync(file);
  } finally { fs.closeSync(file); }
  fs.renameSync(temporary, deadlineDirectory + "/at");
  const parent = fs.openSync(deadlineDirectory, "r");
  try { fs.fsyncSync(parent); } finally { fs.closeSync(parent); }
}
function commit(next) {
  const temporary = statePath + ".next";
  const file = fs.openSync(temporary, "w", 0o600);
  try {
    fs.writeFileSync(file, JSON.stringify(next));
    if (Number.isInteger(config.uid) && Number.isInteger(config.gid)) fs.fchownSync(file, config.uid, config.gid);
    fs.fsyncSync(file);
  } finally { fs.closeSync(file); }
  fs.renameSync(temporary, statePath);
  const parent = fs.openSync(directory, "r");
  try { fs.fsyncSync(parent); } finally { fs.closeSync(parent); }
  state = next;
  // A stopped execution never gets a later deadline than the one it stopped under.
  publishDeadline(next.phase === "stopped" || next.phase === "stopping" ? { expiresAt: new Date(0).toISOString() } : next.lease);
}
function engine(method, path) {
  return new Promise((resolve, reject) => {
    const request = http.request({ socketPath: process.env.DOCKER_SOCKET || "/var/run/docker.sock", path, method }, response => {
      const chunks = []; let size = 0;
      response.on("data", chunk => { size += chunk.length; if (size > 2 * 1024 * 1024) request.destroy(new Error("Docker response too large")); else chunks.push(chunk); });
      response.on("end", () => {
        const text = Buffer.concat(chunks).toString();
        if (response.statusCode === 404) return resolve(null);
        if (response.statusCode < 200 || response.statusCode >= 300) return reject(new Error("Docker operation was not confirmed"));
        try { resolve(text ? JSON.parse(text) : null); } catch { reject(new Error("Invalid Docker response")); }
      });
    });
    request.setTimeout(5000, () => request.destroy(new Error("Docker operation timed out")));
    request.on("error", reject); request.end();
  });
}
async function ownedContainers() {
  const filter = encodeURIComponent(JSON.stringify({ label: ["agentsky.worker.operation=" + config.nonce] }));
  const rows = await engine("GET", "/containers/json?all=1&filters=" + filter);
  if (!Array.isArray(rows)) throw new Error("Docker inventory is unavailable");
  for (const row of rows) {
    const detail = await engine("GET", "/containers/" + row.Id + "/json");
    if (!detail || detail.Id !== row.Id || detail.Name !== "/" + config.name || detail.Config?.Labels?.["agentsky.worker.operation"] !== config.nonce) throw new Error("Container identity differs from its operation");
  }
  return rows.map(row => row.Id);
}
async function stop(reason) {
  if (state.phase === "stopped") return;
  const neverCreated = !state.createAdmitted;
  let persistError;
  try { commit({ ...state, phase: "stopping", reason }); } catch (error) { persistError = error; state = { ...state, phase: "stopping", reason }; }
  const ids = await ownedContainers();
  const observed = [...new Set([...state.observed, ...ids])];
  try { commit({ ...state, observed }); } catch (error) { persistError = error; state = { ...state, observed }; }
  for (const id of ids) await engine("DELETE", "/containers/" + id + "?force=1");
  if ((await ownedContainers()).length) throw new Error("Docker still owns a target container");
  await engine("DELETE", "/containers/" + config.name + "-deadline?force=1");
  if (await engine("GET", "/containers/" + config.name + "-deadline/json")) throw new Error("Docker still owns the deadline holder");
  let cid = state.cid;
  if (!cid) {
    try { cid = fs.readFileSync(directory + "/container.id", "utf8").trim(); } catch {}
  }
  if (!neverCreated && (!/^[a-f0-9]{64}$/.test(cid || "") || !observed.includes(cid))) return;
  if (persistError) throw persistError;
  commit({ ...state, phase: "stopped", cid, stoppedAt: new Date().toISOString() });
}
async function reconcile() {
  if (state.phase === "stopped") return;
  if (state.phase === "stopping" || Date.parse(state.lease.expiresAt) <= Date.now()) return stop("lease_expired");
  if (state.phase === "running" && state.cid) {
    const detail = await engine("GET", "/containers/" + state.cid + "/json");
    if (!detail || !detail.State?.Running) await stop("container_ended");
  }
}
async function control(action, body) {
  await reconcile();
  if (action === "/status") return state;
  if (action === "/stop") {
    if (!sameWorkerLeaseIdentity(state.lease, parseWorkerLease(body.lease))) throw new Error("Stop identity changed");
    await stop("requested"); return state;
  }
  if (action === "/not-created") {
    if (state.cid || state.observed.length || !["pending", "creating", "stopping"].includes(state.phase)) throw new Error("Creation already crossed its boundary");
    // Only the producer that has not issued Docker create may send this proof.
    commit({ ...state, phase: "stopped", createAdmitted: false, reason: "producer_did_not_create", stoppedAt: new Date().toISOString() });
    return state;
  }
  if (["stopping", "stopped"].includes(state.phase)) throw new Error("Runtime is already stopped");
  if (action === "/renew") {
    const next = parseWorkerLease(body.lease), previous = state.lease;
    if (!canRenewWorkerLease(previous, next)) throw new Error("Lease cannot be renewed");
    // A renewal after the deadline never republishes a later one.
    if (Date.parse(previous.expiresAt) <= Date.now()) { await stop("renewal_missed_deadline"); throw new Error("Renewal missed its deadline"); }
    commit({ ...state, lease: next });
    return state;
  }
  if (action === "/begin") {
    if (state.phase !== "pending") throw new Error("Creation was already admitted");
    commit({ ...state, phase: "creating", createAdmitted: true });
  } else if (action === "/created") {
    if (!/^[a-f0-9]{64}$/.test(body.cid || "")) throw new Error("Missing container identity");
    const ids = await ownedContainers();
    if (!ids.includes(body.cid)) throw new Error("Created container is outside its operation");
    commit({ ...state, cid: body.cid, observed: [...new Set([...state.observed, ...ids])], phase: "prepared" });
  } else if (action === "/started") {
    if (!state.cid || !(await ownedContainers()).includes(state.cid)) throw new Error("Started container identity changed");
    const detail = await engine("GET", "/containers/" + state.cid + "/json");
    if (!detail?.State?.Running) throw new Error("Target container is not running");
    commit({ ...state, phase: "running" });
  } else throw new Error("Unknown supervisor operation");
  if (Date.parse(state.lease.expiresAt) <= Date.now()) { await stop("lease_expired"); throw new Error("Lease expired before acknowledgement"); }
  return state;
}
function authenticated(request) {
  const actual = Buffer.from(request.headers.authorization || "");
  const expected = Buffer.from("Bearer " + config.token);
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}
async function serve() {
  commit(state);
  await serial(reconcile);
  const server = http.createServer(async (request, response) => {
    if (!authenticated(request)) { response.writeHead(403).end(); return; }
    try {
      const chunks = []; let size = 0;
      for await (const chunk of request) { size += chunk.length; if (size > 16384) throw new Error("Supervisor request too large"); chunks.push(chunk); }
      const body = size ? JSON.parse(Buffer.concat(chunks).toString()) : {};
      const result = await serial(() => control(request.url, body));
      response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(result));
    } catch {
      response.writeHead(409, { "content-type": "application/json" }).end(JSON.stringify({ error: "Worker supervisor could not confirm the requested operation" }));
    }
  });
  server.listen(Number(process.env.WORKER_CONTROL_PORT || 8787), process.env.WORKER_CONTROL_HOST || "0.0.0.0");
  let queued = false;
  setInterval(() => {
    if (queued) return;
    queued = true;
    void serial(reconcile).catch(() => {}).finally(() => { queued = false; });
  }, 200);
}
void serve().catch(() => process.exit(1));
`;
}

/**
 * PID 1 of the namespace the target joins. It holds no secret and no Docker socket, reads
 * only the published absolute deadline, and exits when it passes or cannot be read; the
 * kernel then kills every target process, with or without the watchdog or the CLI.
 */
export function workerDeadlineProgram(): string {
  return String.raw`
const fs = require("node:fs");
const read = () => { try { return Number(fs.readFileSync("/deadline/at", "utf8")); } catch { return 0; } };
const tick = () => {
  const at = read();
  if (!Number.isFinite(at) || at <= Date.now()) process.exit(0);
  setTimeout(tick, Math.min(1000, at - Date.now()));
};
tick();
`;
}

"use strict";

const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const net = require("node:net");
const { randomBytes, createHash } = require("node:crypto");
const { handleMcpRequest } = require("./local-tools/mcp-server");

const BODY_LIMIT = 16 * 1024;
const REFERENCE_LIFETIME_MS = 30_000;

function failure(status, code) {
  return Object.assign(new Error(code), { status, code });
}

function publicState(state) {
  return { signedIn: Boolean(state.signedIn), signingIn: Boolean(state.signingIn), userId: state.userId ?? null, email: state.email ?? null };
}

function objectWith(input, keys) {
  return input && typeof input === "object" && !Array.isArray(input) && Object.keys(input).length === keys.length && keys.every((key) => Object.hasOwn(input, key));
}

async function removeStaleSocket(socketPath) {
  let stat;
  try { stat = fs.lstatSync(socketPath); } catch (error) { if (error.code === "ENOENT") return; throw error; }
  if (!stat.isSocket() || stat.uid !== process.getuid()) throw new Error("Unsafe local authentication socket");
  const active = await new Promise((resolve, reject) => {
    const socket = net.createConnection(socketPath);
    socket.once("connect", () => { socket.destroy(); resolve(true); });
    socket.once("error", (error) => { socket.destroy(); if (error.code === "ECONNREFUSED" || error.code === "ENOENT") resolve(false); else reject(error); });
    socket.setTimeout(1000, () => { socket.destroy(); reject(new Error("Local authentication socket is busy")); });
  });
  if (active) throw new Error("Local authentication socket is already active");
  const current = fs.lstatSync(socketPath);
  if (current.dev !== stat.dev || current.ino !== stat.ino) throw new Error("Local authentication socket changed");
  fs.unlinkSync(socketPath);
}

/** Resolves a profile-isolated Unix socket, including macOS long-path fallback. */
function authSocketPath(userData) {
  const profile = fs.realpathSync(userData);
  const ordinary = path.join(profile, "auth-control", "auth.sock");
  if (Buffer.byteLength(ordinary) <= 103) return ordinary;
  const hash = createHash("sha256").update(profile).digest("hex").slice(0, 16);
  return path.join(fs.realpathSync("/tmp"), `agentsky-auth-${process.getuid()}-${hash}`, "s");
}

/** Starts the same-user bootstrap API and MCP transport; credentials are accepted only in bounded request bodies. */
async function startLocalAuthServer({ userData, signInKey, authState, authEpoch, authAttempt }) {
  if (process.platform === "win32") throw new Error("Local Mac authentication requires a Unix socket");
  const socketPath = authSocketPath(userData);
  const directory = path.dirname(socketPath);
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const directoryStat = fs.lstatSync(directory);
  if (!directoryStat.isDirectory() || directoryStat.uid !== process.getuid() || (directoryStat.mode & 0o077)) throw new Error("Unsafe local authentication directory");
  if (fs.realpathSync(directory) !== path.resolve(directory)) throw new Error("Local authentication directory cannot use symlinks");
  if (Buffer.byteLength(socketPath) > 103) throw new Error("Local authentication socket path is too long");
  await removeStaleSocket(socketPath);
  const references = new Map();
  let busy = false;
  let closed = false;
  const prune = () => { for (const [id, ref] of references) if (ref.expires <= Date.now() || ref.epoch !== authEpoch()) references.delete(id); };
  const timer = setInterval(prune, 1000);
  timer.unref();
  const ready = () => { if (closed || busy || authState().signingIn) throw failure(409, "sign_in_in_progress"); };
  const signIn = async (key, epoch) => {
    ready();
    if (epoch !== authEpoch()) throw failure(409, "authentication_changed");
    busy = true;
    references.clear();
    try {
      const generation = authState().generation;
      const pending = signInKey({ key });
      const attempt = authAttempt();
      let state;
      try { state = await pending; } catch { throw failure(400, "sign_in_failed"); }
      if (authAttempt() !== attempt || !state.signedIn || state.signingIn || state.generation === generation) throw failure(409, "sign_in_not_completed");
      return publicState(state);
    }
    finally { busy = false; }
  };
  const prepare = (input) => {
    ready();
    if (!objectWith(input, ["key"]) || typeof input.key !== "string" || !/^ast_[A-Za-z0-9_-]{10,}$/.test(input.key.trim()) || input.key.length > 4096) throw failure(400, "invalid_key_input");
    prune();
    if (references.size >= 8) throw failure(429, "too_many_pending_sign_ins");
    const secret_ref = randomBytes(32).toString("hex");
    references.set(secret_ref, { key: input.key, epoch: authEpoch(), expires: Date.now() + REFERENCE_LIFETIME_MS });
    return { secret_ref, expires_in_seconds: REFERENCE_LIFETIME_MS / 1000 };
  };
  const consume = async (input) => {
    if (!objectWith(input, ["secret_ref"]) || typeof input.secret_ref !== "string" || !/^[a-f0-9]{64}$/.test(input.secret_ref)) throw failure(400, "invalid_secret_reference");
    const ref = references.get(input.secret_ref);
    references.delete(input.secret_ref);
    if (!ref || ref.expires <= Date.now()) throw failure(410, "secret_reference_expired");
    return signIn(ref.key, ref.epoch);
  };
  const tools = {
    toolList: async () => [
      { name: "read_local_mac_auth_state", description: "Read this Mac's sign-in state without returning credentials.", inputSchema: { type: "object", properties: {}, additionalProperties: false }, annotations: { readOnlyHint: true } },
      { name: "sign_in_mac", description: "Sign this local Mac in using a one-time secret_ref prepared through sky mac prepare-sign-in --key-stdin. Never pass a key in tool arguments. Uses the normal native sign-in checks; no OS permission or automation policy is changed.", inputSchema: { type: "object", properties: { secret_ref: { type: "string", pattern: "^[a-f0-9]{64}$" } }, required: ["secret_ref"], additionalProperties: false }, annotations: { readOnlyHint: false } },
    ],
    callTool: async (name, args) => {
      try {
        let value;
        if (name === "sign_in_mac") value = await consume(args);
        else if (name === "read_local_mac_auth_state" && objectWith(args, [])) value = publicState(authState());
        else throw failure(400, "unsupported_authentication_tool");
        return { content: [{ type: "text", text: JSON.stringify(value) }] };
      } catch (error) { return { content: [{ type: "text", text: error.code ?? "authentication_failed" }], isError: true }; }
    },
  };
  const server = http.createServer(async (req, res) => {
    const send = (status, body) => { res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify(body)); };
    if (req.headers.origin || req.headers["transfer-encoding"]) { send(403, { error: "local_transport_required" }); return; }
    if (req.method === "GET" && req.url === "/v1/auth/state") { send(200, publicState(authState())); return; }
    if (req.method !== "POST" || !["/v1/auth/prepare-sign-in", "/v1/auth/sign-in-key", "/mcp"].includes(req.url)) { send(404, { error: "not_found" }); return; }
    try {
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > BODY_LIMIT) { send(413, { error: "request_too_large" }); return; }
        chunks.push(chunk);
      }
      const body = Buffer.concat(chunks).toString("utf8");
      if (req.url === "/mcp") {
        const response = await handleMcpRequest({ method: "POST", path: "/mcp", body }, { tools });
        res.writeHead(response.status, { ...response.headers, "cache-control": "no-store" }); res.end(response.body); return;
      }
      let input;
      try { input = JSON.parse(body); } catch { throw failure(400, "invalid_json"); }
      if (req.url === "/v1/auth/prepare-sign-in") send(201, prepare(input));
      else if (objectWith(input, ["secret_ref"])) send(200, await consume(input));
      else { const prepared = prepare(input); send(200, await consume({ secret_ref: prepared.secret_ref })); }
    } catch (error) { if (!res.headersSent && !res.destroyed) send(error.status ?? 500, { error: error.code ?? "authentication_failed" }); }
  });
  server.requestTimeout = 15_000;
  server.headersTimeout = 10_000;
  server.maxConnections = 16;
  let socketStat;
  try {
    await new Promise((resolve, reject) => { server.once("error", reject); server.listen(socketPath, resolve); });
    fs.chmodSync(socketPath, 0o600);
    socketStat = fs.lstatSync(socketPath);
  } catch (error) { clearInterval(timer); server.close(); throw error; }
  return {
    socketPath,
    close() {
      if (closed) return;
      closed = true;
      clearInterval(timer);
      references.clear();
      server.closeAllConnections();
      server.close();
      try { const stat = fs.lstatSync(socketPath); if (stat.dev === socketStat.dev && stat.ino === socketStat.ino) fs.unlinkSync(socketPath); } catch {}
    },
  };
}

module.exports = { startLocalAuthServer, authSocketPath };

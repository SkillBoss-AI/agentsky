"use strict";

const fs = require("node:fs");
const path = require("node:path");
const net = require("node:net");
const { createHash, randomBytes } = require("node:crypto");
const { spawn } = require("node:child_process");

/** Convert a selected subscription seed to the existing pool executor's private store. */
function subscriptionSeed(provider, credential) {
  if (provider === "anthropic") {
    let token = credential;
    let login;
    if (credential.trim().startsWith("{")) {
      try { login = JSON.parse(credential).claudeAiOauth; token = login?.accessToken; } catch {}
    }
    if (typeof token !== "string" || !token.startsWith("sk-ant-oat")) throw new Error("A Claude subscription token is required");
    return { type: "claude", access_token: token, disabled: false,
      ...(login?.refreshToken ? { refresh_token: login.refreshToken } : {}),
      ...(Number.isFinite(login?.expiresAt) ? { expired: new Date(login.expiresAt).toISOString() } : {}),
    };
  }
  if (provider !== "openai") throw new Error("Unsupported subscription provider");
  let auth;
  try { auth = JSON.parse(credential); } catch { throw new Error("A Codex subscription login is required"); }
  const tokens = auth.tokens;
  if (!tokens?.access_token || !tokens.refresh_token || !tokens.account_id) throw new Error("A complete Codex subscription login is required");
  let expired;
  try {
    const claims = JSON.parse(Buffer.from(tokens.access_token.split(".")[1], "base64url").toString());
    if (Number.isFinite(claims.exp)) expired = new Date(claims.exp * 1000).toISOString();
  } catch {}
  return {
    type: "codex", access_token: tokens.access_token, refresh_token: tokens.refresh_token,
    account_id: tokens.account_id, id_token: tokens.id_token ?? "", disabled: false,
    ...(expired ? { expired } : {}),
    ...(typeof auth.last_refresh === "string" ? { last_refresh: auth.last_refresh } : {}),
  };
}

function privateDirectory(directory) {
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const stat = fs.lstatSync(directory);
  if (!stat.isDirectory() || stat.isSymbolicLink() || (stat.mode & 0o077)) throw new Error("Subscription directory must be private");
}

function privateWrite(file, data) {
  const temporary = `${file}.${randomBytes(8).toString("hex")}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(data), { mode: 0o600, flag: "wx" });
  fs.renameSync(temporary, file);
}

async function availablePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

/** One isolated subscription executor, with no platform credentials or other accounts. */
async function startSubscriptionAdapter({ binary, provider, credential, directory, identity, key = randomBytes(32).toString("hex"), port, allowRefresh = true, spawnProcess = spawn }) {
  if (port !== undefined) {
    const probe = net.createServer();
    try { await new Promise((resolve, reject) => { probe.once("error", reject); probe.listen(port, "127.0.0.1", resolve); }); }
    catch { throw new Error("Subscription adapter port is already owned"); }
    await new Promise((resolve) => probe.close(resolve));
  }
  const seed = subscriptionSeed(provider, credential);
  if (!allowRefresh) {
    delete seed.refresh_token;
    if (seed.expired && Date.parse(seed.expired) <= Date.now()) throw new Error("Refresh the subscription in its native CLI, then try again");
  }
  privateDirectory(directory);
  const authDirectory = path.join(directory, "auth");
  privateDirectory(authDirectory);
  const revision = createHash("sha256").update(`${provider}\0${identity ?? ""}\0${allowRefresh}\0${credential}`).digest("hex");
  const marker = path.join(directory, "identity.json");
  let previous;
  try { previous = JSON.parse(fs.readFileSync(marker, "utf8")); } catch {}
  if (previous && previous.kind !== "agentsky-subscription-adapter") throw new Error("Subscription directory has another owner");
  if (!previous && (fs.readdirSync(directory).some((name) => name !== "auth") || fs.readdirSync(authDirectory).length)) throw new Error("Subscription directory has another owner");
  const authFile = path.join(authDirectory, "account.json");
  if (previous?.revision !== revision || !fs.existsSync(authFile)) {
    privateWrite(marker, { kind: "agentsky-subscription-adapter", revision: null });
    for (const entry of fs.readdirSync(authDirectory)) fs.rmSync(path.join(authDirectory, entry), { recursive: true, force: true });
    privateWrite(authFile, seed);
    privateWrite(marker, { kind: "agentsky-subscription-adapter", revision });
  }
  const selectedPort = port ?? await availablePort();
  const origin = `http://127.0.0.1:${selectedPort}`;
  const config = path.join(directory, "config.json");
  privateWrite(config, {
    host: "127.0.0.1", port: selectedPort, "auth-dir": authDirectory,
    "api-keys": [key], "request-retry": 0, "max-retry-credentials": 1,
    "remote-management": { "allow-remote": false, "secret-key": "", "disable-control-panel": true },
    "logging-to-file": false, "request-log": false, "usage-statistics-enabled": false,
  });
  const env = { PATH: process.env.PATH, HOME: directory, TMPDIR: process.env.TMPDIR };
  for (const name of ["HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy", "NO_PROXY", "no_proxy", "SSL_CERT_FILE", "NODE_EXTRA_CA_CERTS", "REQUESTS_CA_BUNDLE", "NODE_USE_ENV_PROXY"]) {
    if (process.env[name]) env[name] = process.env[name];
  }
  const child = spawnProcess(binary, ["--config", config, "--local-model"], { cwd: directory, env, stdio: "ignore" });
  let failed = false;
  child.once("error", () => { failed = true; });
  let closing;
  const close = () => closing ??= (async () => {
    if (child.exitCode !== null || child.signalCode !== null || failed) return;
    await new Promise((resolve) => {
      const timer = setTimeout(() => { child.kill("SIGKILL"); }, 5000);
      child.once("close", () => { clearTimeout(timer); resolve(); });
      child.kill("SIGTERM");
    });
  })();
  try {
    const deadline = Date.now() + 30_000;
    while (Date.now() < deadline) {
      if (failed || child.exitCode !== null || child.signalCode !== null) throw new Error("Subscription adapter could not start");
      try {
        const response = await fetch(`${origin}/v1/models`, { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(500) });
        const catalog = response.ok ? await response.json() : null;
        if (catalog?.data?.length) return { origin, key, close };
      } catch {}
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error("Subscription adapter did not become ready");
  } catch (error) {
    await close();
    throw error;
  }
}

const activeAdapters = new Map();

/** Share one local refresh/transport owner among simultaneous turns on the same account. */
async function acquireSubscriptionAdapter(options) {
  const revision = createHash("sha256").update(`${options.provider}\0${options.credential}`).digest("hex");
  let entry = activeAdapters.get(options.directory);
  if (entry && entry.revision !== revision) throw new Error("Finish the active subscription turns before changing this account");
  if (!entry) {
    entry = { revision, references: 0, pending: startSubscriptionAdapter(options) };
    activeAdapters.set(options.directory, entry);
  }
  entry.references += 1;
  let adapter;
  try { adapter = await entry.pending; }
  catch (error) { if (activeAdapters.get(options.directory) === entry) activeAdapters.delete(options.directory); throw error; }
  let released = false;
  return { origin: adapter.origin, key: adapter.key, close: async () => {
    if (released) return;
    released = true;
    entry.references -= 1;
    if (entry.references === 0) {
      if (activeAdapters.get(options.directory) === entry) activeAdapters.delete(options.directory);
      await adapter.close();
    }
  } };
}

module.exports = { subscriptionSeed, startSubscriptionAdapter, acquireSubscriptionAdapter };

if (require.main === module) {
  let input = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (chunk) => { input += chunk; });
  process.stdin.on("end", async () => {
    try {
      const adapter = await startSubscriptionAdapter(JSON.parse(input));
      process.stdout.write("ready\n");
      const parent = process.ppid;
      const shutdown = async () => { await adapter.close(); process.exit(0); };
      setInterval(() => { if (process.ppid !== parent) void shutdown(); }, 1000).unref();
      process.once("SIGTERM", shutdown);
      process.once("SIGINT", shutdown);
    } catch {
      process.stderr.write("Subscription adapter unavailable\n");
      process.exit(1);
    }
  });
}

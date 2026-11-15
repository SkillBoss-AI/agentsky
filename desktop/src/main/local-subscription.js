"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { acquireSubscriptionAdapter } = require("./subscription-adapter.cjs");
const { startLimitRelay } = require("./limit-relay");
const { gatewayLaunch } = require("./local-gateway");
const { describeLocalRun } = require("../shared/local-run.cjs");
const { createHash } = require("node:crypto");
const { CodexServer } = require("./local-codex-server");

const nativeAuthReads = new Map();

function nativeAuthChanged() {
  return Object.assign(new Error("The Codex account changed or signed out. Start the turn again."), { code: "required_action" });
}

function authIdentity(value) {
  const config = value.config ?? {};
  const provider = config.model_provider ?? "openai";
  const context = createHash("sha256").update(JSON.stringify({ provider, definition: config.model_providers?.[provider], openai: config.openai_base_url, chatgpt: config.chatgpt_base_url, routing: value.account?.workspaceRouting })).digest("hex");
  if (value.auth.requiresOpenaiAuth === false) return `provider:${context}`;
  if (value.auth.authMethod === "chatgpt" && value.account?.workspaceRouting?.chatgptAccountId && value.auth.authToken) {
    let claims;
    try { claims = JSON.parse(Buffer.from(value.auth.authToken.split(".")[1], "base64url")); } catch { throw nativeAuthChanged(); }
    const actor = claims["https://api.openai.com/auth"]?.chatgpt_user_id ?? claims.sub;
    if (typeof actor !== "string" || !actor) throw nativeAuthChanged();
    return `chatgpt:${context}:${createHash("sha256").update(actor).digest("hex")}`;
  }
  if (value.auth.authMethod === "apikey" && value.auth.authToken) return `apikey:${context}:${createHash("sha256").update(value.auth.authToken).digest("hex")}`;
  throw nativeAuthChanged();
}

/** Acquire native access through the original native credential owner; only access tokens enter the private process. */
function codexNativeCredentials({ binary, cwd, env = process.env, args = [], isCurrent = () => true, serverFactory = options => new CodexServer(options) }) {
  let expected = null;
  let closed = false;
  const servers = new Set();
  const current = () => { if (closed || !isCurrent()) throw nativeAuthChanged(); };
  const read = async (refreshToken = false) => {
    current();
    const server = serverFactory({ binary, cwd, env, args });
    servers.add(server);
    try {
      await server.initialize();
      current();
      const auth = await server.request("getAuthStatus", { includeToken: true, refreshToken });
      if (refreshToken) { current(); return { auth }; }
      const account = await server.request("account/read", { refreshToken: false });
      const { config } = await server.request("config/read", { includeLayers: false });
      current();
      return { auth, account, config };
    } finally { await server.close(); servers.delete(server); }
  };
  const acquire = async (refresh = false, previousAccountId = null) => {
    const configured = env.CODEX_HOME || path.join(env.HOME || os.homedir(), ".codex");
    let key;
    try { key = fs.realpathSync(configured); } catch { key = path.resolve(configured); }
    const previous = nativeAuthReads.get(key) ?? Promise.resolve();
    const attempt = previous.catch(() => {}).then(async () => {
      const before = await read();
      const identity = authIdentity(before);
      if ((expected && identity !== expected) || (previousAccountId && before.account?.workspaceRouting?.chatgptAccountId !== previousAccountId)) throw nativeAuthChanged();
      const refreshed = refresh ? await read(true) : before;
      const after = await read();
      current();
      if (authIdentity(after) !== identity || refreshed.auth.authMethod !== after.auth.authMethod || refreshed.auth.authToken !== after.auth.authToken) throw nativeAuthChanged();
      expected ??= identity;
      return after;
    });
    nativeAuthReads.set(key, attempt);
    try { return await attempt; }
    finally { if (nativeAuthReads.get(key) === attempt) nativeAuthReads.delete(key); }
  };
  return {
    acquire,
    async install(server) {
      const value = await acquire();
      if (value.auth.requiresOpenaiAuth === false) return;
      const params = value.auth.authMethod === "apikey"
        ? { type: "apiKey", apiKey: value.auth.authToken }
        : { type: "chatgptAuthTokens", accessToken: value.auth.authToken, chatgptAccountId: value.account.workspaceRouting.chatgptAccountId, chatgptPlanType: value.account.account?.planType ?? null };
      current();
      await server.request("account/login/start", params);
      await acquire();
    },
    async refresh(params) {
      const value = await acquire(true, params?.previousAccountId);
      if (value.auth.authMethod !== "chatgpt") throw nativeAuthChanged();
      return { accessToken: value.auth.authToken, chatgptAccountId: value.account.workspaceRouting.chatgptAccountId, chatgptPlanType: value.account.account?.planType ?? null };
    },
    close() { closed = true; for (const server of servers) void server.close(); },
  };
}

/** The other provider's subscription a selected model spends through the other harness's login, or null for the harness's own. */
function localSubscriptionProvider(agent, model) {
  const run = describeLocalRun({ harness: agent, model });
  return run.signInAgent !== agent ? run.provider : null;
}

/** Read the native login inside the main process; credentials never enter the renderer. */
async function nativeSubscriptionCredential(provider, { home = os.homedir(), env = process.env, run = promisify(execFile) } = {}) {
  if (provider === "openai") return fs.readFileSync(path.join(env.CODEX_HOME || path.join(home, ".codex"), "auth.json"), "utf8");
  if (env.CLAUDE_CODE_OAUTH_TOKEN?.trim()) return env.CLAUDE_CODE_OAUTH_TOKEN.trim();
  let raw;
  let parsed;
  try {
    raw = fs.readFileSync(path.join(env.CLAUDE_CONFIG_DIR || path.join(home, ".claude"), ".credentials.json"), "utf8");
    parsed = JSON.parse(raw);
  } catch {}
  if (!parsed?.claudeAiOauth?.accessToken && env.CLAUDE_CONFIG_DIR && path.resolve(env.CLAUDE_CONFIG_DIR) !== path.join(home, ".claude")) throw new Error("Sign in to the selected Claude Code configuration first");
  if (!parsed?.claudeAiOauth?.accessToken && process.platform === "darwin") {
    try {
      raw = (await run("/usr/bin/security", ["find-generic-password", "-s", "Claude Code-credentials", "-w"], { timeout: 10_000, maxBuffer: 1024 * 1024 })).stdout;
      parsed = JSON.parse(raw);
    } catch { throw new Error("Sign in to Claude Code on this Mac first"); }
  }
  if (!parsed?.claudeAiOauth?.accessToken) throw new Error("Sign in to Claude Code on this Mac first");
  return raw;
}

/** Launch a local cross-provider turn through the same isolated executor as cloud pods. */
async function localSubscriptionLaunch(agent, model, { home = os.homedir(), env = process.env, binary, directory, credential: readCredential = nativeSubscriptionCredential, start = acquireSubscriptionAdapter, isCurrent = () => true } = {}) {
  const provider = localSubscriptionProvider(agent, model);
  if (!provider) return null;
  if (!isCurrent()) throw new Error("The device authorization changed");
  const credential = await readCredential(provider, { home, env });
  if (!isCurrent()) throw new Error("The device authorization changed");
  const executable = binary || (process.resourcesPath
    ? path.join(process.resourcesPath, "subscription-adapter")
    : path.join(__dirname, "../../native/subscription-adapter", process.arch, "CLIProxyAPI"));
  const adapter = await start({ binary: executable, provider, credential, allowRefresh: false, directory: directory || path.join(home, ".agentsky", "subscription-adapter", agent) });
  let relay;
  try { relay = await startLimitRelay({ target: adapter.origin, provider }); }
  catch (error) { await adapter.close(); throw error; }
  const launch = gatewayLaunch(agent, { token: adapter.key, model, baseUrl: relay.origin, subscription: true }, env);
  return { launch, limit: relay.limit, close: async () => { await relay.close(); await adapter.close(); } };
}

module.exports = { localSubscriptionProvider, nativeSubscriptionCredential, localSubscriptionLaunch, codexNativeCredentials };

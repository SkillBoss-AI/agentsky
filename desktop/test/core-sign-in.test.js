"use strict";

// The sign-in journeys of the Mac core suite, one process instead of one per file.
// Each block below was its own test file (test diet, 2026-11-09): login, api-key-login, local-auth-server, device-authentication, first-sign-in-import, onboarding-workspace.

const { describe: coreGroup } = require("node:test");

coreGroup("login", () => {
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");

const { Login, LoginCancelled, MAC_SIGN_IN_SCOPES } = require("../src/main/login");

function loginWith({ browser, namesNoScopes = false, exchange = () => ({ status: 200, body: { token: "ast_new", user: { id: "person-a", email: "a@b.test" } } }) }) {
  const exchanges = [];
  const login = new Login({
    apiBase: "https://api.test/v1",
    authorizeBase: "https://console.test",
    clientName: "AgentSky for Mac",
    ...(namesNoScopes ? {} : { scopes: MAC_SIGN_IN_SCOPES }),
    timeoutMs: 2000,
    openExternal: (url) => browser(new URL(url)),
    fetch: async (url, init) => {
      const body = JSON.parse(init.body);
      exchanges.push({ url, body });
      const answer = exchange(body);
      return new Response(JSON.stringify(answer.body), { status: answer.status });
    },
  });
  return { login, exchanges };
}

const callback = (authorize, params) => fetch(`http://127.0.0.1:${authorize.searchParams.get("port")}/callback?${new URLSearchParams(params)}`);

test("the browser gets a challenge, never the verifier; the code is exchanged with the verifier", async () => {
  let authorize;
  const { login, exchanges } = loginWith({
    browser: async (url) => {
      authorize = url;
      await callback(url, { code: "granted-code-0123456789", state: url.searchParams.get("state") });
    },
  });
  assert.deepEqual(await login.begin(), { token: "ast_new", email: "a@b.test", userId: "person-a" });
  assert.equal(authorize.origin + authorize.pathname, "https://console.test/cli/authorize");
  assert.equal(authorize.searchParams.get("scopes"), "read,write,admin");
  assert.equal(authorize.searchParams.get("client"), "mac");
  assert.equal(authorize.searchParams.has("verifier"), false);
  assert.equal(exchanges[0].url, "https://api.test/v1/cli/token-exchange");
  assert.equal(exchanges[0].body.code, "granted-code-0123456789");
  assert.equal(exchanges[0].body.clientName, "AgentSky for Mac");
  assert.equal(crypto.createHash("sha256").update(exchanges[0].body.verifier).digest("base64url"), authorize.searchParams.get("challenge"));
  assert.equal(login.pending, false);
});

test("admin is asked for only by name: a client that names no scopes asks for read and write", async () => {
  let authorize;
  const { login } = loginWith({
    namesNoScopes: true,
    browser: async (url) => {
      authorize = url;
      await callback(url, { code: "granted-code-0123456789", state: url.searchParams.get("state") });
    },
  });
  await login.begin();
  assert.equal(MAC_SIGN_IN_SCOPES, "read,write,admin");
  assert.equal(authorize.searchParams.get("scopes"), "read,write");
});

test("a callback with the wrong state is refused and the real one still completes", async () => {
  const statuses = [];
  let visited;
  const { login, exchanges } = loginWith({
    browser: (url) => {
      visited = (async () => {
        statuses.push((await callback(url, { code: "forged-code-0123456789", state: "not-ours" })).status);
        statuses.push((await callback(url, { code: "granted-code-0123456789", state: url.searchParams.get("state") })).status);
      })();
    },
  });
  await login.begin();
  await visited;
  assert.deepEqual(statuses, [400, 200]);
  assert.equal(exchanges.length, 1);
  assert.equal(exchanges[0].body.code, "granted-code-0123456789");
});

test("cancelling ends the attempt without exchanging anything", async () => {
  const { login, exchanges } = loginWith({ browser: async () => {} });
  const attempt = login.begin();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(login.pending, true);
  login.cancel();
  await assert.rejects(attempt, LoginCancelled);
  assert.equal(login.pending, false);
  assert.equal(exchanges.length, 0);
});

test("a refused exchange is not a sign-in and says why", async () => {
  const { login } = loginWith({
    browser: async (url) => { await callback(url, { code: "granted-code-0123456789", state: url.searchParams.get("state") }); },
    exchange: () => ({ status: 400, body: { error: { code: "invalid_grant", message: "grant expired" } } }),
  });
  await assert.rejects(login.begin(), /grant expired/);
});

test("signing out revokes the one live key the token was minted as, and nothing else", async () => {
  const { revokeOwnKey } = require("../src/main/login");
  const calls = [];
  const api = { request: async (method, url) => {
    calls.push(`${method} ${url}`);
    if (method === "GET") return { api_keys: [
      { id: "key_old", token_prefix: "ast_AbCdEf", revoked_at: "2026-10-01T00:00:00Z" },
      { id: "key_mac", token_prefix: "ast_AbCdEf", revoked_at: null },
      { id: "key_cli", token_prefix: "ast_Zz9999", revoked_at: null },
    ] };
    return {};
  } };
  assert.deepEqual(await revokeOwnKey(api, "ast_AbCdEf123456"), { status: "confirmed" });
  assert.deepEqual(calls, ["GET /api_keys", "POST /api_keys/key_mac/revoke"]);

  calls.length = 0;
  assert.deepEqual(await revokeOwnKey(api, "ast_Unknown000"), { status: "unconfirmed", reason: "key_not_found" });
  assert.deepEqual(calls, ["GET /api_keys"]);

  const down = { request: async () => { throw new Error("offline"); } };
  assert.deepEqual(await revokeOwnKey(down, "ast_AbCdEf123456"), { status: "unconfirmed", reason: "request_failed" });
  const hung = { request: () => new Promise(() => {}) };
  assert.deepEqual(await revokeOwnKey(hung, "ast_AbCdEf123456", 20), { status: "unconfirmed", reason: "timeout" });
  assert.deepEqual(await revokeOwnKey(api, null), { status: "not_required", reason: "no_token" });
});


const { Api } = require("../src/main/api");
const { signOutWithRevocation } = require("../src/main/login");
const OLD_TOKEN = "ast_synthetic_old_token";
const ownKey = { id: "key_mac", token_prefix: "ast_synthetic_old", revoked_at: null };
const response = (body) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
const deferred = () => {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
};
const nextTurn = () => new Promise((resolve) => setImmediate(resolve));

function signOutWorld(fetch) {
  let saved = { token: OLD_TOKEN };
  const snapshots = [];
  let tokenReads = 0;
  const store = { read: () => saved };
  const api = new Api({ apiBase: "https://api.test/v1", userAgent: "test", token: () => { tokenReads += 1; return saved?.token; }, fetch });
  return { api, store, snapshots, signedOut: (result) => { saved = null; snapshots.push(result); }, replace: (token) => { saved = token ? { token } : null; }, tokenReads: () => tokenReads };
}

test("a late GET after the deadline cannot post a revoke after local auth is cleared", async () => {
  const get = deferred();
  const calls = [];
  const world = signOutWorld(async (url, init) => { calls.push({ url, init }); return get.promise; });
  assert.deepEqual(await signOutWithRevocation(world.api, world.store, world.signedOut, 15), { status: "unconfirmed", reason: "timeout" });
  assert.equal(world.store.read(), null);
  assert.equal(calls[0].init.signal.aborted, true);
  get.resolve(response({ api_keys: [ownKey] }));
  await nextTurn();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].init.method, "GET");
  assert.equal(calls[0].init.headers.authorization, `Bearer ${OLD_TOKEN}`);
  assert.equal(world.tokenReads(), 0);
});

test("a timed-out POST is unconfirmed, cancels its request and still finishes local sign-out", async () => {
  const post = deferred();
  const started = deferred();
  const calls = [];
  const world = signOutWorld(async (url, init) => {
    calls.push({ url, init });
    if (init.method === "GET") return response({ api_keys: [ownKey] });
    started.resolve();
    return post.promise;
  });
  const pending = signOutWithRevocation(world.api, world.store, world.signedOut, 100);
  await started.promise;
  const result = await pending;
  assert.deepEqual(result, { status: "unconfirmed", reason: "timeout" });
  assert.equal(world.store.read(), null);
  assert.equal(calls[1].init.signal.aborted, true);
  assert.equal(calls[0].init.signal, calls[1].init.signal);
  post.resolve(response({}));
  await nextTurn();
  assert.deepEqual(world.snapshots, [result]);
  assert.ok(calls.every((call) => call.init.headers.authorization === `Bearer ${OLD_TOKEN}`));
  assert.equal(world.tokenReads(), 0);
});

test("a confirmed revoke acknowledges only the captured key and signs out locally", async () => {
  const calls = [];
  const world = signOutWorld(async (url, init) => {
    calls.push({ url, init });
    return response(init.method === "GET" ? { api_keys: [ownKey, { id: "other", token_prefix: "ast_other", revoked_at: null }] } : {});
  });
  assert.deepEqual(await signOutWithRevocation(world.api, world.store, world.signedOut), { status: "confirmed" });
  assert.deepEqual(calls.map((call) => call.url), ["https://api.test/v1/api_keys", "https://api.test/v1/api_keys/key_mac/revoke"]);
  assert.equal(world.store.read(), null);
  assert.ok(calls.every((call) => !("x-universe" in call.init.headers)));
});

test("offline sign-out clears local auth and exposes unconfirmed revocation", async () => {
  const world = signOutWorld(async () => { throw new Error("fetch failed"); });
  assert.deepEqual(await signOutWithRevocation(world.api, world.store, world.signedOut), { status: "unconfirmed", reason: "unreachable" });
  assert.equal(world.store.read(), null);
  assert.deepEqual(world.snapshots, [{ status: "unconfirmed", reason: "unreachable" }]);
});

for (const [name, keys, reason] of [
  ["missing", [], "key_not_found"],
  ["ambiguous", [ownKey, { ...ownKey, id: "duplicate" }], "ambiguous_key"],
]) test(`a ${name} matching key is never revoked`, async () => {
  const calls = [];
  const world = signOutWorld(async (_url, init) => { calls.push(init); return response({ api_keys: keys }); });
  assert.deepEqual(await signOutWithRevocation(world.api, world.store, world.signedOut), { status: "unconfirmed", reason });
  assert.equal(calls.length, 1);
  assert.equal(world.store.read(), null);
});

test("a newer sign-in neither authenticates the old revoke nor gets cleared by it", async () => {
  const get = deferred();
  const calls = [];
  const world = signOutWorld(async (url, init) => {
    calls.push({ url, init });
    return init.method === "GET" ? get.promise : response({});
  });
  const pending = signOutWithRevocation(world.api, world.store, world.signedOut);
  world.replace("ast_synthetic_new_token");
  get.resolve(response({ api_keys: [ownKey] }));
  assert.deepEqual(await pending, { status: "confirmed" });
  assert.deepEqual(world.store.read(), { token: "ast_synthetic_new_token" });
  assert.deepEqual(world.snapshots, []);
  assert.ok(calls.every((call) => call.init.headers.authorization === `Bearer ${OLD_TOKEN}`));
  assert.equal(world.tokenReads(), 0);
});

function exchangeLogin(fetchExchange, options = {}) {
  let entered;
  let callbackResult;
  const started = new Promise((resolve) => { entered = resolve; });
  const login = new Login({
    apiBase: "https://api.test/v1",
    authorizeBase: "https://console.test",
    clientName: "AgentSky for Mac",
    timeoutMs: 1000,
    exchangeTimeoutMs: 40,
    ...options,
    openExternal: (url) => {
      const authorize = new URL(url);
      callbackResult = callback(authorize, { code: "granted-code", state: authorize.searchParams.get("state") });
      callbackResult.catch(() => {});
    },
    fetch: (url, init) => {
      entered(init);
      return fetchExchange(url, init);
    },
  });
  return { login, started, callbackResult: () => callbackResult };
}

test("the exchange remains pending and cancel rejects even when transport ignores abort", async () => {
  let complete;
  const { login, started, callbackResult } = exchangeLogin(() => new Promise((resolve) => { complete = resolve; }), { exchangeTimeoutMs: 1000 });
  const pending = login.begin();
  const init = await started;
  assert.equal(login.pending, true);
  const rejected = assert.rejects(pending, LoginCancelled);
  login.cancel();
  await rejected;
  assert.equal(init.signal.aborted, true);
  assert.equal(login.pending, false);
  complete(new Response(JSON.stringify({ token: "ast_late" })));
  assert.equal((await callbackResult()).status, 400);
  assert.equal(login.pending, false);
});

for (const stage of ["fetch", "body"]) {
  test(`a stalled exchange ${stage} releases sign-in and reports failure to the browser`, async () => {
    const { login, started, callbackResult } = exchangeLogin(() => stage === "fetch"
      ? new Promise(() => {})
      : Promise.resolve({ ok: true, json: () => new Promise(() => {}) }));
    const pending = login.begin().then(() => "unexpected-success", (error) => error.message);
    const init = await started;
    const outcome = await Promise.race([pending, new Promise((resolve) => setTimeout(() => resolve("still-hung"), 300))]);
    assert.match(outcome, /Can't reach AgentSky/);
    assert.equal(login.pending, false);
    assert.equal(init.signal.aborted, true);
    const response = await callbackResult();
    assert.equal(response.status, 400);
    assert.match(await response.text(), /could not be completed/);
  });
}

test("retry cancels the old exchange and a late result cannot end the new attempt", async () => {
  const requests = [];
  let firstStarted;
  const firstReady = new Promise((resolve) => { firstStarted = resolve; });
  let secondStarted;
  const secondReady = new Promise((resolve) => { secondStarted = resolve; });
  const { login } = exchangeLogin(() => new Promise((resolve) => {
    requests.push(resolve);
    (requests.length === 1 ? firstStarted : secondStarted)();
  }), { exchangeTimeoutMs: 1000 });
  const first = login.begin();
  const firstRejected = assert.rejects(first, LoginCancelled);
  await firstReady;
  const second = login.begin();
  await firstRejected;
  await secondReady;
  requests[0](new Response(JSON.stringify({ token: "ast_old" })));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(login.pending, true);
  requests[1](new Response(JSON.stringify({ token: "ast_new" })));
  assert.equal((await second).token, "ast_new");
  assert.equal(login.pending, false);
});

test("a synchronous browser launch failure releases the attempt", async () => {
  const { login } = loginWith({ browser: () => { throw new Error("browser unavailable"); } });
  await assert.rejects(login.begin(), /browser unavailable/);
  assert.equal(login.pending, false);
});

test("a browser that will not open hands over the link and keeps the sign-in waiting", async () => {
  const links = [];
  const login = new Login({
    apiBase: "https://api.test/v1", authorizeBase: "https://console.test", clientName: "AgentSky for Mac", timeoutMs: 200,
    fetch: async () => { throw new Error("no exchange"); },
    openExternal: async () => { throw new Error("Failed to open URL"); },
    onOpenFailed: (url) => links.push(url),
  });
  const started = login.begin();
  started.catch(() => {});
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(links.length, 1);
  assert.match(links[0], /^https:\/\/console\.test\/cli\/authorize\?/);
  await assert.rejects(started, /timed out/);
});
});

coreGroup("api-key-login", () => {
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { Api } = require("../src/main/api");
const { AuthStore } = require("../src/main/auth-store");
const { signOutWithRevocation } = require("../src/main/login");
const { validateApiKey, enrichCredentialIdentity } = require("../src/main/api-key-login");

const key = "ast_synthetic_personal_key";
const identity = { auth: "token", restriction: null, account_access: true, credential_universe: null, universe: { isPersonal: true }, scopes: ["read", "write"], user: { id: "person", email: "person@example.test" } };

function world(body = identity, desktopStatus = 200) {
  const requests = [];
  const fetch = async (url, init) => {
    requests.push({ url, init });
    return new Response(JSON.stringify(url.endsWith("/whoami") ? body : {}), { status: url.endsWith("/whoami") ? 200 : desktopStatus });
  };
  const client = (apiBase) => new Api({ apiBase, fetch, token: () => "old-credential", universe: () => "old-workspace", userAgent: "test" });
  return { requests, api: client("https://api.example.test/v1") };
}

test("one key validates both authorities without changing the selected credential or workspace", async () => {
  const state = world();
  const credential = await validateApiKey({ ...state, key: ` ${key}\n` });
  assert.deepEqual(credential, { token: key, userId: identity.user.id, email: identity.user.email, credentialSource: "api-key" });
  assert.deepEqual(state.requests.map(({ url }) => url), ["https://api.example.test/v1/whoami", "https://api.example.test/v1/consumer/workspaces"]);
  for (const { init } of state.requests) {
    assert.equal(init.method, "GET");
    assert.equal(init.headers.authorization, `Bearer ${key}`);
    assert.equal(init.headers["x-universe"], undefined);
  }
});

test("malformed, restricted, read-only and organization keys never reach the desktop", async () => {
  for (const body of [{ ...identity, restriction: {} }, { ...identity, scopes: ["read"] }, { ...identity, universe: { isPersonal: false } }, { ...identity, user: null }]) {
    const state = world(body);
    await assert.rejects(validateApiKey({ ...state, key }), /personal.*write/);
    assert.equal(state.requests.length, 1);
  }
  const state = world();
  await assert.rejects(validateApiKey({ ...state, key: "invalid" }), /valid AgentSky/);
  assert.equal(state.requests.length, 0);
});

test("an unlinked account and a transient failure explain recovery without echoing the key", async () => {
  for (const [status, expected] of [[409, /agentsky.dev once/], [503, /connection/], [401, /not valid/], [403, /personal.*write/]]) {
    await assert.rejects(validateApiKey({ ...world(identity, status), key }), (error) => {
      assert.match(error.message, expected);
      assert.ok(!error.message.includes(key));
      return true;
    });
  }
});

test("cancellation after verification refuses to return a credential", async () => {
  const controller = new AbortController();
  const api = { request: async (method, route) => { if (route === "/whoami") return identity; controller.abort(); } };
  await assert.rejects(validateApiKey({ key, api, signal: controller.signal }), { name: "AbortError" });
});

test("a saved personal key survives relaunch and sign-out forgets it without revoking it", async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "agentsky-key-test-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const file = path.join(directory, "auth.json");
  new AuthStore({ file }).write(await validateApiKey({ ...world(), key }));
  const disk = JSON.parse(fs.readFileSync(file, "utf8"));
  const legacyToken = disk.format === 2 ? disk.token : null;
  assert.equal(legacyToken, null, "older clients must refuse imported keys rather than treating them as revocable desktop keys");
  const store = new AuthStore({ file });
  assert.equal(store.read().credentialSource, "api-key");
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  let networkCalls = 0;
  const result = await signOutWithRevocation({ request: async () => { networkCalls += 1; } }, store, () => store.clear());
  assert.deepEqual(result, { status: "retained" });
  assert.equal(networkCalls, 0);
  assert.equal(fs.existsSync(file), false);
});

test("a failed credential save does not change the in-memory account", async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "agentsky-key-write-test-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const store = new AuthStore({ file: directory });
  assert.throws(() => store.write({ token: key, credentialSource: "api-key" }));
  assert.equal(store.read(), null);
});

test("a failed credential deletion retains the account until sign-out can be retried", (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "agentsky-key-clear-test-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const file = path.join(directory, "auth.json");
  const store = new AuthStore({ file });
  store.write({ token: key, userId: "original", credentialSource: "api-key" });
  const prior = store.read();
  const disk = fs.readFileSync(file, "utf8");
  const original = fs.rmSync;
  const injected = t.mock.method(fs, "rmSync", (target, options) => {
    if (target === file) throw Object.assign(new Error("permission denied"), { code: "EACCES" });
    return original(target, options);
  });
  try {
    assert.throws(() => store.clear(), { code: "EACCES" });
    assert.equal(store.memory, prior);
    assert.equal(store.read(), prior);
    assert.equal(fs.readFileSync(file, "utf8"), disk);
    assert.deepEqual(new AuthStore({ file }).read(), prior);
  } finally { injected.mock.restore(); }
  store.clear();
  assert.equal(store.memory, null);
  assert.equal(store.read(), null);
  assert.equal(fs.existsSync(file), false);
});


test("a personal key with no email retains its stable principal across relaunch", async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "agentsky-principal-test-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const file = path.join(directory, "auth.json");
  const credential = await validateApiKey({ ...world({ ...identity, user: { id: "person-no-email", email: null } }), key });
  new AuthStore({ file }).write(credential);
  const saved = new AuthStore({ file }).read();
  assert.deepEqual(saved, { token: key, email: null, userId: "person-no-email", credentialSource: "api-key", localCredentialId: saved.localCredentialId });
  assert.match(saved.localCredentialId, /^[0-9a-f-]{36}$/);
});

test("legacy credentials acquire only their captured identity and retain their existing account fields", async () => {
  let credential = { token: key, email: null, credentialSource: "api-key" };
  let notices = 0;
  const store = { read: () => credential, write: (next) => { credential = next; } };
  const api = { request: async (method, route, body, options) => {
    assert.equal(route, "/whoami");
    assert.equal(options.bearerToken, key);
    assert.equal(options.workspace, null);
    return identity;
  } };
  assert.equal(await enrichCredentialIdentity({ store, api, generation: 4, currentGeneration: () => 4, onChanged: () => { notices++; } }), true);
  assert.deepEqual(credential, { token: key, email: null, userId: "person", credentialSource: "api-key" });
  assert.equal(notices, 1);
});

test("identity enrichment ignores replacement credentials and same-token replacement generations", async () => {
  for (const replaceToken of [false, true]) {
    let credential = { token: key, email: null };
    let generation = 4;
    let finish;
    const response = new Promise((resolve) => { finish = resolve; });
    const store = { read: () => credential, write: () => assert.fail("a stale identity must not write") };
    const pending = enrichCredentialIdentity({ store, api: { request: () => response }, generation, currentGeneration: () => generation, onChanged: () => assert.fail("a stale identity must not announce") });
    if (replaceToken) credential = { token: "ast_replacement", email: null };
    else generation++;
    finish(identity);
    assert.equal(await pending, false);
  }
});

test("offline or malformed identity enrichment leaves the legacy credential intact", async () => {
  for (const request of [async () => { throw new Error("offline"); }, async () => ({ user: { id: null } })]) {
    const credential = { token: key, email: null };
    const store = { read: () => credential, write: () => assert.fail("unknown identity must not write") };
    assert.equal(await enrichCredentialIdentity({ store, api: { request }, generation: 4, currentGeneration: () => 4, onChanged: () => assert.fail("unknown identity must not announce") }), false);
    assert.deepEqual(store.read(), credential);
  }
});


test("old offline credentials gain a private random owner that survives relaunch in the existing store", async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "agentsky-legacy-owner-test-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  for (const format of [2, 3]) {
    const file = path.join(directory, `auth-${format}.json`);
    const old = { format, token: key, email: null, ...(format === 3 ? { credentialSource: "api-key" } : {}) };
    fs.writeFileSync(file, JSON.stringify(old));
    const first = new AuthStore({ file }).read();
    const second = new AuthStore({ file }).read();
    assert.match(first.localCredentialId, /^[0-9a-f-]{36}$/);
    assert.equal(second.localCredentialId, first.localCredentialId);
    assert.equal(second.userId, undefined);
    assert.equal(second.token, key);
    assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).format, format);
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  }
});


test("auth state returns offline immediately with nonsecret owners and later announces enrichment", async () => {
  const vm = require("node:vm");
  const source = fs.readFileSync(path.join(__dirname, "../src/main/index.js"), "utf8");
  const start = source.indexOf("let identityRead = null;");
  assert.ok(start > 0);
  let credential = { token: key, email: null, localCredentialId: "private-owner" };
  let finish;
  const response = new Promise((resolve) => { finish = resolve; });
  const notices = [], bindings = [];
  const context = {
    authStore: { read: () => credential, write: (next) => { credential = next; } },
    api: { request: () => response }, authGeneration: 7,
    app: { getPath: () => "owned-fixture-data" }, thisMac: null,
    localChats: { bindCredentialOwner: (...args) => bindings.push(args) },
    login: { pending: false }, keyLogin: null, signOutRevocation: null,
    enrichCredentialIdentity, sendToPage: (name, state) => notices.push({ name, state }),
  };
  vm.runInNewContext(source.slice(start, source.indexOf("function clearAccountRuntime", start)), context);
  const state = context.authState();
  assert.equal(state instanceof Promise, false);
  assert.equal(state.localCredentialId, "private-owner");
  assert.equal(state.userId, null);
  assert.equal("token" in state, false);
  finish(identity);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(bindings, [["owned-fixture-data", "private-owner", "person"]]);
  assert.equal(notices.length, 1);
  assert.equal(notices[0].name, "auth:changed");
  assert.equal(notices[0].state.generation, 7);
  assert.equal(notices[0].state.userId, "person");
  assert.equal(notices[0].state.localCredentialId, "private-owner");
  assert.equal("token" in notices[0].state, false);
});

test("failed atomic credential writes preserve the prior disk account and remove partial files", async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "agentsky-atomic-auth-test-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  for (const failure of ["write", "rename"]) {
    const file = path.join(directory, `auth-${failure}.json`);
    const store = new AuthStore({ file });
    store.write({ token: key, userId: "original", email: null });
    const before = fs.readFileSync(file, "utf8");
    const prior = store.read();
    const target = failure === "write" ? "writeFileSync" : "renameSync";
    const original = fs[target];
    const injected = t.mock.method(fs, target, (...args) => {
      if (failure === "write") original(args[0], "partial", args[2]);
      throw Object.assign(new Error("disk unavailable"), { code: failure === "write" ? "ENOSPC" : "EIO" });
    });
    try { assert.throws(() => store.write({ token: "ast_replacement", userId: "replacement" }), /disk unavailable/); }
    finally { injected.mock.restore(); }
    assert.equal(fs.readFileSync(file, "utf8"), before);
    assert.deepEqual(store.read(), prior);
    assert.equal(new AuthStore({ file }).read().userId, "original");
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    assert.deepEqual(fs.readdirSync(directory).filter((name) => name.includes(".tmp")), []);
  }
});

test("a failed legacy owner migration keeps the valid credential file and local sign-in", async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "agentsky-atomic-upgrade-test-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const file = path.join(directory, "auth.json");
  const before = JSON.stringify({ format: 3, token: key, email: null, credentialSource: "api-key" });
  fs.writeFileSync(file, before, { mode: 0o600 });
  const injected = t.mock.method(fs, "renameSync", () => { throw new Error("read-only directory"); });
  let saved;
  try { saved = new AuthStore({ file }).read(); }
  finally { injected.mock.restore(); }
  assert.equal(saved.token, key);
  assert.equal(saved.credentialSource, "api-key");
  assert.equal(fs.readFileSync(file, "utf8"), before);
  assert.deepEqual(fs.readdirSync(directory), ["auth.json"]);
});


test("default-workspace-fixed, delegated and missing-authority keys cannot bootstrap an account identity", async () => {
  for (const patch of [
    { credential_universe: "own-default", account_access: false },
    { credential_universe: "own-default", account_access: true },
    { credential_universe: "other-workspace", universe: { isPersonal: false }, account_access: false },
    { account_access: false }, { account_access: undefined }, { account_access: "true" },
    { credential_universe: undefined }, { credential_universe: "" },
    { key: { id: "workspace-key" } },
  ]) {
    const state = world({ ...identity, ...patch });
    await assert.rejects(validateApiKey({ ...state, key }), /personal.*write/);
    assert.equal(state.requests.length, 1, "refused authority must not reach the consumer account endpoint");
    assert.equal(state.requests[0].init.headers.authorization, `Bearer ${key}`);
  }
});

test("only the identity read's own 401 rejects a credential", async () => {
  const { credentialRejected } = require("../src/main/api-key-login");
  const answering = (result) => ({ request: async () => { if (result instanceof Error) throw result; return result; } });
  const failure = (status) => Object.assign(new Error("refused"), { status });
  assert.equal(await credentialRejected({ api: answering({ user: { id: "u" } }), token: "t" }), false);
  assert.equal(await credentialRejected({ api: answering(failure(401)), token: "t" }), true);
  assert.equal(await credentialRejected({ api: answering(failure(503)), token: "t" }), false);
  assert.equal(await credentialRejected({ api: answering(new Error("offline")), token: "t" }), false);
});
});

coreGroup("local-auth-server", () => {
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const { startLocalAuthServer } = require("../src/main/local-auth-server");

const key = "ast_synthetic_local_sign_in_key";
async function world(t, signIn) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "auth-"));
  const state = { signedIn: false, signingIn: false, generation: 0, token: key };
  const calls = [];
  const server = await startLocalAuthServer({ userData: directory, authState: () => state, authEpoch: () => state.generation, authAttempt: () => state.attempt ?? 0, signInKey: async (input) => { if (signIn) return signIn(input); calls.push(input); state.signedIn = true; state.generation++; return state; } });
  t.after(() => { server.close(); fs.rmSync(directory, { recursive: true, force: true }); });
  const request = (route, body, extraHeaders = {}) => new Promise((done, reject) => {
    const text = typeof body === "string" ? body : JSON.stringify(body);
    const req = http.request({ socketPath: server.socketPath, method: body === undefined ? "GET" : "POST", path: route, headers: { ...(text ? { "content-length": Buffer.byteLength(text) } : {}), ...extraHeaders } }, (res) => {
      let result = ""; res.on("data", (chunk) => result += chunk); res.on("end", () => done({ status: res.statusCode, body: result ? JSON.parse(result) : null }));
    }); req.on("error", reject); req.end(text);
  });
  return { server, request, state, calls, directory };
}

test("private Unix REST bootstrap calls the native owner once and never returns credential material", async (t) => {
  const w = await world(t);
  assert.equal(fs.statSync(w.server.socketPath).mode & 0o777, 0o600);
  assert.equal(fs.statSync(path.dirname(w.server.socketPath)).mode & 0o777, 0o700);
  const result = await w.request("/v1/auth/sign-in-key", { key });
  assert.equal(result.status, 200);
  assert.equal(result.body.signedIn, true);
  assert.deepEqual(w.calls, [{ key }]);
  assert.ok(!JSON.stringify(result).includes(key));
  assert.deepEqual(fs.readdirSync(path.dirname(w.server.socketPath)), ["auth.sock"]);
});

test("shared MCP handler consumes an opaque reference once without accepting raw credentials", async (t) => {
  const w = await world(t);
  const prepared = await w.request("/v1/auth/prepare-sign-in", { key });
  assert.equal(prepared.status, 201);
  assert.match(prepared.body.secret_ref, /^[a-f0-9]{64}$/);
  const call = { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "sign_in_mac", arguments: { secret_ref: prepared.body.secret_ref } } };
  const answer = await w.request("/mcp", call);
  assert.equal(answer.body.result.isError, undefined);
  assert.ok(!JSON.stringify(answer).includes(key));
  assert.equal((await w.request("/mcp", call)).body.result.isError, true);
  assert.equal(w.calls.length, 1);
  call.params.arguments = { key };
  assert.equal((await w.request("/mcp", call)).body.result.isError, true);
  assert.equal(w.calls.length, 1);
});

test("references expire and cannot cross authentication epochs or conflict with a native sign-in", async (t) => {
  const w = await world(t);
  const ref = (await w.request("/v1/auth/prepare-sign-in", { key })).body.secret_ref;
  w.state.generation++;
  assert.equal((await w.request("/v1/auth/sign-in-key", { secret_ref: ref })).status, 409);
  assert.equal(w.calls.length, 0);
  w.state.signingIn = true;
  assert.equal((await w.request("/v1/auth/sign-in-key", { key })).status, 409);
  w.state.signingIn = false;
  const next = (await w.request("/v1/auth/prepare-sign-in", { key })).body.secret_ref;
  const original = Date.now;
  Date.now = () => original() + 31_000;
  try { assert.equal((await w.request("/v1/auth/sign-in-key", { secret_ref: next })).status, 410); }
  finally { Date.now = original; }
  assert.equal(w.calls.length, 0);
});

test("bad shapes, oversized bodies, browser origins and injected failures cannot echo a key", async (t) => {
  const w = await world(t);
  for (const body of [{ key, workspace: "other" }, { key: "bad" }, [key], null, "{"]) {
    assert.equal((await w.request("/v1/auth/sign-in-key", body)).status, 400);
  }
  assert.equal((await w.request("/v1/auth/sign-in-key", { key }, { origin: "https://example.test" })).status, 403);
  assert.equal((await w.request("/v1/auth/sign-in-key", "x".repeat(20_000))).status, 413);
  assert.equal(w.calls.length, 0);
  assert.ok(!JSON.stringify(await w.request("/v1/auth/state")).includes(key));
});

test("symlink and foreign-mode directories are refused, and an active socket cannot be replaced", async (t) => {
  const w = await world(t);
  await assert.rejects(startLocalAuthServer({ userData: w.directory }), /already active/);
  const other = fs.mkdtempSync(path.join(os.tmpdir(), "auth-bad-"));
  t.after(() => fs.rmSync(other, { recursive: true, force: true }));
  fs.mkdirSync(path.join(other, "auth-control"), { mode: 0o755 });
  await assert.rejects(startLocalAuthServer({ userData: other }), /Unsafe/);
  fs.rmdirSync(path.join(other, "auth-control"));
  fs.symlinkSync(path.dirname(w.server.socketPath), path.join(other, "auth-control"));
  await assert.rejects(startLocalAuthServer({ userData: other }), /Unsafe/);
});


test("failed or cancelled native owner attempts never become successful bootstrap responses", async (t) => {
  const failed = await world(t, async () => { throw new Error(key); });
  const answer = await failed.request("/v1/auth/sign-in-key", { key });
  assert.equal(answer.status, 400);
  assert.deepEqual(answer.body, { error: "sign_in_failed" });
  assert.ok(!JSON.stringify(answer).includes(key));
  const cancelled = await world(t, async () => ({ signedIn: true, generation: 0 }));
  assert.equal((await cancelled.request("/v1/auth/sign-in-key", { key })).status, 409);
});

test("native UI and Unix startup are wired to the exact same signInKey owner and authentication epoch", async () => {
  const vm = require("node:vm");
  const source = fs.readFileSync(path.join(__dirname, "../src/main/index.js"), "utf8");
  const from = source.indexOf("async function signInKey({ key }) {");
  const to = source.indexOf("function cancelDeviceSignIn(", from);
  assert.ok(from > 0 && to > from);
  const calls = [];
  const handlers = {};
  const state = { signedIn: false, generation: 0 };
  const context = { AbortController, AbortSignal, authAttempt: 0, authGeneration: 0, keyLogin: null, signOutRevocation: null,
    login: { cancel: () => calls.push("cancel") }, api: {}, threadsApi: {},
    handle: (name, owner) => { handlers[name] = owner; }, authState: () => state, sendToPage: () => {},
    validateApiKey: async ({ key: supplied }) => { assert.equal(supplied, key); calls.push("validate"); return { token: supplied, userId: "synthetic" }; },
    acceptCredential: (credential) => { assert.equal(credential.token, key); calls.push("accept"); state.signedIn = true; state.generation++; },
    app: { getPath: () => "/synthetic/profile" }, localAuthServer: null,
    startLocalAuthServer: async (options) => { assert.equal(options.signInKey, handlers["auth:sign-in-key"]); assert.equal(options.authEpoch(), "0:0"); assert.equal(options.authAttempt(), 0); return options; },
  };
  vm.createContext(context);
  vm.runInContext(source.slice(from, to), context);
  const startup = source.indexOf("localAuthServer = await startLocalAuthServer({");
  const startupEnd = source.indexOf("});", startup) + 3;
  await vm.runInContext(`(async () => { ${source.slice(startup, startupEnd)} })()`, context);
  await context.localAuthServer.signInKey({ key });
  assert.deepEqual(calls, ["cancel", "validate", "accept"]);
  assert.equal(context.localAuthServer.authEpoch(), "0:1");
  assert.equal(context.localAuthServer.authAttempt(), 1);
  assert.equal(JSON.stringify(state).includes(key), false);
  assert.ok(source.includes("localAuthServer?.close();"));
});

test("a newer native sign-in winning during validation is not reported as this request's success", async (t) => {
  const w = await world(t, async () => {
    await Promise.resolve();
    w.state.attempt = 1;
    w.state.generation = 1;
    w.state.signedIn = true;
    return w.state;
  });
  const answer = await w.request("/v1/auth/sign-in-key", { key });
  assert.equal(answer.status, 409);
  assert.deepEqual(answer.body, { error: "sign_in_not_completed" });
});

test("long real profile paths use private hash sockets and stay isolated across profiles", async (t) => {
  const { authSocketPath } = require("../src/main/local-auth-server");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "auth-long-"));
  const servers = [];
  const sockets = [];
  t.after(() => { for (const server of servers) server.close(); for (const socket of sockets) fs.rmSync(path.dirname(socket), { recursive: true, force: true }); fs.rmSync(root, { recursive: true, force: true }); });
  for (const name of ["a".repeat(100), "b".repeat(100)]) {
    const profile = path.join(root, name); fs.mkdirSync(profile, { mode: 0o700 });
    const socket = authSocketPath(profile); sockets.push(socket);
    assert.ok(Buffer.byteLength(socket) <= 103);
    assert.match(path.basename(path.dirname(socket)), new RegExp(`^agentsky-auth-${process.getuid()}-[a-f0-9]{16}$`));
    const server = await startLocalAuthServer({ userData: profile, authState: () => ({ signedIn: false }), authEpoch: () => 0, authAttempt: () => 0, signInKey: async () => ({}) });
    servers.push(server);
    assert.equal(server.socketPath, socket);
    assert.equal(fs.statSync(path.dirname(socket)).mode & 0o777, 0o700);
  }
  assert.notEqual(sockets[0], sockets[1]);
  servers[0].close();
  assert.equal(fs.existsSync(sockets[1]), true);
});

test("cancellation during native validation refuses success even if an older account remains signed in", async (t) => {
  const w = await world(t, async () => {
    await Promise.resolve();
    w.state.attempt = 2;
    return { signedIn: true, generation: 4 };
  });
  const answer = await w.request("/v1/auth/sign-in-key", { key });
  assert.equal(answer.status, 409);
  assert.deepEqual(answer.body, { error: "sign_in_not_completed" });
});
});

coreGroup("device-authentication", () => {
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { createDeviceAuthentication, passwordAuthentication } = require("../src/main/device-authentication");

test("Touch ID success authenticates; rejection never downgrades to password fallback", async () => {
  let fallback = 0;
  const preferences = { canPromptTouchID: () => true, promptTouchID: async () => {} };
  const authenticate = createDeviceAuthentication({ platform: "darwin", systemPreferences: preferences, fallback: async () => { fallback++; return true; } });
  assert.equal(await authenticate("grant host"), true);
  preferences.promptTouchID = async () => { throw new Error("cancelled"); };
  assert.equal(await authenticate("grant host"), false); assert.equal(fallback, 0);
});

test("unavailable Touch ID uses native device-owner password prompt and fails closed", async () => {
  const preferences = { canPromptTouchID: () => false };
  assert.equal(await createDeviceAuthentication({ platform: "darwin", systemPreferences: preferences, fallback: async () => true })("grant"), true);
  assert.equal(await createDeviceAuthentication({ platform: "darwin", systemPreferences: preferences, fallback: async () => false })("grant"), false);
  assert.equal(await createDeviceAuthentication({ platform: "linux", systemPreferences: preferences, fallback: async () => true })("grant"), false);
});

test("password helper passes reason as an argument and grants only successful native authentication", async () => {
  let args;
  for (const status of [0, 1]) {
    const result = await passwordAuthentication("allow $(shell) action", { binary: "/helper", spawnImpl: (_binary, argv) => { args = argv; const child = new EventEmitter(); queueMicrotask(() => child.emit("exit", status)); return child; } });
    assert.equal(result, status === 0);
    assert.deepEqual(args, ["authenticate", "--reason", "allow $(shell) action"]);
  }
});
});

coreGroup("first-sign-in-import", () => {
const assert = require("node:assert/strict");
const { test } = require("node:test");
const { firstSignInImport, importOnFirstSignIn } = require("../src/main/first-sign-in-import");

function memory(initial = {}) {
  let saved = initial;
  return { read: () => saved, write: (patch) => { saved = { ...saved, ...patch }; } };
}

test("the first sign-in sends skills and instructions, never keys, and keeps what the account holds", async () => {
  const runs = [];
  const settings = memory();
  assert.equal(await importOnFirstSignIn({ userId: "u1", settings, allowed: () => true, run: async (options) => runs.push(options) }), true);
  assert.deepEqual(runs, [{ steps: ["import"], syncAs: "u1" }]);
});

test("each account is brought once on this Mac", async () => {
  const runs = [];
  const settings = memory();
  const run = async () => runs.push(1);
  await importOnFirstSignIn({ userId: "u1", settings, allowed: () => true, run });
  assert.equal(await importOnFirstSignIn({ userId: "u1", settings, allowed: () => true, run }), false);
  await importOnFirstSignIn({ userId: "u2", settings, allowed: () => true, run });
  assert.equal(runs.length, 2);
});

test("nothing runs while Files or the cloud is off, or for an unknown account", async () => {
  const run = async () => assert.fail("must not run");
  assert.equal(await importOnFirstSignIn({ userId: "u1", settings: memory(), allowed: () => false, run }), false);
  assert.equal(await importOnFirstSignIn({ userId: null, settings: memory(), allowed: () => true, run }), false);
});

test("a failed run is tried again at the next sign-in", async () => {
  const settings = memory();
  await assert.rejects(importOnFirstSignIn({ userId: "u1", settings, allowed: () => true, run: async () => { throw new Error("offline"); } }));
  assert.equal(await importOnFirstSignIn({ userId: "u1", settings, allowed: () => true, run: async () => {} }), true);
});

function waitingImport({ id = null, saved = {} } = {}) {
  const runs = [];
  const finished = [];
  const account = { id };
  const flow = firstSignInImport({ userId: () => account.id, settings: memory(saved), allowed: () => true, run: async (options) => runs.push(options), onFinished: (ran) => finished.push(ran), onFailed: assert.fail });
  return { flow, runs, finished, account };
}

test("a browser sign-in, whose credential has no account id yet, imports once the id arrives", async () => {
  const { flow, runs, finished, account } = waitingImport();
  flow.signedIn();
  await new Promise((done) => setImmediate(done));
  assert.deepEqual(runs, []);
  account.id = "u1";
  flow.identified();
  await new Promise((done) => setImmediate(done));
  assert.deepEqual(runs, [{ steps: ["import"], syncAs: "u1" }]);
  assert.deepEqual(finished, [true]);
});

test("a key sign-in, whose credential has the id, imports at once and not again when identity is read", async () => {
  const { flow, runs } = waitingImport({ id: "u1" });
  flow.signedIn();
  flow.identified();
  await new Promise((done) => setImmediate(done));
  assert.equal(runs.length, 1);
});

test("an identity read on a launch without a sign-in imports nothing", async () => {
  const { flow, runs } = waitingImport({ id: "u1" });
  flow.identified();
  await new Promise((done) => setImmediate(done));
  assert.deepEqual(runs, []);
});
});

coreGroup("onboarding-workspace", () => {
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function fixture(selected, own, failRead = false) {
  const calls = [];
  const source = fs.readFileSync(path.join(__dirname, "../src/main/index.js"), "utf8");
  const start = source.indexOf("async function ownWorkspaceSlug()");
  const end = source.indexOf('handle("', source.indexOf('handle("bots:create"', start) + 10);
  let create;
  vm.runInNewContext(source.slice(start, end), {
    handle: (name, fn) => { if (name === "bots:create") create = fn; },
    authorized: work => work(),
    ApiError: require("../src/main/api").ApiError,
    threads: { readWorkspaces: async () => { if (failRead) throw new Error("offline"); return { own: { slug: own } }; } },
    threadActions: { selectedWorkspace: () => selected },
    localInstructions: () => "Instructions", localMcpServers: () => [],
    crypto: { randomUUID: () => "request" },
    api: { request: async (method, route, body, options) => { calls.push({ method, route, body, options }); return { agent: { id: "agent", agentType: body.agentType } }; } },
  });
  return { calls, create };
}

test("first-run agents are created in the selected consumer workspace rather than the API key default", async () => {
  for (const [selected, own, expected] of [["team", "personal", "team"], ["", "personal", "personal"]]) {
    const f = fixture(selected, own);
    await f.create({ name: "Codex", engine: "codex", fromThisMac: true });
    assert.equal(f.calls[0].options.workspace, expected);
    assert.equal(f.calls[0].body.prompt, "Instructions");
  }
});


test("an unavailable consumer workspace never falls back to the API key default", async () => {
  for (const [own, failRead] of [[null, false], [undefined, false], ["", false], ["personal", true]]) {
    const f = fixture("", own, failRead);
    await assert.rejects(f.create({ name: "Codex", engine: "codex" }), failRead ? /offline/ : /workspace could not be found/);
    assert.deepEqual(f.calls, []);
  }
});
});

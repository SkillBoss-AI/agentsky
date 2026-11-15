"use strict";

const crypto = require("node:crypto");
const http = require("node:http");

const TIMEOUT_MS = 5 * 60 * 1000;
const DONE_PAGE = "<!doctype html><meta charset=\"utf-8\"><title>AgentSky</title><body style=\"font:16px -apple-system,sans-serif;padding:48px\">You are signed in. Return to the AgentSky app.</body>";
const FAILED_PAGE = "<!doctype html><meta charset=\"utf-8\"><title>AgentSky</title><body style=\"font:16px -apple-system,sans-serif;padding:48px\">This sign-in could not be completed. Start again from the AgentSky app.</body>";

const base64url = (bytes) => bytes.toString("base64url");

/** What AgentSky for Mac asks for at sign-in. Admin is asked for by name, and the consent page says so: Settings ›
 *  API keys lists, creates, shows and revokes the person's keys, and signing out revokes the Mac's own key, and those
 *  routes take admin. A client that names no scopes gets read and write. */
const MAC_SIGN_IN_SCOPES = "read,write,admin";

class LoginCancelled extends Error {
  constructor() {
    super("Sign-in was cancelled.");
    this.name = "LoginCancelled";
  }
}

class Login {
  constructor({ apiBase, authorizeBase, fetch, openExternal, onOpenFailed = null, clientName, scopes = "read,write", timeoutMs = TIMEOUT_MS, exchangeTimeoutMs = 30_000 }) {
    this.apiBase = apiBase;
    this.authorizeBase = authorizeBase;
    this.fetch = fetch;
    this.openExternal = openExternal;
    this.onOpenFailed = onOpenFailed;
    this.clientName = clientName;
    this.scopes = scopes;
    this.timeoutMs = timeoutMs;
    this.exchangeTimeoutMs = exchangeTimeoutMs;
    this.attempt = null;
  }

  get pending() {
    return this.attempt !== null;
  }

  cancel() {
    this.attempt?.fail(new LoginCancelled());
  }

  async begin() {
    this.cancel();
    const verifier = base64url(crypto.randomBytes(32));
    const challenge = base64url(crypto.createHash("sha256").update(verifier).digest());
    const state = base64url(crypto.randomBytes(16));

    return new Promise((resolve, reject) => {
      const controller = new AbortController();
      let settled = false;
      let exchanging = false;
      let callbackResponse;
      let timer;
      const server = http.createServer((request, response) => {
        const url = new URL(request.url ?? "/", "http://127.0.0.1");
        if (url.pathname !== "/callback") {
          response.writeHead(404).end();
          return;
        }
        const code = url.searchParams.get("state") === state ? url.searchParams.get("code") : null;
        if (!code || exchanging || settled) {
          response.writeHead(400, { "content-type": "text/html; charset=utf-8" }).end(FAILED_PAGE);
          return;
        }
        exchanging = true;
        callbackResponse = response;
        clearTimeout(timer);
        timer = setTimeout(() => attempt.fail(new Error("Can't reach AgentSky. Check your connection and try again.")), this.exchangeTimeoutMs);
        Promise.resolve().then(async () => {
          const result = await this.fetch(`${this.apiBase}/cli/token-exchange`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ code, verifier, clientName: this.clientName }),
            signal: controller.signal,
          });
          const body = await result.json().catch(() => null);
          if (!result.ok || typeof body?.token !== "string") {
            throw new Error(body?.error?.message ?? "AgentSky refused this sign-in. Try again.");
          }
          return { token: body.token, email: body.user?.email ?? null, ...(typeof body.user?.id === "string" && body.user.id ? { userId: body.user.id } : {}) };
        }).then(attempt.succeed, attempt.fail);
      });
      const finish = (error, value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        controller.abort();
        callbackResponse?.writeHead(error ? 400 : 200, { "content-type": "text/html; charset=utf-8" }).end(error ? FAILED_PAGE : DONE_PAGE);
        server.close();
        server.closeAllConnections?.();
        if (this.attempt === attempt) this.attempt = null;
        if (error) reject(error);
        else resolve(value);
      };
      const attempt = {
        succeed: (value) => finish(null, value),
        fail: (error) => finish(error),
      };
      timer = setTimeout(() => attempt.fail(new Error("Sign-in timed out. Try again.")), this.timeoutMs);
      this.attempt = attempt;
      server.on("error", attempt.fail);
      server.listen(0, "127.0.0.1", () => {
        if (settled) { server.close(); return; }
        const query = new URLSearchParams({ state, port: String(server.address().port), challenge, scopes: this.scopes, ...(this.clientName === "AgentSky for Mac" ? { client: "mac" } : {}) });
        const link = `${this.authorizeBase}/cli/authorize?${query}`;
        // No browser opened: this listener still finishes the sign-in, so the person can open the link by hand.
        Promise.resolve().then(() => this.openExternal(link)).catch((error) => (this.onOpenFailed ? this.onOpenFailed(link) : attempt.fail(error)));
      });
    });
  }
}

const REVOKE_WAIT_MS = 5000;

/** Revoke only the unique live personal key matching this attempt's captured token. A deadline cancels both requests;
 * an unacknowledged operation remains unconfirmed even if the server might have completed it. */
async function revokeOwnKey(api, token, waitMs = REVOKE_WAIT_MS) {
  if (!token) return { status: "not_required", reason: "no_token" };
  const controller = new AbortController();
  const options = { signal: controller.signal, bearerToken: token, workspace: null };
  let timer;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => {
      controller.abort();
      resolve({ status: "unconfirmed", reason: "timeout" });
    }, waitMs);
  });
  const work = (async () => {
    const { api_keys: keys } = await api.request("GET", "/api_keys", undefined, options);
    controller.signal.throwIfAborted();
    const own = (Array.isArray(keys) ? keys : []).filter((key) => !key.revoked_at && typeof key.id === "string" && key.id && typeof key.token_prefix === "string" && key.token_prefix && token.startsWith(key.token_prefix));
    if (own.length !== 1) return { status: "unconfirmed", reason: own.length ? "ambiguous_key" : "key_not_found" };
    await api.request("POST", `/api_keys/${encodeURIComponent(own[0].id)}/revoke`, undefined, options);
    controller.signal.throwIfAborted();
    return { status: "confirmed" };
  })().catch((error) => ({ status: "unconfirmed", reason: controller.signal.aborted ? "timeout" : error?.code === "unreachable" ? "unreachable" : "request_failed" }));
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/** Finish local sign-out regardless of connectivity, unless a newer sign-in has replaced this attempt's credential. */
async function signOutWithRevocation(api, authStore, signedOut, waitMs = REVOKE_WAIT_MS) {
  const saved = authStore.read();
  if (saved?.credentialSource === "api-key") {
    const result = { status: "retained" };
    signedOut(result);
    return result;
  }
  const token = saved?.token ?? null;
  let result = { status: "unconfirmed", reason: "request_failed" };
  try {
    result = await revokeOwnKey(api, token, waitMs);
  } finally {
    const current = authStore.read()?.token ?? null;
    if (!current || current === token) signedOut(result);
  }
  return result;
}

module.exports = { Login, LoginCancelled, MAC_SIGN_IN_SCOPES, revokeOwnKey, signOutWithRevocation };

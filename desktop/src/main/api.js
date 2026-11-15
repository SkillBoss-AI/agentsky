"use strict";

const { randomUUID } = require("node:crypto");
const { createSseParser } = require("./sse");

/** Where the platform names the oldest version of this app it still serves (ts/packages/spec/src/client-minimum.ts). */
const CLIENT_MINIMUM_HEADER = "x-agentsky-client-minimum";
/** One id per call, sent as `x-request-id`, so the Mac's call is the same line in the platform's request logs
 *  (chat-proxy and asteroids answer it back). Shaped like the ids the platform mints itself. */
function newRequestId() {
  return `req_${randomUUID().replaceAll("-", "")}`;
}

const RATE_LIMITED_MESSAGE = "Too many requests at once. Wait a minute and try again.";

class ApiError extends Error {
  /** `details` is the rest of the platform's error object, for the few answers that say more than a code. */
  constructor(status, code, message, details = null) {
    super(code === "rate_limited" ? RATE_LIMITED_MESSAGE : message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
    /** The id the platform logged this call under, to quote when asking for support. */
    this.requestId = null;
  }
}

const UNREACHABLE = "Can't reach AgentSky. Check your connection and try again.";

function reachable(error) {
  if (error?.name === "AbortError") return error;
  const message = String(error?.message ?? "");
  if (/^net::ERR_|fetch failed|ECONNREFUSED|ECONNRESET|ENOTFOUND|ETIMEDOUT|EAI_AGAIN|network/i.test(message)) {
    return new ApiError(0, "unreachable", UNREACHABLE);
  }
  return error;
}

class Api {
  /** `cache` (a ResponseCache) answers the GETs it lists for `client` from the last body and refreshes them behind it. */
  /** `onUpgradeRequired(minimum)` runs when the platform answers 426 client_upgrade_required: this version is below the floor it serves. */
  constructor({ apiBase, fetch, token, userAgent, universe = () => null, cache = null, client = "v1", sentFrom = null, onUpgradeRequired = null }) {
    this.apiBase = apiBase;
    this.onUpgradeRequired = onUpgradeRequired;
    this.cache = cache;
    this.client = client;
    this.fetch = fetch;
    this.token = token;
    this.userAgent = userAgent;
    this.universe = universe;
    this.sentFrom = sentFrom;
  }

  headers(extra = {}, path = "", workspace, bearerToken) {
    const token = bearerToken === undefined ? this.token() : bearerToken;
    const universe = workspace === undefined ? this.universe(path) : workspace;
    return { ...(token ? { authorization: `Bearer ${token}` } : {}), "user-agent": this.userAgent, "x-request-id": newRequestId(), ...(this.sentFrom ? { "x-agentsky-surface": this.sentFrom } : {}), ...(universe ? { "x-universe": universe } : {}), ...extra };
  }

  /** `workspace` overrides the selected workspace; `bearerToken` and `signal` bind a request to one credential and cancellation lifetime; `headers` are added to it; `background` marks a write the person did not make, which leaves the kept answers in place. */
  async request(method, path, body, options = {}) {
    const { workspace, signal, bearerToken, headers = {} } = options;
    if (this.cache && method === "GET" && body === undefined && signal === undefined && bearerToken === undefined && !Object.keys(headers).length) {
      const universe = workspace === undefined ? this.universe(path) : workspace;
      return this.cache.get(this.client, path, universe, () => this.exchange(method, path, body, { ...options, workspace: universe }));
    }
    return (await this.exchange(method, path, body, options)).payload;
  }

  async exchange(method, path, body, { idempotencyKey, workspace, signal, bearerToken, headers = {}, background = false } = {}) {
    signal?.throwIfAborted();
    const startedToken = bearerToken === undefined ? this.token() : bearerToken;
    const sent = this.headers({
      ...(body === undefined ? {} : { "content-type": "application/json" }),
      ...(idempotencyKey ? { "idempotency-key": idempotencyKey } : {}),
      ...headers,
    }, path, workspace, startedToken);
    const response = await this.send(`${this.apiBase}${path}`, {
      method,
      headers: sent,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
    }, { background });
    const payload = await response.json().catch(() => null);
    signal?.throwIfAborted();
    if (bearerToken === undefined && this.token() !== startedToken) throw new ApiError(0, "account_changed", "Sign-in changed. Try again from your current account.");
    if (!response.ok) {
      const details = method === "POST" && (path === "/consumer/market" || path === "/threads/experiences") && payload?.error && typeof payload.error === "object"
        ? { ...payload.error, ...Object.fromEntries(["playgroundId", "sessionId"].filter((key) => typeof payload[key] === "string" && /^[a-zA-Z0-9_-]{1,200}$/.test(payload[key])).map((key) => [key, payload[key]])) }
        : payload?.error ?? null;
      const failed = new ApiError(response.status, payload?.error?.code ?? "request_failed", payload?.error?.message ?? "AgentSky had a problem. Try again.", details);
      failed.requestId = requestIdOf(response, payload) ?? sent["x-request-id"] ?? null;
      throw failed;
    }
    return { payload, response };
  }

  async send(url, init, { background = false } = {}) {
    try {
      const response = await this.fetch(url, init);
      if (response?.status === 426) {
        const minimum = response.headers?.get?.(CLIENT_MINIMUM_HEADER);
        if (minimum) try { this.onUpgradeRequired?.(minimum); } catch {}
      }
      return response;
    } catch (error) {
      throw reachable(error);
    } finally {
      if (this.cache && (init?.method ?? "GET") !== "GET" && url.startsWith(this.apiBase)) this.cache[background ? "aged" : "wrote"](url.slice(this.apiBase.length));
    }
  }

  async stream(sessionId, { signal, onOpen, onEvent, workspace, bearerToken }) {
    const path = `/sessions/${encodeURIComponent(sessionId)}/stream`;
    // Tool input as the agent writes it, so a file can be watched as it grows.
    const response = await this.send(`${this.apiBase}${path}?include=agent.tool_use_delta`, {
      headers: this.headers({ accept: "text/event-stream" }, path, workspace, bearerToken),
      signal,
    });
    if (!response.ok || !response.body) {
      const payload = await response.json().catch(() => null);
      throw new ApiError(response.status, payload?.error?.code ?? "stream_failed", payload?.error?.message ?? "This chat's live updates stopped. Reopen it to catch up.");
    }
    signal?.throwIfAborted();
    onOpen?.();
    const parser = createSseParser(({ id, type, data }) => {
      try {
        if (signal?.aborted) return;
        onEvent({ ...JSON.parse(data), id: id ?? undefined, type });
      } catch {}
    });
    const decoder = new TextDecoder();
    for await (const chunk of response.body) {
      if (signal?.aborted) break;
      parser.feed(decoder.decode(chunk, { stream: true }));
    }
  }
}

/** The id the platform answered for a call: `request-id` (asteroids), `x-request-id` (chat-proxy) or the error body's. */
function requestIdOf(response, payload) {
  const headers = response?.headers;
  const stated = (typeof headers?.get === "function" ? headers.get("request-id") ?? headers.get("x-request-id") : null) ?? payload?.error?.request_id;
  return typeof stated === "string" && /^[A-Za-z0-9._:-]{8,128}$/.test(stated) ? stated : null;
}

module.exports = { Api, ApiError, newRequestId };

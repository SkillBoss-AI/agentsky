"use strict";

const http = require("node:http");
const { BRIEF_WAIT } = require("./local-translator");

const LIMIT_BODY_CAP = 1 << 20;
const SHORTEST_PLAN_RESET_MS = 60_000;
const AT_CAPACITY = /\bat capacity\b|model_(is_)?at_capacity/i;
const HOP_BY_HOP = new Set(["connection", "keep-alive", "transfer-encoding", "upgrade", "proxy-connection", "te", "trailer"]);

function resetFrom(retryAfter, now) {
  const value = String((Array.isArray(retryAfter) ? retryAfter[0] : retryAfter) ?? "").trim();
  if (!value) return null;
  const at = /^\d+$/.test(value) ? new Date(now + Number(value) * 1000) : new Date(value);
  return Number.isNaN(at.getTime()) ? null : at.toISOString();
}

/**
 * Whether a 429 is a plan running out, and its body with the facts written into the error message, for a CLI that
 * shows its user only the message: `… · plan=openai resets_at=2026-11-08T12:00:00.000Z`. The reset comes from
 * `retry-after` (seconds or an HTTP date), else from the body's own `error.reset_seconds`. A model at capacity, a
 * rate limit that asks for seconds, a cooldown of under a minute and a body that is not an error message are not a
 * plan running out: their `limit` is null and the body comes back unchanged.
 */
function limitBody(raw, provider, retryAfter, now = Date.now()) {
  let parsed;
  try { parsed = JSON.parse(raw.toString("utf8")); } catch { return { body: raw, limit: null }; }
  const error = parsed?.error;
  if (!error || typeof error !== "object" || typeof error.message !== "string") return { body: raw, limit: null };
  const resetsAt = resetFrom(retryAfter, now) ?? (typeof error.reset_seconds === "number" && error.reset_seconds > 0 ? new Date(now + error.reset_seconds * 1000).toISOString() : null);
  const passing = resetsAt !== null && Date.parse(resetsAt) - now < SHORTEST_PLAN_RESET_MS;
  const said = `${error.code ?? ""} ${error.message} ${error.last_upstream_error ?? ""}`;
  if (passing || AT_CAPACITY.test(said) || BRIEF_WAIT.test(said)) return { body: raw, limit: null };
  const limit = { provider, resetsAt };
  if (/\bplan=\w+/.test(error.message)) return { body: raw, limit };
  error.message = `${error.message} · plan=${provider}${resetsAt ? ` resets_at=${resetsAt}` : ""}`;
  return { body: Buffer.from(JSON.stringify(parsed), "utf8"), limit };
}

function forwardedHeaders(headers) {
  return Object.fromEntries(Object.entries(headers).filter(([name]) => !HOP_BY_HOP.has(name.toLowerCase())));
}

function relayLimit(upstream, res, provider, remember) {
  const headers = forwardedHeaders(upstream.headers);
  const chunks = [];
  let size = 0;
  let streaming = false;
  const stream = () => {
    streaming = true;
    res.writeHead(upstream.statusCode, headers);
    for (const chunk of chunks) res.write(chunk);
  };
  upstream.on("data", (chunk) => {
    if (streaming) { res.write(chunk); return; }
    chunks.push(chunk);
    size += chunk.length;
    if (size > LIMIT_BODY_CAP) stream();
  });
  upstream.on("end", () => {
    if (streaming) { res.end(); return; }
    const { body, limit } = limitBody(Buffer.concat(chunks), provider, upstream.headers["retry-after"]);
    remember(limit);
    delete headers["content-length"];
    res.writeHead(upstream.statusCode, { ...headers, "content-length": body.length });
    res.end(body);
  });
  upstream.on("error", () => res.destroy());
}

/**
 * A loopback relay in front of the local subscription adapter. Every reply passes through untouched except a 429,
 * whose message learns which plan ran out and when it resets, in the form the turn's limit reader expects.
 * `limit()` returns the facts of the 429 that last answered, for a CLI that does not print a 429's message, or null
 * once a later call has succeeded.
 */
async function startLimitRelay({ target, provider }) {
  const { hostname, port } = new URL(target);
  let latest = null;
  const remember = (limit) => { latest = limit; };
  const server = http.createServer((req, res) => {
    const outbound = http.request({ hostname, port, method: req.method, path: req.url, agent: false, headers: { ...forwardedHeaders(req.headers), host: `${hostname}:${port}` } }, (upstream) => {
      if (upstream.statusCode === 429 && !upstream.headers["content-encoding"]) { relayLimit(upstream, res, provider, remember); return; }
      if (upstream.statusCode === 429 || (upstream.statusCode >= 200 && upstream.statusCode < 300)) remember(null);
      res.writeHead(upstream.statusCode, forwardedHeaders(upstream.headers));
      upstream.pipe(res);
      upstream.on("error", () => res.destroy());
    });
    outbound.on("error", () => {
      if (res.headersSent) { res.destroy(); return; }
      res.writeHead(502, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: { message: "The local subscription adapter is not answering.", type: "api_error" } }));
    });
    res.on("close", () => { if (!res.writableFinished) outbound.destroy(); });
    req.pipe(outbound);
  });
  server.requestTimeout = 0;
  server.headersTimeout = 0;
  server.keepAliveTimeout = 120_000;
  server.timeout = 0;
  await new Promise((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
  let closing;
  const close = () => closing ??= new Promise((resolve) => {
    server.close(() => resolve());
    server.closeAllConnections();
  });
  return { origin: `http://127.0.0.1:${server.address().port}`, limit: () => latest, close };
}

module.exports = { limitBody, startLimitRelay };

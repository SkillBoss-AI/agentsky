// CORS for `/v1` when a registered app's own page calls it from a browser (a hosted fork, a vibe-coded frontend): the
// page's origin must be one a registered app sends people back to, or a developer's loopback. Never with credentials:
// every `/v1` route a browser app reaches authenticates by its bearer token. Which origins are allowed is the sign-in
// service's answer (its apps' redirect URIs); this module only shapes the headers, so every service answers alike.

const ORIGIN = /^https?:\/\/[a-z0-9]([a-z0-9.-]*[a-z0-9])?(:\d{1,5})?$/;
const LOOPBACK = /^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/;

export const CORS_ALLOW_METHODS = "GET, POST, PUT, PATCH, DELETE, OPTIONS";
export const CORS_ALLOW_HEADERS = "authorization, content-type, accept, x-universe, idempotency-key, last-event-id, x-agentsky-surface";
export const CORS_EXPOSE_HEADERS = "retry-after, x-request-id, location";

/** An `Origin` header as a canonical origin, or null when it is not one (a path, credentials, `null`). */
export function canonicalOrigin(value: string | null | undefined): string | null {
  if (!value) return null;
  let url: URL;
  try { url = new URL(value); } catch { return null; }
  if (url.username || url.password || (url.pathname !== "/" && url.pathname !== "") || url.search || url.hash) return null;
  const origin = url.origin.toLowerCase();
  return ORIGIN.test(origin) || LOOPBACK.test(origin) ? origin : null;
}

export function isLoopbackOrigin(origin: string): boolean {
  return LOOPBACK.test(origin);
}

/** What every answer to an allowed origin carries. */
export function corsResponseHeaders(origin: string): Record<string, string> {
  return { "access-control-allow-origin": origin, "access-control-expose-headers": CORS_EXPOSE_HEADERS, vary: "Origin" };
}

/** The answer to a preflight: an allowed origin is named; a refused one gets no CORS header, so the browser stops. */
export function corsPreflight(origin: string | null): { status: 204; headers: Record<string, string> } {
  return {
    status: 204,
    headers: origin
      ? { ...corsResponseHeaders(origin), "access-control-allow-methods": CORS_ALLOW_METHODS, "access-control-allow-headers": CORS_ALLOW_HEADERS, "access-control-max-age": "600" }
      : { vary: "Origin" },
  };
}

/** A small time-boxed memo of origin answers, so a browser app's calls do not each ask the sign-in service. */
export function originMemo(ask: (origin: string) => Promise<boolean>, ttlMs = 60_000, max = 1000): (origin: string) => Promise<boolean> {
  const memo = new Map<string, { allowed: boolean; at: number }>();
  return async (origin) => {
    if (isLoopbackOrigin(origin)) return true;
    const hit = memo.get(origin);
    if (hit && Date.now() - hit.at < ttlMs) return hit.allowed;
    let allowed = false;
    try { allowed = await ask(origin); } catch { allowed = false; }
    if (memo.size >= max) memo.clear();
    memo.set(origin, { allowed, at: Date.now() });
    return allowed;
  };
}

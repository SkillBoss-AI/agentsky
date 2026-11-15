// What this build talks to and what it calls itself. A fork renames the brand freely; the endpoints default to
// AgentSky and may only be moved to a local backend (loopback) or a host on the allowlist below.

/** The AgentSky public API, including its `/v1` prefix. */
export const DEFAULT_API_URL = "https://api.agentsky.dev/v1";
/** The AgentSky sign-in service that issues app tokens (the OAuth issuer). */
export const DEFAULT_ISSUER_URL = "https://accounts.agentsky.dev";

/**
 * Hosts a build may name besides loopback. Only AgentSky's own public hosts: an open client is powered by the
 * AgentSky API, so pointing it at any other backend is not a configuration this starter supports.
 */
export const ALLOWED_HOSTS: Readonly<Record<EndpointKind, readonly string[]>> = {
  api: ["api.agentsky.dev"],
  issuer: ["accounts.agentsky.dev"],
};

export type EndpointKind = "api" | "issuer";

export interface Brand {
  /** Product name shown in the header, the sign-in screen and the tab title. */
  name: string;
  /** Prefix for everything this app keeps in browser storage, so two forks on one origin never share credentials. */
  storageKey: string;
}

export interface StarterConfig {
  brand: Brand;
  apiUrl: string;
  issuerUrl: string;
  /** The registered app's client id (`app_…`); empty when the build offers API-key sign-in only. */
  clientId: string;
  /** Scopes asked at consent. */
  scopes: string[];
}

export const DEFAULT_BRAND: Brand = { name: "AgentSky Web Starter", storageKey: "agentsky-web-starter" };

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

export function isLoopback(hostname: string): boolean {
  return LOOPBACK.has(hostname.toLowerCase()) || hostname.toLowerCase().endsWith(".localhost");
}

/**
 * The endpoint this build may use for `kind`, or an error saying why `value` was refused. Empty means the default.
 * Loopback may be http or https and any port; an allowlisted host must be https on the default port. No
 * credentials, query or fragment are accepted in an endpoint.
 */
export function resolveEndpoint(kind: EndpointKind, value: string | undefined | null): { url: string } | { error: string } {
  const fallback = kind === "api" ? DEFAULT_API_URL : DEFAULT_ISSUER_URL;
  const raw = (value ?? "").trim();
  if (!raw) return { url: fallback };
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { error: `${kind} endpoint is not a URL: ${raw}` };
  }
  if (url.username || url.password || url.search || url.hash) return { error: `${kind} endpoint must not carry credentials, a query or a fragment` };
  const local = isLoopback(url.hostname);
  if (local) {
    if (url.protocol !== "http:" && url.protocol !== "https:") return { error: `${kind} endpoint must be http or https` };
  } else {
    if (url.protocol !== "https:") return { error: `${kind} endpoint ${url.host} must use https` };
    if (url.port) return { error: `${kind} endpoint ${url.host} must use the default port` };
    if (!ALLOWED_HOSTS[kind].includes(url.hostname.toLowerCase())) {
      return { error: `${kind} endpoint ${url.hostname} is not allowed: use AgentSky (${ALLOWED_HOSTS[kind].join(", ")}) or a local backend` };
    }
  }
  if (kind === "api" && !/\/v1\/?$/.test(url.pathname)) return { error: "api endpoint must end in /v1" };
  return { url: `${url.origin}${url.pathname.replace(/\/+$/, "")}` };
}

export interface ConfigInput {
  apiUrl?: string;
  issuerUrl?: string;
  clientId?: string;
  brandName?: string;
  storageKey?: string;
}

/** The build's configuration, with every refused endpoint listed so the app can say so instead of silently moving. */
export function buildConfig(input: ConfigInput): { config: StarterConfig; problems: string[] } {
  const problems: string[] = [];
  const pick = (kind: EndpointKind, value: string | undefined) => {
    const resolved = resolveEndpoint(kind, value);
    if ("error" in resolved) {
      problems.push(resolved.error);
      return kind === "api" ? DEFAULT_API_URL : DEFAULT_ISSUER_URL;
    }
    return resolved.url;
  };
  const clientId = (input.clientId ?? "").trim();
  if (clientId && !/^app_[0-9a-f]{24}$/.test(clientId)) problems.push(`client id ${clientId} is not a registered app id (app_…)`);
  const storageKey = (input.storageKey ?? "").trim();
  return {
    config: {
      brand: {
        name: (input.brandName ?? "").trim() || DEFAULT_BRAND.name,
        storageKey: /^[a-z0-9][a-z0-9-]{1,63}$/.test(storageKey) ? storageKey : DEFAULT_BRAND.storageKey,
      },
      apiUrl: pick("api", input.apiUrl),
      issuerUrl: pick("issuer", input.issuerUrl),
      clientId: /^app_[0-9a-f]{24}$/.test(clientId) ? clientId : "",
      scopes: ["openid", "offline_access", "read", "write"],
    },
    problems,
  };
}

/** The configuration Vite baked into this build from `VITE_AGENTSKY_*` variables. */
export function configFromEnv(env: Record<string, string | undefined>): { config: StarterConfig; problems: string[] } {
  return buildConfig({
    apiUrl: env.VITE_AGENTSKY_API_URL,
    issuerUrl: env.VITE_AGENTSKY_ISSUER_URL,
    clientId: env.VITE_AGENTSKY_CLIENT_ID,
    brandName: env.VITE_AGENTSKY_BRAND_NAME,
    storageKey: env.VITE_AGENTSKY_STORAGE_KEY,
  });
}

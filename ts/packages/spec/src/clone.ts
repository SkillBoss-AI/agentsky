// Clone-from-local helpers (RFC-0038). Shared between the `ast clone` CLI
// (deterministic secretless split) and the web host (server-side defense in
// depth: clone-restricted creates reject credential-shaped strings). Kept
// brand-free — nothing here knows about Asteroids.
import type { McpServerRef } from "./index";

/**
 * Credential-shaped string patterns (§5.3): known token prefixes, bearer
 * headers, key material. Deliberately shape-based — the split drops anything
 * with env values or auth headers regardless, so this is the second layer.
 */
const CREDENTIAL_PATTERNS: RegExp[] = [
  /\bsk-[A-Za-z0-9_-]{8,}/, // OpenAI / Anthropic (sk-ant-…, sk-proj-…)
  /\bgh[pousr]_[A-Za-z0-9]{16,}/, // GitHub (ghp_…, gho_…, ghu_…, ghs_…, ghr_…)
  /\bgithub_pat_[A-Za-z0-9_]{20,}/, // GitHub fine-grained
  /\bxox[baprse]-[A-Za-z0-9-]{10,}/, // Slack (xoxb-…, xoxp-…)
  /\bast_[A-Za-z0-9_-]{10,}/, // Asteroids API tokens
  /\bgbk_[A-Za-z0-9_-]{10,}/, // Guild broker tokens
  /\bAKIA[0-9A-Z]{16}\b/, // AWS access key id
  /\bAIza[0-9A-Za-z_-]{30,}/, // Google API key
  /\beyJ[A-Za-z0-9_-]{17,}\.[A-Za-z0-9_-]{10,}\./, // JWT (three dot-separated b64url parts)
  /\bBearer\s+[A-Za-z0-9._~+/=-]{16,}/i, // literal Authorization values
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/, // PEM key material
];

/** True when the value contains a credential-shaped substring (§5.3). */
export function containsCredentialShapedString(value: string): boolean {
  return CREDENTIAL_PATTERNS.some((pattern) => pattern.test(value));
}

/** A local MCP server definition, as found in `.mcp.json` / `~/.claude.json`:
 *  stdio (`command`/`args`/`env`) or remote (`url`/`headers`), plus `type`. */
export type McpServerDef = {
  type?: string;
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  url?: string;
  headers?: Record<string, string>;
} & Record<string, unknown>;

/** A secret-bearing server that the split removed from the clone payload. */
export type DroppedServer = {
  name: string;
  /** Env var key names this server carries. Empty when the server is dropped
   *  for auth headers or a token-shaped string rather than explicit env entries. */
  envKeys: string[];
  /** Remote URL when the server is a URL server. */
  url?: string;
};

export type McpSplit = {
  /** Servers safe to carry: no env values, no auth headers, no token shapes. */
  kept: Record<string, McpServerDef>;
  /** Secret-bearing servers, dropped entirely (§5.3). */
  dropped: DroppedServer[];
};

/**
 * The secretless split (§5.3): a server is secret-bearing if it declares any
 * `env` value, any header beyond content-type, or any credential-shaped
 * string anywhere in its definition. Secret-bearing servers are dropped —
 * never carried disabled, never stubbed.
 */
export function splitMcpServers(servers: Record<string, McpServerDef>): McpSplit {
  const kept: Record<string, McpServerDef> = {};
  const dropped: DroppedServer[] = [];
  for (const [name, def] of Object.entries(servers)) {
    const envEntries = Object.entries(def.env ?? {}).filter(([, v]) => String(v).trim() !== "");
    const hasEnvValues = envEntries.length > 0;
    const hasAuthHeaders = Object.keys(def.headers ?? {}).some(
      (h) => h.toLowerCase() !== "content-type",
    );
    const hasTokenShape = containsCredentialShapedString(JSON.stringify(def));
    if (hasEnvValues || hasAuthHeaders || hasTokenShape) {
      dropped.push({
        name,
        envKeys: envEntries.map(([k]) => k),
        ...(typeof def.url === "string" && def.url ? { url: def.url } : {}),
      });
    } else kept[name] = def;
  }
  return { kept, dropped };
}

/**
 * The `mcp_servers` a clone carries: every kept (secretless) URL server, as a
 * spec entry the harness connects to directly. Local stdio servers have no
 * cloud equivalent and are reported as skipped.
 */
export function mcpServersFromKept(kept: Record<string, McpServerDef>): { servers: McpServerRef[]; skipped: string[] } {
  const servers: McpServerRef[] = [];
  const skipped: string[] = [];
  for (const [name, def] of Object.entries(kept)) {
    if (typeof def.url === "string" && /^https:\/\//i.test(def.url)) servers.push({ type: "url", name, url: def.url });
    else skipped.push(name);
  }
  return { servers, skipped };
}

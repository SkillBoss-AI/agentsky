export type SessionMode = "per-acp" | "agent";

export interface Config {
  apiBase: string;
  /** Undefined when the token was not supplied at startup; -32000 on first use. */
  token: string | undefined;
  /** Agent id (or a session id to attach to directly). */
  agent: string;
  universe?: string;
  /** Post completed replies back to the buzz channel via the buzz CLI. */
  replyPost: boolean;
  buzzBin: string;
  turnTimeoutMs: number;
  sessionMode: SessionMode;
  /** Whether to forward the first text block as system.message. */
  contextBlock: boolean;
  /** Root budget cap in US cents, forwarded on session creation. */
  budgetCents: number | undefined;
  /** How long to wait for a permission answer before applying the D5 fallback (ms). */
  requestTimeoutMs: number;
  /** Forward mcpServers from session/new (HTTP overlay + stdio bridge). */
  mcpBridge: boolean;
}

/** Detect buzz-acp: it sets BUZZ_RELAY_URL (and optionally BUZZ_ACP_BIN). */
function isBuzz(): boolean {
  return Boolean(process.env.BUZZ_RELAY_URL || process.env.BUZZ_ACP_BIN);
}

/** A session id rather than an agent handle: the public `sess_…` form, or the
 *  legacy `sess-…` alias the API still accepts. */
export function isSessionRef(ref: string): boolean {
  return ref.startsWith("sess_") || ref.startsWith("sess-");
}

function parseSessionMode(raw: string | undefined, defaultMode: SessionMode): SessionMode {
  if (raw === "per-acp" || raw === "agent") return raw;
  if (raw !== undefined) {
    process.stderr.write(
      `[agentsky-acp] unknown --session value "${raw}"; using "${defaultMode}"\n`,
    );
  }
  return defaultMode;
}

export function loadConfig(argv: string[]): Config {
  const args = [...argv];
  let sessionModeArg: string | undefined;
  let contextBlockArg = true;
  let budgetCents: number | undefined;

  // Strip flags before positional args
  const positional: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--session") {
      sessionModeArg = args[++i];
    } else if (a.startsWith("--session=")) {
      sessionModeArg = a.slice("--session=".length);
    } else if (a === "--context-block") {
      const v = args[++i];
      if (v === "none") contextBlockArg = false;
    } else if (a.startsWith("--context-block=")) {
      contextBlockArg = a.slice("--context-block=".length) !== "none";
    } else if (a === "--budget-cents") {
      budgetCents = Number(args[++i]);
    } else if (a.startsWith("--budget-cents=")) {
      budgetCents = Number(a.slice("--budget-cents=".length));
    } else {
      positional.push(a);
    }
  }

  const agent = positional[0] ?? process.env.SKY_AGENT ?? "sky";
  const token = process.env.SKY_API_TOKEN || undefined;

  if (!agent) {
    process.stderr.write(
      "usage: SKY_API_TOKEN=ast_… agentsky-acp [--session per-acp|agent] [--context-block none] [--budget-cents N] <agent-id>\n" +
        "  env: SKY_API_URL (default https://api.agentsky.dev/v1), SKY_AGENT (alternative to argv),\n" +
        "       SKY_UNIVERSE, SKY_ACP_NO_REPLY_POST=1, SKY_ACP_BUZZ_BIN (default buzz),\n" +
        "       SKY_ACP_TURN_TIMEOUT_MS (default 3600000), SKY_ACP_REQUEST_TIMEOUT_MS (default 120000),\n" +
        "       SKY_ACP_MCP_BRIDGE=0 (disable the stdio MCP bridge; on by default)\n",
    );
    process.exit(2);
  }

  // A session id names the one session to drive; per-acp would try to create a
  // new session under it as if it were an agent.
  const defaultMode: SessionMode = isBuzz() || isSessionRef(agent) ? "agent" : "per-acp";
  const sessionMode = parseSessionMode(sessionModeArg, defaultMode);

  return {
    apiBase: (process.env.SKY_API_URL ?? "https://api.agentsky.dev/v1").replace(/\/$/, ""),
    token,
    agent,
    universe: process.env.SKY_UNIVERSE,
    replyPost: process.env.SKY_ACP_NO_REPLY_POST !== "1",
    buzzBin: process.env.SKY_ACP_BUZZ_BIN ?? "buzz",
    turnTimeoutMs: Number(process.env.SKY_ACP_TURN_TIMEOUT_MS ?? 3_600_000),
    sessionMode,
    contextBlock: contextBlockArg,
    budgetCents,
    requestTimeoutMs: Number(process.env.SKY_ACP_REQUEST_TIMEOUT_MS ?? 120_000),
    mcpBridge: process.env.SKY_ACP_MCP_BRIDGE !== "0",
  };
}

export function log(message: string): void {
  process.stderr.write(`[agentsky-acp] ${message}\n`);
}

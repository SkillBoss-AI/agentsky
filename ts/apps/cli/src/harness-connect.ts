// `sky harness connect` — join an ACP agent that speaks over stdio to one
// session's sandbox through the platform relay, so the agent is that
// session's brain while the sandbox stays the hands.
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

export interface HarnessConnectOptions {
  /** Relay WebSocket URL; built from `apiBase` and `session` when absent. */
  url?: string;
  apiBase?: string;
  session?: string;
  /** The harness connect token (hct_…). */
  token: string;
  /** The ACP agent command and its arguments. */
  command: string[];
  signal?: AbortSignal;
  log?: (line: string) => void;
}

/** The agent command: every argument after the first standalone `--`. */
export function agentCommandFrom(argv: readonly string[]): string[] {
  const separator = argv.indexOf("--");
  return separator >= 0 ? argv.slice(separator + 1) : [];
}

/** The relay URL for a session: under the API base when it already names `/v1` (the public API host), else under `/api/v1`. */
export function harnessRelayUrl(apiBase: string, session: string): string {
  const base = apiBase.replace(/\/$/, "").replace(/^http(s?):\/\//, (_, secure: string) => `ws${secure}://`);
  const prefix = base.endsWith("/v1") ? base : `${base}/api/v1`;
  return `${prefix}/sessions/${encodeURIComponent(session)}/harness`;
}

/** Run the agent and pipe its stdio JSON-RPC lines to and from the relay until either side ends. Resolves the exit code. */
export async function connectHarness(options: HarnessConnectOptions): Promise<number> {
  const [program, ...args] = options.command;
  if (!program) throw new Error("give the ACP agent command after --, e.g. sky harness connect sess_… -- npx my-agent --acp");
  if (!options.token.startsWith("hct_")) throw new Error("the connect token must start with hct_");
  const url = options.url ?? (options.apiBase && options.session ? harnessRelayUrl(options.apiBase, options.session) : null);
  if (!url) throw new Error("give --session (or set AGENTSKY_HARNESS_RELAY_URL)");
  const log = options.log ?? ((line: string) => console.error(line));
  const { default: WebSocket } = await import("ws");

  return new Promise<number>((resolve, reject) => {
    const socket = new WebSocket(url, { headers: { authorization: `Bearer ${options.token}` } });
    let child: ReturnType<typeof spawn> | null = null;
    let settled = false;
    const finish = (code: number) => {
      if (settled) return;
      settled = true;
      if (child && child.exitCode === null) child.kill("SIGTERM");
      if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) socket.close();
      resolve(code);
    };
    options.signal?.addEventListener("abort", () => finish(0), { once: true });

    socket.on("unexpected-response", (_request, response) => {
      settled = true;
      reject(new RelayRefused(response.statusCode ?? 0, `the relay refused the connection: ${response.statusCode} ${response.statusMessage ?? ""}`.trim()));
    });
    socket.on("error", (error) => {
      if (!settled) { settled = true; reject(error); }
    });
    socket.on("open", () => {
      log(`[sky harness] connected; running ${program}`);
      child = spawn(program, args, { stdio: ["pipe", "pipe", "inherit"] });
      child.on("error", (error) => { log(`[sky harness] agent failed to start: ${error.message}`); finish(1); });
      child.on("exit", (code) => { log(`[sky harness] agent exited (${code ?? "signal"})`); finish(code ?? 1); });
      createInterface({ input: child.stdout! }).on("line", (line) => {
        if (line.trim() && socket.readyState === WebSocket.OPEN) socket.send(line);
      });
    });
    socket.on("message", (data) => {
      child?.stdin?.write(`${data.toString()}\n`);
    });
    socket.on("close", (code) => {
      log(`[sky harness] relay closed (${code})`);
      finish(0);
    });
  });
}

/** The relay answered the upgrade with an HTTP status instead of a connection. */
export class RelayRefused extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
    this.name = "RelayRefused";
  }
}

/** Keep the agent connected as the session's brain: reconnect (with a fresh agent process) after the
 *  relay or the agent drops, backing off up to 30 s, until aborted or the relay refuses the token or
 *  the session (401, 403, 404). */
export async function serveHarness(options: HarnessConnectOptions, wait: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms))): Promise<number> {
  const log = options.log ?? ((line: string) => console.error(line));
  let backoff = 1_000;
  while (!options.signal?.aborted) {
    const started = Date.now();
    try {
      await connectHarness(options);
    } catch (error) {
      if (error instanceof RelayRefused && [401, 403, 404].includes(error.status)) throw error;
      log(`[sky harness] ${error instanceof Error ? error.message : String(error)}`);
    }
    if (options.signal?.aborted) break;
    if (Date.now() - started > 60_000) backoff = 1_000;
    log(`[sky harness] reconnecting in ${Math.round(backoff / 1000)} s`);
    await wait(backoff);
    backoff = Math.min(backoff * 2, 30_000);
  }
  return 0;
}

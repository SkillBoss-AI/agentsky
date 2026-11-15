// MCP bridge: spawns local stdio MCP servers and relays JSON-RPC through the
// AgentSky desktop relay (GET /desktop/requests?wait=25, POST …/response).
// Guards every registration and relay call against 404 from the platform and
// degrades gracefully with a log note when the bridge endpoints are not yet
// available (lane B not yet landed).
import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { relayServerKey, type RelayRequest, type SkyApi } from "./api.js";
import { log } from "./config.js";

const MAX_CLAIMS = 4;

interface StdioEntry {
  name: string;
  command: string;
  args?: string[];
  env?: Record<string, string>;
}

interface LiveServer {
  process: ChildProcess;
  serverId: string;
  connectToken: string;
}

export class McpBridge {
  private servers = new Map<string, LiveServer>(); // name → live server
  private aborts = new Map<string, AbortController>(); // serverId → relay abort
  private bridgeId: string | null = null;
  private connectToken: string | null = null;

  constructor(private readonly api: SkyApi) {}

  /** Spawn and register all stdio entries. Returns mcp_urls keyed by name.
   *  HTTP entries are passed through unchanged. Failures are logged, not thrown. */
  async setup(
    entries: StdioEntry[],
    sessionId: string,
  ): Promise<Map<string, string>> {
    const result = new Map<string, string>();

    // Register the bridge once (shared for all servers in this process)
    if (!this.bridgeId) {
      const bridge = await this.api.createBridge(`acp-${randomUUID().slice(0, 8)}`);
      if (!bridge) {
        log("mcp bridge endpoints not available (lane B not yet landed); stdio servers ignored");
        return result;
      }
      this.bridgeId = bridge.id;
      this.connectToken = bridge.connectToken;
    }

    for (const entry of entries) {
      try {
        const mcpUrl = await this.spawnAndRegister(entry, sessionId);
        if (mcpUrl) result.set(entry.name, mcpUrl);
      } catch (error) {
        log(
          `failed to start mcp server "${entry.name}": ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
    return result;
  }

  private async spawnAndRegister(entry: StdioEntry, sessionId: string): Promise<string | null> {
    const existing = this.servers.get(entry.name);
    if (existing) {
      log(`reusing existing bridge server "${entry.name}"`);
      return null; // caller already has the mcp_url from the first setup
    }

    const child = spawn(entry.command, entry.args ?? [], {
      env: { ...process.env, ...entry.env },
      stdio: ["pipe", "pipe", "inherit"],
    });

    await new Promise<void>((resolve, reject) => {
      child.once("spawn", resolve);
      child.once("error", reject);
      setTimeout(() => reject(new Error("spawn timed out")), 5_000);
    });

    const server = await this.api.registerBridgeServer(
      this.bridgeId!,
      entry.name,
      this.connectToken!,
      sessionId,
    );
    if (!server) {
      child.kill();
      return null;
    }

    const live: LiveServer = {
      process: child,
      serverId: server.id,
      connectToken: this.connectToken!,
    };
    this.servers.set(entry.name, live);
    log(`registered bridge server "${entry.name}" → ${server.mcpUrl}`);

    // Start the relay loop for this server
    const ac = new AbortController();
    this.aborts.set(server.id, ac);
    void this.relayLoop(live, ac.signal).catch((error) =>
      log(`relay loop "${entry.name}" error: ${error instanceof Error ? error.message : String(error)}`),
    );

    return server.mcpUrl;
  }

  /** Long-poll loop: claim relay requests, proxy to stdio, answer back. */
  private async relayLoop(live: LiveServer, signal: AbortSignal): Promise<void> {
    const inflight = new Set<string>();
    while (!signal.aborted) {
      let batch: RelayRequest[];
      try {
        batch = await this.api.longPollDesktopRequests(live.connectToken, signal);
      } catch (error) {
        if (signal.aborted) break;
        log(`relay poll error: ${error instanceof Error ? error.message : String(error)}`);
        await new Promise((resolve) => setTimeout(resolve, 2_000));
        continue;
      }

      for (const item of batch) {
        if (item.serverId !== relayServerKey(live.serverId)) continue;
        if (inflight.size >= MAX_CLAIMS) continue;
        if (inflight.has(item.id)) continue;
        inflight.add(item.id);
        void this.handleOne(item, live, signal).finally(() =>
          inflight.delete(item.id),
        );
      }
    }
  }

  private async handleOne(item: RelayRequest, live: LiveServer, signal: AbortSignal): Promise<void> {
    const json = { "content-type": "application/json" };
    // Streamable HTTP: only POSTed JSON-RPC is served; there is no SSE stream.
    if (item.method !== "POST") {
      await this.answer(item.id, { status: 405, headers: { allow: "POST" } }, live);
      return;
    }
    let request: { id?: unknown; method?: string } | null = null;
    try {
      request = JSON.parse(item.body ?? "");
    } catch {
      await this.answer(item.id, { status: 400, headers: json, body: JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "parse error" } }) }, live);
      return;
    }
    // A notification has no reply: hand it to the server and acknowledge.
    if (request && request.id === undefined) {
      live.process.stdin?.write(`${JSON.stringify(request)}\n`);
      await this.answer(item.id, { status: 202 }, live);
      return;
    }
    try {
      const response = await this.proxyToStdio(live.process, request, signal);
      if (!signal.aborted) await this.answer(item.id, { status: 200, headers: json, body: JSON.stringify(response) }, live);
    } catch (error) {
      if (signal.aborted) return;
      const body = JSON.stringify({
        jsonrpc: "2.0",
        id: request?.id ?? null,
        error: { code: -32603, message: error instanceof Error ? error.message : String(error) },
      });
      await this.answer(item.id, { status: 200, headers: json, body }, live);
    }
  }

  private async answer(
    requestId: string,
    response: { status: number; headers?: Record<string, string>; body?: string | null },
    live: LiveServer,
  ): Promise<void> {
    await this.api
      .answerDesktopRequest(requestId, response, live.connectToken)
      .catch((e) => log(`answer relay error: ${e instanceof Error ? e.message : String(e)}`));
  }

  /** Send JSON-RPC to the stdio process and wait for the matching response. */
  private proxyToStdio(
    child: ChildProcess,
    request: unknown,
    signal: AbortSignal,
  ): Promise<unknown> {
    return new Promise<unknown>((resolve, reject) => {
      const reqId = (request as { id?: unknown })?.id;
      let buffered = "";

      const onData = (chunk: Buffer) => {
        buffered += chunk.toString();
        let nl: number;
        while ((nl = buffered.indexOf("\n")) !== -1) {
          const line = buffered.slice(0, nl).trim();
          buffered = buffered.slice(nl + 1);
          if (!line) continue;
          try {
            const frame = JSON.parse(line) as { id?: unknown; result?: unknown; error?: unknown };
            if (frame.id === reqId) {
              cleanup();
              resolve(frame);
            }
          } catch {
            // skip malformed
          }
        }
      };

      const onError = (err: Error) => {
        cleanup();
        reject(err);
      };

      const onAbort = () => {
        cleanup();
        reject(new Error("aborted"));
      };

      const cleanup = () => {
        child.stdout?.removeListener("data", onData);
        child.removeListener("error", onError);
        signal.removeEventListener("abort", onAbort);
      };

      child.stdout?.on("data", onData);
      child.on("error", onError);
      signal.addEventListener("abort", onAbort, { once: true });

      const line = JSON.stringify(request) + "\n";
      child.stdin?.write(line, (err) => {
        if (err) {
          cleanup();
          reject(err);
        }
      });
    });
  }

  stop(): void {
    for (const ac of this.aborts.values()) ac.abort();
    for (const live of this.servers.values()) {
      live.process.kill();
    }
    this.servers.clear();
    this.aborts.clear();
  }
}

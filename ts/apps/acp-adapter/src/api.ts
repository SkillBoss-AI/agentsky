// Client for the AgentSky public surface (/v1) — mirrors the sky CLI's
// api()/streamEvents() shapes (ts/apps/cli/src/api.ts) with two additions the
// CLI lacks: Idempotency-Key on message posts and events-ledger catch-up.
import type { Config } from "./config.js";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

/** One event — `data` of an SSE frame, or an events-list entry. */
export interface StreamEvent {
  id: string;
  type: string;
  sessionId: string;
  at?: string;
  [key: string]: unknown;
}

export interface McpServerOverlay {
  name: string;
  url: string;
}

export interface TaskRequestOption {
  id: string;
  label: string;
}

export interface TaskRequest {
  id: string;
  session_id?: string;
  kind: string;
  subject?: string;
  question?: string;
  options?: TaskRequestOption[];
  allow_free_text?: boolean;
  link?: string;
  [key: string]: unknown;
}

export class SkyApi {
  constructor(private readonly config: Config) {}

  private headers(): Record<string, string> {
    const headers: Record<string, string> = {};
    if (this.config.token) {
      headers["authorization"] = `Bearer ${this.config.token}`;
    }
    if (this.config.universe) headers["x-universe"] = this.config.universe;
    return headers;
  }

  async request<T>(
    method: string,
    path: string,
    body?: unknown,
    extraHeaders: Record<string, string> = {},
  ): Promise<T> {
    const res = await fetch(`${this.config.apiBase}${path}`, {
      method,
      headers: {
        ...this.headers(),
        ...extraHeaders,
        ...(body !== undefined ? { "content-type": "application/json" } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) {
      let code = "http_error";
      let message = `${res.status} ${res.statusText}`;
      try {
        const parsed = (await res.json()) as { error?: { code?: string; message?: string } };
        if (parsed.error?.message) {
          code = parsed.error.code ?? code;
          message = parsed.error.message;
        }
      } catch {
        // non-JSON error body
      }
      throw new ApiError(res.status, code, message);
    }
    const text = await res.text();
    return (text ? JSON.parse(text) : {}) as T;
  }

  /** Resolve the agent ref to the one session this adapter drives: an
   *  explicit `sess_…` or legacy `sess-…` id, else the spec's default session, else a freshly
   *  created session (which is guaranteed the API channel binding). */
  async resolveSession(): Promise<string> {
    const ref = this.config.agent;
    if (ref.startsWith("sess_") || ref.startsWith("sess-")) return ref;
    const { agent } = await this.request<{
      agent: { id: string; defaultSessionId: string | null };
    }>("GET", `/agents/${encodeURIComponent(ref)}`);
    if (agent.defaultSessionId) return agent.defaultSessionId;
    const { session } = await this.request<{ session: { id: string } }>(
      "POST",
      "/sessions",
      { agent: ref, title: "buzz (acp bridge)" },
    );
    return session.id;
  }

  /** Create a new session for per-acp mode with optional budget and mcp overlay. */
  async createSession(options: {
    title?: string;
    budgetCents?: number;
    mcpServers?: McpServerOverlay[];
  }): Promise<{ id: string; taskId: string | null; canReopen: boolean }> {
    const body: Record<string, unknown> = {
      agent: this.config.agent,
      title: options.title ?? "acp session",
      // The first prompt boots the sandbox, after any bridged MCP servers
      // have been added to the overlay (setMcpServers).
      provision: "deferred",
    };
    if (options.budgetCents !== undefined) {
      body["budget"] = {
        type: "limit",
        max_list_cost: { amount: String(options.budgetCents), currency: "USD" },
      };
    }
    if (options.mcpServers && options.mcpServers.length > 0) {
      body["mcp_servers"] = options.mcpServers;
    }
    const { session } = await this.request<{
      session: { id: string; taskId?: string | null; task_id?: string | null; canReopen?: boolean };
    }>("POST", "/sessions", body);
    return {
      id: session.id,
      taskId: session.taskId ?? session.task_id ?? null,
      canReopen: session.canReopen ?? false,
    };
  }

  /** Replace the session's MCP server overlay (PATCH /sessions/{id}). */
  async setMcpServers(sessionId: string, servers: McpServerOverlay[]): Promise<void> {
    await this.request("PATCH", `/sessions/${encodeURIComponent(sessionId)}`, { mcp_servers: servers });
  }

  async sendMessage(sessionId: string, text: string, idempotencyKey: string): Promise<void> {
    await this.request(
      "POST",
      `/sessions/${encodeURIComponent(sessionId)}/events`,
      { events: [{ type: "user.message", content: [{ type: "text", text }] }] },
      { "idempotency-key": idempotencyKey },
    );
  }

  /** Send a turn whose operating context (D6) rides as a system.message.
   *  The platform accepts a system.message only right after a user.message,
   *  so both go in one post, user first. */
  async sendMessageWithContext(sessionId: string, text: string, context: string, idempotencyKey: string): Promise<void> {
    await this.request(
      "POST",
      `/sessions/${encodeURIComponent(sessionId)}/events`,
      {
        events: [
          { type: "user.message", content: [{ type: "text", text }] },
          { type: "system.message", content: [{ type: "text", text: context }] },
        ],
      },
      { "idempotency-key": idempotencyKey },
    );
  }

  async interrupt(sessionId: string): Promise<void> {
    await this.request("POST", `/sessions/${encodeURIComponent(sessionId)}/interrupt`);
  }

  /** Catch-up over the ChatMessage-backed history: user.message /
   *  agent.message / session.status_idle events only — per-part events
   *  (agent.reasoning, agent.tool_use, …) are live-stream-only. */
  async listEvents(
    sessionId: string,
    cursor: string | null,
    limit = 500,
  ): Promise<{ events: StreamEvent[]; cursor: string | null; hasMore: boolean }> {
    const params = new URLSearchParams({ limit: String(limit) });
    if (cursor !== null) params.set("cursor", cursor);
    return this.request(
      "GET",
      `/sessions/${encodeURIComponent(sessionId)}/events?${params}`,
    );
  }

  /** Open the standing SSE stream. Returns the body; caller parses/aborts. */
  async openStream(sessionId: string, signal: AbortSignal): Promise<ReadableStream<Uint8Array>> {
    const res = await fetch(
      `${this.config.apiBase}/sessions/${encodeURIComponent(sessionId)}/stream`,
      { headers: { ...this.headers(), accept: "text/event-stream" }, signal },
    );
    if (!res.ok) {
      throw new ApiError(res.status, "stream_failed", `stream returned ${res.status}`);
    }
    if (!res.body) throw new ApiError(502, "no_body", "stream returned no body");
    return res.body;
  }

  /** Fetch open requests for a task from GET /tasks/{id}.
   *  The task id is the root session id; task.requests[] contains the open
   *  requests addressed to the caller. Returns [] on 404 (task not yet created). */
  async listOpenRequests(taskId: string): Promise<TaskRequest[]> {
    try {
      const data = await this.request<{
        task: { requests?: TaskRequest[] };
      }>("GET", `/tasks/${encodeURIComponent(taskId)}`);
      return data.task.requests ?? [];
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) return [];
      throw error;
    }
  }

  async answerRequest(
    taskId: string,
    requestId: string,
    answer: Record<string, unknown>,
  ): Promise<void> {
    await this.request(
      "POST",
      `/tasks/${encodeURIComponent(taskId)}/requests/${encodeURIComponent(requestId)}/answer`,
      answer,
    );
  }

  /** POST /api/v1/bridges — returns 404 when lane B not yet landed.
   *  Real shape: {bridge: {id, name, …}, connect_token: "brc_…"} — connect_token
   *  is at the TOP level, same convention as Mac machines (bridge PR #3314). */
  async createBridge(name: string): Promise<{ id: string; connectToken: string } | null> {
    try {
      const data = await this.request<{
        bridge: { id: string };
        connect_token?: string;
      }>("POST", "/bridges", { name });
      // connect_token is at top level; fall back to nested for forward-compat
      const token =
        data.connect_token ??
        (data as unknown as { bridge: { connect_token?: string } }).bridge.connect_token ??
        "";
      return { id: data.bridge.id, connectToken: token };
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) return null;
      throw error;
    }
  }

  /** POST /api/v1/bridges/{id}/servers — returns null on 404.
   *  Requires the bridge connect token as bearer (not the workspace API key).
   *  session_id must be a public sess_… id.
   *  Real shape: {server: {id, bridge_id, name, mcp_url, created_at}} */
  async registerBridgeServer(
    bridgeId: string,
    name: string,
    connectToken: string,
    sessionId?: string,
  ): Promise<{ id: string; mcpUrl: string } | null> {
    try {
      const body: Record<string, unknown> = { name };
      if (sessionId) body["session_id"] = sessionId;
      const data = await this.request<{
        server: { id: string; bridge_id: string; name: string; mcp_url: string; created_at?: string };
      }>("POST", `/bridges/${encodeURIComponent(bridgeId)}/servers`, body, {
        authorization: `Bearer ${connectToken}`,
      });
      return { id: data.server.id, mcpUrl: data.server.mcp_url };
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) return null;
      throw error;
    }
  }

  /** GET /api/v1/desktop/requests?wait=25 — long-poll for relay requests. */
  async longPollDesktopRequests(
    connectToken: string,
    signal: AbortSignal,
  ): Promise<RelayRequest[]> {
    try {
      const data = await this.request<{
        requests: Array<{ id: string; mount_id: string; method: string; body: string | null }>;
      }>("GET", "/desktop/requests?wait=25", undefined, {
        authorization: `Bearer ${connectToken}`,
        "x-skip-universe": "1",
      });
      return (data.requests ?? []).map((r) => ({
        id: r.id,
        serverId: relayServerKey(r.mount_id),
        method: r.method,
        body: r.body,
      }));
    } catch (error) {
      if (signal.aborted) return [];
      if (error instanceof ApiError && (error.status === 404 || error.status === 408)) return [];
      throw error;
    }
  }

  /** Answer one relay request with the HTTP response the pod receives. */
  async answerDesktopRequest(
    requestId: string,
    response: { status: number; headers?: Record<string, string>; body?: string | null },
    connectToken: string,
  ): Promise<void> {
    await this.request(
      "POST",
      `/desktop/requests/${encodeURIComponent(requestId)}/response`,
      { status: response.status, headers: response.headers ?? {}, body: response.body ?? null },
      { authorization: `Bearer ${connectToken}` },
    );
  }
}

/** One MCP HTTP request relayed from a cloud agent to a bridged server. */
export interface RelayRequest {
  id: string;
  /** Prefix-free server id: the relay names it dmt_…, registration brs_…. */
  serverId: string;
  method: string;
  body: string | null;
}

export function relayServerKey(id: string): string {
  return id.replace(/^(dmt|brs)_/, "");
}

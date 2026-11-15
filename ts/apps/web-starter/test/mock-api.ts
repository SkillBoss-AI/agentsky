// A loopback stand-in for the AgentSky public API and its sign-in service, for the starter's tests and
// screenshots. Every route it answers is a documented /v1 operation (test/mock-api.contract.test.ts checks the
// method and path against the SDK's openapi.json), and every body it returns is typed with the SDK's generated
// `paths`, so a change to the contract that the starter depends on fails the typecheck here instead of drifting.
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { paths } from "@agentsky/sdk";

type Method = "get" | "post" | "put" | "patch" | "delete";
type Json<T> = T extends { content: { "application/json": infer B } } ? B : never;
/** The documented success body of one operation (200, else 201). */
export type Ok<P extends keyof paths, M extends Method & keyof paths[P]> = paths[P][M] extends { responses: infer R }
  ? R extends { 200: infer A } ? Json<A> : R extends { 201: infer B } ? Json<B> : never
  : never;
/** The documented JSON request body of one operation. */
export type Body<P extends keyof paths, M extends Method & keyof paths[P]> = paths[P][M] extends { requestBody?: infer B }
  ? NonNullable<B> extends { content: { "application/json": infer J } } ? J : never
  : never;

type Event = Ok<"/sessions/{id}/events", "get">["events"][number];
type Session = Ok<"/sessions/{id}", "get"> extends { session: infer S } ? S : Ok<"/sessions", "post">["session"];
type Universe = Ok<"/universes", "get">["universes"][number];
type Task = Ok<"/tasks/{id}", "get">["task"];
type Run = Ok<"/runs", "get">["data"][number];
type FileRow = Ok<"/files", "get">["data"][number];
type Artifact = Extract<Ok<"/artifacts", "get">, { artifacts: unknown[] }>["artifacts"][number];

/** One route the mock answers: the documented method and path template, and its handler. */
export interface MockRoute {
  method: Uppercase<Method>;
  path: keyof paths;
  handle(request: MockRequest): Promise<Reply> | Reply;
}
export interface MockRequest {
  params: Record<string, string>;
  query: URLSearchParams;
  body: unknown;
  headers: IncomingMessage["headers"];
  bearer: string | null;
  workspace: string | null;
}
type Reply = { status?: number; body?: unknown; stream?: string };

export interface RecordedCall {
  method: string;
  path: string;
  bearer: string | null;
  workspace: string | null;
  origin: string | undefined;
}

export const API_KEY = "ast_mockkey_0123456789abcdefghij";
export const CLIENT_ID = "app_0123456789abcdef01234567";

interface SessionState {
  session: Session;
  events: Event[];
  runs: Run[];
  streams: Set<ServerResponse>;
  requests: Task["requests"];
  files: FileRow[];
  artifacts: Artifact[];
  billed: number;
  turns: number;
}

export interface MockApi {
  url: string;
  apiUrl: string;
  calls: RecordedCall[];
  /** Which bearer tokens the API accepts. API_KEY always; app access tokens once issued. */
  tokens: Set<string>;
  revoked: string[];
  /** The sessions whose stream was opened with a ticket (no Authorization header), in order. */
  ticketStreams: string[];
  sessions: Map<string, SessionState>;
  routes: MockRoute[];
  /** Ends the stream of a session without ending the session, as a dropped connection does. */
  dropStreams(sessionId: string): void;
  close(): Promise<void>;
}

const now = () => new Date().toISOString();
let seq = 0;
const nextId = (prefix: string) => `${prefix}_${(++seq).toString(36).padStart(6, "0")}`;

export async function startMockApi(options: { universes?: Universe[]; balance?: number; appScopes?: "all" | "app"; port?: number } = {}): Promise<MockApi> {
  const calls: RecordedCall[] = [];
  const tokens = new Set<string>([API_KEY]);
  const appTokens = new Set<string>();
  const refreshTokens = new Map<string, string>();
  const codes = new Map<string, { challenge: string; redirect: string }>();
  const revoked: string[] = [];
  const ticketStreams: string[] = [];
  const sessions = new Map<string, SessionState>();
  let universes: Universe[] = options.universes ?? [
    { slug: "personal-ada", name: "Ada's workspace", isPersonal: true, isDefault: true, createdAt: now() },
    { slug: "research", name: "Research", isPersonal: false, isDefault: false, createdAt: now() },
  ];
  const balance = options.balance ?? 42.5;

  const push = (state: SessionState, event: Omit<Event, "id" | "sessionId" | "at"> & Record<string, unknown>) => {
    const full = { id: nextId("evt"), sessionId: state.session.id!, at: now(), rowId: state.events.length + 1, ...event } as Event;
    state.events.push(full);
    if (event.type !== "user.message") for (const stream of state.streams) stream.write(`id: ${full.id}\nevent: ${full.type}\ndata: ${JSON.stringify(full)}\n\n`);
    return full;
  };
  const setRun = (state: SessionState, runId: string, status: Run["status"]) => {
    const run = state.runs.find((r) => r.id === runId);
    if (run) run.status = status;
  };
  const finish = (state: SessionState, runId: string, text: string) => {
    push(state, { type: "agent.message", run_id: runId, messageId: nextId("msg"), parts: [{ type: "text", text }], text });
    push(state, { type: "session.status_idle", run_id: runId, stop_reason: { type: "end_turn" } });
    setRun(state, runId, "completed");
    state.session.status = "idle";
    state.turns += 1;
    state.billed = Math.round((state.billed + 0.0125) * 10000) / 10000;
  };
  const later = (fn: () => void, ms = 30) => setTimeout(fn, ms);

  /** The scripted agent: answers, asks a question, writes a file, or keeps working until stopped. */
  const startTurn = (state: SessionState, text: string, retryOf?: string) => {
    const runId = nextId("run");
    state.runs.unshift({ id: runId, session_id: state.session.id!, agent_id: state.session.agentId ?? "agent_mock", status: "running", product: null, output_available: false, ...(retryOf ? { retry_of: retryOf } : {}) } as Run);
    state.session.status = "running";
    later(() => {
      push(state, { type: "session.status_running", run_id: runId });
      if (/\bfail\b/i.test(text)) {
        later(() => {
          push(state, { type: "session.error", run_id: runId, error: { type: "agent_error", message: "The agent hit an error.", retry_status: "exhausted" } });
          push(state, { type: "session.status_idle", run_id: runId, stop_reason: { type: "retries_exhausted" } });
          setRun(state, runId, "failed");
          state.session.status = "idle";
        });
      } else if (/\bask\b/i.test(text)) {
        const callId = nextId("call");
        push(state, { type: "agent.tool_use", run_id: runId, part: { type: "tool_call", call_id: callId, tool_name: "ask_user", args: { question: "Which colour should the logo be?" } } });
        state.requests.push({
          id: callId, session_id: state.session.id!, message_id: nextId("msg"), kind: "question", subject: null,
          question: "Which colour should the logo be?", options: [{ id: "blue", label: "Blue" }, { id: "green", label: "Green" }],
          allow_free_text: true, required_user_id: null, due_at: null, created_at: now(),
        });
        setRun(state, runId, "waiting_input");
      } else if (/\b(?:slow|wait)\b/i.test(text)) {
        push(state, { type: "agent.reasoning", run_id: runId, part: { type: "reasoning", text: "Planning a long task…", redacted: false } });
      } else {
        later(() => {
          if (/\bfile\b/i.test(text)) {
            push(state, { type: "agent.tool_use", run_id: runId, part: { type: "tool_call", call_id: "write-1", tool_name: "write_file", args: { path: "report.md" } } });
            push(state, { type: "agent.tool_result", run_id: runId, part: { type: "tool_result", call_id: "write-1", tool_name: "write_file", result: { ok: true }, status: "ok" } });
            state.files.unshift({ type: "file", id: nextId("file"), created_at: now(), filename: "report.md", mime_type: "text/markdown", size_bytes: 2048, downloadable: true, attach_by_default: false, expires_at: null });
            state.artifacts.unshift({ id: nextId("art"), task_id: state.session.id!, name: "Quarterly report", kind: "page", version: 1, entry: "index.html", files: [], share_url: "https://example.test/a/quarterly", created_at: now(), updated_at: now() } as unknown as Artifact);
          }
          finish(state, runId, `You said: ${text}`);
        });
      }
    });
    return runId;
  };

  const session = (id: string) => {
    const state = sessions.get(id);
    if (!state) throw Object.assign(new Error("not found"), { status: 404 });
    return state;
  };
  const appOnly = /^\/v1\/(?:whoami|tasks|sessions|agents|catalog)(?:\/|$)/;
  // Stream tickets, as the conversation plane issues them: one use, one session, the credential that asked.
  const tickets = new Map<string, { sessionId: string; bearer: string }>();

  const routes: MockRoute[] = [
    { method: "GET", path: "/whoami", handle: ({ workspace }): Reply => ({ body: {
      user: { id: "user_ada", email: "ada@example.test", name: "Ada" },
      universe: { slug: workspace ?? universes[0]!.slug!, name: universes.find((u) => u.slug === (workspace ?? universes[0]!.slug))?.name ?? "", isPersonal: true },
      scopes: ["read", "write"], auth: "token",
    } satisfies Ok<"/whoami", "get"> }) },
    { method: "GET", path: "/universes", handle: (): Reply => ({ body: { universes } satisfies Ok<"/universes", "get"> }) },
    { method: "POST", path: "/universes", handle: ({ body }): Reply => {
      const input = body as Body<"/universes", "post">;
      const created: Universe = { slug: input.slug, name: input.name ?? input.slug, isPersonal: false, isDefault: false, createdAt: now() };
      universes = [...universes, created];
      return { status: 201, body: created };
    } },
    { method: "GET", path: "/billing", handle: (): Reply => ({ body: { balance_usd: balance, card_on_file: true, purchased_balance_usd: balance, bonus_balance_usd: 0 } satisfies Ok<"/billing", "get"> }) },
    { method: "GET", path: "/agents", handle: (): Reply => ({ body: { agents: [{ id: "agent_mock", name: "helper", displayName: "Helper agent", archived: false }] } as Ok<"/agents", "get"> }) },
    { method: "GET", path: "/catalog/agents", handle: (): Reply => ({ body: { agents: [] } as unknown as Ok<"/catalog/agents", "get"> }) },
    { method: "GET", path: "/sessions", handle: (): Reply => ({ body: { sessions: [...sessions.values()].map((s) => s.session).reverse(), next_cursor: null } satisfies Ok<"/sessions", "get"> }) },
    { method: "POST", path: "/sessions", handle: ({ body }): Reply => {
      const input = body as Body<"/sessions", "post">;
      const id = nextId("sess");
      const created = { id, agentId: input.agent, title: input.title ?? null, status: "idle", archived: false, updatedAt: now(), createdAt: now() } as Session;
      sessions.set(id, { session: created, events: [], runs: [], streams: new Set(), requests: [], files: [], artifacts: [], billed: 0, turns: 0 });
      return { status: 201, body: { session: created } satisfies Ok<"/sessions", "post"> };
    } },
    { method: "GET", path: "/sessions/{id}/events", handle: ({ params, query }): Reply => {
      const state = session(params.id!);
      const after = Number(query.get("cursor") ?? 0);
      const events = state.events.filter((e) => (e.rowId ?? 0) > after);
      return { body: { events, cursor: String(state.events.length), hasMore: false } satisfies Ok<"/sessions/{id}/events", "get"> };
    } },
    { method: "POST", path: "/sessions/{id}/events", handle: ({ params, body }): Reply => {
      const state = session(params.id!);
      const input = body as Body<"/sessions/{id}/events", "post">;
      const data: Ok<"/sessions/{id}/events", "post">["data"] = [];
      for (const event of input.events) {
        if (event.type !== "user.message") continue;
        const text = event.content.map((block) => (block.type === "text" ? block.text : "")).join(" ");
        if (state.session.title === "New session") state.session.title = text.slice(0, 40);
        const runId = startTurn(state, text);
        data.push(push(state, { type: "user.message", run_id: runId, content: event.content, actor: { id: "user_ada", name: "Ada" } }));
      }
      return { body: { data } satisfies Ok<"/sessions/{id}/events", "post"> };
    } },
    { method: "GET", path: "/sessions/{id}/stream", handle: ({ params }): Reply => ({ stream: params.id! }) },
    { method: "POST", path: "/sessions/{id}/stream_tickets", handle: ({ params, bearer }): Reply => {
      session(params.id!);
      const ticket = `stk_${nextId("ticket").replace(/[^A-Za-z0-9]/g, "").padEnd(43, "x").slice(0, 43)}`;
      tickets.set(ticket, { sessionId: params.id!, bearer: bearer! });
      return { status: 201, body: { ticket, session_id: params.id!, expires_at: new Date(Date.now() + 60_000).toISOString(), expires_in: 60 } satisfies Ok<"/sessions/{id}/stream_tickets", "post"> };
    } },
    { method: "POST", path: "/sessions/{id}/interrupt", handle: ({ params, body }): Reply => {
      const state = session(params.id!);
      const input = (body ?? {}) as Body<"/sessions/{id}/interrupt", "post">;
      const open = state.runs.filter((r) => ["running", "waiting_input", "queued"].includes(r.status ?? ""));
      const targets = input.run_id ? open.filter((r) => r.id === input.run_id) : open.slice(0, 1);
      if (!targets.length) return { body: { status: "no_turn" } satisfies Ok<"/sessions/{id}/interrupt", "post"> };
      for (const run of targets) {
        later(() => {
          push(state, { type: "user.interrupt", run_id: run.id!, by: "user_ada" });
          push(state, { type: "session.status_idle", run_id: run.id!, stop_reason: { type: "end_turn" } });
          run.status = "interrupted";
          state.session.status = "idle";
        });
      }
      return { body: { status: "interrupting" } satisfies Ok<"/sessions/{id}/interrupt", "post"> };
    } },
    { method: "GET", path: "/runs", handle: ({ query }): Reply => ({ body: { data: session(query.get("session_id") ?? "").runs, cursor: null, has_more: false } as Ok<"/runs", "get"> }) },
    { method: "POST", path: "/runs/{id}/retry", handle: ({ params }): Reply => {
      const state = [...sessions.values()].find((s) => s.runs.some((r) => r.id === params.id));
      if (!state) return { status: 404, body: { error: { code: "not_found", message: "No such run." } } };
      const original = state.events.find((e) => e.type === "user.message" && (e as Record<string, unknown>).run_id === params.id) as Record<string, unknown> | undefined;
      const text = ((original?.content as Array<{ text?: string }> | undefined) ?? []).map((b) => b.text ?? "").join(" ").replace(/\b(?:fail|slow|wait)\b/gi, "").trim() || "retry";
      const runId = startTurn(state, text, params.id);
      return { body: { run: state.runs.find((r) => r.id === runId) } as Ok<"/runs/{id}/retry", "post"> };
    } },
    { method: "GET", path: "/tasks/{id}", handle: ({ params }): Reply => {
      const state = session(params.id!);
      return { body: { task: { id: state.session.id!, title: state.session.title ?? "", requests: state.requests } as unknown as Task } satisfies Ok<"/tasks/{id}", "get"> };
    } },
    { method: "POST", path: "/tasks/{id}/requests/{request_id}/answer", handle: ({ params, body }): Reply => {
      const state = session(params.id!);
      const request = state.requests.find((r) => r.id === params.request_id);
      if (!request) return { status: 404, body: { error: { code: "not_found", message: "No open request with that id." } } };
      const input = body as Body<"/tasks/{id}/requests/{request_id}/answer", "post">;
      const answer = "option_id" in input ? request.options.find((o) => o.id === input.option_id)?.label ?? input.option_id : "text" in input ? input.text : "files";
      state.requests = state.requests.filter((r) => r !== request);
      const run = state.runs.find((r) => r.status === "waiting_input");
      later(() => {
        push(state, { type: "agent.tool_result", run_id: run?.id, part: { type: "tool_result", call_id: request.id, tool_name: "ask_user", result: { answer }, status: "ok" } });
        if (run) { run.status = "running"; finish(state, run.id!, `Making the logo ${answer}.`); }
      });
      return { body: { session_id: state.session.id!, message_id: request.message_id } satisfies Ok<"/tasks/{id}/requests/{request_id}/answer", "post"> };
    } },
    { method: "GET", path: "/files", handle: ({ query }): Reply => ({ body: { data: session(query.get("scope_id") ?? "").files, next_page: null } satisfies Ok<"/files", "get"> }) },
    { method: "GET", path: "/files/{file_id}/content", handle: (): Reply => ({ body: "# Report\n" }) },
    { method: "GET", path: "/sessions/{id}/workspace/files", handle: ({ params }): Reply => {
      const state = session(params.id!);
      const entries = state.files.map((f) => ({ name: f.filename, type: "file" as const, size: f.size_bytes, mtime: f.created_at }));
      return { body: { path: "/data/workspace", entries, truncated: false, limit: 200 } satisfies Ok<"/sessions/{id}/workspace/files", "get"> };
    } },
    { method: "GET", path: "/artifacts", handle: ({ query }): Reply => ({ body: { artifacts: session(query.get("task_id") ?? "").artifacts } as Ok<"/artifacts", "get"> }) },
    { method: "GET", path: "/sessions/{id}/usage", handle: ({ params }): Reply => {
      const state = session(params.id!);
      return { body: { session: state.session.id!, totals: { billedCostUsd: state.billed, inputTokens: state.turns * 1200, outputTokens: state.turns * 300, turns: state.turns, listCostUsd: state.billed }, entries: [], cursor: null } as Ok<"/sessions/{id}/usage", "get"> };
    } },
  ];

  const match = (method: string, pathname: string): { route: MockRoute; params: Record<string, string> } | null => {
    for (const route of routes) {
      if (route.method !== method) continue;
      const names: string[] = [];
      const pattern = new RegExp(`^/v1${String(route.path).replace(/\{([^}]+)\}/g, (_, name: string) => { names.push(name); return "([^/]+)"; })}$`);
      const found = pattern.exec(pathname);
      if (found) return { route, params: Object.fromEntries(names.map((name, i) => [name, decodeURIComponent(found[i + 1]!)])) };
    }
    return null;
  };

  const readBody = (req: IncomingMessage) => new Promise<string>((resolve) => {
    let text = "";
    req.on("data", (chunk: Buffer) => { text += chunk.toString("utf8"); });
    req.on("end", () => resolve(text));
  });

  const cors = (res: ServerResponse, req: IncomingMessage) => {
    res.setHeader("Access-Control-Allow-Origin", req.headers.origin ?? "*");
    res.setHeader("Access-Control-Allow-Headers", "authorization, content-type, x-universe, idempotency-key, accept");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
    res.setHeader("Access-Control-Expose-Headers", "Request-Id");
  };
  const json = (res: ServerResponse, status: number, body: unknown) => {
    res.writeHead(status, { "content-type": typeof body === "string" ? "text/markdown" : "application/json", "request-id": nextId("req") });
    res.end(typeof body === "string" ? body : JSON.stringify(body));
  };

  const server = createServer(async (req, res) => {
    cors(res, req);
    if (req.method === "OPTIONS") { res.writeHead(204); return res.end(); }
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const auth = req.headers.authorization ?? "";
    const bearer = auth.startsWith("Bearer ") ? auth.slice(7) : null;
    const workspace = (req.headers["x-universe"] as string | undefined) ?? null;
    calls.push({ method: req.method ?? "GET", path: url.pathname, bearer, workspace, origin: req.headers.origin });
    const raw = await readBody(req);

    // The sign-in service (issuer) on the same loopback origin.
    if (url.pathname === "/api/auth/oauth2/token" && req.method === "POST") {
      const form = new URLSearchParams(raw);
      if (form.get("client_id") !== CLIENT_ID) return json(res, 401, { error: "invalid_client" });
      const issue = () => {
        const access = `jwt_${nextId("at")}`;
        const refresh = `rt_${nextId("rt")}`;
        appTokens.add(access);
        tokens.add(access);
        refreshTokens.set(refresh, access);
        return { access_token: access, refresh_token: refresh, token_type: "Bearer", expires_in: 3600, scope: "openid offline_access read write" };
      };
      if (form.get("grant_type") === "authorization_code") {
        const code = codes.get(form.get("code") ?? "");
        codes.delete(form.get("code") ?? "");
        const verifier = form.get("code_verifier") ?? "";
        const { createHash } = await import("node:crypto");
        const challenge = createHash("sha256").update(verifier).digest("base64url");
        if (!code || code.challenge !== challenge || code.redirect !== form.get("redirect_uri")) return json(res, 400, { error: "invalid_grant" });
        return json(res, 200, issue());
      }
      if (form.get("grant_type") === "refresh_token") {
        const previous = refreshTokens.get(form.get("refresh_token") ?? "");
        if (!previous) return json(res, 400, { error: "invalid_grant" });
        tokens.delete(previous);
        refreshTokens.delete(form.get("refresh_token") ?? "");
        return json(res, 200, issue());
      }
      return json(res, 400, { error: "unsupported_grant_type" });
    }
    if (url.pathname === "/api/auth/oauth2/revoke" && req.method === "POST") {
      const token = new URLSearchParams(raw).get("token") ?? "";
      revoked.push(token);
      const access = refreshTokens.get(token);
      if (access) { tokens.delete(access); refreshTokens.delete(token); }
      return json(res, 200, {});
    }
    // What the consent page would hand back after the person allows the app: a code bound to the PKCE challenge.
    if (url.pathname === "/test/consent" && req.method === "POST") {
      const input = JSON.parse(raw) as { challenge: string; redirect: string };
      const code = nextId("code");
      codes.set(code, input);
      return json(res, 200, { code });
    }

    if (!url.pathname.startsWith("/v1/")) return json(res, 404, { error: { code: "not_found", message: "Not found." } });
    const ticketed = /^\/v1\/sessions\/([^/]+)\/stream$/.exec(url.pathname);
    if (ticketed && !bearer && url.searchParams.has("ticket")) {
      const held = tickets.get(url.searchParams.get("ticket")!);
      tickets.delete(url.searchParams.get("ticket")!);
      if (!held || held.sessionId !== ticketed[1] || !tokens.has(held.bearer)) return json(res, 401, { error: { code: "invalid_ticket", message: "this stream ticket is unknown, used or expired" } });
      ticketStreams.push(ticketed[1]!);
      const state = session(ticketed[1]!);
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
      res.write(": open\n\n");
      state.streams.add(res);
      req.on("close", () => state.streams.delete(res));
      return;
    }
    if (!bearer || !tokens.has(bearer)) return json(res, 401, { error: { code: "invalid_token", message: "token is not valid for this API" } });
    // As the platform does: an app acting for a person reaches only these routes (asteroids app-token.ts).
    if (options.appScopes === "app" && appTokens.has(bearer) && !appOnly.test(url.pathname)) {
      return json(res, 403, { error: { code: "forbidden", message: "apps acting for a person cannot use this route" } });
    }
    const found = match(req.method ?? "GET", url.pathname);
    if (!found) return json(res, 404, { error: { code: "not_found", message: `${req.method} ${url.pathname} is not served by the mock` } });
    try {
      const reply = await found.route.handle({
        params: found.params, query: url.searchParams, body: raw ? JSON.parse(raw) : undefined, headers: req.headers, bearer, workspace,
      });
      if (reply.stream) {
        const state = session(reply.stream);
        res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
        res.write(": open\n\n");
        state.streams.add(res);
        req.on("close", () => state.streams.delete(res));
        return;
      }
      return json(res, reply.status ?? 200, reply.body ?? {});
    } catch (error) {
      const status = (error as { status?: number }).status ?? 500;
      return json(res, status, { error: { code: status === 404 ? "not_found" : "internal", message: (error as Error).message } });
    }
  });

  await new Promise<void>((resolve) => server.listen(options.port ?? 0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  const url = `http://127.0.0.1:${port}`;
  return {
    url,
    apiUrl: `${url}/v1`,
    calls,
    tokens,
    revoked,
    ticketStreams,
    sessions,
    routes,
    dropStreams(sessionId) {
      const state = sessions.get(sessionId);
      for (const stream of state?.streams ?? []) stream.end();
      state?.streams.clear();
    },
    close: () => new Promise<void>((resolve) => {
      for (const state of sessions.values()) for (const stream of state.streams) stream.end();
      server.closeAllConnections();
      server.close(() => resolve());
    }),
  };
}

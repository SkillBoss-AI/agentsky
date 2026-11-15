// The ACP agent (server role): an ACP client (Kylon, Zed, buzz) spawns this
// process and drives it with initialize / session/new / session/prompt /
// session/cancel. See RFC-0149 §5 for the contract.
//
// Session modes:
//   per-acp (default, except under buzz): one AgentSky session per ACP session,
//            created lazily on the first prompt so the handshake stays inside 60 s.
//   agent:   all ACP sessions share one AgentSky session (buzz default; today's
//            behaviour).
import { randomUUID } from "node:crypto";
import type { StreamEvent, SkyApi, TaskRequest } from "./api.js";
import { ApiError } from "./api.js";
import { extractChannelId, postReply } from "./buzz.js";
import { log, type Config } from "./config.js";
import { EventBus } from "./events.js";
import { RpcError, type RpcEndpoint } from "./rpc.js";
import { McpBridge } from "./bridge.js";

export const VERSION = "0.2.3";
const PROTOCOL_VERSION = 1;

const BRIDGE_NOTE =
  "[Bridge note] You are connected to this Buzz workspace through the AgentSky " +
  "bridge. The `buzz` CLI and Nostr relay are NOT available in your environment — " +
  "do not attempt to run `buzz` commands. Write your reply as plain response " +
  "text; the bridge posts it to the correct channel for you.";

interface PromptParams {
  sessionId?: string;
  prompt?: Array<{ type?: string; text?: string; [key: string]: unknown }>;
}

interface SessionNewParams {
  cwd?: string;
  mcpServers?: Array<{
    name: string;
    command?: string;
    args?: string[];
    env?: Record<string, string>;
    url?: string;
    type?: "stdio" | "http" | "sse";
  }>;
  [key: string]: unknown;
}

type StopReason = "end_turn" | "cancelled" | "max_tokens" | "refusal";

interface SessionState {
  skySessionId: string;
  taskId: string | null;
  bus: EventBus;
  canReopen: boolean;
}

/** The platform's option ids for yes, one request at a time: Always on (`allow_always`) is never chosen for a client. */
const GRANT_OPTION_IDS = ["allow_once", "allow", "confirm", "approve", "raise"];
/** The platform's option ids for no. */
const REFUSAL_OPTION_IDS = ["deny", "decline", "skip", "wait"];
/** Requests a person has to act on: a permission does not connect an app or do a step in a browser. */
const PERSON_ONLY_KINDS = ["connect_app", "connect_account", "browser_handoff"];
const NOT_ANSWERED = Symbol("not answered");

/** ACP's kind for one of the platform's options, which is how a client knows a yes from a no. */
function permissionOptionKind(optionId: string): "allow_once" | "allow_always" | "reject_once" {
  if (optionId === "allow_always") return "allow_always";
  return REFUSAL_OPTION_IDS.includes(optionId) ? "reject_once" : "allow_once";
}

export class AcpAgent {
  // per-acp mode: ACP session id → AgentSky session state (populated lazily)
  private perAcpSessions = new Map<string, SessionState>();
  // per-acp mode: ACP session id → pending params from session/new
  private pendingNewParams = new Map<string, SessionNewParams>();

  // agent mode: the single shared session
  private sharedState: SessionState | null = null;
  private sharedInitPromise: Promise<SessionState> | null = null;

  private turnChain: Promise<unknown> = Promise.resolve();
  private inflight = false;
  private interruptRequested = false;
  private acpSessionCounter = 0;
  private bridge: McpBridge;

  constructor(
    private readonly config: Config,
    private readonly api: SkyApi,
    private readonly rpc: RpcEndpoint,
  ) {
    this.bridge = new McpBridge(api);
  }

  register(): void {
    this.rpc.on("initialize", (params) => this.initialize(params as { protocolVersion?: number }));
    this.rpc.on("authenticate", () => ({}));
    this.rpc.on("session/new", (params) => this.newSession(params as SessionNewParams));
    this.rpc.on("session/prompt", (params) => this.prompt(params as PromptParams));
    this.rpc.on("session/cancel", () => this.cancel());
  }

  private initialize(params: { protocolVersion?: number }): Record<string, unknown> {
    const requested = params?.protocolVersion;
    if (requested !== undefined && requested !== PROTOCOL_VERSION) {
      throw new RpcError(
        -32602,
        `unsupported protocol version ${requested}; this adapter supports version ${PROTOCOL_VERSION}`,
      );
    }
    if (!this.config.token) {
      throw new RpcError(-32000, "SKY_API_TOKEN is not set; set it with --env SKY_API_TOKEN=ast_…");
    }
    return {
      protocolVersion: PROTOCOL_VERSION,
      agentCapabilities: {
        loadSession: this.config.sessionMode === "agent",
        promptCapabilities: { image: false, audio: false, embeddedContext: false },
      },
      authMethods: [],
      agentInfo: { name: "agentsky-acp", version: VERSION },
    };
  }

  private async newSession(params: SessionNewParams): Promise<{ sessionId: string }> {
    const acpSessionId = `sky-acp-${++this.acpSessionCounter}-${randomUUID().slice(0, 8)}`;

    if (this.config.sessionMode === "agent") {
      // Ensure the shared session is ready in the background; session/prompt waits on it.
      void this.ensureShared();
    } else {
      // Store params for lazy creation on first prompt
      this.pendingNewParams.set(acpSessionId, params);
    }

    return { sessionId: acpSessionId };
  }

  // ── Session resolution ────────────────────────────────────────────────────

  private ensureShared(): Promise<SessionState> {
    this.sharedInitPromise ??= this.createSharedState();
    return this.sharedInitPromise;
  }

  private async createSharedState(): Promise<SessionState> {
    const sessionId = await this.api.resolveSession();
    const bus = new EventBus(this.api, sessionId);
    await bus.primeCursor().catch((error) => {
      log(`cursor prime failed (continuing live-only): ${String(error)}`);
    });
    void bus.run();
    this.sharedState = { skySessionId: sessionId, taskId: null, bus, canReopen: true };
    log(`attached to shared session ${sessionId}`);
    return this.sharedState;
  }

  private async ensurePerAcp(acpSessionId: string): Promise<SessionState> {
    const existing = this.perAcpSessions.get(acpSessionId);
    if (existing) return existing;

    const params = this.pendingNewParams.get(acpSessionId) ?? {};
    const httpOverlay: Array<{ name: string; url: string }> = [];
    const stdioEntries: Array<{
      name: string;
      command: string;
      args?: string[];
      env?: Record<string, string>;
    }> = [];

    for (const srv of params.mcpServers ?? []) {
      const isHttp =
        srv.type === "http" || srv.type === "sse" || (srv.url && !srv.command);
      if (isHttp && srv.url) {
        httpOverlay.push({ name: srv.name, url: srv.url });
      } else if (srv.command) {
        stdioEntries.push({ name: srv.name, command: srv.command, args: srv.args, env: srv.env });
      }
    }

    const { id: skySessionId, taskId, canReopen } = await this.api.createSession({
      title: `acp-${acpSessionId}`,
      budgetCents: this.config.budgetCents,
      mcpServers: httpOverlay.length > 0 ? httpOverlay : undefined,
    });

    // Spawn stdio MCP servers and register them as bridge servers if enabled
    if (this.config.mcpBridge && stdioEntries.length > 0) {
      const urlMap = await this.bridge.setup(stdioEntries, skySessionId);
      if (urlMap.size > 0) {
        const bridged = [...urlMap].map(([name, url]) => ({ name, url }));
        await this.api.setMcpServers(skySessionId, [...httpOverlay, ...bridged]);
      }
      if (urlMap.size < stdioEntries.length) {
        const missing = stdioEntries
          .filter((e) => !urlMap.has(e.name))
          .map((e) => e.name)
          .join(", ");
        log(`stdio mcp server(s) not registered: ${missing}`);
      }
    } else if (!this.config.mcpBridge && stdioEntries.length > 0) {
      log(
        `stdio mcp servers ignored (SKY_ACP_MCP_BRIDGE=0): ${stdioEntries.map((e) => e.name).join(", ")}`,
      );
    }

    const bus = new EventBus(this.api, skySessionId);
    await bus.primeCursor().catch((error) => {
      log(`cursor prime failed (continuing live-only): ${String(error)}`);
    });
    void bus.run();
    const state: SessionState = { skySessionId, taskId, bus, canReopen };
    this.perAcpSessions.set(acpSessionId, state);
    this.pendingNewParams.delete(acpSessionId);
    log(`created per-acp session ${skySessionId} for acp session ${acpSessionId}`);
    return state;
  }

  private async resolveState(acpSessionId: string | undefined): Promise<SessionState> {
    if (this.config.sessionMode === "agent") {
      return this.ensureShared();
    }
    if (!acpSessionId) throw new RpcError(-32602, "sessionId required in per-acp mode");
    return this.ensurePerAcp(acpSessionId);
  }

  // ── Turns ─────────────────────────────────────────────────────────────────

  private prompt(params: PromptParams): Promise<{ stopReason: StopReason }> {
    const turn = this.turnChain.then(
      () => this.runTurn(params),
      () => this.runTurn(params),
    );
    this.turnChain = turn.catch(() => undefined);
    return turn;
  }

  private async runTurn(params: PromptParams): Promise<{ stopReason: StopReason }> {
    const state = await this.resolveState(params.sessionId);
    const { skySessionId: sessionId, bus, taskId } = state;

    const blocks = params.prompt ?? [];
    const textBlocks = blocks.filter(
      (block) => block.type === "text" && typeof block.text === "string",
    );
    if (textBlocks.length === 0) return { stopReason: "end_turn" };

    const acpSessionId = params.sessionId;
    const channelId = extractChannelId(
      textBlocks.map((b) => b.text as string).join("\n"),
    );

    // RFC item 3: first text block → system.message (context); rest → user.message
    let systemText: string | null = null;
    let userText: string;
    if (this.config.contextBlock && textBlocks.length > 1) {
      systemText = textBlocks[0].text as string;
      userText = textBlocks
        .slice(1)
        .map((b) => b.text as string)
        .join("\n\n");
    } else {
      userText = textBlocks.map((b) => b.text as string).join("\n\n");
    }

    if (!userText.trim() && !systemText) return { stopReason: "end_turn" };

    let replyText = "";
    let sawTurnActivity = false;
    this.interruptRequested = false;
    let settle!: (reason: StopReason) => void;
    let fail!: (error: Error) => void;
    const done = new Promise<StopReason>((resolve, reject) => {
      settle = resolve;
      fail = reject;
    });

    const unsubscribe = bus.onEvent((event: StreamEvent) => {
      switch (event.type) {
        case "agent.message": {
          sawTurnActivity = true;
          const chunk = typeof event.text === "string" ? event.text : "";
          if (chunk) {
            replyText += (replyText ? "\n\n" : "") + chunk;
            this.update(acpSessionId, {
              sessionUpdate: "agent_message_chunk",
              content: { type: "text", text: chunk },
            });
          }
          break;
        }
        case "agent.reasoning": {
          sawTurnActivity = true;
          const part = event.part as { text?: string } | undefined;
          if (part?.text) {
            this.update(acpSessionId, {
              sessionUpdate: "agent_thought_chunk",
              content: { type: "text", text: part.text },
            });
          }
          break;
        }
        case "agent.tool_use": {
          sawTurnActivity = true;
          const part = event.part as { call_id?: string; tool_name?: string } | undefined;
          this.update(acpSessionId, {
            sessionUpdate: "tool_call",
            toolCallId: part?.call_id ?? randomUUID(),
            title: part?.tool_name ?? "tool",
            kind: "other",
            status: "in_progress",
          });
          break;
        }
        case "agent.tool_result": {
          sawTurnActivity = true;
          const part = event.part as { call_id?: string; status?: string } | undefined;
          if (part?.call_id) {
            this.update(acpSessionId, {
              sessionUpdate: "tool_call_update",
              toolCallId: part.call_id,
              status: part.status === "error" ? "failed" : "completed",
            });
          }
          break;
        }
        case "session.status_idle":
          if (sawTurnActivity) settle(this.interruptRequested ? "cancelled" : "end_turn");
          break;
        case "session.error": {
          const error = event.error as { type?: unknown; message?: unknown; retry_status?: unknown } | undefined;
          const retry = typeof error?.retry_status === "string" ? ` (${error.retry_status})` : "";
          log(`session error: ${String(error?.type ?? "")} ${String(error?.message ?? "")}${retry}`);
          break;
        }
        case "session.status_terminated":
          fail(new Error("session terminated"));
          break;
        case "session.deleted":
          fail(new Error("session deleted"));
          break;
      }
    });

    this.inflight = true;
    const timeout = setTimeout(() => {
      log(`turn timeout after ${this.config.turnTimeoutMs}ms — interrupting`);
      this.interruptRequested = true;
      this.api.interrupt(sessionId).catch(() => undefined);
      settle("cancelled");
    }, this.config.turnTimeoutMs);

    // Start polling for task requests (item 4) while the turn runs
    // A session's response names no task; the task API takes the session's id for its root.
    const requestPollStop = this.startRequestPoll(acpSessionId, taskId ?? sessionId, done);

    try {
      await Promise.race([
        bus.waitConnected(),
        new Promise((resolve) => setTimeout(resolve, 10_000)),
      ]);

      const turnKey = randomUUID();

      // Send user message (with buzz bridge note if applicable); the context
      // block (item 3) follows it in the same post as a system.message.
      const messageText =
        this.config.replyPost && channelId
          ? `${userText}\n\n${BRIDGE_NOTE}`
          : userText;

      if (systemText) {
        await this.api.sendMessageWithContext(sessionId, messageText, systemText, turnKey);
      } else {
        await this.api.sendMessage(sessionId, messageText, turnKey);
      }
      sawTurnActivity = true;

      const stopReason = await done;
      if (this.config.replyPost && channelId && replyText.trim()) {
        await postReply(this.config.buzzBin, channelId, replyText.trim());
      } else if (!channelId && replyText.trim() && this.config.replyPost) {
        log("no channel UUID found in prompt — reply not posted to buzz");
      }
      return { stopReason };
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.status === 401 || error.status === 403) {
          throw new RpcError(-32000, `authentication failed: ${error.message}`);
        }
        throw new RpcError(-32603, `agentsky api error (${error.code}): ${error.message}`);
      }
      throw error instanceof RpcError
        ? error
        : new RpcError(-32603, error instanceof Error ? error.message : String(error));
    } finally {
      clearTimeout(timeout);
      unsubscribe();
      requestPollStop?.();
      this.inflight = false;
    }
  }

  // ── Task request forwarding (item 4) ─────────────────────────────────────

  private startRequestPoll(
    acpSessionId: string | undefined,
    taskId: string,
    turnDone: Promise<unknown>,
  ): () => void {
    let stopped = false;
    const stop = () => { stopped = true; };

    void (async () => {
      const POLL_INTERVAL_MS = 3_000;
      const handledRequests = new Set<string>();

      while (!stopped) {
        await Promise.race([
          new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS)),
          turnDone,
        ]);
        if (stopped) break;

        let openRequests: TaskRequest[];
        try {
          openRequests = await this.api.listOpenRequests(taskId);
        } catch {
          continue;
        }

        for (const req of openRequests) {
          if (handledRequests.has(req.id)) continue;
          handledRequests.add(req.id);
          void this.handleTaskRequest(acpSessionId, taskId, req);
        }
      }
    })();

    return stop;
  }

  private async handleTaskRequest(
    acpSessionId: string | undefined,
    taskId: string,
    req: TaskRequest,
  ): Promise<void> {
    const answer = await this.askClient(acpSessionId, req);
    if (answer === NOT_ANSWERED) return;
    try {
      await this.api.answerRequest(taskId, req.id, answer);
    } catch (error) {
      log(
        `failed to answer request ${req.id}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  /**
   * Ask the client, in ACP's own shape: the request's options with their ids, answered by
   * `{outcome: {outcome: "selected", optionId}}` or `{outcome: {outcome: "cancelled"}}`. A selected option is the answer
   * as it stands. A cancel, a timeout or an error reads as a refusal (RFC-0149 D5). A reply of `{granted: boolean}`, the
   * shape this adapter used to expect, still reads as that yes or no.
   */
  private async askClient(acpSessionId: string | undefined, req: TaskRequest): Promise<Record<string, unknown> | typeof NOT_ANSWERED> {
    const options = req.options ?? [];
    let selected: string | null = null;
    let granted = false;
    if (options.length > 0) {
      try {
        const response = await this.rpc.request(
          "session/request_permission",
          {
            sessionId: acpSessionId ?? "",
            toolCall: { toolCallId: req.id, title: req.question ?? req.subject ?? req.kind, status: "pending" },
            options: options.map((option) => ({ optionId: option.id, name: option.label, kind: permissionOptionKind(option.id) })),
            permission: {
              type: this.mapKindToPermission(req.kind),
              title: req.subject ?? req.kind,
              description: req.question ?? "",
              options,
              allowFreeText: req.allow_free_text,
              requestId: req.id,
            },
          },
          this.config.requestTimeoutMs,
        ) as { granted?: boolean; outcome?: { outcome?: string; optionId?: string } } | null;
        if (response?.outcome?.outcome === "selected" && typeof response.outcome.optionId === "string") selected = response.outcome.optionId;
        granted = response?.granted === true;
      } catch (error) {
        log(
          `permission request timed out or failed for ${req.id}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
    const answer = selected === null ? this.answerFor(req, granted) : this.answerForSelected(req, selected);
    if (answer) return answer;
    const chose = selected === null ? (granted ? "a grant" : "a refusal") : `the choice ${selected}`;
    log(
      `not answering request ${req.id} (${req.kind}): no option fits ${chose} among [${options.map((option) => option.id).join(", ")}]; it stays open for a person`,
    );
    return NOT_ANSWERED;
  }

  /** The answer for an option the client selected: that option, unless it is not on offer or claims what a permission cannot do. */
  private answerForSelected(req: TaskRequest, optionId: string): Record<string, unknown> | null {
    if (!(req.options ?? []).some((option) => option.id === optionId)) return null;
    if (REFUSAL_OPTION_IDS.includes(optionId) && req.kind !== "question") return this.refusal(req, optionId);
    if (PERSON_ONLY_KINDS.includes(req.kind)) return null;
    return { option_id: optionId };
  }

  private refusal(req: TaskRequest, optionId: string): Record<string, unknown> {
    const link = typeof req.link === "string" && req.link ? ` Connect here: ${req.link}` : "";
    return { option_id: optionId, note: `The ACP harness did not grant permission.${link}` };
  }

  private mapKindToPermission(kind: string): string {
    switch (kind) {
      case "approval": return "execute";
      case "spend": return "spend";
      case "connect_app": return "connect";
      case "connect_account": return "connect";
      case "question": return "question";
      default: return kind;
    }
  }

  /**
   * The answer the platform accepts for a client's yes or no: one of the request's own options, or text where it takes
   * free text. Null when nothing it offers means that, so the request stays open for a person. Not answering is also
   * the outcome of a grant on a connect or hand-off request: a permission does not connect an app or do a person's
   * step in a browser, so the adapter never claims it did. A question's options are the agent's own and are never read
   * as a yes or no; the client's answer holds no words for it, so it gets the RFC-0149 D5 instruction.
   */
  private answerFor(req: TaskRequest, granted: boolean): Record<string, unknown> | null {
    if (req.kind === "question") {
      return req.allow_free_text === true
        ? { text: "No one can answer here; proceed on your best judgement and state what you assumed" }
        : null;
    }
    const offered = new Set((req.options ?? []).map((option) => option.id));
    if (granted) {
      if (PERSON_ONLY_KINDS.includes(req.kind)) return null;
      const id = GRANT_OPTION_IDS.find((candidate) => offered.has(candidate));
      return id ? { option_id: id } : null;
    }
    const id = REFUSAL_OPTION_IDS.find((candidate) => offered.has(candidate));
    return id ? this.refusal(req, id) : null;
  }

  // ── Cancel ────────────────────────────────────────────────────────────────

  private async cancel(): Promise<void> {
    if (!this.inflight) return;
    this.interruptRequested = true;

    // Identify the running session
    let sessionId: string | null = null;
    if (this.config.sessionMode === "agent" && this.sharedState) {
      sessionId = this.sharedState.skySessionId;
    } else {
      // per-acp: interrupt the most recently created session (the one in flight)
      const last = [...this.perAcpSessions.values()].at(-1);
      if (last) sessionId = last.skySessionId;
    }

    if (!sessionId) return;

    await this.api.interrupt(sessionId).catch((error) => {
      log(`interrupt failed: ${error instanceof Error ? error.message : String(error)}`);
    });

    // Ensure settle within 5 s (Kylon kills the process if not)
    await new Promise<void>((resolve) => setTimeout(resolve, 5_000));
  }

  private update(sessionId: string | undefined, update: Record<string, unknown>): void {
    this.rpc.notify("session/update", { sessionId: sessionId ?? "", update });
  }

  shutdown(): void {
    for (const state of this.perAcpSessions.values()) state.bus.stop();
    this.sharedState?.bus.stop();
    this.bridge.stop();
  }
}

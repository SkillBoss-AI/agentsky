// @agentsky/harness-kit — run any agent loop as an ACP stdio server.
//
// Two exports:
//   serveAcp({ agent })         wraps an AgentInterface over JSON-RPC stdio
//   claudeAgentSdk(options)     produces an AgentInterface from the Claude Agent SDK
//
// The ACP wire framing (JSON-RPC 2.0 over stdio) is handled by RpcEndpoint,
// ts/apps/acp-adapter/src/rpc.ts runs this same endpoint with its own options.

import { randomUUID } from "node:crypto";
export { RpcEndpoint, RpcError } from "./rpc.js";
import { RpcEndpoint, RpcError } from "./rpc.js";

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

/** ACP tool kinds a tool call may report. */
export type ToolKind = "read" | "edit" | "delete" | "move" | "search" | "execute" | "think" | "fetch" | "other";

/** Chunk kinds sent to the ACP client as session/update notifications. */
export type AgentChunk =
  | { type: "agent_message_chunk"; text: string }
  | { type: "agent_thought_chunk"; text: string }
  | { type: "tool_call"; id: string; name: string; input: unknown; kind?: ToolKind }
  | { type: "tool_call_update"; id: string; output: string | null; error: string | null };

/** ACP stop reasons a turn may end with. A turn that fails throws instead. */
export type StopReason = "end_turn" | "max_tokens" | "max_turn_requests" | "refusal" | "cancelled";

/** A tool call the agent wants the client to approve. */
export interface PermissionRequest {
  id: string;
  name: string;
  input: unknown;
  kind?: ToolKind;
}

/** What serveAcp hands each prompt besides the text. */
export interface PromptContext {
  /** Aborted when the client cancels the turn. */
  signal: AbortSignal;
  /** Ask the client to approve one tool call; resolves true only when the client allows it. */
  requestPermission(call: PermissionRequest): Promise<boolean>;
}

/** The interface serveAcp drives. Implement this to expose any agent over ACP. */
export interface AgentInterface {
  /**
   * Start a new agent session.  Returns a durable session id the caller may
   * later pass to loadSession to resume.
   */
  newSession(cwd: string, mcpServers: unknown): Promise<string> | string;

  /**
   * Resume a session by its id.  Optional: omit if the agent does not support
   * resume; the ACP `loadSession` capability is reported false in that case.
   */
  loadSession?(id: string, cwd: string): Promise<string> | string;

  /**
   * Run one prompt turn.  Call emit for each chunk as it arrives; return the
   * stop reason when the turn is complete, or throw when it fails.
   */
  prompt(
    sessionId: string,
    text: string,
    emit: (chunk: AgentChunk) => void,
    context: PromptContext,
  ): Promise<StopReason> | StopReason;

  /** Cancel any in-flight prompt for this session. */
  cancel(sessionId: string): Promise<void> | void;
}

// ---------------------------------------------------------------------------
// serveAcp
// ---------------------------------------------------------------------------

const PROTOCOL_VERSION = 1;
const KIT_VERSION = "0.2.0";

interface SessionParams {
  sessionId?: string;
  cwd?: string;
  mcpServers?: unknown;
  prompt?: Array<{ type?: string; text?: string }>;
}

function acpUpdate(chunk: AgentChunk): Record<string, unknown> {
  switch (chunk.type) {
    case "agent_message_chunk":
    case "agent_thought_chunk":
      return { sessionUpdate: chunk.type, content: { type: "text", text: chunk.text } };
    case "tool_call":
      return {
        sessionUpdate: "tool_call", toolCallId: chunk.id, title: chunk.name,
        kind: chunk.kind ?? "other", status: "in_progress", rawInput: chunk.input,
      };
    case "tool_call_update":
      return {
        sessionUpdate: "tool_call_update", toolCallId: chunk.id, status: chunk.error === null ? "completed" : "failed",
        content: [{ type: "content", content: { type: "text", text: chunk.error ?? chunk.output ?? "" } }],
      };
  }
}

/**
 * Run agent over ACP stdio until stdin closes.  This is the entry point for
 * a workspace harness distribution.
 */
export async function serveAcp({
  agent,
  input = process.stdin,
  output = process.stdout,
}: {
  agent: AgentInterface;
  input?: NodeJS.ReadableStream;
  output?: NodeJS.WritableStream;
}): Promise<void> {
  const rpc = new RpcEndpoint(input, output);
  const supportsLoad = typeof agent.loadSession === "function";
  const turns = new Map<string, AbortController>();

  rpc.on("initialize", () => ({
    protocolVersion: PROTOCOL_VERSION,
    agentCapabilities: {
      loadSession: supportsLoad,
      promptCapabilities: { image: false, audio: false, embeddedContext: false },
    },
    authMethods: [],
    agentInfo: { name: "@agentsky/harness-kit", version: KIT_VERSION },
  }));

  rpc.on("authenticate", () => ({}));

  rpc.on("session/new", async (params: unknown) => {
    const p = (params ?? {}) as SessionParams;
    const id = await agent.newSession(p.cwd ?? process.cwd(), p.mcpServers ?? []);
    return { sessionId: id };
  });

  rpc.on("session/load", async (params: unknown) => {
    if (!agent.loadSession) {
      throw new RpcError(-32601, "loadSession not supported");
    }
    const p = (params ?? {}) as SessionParams;
    if (!p.sessionId) throw new RpcError(-32602, "sessionId required");
    await agent.loadSession(p.sessionId, p.cwd ?? process.cwd());
    return {};
  });

  rpc.on("session/prompt", async (params: unknown) => {
    const p = (params ?? {}) as SessionParams;
    const sessionId = p.sessionId ?? "";
    if (turns.has(sessionId)) throw new RpcError(-32602, "a prompt is already running for this session");
    const text = (p.prompt ?? [])
      .filter((b) => b.type === "text" && typeof b.text === "string")
      .map((b) => b.text as string)
      .join("\n");
    const controller = new AbortController();
    turns.set(sessionId, controller);
    const emit = (chunk: AgentChunk): void => {
      if (!controller.signal.aborted) rpc.notify("session/update", { sessionId, update: acpUpdate(chunk) });
    };
    const requestPermission = async (call: PermissionRequest): Promise<boolean> => {
      if (controller.signal.aborted) return false;
      const answer = await rpc.request("session/request_permission", {
        sessionId,
        toolCall: { toolCallId: call.id, title: call.name, kind: call.kind ?? "other", rawInput: call.input },
        options: [
          { optionId: "allow", name: "Allow", kind: "allow_once" },
          { optionId: "reject", name: "Reject", kind: "reject_once" },
        ],
      }).catch(() => null) as { outcome?: { outcome?: string; optionId?: string } } | null;
      return !controller.signal.aborted && answer?.outcome?.outcome === "selected" && answer.outcome.optionId === "allow";
    };
    try {
      const stopReason = await agent.prompt(sessionId, text, emit, { signal: controller.signal, requestPermission });
      return { stopReason: controller.signal.aborted ? "cancelled" : stopReason };
    } catch (error) {
      if (controller.signal.aborted) return { stopReason: "cancelled" };
      throw error;
    } finally {
      turns.delete(sessionId);
    }
  });

  rpc.on("session/cancel", async (params: unknown) => {
    const p = (params ?? {}) as SessionParams;
    const sessionId = p.sessionId ?? "";
    turns.get(sessionId)?.abort();
    await agent.cancel(sessionId);
    return {};
  });

  await rpc.run();
}

// ---------------------------------------------------------------------------
// claudeAgentSdk adapter
// ---------------------------------------------------------------------------

/** Options for claudeAgentSdk. */
export interface ClaudeAgentSdkOptions {
  /** Model to use. Defaults to the SDK's own default. */
  model?: string;
  /** System prompt appended to the SDK's own. */
  systemPrompt?: string;
  /** The SDK's `query`; defaults to the installed `@anthropic-ai/claude-agent-sdk`. */
  query?: SdkQuery;
}

/** The subset of the Claude Agent SDK's `query` this adapter uses. */
export type SdkQuery = (params: {
  prompt: string;
  options: Record<string, unknown>;
}) => AsyncIterable<Record<string, unknown>>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function toolKind(name: string): ToolKind {
  if (name === "Bash" || name === "BashOutput" || name === "KillShell") return "execute";
  if (name === "Read" || name === "NotebookRead") return "read";
  if (name === "Glob" || name === "Grep" || name === "WebSearch") return "search";
  if (name === "Edit" || name === "MultiEdit" || name === "Write" || name === "NotebookEdit") return "edit";
  if (name === "WebFetch") return "fetch";
  return "other";
}

function blockText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.map((part) => (part && typeof part === "object" && "text" in part ? String((part as { text: unknown }).text) : "")).join("");
}

async function installedQuery(): Promise<SdkQuery> {
  try {
    const sdk = (await import("@anthropic-ai/claude-agent-sdk")) as { query: SdkQuery };
    return sdk.query;
  } catch {
    throw new Error("@anthropic-ai/claude-agent-sdk is not installed — run `npm install @anthropic-ai/claude-agent-sdk`");
  }
}

/**
 * Creates an AgentInterface backed by @anthropic-ai/claude-agent-sdk.
 *
 * The ACP session id is the SDK session id, so a harness restarted with the
 * same working directory resumes the conversation the SDK saved on disk. Each
 * tool call the SDK asks permission for is forwarded to the client as
 * `session/request_permission`; a turn the client cancels is aborted.
 */
export function claudeAgentSdk(options: ClaudeAgentSdkOptions = {}): AgentInterface {
  const sessions = new Map<string, { cwd: string; started: boolean }>();

  return {
    newSession(cwd: string): string {
      const id = randomUUID();
      sessions.set(id, { cwd, started: false });
      return id;
    },

    loadSession(id: string, cwd: string): string {
      if (!UUID.test(id)) throw new RpcError(-32602, "unknown session");
      sessions.set(id, { cwd, started: true });
      return id;
    },

    async prompt(sessionId, text, emit, context): Promise<StopReason> {
      const session = sessions.get(sessionId);
      if (!session) throw new RpcError(-32602, "unknown session");
      const query = options.query ?? (await installedQuery());
      const abortController = new AbortController();
      context.signal.addEventListener("abort", () => abortController.abort(), { once: true });
      const resume = session.started;
      session.started = true;
      const messages = query({
        prompt: text,
        options: {
          cwd: session.cwd,
          includePartialMessages: true,
          abortController,
          ...(resume ? { resume: sessionId } : { sessionId }),
          ...(options.model ? { model: options.model } : {}),
          ...(options.systemPrompt ? { systemPrompt: { type: "preset", preset: "claude_code", append: options.systemPrompt } } : {}),
          canUseTool: async (name: string, input: Record<string, unknown>, call: { toolUseID: string }) =>
            (await context.requestPermission({ id: call.toolUseID, name, input, kind: toolKind(name) }))
              ? { behavior: "allow", updatedInput: input }
              : { behavior: "deny", message: "The client did not allow this tool call." },
        },
      });
      let stopReason: StopReason = "end_turn";
      for await (const message of messages) {
        if (message.type === "stream_event" && !message.parent_tool_use_id) {
          const event = message.event as { type?: string; delta?: { type?: string; text?: string; thinking?: string } };
          if (event.type === "content_block_delta" && event.delta?.type === "text_delta" && event.delta.text) {
            emit({ type: "agent_message_chunk", text: event.delta.text });
          } else if (event.type === "content_block_delta" && event.delta?.type === "thinking_delta" && event.delta.thinking) {
            emit({ type: "agent_thought_chunk", text: event.delta.thinking });
          }
        } else if (message.type === "assistant" || message.type === "user") {
          const content = (message.message as { content?: unknown } | undefined)?.content;
          if (!Array.isArray(content)) continue;
          for (const block of content as Array<Record<string, unknown>>) {
            if (block.type === "tool_use") {
              const name = String(block.name);
              emit({ type: "tool_call", id: String(block.id), name, input: block.input ?? {}, kind: toolKind(name) });
            } else if (block.type === "tool_result") {
              const result = blockText(block.content);
              emit({ type: "tool_call_update", id: String(block.tool_use_id), output: block.is_error ? null : result, error: block.is_error ? result || "tool error" : null });
            }
          }
        } else if (message.type === "result") {
          if (context.signal.aborted) return "cancelled";
          if (message.subtype === "success") stopReason = message.stop_reason === "max_tokens" ? "max_tokens" : "end_turn";
          else if (message.subtype === "error_max_turns") stopReason = "max_turn_requests";
          else throw new Error(`the turn failed: ${message.subtype}${Array.isArray(message.errors) ? ` — ${message.errors.join("; ")}` : ""}`);
        }
      }
      return context.signal.aborted ? "cancelled" : stopReason;
    },

    cancel(): void {},
  };
}

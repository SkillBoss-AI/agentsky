"use strict";

/**
 * Translates the raw JSON lines from Claude Code (--output-format stream-json
 * --verbose) and Codex (exec --json) into the platform session event shapes
 * that the interface (desktop/ui/src/thread.mjs) already understands.
 *
 * Pure module: no Electron, no side effects. Unknown events are dropped and
 * passed to an optional `onUnknown` callback.
 */

const { randomUUID } = require("node:crypto");
const { redactPlainText } = require("./import-redact");
const { screenshotNote } = require("./local-transcripts");

function imageLine(content) {
  const count = content.filter((block) => block?.type === "image").length;
  return count ? [screenshotNote(count)] : [];
}

const NOOP = () => {};
const LIMIT_TEXT = /usage limit|rate limit|limit reached|hit your .*limit/i;
/** A rate limit that asks for a wait of seconds, which is not a plan running out. */
const BRIEF_WAIT = /try again in \d+(\.\d+)?\s*(ms|s|secs?|seconds?)\b/i;

/**
 * When a limit a CLI reported resets, read from the words it printed: the gateway writes `resets_at=<ISO time>`
 * into a pool's 429 message, and Claude Code's own message ends in `|<epoch seconds>`. Null when neither is there.
 */
function limitResetsAt(text) {
  const iso = /\bresets_at=(\S+)/.exec(text)?.[1];
  if (iso && !Number.isNaN(Date.parse(iso))) return iso;
  const epoch = /\|(\d{9,10})\b/.exec(text)?.[1];
  return epoch ? Number(epoch) : null;
}

/** The provider the gateway named in a pool's 429 message (`plan=openai`), or null when the message names none; the gateway writes it only on a limit. */
function limitProvider(text) {
  return /\bplan=(anthropic|openai|xai|cursor|meta)\b/.exec(text)?.[1] ?? null;
}

function reportsLimit(text) {
  return limitProvider(text) !== null || (LIMIT_TEXT.test(text) && !BRIEF_WAIT.test(text));
}

/** A plan-limit signal, which the app turns into a notice rather than a chat message. */
function planLimit(harness, fields) {
  return { type: "local.plan_limit", harness, status: fields.status, resetsAt: fields.resetsAt ?? null, window: fields.window ?? null, utilization: typeof fields.utilization === "number" ? fields.utilization : null, ...(fields.provider ? { provider: fields.provider } : {}) };
}

/** A terminal local runtime failure in the shared durable message-part contract. */
function localFailureEvents(message, code = "local_turn_failed") {
  const id = `local-error:${randomUUID()}`;
  return [
    { type: "agent.message", id, parts: [{ type: "error", code, message: redactPlainText(String(message)).text, retryable: false }] },
    { type: "session.status_idle", id: `${id}:idle`, stop_reason: { type: "error" } },
  ];
}

// ── Claude Code translator ────────────────────────────────────────────────────

/**
 * Translate one Claude Code stream-json line into zero or more platform events.
 * Returns an array of platform events (may be empty for dropped lines).
 */
function translateClaudeLine(raw, state) {
  let line;
  try {
    line = typeof raw === "string" ? JSON.parse(raw) : raw;
  } catch {
    return [];
  }

  const type = line?.type;

  if (type === "system" && line.subtype === "init") {
    // Remember the session id so we can return it at turn end.
    if (line.session_id) state.cliSessionId = line.session_id;
    return [{ type: "session.status_running" }];
  }

  if (type === "assistant") {
    const content = line.message?.content;
    if (!Array.isArray(content)) return [];
    const events = [];
    for (const block of content) {
      if (block.type === "thinking" && block.thinking) {
        events.push({
          type: "agent.reasoning",
          id: `reason:${line.uuid ?? Math.random()}`,
          part: { text: block.thinking, stream_id: null, stream_index: 0 },
        });
      } else if (block.type === "text" && block.text) {
        // Accumulate / update the current assistant message.
        const msgId = `agent:${line.message?.id ?? line.uuid}`;
        if (!state.agentMsgId || state.agentMsgId !== msgId) {
          state.agentMsgId = msgId;
          state.agentText = "";
        }
        state.agentText = (state.agentText ?? "") + block.text;
        events.push({
          type: "agent.message",
          id: msgId,
          text: state.agentText,
        });
      } else if (block.type === "tool_use") {
        events.push({
          type: "agent.tool_use",
          id: `tool:${block.id ?? line.uuid}`,
          part: {
            call_id: block.id,
            tool_name: block.name,
            args: block.input,
            done: false,
          },
        });
      }
    }
    return events;
  }

  if (type === "user") {
    const content = line.message?.content;
    if (!Array.isArray(content)) return [];
    const events = [];
    for (const block of content) {
      if (block.type === "tool_result") {
        events.push({
          type: "agent.tool_result",
          id: `toolr:${block.tool_use_id ?? Math.random()}`,
          part: {
            call_id: block.tool_use_id,
            tool_name: null,
            args: null,
            done: true,
            result: typeof block.content === "string" ? block.content
              : Array.isArray(block.content) ? [block.content.find((c) => c.type === "text")?.text, ...imageLine(block.content)].filter(Boolean).join("\n")
              : JSON.stringify(block.content),
            status: block.is_error ? "error" : "ok",
          },
        });
      }
    }
    return events;
  }

  if (type === "rate_limit_event") {
    const info = line.rate_limit_info ?? {};
    if (!["allowed_warning", "rejected"].includes(info.status) && !(typeof info.utilization === "number" && info.utilization >= 0.9)) return [];
    return [planLimit("claude_code", { status: info.status, resetsAt: info.resetsAt, window: info.rateLimitType, utilization: info.utilization })];
  }

  if (type === "result") {
    const stopReason = line.stop_reason === "error" ? { type: "error" } : null;
    const text = String(line.result ?? "");
    const limited = line.is_error === true && reportsLimit(text);
    return [...(limited ? [planLimit("claude_code", { status: "rejected", resetsAt: limitResetsAt(text), provider: limitProvider(text) })] : []), { type: "session.status_idle", stop_reason: stopReason }];
  }

  return [];
}

// ── Codex translator ──────────────────────────────────────────────────────────

/**
 * Translate one Codex exec --json line into zero or more platform events.
 */
function translateCodexLine(raw, state) {
  let line;
  try {
    line = typeof raw === "string" ? JSON.parse(raw) : raw;
  } catch {
    return [];
  }

  if (line?.method) {
    const { method, params = {} } = line;
    if (method === "thread/started") return state.cliSessionId && state.cliSessionId !== params.thread?.id ? [] : translateCodexLine({ type: "thread.started", thread_id: params.thread?.id }, state);
    if (params.threadId && state.cliSessionId && params.threadId !== state.cliSessionId) return [];
    if (method === "turn/started") return translateCodexLine({ type: "turn.started" }, state);
    if (method === "turn/completed") return translateCodexLine(params.turn?.status === "failed"
      ? { type: "turn.failed", error: params.turn.error }
      : { type: "turn.completed" }, state);
    if (method === "error") return translateCodexLine({ type: "error", error: params.error }, state);
    if (method === "item/started" || method === "item/completed") {
      const item = params.item;
      if (!item) return [];
      const types = { agentMessage: "agent_message", commandExecution: "command_execution", mcpToolCall: "mcp_tool_call" };
      return translateCodexLine({ type: method.replace("/", "."), item: { ...item, type: types[item.type] ?? item.type, aggregated_output: item.aggregatedOutput, exit_code: item.exitCode } }, state);
    }
    return [];
  }

  const type = line?.type;

  if (type === "thread.started") {
    if (line.thread_id) state.cliSessionId = line.thread_id;
    return [];
  }

  if (type === "turn.started") {
    return [{ type: "session.status_running" }];
  }

  // Codex exec's public MCP item contract (sdk/typescript/src/items.ts):
  // server/tool/arguments persist across started, updated and completed items.
  if (["item.started", "item.updated", "item.completed"].includes(type) && line.item?.type === "mcp_tool_call") {
    const item = line.item;
    const callId = `codex:${state.runId ?? ""}:${item.id}`;
    const name = `mcp__${item.server}__${item.tool}`;
    const done = type === "item.completed";
    const events = [{ type: "agent.tool_use", id: `tool:${callId}`, part: { call_id: callId, tool_name: name, args: item.arguments ?? {}, done } }];
    if (done) {
      const failed = item.status === "failed" || Boolean(item.error) || item.result?.isError === true;
      const text = item.error?.message ?? (item.result?.content ?? []).filter((part) => part?.type === "text").map((part) => part.text).join("\n");
      events.push({ type: "agent.tool_result", id: `toolr:${callId}`, part: { call_id: callId, tool_name: name, args: null, done: true, result: text || (failed ? "The MCP tool call failed." : "The MCP tool call completed."), status: failed ? "error" : "ok" } });
    }
    return events;
  }

  if (type === "item.completed") {
    const item = line.item;
    if (!item) return [];

    if (item.type === "agent_message" && item.text) {
      const msgId = `agent:${state.runId ?? ""}:${item.id ?? Math.random()}`;
      return [{
        type: "agent.message",
        id: msgId,
        text: item.text,
      }];
    }

    if (item.type === "command_execution") {
      const callId = `codex:${state.runId ?? ""}:${item.id}`;
      // Mark the tool_use done with its result.
      const resultText = typeof item.aggregated_output === "string" ? item.aggregated_output : "";
      const events = [];
      // Upsert the tool_use as done.
      events.push({
        type: "agent.tool_use",
        id: `tool:${callId}`,
        part: {
          call_id: callId,
          tool_name: "Bash",
          args: { command: item.command ?? "" },
          done: true,
        },
      });
      events.push({
        type: "agent.tool_result",
        id: `toolr:${callId}`,
        part: {
          call_id: callId,
          tool_name: "Bash",
          args: null,
          done: true,
          result: resultText,
          status: item.exit_code !== 0 && item.exit_code !== null ? "error" : "ok",
        },
      });
      return events;
    }

    return [];
  }

  if (type === "item.started") {
    const item = line.item;
    if (!item) return [];

    if (item.type === "command_execution") {
      const callId = `codex:${state.runId ?? ""}:${item.id}`;
      return [{
        type: "agent.tool_use",
        id: `tool:${callId}`,
        part: {
          call_id: callId,
          tool_name: "Bash",
          args: { command: item.command ?? "" },
          done: false,
        },
      }];
    }

    return [];
  }

  if (type === "turn.completed") {
    return [{ type: "session.status_idle", stop_reason: null }];
  }

  if (type === "error" || type === "turn.failed") {
    const msg = redactPlainText(String(line.message ?? line.msg ?? line.error?.message ?? "An error occurred.")).text;
    const relayed = /\b429\b/.test(msg) ? state.relayedLimit?.() ?? null : null;
    const limited = relayed ?? (reportsLimit(String(msg)) ? { resetsAt: limitResetsAt(String(msg)), provider: limitProvider(String(msg)) } : null);
    return [
      ...(limited ? [planLimit("codex", { status: "rejected", resetsAt: limited.resetsAt, provider: limited.provider })] : []),
      ...(type === "error"
        ? [{ type: "session.error", error: { type: "local_runtime_error", message: msg, retry_status: "retrying" } }]
        : localFailureEvents(msg)),
    ];
  }

  return [];
}

// ── Public API ────────────────────────────────────────────────────────────────

/**
 * Create a stateful translator for one session run.
 *
 * Returns `{ translateLine, state }`:
 * - `translateLine(raw)` → array of platform events
 * - `state` holds `{ cliSessionId }` after the first line
 */
function createTranslator(agent, { onUnknown = NOOP } = {}) {
  const state = { cliSessionId: null, agentMsgId: null, agentText: "", runId: randomUUID() };

  function translateLine(raw) {
    const fn = agent === "codex" ? translateCodexLine : translateClaudeLine;
    const events = fn(raw, state);
    if (events.length === 0) {
      onUnknown(raw);
    }
    return events;
  }

  return { translateLine, state };
}

/** Whether an event was written before local events used the shared renderer contract, so its ids need its turn's number. */
function hasLegacyIds(event) {
  return (event.type === "agent.message" && event.text === undefined && Array.isArray(event.content) && Boolean(event.id))
    || ((event.type === "agent.tool_use" || event.type === "agent.tool_result") && event.part?.name !== undefined);
}

/** Replay transcripts written before local events used the shared renderer contract. */
function normalizeLocalEvent(event, { prefix = "" } = {}) {
  if (event.type === "agent.message" && event.text === undefined && Array.isArray(event.content)) {
    return { ...event, ...(prefix && event.id ? { id: prefix + event.id } : {}), text: event.content.filter((block) => block.type === "text").map((block) => block.text ?? "").join("") };
  }
  if ((event.type === "agent.tool_use" || event.type === "agent.tool_result") && event.part) {
    return { ...event, part: { ...event.part, ...(prefix && event.part.name !== undefined ? { call_id: prefix + event.part.call_id } : {}), tool_name: event.part.tool_name ?? event.part.name,
      ...(event.type === "agent.tool_result" ? { status: event.part.status ?? (event.part.error ? "error" : "ok") } : {}) } };
  }
  return event;
}

module.exports = { BRIEF_WAIT, hasLegacyIds, localFailureEvents, createTranslator, translateClaudeLine, translateCodexLine, normalizeLocalEvent };

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { ApiError } from "./api.js";
import { parseClaudeSession, parseCodexSession, type LibraryMessage, type ParsedSession } from "./trace-library.js";
import { messageBatches, saveTraceSession, transcriptMessages, type WorkspaceRequest } from "./trace-session.js";

const ANTHROPIC_KEY = `sk-ant-api03-${"Q7xV2mPz9LkR4tWb8NcY".repeat(3)}`;
const GITHUB_TOKEN = `ghp_${"a1B2c3D4e5F6g7H8i9J0".repeat(2).slice(0, 36)}`;

let dir: string | undefined;
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = undefined;
});

function transcript(name: string, records: unknown[]): string {
  dir ??= mkdtempSync(join(tmpdir(), "trace-session-"));
  const file = join(dir, name);
  writeFileSync(file, records.map((record) => JSON.stringify(record)).join("\n") + "\n");
  return file;
}

const at = (second: number) => `2026-11-14T10:00:${String(second).padStart(2, "0")}.000Z`;

function conversationOf(parsed: ParsedSession): LibraryMessage[] {
  return parsed.messages.filter((_, index) => parsed.conversation[index]);
}

describe("transcriptMessages", () => {
  it("makes each prompt one message and each reply, however many rows, one agent message", () => {
    const rows: LibraryMessage[] = [
      { role: "user", text: "fix the build", at: at(1) },
      { role: "assistant", text: "Looking.", at: at(2) },
      { role: "tool", text: "Bash {\"command\":\"npm test\"}", at: at(3) },
      { role: "assistant", text: "Fixed.", at: at(4) },
      { role: "user", text: "<system-reminder>internal</system-reminder>", at: at(5) },
      { role: "user", text: "thanks", at: at(6) },
    ];
    const messages = transcriptMessages(rows);
    expect(messages).toEqual([
      { id: "trace:0", role: "user", created_at: at(1), parts: [{ type: "text", index: 0, text: "fix the build" }] },
      { id: "trace:1", role: "agent", created_at: at(2), parts: [{ type: "text", index: 0, text: "Looking." }, { type: "text", index: 1, text: "Fixed." }] },
      { id: "trace:5", role: "user", created_at: at(6), parts: [{ type: "text", index: 0, text: "thanks" }] },
    ]);
  });

  it("keeps the ids it already gave when the conversation grows", () => {
    const first: LibraryMessage[] = [{ role: "user", text: "a", at: at(1) }, { role: "assistant", text: "b", at: at(2) }];
    const grown = [...first, { role: "assistant" as const, text: "c", at: at(3) }, { role: "user" as const, text: "d", at: at(4) }];
    expect(transcriptMessages(first).map((m) => m.id)).toEqual(["trace:0", "trace:1"]);
    expect(transcriptMessages(grown).map((m) => m.id)).toEqual(["trace:0", "trace:1", "trace:3"]);
  });

  it("splits messages into requests the mirror route takes", () => {
    const rows = Array.from({ length: 450 }, (_, i): LibraryMessage => ({ role: i % 2 ? "assistant" : "user", text: `turn ${i}`, at: at(1) }));
    const batches = messageBatches(transcriptMessages(rows));
    expect(batches.map((batch) => batch.length)).toEqual([200, 200, 50]);
  });
});

describe("a Claude Code transcript", () => {
  it("stores no planted secret and leaves out what the person did not say", async () => {
    const main = transcript("main.jsonl", [
      { type: "user", uuid: "u1", timestamp: at(1), cwd: "/work/site", message: { role: "user", content: `deploy with ${ANTHROPIC_KEY}` } },
      { type: "assistant", uuid: "a1", timestamp: at(2), message: { role: "assistant", model: "claude-opus-4-1", content: [{ type: "text", text: `Using token ${GITHUB_TOKEN} now.` }, { type: "tool_use", id: "t1", name: "Bash", input: { command: `curl -H "x-api-key: ${ANTHROPIC_KEY}"` } }] } },
      { type: "user", uuid: "r1", timestamp: at(3), message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: `ok ${GITHUB_TOKEN}` }] } },
      { type: "user", uuid: "n1", timestamp: at(4), origin: { kind: "task-notification" }, message: { role: "user", content: "a background task finished" } },
      { type: "assistant", uuid: "a2", timestamp: at(5), message: { role: "assistant", content: [{ type: "text", text: "Deployed." }] } },
    ]);
    const sub = transcript("agent-1.jsonl", [
      { type: "user", uuid: "s1", timestamp: at(3), isSidechain: true, message: { role: "user", content: "subagent prompt written by the agent" } },
    ]);
    const parsed = await parseClaudeSession({ harness: "claude_code", sessionId: "c1", files: [main, sub], signature: "x" });
    const messages = transcriptMessages(conversationOf(parsed), parsed.startedAt);
    const stored = JSON.stringify(messages);
    expect(stored).not.toContain(ANTHROPIC_KEY);
    expect(stored).not.toContain(GITHUB_TOKEN);
    expect(stored).not.toContain("subagent prompt");
    expect(stored).not.toContain("background task finished");
    expect(messages.map((message) => message.role)).toEqual(["user", "agent"]);
    expect(messages[1]!.parts.map((part) => part.text)).toEqual([expect.stringContaining("Using token"), "Deployed."]);
  });
});

describe("a Codex rollout", () => {
  it("leaves out the instructions Codex writes in the person's place", async () => {
    const rollout = transcript("rollout.jsonl", [
      { type: "session_meta", timestamp: at(0), payload: { id: "x1", cwd: "/work/api" } },
      { type: "response_item", timestamp: at(1), payload: { type: "message", role: "user", content: [{ type: "input_text", text: "<environment_context>cwd</environment_context>" }] } },
      { type: "response_item", timestamp: at(2), payload: { type: "message", role: "user", content: [{ type: "input_text", text: "add a route" }] } },
      { type: "response_item", timestamp: at(3), payload: { type: "message", role: "assistant", content: [{ type: "output_text", text: "Added." }] } },
    ]);
    const parsed = await parseCodexSession({ harness: "codex", sessionId: "x1", files: [rollout], signature: "x" });
    expect(transcriptMessages(conversationOf(parsed)).map((m) => [m.role, m.parts[0]!.text])).toEqual([["user", "add a route"], ["agent", "Added."]]);
  });
});

describe("saveTraceSession", () => {
  const body = { title: "Fix the build", cwd: "~/work/site", model: "claude-opus-4-1", device: "ada-laptop", messages: [{ role: "user" as const, text: "fix it", at: at(1) }, { role: "assistant" as const, text: "done", at: at(2) }] };

  function recorder(answers: Record<string, unknown | Error>) {
    const calls: Array<{ method: string; path: string; workspace: string; body: unknown }> = [];
    const request: WorkspaceRequest = async <T,>(method: string, path: string, workspace: string, sent?: unknown) => {
      calls.push({ method, path, workspace, body: sent });
      const answer = answers[`${method} ${path}`];
      if (answer instanceof Error) throw answer;
      return answer as T;
    };
    return { calls, request };
  }

  it("opens the conversation's session the way the Mac does, then writes its messages", async () => {
    const { calls, request } = recorder({ "POST /threads/local": { sessionId: "ses_1", playgroundId: "pg", columnId: "ses_1" }, "PUT /sessions/ses_1/mirror": { stored: 2 } });
    const result = await saveTraceSession(request, { harness: "claude_code", sessionId: "c1", workspace: "team", body }, Date.parse(at(2)));
    expect(result).toEqual({ status: "saved", sessionId: "ses_1", stored: 2 });
    expect(calls[0]).toEqual({ method: "POST", path: "/threads/local", workspace: "team", body: {
      harness: "claude_code", sourceSessionId: "c1", origin: "terminal", llm: "claude-opus-4-1", title: "Fix the build", folder: "~/work/site", machine: "ada-laptop",
    } });
    expect(calls[1]).toMatchObject({ method: "PUT", path: "/sessions/ses_1/mirror", workspace: "team", body: { title: "Fix the build", messages: [{ id: "trace:0", role: "user" }, { id: "trace:1", role: "agent" }] } });
  });

  it("writes nothing into a conversation that already syncs to another workspace", async () => {
    const { calls, request } = recorder({ "POST /threads/local": { sessionId: "ses_9", playgroundId: "pg", columnId: "ses_9", workspace: "other" } });
    expect(await saveTraceSession(request, { harness: "codex", sessionId: "x1", workspace: "team", body })).toEqual({ status: "elsewhere", sessionId: "ses_9", workspace: "other" });
    expect(calls).toHaveLength(1);
  });

  it("leaves a conversation older than the backfill window in the library", async () => {
    const { calls, request } = recorder({});
    const result = await saveTraceSession(request, { harness: "claude_code", sessionId: "c1", workspace: "team", body: { ...body, ended_at: at(2) } }, Date.parse(at(2)) + 31 * 86_400_000);
    expect(result).toEqual({ status: "older" });
    expect(calls).toHaveLength(0);
  });

  it("answers a lasting refusal and throws what a retry may get past", async () => {
    const refused = recorder({ "POST /threads/local": { sessionId: "ses_1" }, "PUT /sessions/ses_1/mirror": new ApiError(409, "continued_in_cloud", "continued") });
    expect(await saveTraceSession(refused.request, { harness: "codex", sessionId: "x1", workspace: "team", body })).toEqual({ status: "refused", code: "continued_in_cloud" });
    const off = recorder({ "POST /threads/local": new ApiError(503, "local_sync_disabled", "off") });
    expect(await saveTraceSession(off.request, { harness: "codex", sessionId: "x1", workspace: "team", body })).toEqual({ status: "refused", code: "local_sync_disabled" });
    const down = recorder({ "POST /threads/local": new ApiError(502, "http_error", "bad gateway") });
    await expect(saveTraceSession(down.request, { harness: "codex", sessionId: "x1", workspace: "team", body })).rejects.toThrow("bad gateway");
    const limited = recorder({ "POST /threads/local": new ApiError(429, "rate_limited", "slow down") });
    await expect(saveTraceSession(limited.request, { harness: "codex", sessionId: "x1", workspace: "team", body })).rejects.toThrow("slow down");
  });
});

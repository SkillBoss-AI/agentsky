import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  agentUseBase,
  currentSessionEnv,
  listClaudeCodeSessions,
  listCodexSessions,
  redactLine,
  prepareImport,
} from "../src/import-local.js";

const temporaryDirs: string[] = [];
function temporaryHome(): string {
  const dir = mkdtempSync(join(tmpdir(), "ast-import-test-"));
  temporaryDirs.push(dir);
  return dir;
}
afterEach(() => {
  vi.unstubAllEnvs();
  for (const dir of temporaryDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------
// Redaction — mirrors the server-side tests in redact.test.ts
// ---------------------------------------------------------------------------

describe("redactLine", () => {
  it("masks anthropic keys", () => {
    const out = redactLine("key: sk-ant-api03-ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789");
    expect(out).toContain("sk-ant-");
    expect(out).not.toContain("ABCDEFGHIJKLMNOP");
  });

  it("masks github tokens", () => {
    const out = redactLine("export GITHUB_TOKEN=ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ012345");
    expect(out).toBe("export GITHUB_TOKEN=●●●●●");
    expect(out).not.toContain("ABCDEFGHIJKLMNOP");
  });

  it("masks database URLs", () => {
    const out = redactLine("DATABASE_URL=postgresql://app:s3cr3tpass@localhost:5432/db");
    expect(out).toContain("postgresql://app:");
    expect(out).not.toContain("s3cr3tpass");
  });

  it("masks import keys (agt_)", () => {
    const out = redactLine("key agt_ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghij");
    expect(out).toContain("agt_");
    expect(out).not.toContain("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdef");
  });

  it("leaves plain text untouched", () => {
    const plain = "git fetch origin +refs/heads/main:refs/remotes/origin/main";
    expect(redactLine(plain)).toBe(plain);
  });

  it("leaves empty JSON untouched", () => {
    const raw = '{"type":"user","message":{"role":"user","content":"hello"}}';
    expect(redactLine(raw)).toBe(raw);
  });
});

describe("structured redaction before upload", () => {
  it("keeps a credential-bearing transcript valid JSON", () => {
    const raw = JSON.stringify({ type: "user", message: { content: "fake ast_0123456789abcdefgh only" } });
    const result = JSON.parse(redactLine(raw));
    expect(result.message.content).not.toContain("0123456789abcdefgh");
    expect(result.message.content).toContain("●●●●●");
  });

  it("redacts escaped JSON strings and credential fields", () => {
    const result = JSON.parse(redactLine('{"token":"arbitrary-value","text":"sk-\\u0070roj-ABCDEFGHIJKLMNOPQRST"}'));
    expect(result.token).not.toContain("arbitrary-value");
    expect(result.text).not.toContain("ABCDEFGHIJKLMNOPQRST");
  });

  it("redacts a text attachment before the encoded bytes leave the machine", () => {
    const secret = "ast_0123456789abcdefgh";
    const result = JSON.parse(redactLine(JSON.stringify({ type: "import.resource", name: "attached.txt", media_type: "text/plain", data: Buffer.from(secret).toString("base64") })));
    const decoded = Buffer.from(result.data, "base64").toString("utf8");
    expect(decoded).not.toContain(secret);
    expect(decoded).toContain("●●●●●");
  });

  it("preserves tool identifiers and exact large JSON integers", () => {
    const raw = '{"type":"tool_result","call_id":"call-abc","value":9007199254740993,"content":"hello"}';
    expect(redactLine(raw)).toBe(raw);
  });
});

// ---------------------------------------------------------------------------
// currentSessionEnv
// ---------------------------------------------------------------------------

describe("currentSessionEnv", () => {
  it("returns claude_code when CLAUDE_CODE_SESSION_ID is set", () => {
    vi.stubEnv("CLAUDE_CODE_SESSION_ID", "sess-claude-abc");
    vi.stubEnv("CODEX_THREAD_ID", "");
    const result = currentSessionEnv();
    expect(result).toEqual({ harness: "claude_code", sessionId: "sess-claude-abc" });
  });

  it("returns codex when CODEX_THREAD_ID is set and CLAUDE_CODE_SESSION_ID is not", () => {
    vi.stubEnv("CLAUDE_CODE_SESSION_ID", "");
    vi.stubEnv("CODEX_THREAD_ID", "codex-thread-xyz");
    const result = currentSessionEnv();
    expect(result).toEqual({ harness: "codex", sessionId: "codex-thread-xyz" });
  });

  it("prefers CLAUDE_CODE_SESSION_ID over CODEX_THREAD_ID when both are set", () => {
    vi.stubEnv("CLAUDE_CODE_SESSION_ID", "claude-wins");
    vi.stubEnv("CODEX_THREAD_ID", "codex-loses");
    const result = currentSessionEnv();
    expect(result?.harness).toBe("claude_code");
    expect(result?.sessionId).toBe("claude-wins");
  });

  it("returns undefined when neither env var is set", () => {
    vi.stubEnv("CLAUDE_CODE_SESSION_ID", "");
    vi.stubEnv("CODEX_THREAD_ID", "");
    expect(currentSessionEnv()).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Session discovery
// ---------------------------------------------------------------------------

function makeTempHome(): { dir: string; claude: string } {
  const dir = temporaryHome();
  const claude = join(dir, ".claude");
  mkdirSync(join(claude, "projects"), { recursive: true });
  return { dir, claude };
}

function writeClaudeSession(
  claudeRoot: string,
  projectEncoded: string,
  sessionId: string,
  lines: string[],
): void {
  const projectDir = join(claudeRoot, "projects", projectEncoded);
  mkdirSync(projectDir, { recursive: true });
  writeFileSync(join(projectDir, `${sessionId}.jsonl`), lines.join("\n") + "\n");
}

describe("listClaudeCodeSessions", () => {
  it("returns an empty array when the projects dir does not exist", () => {
    const dir = temporaryHome();
    vi.stubEnv("CLAUDE_CONFIG_DIR", dir);
    expect(listClaudeCodeSessions(10)).toEqual([]);
    vi.unstubAllEnvs();
  });

  it("finds a session and extracts title from the first user message", () => {
    const { claude } = makeTempHome();
    vi.stubEnv("CLAUDE_CONFIG_DIR", claude);
    writeClaudeSession(
      claude,
      "-Users-me-project",
      "abc123",
      [
        JSON.stringify({ type: "system", content: "init" }),
        JSON.stringify({
          type: "user",
          message: { role: "user", content: [{ type: "text", text: "Hello from test" }] },
        }),
      ],
    );
    const sessions = listClaudeCodeSessions(10);
    expect(sessions).toHaveLength(1);
    expect(sessions[0]!.sessionId).toBe("abc123");
    expect(sessions[0]!.title).toBe("Hello from test");
    expect(sessions[0]!.harness).toBe("claude_code");
    vi.unstubAllEnvs();
  });

  it("redacts secrets before displaying a discovered Claude title", () => {
    const { claude } = makeTempHome();
    vi.stubEnv("CLAUDE_CONFIG_DIR", claude);
    writeClaudeSession(claude, "project", "session", [JSON.stringify({
      type: "user", message: { role: "user", content: "Use ast_0123456789abcdefghijklmnop for the task" },
    })]);
    const sessions = listClaudeCodeSessions(10);
    expect(sessions[0]?.title).toContain("for the task");
    expect(sessions[0]?.title).not.toContain("0123456789abcdefghijklmnop");
  });

  it("refuses a selected conversation whose descendants could not be discovered", () => {
    expect(() => prepareImport({ harness: "claude_code", sessionId: "one", workspace: "", title: null,
      mtimeMs: 0, files: [], discoveryError: "Cannot read all recorded subagent conversations." }))
      .toThrow("Cannot read all recorded subagent conversations");
  });

  it("includes subagent files after the main file", () => {
    const { claude } = makeTempHome();
    vi.stubEnv("CLAUDE_CONFIG_DIR", claude);
    const projectDir = join(claude, "projects", "proj1");
    mkdirSync(projectDir, { recursive: true });
    writeFileSync(join(projectDir, "sess1.jsonl"), '{"type":"system"}\n');
    const subagentDir = join(projectDir, "sess1", "subagents");
    mkdirSync(subagentDir, { recursive: true });
    writeFileSync(join(subagentDir, "agent-1.jsonl"), '{"type":"system"}\n');
    const sessions = listClaudeCodeSessions(10);
    expect(sessions[0]!.files).toHaveLength(2);
    expect(sessions[0]!.files[0]).toContain("sess1.jsonl");
    expect(sessions[0]!.files[1]).toContain("agent-1.jsonl");
    vi.unstubAllEnvs();
  });

  it("limits results", () => {
    const { claude } = makeTempHome();
    vi.stubEnv("CLAUDE_CONFIG_DIR", claude);
    for (let i = 0; i < 5; i++) {
      writeClaudeSession(claude, `proj${i}`, `sess${i}`, ['{"type":"system"}']);
    }
    const sessions = listClaudeCodeSessions(3);
    expect(sessions).toHaveLength(3);
    vi.unstubAllEnvs();
  });
});

// ---------------------------------------------------------------------------
// agentUseBase derivation
// ---------------------------------------------------------------------------

describe("agentUseBase", () => {
  it("strips /api/v1 from the asteroids API base", () => {
    vi.stubEnv("SKY_API_URL", "https://api.agentsky.dev/v1");
    vi.stubEnv("AGENT_USE_URL", "");
    expect(agentUseBase()).toBe("https://agentsky.dev");
    vi.unstubAllEnvs();
  });

  it("rewrites localhost:3000 to localhost:3002", () => {
    vi.stubEnv("SKY_API_URL", "http://localhost:3000/api/v1");
    vi.stubEnv("AGENT_USE_URL", "");
    expect(agentUseBase()).toBe("http://localhost:3002");
    vi.unstubAllEnvs();
  });

  it("respects AGENT_USE_URL override", () => {
    vi.stubEnv("AGENT_USE_URL", "http://custom:4000");
    expect(agentUseBase()).toBe("http://custom:4000");
    vi.unstubAllEnvs();
  });
});

describe("complete upload protocol", () => {
  beforeEach(() => {
    const home = temporaryHome();
    vi.stubEnv("HOME", home);
    vi.stubEnv("CLAUDE_CONFIG_DIR", join(home, ".claude"));
    vi.stubEnv("CODEX_HOME", join(home, ".codex"));
  });
  it("binds the summary digest and terminator to every source record", async () => {
    const { createHash } = await import("node:crypto");
    const root = temporaryHome();
    const file = join(root, "trace.jsonl");
    writeFileSync(file, JSON.stringify({type: "session_meta", payload: { id: "native-session" }}) + "\n"
      + JSON.stringify({type: "event_msg", payload: { type: "user_message", message: "hello ast_0123456789abcdefgh" }}) + "\n");
    const prepared = prepareImport({ harness: "codex", sessionId: "native-session", workspace: root, title: null, mtimeMs: 0, files: [file] });
    const records = prepared.body.trimEnd().split("\n");
    const summary = JSON.parse(records.at(-2)!).package;
    const transcript = records.slice(0, -2).join("\n") + "\n";
    expect(JSON.parse(records.at(-1)!)).toEqual({ type: "import.end", records: 3 });
    expect(summary.context.provenance.native_checkpoint_sha256).toBe(createHash("sha256").update(transcript).digest("hex"));
    expect(summary.context.provenance.context_bytes).toBe(Buffer.byteLength(transcript));
    expect(prepared.body).not.toContain("0123456789abcdefgh");
    expect(summary.context.pending.join(" ")).toContain("complete imported transcript");
  });
  it("counts an incomplete source line as an unreadable gap instead of silently dropping it", () => {
    const root = temporaryHome(); const file = join(root, "trace.jsonl");
    writeFileSync(file, '{"type":"user","sessionId":"s"}\n{"partial":');
    const result = prepareImport({ harness: "claude_code", sessionId: "s", workspace: root, title: null, mtimeMs: 0, files: [file] });
    const unreadable = result.gaps.find(g => g.kind === "unreadable");
    expect(unreadable).toBeDefined();
    expect(unreadable!.count).toBeGreaterThanOrEqual(1);
  });
  it("discovers CODEX_HOME and recursively includes children after parents", () => {
    const root = temporaryHome(); vi.stubEnv("CODEX_HOME", root);
    mkdirSync(join(root, "sessions"));
    for (const [id, parent] of [["main", null], ["child", "main"], ["grandchild", "child"]]) {
      const payload = { id, cwd: "/synthetic/workspace", ...(parent ? { source: { subagent: { spawn: { parent_thread_id: parent } } } } : {}) };
      writeFileSync(join(root, "sessions", `rollout-${id}.jsonl`), JSON.stringify({type: "session_meta", payload}) + "\n"
        + JSON.stringify({type: "event_msg", payload: { type: "user_message", message: "Continue the selected session" }}));
    }
    const sessions = listCodexSessions(10);
    expect(sessions).toHaveLength(1);
    expect(sessions[0]!.sessionId).toBe("main");
    expect(sessions[0]!.files.map(file => file.split("/").at(-1))).toEqual(["rollout-main.jsonl", "rollout-child.jsonl", "rollout-grandchild.jsonl"]);
    expect(sessions[0]!.title).toBe("Continue the selected session");
  });

  it("accepts a --summary override and embeds it in import.summary", () => {
    const root = temporaryHome();
    const file = join(root, "trace.jsonl");
    writeFileSync(file, JSON.stringify({ type: "user", sessionId: "s1", message: { role: "user", content: "hello" } }) + "\n");
    const summaryFile = join(root, "summary.json");
    const summaryPkg = {
      format: "asteroids.session-summary",
      format_version: 1,
      source_harness: "claude_code",
      source_harness_version: null,
      source_session_id: "s1",
      created_at: "2026-10-08T00:00:00.000Z",
      summary: "Custom summary for testing.",
      context: { objective: "test", constraints: [], decisions: [], completed: [], pending: [], verification: [], blockers: [], artifacts: [] },
    };
    writeFileSync(summaryFile, JSON.stringify(summaryPkg));
    const prepared = prepareImport(
      { harness: "claude_code", sessionId: "s1", workspace: root, title: null, mtimeMs: 0, files: [file] },
      summaryFile,
    );
    const records = prepared.body.trimEnd().split("\n");
    const summary = JSON.parse(records.at(-2)!).package;
    expect(summary.summary).toBe("Custom summary for testing.");
  });

  it("rejects a summary file with wrong format", () => {
    const root = temporaryHome();
    const file = join(root, "trace.jsonl");
    writeFileSync(file, JSON.stringify({ type: "user", sessionId: "s1", message: { role: "user", content: "hello" } }) + "\n");
    const badSummary = join(root, "bad.json");
    writeFileSync(badSummary, JSON.stringify({ format: "wrong-format", format_version: 1 }));
    expect(() => prepareImport(
      { harness: "claude_code", sessionId: "s1", workspace: root, title: null, mtimeMs: 0, files: [file] },
      badSummary,
    )).toThrow("asteroids.session-summary");
  });

  it("counts redacted lines", () => {
    const root = temporaryHome();
    const file = join(root, "trace.jsonl");
    writeFileSync(file, [
      JSON.stringify({ type: "user", sessionId: "s2", message: { role: "user", content: "clean message" } }),
      JSON.stringify({ type: "user", sessionId: "s2", message: { role: "user", content: "token sk-ant-api03-AAAABBBBCCCCDDDDEEEEFFFFGGGGHHHHIIIIJJJJ" } }),
    ].join("\n") + "\n");
    const prepared = prepareImport({ harness: "claude_code", sessionId: "s2", workspace: root, title: null, mtimeMs: 0, files: [file] });
    expect(prepared.redactionCount).toBeGreaterThan(0);
  });
});

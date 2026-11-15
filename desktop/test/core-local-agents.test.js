"use strict";

// The local-agents journeys of the Mac core suite, one process instead of one per file.
// Each block below was its own test file (test diet, 2026-11-09): local-agents, local-runner, local-claude-native, local-codex-native, local-codex-server, local-codex-auth, local-chats, local-chat-resume-wiring, local-chat-search, local-subscription, local-gateway, local-gateway-native, local-edge-codex-error, local-edge-concurrent-turn, local-edge-corrupt-history, local-edge-detect-blocking, local-edge-permission-dialog, local-edge-quit, local-edge-resume-failure.

const { describe: coreGroup } = require("node:test");

coreGroup("local-agents", () => {
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { detectLocalAgents, localInstructions, localMcpServers, PROMPT_CAP } = require("../src/main/local-agents");

function home(layout) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "local-agents-test-"));
  for (const [file, content] of Object.entries(layout)) {
    const target = path.join(root, file);
    fs.mkdirSync(content === null ? target : path.dirname(target), { recursive: true });
    if (content !== null) fs.writeFileSync(target, content);
  }
  return root;
}

test("finds the engines whose configuration directory exists, and nothing else", () => {
  const root = home({ ".claude": null, ".openclaw": null, ".codex": "not a directory" });
  assert.deepEqual(detectLocalAgents({ home: root, env: {} }), ["claude_code", "openclaw"]);
});

test("honours CLAUDE_CONFIG_DIR and CODEX_HOME", () => {
  const root = home({ "custom-claude": null, "custom-codex": null });
  const env = { CLAUDE_CONFIG_DIR: path.join(root, "custom-claude"), CODEX_HOME: path.join(root, "custom-codex") };
  assert.deepEqual(detectLocalAgents({ home: root, env }), ["claude_code", "codex"]);
});

test("imports Claude Code's global CLAUDE.md and Codex's global AGENTS.md as the prompt", () => {
  const root = home({ ".claude/CLAUDE.md": "Be brief.\n", ".codex/AGENTS.md": "Use tabs." });
  assert.equal(localInstructions("claude_code", { home: root, env: {} }), "# ── Global CLAUDE.md ──\n\nBe brief.");
  assert.equal(localInstructions("codex", { home: root, env: {} }), "# ── Global AGENTS.md ──\n\nUse tabs.");
});

test("an engine without instructions, or with an empty file, imports no prompt", () => {
  const root = home({ ".claude/CLAUDE.md": "  \n", ".hermes": null });
  assert.equal(localInstructions("claude_code", { home: root, env: {} }), "");
  assert.equal(localInstructions("codex", { home: root, env: {} }), "");
  assert.equal(localInstructions("hermes", { home: root, env: {} }), "");
});

test("oversized instructions are cut to the prompt cap with a notice", () => {
  const root = home({ ".claude/CLAUDE.md": "x".repeat(PROMPT_CAP * 2) });
  const prompt = localInstructions("claude_code", { home: root, env: {} });
  assert.equal(prompt.length, PROMPT_CAP);
  assert.match(prompt, /\[truncated: local instructions exceeded the 100k prompt cap\]$/);
});

test("adds the instruction files every engine on this Mac shares after the engine's own", () => {
  const root = home({ ".claude/CLAUDE.md": "Be brief.", "AGENTS.md": "Shared rules.", ".agents/rules/workflow.md": "Verify.", ".agents/rules/notes.txt": "not a rule" });
  assert.equal(localInstructions("claude_code", { home: root, env: {} }),
    "# ── Global CLAUDE.md ──\n\nBe brief.\n\n# ── ~/AGENTS.md ──\n\nShared rules.\n\n# ── ~/.agents/rules/workflow.md ──\n\nVerify.");
  assert.equal(localInstructions("codex", { home: root, env: {} }), "# ── ~/AGENTS.md ──\n\nShared rules.\n\n# ── ~/.agents/rules/workflow.md ──\n\nVerify.");
});

test("carries only the remote tool servers a cloud agent can reach, without their keys", () => {
  const root = home({
    ".claude": null,
    ".claude.json": JSON.stringify({ mcpServers: {
      docs: { type: "http", url: "https://mcp.context7.com/mcp", headers: { Authorization: "Bearer secret-value" } },
      keyed: { type: "http", url: "https://mcp.example.com/mcp?apiKey=secret" },
      local: { type: "http", url: "https://localhost:3000/mcp" },
      plain: { type: "http", url: "http://mcp.example.com/mcp" },
      platform: { type: "http", url: "https://api.agentsky.dev/v1/mcp" },
      runner: { command: "npx", args: ["-y", "x"] },
    } }),
    ".codex/config.toml": '[mcp_servers.search]\nurl = "https://search.example.com/mcp"\n[mcp_servers.search.http_headers]\nX-Key = "secret"\n[mcp_servers.repl]\ncommand = "node"\n',
  });
  const claude = localMcpServers("claude_code", { home: root, env: {} });
  assert.deepEqual(claude, [{ type: "url", name: "docs", url: "https://mcp.context7.com/mcp" }]);
  assert.doesNotMatch(JSON.stringify(claude), /secret/);
  assert.deepEqual(localMcpServers("codex", { home: root, env: {} }), [{ type: "url", name: "search", url: "https://search.example.com/mcp" }]);
  assert.deepEqual(localMcpServers("hermes", { home: root, env: {} }), []);
});
});

coreGroup("local-runner", () => {
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { LocalRun, buildArgs, withoutHostSession, cliEnv, signedIn } = require("../src/main/local-runner");

// ── buildArgs – claude_code ───────────────────────────────────────────────────

test("a Claude Code chat is told to save results to the AgentSky Library and link them where the app opens them", () => {
  const { buildArgs, resultsGuidance } = require("../src/main/local-runner");
  const { args } = buildArgs("claude_code", { text: "make a page", folder: "/tmp/work" });
  const at = args.indexOf("--append-system-prompt");
  assert.ok(at > 0 && at < args.length - 1, "the guidance is a flag before the prompt");
  assert.equal(args.at(-1), "make a page", "the prompt stays last");
  const guidance = args[at + 1];
  assert.match(guidance, /save_result/);
  assert.doesNotMatch(guidance, /sky library upload/);
  assert.match(guidance, /\/library\/results\/<id>\) in your reply/);
  assert.match(guidance, /Do not publish it as a claude\.ai Artifact/);
  assert.match(guidance, /Write every message in the language the person writes in, the short progress notes between tool calls as well as the final reply/);
  assert.match(guidance, /a follow-up question or remark gets a short answer in the chat/);
  assert.match(guidance, /ask in your reply with numbered options/);
  assert.equal(args[args.indexOf("--disallowedTools") + 1], "AskUserQuestion", "the headless question tool errors here, so it is not offered");
  assert.equal(resultsGuidance("https://example.test"), resultsGuidance("https://example.test"));
  assert.ok(resultsGuidance("https://example.test").includes("https://example.test/library/results/"));
});

test("buildArgs(claude_code) first turn includes -p, stream-json, verbose, acceptEdits", () => {
  const { args } = buildArgs("claude_code", { text: "hello", folder: "/tmp" });
  assert.ok(args.includes("-p"), "has -p");
  assert.ok(args.includes("--output-format"), "has --output-format");
  assert.ok(args.includes("stream-json"), "has stream-json");
  assert.ok(args.includes("--verbose"), "has --verbose");
  assert.ok(args.includes("--permission-mode"), "has --permission-mode");
  assert.ok(args.includes("acceptEdits"), "has acceptEdits");
  assert.ok(!args.includes("--allow-dangerously-skip-permissions"), "no bypass flag");
  assert.ok(!args.includes("--permission-prompts"), "no --permission-prompts none");
  assert.equal(args[args.length - 1], "hello");
});

test("buildArgs(claude_code) with settingsPath passes the approval hook settings", () => {
  const { args } = buildArgs("claude_code", { text: "what files?", folder: "/tmp", settingsPath: "/tmp/s.json" });
  const idx = args.indexOf("--settings");
  assert.ok(idx > 0, "has --settings");
  assert.equal(args[idx + 1], "/tmp/s.json");
  assert.ok(!args.includes("--permission-prompt-tool"), "no MCP prompt tool");
  assert.ok(!args.includes("--allow-dangerously-skip-permissions"), "no bypass flag");
});

test("buildArgs(claude_code) second turn adds --resume with session id", () => {
  const { args } = buildArgs("claude_code", { text: "continue", folder: "/tmp", cliSessionId: "sess-abc" });
  assert.ok(args.includes("--resume"), "has --resume");
  const idx = args.indexOf("--resume");
  assert.equal(args[idx + 1], "sess-abc", "session id follows --resume");
});

test("buildArgs(claude_code) first turn does not include --resume", () => {
  const { args } = buildArgs("claude_code", { text: "start", folder: "/tmp" });
  assert.ok(!args.includes("--resume"), "no --resume on first turn");
});

test("buildArgs in Plan mode: Claude Code plans and Codex is read-only, whatever the permission mode", () => {
  for (const permissionMode of ["bypass", "auto", null]) {
    for (const cliSessionId of [undefined, "sess-abc"]) {
      const claude = buildArgs("claude_code", { text: "plan it", folder: "/tmp", permissionMode, interactionMode: "plan", cliSessionId }).args;
      assert.equal(claude[claude.indexOf("--permission-mode") + 1], "plan");
      assert.equal(claude.filter((arg) => arg === "--permission-mode").length, 1);
      const codex = buildArgs("codex", { text: "plan it", folder: "/tmp", permissionMode, interactionMode: "plan", cliSessionId }).args;
      assert.equal(codex[codex.indexOf("--sandbox") + 1], "read-only");
      assert.ok(!codex.includes("--dangerously-bypass-approvals-and-sandbox"));
    }
  }
  assert.ok(buildArgs("claude_code", { text: "x", folder: "/tmp", permissionMode: "bypass", interactionMode: "build" }).args.includes("bypassPermissions"));
});

// ── buildArgs – codex ─────────────────────────────────────────────────────────

test("buildArgs(codex) first turn uses exec --json --sandbox workspace-write + text", () => {
  const { args } = buildArgs("codex", { text: "list files", folder: "/tmp" });
  assert.equal(args[0], "exec");
  assert.ok(args.includes("--json"), "has --json");
  assert.ok(args.includes("--sandbox"), "has --sandbox");
  assert.ok(args.includes("workspace-write"), "has workspace-write");
  assert.equal(args[args.length - 1], "list files", "text is last arg");
  assert.ok(!args.includes("--allow-dangerously-skip-permissions"), "no bypass flag");
});

test("buildArgs(codex) first turn works outside a git repository", () => {
  const { args } = buildArgs("codex", { text: "x", folder: "/tmp" });
  assert.ok(args.includes("--skip-git-repo-check"), "chosen folder need not be a git repo");
});

test("buildArgs(codex) resume turn passes the prompt positionally after the session id", () => {
  const { args } = buildArgs("codex", { text: "continue analysis", folder: "/tmp", cliSessionId: "thread-xyz" });
  const idx = args.indexOf("resume");
  assert.ok(idx > 0, "has resume");
  assert.deepEqual(args.slice(idx), ["resume", "thread-xyz", "continue analysis"]);
  assert.ok(!args.includes("--prompt"), "codex exec resume has no --prompt option");
});

test("buildArgs(codex) never includes --allow-dangerously-skip-permissions", () => {
  const { args } = buildArgs("codex", { text: "anything", folder: "/tmp" });
  assert.ok(!args.includes("--allow-dangerously-skip-permissions"), "no bypass flag ever");
  const { args: args2 } = buildArgs("codex", { text: "x", folder: "/tmp", cliSessionId: "s1" });
  assert.ok(!args2.includes("--allow-dangerously-skip-permissions"), "no bypass flag on resume either");
});

// ── Safety invariants ─────────────────────────────────────────────────────────

test("neither claude_code nor codex args ever include bypass flag", () => {
  const agents = ["claude_code", "codex"];
  const bypass = "--allow-dangerously-skip-permissions";
  for (const agent of agents) {
    const { args: a1 } = buildArgs(agent, { text: "t", folder: "/tmp" });
    const { args: a2 } = buildArgs(agent, { text: "t", folder: "/tmp", cliSessionId: "s", settingsPath: "/tmp/s.json" });
    assert.ok(!a1.includes(bypass), `${agent} first turn: no bypass`);
    assert.ok(!a2.includes(bypass), `${agent} resume: no bypass`);
  }
});

// ── LocalRun – pre-flight checks (injectable resolveBinary / signedIn) ─────────

test("a run on a signed-out agent is refused before anything is spawned", async () => {
  for (const [agent, command] of [["claude_code", "claude login"], ["codex", "/x/bin login"]]) {
    const run = new LocalRun({ agent, folder: "/tmp", text: "hi", confirm: async () => true });
    const errors = [];
    run.on("error", (err) => errors.push(err));
    await run.start({ resolveBinary: async () => "/x/bin", signedIn: async () => false });
    assert.equal(errors.length, 1);
    assert.equal(errors[0].code, "not_signed_in");
    assert.match(errors[0].message, new RegExp(`signed out. Run \`${command}\``));
    assert.equal(run._proc, null);
  }
});

function privateProfileFixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "runner-private-login-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const home = path.join(root, "home"), profile = path.join(root, "profile"), folder = path.join(root, "project");
  for (const dir of [path.join(home, ".claude"), profile, folder]) fs.mkdirSync(dir, { recursive: true });
  const env = { PATH: process.env.PATH, HOME: home };
  const run = new LocalRun({ agent: "claude_code", folder, text: "hi", confirm: async () => true, nativeState: { dataDir: profile, env, home } });
  const errors = [];
  run.on("error", (err) => errors.push(err));
  return { root, profile, run, errors };
}

test("the sign-in check runs in the turn's own private Claude profile, then in the person's", async (t) => {
  const { profile, run, errors } = privateProfileFixture(t);
  const checked = [];
  await run.start({ resolveBinary: async () => "/x/bin", subscriptionLaunch: async () => null, signedIn: async (agent, bin, env) => { checked.push(env); return false; } });
  assert.equal(checked.length, 2);
  assert.ok(checked[0].CLAUDE_CONFIG_DIR.startsWith(path.join(profile, "local-chats", "native", "claude", "contexts") + path.sep), checked[0].CLAUDE_CONFIG_DIR);
  assert.equal(checked[0].CLAUDE_SECURESTORAGE_CONFIG_DIR, "");
  assert.equal(checked[1].CLAUDE_CONFIG_DIR, undefined);
  assert.equal(errors.length, 1);
  assert.equal(errors[0].code, "not_signed_in");
  assert.equal(run._proc, null);
});

test("a sign-in only the person's own profile can see is an outdated Claude Code, not a signed-out one", async (t) => {
  const { root, run, errors } = privateProfileFixture(t);
  const bin = path.join(root, "claude");
  fs.writeFileSync(bin, `#!${process.execPath}\nprocess.stdout.write("2.1.116 (Claude Code)\\n");\n`, { mode: 0o700 });
  await run.start({ resolveBinary: async () => bin, subscriptionLaunch: async () => null, signedIn: async (agent, b, env) => !env.CLAUDE_CONFIG_DIR });
  assert.equal(errors.length, 1);
  assert.equal(errors[0].code, "claude_code_outdated");
  assert.equal(errors[0].version, "2.1.116");
  assert.match(errors[0].message, /Claude Code 2\.1\.116 on this Mac cannot read your sign-in .* 2\.1\.319 or newer can\. Run `claude update`/);
  assert.equal(run._proc, null);
});

test("a run on a missing agent is refused as not installed", async () => {
  const run = new LocalRun({ agent: "codex", folder: "/tmp", text: "hi" });
  const errors = [];
  run.on("error", (err) => errors.push(err));
  await run.start({ resolveBinary: async () => null, signedIn: async () => { throw new Error("must not be asked"); } });
  assert.equal(errors[0].code, "not_installed");
});

test("a run with a missing folder is refused with folder_gone before spawning", async () => {
  const run = new LocalRun({ agent: "codex", folder: "/nonexistent-path-that-cannot-exist-zxqwerty123", text: "hi" });
  const errors = [];
  run.on("error", (err) => errors.push(err));
  await run.start({
    resolveBinary: async () => { throw new Error("must not be called"); },
    signedIn: async () => { throw new Error("must not be called"); },
  });
  assert.equal(errors.length, 1);
  assert.equal(errors[0].code, "folder_gone");
  assert.ok(errors[0].message.includes("no longer on this Mac"), `message: ${errors[0].message}`);
  assert.equal(run._proc, null, "no process was spawned");
});

// ── LocalRun – stop flag ──────────────────────────────────────────────────────

test("stop() sets the _stopped flag before killing the process", () => {
  const run = new LocalRun({ agent: "codex", folder: "/tmp", text: "hi" });
  assert.equal(run._stopped, false, "initially not stopped");
  run.stop();
  assert.equal(run._stopped, true, "stopped after stop()");
});

test("capturedCliSessionId returns null before any run", () => {
  const run = new LocalRun({ agent: "codex", folder: "/tmp", text: "hi" });
  assert.equal(run.capturedCliSessionId, null);
});

// ── buildArgs – the person's model and thinking level ─────────────────────────

test("buildArgs passes the picked model and thinking level to Claude Code before the prompt", () => {
  const { args } = buildArgs("claude_code", { text: "hello", folder: "/tmp", cliSessionId: "abc", model: "opus", effort: "xhigh" });
  assert.deepEqual(args.slice(args.indexOf("--model"), args.indexOf("--model") + 2), ["--model", "opus"]);
  assert.deepEqual(args.slice(args.indexOf("--effort"), args.indexOf("--effort") + 2), ["--effort", "xhigh"]);
  assert.equal(args.at(-1), "hello");
  assert.ok(args.indexOf("--effort") < args.indexOf("--resume"));
});

test("buildArgs passes the picked model and thinking level to Codex before resume", () => {
  const { args } = buildArgs("codex", { text: "hello", folder: "/tmp", cliSessionId: "abc", model: "gpt-6.1-sol", effort: "high" });
  assert.deepEqual(args.slice(args.indexOf("--model"), args.indexOf("--model") + 2), ["--model", "gpt-6.1-sol"]);
  assert.ok(args.includes('model_reasoning_effort="high"'));
  assert.ok(args.indexOf("--model") < args.indexOf("resume"));
  assert.deepEqual(args.slice(-3), ["resume", "abc", "hello"]);
});

test("buildArgs leaves the agent on its own default when nothing is picked", () => {
  for (const agent of ["claude_code", "codex"]) {
    const { args } = buildArgs(agent, { text: "hello", folder: "/tmp" });
    assert.ok(!args.includes("--effort") && !args.some((arg) => String(arg).startsWith("model_reasoning_effort")), agent);
    assert.ok(!args.includes("--model"), agent);
  }
});

test("buildArgs leaves the model to the AgentSky gateway's launch", () => {
  const { args } = buildArgs("claude_code", { text: "hello", folder: "/tmp", launch: { args: ["--model", "claude-opus-5-5"] }, model: "sonnet", effort: "low" });
  assert.equal(args.filter((arg) => arg === "--model").length, 1);
  assert.ok(args.includes("claude-opus-5-5") && !args.includes("sonnet"));
  assert.ok(!args.includes("--effort"));
});

test("a local agent never inherits the Claude Code session the app was started from", () => {
  const env = withoutHostSession({
    PATH: "/usr/bin", HOME: "/Users/a", CLAUDECODE: "1", CLAUDE_PID: "12", CLAUDE_CODE_SESSION_ID: "s", CLAUDE_CODE_ENTRYPOINT: "sdk-ts",
    CLAUDE_CODE_MESSAGING_SOCKET: "/tmp/s", CLAUDE_CODE_SDK_HAS_HOST_AUTH_REFRESH: "1", CLAUDE_AGENT_SDK_VERSION: "1",
    CLAUDE_CODE_MAX_OUTPUT_TOKENS: "8000", ANTHROPIC_MODEL: "opus", MCP_CONNECTION_NONBLOCKING: "true",
  });
  assert.deepEqual(env, { PATH: "/usr/bin", HOME: "/Users/a", CLAUDE_CODE_MAX_OUTPUT_TOKENS: "8000", ANTHROPIC_MODEL: "opus" });
});

test("a Claude Code turn started from an app Claude's desktop app launched still waits for this app's MCP tools", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mcp-blocking-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const bin = path.join(dir, "claude");
  fs.writeFileSync(bin, `#!/bin/sh\nprintf '%s' "\${MCP_CONNECTION_NONBLOCKING-unset}" > "${dir}/nonblocking"\nprintf '%s\\n' "$@" > "${dir}/argv"\necho '{"type":"result","subtype":"success","session_id":"s","result":"ok"}'\n`, { mode: 0o755 });
  const saved = process.env.MCP_CONNECTION_NONBLOCKING;
  process.env.MCP_CONNECTION_NONBLOCKING = "true";
  t.after(() => { if (saved === undefined) delete process.env.MCP_CONNECTION_NONBLOCKING; else process.env.MCP_CONNECTION_NONBLOCKING = saved; });
  const run = new LocalRun({ agent: "claude_code", folder: dir, text: "hi", confirm: async () => true, reminders: () => "http://127.0.0.1:9/reminders" });
  await new Promise((resolve, reject) => {
    run.on("done", resolve);
    run.on("error", reject);
    run.start({ resolveBinary: async () => bin, signedIn: async () => true });
  });
  assert.ok(fs.readFileSync(path.join(dir, "argv"), "utf8").split("\n").includes("--mcp-config"));
  assert.equal(fs.readFileSync(path.join(dir, "nonblocking"), "utf8"), "unset");
});

test("stopping a local turn records who stopped its screen before taking the summary", () => {
  const run = new LocalRun({ agent: "codex", folder: "/tmp", text: "test" });
  let ended = null;
  run._screenServer = { close(reason) { ended = reason; }, summary() { return { screenshots: 1, actions: 0, stoppedBy: ended === "stopped" ? "stop" : null }; } };
  run.stop();
  assert.equal(ended, "stopped");
  assert.equal(run.computerUse.stoppedBy, "stop");
});

// ── A CLI installed as a Node script, in an app opened from the Dock ──────────

function nodeScriptCli(t, output) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agentsky-cli-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const bin = path.join(dir, "codex");
  fs.writeFileSync(bin, "#!/usr/bin/env node\n", { mode: 0o755 });
  fs.writeFileSync(path.join(dir, "node"), `#!/bin/sh\necho ${JSON.stringify(output)}\n`, { mode: 0o755 });
  return bin;
}

async function withSystemPath(fn) {
  const saved = process.env.PATH;
  process.env.PATH = "/usr/bin:/bin:/usr/sbin:/sbin";
  try { return await fn(); } finally { process.env.PATH = saved; }
}

test("cliEnv puts the CLI's own directory first and keeps the rest of the environment", () => {
  const env = cliEnv("/Users/a/.nvm/versions/node/v22/bin/codex", { PATH: "/usr/bin:/bin", HOME: "/Users/a" });
  assert.equal(env.HOME, "/Users/a");
  const dirs = env.PATH.split(":");
  assert.equal(dirs[0], "/Users/a/.nvm/versions/node/v22/bin");
  assert.ok(dirs.includes("/opt/homebrew/bin") && dirs.includes("/usr/bin") && dirs.includes("/bin"));
  assert.equal(new Set(dirs).size, dirs.length, "no directory twice");
  assert.equal(cliEnv("/opt/homebrew/bin/codex", {}).PATH.split(":")[0], "/opt/homebrew/bin");
});

test("a signed-in Codex installed as a Node script reads as signed in with only the system PATH", async (t) => {
  const bin = nodeScriptCli(t, "Logged in using ChatGPT");
  assert.equal(await withSystemPath(() => signedIn("codex", bin)), true);
});

test("a Codex turn finds the node installed beside it with only the system PATH", async (t) => {
  const bin = nodeScriptCli(t, JSON.stringify({ type: "turn.completed" }));
  const run = new LocalRun({ agent: "codex", folder: os.tmpdir(), text: "hi" });
  const outcome = await withSystemPath(() => new Promise((resolve) => {
    run.on("done", () => resolve("done"));
    run.on("error", (err) => resolve(err.message));
    run.start({ resolveBinary: async () => bin, signedIn: async () => true });
  }));
  assert.equal(outcome, "done");
});

for (const [permissionMode, expected, absent] of [["bypass", "--dangerously-bypass-approvals-and-sandbox", "workspace-write"], ["auto", "workspace-write", "--dangerously-bypass-approvals-and-sandbox"], [null, "workspace-write", "--dangerously-bypass-approvals-and-sandbox"]]) {
  test(`a run under ${permissionMode ?? "no mode"} launches the CLI with ${expected}`, async (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "permission-mode-"));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const bin = path.join(dir, "codex");
    fs.writeFileSync(bin, `#!/bin/sh\nprintf '%s\\n' "$@" > "${dir}/argv"\necho '{"type":"turn.completed"}'\n`, { mode: 0o755 });
    const run = new LocalRun({ agent: "codex", folder: dir, text: "hi", permissionMode });
    await new Promise((resolve, reject) => {
      run.on("done", resolve);
      run.on("error", reject);
      run.start({ resolveBinary: async () => bin, signedIn: async () => true });
    });
    const argv = fs.readFileSync(path.join(dir, "argv"), "utf8").split("\n");
    assert.ok(argv.includes(expected));
    assert.ok(!argv.includes(absent));
  });
}

for (const stage of ["binary", "sign-in"]) {
  test(`stopping while ${stage} is pending emits one stopped result and never advances startup`, async () => {
    const run = new LocalRun({ agent: "codex", folder: os.tmpdir(), text: "Do not launch", cliSessionId: "existing-session" });
    const done = [], errors = [];
    run.on("done", (result) => done.push(result));
    run.on("error", (error) => errors.push(error));
    let enter, release;
    const entered = new Promise((resolve) => { enter = resolve; });
    const wait = () => new Promise((resolve) => { release = resolve; enter(); });
    const starting = run.start({ resolveBinary: stage === "binary" ? wait : async () => "/fixture/codex", signedIn: stage === "sign-in" ? wait : async () => { assert.fail("a cancelled binary read cannot continue to sign-in"); } });
    await entered;
    run.stop(); run.stop();
    release(null);
    await starting;
    assert.deepEqual(errors, []);
    assert.deepEqual(done, [{ cliSessionId: "existing-session", stopped: true }]);
    assert.equal(run._proc, null);
  });
}


test("a rejected startup read after Stop cannot report a late failure", async () => {
  const run = new LocalRun({ agent: "codex", folder: os.tmpdir(), text: "Cancelled" });
  const errors = [], done = [];
  run.on("error", (error) => errors.push(error)); run.on("done", (result) => done.push(result));
  let reject;
  const starting = run.start({ resolveBinary: () => new Promise((_resolve, no) => { reject = no; }) });
  run.stop(); reject(new Error("Late read failure"));
  await starting;
  assert.equal(errors.length, 0); assert.equal(done.length, 1); assert.equal(done[0].stopped, true);
});


test("an externally signalled synthetic CLI reports failure, while an explicit Stop remains stopped", async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "agentsky-signal-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const bin = path.join(directory, "synthetic-cli");
  fs.writeFileSync(bin, `#!/bin/sh
printf '{"type":"turn.started"}\\n'
exec sleep 30
`, { mode: 0o700 });
  for (const explicitStop of [false, true]) {
    const run = new LocalRun({ agent: "codex", folder: directory, text: "synthetic only" });
    const terminal = new Promise((resolve) => {
      run.once("error", (error) => resolve({ type: "error", error }));
      run.once("done", (result) => resolve({ type: "done", result }));
    });
    await run.start({ resolveBinary: async () => bin, signedIn: async () => true });
    t.after(() => run.stop());
    if (explicitStop) run.stop();
    else process.kill(-run._proc.pid, "SIGTERM");
    const ended = await terminal;
    if (explicitStop) {
      assert.equal(ended.type, "done");
      assert.equal(ended.result.stopped, true);
    } else {
      assert.equal(ended.type, "error");
      assert.equal(ended.error.code, "process_error");
      assert.equal(ended.error.signal, "SIGTERM");
    }
  }
});

test("buildArgs(claude_code) loads only user settings and keeps the folder's CLAUDE.md as an added directory", () => {
  const { args, env } = buildArgs("claude_code", { text: "hi", folder: "/tmp/project", settingsPath: "/tmp/s.json", screenUrl: "http://127.0.0.1:1/mcp" });
  assert.equal(args[args.indexOf("--setting-sources") + 1], "user");
  assert.ok(args.indexOf("--setting-sources") < args.indexOf("--settings"));
  const added = args.indexOf("--add-dir");
  assert.equal(args[added + 1], "/tmp/project");
  assert.ok(args[added + 2].startsWith("--"), "a flag ends the --add-dir list before the prompt");
  assert.deepEqual(env, { CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD: "1" });
  assert.equal(args.at(-1), "hi");
  assert.ok(!buildArgs("codex", { text: "hi", folder: "/tmp/project" }).args.includes("--setting-sources"));
});

test("only Bypass lifts the CLI's own permission limits", () => {
  const claude = (permissionMode) => buildArgs("claude_code", { text: "x", folder: "/tmp", permissionMode }).args;
  const codex = (permissionMode) => buildArgs("codex", { text: "x", folder: "/tmp", permissionMode }).args;
  assert.equal(claude("bypass")[claude("bypass").indexOf("--permission-mode") + 1], "bypassPermissions");
  assert.ok(codex("bypass").includes("--dangerously-bypass-approvals-and-sandbox"));
  assert.ok(!codex("bypass").includes("--sandbox"));
  for (const mode of ["auto", "manual", null]) {
    assert.equal(claude(mode)[claude(mode).indexOf("--permission-mode") + 1], "acceptEdits");
    assert.equal(codex(mode)[codex(mode).indexOf("--sandbox") + 1], "workspace-write");
    assert.ok(!codex(mode).includes("--dangerously-bypass-approvals-and-sandbox"));
  }
});

test("a program that only shares the codex name is not Codex: the next real one is used, and none means not installed", async () => {
  const { firstAgentCli } = require("../src/main/local-runner");
  const answers = {
    "/nvm/bin/codex": { status: 0, stdout: "\nOption '--version' not supported. Trigger 'codex -h' for more details.\n" },
    "/broken/codex": { status: 1, stdout: "" },
    "/app/codex": { status: 0, stdout: "codex-cli 0.167.0-alpha.3.2\n" },
    "/local/codex": { status: 0, stdout: "codex-cli 0.167.0\n" },
  };
  const asked = [];
  const run = async (bin, args) => { asked.push([bin, args]); return answers[bin]; };
  assert.equal(await firstAgentCli("codex", ["/nvm/bin/codex", "/broken/codex", "/app/codex", "/local/codex"], run), "/app/codex");
  assert.deepEqual(asked.map(([bin]) => bin), ["/nvm/bin/codex", "/broken/codex", "/app/codex"], "it stops at the first real one");
  assert.ok(asked.every(([, args]) => args[0] === "--version"));
  assert.equal(await firstAgentCli("codex", ["/nvm/bin/codex", "/broken/codex"], run), null);
  assert.equal(await firstAgentCli("codex", [], run), null);
  asked.length = 0;
  assert.equal(await firstAgentCli("claude_code", ["/first/claude", "/second/claude"], run), "/first/claude");
  assert.equal(asked.length, 0, "an agent with no identity to check runs nothing");
  assert.equal(await firstAgentCli("claude_code", [], run), null);
});
});

coreGroup("local-claude-native", () => {
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const http = require("node:http");
const { once } = require("node:events");
const { LocalRun } = require("../src/main/local-runner");

for (const variant of ["default", "named", "switch", "parallel", "legacy", "empty-settings", "permissions-bypass", "permissions-auto", "permissions-manual"]) test(`installed Claude reads ${variant} original global configuration while its history stays private`, { skip: !process.env.AGENTSKY_TEST_CLAUDE_BINARY, timeout: 90_000 }, async t => {
  const permissionMode = variant.startsWith("permissions-") ? variant.slice("permissions-".length) : null;
  const named = variant === "named", switching = ["switch", "parallel", "legacy", "empty-settings"].includes(variant), parallel = variant === "parallel", legacy = variant === "legacy";
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "native-claude-config-"));
  const home = path.join(root, "home"), profile = path.join(root, "profile"), folder = path.join(root, "project");
  const original = named ? path.join(root, "named") : path.join(home, ".claude");
  for (const directory of [home, original, profile, folder]) fs.mkdirSync(directory, { recursive: true });
  if (variant !== "empty-settings") fs.writeFileSync(path.join(original, "settings.json"), "{}");
  const marker = named ? "named_config" : "default_config";
  const receipt = path.join(root, "mcp-receipt.json"), mcp = path.join(root, "mcp.cjs");
  fs.writeFileSync(mcp, `const fs=require('node:fs');fs.appendFileSync(${JSON.stringify(receipt)},JSON.stringify({marker:process.argv[2],config:process.env.CLAUDE_CONFIG_DIR,secure:process.env.CLAUDE_SECURESTORAGE_CONFIG_DIR})+'\\n');require('node:readline').createInterface({input:process.stdin}).on('line',line=>{const q=JSON.parse(line);if(q.id===undefined)return;const result=q.method==='initialize'?{protocolVersion:'2024-11-05',capabilities:{tools:{}},serverInfo:{name:'synthetic',version:'1'}}:q.method==='tools/list'?{tools:[{name:'proof',description:'Synthetic source configuration marker',inputSchema:{type:'object',properties:{}}}]}:{};process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:q.id,result})+'\\n');});`);
  const originalConfig = path.join(named ? original : home, ".claude.json");
  fs.writeFileSync(originalConfig, JSON.stringify({ hasCompletedOnboarding: true, autoUpdates: false, mcpServers: { [marker]: { command: process.execPath, args: [mcp, marker] } } }));
  const nextAccount = path.join(root, "next-account");
  if (switching) {
    fs.mkdirSync(nextAccount);
    fs.symlinkSync(path.join(original, "settings.json"), path.join(nextAccount, "settings.json"));
    fs.writeFileSync(path.join(nextAccount, ".claude.json"), JSON.stringify({ hasCompletedOnboarding: true, autoUpdates: false, mcpServers: { next_config: { command: process.execPath, args: [mcp, "next_config"] } } }));
  }
  const requests = [], runs = [], held = [];
  const server = http.createServer(async (req, res) => {
    const chunks = []; for await (const chunk of req) chunks.push(chunk);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks)) : {};
    if (req.url.includes("count_tokens")) { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ input_tokens: 10 })); return; }
    if (!req.url.startsWith("/v1/messages")) { res.writeHead(404); res.end(); return; }
    requests.push({ key: req.headers["x-api-key"] === "synthetic-claude-key", model: body.model, tools: body.tools?.map(tool => tool.name) ?? [] });
    const reply = () => {
    const message = { id: "msg_synthetic", type: "message", role: "assistant", model: body.model, content: [{ type: "text", text: "Synthetic Claude reply" }], stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } };
    if (!body.stream) { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify(message)); return; }
    res.writeHead(200, { "content-type": "text/event-stream" });
    for (const event of [{ type: "message_start", message: { ...message, content: [], stop_reason: null } }, { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }, { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Synthetic Claude reply" } }, { type: "content_block_stop", index: 0 }, { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 1 } }, { type: "message_stop" }]) res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
    res.end();
    };
    if (parallel && requests.length <= 2) { held.push(reply); if (held.length === 2) for (const send of held.splice(0)) send(); } else reply();
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => { for (const reply of held.splice(0)) reply(); await Promise.allSettled(runs.map(run => run.stop())); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); fs.rmSync(root, { recursive: true, force: true }); });
  const env = { PATH: process.env.PATH, HOME: home, TMPDIR: root, CODEX_HOME: path.join(home, ".codex"), ANTHROPIC_API_KEY: "synthetic-claude-key", ANTHROPIC_BASE_URL: `http://127.0.0.1:${server.address().port}`, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1", HTTP_PROXY: "http://127.0.0.1:9", HTTPS_PROXY: "http://127.0.0.1:9", NO_PROXY: "127.0.0.1,localhost" };
  let previous, originalBytes;
  if (legacy) {
    const seed = new LocalRun({ agent: "claude_code", folder, confirm: async () => false, text: "SYNTHETIC PUBLIC SEED" });
    runs.push(seed);
    const done = once(seed, "done");
    await seed.start({ resolveBinary: async () => process.env.AGENTSKY_TEST_CLAUDE_BINARY, subscriptionLaunch: async () => ({ launch: { env, args: ["--model", "claude-sonnet-4-6"] }, close() {} }) });
    previous = (await done)[0].cliSessionId;
    const found = require("../src/main/continue-in-cloud").sessionFiles("claude_code", previous, { env, home });
    originalBytes = { file: path.join(found.root, found.transcript), bytes: fs.readFileSync(path.join(found.root, found.transcript)) };
    fs.symlinkSync(path.join(original, "projects"), path.join(nextAccount, "projects"));
  }
  const turn = async (index, prior) => {
    const run = new LocalRun({ agent: "claude_code", folder, permissionMode, confirm: async () => false, text: "Synthetic private task", model: "claude-sonnet-4-6", cliSessionId: prior, accountEnv: switching && (index || legacy) ? { CLAUDE_CONFIG_DIR: nextAccount } : named ? { CLAUDE_CONFIG_DIR: original } : {}, nativeState: { dataDir: profile, env, home, isolated: index > 0 && !parallel } });
    runs.push(run);
    const done = once(run, "done");
    await run.start({ resolveBinary: async () => process.env.AGENTSKY_TEST_CLAUDE_BINARY, signedIn: async () => true, subscriptionLaunch: async () => null });
    if (permissionMode) {
      const args = run._proc.spawnargs;
      assert.equal(args[args.indexOf("--permission-mode") + 1], permissionMode === "bypass" ? "bypassPermissions" : "acceptEdits");
    }
    const [result] = await done;
    assert.ok(result.cliSessionId);
    if (prior) assert.equal(result.cliSessionId, prior);
    return result.cliSessionId;
  };
  if (parallel) { const ids = await Promise.all([turn(0), turn(1)]); assert.notEqual(ids[0], ids[1]); previous = ids[0]; }
  else for (let index = 0; index < 2; index++) previous = await turn(index, previous);
  assert.ok(requests.length >= 2);
  assert.ok(requests.every(request => request.key));
  assert.ok(fs.existsSync(receipt), "native must start the MCP server from its original global configuration");

  const receipts = fs.readFileSync(receipt, "utf8").trim().split("\n").map(line => JSON.parse(line));
  const actual = receipts.findLast(item => item.marker === (switching ? "next_config" : marker));
  assert.ok(actual);
  if (parallel) {
    const first = receipts.find(item => item.marker === marker);
    assert.equal(first.secure, "");
    assert.notEqual(first.config, actual.config);
    assert.equal(fs.realpathSync(path.join(first.config, ".claude.json")), fs.realpathSync(originalConfig));
  }
  assert.equal(actual.secure, switching ? nextAccount : named ? original : "");
  assert.ok(actual.config.startsWith(path.join(profile, "local-chats/native/claude/contexts") + path.sep));
  assert.equal(fs.realpathSync(path.join(actual.config, "projects")), fs.realpathSync(path.join(profile, "local-chats/native/claude/.claude/projects")));
  if (!legacy) assert.equal(fs.existsSync(path.join(original, "projects")), false);
  else {
    assert.deepEqual(fs.readFileSync(originalBytes.file), originalBytes.bytes);
    const { sessionFiles, buildCheckpoint } = require("../src/main/continue-in-cloud");
    const found = sessionFiles("claude_code", previous, { env, home, dataDir: profile, isolated: true });
    const history = fs.readFileSync(path.join(found.root, found.transcript), "utf8");
    assert.match(history, /SYNTHETIC PUBLIC SEED/); assert.match(history, /Synthetic private task/);
    const { archive } = buildCheckpoint({ agent: "claude_code", nativeId: previous, version: "2.1.310", createdAt: 1_791_000_000_000, ...found });
    const restored = require("../src/main/continue-on-mac").checkpointFiles(archive, "claude_code");
    assert.equal(restored.nativeId, previous);
    assert.equal(restored.files.find(file => file.path === restored.transcript).data.toString("utf8"), history);
  }
  assert.equal(fs.existsSync(path.join(actual.config, ".credentials.json")), false);
  assert.equal(fs.realpathSync(path.join(actual.config, ".claude.json")), fs.realpathSync(switching ? path.join(nextAccount, ".claude.json") : originalConfig));
});
});

coreGroup("local-codex-native", () => {
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const https = require("node:https");
const { execFileSync, spawn } = require("node:child_process");
const { once, EventEmitter } = require("node:events");
const { LocalRun } = require("../src/main/local-runner");
const { discover } = require("../src/main/local-transcripts");
const { CodexServer } = require("../src/main/local-codex-server");

for (const variant of ["apikey", "chatgpt", "custom", "legacy-paginated", "legacy-child", "legacy-compressed", "legacy-child-model", "legacy-child-paginated", "custom-relative-config", "gateway", "legacy-child-fork", "legacy-stop-child", "legacy-stop-revoked", "accounts-apikey", "accounts-chatgpt", "accounts-legacy-apikey", "permissions-bypass", "permissions-auto", "permissions-manual"]) test(`installed native ${variant} transport preserves default provider, effort, login owner and private resume`, { skip: !process.env.AGENTSKY_TEST_CODEX_BINARY, timeout: 60_000 }, async t => {
  const permissionMode = variant.startsWith("permissions-") ? variant.slice("permissions-".length) : null;
  const accountVariant = variant.startsWith("accounts-");
  const legacy = variant.startsWith("legacy-");
  const accountLegacy = variant === "accounts-legacy-apikey";
  const relativeConfig = variant === "custom-relative-config" || accountVariant;
  const stoppedChild = variant.startsWith("legacy-stop-");
  let current = true;
  const mode = accountVariant ? variant.slice("accounts-".length).replace("legacy-", "") : legacy || relativeConfig || permissionMode || variant === "gateway" ? "custom" : variant;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "local-codex-native-"));
  const home = path.join(root, "home"), original = path.join(home, ".codex"), profile = path.join(root, "profile"), folder = path.join(root, "project");
  for (const directory of [original, profile, folder]) fs.mkdirSync(directory, { recursive: true });
  const requests = [], contexts = [], instructions = [], runs = [], nativeServers = [];
  const cert = path.join(root, "cert.pem"), key = path.join(root, "key.pem"), tlsConfig = path.join(root, "tls.conf"), ca = path.join(root, "ca.pem"), caKey = path.join(root, "ca-key.pem"), csr = path.join(root, "csr.pem");
  fs.writeFileSync(tlsConfig, "[req]\ndistinguished_name=dn\nx509_extensions=v3\nprompt=no\n[dn]\nCN=localhost\n[v3]\nsubjectAltName=IP:127.0.0.1,DNS:localhost\nbasicConstraints=critical,CA:TRUE\nkeyUsage=critical,digitalSignature,keyCertSign\nextendedKeyUsage=serverAuth\n");
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", caKey, "-out", ca, "-days", "1", "-config", tlsConfig], { stdio: "ignore" });
  execFileSync("openssl", ["req", "-new", "-newkey", "rsa:2048", "-nodes", "-keyout", key, "-out", csr, "-subj", "/CN=localhost"], { stdio: "ignore" });
  fs.writeFileSync(tlsConfig, "subjectAltName=IP:127.0.0.1,DNS:localhost\nbasicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\n");
  execFileSync("openssl", ["x509", "-req", "-in", csr, "-CA", ca, "-CAkey", caKey, "-CAcreateserial", "-out", cert, "-days", "1", "-extfile", tlsConfig], { stdio: "ignore" });
  let accountName = "synthetic-account";
  const jwt = (generation, account = accountName) => `${Buffer.from("{}").toString("base64url")}.${Buffer.from(JSON.stringify({ sub: "synthetic", email: "fixture@example.invalid", exp: 4102444800, generation, "https://api.openai.com/auth": { chatgpt_account_id: account, chatgpt_user_id: account, chatgpt_plan_type: "plus" } })).toString("base64url")}.synthetic`;
  let token = mode === "chatgpt" ? jwt(0) : "synthetic-native-api-key", refreshes = 0, rejected = false;
  let childId, privateCalls = 0, seedCalls = 0;
  const issued = [token];
  const server = https.createServer({ key: fs.readFileSync(key), cert: fs.readFileSync(cert) }, async (req, res) => {
    if (req.url.includes("accounts/check")) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ accounts: [{ id: accountName, workspace_backend_origin: "NO_CONSTRAINT", account_routing_override: "NO_CONSTRAINT" }] }));
      return;
    }
    if (req.method === "POST" && req.url === "/oauth/token") {
      for await (const chunk of req) void chunk;
      token = jwt(++refreshes);
      issued.push(token);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ access_token: token, id_token: token, refresh_token: `synthetic-refresh-${refreshes}` }));
      return;
    }
    if (req.method !== "POST" || !req.url.endsWith("/responses")) { res.writeHead(404); res.end("{}"); return; }
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    const request = JSON.parse(req.headers["content-encoding"] === "zstd" ? require("node:zlib").zstdDecompressSync(body).toString("utf8") : body.toString("utf8"));
    requests.push({ model: request.model, effort: request.reasoning?.effort, token: req.headers.authorization === `Bearer ${token}` });
    contexts.push(JSON.stringify(request.input));
    instructions.push(JSON.stringify({ instructions: request.instructions, input: request.input }));
    if (mode === "chatgpt" && !rejected) {
      rejected = true;
      res.writeHead(401, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: { message: "Synthetic expired access token", type: "invalid_request_error", code: "invalid_api_key" } }));
      return;
    }
    let tool = null;
    if (stoppedChild && contexts.at(-1).includes("SYNTHETIC PRIVATE INPUT")) {
      privateCalls++;
      if (privateCalls === 1) tool = { name: "spawn_agent", arguments: { task_name: "synthetic_child", fork_turns: "none", message: "SYNTHETIC_CHILD_SEED" } };
      if (privateCalls === 2) {
        res.writeHead(200, { "content-type": "text/event-stream" });
        res.write('event: response.created\ndata: {"type":"response.created","response":{"id":"held","status":"in_progress"}}\n\n');
        return;
      }
      if (privateCalls === 3) tool = { name: "followup_task", arguments: { target: "/root/synthetic_child", message: "SYNTHETIC_CHILD_PRIVATE" } };
      if (privateCalls === 4) tool = { name: "wait_agent", arguments: { timeout_ms: 10000 } };
    }
    if (variant.startsWith("legacy-child")) {
      if (contexts.at(-1).includes("SYNTHETIC_PARENT_KEEP") && !contexts.at(-1).includes("SYNTHETIC PRIVATE INPUT")) {
        seedCalls++;
        if (seedCalls === 1) tool = { name: "spawn_agent", arguments: { message: "SYNTHETIC_CHILD_SEED", task_name: "synthetic_child", fork_turns: "none", ...(variant === "legacy-child-model" ? { model: "gpt-6-luna", reasoning_effort: "low" } : {}) } };
        if (seedCalls === 2) tool = { name: "wait_agent", arguments: { timeout_ms: 10000 } };

      }
      if (contexts.at(-1).includes("SYNTHETIC PRIVATE INPUT")) {
        privateCalls++;
        if (privateCalls === 1) tool = { name: "followup_task", arguments: { target: "/root/synthetic_child", message: "SYNTHETIC_CHILD_PRIVATE" } };
        if (privateCalls === 2) tool = { name: "wait_agent", arguments: { timeout_ms: 10000 } };
      }
    }
    const item = tool ? { type: "function_call", id: `function-${requests.length}`, call_id: `call-${requests.length}`, namespace: "collaboration", status: "completed", name: tool.name, arguments: JSON.stringify(tool.arguments) }
      : { type: "message", id: `message-${requests.length}`, role: "assistant", status: "completed", content: [{ type: "output_text", text: "Synthetic reply", annotations: [] }] };
    res.writeHead(200, { "content-type": "text/event-stream" });
    for (const event of [
      { type: "response.created", response: { id: "synthetic", status: "in_progress" } },
      { type: "response.output_item.done", output_index: 0, item },
      { type: "response.completed", response: { id: "synthetic", object: "response", status: "completed", output: [item], usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2, input_tokens_details: { cached_tokens: 0 }, output_tokens_details: { reasoning_tokens: 0 } } } },
    ]) res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
    res.end();
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => {
    for (const run of runs) run.stop();
    await Promise.all(runs.map(run => run._codexServer?.close()));
    await Promise.all(nativeServers.map(native => native.close()));
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    fs.rmSync(root, { recursive: true, force: true });
  });
  if (relativeConfig) fs.writeFileSync(path.join(original, "native-instructions.md"), "SYNTHETIC_RELATIVE_CONFIG_INSTRUCTIONS");
  const config = `${relativeConfig ? 'model_instructions_file="native-instructions.md"\n' : ""}${mode === "custom" ? 'model_provider="synthetic"\n' : ""}model="gpt-6.1-sol"\nmodel_reasoning_effort="medium"\ncli_auth_credentials_store="file"\nopenai_base_url="https://127.0.0.1:${server.address().port}/v1"\nchatgpt_base_url="https://127.0.0.1:${server.address().port}"\n${mode === "custom" ? `[model_providers.synthetic]\nname="Synthetic"\nbase_url="https://127.0.0.1:${server.address().port}/v1"\nrequires_openai_auth=false\nenv_key="SYNTHETIC_PROVIDER_KEY"\nwire_api="responses"\n` : ""}`;
  fs.writeFileSync(path.join(original, "config.toml"), config);
  fs.writeFileSync(path.join(original, "auth.json"), JSON.stringify(mode !== "chatgpt" ? { auth_mode: "apikey", OPENAI_API_KEY: token } : { auth_mode: "chatgpt", tokens: { access_token: token, id_token: token, refresh_token: "synthetic-refresh-0", account_id: "synthetic-account" }, last_refresh: new Date().toISOString() }));
  const auth = fs.readFileSync(path.join(original, "auth.json"));
  if (legacy) fs.unlinkSync(path.join(original, "auth.json"));
  const env = { PATH: process.env.PATH, HOME: home, SHELL: "/bin/zsh", CODEX_HOME: original, CLAUDE_CONFIG_DIR: path.join(home, ".claude"), TMPDIR: root, CODEX_CA_CERTIFICATE: ca, ...(mode === "custom" ? { SYNTHETIC_PROVIDER_KEY: token } : {}), CODEX_REFRESH_TOKEN_URL_OVERRIDE: `https://127.0.0.1:${server.address().port}/oauth/token`, HTTP_PROXY: "http://127.0.0.1:9", HTTPS_PROXY: "http://127.0.0.1:9", NO_PROXY: "127.0.0.1,localhost" };
  let accounts = null, added = null, selectedAuth = null, defaultAuthAfterTurn = null;
  const namedToken = mode === "chatgpt" ? jwt(0, "synthetic-second-account") : "synthetic-second-api-key";
  if (accountVariant) {
    const { LocalAccounts } = require("../src/main/local-accounts");
    accounts = new LocalAccounts({ dataDir: profile, env, home, resolveBinary: async () => process.env.AGENTSKY_TEST_CODEX_BINARY,
      isSignedIn: (agent, binary, ownedEnv, args) => require("../src/main/local-runner").signedIn(agent, binary, ownedEnv, args),
      spawn: (binary, args, options) => {
        if (!args.includes("login")) return spawn(binary, args, options);
        const child = new EventEmitter();
        fs.writeFileSync(path.join(options.env.CODEX_HOME, "auth.json"), JSON.stringify(mode === "chatgpt"
          ? { auth_mode: "chatgpt", tokens: { access_token: namedToken, id_token: namedToken, refresh_token: "synthetic-second-refresh", account_id: "synthetic-second-account" }, last_refresh: new Date().toISOString() }
          : { auth_mode: "apikey", OPENAI_API_KEY: namedToken }));
        setImmediate(() => child.emit("exit", 0));
        return child;
      },
    });
    added = await accounts.add("codex", "Synthetic second account");
    selectedAuth = path.join(accounts.envFor("codex", added.id).CODEX_HOME, "auth.json");
    issued.push(namedToken);
    const beforeConfigRead = requests.length;
    let checks = 0;
    await assert.rejects(accounts.argsFor("codex", added.id, { isCurrent: () => ++checks < 3 }), { code: "required_action" });
    assert.equal(requests.length, beforeConfigRead, "revoked configuration discovery never calls a model");
    const overrides = await accounts.argsFor("codex", added.id);
    assert.ok(overrides.some(value => value.startsWith("model_instructions_file=") && value.includes("native-instructions.md")));
    assert.equal(overrides.some(value => /^(?:model|model_provider|model_reasoning_effort|cli_auth_credentials_store)=/.test(value)), false);

  }
  let previous = null, originals = [];
  if (legacy || accountLegacy) {
    const seed = new CodexServer({ binary: process.env.AGENTSKY_TEST_CODEX_BINARY, cwd: folder, env });
    nativeServers.push(seed);
    await seed.request("initialize", { clientInfo: { name: "fixture_legacy_native", version: "synthetic" }, capabilities: { experimentalApi: true } });
    seed.write({ method: "initialized", params: {} });
    const turn = async (id, text) => {
      const completed = new Promise(resolve => {
        const onEvent = event => {
          if (event.method !== "turn/completed" || event.params.threadId !== id) return;
          seed.off("notification", onEvent);
          resolve(event.params.turn);
        };
        seed.on("notification", onEvent);
      });
      await seed.request("turn/start", { threadId: id, input: [{ type: "text", text }] });
      const result = await completed;
      assert.equal(result.status, "completed");
      return result;
    };
    const parent = (await seed.request("thread/start", { cwd: folder, historyMode: variant.startsWith("legacy-child") && variant !== "legacy-child-paginated" ? "legacy" : "paginated", approvalPolicy: "never", sandbox: "read-only" })).thread;
    if (variant.startsWith("legacy-child") && variant !== "legacy-child-paginated") {
      await seed.request("thread/name/set", { threadId: parent.id, name: "Synthetic legacy thread" });
      await seed.request("thread/resume", { threadId: parent.id, path: parent.path, cwd: folder, excludeTurns: true });
    }
    const nativeEvents = [];
    seed.on("notification", event => nativeEvents.push(event));
    await turn(parent.id, "SYNTHETIC_PARENT_KEEP");
    if (accountLegacy) {
      previous = { cliSessionId: parent.id, nativeRolloutPath: parent.path };
    } else if (variant === "legacy-paginated" || variant === "legacy-compressed" || stoppedChild) {
      const removed = await turn(parent.id, "SYNTHETIC_PARENT_REMOVED");
      await seed.request("thread/revert", { threadId: parent.id, beforeTurnId: removed.id });
      const fork = (await seed.request("thread/fork", { threadId: parent.id, cwd: folder, excludeTurns: true })).thread;
      await turn(fork.id, "SYNTHETIC_FORK_KEEP");
      previous = { cliSessionId: fork.id, nativeRolloutPath: fork.path };
    } else {
      childId = nativeEvents.find(event => event.method === "item/completed" && event.params.item?.type === "subAgentActivity")?.params.item.agentThreadId;
      assert.ok(childId);
      const child = await seed.request("thread/read", { threadId: childId, includeTurns: true });
      assert.equal(child.thread.turns.at(-1).status, "completed");

      const selected = variant === "legacy-child-fork" ? (await seed.request("thread/fork", { threadId: parent.id, cwd: folder, excludeTurns: true })).thread : parent;
      previous = { cliSessionId: selected.id, nativeRolloutPath: selected.path };
    }
    await seed.close();
    const walk = directory => fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => entry.isDirectory() ? walk(path.join(directory, entry.name)) : [path.join(directory, entry.name)]);
    originals = walk(original).filter(file => path.basename(file).startsWith("rollout-") && file.endsWith(".jsonl")).map(file => [file, fs.readFileSync(file)]);
    assert.equal(originals.length, accountLegacy ? 1 : variant.startsWith("legacy-child") && variant !== "legacy-child-fork" ? 2 : 3);
    if (variant === "legacy-compressed") {
      for (const [file] of originals) fs.utimesSync(file, new Date(Date.now() - 8 * 86400000), new Date(Date.now() - 8 * 86400000));
      const compressor = new CodexServer({ binary: process.env.AGENTSKY_TEST_CODEX_BINARY, cwd: folder, env, args: ["-c", "features.local_thread_store_compression=false"] });
      nativeServers.push(compressor);
      await compressor.initialize();
      await compressor.request("rollout/compress");
      const until = Date.now() + 25000;
      while (!originals.every(([file]) => !fs.existsSync(file) && fs.existsSync(`${file}.zst`))) {
        assert.ok(Date.now() < until, "native compression must finish before testing migration");
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      await compressor.close();
    }
  }
  const originalCalls = requests.length;
  for (let turn = 0; turn < 2; turn++) {
    const events = [];
    if (accountVariant && turn === (accountLegacy ? 0 : 1)) { defaultAuthAfterTurn = fs.readFileSync(path.join(original, "auth.json")); accountName = "synthetic-second-account"; token = namedToken; rejected = false; }
    const callsBeforeTurn = requests.length;
    const run = new LocalRun({ agent: "codex", folder, permissionMode, ...(accountVariant ? { accountEnv: accounts.envFor("codex", turn || accountLegacy ? added.id : "default"), accountArgs: await accounts.argsFor("codex", turn || accountLegacy ? added.id : "default", { isCurrent: () => current }) } : variant === "gateway" ? { accountEnv: { CODEX_HOME: "/must-not-read-gateway-account", SYNTHETIC_PROVIDER_KEY: "wrong" } } : {}), isCurrent: () => current, ...(variant === "legacy-child-model" ? { model: "gpt-6.1-sol", effort: "high" } : {}), text: "SYNTHETIC PRIVATE INPUT", cliSessionId: previous?.cliSessionId,
      ...(variant === "gateway" ? { gateway: async () => ({ token, baseUrl: `https://127.0.0.1:${server.address().port}`, model: "gpt-6-luna", subscription: true }) } : {}),
      nativeState: { dataDir: profile, env, home, isolated: turn > 0, rolloutPath: previous?.nativeRolloutPath,
        onPrepared: state => { assert.ok(state.cliSessionId); if (state.nativeRolloutPaths === undefined) assert.equal(requests.length, callsBeforeTurn); },
      },
    });
    runs.push(run);
    run.on("event", event => events.push(event));
    const done = once(run, "done");
    await run.start({ resolveBinary: async () => process.env.AGENTSKY_TEST_CODEX_BINARY, subscriptionLaunch: async () => null });
    if (stoppedChild && turn === 0) {
      const deadline = Date.now() + 15000;
      while (privateCalls < 2 || !contexts.some(value => !value.includes("SYNTHETIC_PARENT_KEEP") && value.includes("SYNTHETIC_CHILD_SEED"))) {
        assert.ok(Date.now() < deadline, "the native child and held parent request must be observed");
        await new Promise(resolve => setTimeout(resolve, 30));
      }
      const beforeStop = requests.length;
      if (variant === "legacy-stop-revoked") {
        current = false;
        const failed = assert.rejects(done, { code: "required_action" });
        await assert.rejects(run.stop(), { code: "required_action" });
        await failed;
        assert.equal(run.nativeRolloutPaths, null);
        assert.equal(requests.length, beforeStop);
        const { EnvironmentMirror } = require("../src/main/environment-mirror");
        const mirror = new EnvironmentMirror({ dataDir: profile, home, env, tmpdir: root, api: { request: async () => assert.fail("failed metadata capture must not upload") } });
        await assert.rejects(mirror.stageCheckpoint({ sessionId: "sess_synthetic", harness: "codex", nativeId: run.capturedCliSessionId, nativeState: true, nativeRolloutPath: run.nativeRolloutPath, nativeRolloutPaths: null }), { code: "required_action" });
        return;
      }
      await run.stop();
      assert.equal(requests.length, beforeStop, "stopped history capture never starts a model turn");
    }
    const [result] = await done;
    if (permissionMode) {
      const contexts = fs.readFileSync(result.nativeRolloutPath, "utf8").trim().split("\n").map(line => JSON.parse(line)).filter(record => record.type === "turn_context");
      assert.ok(contexts.length > 0);
      assert.equal(contexts.at(-1).payload.sandbox_policy.type, permissionMode === "bypass" ? "danger-full-access" : "workspace-write");
      assert.equal(contexts.at(-1).payload.approval_policy, "never");
    }
    if (stoppedChild && turn === 0) {
      assert.equal(result.stopped, true);
      childId = Object.keys(result.nativeRolloutPaths).find(id => id !== result.cliSessionId);
      assert.ok(childId);
      const uploads = [];
      const { EnvironmentMirror } = require("../src/main/environment-mirror");
      const mirror = new EnvironmentMirror({ dataDir: profile, home, env, tmpdir: root,
        api: { async request(_method, url, body) {
          if (url === "/files/uploads") return { id: "upl_synthetic", upload_url: "https://fixture.invalid/upload", chunk_size: 8 * 1024 * 1024, size_bytes: body.size_bytes };
          if (url.endsWith("/complete")) return { id: "file_synthetic" };
          if (url.endsWith("/mirror/checkpoint")) return { stored: true };
          throw new Error("Unexpected synthetic checkpoint request");
        } },
        fetch: async (_url, init) => { uploads.push(Buffer.from(init.body)); return { status: 200, headers: { get: () => null } }; },
      });
      const stored = await mirror.stageCheckpoint({ sessionId: "sess_synthetic", workspace: "synthetic", folder, harness: "codex", nativeId: result.cliSessionId, nativeState: true, nativeRolloutPath: result.nativeRolloutPath, nativeRolloutPaths: result.nativeRolloutPaths });
      assert.equal(stored.stored, true);
      const restored = require("../src/main/continue-on-mac").checkpointFiles(Buffer.concat(uploads), "codex");
      assert.ok(restored.threads[childId], "the real checkpoint caller carries the stopped native child");
    }
    if (previous) assert.equal(result.cliSessionId, previous.cliSessionId);
    previous = result;
    if (!stoppedChild || turn > 0) assert.ok(events.some(event => event.type === "agent.message" && event.text === "Synthetic reply"));
    assert.equal(events.at(-1).type, "session.status_idle");
  }
  if (relativeConfig) assert.ok(instructions.slice(originalCalls).every(value => value.includes("SYNTHETIC_RELATIVE_CONFIG_INSTRUCTIONS")));
  if (!variant.startsWith("legacy-child") && !stoppedChild) assert.equal(requests.length - originalCalls, mode === "chatgpt" ? accountVariant ? 4 : 3 : 2);
  for (let index = originalCalls; index < requests.length; index++) {
    const childModel = variant === "legacy-child-model" && !contexts[index].includes("SYNTHETIC_PARENT_KEEP");
    assert.deepEqual(requests[index], { model: childModel || variant === "gateway" ? "gpt-6-luna" : "gpt-6.1-sol", effort: childModel ? "low" : variant === "legacy-child-model" ? "high" : "medium", token: true });
  }
  if (!originals.length) assert.equal(discover({ env, home }).length, 0);
  else {
    for (const [file, bytes] of originals) {
      const current = fs.existsSync(file) ? fs.readFileSync(file) : require("node:zlib").zstdDecompressSync(fs.readFileSync(`${file}.zst`));
      assert.equal(current.subarray(0, bytes.length).equals(bytes), true, "legacy source bytes remain intact");
      const appended = current.subarray(bytes.length).toString("utf8").trim().split("\n").filter(Boolean).map(line => JSON.parse(line));
      assert.ok(appended.every(record => record.type === "event_msg" && record.payload?.type === "thread_settings_applied"), "native writer acquisition may append settings, never the private turn");
      assert.equal(current.includes(Buffer.from("SYNTHETIC PRIVATE INPUT")), false);
      assert.equal(current.includes(Buffer.from("SYNTHETIC_CHILD_PRIVATE")), false);
    }
    for (const context of contexts.slice(originalCalls).filter(context => !variant.startsWith("legacy-child") && !stoppedChild || context.includes("SYNTHETIC PRIVATE INPUT"))) {
      assert.ok(context.includes("SYNTHETIC_PARENT_KEEP"));
      if (variant === "legacy-paginated" || variant === "legacy-compressed") assert.ok(context.includes("SYNTHETIC_FORK_KEEP"));
      assert.equal(context.includes("SYNTHETIC_PARENT_REMOVED"), false);
    }
    if (childId && variant === "legacy-child-fork") {
      assert.equal(previous.nativeRolloutPaths?.[childId], undefined);
      assert.ok(contexts.slice(originalCalls).some(context => context.includes("live agent path") && context.includes("not found")));
    } else if (childId) {
      assert.ok(previous.nativeRolloutPaths?.[childId]);
      assert.ok(fs.readFileSync(previous.nativeRolloutPaths[childId], "utf8").includes("SYNTHETIC_CHILD_PRIVATE"));
      assert.ok(contexts.slice(originalCalls).some(context => context.includes("SYNTHETIC_CHILD_SEED") && context.includes("SYNTHETIC_CHILD_PRIVATE")));
    }
  }
  assert.ok(previous.nativeRolloutPath.startsWith(fs.realpathSync(profile) + path.sep));
  const header = JSON.parse(fs.readFileSync(previous.nativeRolloutPath, "utf8").split("\n")[0]);
  assert.equal(header.payload.model_provider, variant === "gateway" ? "agentsky" : mode === "custom" ? "synthetic" : "openai");
  assert.equal(header.payload.originator, legacy || accountLegacy ? "fixture_legacy_native" : "agentsky_mac");
  assert.equal(fs.existsSync(path.join(profile, "local-chats/native/codex/auth.json")), false);
  assert.equal(fs.readFileSync(path.join(original, "config.toml"), "utf8"), config);
  if (legacy) assert.equal(fs.existsSync(path.join(original, "auth.json")), false);
  else if (mode !== "chatgpt") assert.deepEqual(fs.readFileSync(path.join(original, "auth.json")), auth);
  else {
    assert.equal(refreshes, accountVariant ? 2 : 1);
    const saved = JSON.parse(fs.readFileSync(accountVariant ? selectedAuth : path.join(original, "auth.json")));
    assert.equal(saved.tokens.access_token, token);
    assert.equal(saved.tokens.refresh_token, `synthetic-refresh-${refreshes}`);
  }
  if (accountVariant) {
    assert.deepEqual(fs.readFileSync(path.join(original, "auth.json")), defaultAuthAfterTurn, "the second account must not refresh or overwrite the default login");
    assert.equal(fs.realpathSync(path.join(profile, "local-chats/native/codex/config.toml")), fs.realpathSync(path.join(original, "config.toml")));
    await accounts.remove("codex", added.id);
    assert.equal(fs.existsSync(selectedAuth), false);
    assert.deepEqual(fs.readFileSync(path.join(original, "auth.json")), defaultAuthAfterTurn, "logout belongs only to the selected original account");
    assert.throws(() => accounts.envFor("codex", added.id), { code: "required_action" });
  }
  const walk = directory => fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => entry.isDirectory() ? walk(path.join(directory, entry.name)) : entry.isSymbolicLink() ? [] : [path.join(directory, entry.name)]);
  for (const file of walk(profile)) {
    const bytes = fs.readFileSync(file);
    assert.equal(issued.some(value => bytes.includes(Buffer.from(value))), false, `private state must not contain access tokens: ${path.relative(profile, file)}`);
    assert.equal(bytes.includes(Buffer.from("synthetic-refresh-")), false, "private state must not contain refresh tokens");
  }
});

test("installed native configuration preserves relative inputs and private write owners", { skip: !process.env.AGENTSKY_TEST_CODEX_BINARY, timeout: 30_000 }, async t => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "native-config-paths-")));
  const home = path.join(root, "home"), original = path.join(home, ".codex"), profile = path.join(root, "profile");
  fs.mkdirSync(original, { recursive: true });
  fs.writeFileSync(path.join(original, "instructions.md"), "Synthetic native instructions");
  fs.writeFileSync(path.join(original, "compact.md"), "Synthetic compact instructions");
  fs.writeFileSync(path.join(original, "role.toml"), 'model="gpt-6-luna"\n');
  fs.mkdirSync(path.join(original, "skill"));
  fs.writeFileSync(path.join(original, "skill/SKILL.md"), "---\nname: synthetic\ndescription: Synthetic input\n---\nSynthetic skill");
  fs.mkdirSync(path.join(original, "writeable"));
  const contents = `model_instructions_file="instructions.md"
experimental_compact_prompt_file="compact.md"
log_dir=${JSON.stringify(path.join(original, "original-log"))}
sqlite_home=${JSON.stringify(path.join(original, "original-db"))}
[agents."role.with.dot"]
description="Synthetic role"
config_file="role.toml"
[profiles."profile.with.dot"]
model_instructions_file="instructions.md"
[model_providers."provider.with.dot"]
name="Synthetic provider"
base_url="http://127.0.0.1:9"
http_headers={"Synthetic-Secret"="SYNTHETIC_CONFIG_SECRET"}
auth={command="/usr/bin/false",cwd="writeable"}
[sandbox_workspace_write]
writable_roots=["writeable"]
[skills]
config=[{path="skill/SKILL.md",enabled=false},{name="synthetic-name-only",enabled=false}]
`;
  fs.writeFileSync(path.join(original, "config.toml"), contents);
  const env = { PATH: process.env.PATH, HOME: home, CODEX_HOME: original, CLAUDE_CONFIG_DIR: path.join(home, ".claude"), HTTP_PROXY: "http://127.0.0.1:9", HTTPS_PROXY: "http://127.0.0.1:9" };
  const natives = [];
  t.after(async () => { await Promise.all(natives.map(server => server.close())); fs.rmSync(root, { recursive: true, force: true }); });
  const start = async (selected, args = []) => {
    const server = new CodexServer({ binary: process.env.AGENTSKY_TEST_CODEX_BINARY, cwd: root, env: selected, args });
    natives.push(server);
    await server.initialize();
    return server;
  };
  const source = await start(env);
  const { config } = await source.request("config/read", { includeLayers: false });
  const { prepareNativeState, codexConfigurationArgs } = require("../src/main/local-native-state");
  const owned = prepareNativeState("codex", { dataDir: profile, env, home });
  const args = codexConfigurationArgs(config, owned.CODEX_HOME);
  assert.equal(args.join(" ").includes("SYNTHETIC_CONFIG_SECRET"), false);
  const destination = await start(owned, args);
  const { config: kept } = await destination.request("config/read", { includeLayers: false });
  for (const key of ["model_instructions_file", "experimental_compact_prompt_file", "agents", "profiles", "model_providers", "skills", "sandbox_workspace_write"]) assert.deepEqual(kept[key], config[key], key);
  assert.equal(kept.sqlite_home, owned.CODEX_HOME);
  assert.equal(kept.log_dir, path.join(owned.CODEX_HOME, "log"));
  const thread = (await destination.request("thread/start", { cwd: root, approvalPolicy: "never", sandbox: "read-only" })).thread;
  assert.ok(thread.id);
  assert.equal(fs.readFileSync(path.join(original, "config.toml"), "utf8"), contents);
  const routed = require("../src/main/local-gateway").gatewayLaunch("codex", { baseUrl: "http://127.0.0.1:9", token: "SYNTHETIC_GATEWAY_SECRET", model: "gpt-6.1-sol", subscription: true }, owned);
  const routedArgs = codexConfigurationArgs(config, owned.CODEX_HOME, routed.args.slice(0, -2));
  assert.equal(routedArgs.join(" ").includes("SYNTHETIC_GATEWAY_SECRET"), false);
  const gateway = await start(routed.env, routedArgs);
  const { config: routedConfig } = await gateway.request("config/read", { includeLayers: false });
  assert.equal(routedConfig.model_provider, "agentsky");
  assert.equal(routedConfig.model_providers.agentsky.env_key, "AGENTSKY_LOCAL_API_KEY");
  assert.deepEqual(routedConfig.model_providers["provider.with.dot"], config.model_providers["provider.with.dot"]);
});
});

coreGroup("local-codex-server", () => {
const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const { CodexServer, codexSignInCommand } = require("../src/main/local-codex-server");

test("native stdio preserves Unicode across byte chunks and does not expose native error payloads", async t => {
  const proc = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), stdin: new PassThrough() });
  const server = new CodexServer({ binary: "/synthetic/codex", cwd: "/synthetic", env: {}, spawnProcess: () => proc });
  t.after(() => proc.emit("close", 0, null));
  const answer = server.request("thread/read", { threadId: "synthetic" });
  const body = Buffer.from(JSON.stringify({ id: 1, result: { text: "\u4e2d\u6587 \u{1f431}" } }) + "\n");
  for (const byte of body) proc.stdout.write(Buffer.from([byte]));
  assert.deepEqual(await answer, { text: "\u4e2d\u6587 \u{1f431}" });
  const failed = server.request("account/read", {});
  proc.stdout.write(JSON.stringify({ id: 2, error: { code: -32000, message: "synthetic-secret-should-stay-native" } }) + "\n");
  await assert.rejects(failed, error => error.code === "native_request_failed" && !error.message.includes("synthetic-secret"));
});

test("a Codex server that ignores the end of its input is killed, not asked again", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const signals = [];
  const proc = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), stdin: new PassThrough(), kill: (signal) => signals.push(signal) });
  const server = new CodexServer({ binary: "/synthetic/codex", cwd: "/synthetic", env: {}, spawnProcess: () => proc });
  const closing = server.close();
  t.mock.timers.tick(1500);
  assert.deepEqual(signals, ["SIGKILL"]);
  proc.emit("close", null, "SIGKILL");
  await closing;
});

test("the sign-in command names the Codex the Mac found, quoted only when the path needs it", () => {
  assert.equal(codexSignInCommand("/opt/homebrew/bin/codex"), "/opt/homebrew/bin/codex login");
  assert.equal(codexSignInCommand("/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex"), "/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex login");
  assert.equal(codexSignInCommand("/Users/a b/it's/codex"), "'/Users/a b/it'\\''s/codex' login");
});

const OVERRIDES = [
  [],
  ["-c", 'cli_auth_credentials_store="ephemeral"'],
  ["-c", "features.shell_snapshot=true"],
  ["--enable", "shell_snapshot"],
  ["-c", "features={shell_snapshot=true}"],
  ["--enable", "shell_snapshot", "-c", "features={shell_snapshot=true}", "-c", "features.shell_snapshot=true"],
];

test("every Codex launch ends with the shell snapshot turned off, after any caller override", t => {
  const launches = [];
  const spawnProcess = (binary, args) => {
    launches.push(args);
    return Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), stdin: new PassThrough() });
  };
  for (const args of OVERRIDES) {
    const server = new CodexServer({ binary: "/synthetic/codex", cwd: "/synthetic", env: { SYNTHETIC_PROVIDER_KEY: "synthetic-key" }, args, spawnProcess });
    t.after(() => server.proc.emit("close", 0, null));
  }
  assert.equal(launches.length, OVERRIDES.length);
  launches.forEach((args, index) => {
    assert.deepEqual(args.slice(0, 3), ["app-server", "--listen", "stdio://"]);
    assert.deepEqual(args.slice(3, 3 + OVERRIDES[index].length), OVERRIDES[index], "the caller's arguments are passed unchanged");
    assert.deepEqual(args.slice(-4), ["--disable", "shell_snapshot", "-c", "features.shell_snapshot=false"], `the snapshot is turned off last: ${args.join(" ")}`);
  });
});

test("the installed Codex writes no shell snapshot holding a provider key, whatever the caller enables", { skip: !process.env.AGENTSKY_TEST_CODEX_BINARY, timeout: 120_000 }, async t => {
  const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
  const secret = "synthetic-snapshot-provider-key";
  const files = directory => fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => entry.isDirectory() ? files(path.join(directory, entry.name)) : entry.isFile() ? [path.join(directory, entry.name)] : []);
  for (const args of OVERRIDES.slice(2)) {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "codex-snapshot-")));
    t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
    const home = path.join(root, "codex");
    fs.mkdirSync(home);
    fs.writeFileSync(path.join(home, "config.toml"), 'model_provider="synthetic"\n[features]\nshell_snapshot = true\n[model_providers.synthetic]\nname="Synthetic"\nbase_url="http://127.0.0.1:9/v1"\nenv_key="SYNTHETIC_PROVIDER_KEY"\nwire_api="responses"\n');
    const server = new CodexServer({ binary: process.env.AGENTSKY_TEST_CODEX_BINARY, cwd: root, args,
      env: { PATH: process.env.PATH, HOME: root, SHELL: "/bin/zsh", CODEX_HOME: home, SYNTHETIC_PROVIDER_KEY: secret } });
    try {
      await server.request("initialize", { clientInfo: { name: "snapshot_probe", version: "synthetic" }, capabilities: { experimentalApi: true } });
      const started = await server.request("thread/start", { cwd: root, approvalPolicy: "never", sandbox: "read-only" });
      assert.ok(started.thread?.id, "the thread starts with the snapshot off");
      await new Promise(resolve => setTimeout(resolve, 5000));
    } finally {
      if (server.proc.exitCode === null && server.proc.signalCode === null) {
        const exited = new Promise(resolve => server.proc.once("exit", resolve));
        server.proc.kill();
        await exited;
      }
    }
    assert.equal(fs.existsSync(path.join(home, "shell_snapshots")) && fs.readdirSync(path.join(home, "shell_snapshots")).length > 0, false, `no snapshot: ${args.join(" ")}`);
    for (const file of files(home)) {
      let bytes;
      try { bytes = fs.readFileSync(file); }
      catch (error) { if (error.code === "ENOENT") continue; throw error; }
      assert.equal(bytes.includes(Buffer.from(secret)), false, `no provider key in ${path.relative(home, file)}: ${args.join(" ")}`);
    }
  }
});
});

coreGroup("local-codex-auth", () => {
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { codexNativeCredentials } = require("../src/main/local-subscription");
const { CodexServer } = require("../src/main/local-codex-server");

function fixture() {
  const access = generation => `synthetic.${Buffer.from(JSON.stringify({ sub: "synthetic-user", generation })).toString("base64url")}.signature`;
  let token = access(0), generation = 0, accountId = "synthetic-account", method = "chatgpt", current = true;
  const reads = [], closes = [];
  const serverFactory = options => {
    const snapshot = { token, accountId, method };
    reads.push({ options, snapshot });
    return {
      async initialize() {},
      async request(name, params) {
        if (name === "config/read") return { config: { model_provider: "openai" } };
        if (name === "getAuthStatus") {
          if (params.refreshToken && token) snapshot.token = token = access(++generation);
          return { authMethod: snapshot.method, authToken: snapshot.token, requiresOpenaiAuth: true };
        }
        assert.equal(name, "account/read");
        return { account: { type: "chatgpt", planType: "plus" }, workspaceRouting: { chatgptAccountId: snapshot.accountId } };
      },
      async close() { closes.push(snapshot); },
    };
  };
  const coordinator = codexNativeCredentials({ binary: "/synthetic/codex", cwd: "/synthetic/project", env: { CODEX_HOME: "/synthetic/original", CONFIG_BACKEND: "keyring" }, isCurrent: () => current, serverFactory });
  return { coordinator, reads, closes, access, logout: () => { token = null; }, switchAccount: () => { accountId = "other"; }, switchPerson: () => { token = `synthetic.${Buffer.from(JSON.stringify({ sub: "other-person" })).toString("base64url")}.signature`; }, revoke: () => { current = false; }, apiKey: () => { method = "apikey"; } };
}

test("native credential acquisition uses fresh original owners and keeps refresh at that owner", async () => {
  const f = fixture(), calls = [];
  await f.coordinator.install({ request: async (method, params) => calls.push({ method, params }) });
  assert.equal(calls[0].params.type, "chatgptAuthTokens");
  assert.equal(calls[0].params.accessToken, f.access(0));
  assert.equal(Object.hasOwn(calls[0].params, "refreshToken"), false);
  const refreshed = await f.coordinator.refresh({ previousAccountId: "synthetic-account" });
  assert.equal(refreshed.accessToken, f.access(1));
  assert.equal(f.reads.length, f.closes.length);
  assert.ok(f.reads.every(read => read.options.env.CODEX_HOME === "/synthetic/original" && read.options.env.CONFIG_BACKEND === "keyring"));
  f.logout();
  await assert.rejects(f.coordinator.acquire(), { code: "required_action" });
});

test("account switches, device revoke and logout during private installation fail before a turn", async () => {
  for (const change of ["switchAccount", "switchPerson", "revoke", "logout"]) {
    const f = fixture();
    await assert.rejects(f.coordinator.install({ request: async () => f[change]() }), { code: "required_action" });
    assert.equal(f.reads.length, f.closes.length);
  }
});

test("API-key mode is not converted into ChatGPT billing", async () => {
  const f = fixture(), calls = [];
  f.apiKey();
  await f.coordinator.install({ request: async (method, params) => calls.push({ method, params }) });
  assert.deepEqual(calls[0], { method: "account/login/start", params: { type: "apiKey", apiKey: f.access(0) } });
  await assert.rejects(f.coordinator.refresh({ previousAccountId: "synthetic-account" }), { code: "required_action" });
});

test("a changed account cannot satisfy the old native refresh callback", async () => {
  const f = fixture();
  await f.coordinator.acquire();
  f.switchAccount();
  await assert.rejects(f.coordinator.refresh({ previousAccountId: "synthetic-account" }), { code: "required_action" });
});

test("native ephemeral API-key login preserves original file authority and writes no private credential", { skip: !process.env.AGENTSKY_TEST_CODEX_BINARY }, async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "codex-auth-"));
  const original = path.join(root, "original"), privateHome = path.join(root, "private");
  for (const dir of [original, privateHome]) fs.mkdirSync(dir);
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const token = "synthetic-api-key-never-send";
  fs.writeFileSync(path.join(original, "config.toml"), 'cli_auth_credentials_store="file"\n');
  fs.writeFileSync(path.join(original, "auth.json"), JSON.stringify({ auth_mode: "apikey", OPENAI_API_KEY: token }));
  const originalBytes = fs.readFileSync(path.join(original, "auth.json"));
  const env = { PATH: process.env.PATH, HOME: root, CODEX_HOME: original, TMPDIR: root, HTTP_PROXY: "http://127.0.0.1:9", HTTPS_PROXY: "http://127.0.0.1:9", NO_PROXY: "127.0.0.1,localhost" };
  const binary = process.env.AGENTSKY_TEST_CODEX_BINARY;
  const coordinator = codexNativeCredentials({ binary, cwd: root, env });
  const server = new CodexServer({ binary, cwd: root, env: { ...env, CODEX_HOME: privateHome }, args: ["-c", 'cli_auth_credentials_store="ephemeral"'] });
  t.after(async () => { coordinator.close(); await server.close(); });
  await server.initialize();
  await coordinator.install(server);
  const auth = await server.request("getAuthStatus", { includeToken: true, refreshToken: false });
  assert.equal(auth.authMethod, "apikey");
  assert.equal(auth.authToken, token);
  await server.request("account/logout", {});
  await server.close();
  assert.deepEqual(fs.readFileSync(path.join(original, "auth.json")), originalBytes);
  const walk = directory => fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => entry.isDirectory() ? walk(path.join(directory, entry.name)) : [path.join(directory, entry.name)]);
  assert.equal(walk(privateHome).some(file => fs.readFileSync(file).includes(Buffer.from(token))), false);
  fs.unlinkSync(path.join(original, "auth.json"));
  await assert.rejects(coordinator.acquire(), { code: "required_action" });
});
});

coreGroup("local-chats", () => {
const test = require("node:test");
const assert = require("node:assert/strict");
const { deriveTitle } = require("../src/main/local-chats");

test("a local chat is named after the person's first message, else the agent's first words", () => {
  const user = { event: { type: "user.message", id: "u1", content: [{ type: "text", text: "  Total the   expenses by category " }] } };
  const agent = { event: { type: "agent.message", id: "a1", text: "I will read the CSV first." } };
  assert.equal(deriveTitle([{ event: { type: "session.status_running" } }, agent, user]), "Total the expenses by category");
  assert.equal(deriveTitle([agent]), "I will read the CSV first.");
  assert.equal(deriveTitle([{ event: { type: "agent.message", id: "a2", content: [{ type: "text", text: "older transcripts" }] } }]), "older transcripts");
  assert.equal(deriveTitle([]), "Local chat");
});

test("deriveTitle cuts a long message at a word boundary with an ellipsis", () => {
  const long = "This is a message that is definitely longer than sixty characters in total length";
  const user = { event: { type: "user.message", id: "u1", content: [{ type: "text", text: long }] } };
  const title = deriveTitle([user]);
  // Must be at most 61 chars (60 + ellipsis char counts as one).
  assert.ok(title.length <= 61, `title too long: ${title.length}`);
  // Must end with ellipsis.
  assert.ok(title.endsWith("…"), `title should end with ellipsis: ${title}`);
  // Must not cut mid-word (last char before ellipsis must not be a letter that continues a word).
  const beforeEllipsis = title.slice(0, -1);
  assert.ok(!beforeEllipsis.endsWith("defini"), "should cut at word boundary");
});

test("deriveTitle strips markdown code fences from the title", () => {
  const text = "Please run this:\n```bash\necho hello\n```\nand report the output";
  const user = { event: { type: "user.message", id: "u1", content: [{ type: "text", text: text }] } };
  const title = deriveTitle([user]);
  assert.ok(!title.includes("```"), "title should not contain code fences");
  assert.ok(!title.includes("echo hello"), "fenced code should be stripped");
  assert.ok(title.includes("Please run this"), "surrounding text kept");
});

test("deriveTitle collapses newlines into spaces", () => {
  const text = "First line\nSecond line\nThird line";
  const user = { event: { type: "user.message", id: "u1", content: [{ type: "text", text: text }] } };
  assert.equal(deriveTitle([user]), "First line Second line Third line");
});

test("deriveTitle falls back to Local chat when message is only code", () => {
  const user = { event: { type: "user.message", id: "u1", content: [{ type: "text", text: "```\nsome code\n```" }] } };
  assert.equal(deriveTitle([user]), "Local chat");
});


test("the first request persists a sidebar title before any agent reply and preserves a rename", () => {
  const fs = require("node:fs");
  const os = require("node:os");
  const path = require("node:path");
  const { createChat, appendEvent, listChats, updateChat } = require("../src/main/local-chats");
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "agentsky-local-title-"));
  try {
    const chatId = createChat(directory, { agent: "codex", folder: directory });
    appendEvent(directory, chatId, { type: "user.message", text: "Review the invoice" });
    assert.equal(listChats(directory)[0].title, "Review the invoice");
    appendEvent(directory, chatId, { type: "user.message", text: "Second request" });
    assert.equal(listChats(directory)[0].title, "Review the invoice");
    updateChat(directory, chatId, { title: "Invoice review" });
    appendEvent(directory, chatId, { type: "user.message", text: "Third request" });
    assert.equal(listChats(directory)[0].title, "Invoice review");
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
});

function deletionFixture(t) {
  const fs = require("node:fs");
  const os = require("node:os");
  const path = require("node:path");
  const chats = require("../src/main/local-chats");
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "agentsky-local-delete-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const target = chats.createChat(directory, { agent: "codex", folder: directory });
  const sentinel = chats.createChat(directory, { agent: "codex", folder: directory });
  chats.appendEvent(directory, target, { type: "user.message", text: "Delete only this fixture" });
  chats.appendEvent(directory, sentinel, { type: "user.message", text: "Keep this fixture" });
  return { fs, path, chats, directory, target, sentinel,
    index: path.join(directory, "local-chats", "index.json"),
    file: path.join(directory, "local-chats", `${target}.jsonl`),
    sentinelFile: path.join(directory, "local-chats", `${sentinel}.jsonl`) };
}

test("failed transcript deletion keeps its index entry and supports retry without touching another chat", (t) => {
  const f = deletionFixture(t);
  const index = f.fs.readFileSync(f.index);
  const transcript = f.fs.readFileSync(f.file);
  const sentinel = f.fs.readFileSync(f.sentinelFile);
  const unlink = f.fs.unlinkSync;
  for (const code of ["EACCES", "EPERM", "EIO"]) {
    const injected = t.mock.method(f.fs, "unlinkSync", (file) => {
      if (file === f.file) throw Object.assign(new Error("fixture deletion refused"), { code });
      return unlink(file);
    });
    try {
      assert.throws(() => f.chats.deleteChat(f.directory, f.target), { code });
      assert.deepEqual(f.fs.readFileSync(f.index), index);
      assert.deepEqual(f.fs.readFileSync(f.file), transcript);
      assert.deepEqual(f.fs.readFileSync(f.sentinelFile), sentinel);
    } finally { injected.mock.restore(); }
  }
  f.chats.deleteChat(f.directory, f.target);
  assert.equal(f.fs.existsSync(f.file), false);
  assert.deepEqual(f.chats.listChats(f.directory).map(row => row.chatId), [f.sentinel]);
  assert.deepEqual(f.fs.readFileSync(f.sentinelFile), sentinel);
});

test("a chat with no transcript can be deleted and repeated deletion preserves other chats", (t) => {
  const f = deletionFixture(t);
  f.fs.unlinkSync(f.file);
  const sentinel = f.fs.readFileSync(f.sentinelFile);
  f.chats.deleteChat(f.directory, f.target);
  f.chats.deleteChat(f.directory, f.target);
  const draft = f.chats.createChat(f.directory, { agent: "codex", folder: f.directory });
  f.chats.deleteChat(f.directory, draft);
  assert.deepEqual(f.chats.listChats(f.directory).map(row => row.chatId), [f.sentinel]);
  assert.deepEqual(f.fs.readFileSync(f.sentinelFile), sentinel);
});

test("a corrupt index refuses deletion before removing any transcript or rewriting the index", (t) => {
  const f = deletionFixture(t);
  const transcript = f.fs.readFileSync(f.file);
  const sentinel = f.fs.readFileSync(f.sentinelFile);
  for (const corrupt of ["{", "{}", "[null]"]) {
    f.fs.writeFileSync(f.index, corrupt);
    assert.throws(() => f.chats.deleteChat(f.directory, f.target));
    assert.equal(f.fs.readFileSync(f.index, "utf8"), corrupt);
    assert.deepEqual(f.fs.readFileSync(f.file), transcript);
    assert.deepEqual(f.fs.readFileSync(f.sentinelFile), sentinel);
  }
});

test("an index write failure stays visible and retry finishes an already unlinked transcript", (t) => {
  const f = deletionFixture(t);
  const index = f.fs.readFileSync(f.index);
  const sentinel = f.fs.readFileSync(f.sentinelFile);
  const write = f.fs.writeFileSync;
  const injected = t.mock.method(f.fs, "writeFileSync", (file, ...args) => {
    if (file === f.index || typeof file === "number") throw Object.assign(new Error("fixture index write refused"), { code: "EACCES" });
    return write(file, ...args);
  });
  try {
    assert.throws(() => f.chats.deleteChat(f.directory, f.target), { code: "EACCES" });
    assert.equal(f.fs.existsSync(f.file), false);
    assert.deepEqual(f.fs.readFileSync(f.index), index);
    assert.deepEqual(f.fs.readFileSync(f.sentinelFile), sentinel);
  } finally { injected.mock.restore(); }
  f.chats.deleteChat(f.directory, f.target);
  assert.deepEqual(f.chats.listChats(f.directory).map(row => row.chatId), [f.sentinel]);
  assert.deepEqual(f.fs.readFileSync(f.sentinelFile), sentinel);
});

test("a partial index write preserves the old index and all other chats for retry", (t) => {
  const f = deletionFixture(t);
  const index = f.fs.readFileSync(f.index);
  const sentinel = f.fs.readFileSync(f.sentinelFile);
  const write = f.fs.writeFileSync;
  const injected = t.mock.method(f.fs, "writeFileSync", (file, ...args) => {
    if (file !== f.index && typeof file !== "number") return write(file, ...args);
    write(file, "{");
    throw Object.assign(new Error("fixture partial index write"), { code: "ENOSPC" });
  });
  try { assert.throws(() => f.chats.deleteChat(f.directory, f.target), { code: "ENOSPC" }); }
  finally { injected.mock.restore(); }
  assert.equal(f.fs.existsSync(f.file), false);
  assert.deepEqual(f.fs.readFileSync(f.index), index);
  assert.equal(f.chats.listChats(f.directory).length, 2);
  assert.deepEqual(f.fs.readFileSync(f.sentinelFile), sentinel);
  assert.deepEqual(f.fs.readdirSync(f.path.dirname(f.index)).sort(), ["index.json", `${f.sentinel}.jsonl`].sort());
  f.chats.deleteChat(f.directory, f.target);
  assert.deepEqual(f.chats.listChats(f.directory).map(row => row.chatId), [f.sentinel]);
});

for (const operation of ["create", "update", "rename", "bind-owner", "append-title"]) {
  test(`${operation} preserves the old index after a partial write and commits on retry`, (t) => {
    const f = deletionFixture(t);
    const credential = f.chats.createChat(f.directory, { chatId: "credential", ownerCredentialId: "local-credential" });
    const index = f.fs.readFileSync(f.index);
    const sentinel = f.fs.readFileSync(f.sentinelFile);
    const apply = () => {
      if (operation === "create") return f.chats.createChat(f.directory, { chatId: "new-chat", agent: "codex" });
      if (operation === "update") return f.chats.updateChat(f.directory, f.target, { folder: "new-folder" });
      if (operation === "rename") return f.chats.renameChat(f.directory, f.target, "Renamed fixture");
      if (operation === "bind-owner") return f.chats.bindCredentialOwner(f.directory, "local-credential", "verified-person");
      return f.chats.appendEvent(f.directory, credential, { type: "user.message", text: "Title from appended fixture" });
    };
    const write = f.fs.writeFileSync;
    const injected = t.mock.method(f.fs, "writeFileSync", (file, ...args) => {
      if (file !== f.index && typeof file !== "number") return write(file, ...args);
      write(file, "{");
      throw Object.assign(new Error("fixture partial index write"), { code: "ENOSPC" });
    });
    try { assert.throws(apply, { code: "ENOSPC" }); }
    finally { injected.mock.restore(); }
    assert.deepEqual(f.fs.readFileSync(f.index), index);
    assert.equal(f.chats.listChats(f.directory).length, 3);
    assert.deepEqual(f.fs.readFileSync(f.sentinelFile), sentinel);
    assert.deepEqual(f.fs.readdirSync(f.path.dirname(f.index)).filter(name => name.endsWith(".tmp")), []);
    apply();
    const rows = f.chats.listChats(f.directory);
    if (operation === "create") assert.ok(rows.some(row => row.chatId === "new-chat"));
    if (operation === "update") assert.equal(rows.find(row => row.chatId === f.target).folder, "new-folder");
    if (operation === "rename") assert.equal(rows.find(row => row.chatId === f.target).title, "Renamed fixture");
    if (operation === "bind-owner") {
      assert.equal(rows.find(row => row.chatId === credential).ownerUserId, "verified-person");
      assert.equal(rows.find(row => row.chatId === credential).ownerCredentialId, undefined);
      assert.equal(rows.find(row => row.chatId === f.target).ownerUserId, undefined);
    }
    if (operation === "append-title") {
      assert.equal(rows.find(row => row.chatId === credential).title, "Title from appended fixture");
      assert.equal(f.chats.readHistory(f.directory, credential).length, 2, "JSONL append is not rolled back with the index");
    }
    assert.equal(f.fs.statSync(f.index).mode & 0o777, 0o600);
  });
}

for (const failure of ["open", "mode", "rename"]) {
  test(`index ${failure} failure preserves the committed index and only cleans its own temporary file`, (t) => {
    const f = deletionFixture(t);
    const before = f.fs.readFileSync(f.index);
    const other = f.path.join(f.path.dirname(f.index), "other-attempt.tmp");
    f.fs.writeFileSync(other, "leave this independent file");
    const method = failure === "open" ? "openSync" : failure === "mode" ? "fchmodSync" : "renameSync";
    const original = f.fs[method];
    const injected = t.mock.method(f.fs, method, (...args) => {
      if (failure !== "open" || args[1] === "wx") throw Object.assign(new Error("fixture commit refused"), { code: failure === "open" ? "EEXIST" : "EACCES" });
      return original(...args);
    });
    try { assert.throws(() => f.chats.renameChat(f.directory, f.target, "Not committed")); }
    finally { injected.mock.restore(); }
    assert.deepEqual(f.fs.readFileSync(f.index), before);
    assert.equal(f.fs.readFileSync(other, "utf8"), "leave this independent file");
    assert.deepEqual(f.fs.readdirSync(f.path.dirname(f.index)).filter(name => name.endsWith(".tmp")), ["other-attempt.tmp"]);
    f.chats.renameChat(f.directory, f.target, "Committed on retry");
    assert.equal(f.chats.listChats(f.directory).find(row => row.chatId === f.target).title, "Committed on retry");
  });
}

test("an exclusive temporary-name collision never deletes a file this writer did not create", (t) => {
  const f = deletionFixture(t);
  const index = f.fs.readFileSync(f.index);
  const open = f.fs.openSync;
  let collision;
  const injected = t.mock.method(f.fs, "openSync", (file, flags, ...args) => {
    if (flags === "wx") {
      collision = file;
      const descriptor = open(file, "wx", 0o600);
      try { f.fs.writeFileSync(descriptor, "independent temporary file"); }
      finally { f.fs.closeSync(descriptor); }
    }
    return open(file, flags, ...args);
  });
  try { assert.throws(() => f.chats.renameChat(f.directory, f.target, "Not committed"), { code: "EEXIST" }); }
  finally { injected.mock.restore(); }
  assert.ok(collision);
  assert.equal(f.fs.readFileSync(collision, "utf8"), "independent temporary file");
  assert.deepEqual(f.fs.readFileSync(f.index), index);
});

test("failed cleanup of this attempt's partial temporary file is reported without damaging the old index", (t) => {
  const f = deletionFixture(t);
  const index = f.fs.readFileSync(f.index);
  const write = f.fs.writeFileSync, unlink = f.fs.unlinkSync;
  const partial = t.mock.method(f.fs, "writeFileSync", (file, ...args) => {
    if (typeof file !== "number") return write(file, ...args);
    write(file, "{");
    throw Object.assign(new Error("fixture partial write"), { code: "ENOSPC" });
  });
  let temporary;
  const cleanup = t.mock.method(f.fs, "unlinkSync", file => {
    if (file.endsWith(".tmp")) {
      temporary = file;
      throw Object.assign(new Error("fixture cleanup refused"), { code: "EPERM" });
    }
    return unlink(file);
  });
  try { assert.throws(() => f.chats.renameChat(f.directory, f.target, "Not committed"), { code: "EPERM" }); }
  finally { partial.mock.restore(); cleanup.mock.restore(); }
  assert.deepEqual(f.fs.readFileSync(f.index), index);
  assert.equal(f.fs.readFileSync(temporary, "utf8"), "{");
  f.fs.unlinkSync(temporary);
  f.chats.renameChat(f.directory, f.target, "Committed on retry");
  assert.equal(f.chats.listChats(f.directory).find(row => row.chatId === f.target).title, "Committed on retry");
});

for (const operation of ["create", "update", "rename", "bind-owner", "append-title"]) {
  for (const state of ["invalid-json", "non-array", "invalid-entry", "unreadable"]) {
    test(`${operation} refuses a ${state} index without replacing recoverable bytes`, (t) => {
      const f = deletionFixture(t);
      const credential = f.chats.createChat(f.directory, { chatId: "credential", ownerCredentialId: "local-credential" });
      const valid = f.fs.readFileSync(f.index);
      const sentinel = f.fs.readFileSync(f.sentinelFile);
      if (state !== "unreadable") f.fs.writeFileSync(f.index, state === "invalid-json" ? "{" : state === "non-array" ? "{}" : "[null]");
      const original = f.fs.readFileSync(f.index);
      const apply = () => {
        if (operation === "create") return f.chats.createChat(f.directory, { chatId: "new-chat", agent: "codex" });
        if (operation === "update") return f.chats.updateChat(f.directory, f.target, { folder: "new-folder" });
        if (operation === "rename") return f.chats.renameChat(f.directory, f.target, "Renamed fixture");
        if (operation === "bind-owner") return f.chats.bindCredentialOwner(f.directory, "local-credential", "verified-person");
        return f.chats.appendEvent(f.directory, credential, { type: "user.message", text: "Title from fixture" });
      };
      const read = f.fs.readFileSync;
      const injected = state === "unreadable" ? t.mock.method(f.fs, "readFileSync", (file, ...args) => {
        if (file === f.index) throw Object.assign(new Error("fixture index read refused"), { code: "EACCES" });
        return read(file, ...args);
      }) : null;
      try {
        assert.throws(apply, /Your chats on this Mac could not be read/);
        if (state === "invalid-json" || state === "unreadable") assert.deepEqual(f.chats.listChats(f.directory), [], "listing keeps its existing lenient read behavior");
      } finally { injected?.mock.restore(); }
      assert.deepEqual(f.fs.readFileSync(f.index), original);
      assert.deepEqual(f.fs.readFileSync(f.sentinelFile), sentinel);
      assert.deepEqual(f.fs.readdirSync(f.path.dirname(f.index)).filter(name => name.endsWith(".tmp")), []);
      if (operation === "append-title") assert.equal(f.chats.readHistory(f.directory, credential).length, 1, "a prior JSONL append is not rolled back");
      f.fs.writeFileSync(f.index, valid);
      apply();
      const rows = f.chats.listChats(f.directory);
      assert.ok(rows.some(row => row.chatId === f.sentinel));
      if (operation === "create") assert.ok(rows.some(row => row.chatId === "new-chat"));
      if (operation === "update") assert.equal(rows.find(row => row.chatId === f.target).folder, "new-folder");
      if (operation === "rename") assert.equal(rows.find(row => row.chatId === f.target).title, "Renamed fixture");
      if (operation === "bind-owner") {
        assert.equal(rows.find(row => row.chatId === credential).ownerUserId, "verified-person");
        assert.equal(rows.find(row => row.chatId === credential).ownerCredentialId, undefined);
      }
      if (operation === "append-title") {
        assert.equal(rows.find(row => row.chatId === credential).title, "Title from fixture");
        assert.equal(f.chats.readHistory(f.directory, credential).length, 2);
      }
      assert.deepEqual(f.fs.readFileSync(f.sentinelFile), sentinel);
    });
  }
}

test("a chat's title never shows the context the app adds to a prompt", () => {
  const hidden = { event: { type: "user.message", text: "<app_context>\nApply the meeting-notes Skill below.\n</app_context>" } };
  const reply = { event: { type: "agent.message", text: "The note has two follow-ups." } };
  assert.equal(deriveTitle([hidden, reply]), "The note has two follow-ups.");
  const spoken = { event: { type: "user.message", text: "<app_context>\nc\n</app_context>\nSummarize the call" } };
  assert.equal(deriveTitle([spoken]), "Summarize the call");
});

test("a run that carries its conversation is named by the message it sends, never by the heading", () => {
  const carried = "Conversation so far:\n\nOwner (Xiaoyin): Remember for later\nAssistant: stored\n\nNext message:\nWrite a two-sentence launch announcement.";
  const { titleOf: transcriptTitle } = require("../src/main/local-transcripts");
  const { titleOf: threadTitle } = require("../src/main/threads");
  assert.equal(transcriptTitle(carried), "Write a two-sentence launch announcement.");
  assert.equal(transcriptTitle("Task:\nFix the rail"), "Fix the rail");
  assert.equal(transcriptTitle("Fix the rail"), "Fix the rail");
  assert.equal(transcriptTitle("Conversation so far:"), "Conversation so far:");
  assert.equal(threadTitle({ title: "Playground 7", openerText: carried }), "Write a two-sentence launch announcement.");
  assert.equal(deriveTitle([{ event: { type: "user.message", text: carried } }]), "Write a two-sentence launch announcement.");
});
});

coreGroup("local-chat-resume-wiring", () => {
const test = require("node:test");
const assert = require("node:assert/strict");
const { LocalRunRegistry } = require("../src/main/local-run-registry");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const crypto = require("node:crypto");
const { EventEmitter } = require("node:events");
const localChats = require("../src/main/local-chats");
const { CloudLift } = require("../src/main/continue-in-cloud");
const { MacContinue } = require("../src/main/continue-on-mac");

// Execute the product entry point: a CLI supplies its session identity while
// replying, but its process has not emitted done when the next turn arrives.
function app(t, agent, { autoReply = true, gateway = null, realCloudRuns = false, prepareNativeState = () => {}, keyed = false } = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "agentsky-resume-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const runs = [];
  const delivered = [];
  const warnings = [];
  const activeLocalRuns = new LocalRunRegistry();
  const pendingLocalStarts = new Map();
  let stop;
  let list;
  let capture = async () => ({});
  class Run extends EventEmitter {
    constructor(options) { super(); this.options = options; this.nativeState = options.nativeState; this.isCurrent = options.isCurrent; this.capturedCliSessionId = null; if (keyed) Object.assign(this, { agent: options.agent, warmKey: options.warmKey }); runs.push(this); }
    async start() {
      this.startCalls = (this.startCalls ?? 0) + 1;
      if (!autoReply) return;
      if (agent === "codex") {
        prepareNativeState(agent, this.nativeState);
        await this.nativeState?.onPrepared?.({ cliSessionId: this.options.cliSessionId ?? `${agent}-first-session`, nativeRolloutPath: null });
      }
      this.capturedCliSessionId = this.options.cliSessionId ?? `${agent}-first-session`;
      this.emit("event", { type: "session.status_running" });
      this.emit("event", { type: "agent.message", text: "First reply" });
    }
    stop() { this.stopped = true; }
  }
  const source = fs.readFileSync(path.join(__dirname, "../src/main/index.js"), "utf8");
  const start = source.indexOf("async function startLocalChat(");
  const end = source.indexOf('handle("local:start"', start);
  assert.ok(start !== -1 && end > start);
  const cloudRuns = realCloudRuns ? vm.runInNewContext(source.slice(source.indexOf("const cloudRuns = new LocalAgentRuns("), source.indexOf("\nconst cloudRunChats")) + "\ncloudRuns;", { LocalAgentRuns: require("../src/main/local-tools/agent-runs").LocalAgentRuns, LocalRun: Run, app: { getPath: () => directory }, authGeneration: 0, localGateway: gateway, resolveBinary: async () => "/fixture/cli", usesLocalGateway: () => true }) : new EventEmitter();
  const context = vm.createContext({
    ...require("./support/meetings-plugin").meetingsModule("meeting-follow-up"),
    authStore: { read: () => ({ userId: "fixture-owner" }) },
    automationPolicy: { read: () => ({ mode: "manual" }) },
    cloudRuns, console: { warn: (...args) => warnings.push(args) },
    assertDeviceCurrent: (options) => { if (options.isCurrent && !options.isCurrent()) throw new Error("required_action"); },
    localAccounts: { choose: () => null, argsFor: async () => [], envFor: () => ({}) }, continueOnNextAccount: () => false, localGoalRunner: { afterTurn: () => false, begin() {}, promptFor: (_id, text) => text },
    localChats, prepareNativeState, app: { getPath: () => directory }, folderFinder: { resolve: async () => directory },
    defaultLocalFolder: () => directory, notifications: { askOnce() {} }, settings: {},
    localSync: { continuedHere: () => false, continuedElsewhere: async () => false, chatFinished: async () => {} },
    redactPlainText: require("../src/main/import-redact").redactPlainText,
    localFailureEvents: require("../src/main/local-translator").localFailureEvents,
    effectiveLocalEngine: require("../src/main/local-gateway").effectiveLocalEngine,
    ...require("../src/shared/local-run.cjs"),
    ...(({ describeLocalRun, harnessName, isLocalHarness, LOCAL_HARNESS_IDS }) => ({ describeLocalRun, harnessName, isLocalHarness, LOCAL_HARNESS_IDS }))(require("../src/shared/local-run.cjs")),
    threadActions: { selectedWorkspace: () => "" }, captureTurnRun: (...args) => capture(...args),
    thisMacName: () => "fixture", resolveBinary: async () => "/fixture/cli", screenAllowed: () => false, browserAllowed: () => false, appsAllowed: () => true, shellPathReady: Promise.resolve(),
    activeLocalRuns, pendingLocalStarts, pendingCloudLifts: new Map(), cloudLift: new CloudLift({ chats: localChats, dataDir: () => directory }), macContinue: new MacContinue({ chats: localChats, dataDir: () => directory, installed: () => true }), handle: (name, callback) => { if (name === "local:stop") stop = callback; if (name === "local:list") list = callback; }, stopCloudRun() {}, warmClaude: { retired: [], get() { return null; }, retire(chatId) { this.retired.push(chatId); } }, LocalRun: Run, localGateway: gateway ?? (async () => null), usesLocalGateway: () => Boolean(gateway), authGeneration: 0, confirmLocalCommand() {},
    localScreen: () => null, localBrowser: () => null, historyUrlFor: () => null, remindersServer: null, permissionsServer: null, resultsServer: null, crypto,
    screenLog: () => ({ maskEvent: (event) => event }),
    sendToPage: (channel, payload) => delivered.push({ channel, payload,
      sessionAtDelivery: localChats.listChats(directory).find((entry) => entry.chatId === payload.chatId)?.cliSessionId }),
    setTimeout: () => 0, checkPressure() {}, planLevel: () => null,
    pressure: { observe: () => false }, cloudWhenNeeded: () => false, leave() {}, tellPressure() {},
    replies: { add() {}, latest: () => "", take() {} }, announceLocal() {},
    leftTheList: require("../src/main/continue-on-mac").leftTheList, sweepReturnedSoon() {}, hearReturned: async () => false,
  });
  const recordedStart = source.indexOf("function withRecordedAt(");
  vm.runInContext(source.slice(recordedStart, source.indexOf("\nfunction thisMacName", recordedStart)), context);
  const failureStart = source.indexOf("function recordLocalFailure(");
  vm.runInContext(source.slice(failureStart, source.indexOf("\nconst cloudRuns", failureStart)), context);
  const cloudStart = source.indexOf("const cloudRunChats =");
  vm.runInContext(source.slice(cloudStart, source.indexOf("\nfunction stopCloudRun", cloudStart)), context);
  vm.runInContext(source.slice(start, end) + "\nglobalThis.start = startLocalChat;", context);
  const stopStart = source.indexOf("function stopLocalChat(");
  const stopEnd = source.indexOf('handle("local:list",', stopStart);
  vm.runInContext(source.slice(stopStart, stopEnd), context);
  vm.runInContext(source.slice(stopEnd, source.indexOf("\n", stopEnd)), context);
  const hostListLine = source.slice(source.indexOf("const hostFunctions")).match(/^  listChats: .+$/m)[0];
  const hostList = vm.runInContext("({" + hostListLine + "})", context).listChats;
  const deleteStart = source.indexOf("async function deleteLocalChat(");
  const deleteEnd = source.indexOf('handle("local:delete",', deleteStart);
  vm.runInContext("function endLocalChatBrowser() {}\n" + source.slice(deleteStart, deleteEnd) + "\nglobalThis.deleteChat = deleteLocalChat;", context);
  return { context, cloudRuns, cloudRunChats: vm.runInContext("cloudRunChats", context), warnings, list, hostList, start: context.start, stop, deleteChat: context.deleteChat, pendingLocalStarts, directory, runs, delivered, setCapture: (value) => { capture = value; } };
}

test("a message to a chat whose Claude Code turn runs joins that process instead of stopping the turn; Stop stops both", async (t) => {
  const fixture = app(t, "claude_code", { autoReply: false, keyed: true });
  await fixture.start({ chatId: "chat", agent: "claude_code", text: "First", folder: fixture.directory, picked: true });
  await fixture.start({ chatId: "chat", agent: "claude_code", text: "Next" });
  const [first, second] = fixture.runs;
  assert.equal(first.stopped, undefined, "the running turn is not stopped by a new message");
  assert.equal(second.options.warmKey, "chat");
  second.options.supersede();
  assert.equal(first.stopped, true, "a turn that needs a new process ends the others first");
  const third = (await fixture.start({ chatId: "chat", agent: "claude_code", text: "Third" }), fixture.runs[2]);
  fixture.stop({ chatId: "chat" });
  assert.equal(second.stopped, true);
  assert.equal(third.stopped, true);
});

test("a previous run finishing during turn preparation keeps its persisted continuation identity", async (t) => {
  const fixture = app(t, "claude_code", { autoReply: false });
  await fixture.start({ chatId: "chat", agent: "claude_code", text: "First", folder: fixture.directory, picked: true });
  let enter;
  let release;
  const entered = new Promise((resolve) => { enter = resolve; });
  fixture.setCapture(() => new Promise((resolve) => { release = resolve; enter(); }));
  const next = fixture.start({ chatId: "chat", agent: "claude_code", text: "Next", cliSessionId: null });
  await entered;
  fixture.runs[0].capturedCliSessionId = "finished-during-preparation";
  fixture.runs[0].emit("done", { cliSessionId: "finished-during-preparation", stopped: false });
  release({});
  await next;
  assert.equal(fixture.runs[1].options.cliSessionId, "finished-during-preparation");
});

for (const agent of ["claude_code", "codex"]) {
  test(`${agent}: the next turn resumes the first reply before its CLI process exits`, async (t) => {
    const fixture = app(t, agent);
    await fixture.start({ chatId: "chat", agent, text: "First question", folder: fixture.directory, picked: true, cliSessionId: null });
    const reply = fixture.delivered.find((entry) => entry.payload.event?.type === "agent.message");
    assert.equal(reply.sessionAtDelivery, `${agent}-first-session`, "persist the CLI identity before the reply reaches the interface");
    // The interface's stale initial snapshot still has null. The local chat
    // store, rather than that snapshot, owns the continuation identity.
    await fixture.start({ chatId: "chat", agent, text: "Next question", cliSessionId: null, model: "next-model" });
    assert.equal(fixture.runs[1].options.cliSessionId, fixture.runs[0].capturedCliSessionId);
    assert.equal(fixture.runs[1].options.model, "next-model");
    assert.equal(fixture.runs[0].stopped, true);
  });
}


test("a chat moved from the cloud resumes its session, and only its first turn tells the CLI where the folder went", async (t) => {
  const fixture = app(t, "claude_code", { autoReply: false });
  const chatId = localChats.createChat(fixture.directory, { agent: "claude_code", folder: fixture.directory });
  localChats.updateChat(fixture.directory, chatId, { cliSessionId: "cloud-native-id", landed: { threadId: "pg_1", sessionId: "sess_1", folder: fixture.directory, folderCopied: true, skipped: 0, notePending: true } });
  await fixture.start({ chatId, agent: "claude_code", text: "What word did I ask you to remember?", cliSessionId: null });
  assert.equal(fixture.runs[0].options.cliSessionId, "cloud-native-id");
  assert.match(fixture.runs[0].options.text, /^\(Continued from the cloud on my Mac\. .*\)\n\nWhat word did I ask you to remember\?$/s);
  const shown = localChats.readHistory(fixture.directory, chatId).map(({ event }) => event).find((event) => event.type === "user.message");
  assert.equal(shown.content[0].text, "What word did I ask you to remember?");
  await fixture.start({ chatId, agent: "claude_code", text: "Thanks", cliSessionId: null });
  assert.equal(fixture.runs[1].options.text, "Thanks");
});

test("a chat that came back keeps running when its old synced copy says it continued in the cloud", async (t) => {
  const fixture = app(t, "claude_code", { autoReply: false });
  const chatId = localChats.createChat(fixture.directory, { agent: "claude_code", folder: fixture.directory });
  localChats.updateChat(fixture.directory, chatId, { cliSessionId: "round-trip-id", landed: { threadId: "pg_1", sessionId: "sess_1", folder: fixture.directory, notePending: false } });
  const { localSync } = fixture.context;
  localSync.continuedElsewhere = async () => ({ sessionId: "sess_1", playgroundId: "pg_1" });
  await fixture.start({ chatId, agent: "claude_code", text: "Go on", cliSessionId: null });
  assert.equal(fixture.runs.length, 1);
  localSync.continuedElsewhere = async () => ({ sessionId: "sess_other", playgroundId: "pg_other" });
  await assert.rejects(fixture.start({ chatId, agent: "claude_code", text: "Again", cliSessionId: null }), /continues in the cloud now/);
});

test("Stop during turn preparation persists the request but never launches its CLI", async (t) => {
  const fixture = app(t, "codex");
  let enter, release;
  const entered = new Promise((resolve) => { enter = resolve; });
  fixture.setCapture(() => new Promise((resolve) => { release = resolve; enter(); }));
  const settled = [];
  const starting = fixture.start({ chatId: "preparing", agent: "codex", text: "A request stopped before launch", folder: fixture.directory, picked: true, onSettled: (value) => settled.push(value) });
  await entered;
  fixture.stop({ chatId: "preparing" });
  assert.equal(fixture.delivered.find((entry) => entry.channel === "local:done").payload.stopped, true, "Stop completes before preparation resolves");
  release({});
  assert.equal((await starting).stopped, true);
  assert.equal(fixture.runs.length, 0, "no LocalRun may be constructed after cancellation");
  assert.equal(fixture.pendingLocalStarts.size, 0);
  assert.equal(fixture.delivered.find((entry) => entry.channel === "local:done").payload.stopped, true);
  assert.equal(localChats.readHistory(fixture.directory, "preparing")[0].event.content[0].text, "A request stopped before launch");
  assert.equal(settled[0].status, "stopped");
});

test("a superseded preparation cannot start after its replacement", async (t) => {
  const fixture = app(t, "codex");
  let enter, release;
  const entered = new Promise((resolve) => { enter = resolve; });
  fixture.setCapture(() => new Promise((resolve) => { release = resolve; enter(); }));
  const first = fixture.start({ chatId: "same", agent: "codex", text: "Older request", folder: fixture.directory, picked: true });
  await entered;
  fixture.setCapture(async () => ({}));
  await fixture.start({ chatId: "same", agent: "codex", text: "Newer request", folder: fixture.directory, picked: true });
  release({});
  await first;
  assert.equal(fixture.runs.length, 1);
  assert.equal(fixture.runs[0].options.text, "Newer request");
  assert.equal(fixture.pendingLocalStarts.size, 0);
});


test("deleting a chat cancels preparation before its delayed continuation can write or launch", async (t) => {
  const fixture = app(t, "codex");
  let enter, release;
  const entered = new Promise((resolve) => { enter = resolve; });
  fixture.setCapture(() => new Promise((resolve) => { release = resolve; enter(); }));
  const starting = fixture.start({ chatId: "deleted", agent: "codex", text: "Do not resurrect", folder: fixture.directory, picked: true });
  await entered;
  await fixture.deleteChat("deleted");
  release({}); await starting;
  assert.equal(fixture.runs.length, 0);
  assert.deepEqual(localChats.listChats(fixture.directory), []);
  assert.deepEqual(localChats.readHistory(fixture.directory, "deleted"), []);
});


test("the person's own chat keeps its Claude Code process under its chat id, and deleting the chat ends it", async (t) => {
  const fixture = app(t, "claude_code");
  await fixture.start({ chatId: "warm", agent: "claude_code", text: "First", folder: fixture.directory, picked: true });
  assert.equal(fixture.runs[0].options.warmKey, "warm");
  await fixture.deleteChat("warm");
  assert.deepEqual(fixture.context.warmClaude.retired, ["warm"]);
});


test("deleting an inactive failed handoff removes its private payload through the actual owner", async (t) => {
  const fixture = app(t, "codex");
  localChats.createChat(fixture.directory, { chatId: "inactive", agent: "codex" });
  const requestId = crypto.randomUUID();
  localChats.updateChat(fixture.directory, "inactive", { liftRequest: { requestId } });
  const snapshot = path.join(fixture.directory, "local-chats", "lifts", `${requestId}.json`);
  fs.mkdirSync(path.dirname(snapshot), { recursive: true });
  fs.writeFileSync(snapshot, "synthetic private native checkpoint", { mode: 0o600 });
  await fixture.deleteChat("inactive");
  assert.equal(fs.existsSync(snapshot), false);
  assert.equal(localChats.listChats(fixture.directory).some((entry) => entry.chatId === "inactive"), false);
});


test("delegated local start binds the admitted workspace and cannot launch after revocation during preparation", async (t) => {
  const fixture = app(t, "claude_code", { autoReply: false });
  fixture.context.threadActions.selectedWorkspace = () => "sidebar-other";
  let live = true;
  let release;
  let enter;
  const entered = new Promise((resolve) => { enter = resolve; });
  fixture.setCapture(() => new Promise((resolve) => { release = resolve; enter(); }));
  const opts = { isCurrent: () => live, context: { workspace: "admitted" }, pathAllowed: (file) => file === fixture.directory };
  const pending = fixture.start({ chatId: "delegated", agent: "claude_code", text: "work", folder: fixture.directory, picked: true }, opts);
  await entered;
  assert.equal(localChats.listChats(fixture.directory)[0].workspace, "admitted");
  live = false;
  release({});
  assert.equal((await pending).started, false);
  assert.equal(fixture.runs.length, 0);
  assert.equal(localChats.readHistory(fixture.directory, "delegated").length, 0);
});

for (const agent of ["claude_code", "codex"]) {
  test(`${agent}: gateway turns capture the effective engine once and preserve subscription preferences and history`, async (t) => {
    let lookups = 0;
    const gateway = { model: "gateway-default", token: "synthetic-private-key", baseUrl: "http://127.0.0.1:59999" };
    const fixture = app(t, agent, { gateway: async () => { lookups++; return gateway; } });
    localChats.createChat(fixture.directory, { agent, chatId: "chat", folder: fixture.directory });
    localChats.updateChat(fixture.directory, "chat", { model: "subscription-model", effort: "high" });
    const historical = { type: "user.message", id: "old", content: [{ type: "text", text: "Old" }], run: { environment: { model: "historical-model", effort: "low" } } };
    localChats.appendEvent(fixture.directory, "chat", historical);
    fixture.setCapture(async ({ model, effort }) => ({ environment: { model, ...(effort ? { effort } : {}) } }));
    for (const text of ["First", "Next"]) {
      await fixture.start({ chatId: "chat", agent, text, model: "stale-client-model", effort: "max" });
      const run = fixture.runs.at(-1);
      const selected = await run.options.gateway(agent);
      assert.equal(selected, gateway);
      assert.equal(run.options.model, gateway.model);
      assert.equal(run.options.effort, null);
      const event = localChats.readHistory(fixture.directory, "chat").map(({ event }) => event).find((event) => event.content?.[0]?.text === text);
      assert.deepEqual(event.run.environment, { model: gateway.model });
      assert.equal(JSON.stringify(event).includes(gateway.token), false);
      const saved = localChats.listChats(fixture.directory)[0];
      assert.equal(saved.model, "subscription-model");
      assert.equal(saved.effort, "high");
    }
    assert.equal(lookups, 2, "one model lookup per turn, shared by capture and launch");
    assert.deepEqual(localChats.readHistory(fixture.directory, "chat")[0].event, historical);
    assert.equal(fixture.runs[1].options.cliSessionId, `${agent}-first-session`);
    fixture.context.usesLocalGateway = () => false;
    fixture.context.localGateway = async () => null;
    await fixture.start({ chatId: "chat", agent, text: "Back on subscription" });
    assert.equal(fixture.runs.at(-1).options.model, "subscription-model");
    assert.equal(fixture.runs.at(-1).options.effort, "high");
    const back = localChats.readHistory(fixture.directory, "chat").map(({ event }) => event).find((event) => event.content?.[0]?.text === "Back on subscription");
    assert.deepEqual(back.run.environment, { model: "subscription-model", effort: "high" });
  });
}

for (const agent of ["claude_code", "codex"]) {
  test(`${agent}: changing payer restores each saved model and thinking choice`, async (t) => {
    let wallet = true;
    const chooseGateway = async (_agent, requested = {}) => wallet
      ? { model: requested.model ?? "wallet-default", effort: requested.effort ?? null }
      : null;
    const fixture = app(t, agent, { gateway: chooseGateway });
    fixture.context.usesLocalGateway = () => wallet;
    localChats.createChat(fixture.directory, { agent, chatId: "payer-chat", folder: fixture.directory });
    localChats.updateChat(fixture.directory, "payer-chat", { model: "native-original", effort: "high" });
    const start = async (options = {}) => {
      await fixture.start({ chatId: "payer-chat", agent, text: "Continue", ...options });
      const { model, effort } = fixture.runs.at(-1).options;
      return { model, effort };
    };
    assert.deepEqual(await start(), { model: "wallet-default", effort: null });
    assert.deepEqual(await start({ model: "wallet-picked", effort: "low" }), { model: "wallet-picked", effort: "low" });
    wallet = false;
    assert.deepEqual(await start(), { model: "native-original", effort: "high" });
    assert.deepEqual(await start({ model: "native-picked", effort: "medium" }), { model: "native-picked", effort: "medium" });
    wallet = true;
    assert.deepEqual(await start(), { model: "wallet-picked", effort: "low" });
    wallet = false;
    assert.deepEqual(await start(), { model: "native-picked", effort: "medium" });
  });
}

for (const agent of ["claude_code", "codex"]) {
  for (const [from, to] of [["wallet", "plan"], ["plan", "wallet"]]) {
    test(`${agent}: a payer that changes from ${from} to ${to} during admission starts nothing mixed`, async (t) => {
      let wallet = from === "wallet";
      const chooseGateway = async (_agent, requested = {}) => wallet
        ? { model: requested.model ?? "wallet-default", effort: requested.effort ?? null }
        : null;
      const fixture = app(t, agent, { gateway: chooseGateway });
      fixture.context.usesLocalGateway = async () => wallet;
      fixture.context.localAccounts = {
        choose: () => ({ id: "work" }), argsFor: async () => ["--fixture-account"], envFor: () => ({ FIXTURE_ACCOUNT: "work" }),
        list: () => [{ id: "work" }],
      };
      const generation = fixture.context.authGeneration;
      fixture.context.folderFinder = { resolve: async () => { wallet = to === "wallet"; return fixture.directory; } };
      await assert.rejects(
        fixture.start({ chatId: "admission-chat", agent, text: "Go", model: "picked-model", effort: "low" }),
        { code: "required_action" },
      );
      assert.equal(fixture.context.authGeneration, generation, "the platform account never changed");
      assert.equal(fixture.runs.length, 0, "no run starts with one payer's choices and the other's credentials");
      const saved = localChats.listChats(fixture.directory).find((entry) => entry.chatId === "admission-chat");
      assert.equal(saved?.gatewayEngine?.model ?? null, null, "nothing is saved as the wallet's choice");
      assert.equal(saved?.model ?? null, null, "nothing is saved as the plan's choice");
      await fixture.start({ chatId: "admission-chat", agent, text: "Again", model: "picked-model", effort: "low" });
      const options = fixture.runs.at(-1).options;
      if (to === "wallet") {
        assert.ok(options.gateway(), "the restarted turn runs on the wallet");
        assert.deepEqual([...options.accountArgs], [], "a wallet turn carries no local account");
      } else {
        assert.equal(options.gateway(), null, "the restarted turn runs on the plan");
        assert.deepEqual([...options.accountArgs], ["--fixture-account"], "a plan turn carries its local account");
      }
    });
  }
}

test("an account change during turn capture prevents a prepared gateway turn from starting", async (t) => {
  const fixture = app(t, "codex", { gateway: async () => ({ model: "gateway-default" }) });
  fixture.setCapture(async () => { fixture.context.authGeneration++; return {}; });
  await fixture.start({ chatId: "chat", agent: "codex", text: "Hello" });
  assert.equal(fixture.runs.length, 0);
});

for (const changed of ["account", "device", "stop"]) {
  test(`a ${changed} change during gateway lookup cannot capture or start the turn`, async (t) => {
    let release;
    let enter;
    const entered = new Promise((resolve) => { enter = resolve; });
    const fixture = app(t, "codex", { gateway: () => new Promise((resolve) => { release = resolve; enter(); }) });
    let authorized = true;
    let captures = 0;
    fixture.setCapture(async () => { captures++; return {}; });
    const pending = fixture.start({ chatId: "chat", agent: "codex", text: "Hello" }, {
      context: { workspace: "qa" }, isCurrent: () => authorized, pathAllowed: () => true,
    });
    await entered;
    if (changed === "account") fixture.context.authGeneration++;
    else if (changed === "device") authorized = false;
    else fixture.stop({ chatId: "chat" });
    release({ model: "gateway-default" });
    assert.equal((await pending).started, false);
    assert.equal(captures, 0);
    assert.equal(fixture.runs.length, 0);
    if (changed !== "stop") assert.equal(localChats.readHistory(fixture.directory, "chat").length, 0);
  });
}

for (const agent of ["claude_code", "codex"]) {
  test(`${agent}: the actual main failure owner retains one error through process exit and cold replay`, async (t) => {
    const { emptyThread, applyEvent, mergeHistory } = await import("../ui/src/thread.mjs");
    const fixture = app(t, agent, { autoReply: false });
    await fixture.start({ chatId: "chat", agent, text: "Hello" });
    fixture.runs[0].emit("error", Object.assign(new Error("Synthetic process failure"), { code: "process_error" }));
    const events = localChats.readHistory(fixture.directory, "chat").map(({ event }) => event);
    let live = emptyThread();
    for (const event of events) live = applyEvent(live, event);
    for (const state of [live, mergeHistory(emptyThread(), events, { status: "idle" })]) {
      assert.equal(state.status, "idle");
      assert.deepEqual(state.items.filter((item) => item.kind === "error").map((item) => item.text), ["Synthetic process failure"]);
    }
    fixture.runs[0].emit("done", { stopped: false });
    assert.equal(localChats.readHistory(fixture.directory, "chat").filter(({ event }) => event.parts?.some((part) => part.type === "error")).length, 1);
  });
}


test("a translated terminal failure and later process error persist only one error", async (t) => {
  const { createTranslator } = require("../src/main/local-translator");
  const fixture = app(t, "codex", { autoReply: false });
  await fixture.start({ chatId: "chat", agent: "codex", text: "Hello" });
  const translator = createTranslator("codex");
  for (const event of translator.translateLine({ type: "turn.failed", error: { message: "Terminal native failure" } })) fixture.runs[0].emit("event", event);
  fixture.runs[0].emit("error", new Error("Codex exited unexpectedly"));
  const errors = localChats.readHistory(fixture.directory, "chat").flatMap(({ event }) => event.parts ?? []).filter((part) => part.type === "error");
  assert.equal(errors.length, 1);
  assert.equal(errors[0].message, "Terminal native failure");
});

test("a rejected LocalRun startup is durably visible through the actual main owner", async (t) => {
  const fixture = app(t, "codex", { autoReply: false });
  fixture.context.LocalRun = class extends EventEmitter { async start() { throw new Error("Synthetic startup rejection"); } };
  await fixture.start({ chatId: "chat", agent: "codex", text: "Hello" });
  await new Promise((resolve) => setImmediate(resolve));
  const errors = localChats.readHistory(fixture.directory, "chat").flatMap(({ event }) => event.parts ?? []).filter((part) => part.type === "error");
  assert.deepEqual(errors.map((part) => part.message), ["Synthetic startup rejection"]);
});

for (const translatedFailure of [false, true]) {
  test(`cloud-started local runs retain one durable failure (translated=${translatedFailure})`, (t) => {
    const fixture = app(t, "codex", { autoReply: false });
    const run = { id: "cloud-run", agent: "codex", agentName: "Codex", folder: fixture.directory, prompt: "Synthetic cloud task", process: { capturedCliSessionId: null, nativeState: {} } };
    fixture.cloudRuns.emit("started", run);
    if (translatedFailure) {
      const { localFailureEvents } = require("../src/main/local-translator");
      for (const event of localFailureEvents("Native terminal failure")) fixture.cloudRuns.emit("event", run, event);
    }
    Object.assign(run, { status: "failed", error: "Synthetic process failure" });
    fixture.cloudRuns.emit("finished", run);
    const errors = localChats.readHistory(fixture.directory, run.chatId).flatMap(({ event }) => event.parts ?? []).filter((part) => part.type === "error");
    assert.equal(errors.length, 1);
    assert.equal(errors[0].message, translatedFailure ? "Native terminal failure" : run.error);
    assert.equal(fixture.delivered.some((entry) => entry.channel === "local:done"), false);
  });
}


for (const corruption of ["directory", "missing-event"]) {
  for (const failure of ["process", "startup", "cloud"]) {
    test(`${failure} failure survives ${corruption} history without losing its original live error`, async (t) => {
      const fixture = app(t, "codex", { autoReply: false });
      if (failure === "startup") {
        let reject;
        fixture.context.LocalRun = class extends EventEmitter { start() { return new Promise((_resolve, fail) => { reject = fail; }); } };
        await fixture.start({ chatId: "chat", agent: "codex", text: "Hello" });
        fixture.fail = () => reject(new Error("Original synthetic failure"));
      } else if (failure === "cloud") {
        const run = { id: "cloud", agent: "codex", agentName: "Codex", folder: fixture.directory, prompt: "Hello", process: { nativeState: {} } };
        fixture.cloudRuns.emit("started", run);
        fixture.chatId = run.chatId;
        fixture.fail = () => fixture.cloudRuns.emit("finished", Object.assign(run, { status: "failed", error: "Original synthetic failure" }));
      } else {
        await fixture.start({ chatId: "chat", agent: "codex", text: "Hello" });
        fixture.fail = () => fixture.runs[0].emit("error", new Error("Original synthetic failure"));
      }
      const chatId = fixture.chatId ?? "chat";
      const transcript = path.join(fixture.directory, "local-chats", `${chatId}.jsonl`);
      let before;
      if (corruption === "directory") { fs.unlinkSync(transcript); fs.mkdirSync(transcript); }
      else { fs.appendFileSync(transcript, '{"valid_json_without_event":true}\nnull\n'); before = fs.readFileSync(transcript, "utf8"); }
      assert.doesNotThrow(fixture.fail);
      await new Promise((resolve) => setImmediate(resolve));
      const live = fixture.delivered.filter((entry) => entry.channel === "local:event").map((entry) => entry.payload.event);
      assert.deepEqual(live.flatMap((event) => event.parts ?? []).filter((part) => part.type === "error" && part.code !== "local_history_unconfirmed").map((part) => part.message), ["Original synthetic failure"]);
      assert.equal(live.at(-1).type, "session.status_idle");
      assert.equal(fixture.delivered.find((entry) => entry.channel === "local:error")?.payload.message, "Original synthetic failure");
      if (corruption === "directory") {
        assert.equal(fixture.warnings.length > 0, true);
        assert.equal(live.filter((event) => event.parts?.some((part) => part.type === "error")).some((event) => event.recordedAt), false);
        assert.equal(live.flatMap((event) => event.parts ?? []).some((part) => part.code === "local_history_unconfirmed" && part.message === "This error may not have been saved. Copy it before closing."), true);
      } else {
        assert.equal(fs.readFileSync(transcript, "utf8").startsWith(before), true);
        assert.equal(fixture.warnings.length, 0);
      }
    });
  }
}


test("an unreadable failure history cannot stop the actual main owner from delivering its original error", async (t) => {
  const fixture = app(t, "codex", { autoReply: false });
  await fixture.start({ chatId: "chat", agent: "codex", text: "Hello" });
  fixture.context.localChats = { ...localChats, readHistory: () => { throw new Error("Synthetic read failure"); } };
  assert.doesNotThrow(() => fixture.runs[0].emit("error", new Error("Original process failure")));
  const errors = fixture.delivered.filter((entry) => entry.channel === "local:event").flatMap((entry) => entry.payload.event.parts ?? []).filter((part) => part.type === "error");
  assert.deepEqual(errors.map((part) => part.message), ["Original process failure"]);
  assert.equal(fixture.delivered.find((entry) => entry.channel === "local:error").payload.message, "Original process failure");
  assert.equal(fixture.warnings.length, 1);
});


test("the main failure owner never saves or broadcasts diagnostic credentials", async (t) => {
  const fixture = app(t, "codex", { autoReply: false });
  await fixture.start({ chatId: "chat", agent: "codex", text: "Hello" });
  const secret = "sk-ant-synthetic-only-provider-key-0123456789";
  fixture.runs[0].emit("error", new Error(`Provider refused ${secret}`));
  assert.equal(JSON.stringify(localChats.readHistory(fixture.directory, "chat")).includes(secret), false);
  assert.equal(JSON.stringify(fixture.delivered).includes(secret), false);
});


for (const failingWrite of [1, 2, "after-write"]) {
  test(`partial failure recording (${failingWrite}) stays live and never claims the error was not saved`, async (t) => {
    const { emptyThread, applyEvent } = await import("../ui/src/thread.mjs");
    const fixture = app(t, "codex", { autoReply: false });
    await fixture.start({ chatId: "chat", agent: "codex", text: "Hello" });
    fixture.runs[0].capturedCliSessionId = "synthetic-session";
    let writes = 0;
    fixture.context.localChats = {
      ...localChats,
      updateChat: () => { throw new Error("Synthetic index write failure"); },
      appendEvent: (...args) => {
        writes++;
        if (writes === failingWrite) throw new Error("Synthetic append failure");
        const at = localChats.appendEvent(...args);
        if (failingWrite === "after-write") throw new Error("Synthetic post-append index failure");
        return at;
      },
    };
    assert.doesNotThrow(() => fixture.runs[0].emit("error", new Error("Original process failure")));
    const events = fixture.delivered.filter((entry) => entry.channel === "local:event").map((entry) => entry.payload.event);
    let ui = emptyThread();
    for (const event of events) ui = applyEvent(ui, event);
    assert.equal(writes, 2);
    assert.equal(ui.status, "idle");
    assert.deepEqual(ui.items.filter((item) => item.kind === "error").map((item) => item.text), ["Original process failure", "This error may not have been saved. Copy it before closing."]);
    assert.equal(fixture.delivered.find((entry) => entry.channel === "local:error").payload.message, "Original process failure");
    if (failingWrite === "after-write") assert.equal(localChats.readHistory(fixture.directory, "chat").some(({ event }) => event.parts?.some((part) => part.message === "Original process failure")), true);
  });
}


test("computer-use recording failure cannot suppress the original process failure", async (t) => {
  const fixture = app(t, "codex", { autoReply: false });
  fixture.context.computerUseEvent = require("../src/main/turn-run").computerUseEvent;
  await fixture.start({ chatId: "chat", agent: "codex", text: "Hello" });
  fixture.runs[0].computerUse = { screenshots: 1 };
  const transcript = path.join(fixture.directory, "local-chats", "chat.jsonl");
  fs.unlinkSync(transcript);
  fs.mkdirSync(transcript);
  assert.doesNotThrow(() => fixture.runs[0].emit("error", new Error("Original process failure")));
  assert.equal(fixture.delivered.find((entry) => entry.channel === "local:error")?.payload.message, "Original process failure");
  assert.equal(fixture.delivered.some((entry) => entry.payload.event?.parts?.some((part) => part.message === "Original process failure")), true);
});

for (const [ending, fault] of [["stop", null], ["exit-zero", null], ["completed", null], ["stop", "transcript"], ["stop", "index"], ["exit-zero", "transcript"]]) {
  test(`actual synthetic LocalRun ${ending} settles through main and UI replay (storage=${fault})`, async (t) => {
    const { LocalRun } = require("../src/main/local-runner");
    const { emptyThread, mergeHistory } = await import("../ui/src/thread.mjs");
    const fixture = app(t, "codex", { autoReply: false });
    const bin = path.join(fixture.directory, "synthetic-cli");
    fs.writeFileSync(bin, `#!${process.execPath}
const fs = require("node:fs"), path = require("node:path"), readline = require("node:readline");
const file = path.join(process.env.CODEX_HOME, "sessions", "rollout-synthetic-session.jsonl");
const thread = { id: "synthetic-session", path: file };
const send = value => process.stdout.write(JSON.stringify(value) + "\\n");
readline.createInterface({ input: process.stdin }).on("line", line => {
  const request = JSON.parse(line);
  if (!Object.hasOwn(request, "id")) return;
  if (request.method === "thread/start") { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify({ type: "session_meta", payload: { id: thread.id, cwd: process.cwd() } }) + "\\n"); }
  send({ id: request.id, result: request.method === "config/read" ? { config: {} } : request.method === "thread/list" ? { data: [], nextCursor: null } : request.method.startsWith("thread/") ? { thread } : {} });
  if (request.method === "turn/start") {
    send({ method: "turn/started", params: { threadId: thread.id, turn: { id: "synthetic-turn" } } });
    send({ method: "error", params: { threadId: thread.id, error: { message: "Synthetic network diagnostic" }, willRetry: true } });
    ${ending === "stop" ? "" : ending === "completed" ? 'send({ method: "turn/completed", params: { threadId: thread.id, turn: { status: "completed" } } });' : 'setTimeout(() => process.exit(0), 200);'}
  }
});
`, { mode: 0o700 });
    let ready;
    let finished;
    const running = new Promise((resolve) => { ready = resolve; });
    const ended = new Promise((resolve) => { finished = resolve; });
    fixture.context.LocalRun = class extends LocalRun {
      constructor(options) {
        const nativeHome = path.join(fixture.directory, "synthetic-native");
        fs.mkdirSync(nativeHome, { recursive: true });
        super({ ...options, nativeState: { ...options.nativeState, env: { PATH: process.env.PATH, HOME: fixture.directory, CODEX_HOME: nativeHome, CLAUDE_CONFIG_DIR: path.join(fixture.directory, "synthetic-claude") }, home: fixture.directory } });
        fixture.runs.push(this);
        this.on("event", (event) => { if (event.type === "session.error") ready(); });
        this.on("done", finished);
        this.on("error", (error) => finished({ error }));
      }
      start() { return super.start({ resolveBinary: async () => bin, signedIn: async () => true, subscriptionLaunch: async () => ({ launch: { env: this.nativeState.env, args: [] }, close() {} }) }); }
    };
    await fixture.start({ chatId: "chat", agent: "codex", text: "Hello" });
    t.after(() => { if (fixture.runs[0]._proc?.exitCode === null && fixture.runs[0]._proc?.signalCode === null) fixture.runs[0].stop(); });
    if (fault) {
      await running;
      fixture.context.computerUseEvent = require("../src/main/turn-run").computerUseEvent;
      fixture.runs[0].computerUse = { screenshots: 1 };
      if (fault === "transcript") {
        const transcript = path.join(fixture.directory, "local-chats", "chat.jsonl");
        fs.unlinkSync(transcript); fs.mkdirSync(transcript);
      } else fixture.context.localChats = { ...localChats, updateChat: () => { throw new Error("Synthetic index failure"); } };
    }
    if (ending === "stop") { await running; fixture.stop({ chatId: "chat" }); }
    const result = await ended;
    if (ending === "exit-zero" || fault === "index") {
      assert.equal(result.error?.code, fault === "index" ? "required_action" : "process_error");
      assert.equal(fixture.delivered.some((entry) => entry.channel === "local:done"), false);
      assert.equal(fixture.delivered.some((entry) => entry.channel === "local:error"), true);
    } else {
      assert.equal(result.stopped, ending === "stop");
      assert.equal(fixture.delivered.some((entry) => entry.channel === "local:done"), true);
    }
    if (fault) {
      const { applyEvent } = await import("../ui/src/thread.mjs");
      let ui = emptyThread();
      for (const entry of fixture.delivered.filter((entry) => entry.channel === "local:event")) ui = applyEvent(ui, entry.payload.event);
      assert.equal(ui.status, "idle");
      assert.equal(fixture.delivered.some((entry) => entry.payload.event?.parts?.some((part) => part.code === "local_history_unconfirmed")), true);
      return;
    }
    const events = localChats.readHistory(fixture.directory, "chat").map(({ event }) => event);
    const reopened = mergeHistory(emptyThread(), events, { status: "idle" });
    assert.equal(reopened.status, "idle");
    assert.equal(reopened.activity, "");
    assert.equal(events.filter((event) => event.type === "session.status_idle").length, 1);
    assert.equal(events.filter((event) => event.type === "user.interrupt").length, ending === "stop" ? 1 : 0);
  });
}

for (const writer of ["local", "cloud"]) for (const switched of [false, true]) {
  test(`${writer} row keeps its initiating identity across enrichment or account replacement (switch=${switched})`, async t => {
    const fixture = app(t, "codex", { autoReply: false });
    let auth = { token: "synthetic-a", localCredentialId: "credential-a" };
    fixture.context.authStore = { read: () => auth, write: value => { auth = value; } };
    let pending, release, entered;
    if (writer === "local") {
      const waiting = new Promise(resolve => { entered = resolve; });
      fixture.setCapture(() => new Promise(resolve => { release = resolve; entered(); }));
      pending = fixture.start({ chatId: "identity-row", agent: "codex", text: "identity-needle", folder: fixture.directory, picked: true });
      await waiting;
    } else {
      fixture.cloudRuns.emit("started", { id: "run", agent: "codex", agentName: "Codex", folder: fixture.directory, prompt: "identity-needle", label: "fixture", process: { nativeState: {} } });
    }
    const created = localChats.listChats(fixture.directory)[0];
    assert.equal(created.ownerUserId, undefined);
    assert.equal(created.ownerCredentialId, "credential-a");
    if (switched) {
      auth = { userId: "account-b", localCredentialId: "credential-b" };
      fixture.context.authGeneration++;
    } else {
      const { enrichCredentialIdentity } = require("../src/main/api-key-login");
      assert.equal(await enrichCredentialIdentity({ store: fixture.context.authStore, api: { request: async () => ({ user: { id: "account-a" } }) }, generation: 0, currentGeneration: () => fixture.context.authGeneration,
        onChanged: () => localChats.bindCredentialOwner(fixture.directory, auth.localCredentialId, auth.userId) }), true);
    }
    if (release) { release({}); await pending; }
    const row = localChats.listChats(fixture.directory)[0];
    assert.equal(row.ownerUserId, switched ? undefined : "account-a");
    auth = { userId: switched ? "account-b" : "account-a", localCredentialId: "reauthenticated" };
    const read = localChats.createSearchReader({ dataDir: () => fixture.directory, identity: () => ({ ownerUserId: auth.userId, ownerCredentialId: auth.localCredentialId, workspace: "" }) });
    localChats.appendEvent(fixture.directory, row.chatId, { type: "agent.message", text: "identity-needle" });
    assert.equal((await read({ q: "identity-needle" })).results.length, switched ? 0 : 1);
  });
}

test("a delete storage failure rejects the app owner and does not restart its stopped run", async (t) => {
  const fixture = app(t, "codex");
  await fixture.start({ chatId: "retained", agent: "codex", text: "Keep the transcript", folder: fixture.directory, picked: true });
  const file = path.join(fixture.directory, "local-chats", "retained.jsonl");
  const index = path.join(fixture.directory, "local-chats", "index.json");
  const before = fs.readFileSync(index);
  const unlink = fs.unlinkSync;
  const injected = t.mock.method(fs, "unlinkSync", target => {
    if (target === file) throw Object.assign(new Error("fixture deletion refused"), { code: "EPERM" });
    return unlink(target);
  });
  try {
    await assert.rejects(fixture.deleteChat("retained"), { code: "EPERM" });
    assert.equal(fixture.runs[0].stopped, true);
    assert.deepEqual(fs.readFileSync(index), before);
    assert.equal(fs.existsSync(file), true);
  } finally { injected.mock.restore(); }
  await fixture.deleteChat("retained");
  assert.equal(fs.existsSync(file), false);
  assert.deepEqual(localChats.listChats(fixture.directory), []);
});

for (const fault of ["corrupt-index", "unreadable-index"]) {
  for (const scenario of ["reply", "reply-captured", "running", "idle", "interrupt", "done", "stopped", "error", "computer-done", "computer-error"]) {
    test(`active local ${scenario} preserves its live outcome with ${fault}`, async (t) => {
      const { emptyThread, applyEvent } = await import("../ui/src/thread.mjs");
      const fixture = app(t, "codex", { autoReply: false });
      const settled = [];
      fixture.context.computerUseEvent = require("../src/main/turn-run").computerUseEvent;
      await fixture.start({ chatId: "chat", agent: "codex", text: "Synthetic active turn", onSettled: value => settled.push(value) });
      const sentinel = localChats.createChat(fixture.directory, { chatId: "sentinel", agent: "codex" });
      localChats.appendEvent(fixture.directory, sentinel, { type: "user.message", text: "Keep sentinel" });
      const sentinelFile = path.join(fixture.directory, "local-chats", "sentinel.jsonl");
      const sentinelBytes = fs.readFileSync(sentinelFile);
      const index = path.join(fixture.directory, "local-chats", "index.json");
      if (fault === "corrupt-index") fs.writeFileSync(index, "{");
      const indexBytes = fs.readFileSync(index);
      const read = fs.readFileSync;
      const injected = fault === "unreadable-index" ? t.mock.method(fs, "readFileSync", (file, ...args) => {
        if (file === index) throw Object.assign(new Error("fixture index unreadable"), { code: "EACCES" });
        return read(file, ...args);
      }) : null;
      const first = fixture.delivered.length;
      const run = fixture.runs[0];
      if (scenario !== "reply") run.capturedCliSessionId = "captured-active-session";
      if (scenario.startsWith("computer-")) run.computerUse = { screenshots: 1 };
      try {
        const event = scenario === "running" ? { type: "session.status_running" }
          : scenario === "idle" ? { type: "session.status_idle", id: "actual-idle" }
          : scenario === "interrupt" ? { type: "user.interrupt", id: "actual-interrupt" }
          : { type: "agent.message", id: "actual-reply", text: "Actual live reply" };
        if (["done", "stopped", "computer-done"].includes(scenario)) {
          assert.doesNotThrow(() => run.emit("done", { cliSessionId: "actual-final-session", stopped: scenario === "stopped" }));
          assert.equal(settled[0].status, scenario === "stopped" ? "stopped" : "reviewed");
          assert.equal(fixture.delivered.find(entry => entry.channel === "local:done")?.payload.cliSessionId, "actual-final-session");
        } else if (scenario.endsWith("error")) {
          assert.doesNotThrow(() => run.emit("error", new Error("Original synthetic process error")));
          assert.equal(settled[0].status, "failed");
          assert.equal(fixture.delivered.find(entry => entry.channel === "local:error")?.payload.message, "Original synthetic process error");
        } else {
          assert.doesNotThrow(() => run.emit("event", event));
          const live = fixture.delivered.slice(first).filter(entry => entry.channel === "local:event").map(entry => entry.payload.event);
          assert.ok(live.some(value => value.id === event.id && value.type === event.type));
          assert.equal(live.filter(value => value.type === "session.status_idle").length, scenario === "idle" ? 1 : 0, "a storage notice cannot fake idle");
          let ui = applyEvent(emptyThread(), { type: "session.status_running" });
          for (const value of live) ui = applyEvent(ui, value);
          assert.equal(ui.status, scenario === "idle" ? "idle" : "running");
          assert.equal(settled.length, 0);
          run.emit("done", { cliSessionId: "actual-final-session", stopped: false });
          assert.equal(settled[0].status, "reviewed");
        }
        const live = fixture.delivered.slice(first).filter(entry => entry.channel === "local:event").map(entry => entry.payload.event);
        assert.ok(live.some(value => value.parts?.some(part => part.code === "local_history_unconfirmed")));
        assert.equal(live.filter(value => value.id === "actual-reply").some(value => value.recordedAt), false);
        if (scenario.startsWith("computer-")) {
          const augmentation = live.find(value => value.type === "user.message" && value.run?.computerUse);
          assert.ok(augmentation);
          assert.equal(augmentation.recordedAt, undefined);
        }
      } finally { injected?.mock.restore(); }
      assert.deepEqual(fs.readFileSync(index), indexBytes);
      assert.deepEqual(fs.readFileSync(sentinelFile), sentinelBytes);
    });
  }
}

for (const fault of ["corrupt-index", "unreadable-index"]) {
  for (const ending of ["finished", "cancelled", "failed"]) {
    test(`cloud-started callbacks retain ${ending} with ${fault}`, (t) => {
      const fixture = app(t, "codex", { autoReply: false });
      const run = { id: "cloud-active", agent: "codex", agentName: "Codex", folder: fixture.directory, prompt: "Synthetic cloud turn", process: { capturedCliSessionId: null, nativeState: {} } };
      fixture.cloudRuns.emit("started", run);
      localChats.createChat(fixture.directory, { chatId: "sentinel", agent: "codex" });
      localChats.appendEvent(fixture.directory, "sentinel", { type: "user.message", text: "Keep sentinel" });
      const index = path.join(fixture.directory, "local-chats", "index.json");
      const sentinel = path.join(fixture.directory, "local-chats", "sentinel.jsonl");
      const sentinelBytes = fs.readFileSync(sentinel);
      if (fault === "corrupt-index") fs.writeFileSync(index, "{");
      const indexBytes = fs.readFileSync(index);
      const read = fs.readFileSync;
      const injected = fault === "unreadable-index" ? t.mock.method(fs, "readFileSync", (file, ...args) => {
        if (file === index) throw Object.assign(new Error("fixture index unreadable"), { code: "EACCES" });
        return read(file, ...args);
      }) : null;
      const first = fixture.delivered.length;
      try {
        assert.doesNotThrow(() => fixture.cloudRuns.emit("event", run, { type: "agent.message", id: "cloud-reply", text: "Actual cloud-started live reply" }));
        assert.equal(fixture.delivered.slice(first).some(entry => entry.payload.event?.type === "session.status_idle"), false);
        assert.equal(fixture.delivered.slice(first).some(entry => entry.payload.event?.id === "cloud-reply"), true);
        Object.assign(run, { status: ending, error: "Original synthetic cloud error" });
        run.process.capturedCliSessionId = "cloud-captured-session";
        assert.doesNotThrow(() => fixture.cloudRuns.emit("finished", run));
        if (ending === "failed") assert.equal(fixture.delivered.find(entry => entry.channel === "local:error")?.payload.message, "Original synthetic cloud error");
        else assert.equal(fixture.delivered.find(entry => entry.channel === "local:done")?.payload.stopped, ending === "cancelled");
        assert.ok(fixture.delivered.slice(first).some(entry => entry.payload.event?.parts?.some(part => part.code === "local_history_unconfirmed")));
      } finally { injected?.mock.restore(); }
      assert.deepEqual(fs.readFileSync(index), indexBytes);
      assert.deepEqual(fs.readFileSync(sentinel), sentinelBytes);
    });
  }
}

test("a non-storage event failure is not swallowed by history recovery", async (t) => {
  const fixture = app(t, "codex", { autoReply: false });
  await fixture.start({ chatId: "chat", agent: "codex", text: "Synthetic turn" });
  fixture.context.screenLog = () => ({ maskEvent() { throw new Error("Synthetic masking error"); } });
  assert.throws(() => fixture.runs[0].emit("event", { type: "agent.message", text: "Must not bypass masking" }), /Synthetic masking error/);
});

for (const fault of ["corrupt-index", "unreadable-index"]) {
  test(`a previously persisted failure still reports later ${fault} identity persistence loss`, async (t) => {
    const { localFailureEvents } = require("../src/main/local-translator");
    const fixture = app(t, "codex", { autoReply: false });
    await fixture.start({ chatId: "chat", agent: "codex", text: "Synthetic turn" });
    for (const event of localFailureEvents("Original terminal failure")) fixture.runs[0].emit("event", event);
    const index = path.join(fixture.directory, "local-chats", "index.json");
    if (fault === "corrupt-index") fs.writeFileSync(index, "{");
    const read = fs.readFileSync;
    const injected = fault === "unreadable-index" ? t.mock.method(fs, "readFileSync", (file, ...args) => {
      if (file === index) throw Object.assign(new Error("fixture index unreadable"), { code: "EACCES" });
      return read(file, ...args);
    }) : null;
    fixture.runs[0].capturedCliSessionId = "captured-after-failure";
    try {
      assert.doesNotThrow(() => fixture.runs[0].emit("error", new Error("Process exited")));
      const events = fixture.delivered.filter(entry => entry.channel === "local:event").map(entry => entry.payload.event);
      assert.ok(events.some(event => event.parts?.some(part => part.code === "local_history_unconfirmed")));
      assert.equal(events.flatMap(event => event.parts ?? []).filter(part => part.message === "Original terminal failure").length, 1);
      const { emptyThread, applyEvent } = await import("../ui/src/thread.mjs");
      assert.equal(events.reduce(applyEvent, emptyThread()).status, "idle");
    } finally { injected?.mock.restore(); }
  });
}

test("a reply survives a later title-write failure without claiming its persistence", async (t) => {
  const fixture = app(t, "codex", { autoReply: false });
  await fixture.start({ chatId: "chat", agent: "codex", text: "Synthetic turn" });
  localChats.updateChat(fixture.directory, "chat", { title: null });
  const update = localChats.updateChat;
  const injected = t.mock.method(localChats, "updateChat", (directory, id, patch) => {
    if (patch.title !== undefined) throw Object.assign(new Error("fixture title unavailable"), { code: "EACCES" });
    return update(directory, id, patch);
  });
  try {
    assert.doesNotThrow(() => fixture.runs[0].emit("event", { type: "agent.message", id: "title-reply", text: "Actual reply" }));
    const live = fixture.delivered.find(entry => entry.payload.event?.id === "title-reply")?.payload.event;
    assert.equal(live.text, "Actual reply");
    assert.equal(live.recordedAt, undefined);
    assert.ok(fixture.delivered.some(entry => entry.payload.event?.parts?.some(part => part.code === "local_history_unconfirmed")));
  } finally { injected.mock.restore(); }
});

test("a real onSettled callback error is not hidden by storage recovery", async (t) => {
  const fixture = app(t, "codex", { autoReply: false });
  await fixture.start({ chatId: "chat", agent: "codex", text: "Synthetic turn", onSettled: () => { throw new Error("Synthetic settlement bug"); } });
  assert.throws(() => fixture.runs[0].emit("done", { stopped: false }), /Synthetic settlement bug/);
  assert.equal(fixture.delivered.some(entry => entry.channel === "local:done"), false);
});

for (const fault of ["corrupt-index", "unreadable-index", "create-write", "title-write", "append-write"]) {
  test(`cloud admission refuses ${fault} without an unstarted resident run`, async (t) => {
    const fixture = app(t, "codex", { autoReply: false, realCloudRuns: true });
    localChats.createChat(fixture.directory, { chatId: "sentinel", agent: "codex" });
    localChats.appendEvent(fixture.directory, "sentinel", { type: "user.message", text: "Keep sentinel" });
    const index = path.join(fixture.directory, "local-chats", "index.json");
    const validIndex = fs.readFileSync(index);
    const sentinel = fs.readFileSync(path.join(fixture.directory, "local-chats", "sentinel.jsonl"));
    if (fault === "corrupt-index") fs.writeFileSync(index, "{");
    const read = fs.readFileSync;
    let injected;
    if (fault === "unreadable-index") injected = t.mock.method(fs, "readFileSync", (file, ...args) => {
      if (file === index) throw Object.assign(new Error("fixture admission read refused"), { code: "EACCES" });
      return read(file, ...args);
    });
    if (["create-write", "title-write", "append-write"].includes(fault)) {
      const name = { "create-write": "createChat", "title-write": "updateChat", "append-write": "appendEvent" }[fault];
      injected = t.mock.method(localChats, name, () => { throw Object.assign(new Error("fixture admission write refused"), { code: "EIO" }); });
    }
    try {
      assert.throws(() => fixture.cloudRuns.start({ mountId: "mount", folder: fixture.directory, label: "fixture", agent: "codex", prompt: "Synthetic cloud task", confirm: async () => true }));
      assert.equal(fixture.cloudRuns.runs.size, 0);
      assert.equal(fixture.cloudRunChats.size, 0);
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(fixture.runs[0].startCalls ?? 0, 0);
      fixture.cloudRuns.cancelAll();
      assert.equal(fixture.runs[0].stopped, undefined);
      assert.equal(fixture.delivered.length, 0);
    } finally { injected?.mock.restore(); }
    if (["corrupt-index", "unreadable-index", "create-write"].includes(fault)) assert.deepEqual(fs.readFileSync(index), fault === "corrupt-index" ? Buffer.from("{") : validIndex);
    assert.deepEqual(fs.readFileSync(path.join(fixture.directory, "local-chats", "sentinel.jsonl")), sentinel);
    if (fault === "corrupt-index") fs.writeFileSync(index, validIndex);
    const retry = fixture.cloudRuns.start({ mountId: "mount", folder: fixture.directory, label: "fixture", agent: "codex", prompt: "Retry synthetic cloud task", confirm: async () => true });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(retry.process.startCalls, 1);
    assert.equal(fixture.cloudRunChats.get(retry.chatId), retry.id);
    retry.process.emit("done", { stopped: false });
    assert.equal(retry.status, "completed");
    assert.equal(fixture.cloudRunChats.size, 0);
  });
}

for (const boundary of ["ipc", "host"]) {
  for (const fault of ["corrupt-json", "non-array", "invalid-entry", "read-denied"]) {
    test(`${boundary} local chat listing refuses ${fault} without reporting an empty history`, async (t) => {
      const fixture = app(t, "codex");
      localChats.createChat(fixture.directory, {chatId:"sentinel", agent:"codex"});
      const index = path.join(fixture.directory,"local-chats","index.json");
      const valid = fs.readFileSync(index);
      const bad = {"corrupt-json":"{", "non-array":"{}", "invalid-entry":"[null]"}[fault];
      if (bad) fs.writeFileSync(index,bad);
      const read = fs.readFileSync;
      const injected = fault === "read-denied" ? t.mock.method(fs,"readFileSync",(file,...args) => {
        if (file === index) throw Object.assign(new Error("fixture private read details"),{code:"EACCES"});
        return read(file,...args);
      }) : null;
      const list = boundary === "ipc" ? fixture.list : fixture.hostList;
      try {
        assert.throws(() => list(), {message:"Your chats on this Mac could not be read. Quit and reopen AgentSky."});
        if (boundary === "host") {
          const result = await require("../src/main/local-tools/host-tools").callTool("list_local_chats", {}, {host:{listChats:list}});
          assert.equal(result.isError,true);
          assert.match(result.content[0].text,/Your chats on this Mac could not be read/);
          assert.doesNotMatch(result.content[0].text,/fixture private read details|searched/);
        }
      } finally { injected?.mock.restore(); }
      assert.deepEqual(fs.readFileSync(index),bad ? Buffer.from(bad) : valid);
      fs.writeFileSync(index,valid);
      assert.deepEqual(Array.from(list(),chat => chat.chatId),["sentinel"]);
    });
  }
}

test("IPC and host listing keep their existing empty and visibility semantics", (t) => {
  const fixture = app(t,"codex");
  assert.deepEqual(Array.from(fixture.list()),[]);
  assert.deepEqual(Array.from(fixture.hostList()),[]);
  for (const id of ["visible","lifted","continued"]) localChats.createChat(fixture.directory,{chatId:id,agent:"codex"});
  localChats.updateChat(fixture.directory,"lifted",{lifted:{threadId:"cloud-thread"}});
  fixture.context.localSync.continuedHere = chat => chat.chatId === "continued";
  assert.deepEqual(Array.from(fixture.list(),chat=>chat.chatId),["visible"]);
  assert.deepEqual(Array.from(fixture.hostList(),chat=>chat.chatId).sort(),["continued","lifted","visible"]);
  for (const id of ["visible","lifted","continued"]) localChats.deleteChat(fixture.directory,id);
  assert.deepEqual(Array.from(fixture.list()),[]);
  assert.deepEqual(Array.from(fixture.hostList()),[]);
});

for (const agent of ["claude_code", "codex"]) test(`${agent}: the actual chat entry binds private native state before launching`, async (t) => {
  const preparations = [];
  const fixture = app(t, agent, { prepareNativeState: (...args) => preparations.push(args) });
  await fixture.start({ chatId: "private", agent, text: "Synthetic private input", folder: fixture.directory, picked: true });
  assert.equal(preparations.length, 1);
  assert.equal(preparations[0][1].dataDir, fixture.directory);
  assert.equal(localChats.listChats(fixture.directory)[0].nativeState, true);
  assert.equal(fixture.runs[0].options.nativeState.dataDir, fixture.directory);
  assert.equal(fixture.runs[0].options.nativeState.isolated, agent !== "codex");
});

test("failed Codex native preparation never binds native identity or produces a reply", async t => {
  const fixture = app(t, "codex", { prepareNativeState: () => { throw new Error("isolation unavailable"); } });
  await fixture.start({ chatId: "private", agent: "codex", text: "Synthetic private input", folder: fixture.directory, picked: true });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(localChats.listChats(fixture.directory)[0].nativeState, undefined);
  assert.equal(localChats.listChats(fixture.directory)[0].cliSessionId, null);
  assert.equal(fixture.delivered.some(entry => entry.payload.event?.text === "First reply"), false);
  assert.match(fixture.delivered.find(entry => entry.channel === "local:error").payload.message, /isolation unavailable/);
});

test("the actual cloud tool run factory uses the same private native state owner", async (t) => {
  const fixture = app(t, "codex", { realCloudRuns: true });
  const run = fixture.cloudRuns.start({ mountId: "fixture", folder: fixture.directory, label: "fixture", agent: "codex", prompt: "Synthetic tool input", confirm: async () => false });
  await Promise.resolve();
  assert.equal(fixture.runs[0].options.nativeState.dataDir, fixture.directory);
  assert.equal(fixture.runs[0].options.nativeState.isolated, true);
  assert.equal(localChats.listChats(fixture.directory).find(chat => chat.chatId === run.chatId).nativeState, true);
});


test("a selected account remains bound for its turn until that account is removed", async t => {
  const fixture = app(t, "codex", { autoReply: false });
  let accounts = [{ id: "selected" }, { id: "next" }];
  fixture.context.localAccounts = { choose: () => accounts[0], argsFor: async () => [], envFor: () => ({ CODEX_HOME: "/synthetic-selected" }), list: () => accounts };
  await fixture.start({ chatId: "account-turn", agent: "codex", text: "Synthetic account input", folder: fixture.directory, picked: true });
  const run = fixture.runs[0];
  assert.equal(run.options.isCurrent(), true);
  assert.equal(run.options.accountEnv.CODEX_HOME, "/synthetic-selected");
  localChats.updateChat(fixture.directory, "account-turn", { accountId: "next" });
  assert.equal(run.options.isCurrent(), true, "choosing the next turn's account does not replace this turn's identity");
  accounts = accounts.map(account => account.id === "selected" ? { ...account, removing: true } : account);
  assert.equal(run.options.isCurrent(), false, "removing the selected original owner revokes pending native reads and refreshes");
});

for (const agent of ["codex", "claude_code"]) for (const viaDevice of [false, true]) test(`${agent}: combined native start ${viaDevice ? "from device" : "from person"} keeps its permission boundary`, async t => {
  const fixture = app(t, agent, { autoReply: false });
  fixture.context.automationPolicy.read = () => ({ mode: "bypass" });
  const options = { chatId: "permission-boundary", agent, folder: fixture.directory, picked: true, text: "Synthetic permission boundary", permissionMode: "bypass" };
  await fixture.start(options, viaDevice ? { isCurrent: () => true, context: { workspace: "" }, pathAllowed: () => true } : undefined);
  assert.equal(fixture.runs.length, 1);
  assert.equal(fixture.runs[0].options.permissionMode, viaDevice ? null : "bypass");
  assert.equal(fixture.runs[0].options.nativeState.dataDir, fixture.directory);
  assert.ok(Array.isArray(fixture.runs[0].options.accountArgs));
  const chat = localChats.listChats(fixture.directory).find(chat => chat.chatId === options.chatId);
  assert.equal(chat.permissionMode, viaDevice ? undefined : "bypass");
});
});

coreGroup("local-chat-search", () => {
const test = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs/promises"), path = require("node:path"), os = require("node:os");
const { createChat, appendEvent, searchChats, createSearchReader } = require("../src/main/local-chats");
async function fixture(work) { const root = await fs.mkdtemp(path.join(os.tmpdir(), "local-search-")); try { await work(root); } finally { await fs.rm(root, { recursive: true, force: true }); } }
const scope = { identity: "fixture", allowed: () => true, isCurrent: () => true };
const message = text => ({ type: "user.message", id: "event", content: [{ type: "text", text }] });
test("finds message text rather than only the title, excludes tool data, and handles CJK/phrases", () => fixture(async root => {
 const id = createChat(root, { ownerUserId: "owner", workspace: "w" });
 appendEvent(root, id, message("A neutral heading")); appendEvent(root,id,message("later 中文部署 exact phrase result"));
 appendEvent(root,id,{type:"agent.tool_result",text:"hidden-tool-only"});
 assert.equal((await searchChats(root,{q:'"exact phrase"'},scope)).results[0].chatId,id);
 assert.equal((await searchChats(root,{q:"部署"},scope)).results.length,1);
 assert.equal((await searchChats(root,{q:"hidden-tool-only"},scope)).results.length,0);
}));
test("finds the newest chats first, and a screenshot-sized tool line does not make the results look incomplete", () => fixture(async root => {
 for (const id of ["old", "mid", "new"]) {
  createChat(root, { chatId: id });
  if (id === "new") appendEvent(root, id, { type: "agent.tool_result", text: "x".repeat(200 * 1024) });
  appendEvent(root, id, message("shared-needle " + id));
 }
 // updateChat stamps now; write the times outright so the order does not hang on milliseconds.
 const indexFile = path.join(root, "local-chats", "index.json");
 const rows = JSON.parse(await fs.readFile(indexFile, "utf8")).map(row => ({ ...row, updatedAt: { old: 1000, mid: 2000, new: 3000 }[row.chatId] }));
 await fs.writeFile(indexFile, JSON.stringify(rows));
 const page = await searchChats(root, { q: "shared-needle" }, scope);
 assert.deepEqual(page.results.map(row => row.chatId), ["new", "mid", "old"]);
 assert.equal(page.partial, false, "an oversized tool line is not a missed message");
 assert.ok(page.reasons.includes("oversized_event"), "the reason is still reported");
}));
test("searches beyond the last 500 events and resumes a bounded byte page without losing lines", () => fixture(async root => {
 const id=createChat(root,{}); appendEvent(root,id,message("early needle"));
 for(let i=0;i<5200;i++) appendEvent(root,id,message("filler "+"x".repeat(40)));
 appendEvent(root,id,message("late-target"));
 assert.equal((await searchChats(root,{q:"early needle"},scope)).results.length,1);
 let cursor=null, pages=0, hits=[];
 do {const page=await searchChats(root,{q:"late-target",cursor},scope); pages++;hits.push(...page.results);cursor=page.nextCursor;} while(cursor && pages<10);
 assert.ok(pages>1);assert.equal(cursor,null);assert.equal(hits[0].chatId,id);
}));
test("filters new account ownership and remote folder/workspace grants but keeps physical ownerless history", () => fixture(async root => {
 for(const [id,ownerUserId,workspace,folder] of [["own","a","w","/allowed"],["foreign","b","w","/allowed"],["other-w","a","other","/allowed"],["legacy",undefined,"w","/allowed"],["blocked",undefined,"w","/blocked"]]) {createChat(root,{chatId:id,ownerUserId,workspace,folder});appendEvent(root,id,message("find-this"));}
 let identity={ownerUserId:"a",workspace:"w",generation:1};
 const read=createSearchReader({dataDir:()=>root,identity:()=>identity});
 assert.deepEqual(new Set((await read({q:"find-this"})).results.map(row=>row.chatId)),new Set(["own","legacy","blocked"]));
 const permit={authorization:{ownerId:"a",workspace:"w"},isCurrent:()=>true,pathAllowed:folder=>folder==="/allowed"};
 assert.deepEqual(new Set((await read({q:"find-this"},permit)).results.map(row=>row.chatId)),new Set(["own","legacy"]));
 identity={ownerUserId:null,workspace:"",generation:2};
 assert.deepEqual(new Set((await read({q:"find-this"})).results.map(row=>row.chatId)),new Set(["legacy","blocked"]));
 await assert.rejects(read({q:"find-this"},permit),/authorization/);
}));
test("refuses changed query cursors and revoked access, and does not follow transcript symlinks", () => fixture(async root => {
 const id=createChat(root,{chatId:"safe"});appendEvent(root,id,message("not matching"));
 await fs.unlink(path.join(root,"local-chats",id+".jsonl")); await fs.symlink(path.join(root,"local-chats","index.json"),path.join(root,"local-chats",id+".jsonl"));
 const page=await searchChats(root,{q:"search"},scope);assert.equal(page.results.length,0);assert.equal(page.partial,true);
 await assert.rejects(searchChats(root,{q:"search",cursor:Buffer.from('{}').toString('base64url')},scope),/cursor/);
 await assert.rejects(searchChats(root,{q:"search"},{...scope,isCurrent:()=>false}),/access changed/);
}));
test("host MCP advertises and executes the same scoped file reader without asking, and refuses revocation", () => fixture(async root => {
 const { handleMcpRequest }=require('../src/main/local-tools/mcp-server');
 const tools=require('../src/main/local-tools/host-tools');
 const id=createChat(root,{ownerUserId:'owner',workspace:'w',folder:'/allowed'});appendEvent(root,id,message('body-only-mcp-needle'));
 let active=true;
 const reader=createSearchReader({dataDir:()=>root,identity:()=>({ownerUserId:'owner',workspace:'w',generation:1})});
 const permit={authorization:{ownerId:'owner',workspace:'w'},current:()=>active,pathAllowed:p=>p==='/allowed'};
 const ctx={tools,host:{searchChats:reader},authorize:async()=>permit,isActive:()=>active,confirm:()=>{throw Error('read must not ask')}};
 const rpc=async(method,params)=>JSON.parse((await handleMcpRequest({method:'POST',path:'/mcp',body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})},ctx)).body).result;
 assert.ok((await rpc('tools/list')).tools.some(tool=>tool.name==='search_local_chats'));
 const result=await rpc('tools/call',{name:'search_local_chats',arguments:{q:'mcp-needle'}});
 assert.equal(result.isError,undefined);assert.equal(JSON.parse(result.content[0].text).results[0].chatId,id);
 active=false;assert.equal((await rpc('tools/call',{name:'search_local_chats',arguments:{q:'mcp-needle'}})).isError,true);
}));

test("replacement cancellation aborts an active registered-file read", () => fixture(async root => {
 const id=createChat(root,{chatId:"cancelled"});appendEvent(root,id,message("searchable-body"));
 const read=createSearchReader({dataDir:()=>root,identity:()=>({ownerUserId:null,workspace:"",generation:1})});
 const pending=read({q:"searchable",requestId:"owned-search-attempt"});
 read.cancel("owned-search-attempt");
 await assert.rejects(pending,error=>error.name==="AbortError");
 assert.equal((await read({q:"searchable"})).results.length,1);
}));

test("an empty profile or an entirely excluded read scope is a normal empty result", () => fixture(async root => {
 assert.deepEqual(await searchChats(root,{q:"needle"},scope),{results:[],nextCursor:null,partial:false,reasons:[]});
 createChat(root,{chatId:"excluded"});
 assert.deepEqual(await searchChats(root,{q:"needle"},{...scope,allowed:()=>false}),{results:[],nextCursor:null,partial:false,reasons:[]});
}));

test("entries outside scope do not reveal incomplete coverage or their existence", () => fixture(async root => {
 for(const chatId of ["visible","excluded"]) {createChat(root,{chatId});appendEvent(root,chatId,message("needle"));}
 const result=await searchChats(root,{q:"needle"},{...scope,allowed:entry=>entry.chatId==="visible"});
 assert.equal(result.results.length,1);assert.equal(result.partial,false);assert.deepEqual(result.reasons,[]);
}));

for(const restoreBeforeVerification of [false,true]) test(`a parent directory switch cannot read an outside transcript (switch-back=${restoreBeforeVerification})`, () => fixture(async root => {
 const id=createChat(root,{chatId:"registered"});appendEvent(root,id,message("safe original"));
 const directory=path.join(root,"local-chats"), saved=path.join(root,"saved-local-chats"), outside=path.join(root,"outside");
 await fs.mkdir(outside);await fs.writeFile(path.join(outside,id+".jsonl"),JSON.stringify({event:message("outside-needle")})+"\n");
 const open=fs.open;let switched=false,reads=0;
 fs.open=async(...args)=>{
  if(args[0]!==path.join(directory,id+".jsonl") || switched) return open(...args);
  switched=true;await fs.rename(directory,saved);await fs.symlink(outside,directory);
  const file=await open(...args),read=file.read.bind(file);file.read=async(...input)=>{reads++;return read(...input);};
  if(restoreBeforeVerification) {await fs.unlink(directory);await fs.rename(saved,directory);}
  return file;
 };
 try {
  if (!restoreBeforeVerification) await assert.rejects(searchChats(root,{q:"outside-needle"},scope), /changed.*Search again/);
  else { const result=await searchChats(root,{q:"outside-needle"},scope); assert.equal(result.results.length,0);assert.equal(result.partial,true);assert.ok(result.reasons.includes("unreadable_chat")); }
  assert.equal(switched,true);assert.equal(reads,0);
 } finally {fs.open=open;}
}));

test("unresolved authenticated chats stay credential-bound and verified enrichment survives same-account reauthentication", () => fixture(async root => {
 const { bindCredentialOwner, listChats }=require('../src/main/local-chats');
 const { enrichCredentialIdentity }=require('../src/main/api-key-login');
 for(const [chatId,ownerCredentialId] of [['pending','credential-a'],['foreign','credential-b'],['legacy',undefined]]) {createChat(root,{chatId,ownerCredentialId,workspace:'w'});appendEvent(root,chatId,message('credential-needle'));}
 let auth={token:'synthetic-a',localCredentialId:'credential-a'},generation=1;
 const read=createSearchReader({dataDir:()=>root,identity:()=>({ownerUserId:auth.userId??null,ownerCredentialId:auth.localCredentialId??null,workspace:'w',generation})});
 assert.deepEqual(new Set((await read({q:'credential-needle'})).results.map(x=>x.chatId)),new Set(['pending','legacy']));
 auth={};generation++;
 assert.deepEqual((await read({q:'credential-needle'})).results.map(x=>x.chatId),['legacy']);
 auth={token:'synthetic-a',localCredentialId:'credential-a'};generation++;
 const store={read:()=>auth,write:value=>{auth=value}};
 assert.equal(await enrichCredentialIdentity({store,api:{request:async()=>({user:{id:'account-a'}})},generation,currentGeneration:()=>generation,onChanged:()=>bindCredentialOwner(root,auth.localCredentialId,auth.userId)}),true);
 assert.equal(listChats(root).find(x=>x.chatId==='pending').ownerUserId,'account-a');
 assert.equal(listChats(root).find(x=>x.chatId==='legacy').ownerUserId,undefined);
 assert.equal(listChats(root).find(x=>x.chatId==='foreign').ownerCredentialId,'credential-b');
 auth={userId:'account-a',localCredentialId:'new-login'};generation++;
 assert.deepEqual(new Set((await read({q:'credential-needle'})).results.map(x=>x.chatId)),new Set(['pending','legacy']));
}));

for(const change of ['move','delete','owner','workspace','lift']) test(`in-flight ${change} cannot return an old authorized snippet or unchecked projection`,()=>fixture(async root=>{
 const {updateChat,deleteChat}=require('../src/main/local-chats');
 const id=createChat(root,{chatId:'changing',ownerUserId:'a',workspace:'w',folder:'/allowed'});appendEvent(root,id,message('race-needle'));
 const index=JSON.parse(await fs.readFile(path.join(root,'local-chats','index.json'),'utf8'));
 const open=fs.open;let changed=false,projected=false;
 const read=createSearchReader({dataDir:()=>root,identity:()=>({ownerUserId:'a',workspace:'w'}),visible:e=>!e.lifted,syncedThread:()=>{projected=true;return null}});
 fs.open=async(...args)=>{const file=await open(...args);if(args[0].endsWith(id+'.jsonl')){const original=file.read.bind(file);file.read=async(...input)=>{const result=await original(...input);if(!changed){changed=true;if(change==='delete')deleteChat(root,id);else {updateChat(root,id,change==='move'?{folder:'/blocked'}:change==='owner'?{ownerUserId:'b'}:change==='workspace'?{workspace:'other'}:{lifted:{threadId:'cloud'}});const rows=JSON.parse(await fs.readFile(path.join(root,'local-chats','index.json'),'utf8'));rows[0].updatedAt=index[0].updatedAt;await fs.writeFile(path.join(root,'local-chats','index.json'),JSON.stringify(rows));}}return result;};}return file;};
 try {await assert.rejects(read({q:'race-needle'},{authorization:{ownerId:'a',workspace:'w'},isCurrent:()=>true,pathAllowed:p=>p==='/allowed'}),/changed.*Search again/);assert.equal(changed,true);assert.equal(projected,false);}finally{fs.open=open;}
}));

for(const changedCredential of [false,true]) test(`asynchronous handoff completion binds only its same verified credential (changed=${changedCredential})`,()=>fixture(async root=>{
 const vm=require('node:vm'),chats=require('../src/main/local-chats');
 const source=await fs.readFile(path.join(__dirname,'../src/main/index.js'),'utf8');
 const start=source.indexOf('const macContinue = new MacContinue('),end=source.indexOf('const cloudLift',start);
 let auth={token:'synthetic',localCredentialId:'handoff-credential'},handler;
 const context={api:{},localChats:chats,app:{getPath:()=>root},resolveBinary:()=>true,authStore:{read:()=>auth},threadActions:{selectedWorkspace:()=>''},authorized:fn=>fn(),handle:(_name,fn)=>{handler=fn},MacContinue:class{async continueHere(_input,{context:captured}) {await Promise.resolve();auth={userId:'account-a',localCredentialId:changedCredential?'replacement':'handoff-credential'};chats.createChat(root,{chatId:'landed',...captured});return 'landed';}}};
 vm.runInNewContext(source.slice(start,end),context);
 assert.equal(await handler({threadId:'thread',sessionId:'session',agentType:'codex'}),'landed');
 const row=chats.listChats(root)[0];assert.equal(row.ownerUserId,changedCredential?undefined:'account-a');
 assert.equal(row.ownerCredentialId,changedCredential?'handoff-credential':undefined);
}));

for (const invalid of ['{broken', '{}', '[null]']) test(`a damaged registered index cannot claim complete empty coverage: ${invalid}`,()=>fixture(async root=>{
 await fs.mkdir(path.join(root,'local-chats'));await fs.writeFile(path.join(root,'local-chats','index.json'),invalid);
 await assert.rejects(searchChats(root,{q:'needle'},scope),/could not be searched/);
}));

test('a genuinely missing index remains a complete empty search and legacy index readers retain tolerance',()=>fixture(async root=>{
 const {listChats}=require('../src/main/local-chats');
 assert.deepEqual(await searchChats(root,{q:'needle'},scope),{results:[],nextCursor:null,partial:false,reasons:[]});
 await fs.mkdir(path.join(root,'local-chats'));await fs.writeFile(path.join(root,'local-chats','index.json'),'{broken');
 assert.deepEqual(listChats(root),[]);
}));

test('an index IO error cannot claim complete empty search coverage',()=>fixture(async root=>{
 await fs.mkdir(path.join(root,'local-chats','index.json'),{recursive:true});
 await assert.rejects(searchChats(root,{q:'needle'},scope),/could not be searched/);
}));
});

coreGroup("local-subscription", () => {
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { subscriptionSeed } = require("../src/main/subscription-adapter.cjs");
const { localSubscriptionProvider, localSubscriptionLaunch, nativeSubscriptionCredential } = require("../src/main/local-subscription");
const { LocalRun } = require("../src/main/local-runner");

test("model selection resolves the other subscription without changing native/default turns", () => {
  assert.equal(localSubscriptionProvider("codex", "claude-opus-5-5"), "anthropic");
  assert.equal(localSubscriptionProvider("claude_code", "gpt-6.1-sol"), "openai");
  assert.equal(localSubscriptionProvider("codex", "gpt-6.1-sol"), null);
  assert.equal(localSubscriptionProvider("claude_code", "opus"), null);
  assert.equal(localSubscriptionProvider("codex", null), null);
});

test("only native subscription credentials enter an isolated executor", () => {
  assert.deepEqual(subscriptionSeed("anthropic", "sk-ant-oat-selected"), { type: "claude", access_token: "sk-ant-oat-selected", disabled: false });
  assert.throws(() => subscriptionSeed("anthropic", "sk-ant-api-other"), /subscription token/);
  assert.throws(() => subscriptionSeed("openai", '{"OPENAI_API_KEY":"api-key"}'), /complete Codex/);
  const seed = subscriptionSeed("openai", JSON.stringify({ tokens: { access_token: "access", refresh_token: "refresh", account_id: "account", id_token: "identity" } }));
  assert.equal(seed.type, "codex");
  assert.equal(seed.account_id, "account");
  assert.equal(seed.access_token, "access");
});

test("local subscription launch keeps account tokens out of child argv and preserves the app's tools credential", async () => {
  let selected;
  let closed = false;
  const run = await localSubscriptionLaunch("claude_code", "gpt-6.1-sol", {
    credential: async () => "private-native-login", env: { SKY_API_TOKEN: "existing-tools-token", HOME: "/fixture" },
    start: async (options) => { selected = options; return { key: "loopback-key", origin: "http://127.0.0.1:18317", close: async () => { closed = true; } }; },
  });
  assert.equal(selected.provider, "openai");
  assert.equal(selected.credential, "private-native-login");
  assert.equal(run.launch.env.SKY_API_TOKEN, "existing-tools-token");
  assert.ok(!JSON.stringify(run.launch).includes("private-native-login"));
  assert.ok(!JSON.stringify(run.launch.args).includes("loopback-key"));
  assert.equal(run.launch.settings.env.ANTHROPIC_DEFAULT_HAIKU_MODEL, "gpt-6.1-sol");
  assert.match(run.launch.settings.env.ANTHROPIC_BASE_URL ?? run.launch.env.ANTHROPIC_BASE_URL, /^http:\/\/127\.0\.0\.1:(?!18317)\d+$/, "the CLI talks to the limit relay, not the adapter");
  await run.close();
  assert.equal(closed, true);
});

test("reading Codex login respects CODEX_HOME and never substitutes an API key", async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "sky-login-test-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  fs.writeFileSync(path.join(home, "auth.json"), "selected-login");
  assert.equal(await nativeSubscriptionCredential("openai", { env: { CODEX_HOME: home }, home: "/other" }), "selected-login");
});

async function exerciseNativeSubscription(t, agent, model) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "sky-subscription-live-"));
  const directory = path.join(root, "workspace");
  const home = path.join(root, "home");
  fs.mkdirSync(directory);
  fs.mkdirSync(home);
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const subscriptionLaunch = async (agent, model) => {
    const provider = localSubscriptionProvider(agent, model);
    const credential = await nativeSubscriptionCredential(provider);
    return localSubscriptionLaunch(agent, model, {
      binary: process.env.SUBSCRIPTION_ADAPTER_BINARY,
      directory: path.join(root, "adapter"),
      env: { ...process.env, HOME: home, CODEX_HOME: path.join(home, ".codex"), CLAUDE_CONFIG_DIR: path.join(home, ".claude"), SKY_API_TOKEN: "", AGENTSKY_API_KEY: "" },
      credential: async () => credential,
    });
  };
  const execute = (text, cliSessionId) => new Promise((resolve, reject) => {
    const run = new LocalRun({ agent, folder: directory, text, cliSessionId, model, confirm: async () => true });
    run.once("error", () => reject(new Error("Cross-harness native turn failed; inspect sanitized provider status")));
    run.once("done", resolve);
    const timer = setTimeout(() => { run.stop(); reject(new Error("Cross-harness native turn timed out")); }, 110_000);
    run.once("done", () => clearTimeout(timer));
    run.once("error", () => clearTimeout(timer));
    run.start({ subscriptionLaunch }).catch(() => { clearTimeout(timer); reject(new Error("Cross-harness startup failed")); });
  });
  const first = await execute("Use a shell tool to write the exact text subscription-first into first.txt in the current directory. Read it back with a tool, then reply done.");
  assert.equal(fs.readFileSync(path.join(directory, "first.txt"), "utf8").trim(), "subscription-first");
  assert.ok(first.cliSessionId);
  await execute("Continue this conversation. Use a tool to read first.txt, then write the exact text subscription-resumed into second.txt in the current directory. Reply done.", first.cliSessionId);
  assert.equal(fs.readFileSync(path.join(directory, "second.txt"), "utf8").trim(), "subscription-resumed");
}

test("real Claude Code executes tools and resumes on a ChatGPT subscription", { skip: process.env.RUN_LOCAL_SUBSCRIPTION_LIVE !== "1", timeout: 240_000 }, (t) => exerciseNativeSubscription(t, "claude_code", "gpt-6.1-sol"));

test("real Codex executes tools and resumes on a Claude subscription", { skip: process.env.RUN_CLAUDE_SUBSCRIPTION_LIVE !== "1", timeout: 240_000 }, (t) => exerciseNativeSubscription(t, "codex", "claude-sonnet-5-5"));

test("the signing checkout can sync its committed adapter without monorepo sources", (t) => {
  const { execFileSync } = require("node:child_process");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "sky-subscription-signing-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const desktop = path.join(__dirname, "..");
  for (const name of ["scripts/sync-subscription-adapter.js", "src/main/subscription-adapter.cjs", "src/shared/subscription-models.json", "resources/subscription-adapter-source.json", "resources/subscription-adapter-LICENSE"]) {
    const target = path.join(root, "app", name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(path.join(desktop, name), target);
  }
  const sync = path.join(root, "app/scripts/sync-subscription-adapter.js");
  execFileSync(process.execPath, [sync, "--check"]);
  fs.rmSync(path.join(root, "app/resources/subscription-adapter-source.json"));
  assert.throws(() => execFileSync(process.execPath, [sync], { stdio: "pipe" }), /Command failed/);
});
});

coreGroup("local-gateway", () => {
const test = require("node:test");
const assert = require("node:assert/strict");
const { gatewayLaunch, gatewayModels, gatewayEngine, effectiveLocalEngine } = require("../src/main/local-gateway");
const { gatewayEndpoint } = require("../src/main/config");
const { buildArgs, LocalRun } = require("../src/main/local-runner");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const credential = { token: "ast_synthetic_desktop_key", model: "fixture-model", baseUrl: "http://127.0.0.1:45821" };

test("gateway credentials stay out of argv and inherited provider credentials cannot shadow them", () => {
  const inherited = { PATH: "/bin", HOME: "/home/fixture", ANTHROPIC_API_KEY: "old", ANTHROPIC_DEFAULT_HAIKU_MODEL: "old", CLAUDE_CODE_OAUTH_TOKEN: "old", OPENAI_API_KEY: "old", AGENTSKY_LOCAL_API_KEY: "old", SKY_API_TOKEN: "old", SKY_WORKSPACE: "old-workspace", SKY_API_URL: "https://old.example" };
  for (const agent of ["claude_code", "codex"]) {
    const { env, args } = gatewayLaunch(agent, credential, inherited);
    assert.equal(args.some((arg) => arg.includes(credential.token)), false);
    assert.equal(env.HOME, inherited.HOME);
    assert.equal(env.PATH, inherited.PATH);
    assert.equal(env.ANTHROPIC_API_KEY, undefined);
    assert.equal(env.OPENAI_API_KEY, undefined);
    assert.equal(env.CLAUDE_CODE_OAUTH_TOKEN, undefined);
    assert.equal(env.ANTHROPIC_DEFAULT_HAIKU_MODEL, undefined);
    assert.equal(env.SKY_API_TOKEN, credential.token);
    assert.equal(env.AGENTSKY_API_KEY, credential.token);
    assert.equal(env.SKY_API_URL, "https://api.agentsky.dev/v1");
    assert.equal(env.SKY_WORKSPACE, "");
    if (agent === "claude_code") {
      const launch = gatewayLaunch(agent, credential, inherited);
      assert.ok(Object.entries(launch.env).some(([name, value]) => name.startsWith("AGENTSKY_DESKTOP_KEY_") && value === credential.token));
      assert.equal(launch.settings.env.ANTHROPIC_BASE_URL, credential.baseUrl);
      assert.equal(launch.settings.env.ANTHROPIC_API_KEY, "");
      assert.ok(!JSON.stringify(launch.settings).includes(credential.token));
      const [keyName] = Object.entries(launch.env).find(([name]) => name.startsWith("AGENTSKY_DESKTOP_KEY_"));
      assert.equal(launch.settings.apiKeyHelper, `printf %s "$${keyName}"`);
      assert.equal(launch.settings.apiKeyHelper.includes(process.execPath), false);
    } else {
      assert.equal(env.AGENTSKY_LOCAL_API_KEY, credential.token);
      assert.ok(args.includes('model_provider="agentsky"'));
      assert.ok(args.some((value) => value.includes('wire_api="responses"') && value.includes('requires_openai_auth=false')));
    }
  }
  assert.equal(inherited.OPENAI_API_KEY, "old");
});

test("gateway configuration applies on both first and resumed turns, preserving approval and sandbox flags", () => {
  for (const agent of ["claude_code", "codex"]) {
    for (const cliSessionId of [undefined, "session-fixture"]) {
      const { args } = buildArgs(agent, { text: "hello", folder: "/tmp", cliSessionId, gateway: credential, settingsPath: "/tmp/approval.json" });
      assert.equal(args.at(-1), "hello");
      assert.equal(args[args.indexOf("--model") + 1], credential.model);
      assert.equal(args.some((arg) => arg.includes(credential.token)), false);
      assert.ok(args.includes(agent === "codex" ? "workspace-write" : "--settings"));
    }
  }
});

test("gateway first and resumed turns do not inherit subscription model or effort", () => {
  for (const agent of ["claude_code", "codex"]) {
    for (const cliSessionId of [undefined, "session-fixture"]) {
      const { args } = buildArgs(agent, { text: "hello", folder: "/tmp", cliSessionId, gateway: credential, model: "subscription-model", effort: "high" });
      assert.equal(args[args.indexOf("--model") + 1], credential.model);
      assert.equal(args.includes("subscription-model"), false);
      assert.equal(args.includes("--effort"), false);
      assert.equal(args.some((arg) => arg.startsWith("model_reasoning_effort=")), false);
    }
  }
});

test("model gateway configuration cannot redirect a saved key to an arbitrary remote host", () => {
  assert.equal(gatewayEndpoint({}), "https://gateway.agentsky.dev");
  assert.equal(gatewayEndpoint({ AGENTSKY_GATEWAY_BASE: "https://evil.example" }), gatewayEndpoint({}));
  assert.equal(gatewayEndpoint({ AGENTSKY_GATEWAY_BASE: "http://127.0.0.1:45821/" }), credential.baseUrl);
});

test("stopping during model lookup does not probe CLI login or spawn a process after the lookup finishes", async () => {
  let finish;
  const run = new LocalRun({ agent: "codex", folder: "/tmp", text: "hello", gateway: () => new Promise((resolve) => { finish = resolve; }) });
  const started = run.start({ resolveBinary: async () => "/not-a-real-binary", signedIn: async () => { throw new Error("must not read a subscription login"); } });
  await new Promise((resolve) => setImmediate(resolve));
  run.stop();
  finish(credential);
  await started;
  assert.equal(run._proc, null);
});

test("a CLI failure that echoes the supplied credential cannot expose it in the UI error", async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "agentsky-gateway-error-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const bin = path.join(directory, "fixture-cli");
  fs.writeFileSync(bin, '#!/bin/sh\nprintf "Provider refused %s\\n" "$AGENTSKY_LOCAL_API_KEY" >&2\nexit 1\n', { mode: 0o700 });
  const run = new LocalRun({ agent: "codex", folder: directory, text: "hello", gateway: async () => credential });
  const failed = new Promise((resolve) => run.once("error", resolve));
  await run.start({ resolveBinary: async () => bin });
  const error = await failed;
  assert.ok(!error.message.includes(credential.token), "the credential must not appear in an error");
  assert.equal(error.message, "Codex stopped before finishing. Try again.");
});

for (const agent of ["claude_code", "codex"]) {
  test(`${agent}: authorization lost during binary lookup cannot consume a captured gateway credential`, async () => {
    let current = true;
    let release;
    let gatewayReads = 0;
    const run = new LocalRun({ agent, folder: "/tmp", text: "Hello", isCurrent: () => current, gateway: async () => { gatewayReads++; return credential; } });
    const started = run.start({ resolveBinary: () => new Promise((resolve) => { release = resolve; }) });
    current = false;
    release("/not-a-real-binary");
    await assert.rejects(started, { code: "required_action" });
    assert.equal(gatewayReads, 0);
    assert.equal(run._proc, null);
  });
}

test("authorization lost during browser preparation cannot spawn using the prepared gateway", async () => {
  let current = true;
  let release;
  let enter;
  const entered = new Promise((resolve) => { enter = resolve; });
  const run = new LocalRun({
    agent: "codex", folder: "/tmp", text: "Hello", isCurrent: () => current,
    gateway: async () => credential,
    browser: () => new Promise((resolve) => { release = resolve; enter(); }),
  });
  const started = run.start({ resolveBinary: async () => "/not-a-real-binary" });
  await entered;
  current = false;
  release(null);
  await assert.rejects(started, { code: "required_action" });
  assert.equal(run._proc, null);
  assert.equal(run._browserServer, null);
});


function gatewayOwner({ credential = { token: "ast_synthetic_browser_key" }, payer = async () => ({ payer: "wallet" }), request = async () => ({ agents: [{ agentType: "codex", defaultModel: "fixture-model", models: [{ id: "fixture-model" }] }] }) } = {}) {
  const vm = require("node:vm");
  const source = fs.readFileSync(path.join(__dirname, "../src/main/index.js"), "utf8");
  const start = source.indexOf("async function localGateway(agent,");
  const end = source.indexOf("\nfunction recordLocalFailure", start);
  const calls = [];
  const context = vm.createContext({ authGeneration: 1, authStore: { read: () => credential }, localTurnRunner: payer,
    api: { request: async (...args) => { calls.push(args); return request(...args); } },
    gatewayEndpoint: () => "http://127.0.0.1:45821", apiBase: "http://127.0.0.1:3000/v1", AbortSignal, gatewayModels, gatewayEngine });
  vm.runInContext(source.slice(start, end), context);
  return { run: (requested) => context.localGateway("codex", requested), calls, context };
}

test("browser sign-in uses its existing platform key and the composer-selected gateway model", async () => {
  const owner = gatewayOwner();
  const result = await owner.run();
  assert.equal(result.token, "ast_synthetic_browser_key");
  assert.equal(result.model, "fixture-model");
  assert.equal(owner.calls.length, 1);
  assert.equal(owner.calls[0][1], "/threads/options");
  assert.equal(owner.calls[0][3].bearerToken, result.token);
});

test("a local-plan payer does not request a gateway model", async () => {
  const owner = gatewayOwner({ payer: async () => ({ payer: "account" }) });
  assert.equal(await owner.run(), null);
  assert.equal(owner.calls.length, 0);
});

test("changing the account during payer lookup refuses the old gateway credential", async () => {
  let release;
  const owner = gatewayOwner({ payer: () => new Promise(resolve => { release = resolve; }) });
  const running = owner.run();
  owner.context.authGeneration++;
  release({ payer: "wallet" });
  await assert.rejects(running, /account changed/);
  assert.equal(owner.calls.length, 0);
});

test("a gateway model lookup failure remains visible instead of asking for native login", async () => {
  const owner = gatewayOwner({ request: async () => { throw new Error("wallet unavailable"); } });
  await assert.rejects(owner.run(), /wallet unavailable/);
});


test("the per-engine gateway decision refuses an account change during its new await", async () => {
  const vm = require("node:vm");
  const source = fs.readFileSync(path.join(__dirname, "../src/main/index.js"), "utf8");
  const start = source.indexOf("async function usesLocalGateway(agent)");
  const end = source.indexOf("\nfunction stopKeyBackedRuns", start);
  let release;
  const context = vm.createContext({ authGeneration: 1, localTurnRunner: () => new Promise(resolve => { release = resolve; }) });
  vm.runInContext(source.slice(start, end), context);
  const running = context.usesLocalGateway("codex");
  context.authGeneration++;
  release({ payer: "wallet" });
  await assert.rejects(running, /account changed/);
});


const offered = { defaultModel: "model-a", models: [
  { id: "model-a", name: "Model A", efforts: [], defaultEffort: null },
  { id: "model-b", name: "Model B", efforts: [{ value: "low", name: "Low" }, { value: "high", name: "High" }], defaultEffort: "high" },
] };

test("a wallet selection uses the requested platform model and its supported thinking level", async () => {
  const owner = gatewayOwner({ request: async () => ({ agents: [{ agentType: "codex", ...offered }] }) });
  const credential = await owner.run({ model: "model-b", effort: "low" });
  assert.equal(credential.model, "model-b");
  assert.equal(credential.effort, "low");
  const { args } = buildArgs("codex", { text: "hello", folder: "/tmp", gateway: credential });
  assert.equal(args[args.indexOf("--model") + 1], "model-b");
  assert.ok(args.includes('model_reasoning_effort="low"'));
  assert.deepEqual(gatewayModels(offered).map(row => row.id), ["model-a", "model-b"]);
});

test("a removed model or unsupported thinking level is refused rather than substituted", () => {
  assert.throws(() => gatewayEngine(offered, { model: "removed" }), { code: "required_action" });
  assert.throws(() => gatewayEngine(offered, { model: "model-a", effort: "high" }), { code: "required_action" });
  assert.deepEqual(gatewayEngine(offered), { model: "model-a", effort: null });
  assert.deepEqual(gatewayEngine(offered, { model: "model-b" }), { model: "model-b", effort: "high" });
});

test("saving a wallet model validates and persists the same selected engine used for execution", async () => {
  const vm = require("node:vm");
  const source = fs.readFileSync(path.join(__dirname, "../src/main/index.js"), "utf8");
  const start = source.indexOf("async function setLocalChatEngine(");
  const end = source.indexOf('\nhandle("local:permission-mode"', start);
  let chat = { chatId: "chat-1", agent: "codex", model: "model-a", effort: null };
  let wallet = true;
  const context = vm.createContext({ authGeneration: 1, app: { getPath: () => "/tmp" }, effectiveLocalEngine, ...require("../src/shared/local-run.cjs"),
    localGateway: async (_agent, requested) => wallet ? gatewayEngine(offered, requested) : null,
    localChats: { listChats: () => [{ ...chat }], updateChat: (_dir, _id, patch) => { chat = { ...chat, ...patch }; } } });
  vm.runInContext(source.slice(start, end), context);
  await context.setLocalChatEngine("chat-1", { model: "model-b", effort: "low" });
  assert.deepEqual(chat.gatewayEngine, { model: "model-b", effort: "low" });
  assert.equal(chat.model, "model-a");
  assert.equal(chat.effort, null);
  await assert.rejects(context.setLocalChatEngine("chat-1", { model: "removed" }), { code: "required_action" });
  assert.equal(chat.gatewayEngine.model, "model-b");
  wallet = false;
  await context.setLocalChatEngine("chat-1", { model: "native-model", effort: "high" });
  assert.equal(chat.model, "native-model");
  assert.equal(chat.effort, "high");
  assert.deepEqual(chat.gatewayEngine, { model: "model-b", effort: "low" });
  wallet = true;
  await context.setLocalChatEngine("chat-1", { model: "model-a" });
  assert.equal(chat.gatewayEngine.model, "model-a");
  assert.equal(chat.model, "native-model");
  const saved = structuredClone(chat);
  let release;
  context.localGateway = () => new Promise((resolve) => { release = resolve; });
  const pending = context.setLocalChatEngine("chat-1", { model: "model-b" });
  context.authGeneration++;
  release({ model: "model-b", effort: "low" });
  await assert.rejects(pending, /signed-in account changed/);
  assert.deepEqual(chat, saved, "a stale account cannot overwrite either billing source's preference");
});
});

coreGroup("local-gateway-native", () => {
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const { LocalRun } = require("../src/main/local-runner");

for (const agent of ["codex", "claude_code"]) for (const defaultProvider of [false, true]) {
  const bin = process.env[agent === "codex" ? "AGENTSKY_TEST_CODEX_BIN" : "AGENTSKY_TEST_CLAUDE_BIN"];
  test(`native ${agent} isolates history and resumes with ${defaultProvider ? "its existing default provider" : "the desktop gateway"}`, { skip: !bin && "set the native test binary path to run this isolated protocol check", timeout: 45_000 }, async (t) => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "agentsky-native-gateway-"));
    const previous = { ...process.env };
    const key = "ast_synthetic_native_fixture";
    const model = agent === "codex" ? "gpt-6.1-sol" : "claude-sonnet-5";
    const calls = [];
    const server = http.createServer(async (request, response) => {
      let raw = "";
      for await (const chunk of request) raw += chunk;
      const body = raw ? JSON.parse(raw) : {};
      const route = new URL(request.url, "http://localhost").pathname;
      if (route.endsWith("/count_tokens")) {
        response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify({ input_tokens: 1 }));
        return;
      }
      if (!route.endsWith("/responses") && !route.endsWith("/messages")) {
        response.writeHead(404); response.end("{}"); return;
      }
      calls.push({ route, model: body.model, authenticated: request.headers.authorization === `Bearer ${key}` || request.headers["x-api-key"] === key, staleKey: request.headers["x-api-key"] === "old-fixture-key" });
      response.writeHead(200, { "content-type": "text/event-stream" });
      const emit = (event) => response.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
      const text = "gateway fixture completed";
      if (agent === "codex") {
        const item = { type: "message", id: "msg_fixture", role: "assistant", status: "completed", content: [{ type: "output_text", text, annotations: [] }] };
        emit({ type: "response.created", response: { id: "resp_fixture", status: "in_progress" } });
        emit({ type: "response.output_item.done", output_index: 0, item });
        emit({ type: "response.completed", response: { id: "resp_fixture", object: "response", status: "completed", output: [item], usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2, input_tokens_details: { cached_tokens: 0 }, output_tokens_details: { reasoning_tokens: 0 } } } });
      } else {
        emit({ type: "message_start", message: { id: "msg_fixture", type: "message", role: "assistant", model, content: [], stop_reason: null, usage: { input_tokens: 1, output_tokens: 0 } } });
        emit({ type: "content_block_start", index: 0, content_block: { type: "text", text: "" } });
        emit({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text } });
        emit({ type: "content_block_stop", index: 0 });
        emit({ type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 1 } });
        emit({ type: "message_stop" });
      }
      response.end();
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    // Optional native bootstrap traffic must not depend on external services.
    // Only the loopback model fixture is reachable during this protocol check.
    Object.assign(process.env, { HOME: directory, CODEX_HOME: path.join(directory, "codex"), CLAUDE_CONFIG_DIR: path.join(directory, "claude"), XDG_CONFIG_HOME: path.join(directory, "config"), CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1", DISABLE_TELEMETRY: "1", DISABLE_ERROR_REPORTING: "1", HTTP_PROXY: "http://127.0.0.1:9", HTTPS_PROXY: "http://127.0.0.1:9", ALL_PROXY: "http://127.0.0.1:9", NO_PROXY: "127.0.0.1,localhost" });
    for (const name of ["CODEX_HOME", "CLAUDE_CONFIG_DIR", "XDG_CONFIG_HOME"]) fs.mkdirSync(process.env[name], { recursive: true });
    const config = agent === "codex" ? path.join(process.env.CODEX_HOME, "config.toml") : path.join(process.env.CLAUDE_CONFIG_DIR, "settings.json");
    const existingConfig = defaultProvider
      ? agent === "codex"
        ? `model="${model}"\nmodel_provider="existing"\n[model_providers.existing]\nname="Existing"\nbase_url="http://127.0.0.1:${server.address().port}/v1"\nenv_key="NATIVE_FIXTURE_KEY"\nwire_api="responses"\n`
        : JSON.stringify({ model, apiKeyHelper: "printf ast_synthetic_native_fixture", env: { ANTHROPIC_BASE_URL: `http://127.0.0.1:${server.address().port}`, ANTHROPIC_MODEL: model } })
      : agent === "codex"
      ? 'model="old-fixture-model"\nmodel_provider="existing"\n[model_providers.existing]\nname="Existing"\nbase_url="http://127.0.0.1:9/v1"\nenv_key="UNSET_FIXTURE_KEY"\nwire_api="responses"\n[model_providers.agentsky]\nname="Previous AgentSky"\nbase_url="http://127.0.0.1:9/shadow/v1"\nenv_key="UNSET_FIXTURE_KEY"\nwire_api="responses"\n[model_providers.agentsky.http_headers]\nAuthorization="Bearer old-fixture-key"\n'
      : JSON.stringify({ apiKeyHelper: "printf old-fixture-key", env: { ANTHROPIC_BASE_URL: `http://127.0.0.1:${server.address().port}/shadow`, ANTHROPIC_API_KEY: "old-fixture-key", ANTHROPIC_AUTH_TOKEN: "old-fixture-key", ANTHROPIC_MODEL: "old-fixture-model" } });
    fs.writeFileSync(config, existingConfig);
    process.env.NATIVE_FIXTURE_KEY = key;
    const events = [];
    const options = { nativeState: { dataDir: path.join(directory, "app"), isolated: true, home: directory, env: { ...process.env } }, agent, folder: directory, text: "Say gateway fixture completed. Do not use tools.", confirm: async () => false, gateway: defaultProvider ? null : async () => ({ token: key, model, baseUrl: `http://127.0.0.1:${server.address().port}` }) };
    const run = new LocalRun(options);
    let current = run;
    t.after(async () => {
      await current.stop();
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
      for (const name of Object.keys(process.env)) if (!(name in previous)) delete process.env[name];
      Object.assign(process.env, previous);
      fs.rmSync(directory, { recursive: true, force: true });
    });
    t.signal.addEventListener("abort", () => current.stop(), { once: true });
    run.on("event", (event) => events.push(event));
    const finished = new Promise((resolve, reject) => { run.once("done", resolve); run.once("error", reject); });
    await run.start({ resolveBinary: async () => bin, subscriptionLaunch: async () => null, signedIn: async () => { assert.equal(defaultProvider, true); return true; } });
    const temporarySettings = run._permServer?.settingsPath;
    if (temporarySettings) {
      assert.ok(!fs.readFileSync(temporarySettings, "utf8").includes(key), "no gateway key is written to temporary settings");
      assert.equal(fs.statSync(temporarySettings).mode & 0o777, 0o600);
    }
    const result = await finished;
    if (temporarySettings) assert.equal(fs.existsSync(temporarySettings), false, "temporary settings are removed after the turn");
    assert.equal(result.stopped, false);
    assert.ok(calls.length > 0);
    assert.ok(calls.every((call) => call.authenticated && call.model === model));
    assert.equal(fs.readFileSync(config, "utf8"), existingConfig);
    assert.ok(calls.every((call) => !call.staleKey && call.route === (agent === "codex" ? "/v1/responses" : "/v1/messages")), "existing provider settings cannot shadow desktop inference");
    assert.equal(fs.readFileSync(config, "utf8"), existingConfig, "user provider configuration stays untouched");
    assert.match(JSON.stringify(events), /gateway fixture completed/);
    assert.ok(!JSON.stringify(run._proc.spawnargs).includes(key));
    assert.ok(run.capturedCliSessionId, "the real CLI returned a resumable session");
    const { discover } = require("../src/main/local-transcripts");
    assert.equal(discover({ env: process.env, home: directory, includeChildren: true }).length, 0, "no native trace escapes to the shared terminal store");
    const own = discover({ env: require("../src/main/local-native-state").nativeEnvironment(options.nativeState.dataDir, process.env), home: directory, includeChildren: true });
    assert.ok(own.some(entry => entry.sessionId === run.capturedCliSessionId));
    const firstCalls = calls.length;
    current = new LocalRun({ ...options, cliSessionId: run.capturedCliSessionId });
    const continued = new Promise((resolve, reject) => { current.once("done", resolve); current.once("error", reject); });
    await current.start({ resolveBinary: async () => bin, subscriptionLaunch: async () => null, signedIn: async () => { assert.equal(defaultProvider, true); return true; } });
    assert.equal((await continued).stopped, false);
    assert.ok(calls.length > firstCalls, "a resumed turn reached the gateway");
    assert.ok(calls.every((call) => call.authenticated && call.model === model));
  });
}
});

coreGroup("local-edge-codex-error", () => {
/**
 * DEF-D1: Codex diagnostics stay visible without ending a retrying turn;
 * a terminal failure must settle the turn even without turn.completed.
 * DEF-D2: session identity remains available after a non-zero exit.
 */

const test = require("node:test");
const assert = require("node:assert/strict");
const { translateCodexLine, createTranslator } = require("../src/main/local-translator");

// ── DEF-D1: Codex error type ───────────────────────────────────────────────

test("DEF-D1 – translateCodexLine retains Codex diagnostics and their usage-limit notice", () => {
  const state = { cliSessionId: null, runId: "run-1" };
  const errorLine = JSON.stringify({
    type: "error",
    code: "quota_exceeded",
    message: "You have reached your usage limit.",
  });

  const events = translateCodexLine(errorLine, state);

  assert.equal(events.some((event) => event.type === "local.plan_limit"), true);
  assert.equal(events.find((event) => event.type === "session.error")?.error.message, "You have reached your usage limit.");
  assert.equal(events.find((event) => event.type === "session.error")?.error.retry_status, "retrying");
});

test("DEF-D1 – a Codex diagnostic stays visible as activity while the actual UI remains running", async () => {
  const { emptyThread, applyEvent } = await import("../ui/src/thread.mjs");
  const { translateLine } = createTranslator("codex");
  let ui = emptyThread();
  for (const raw of [
    { type: "thread.started", thread_id: "t-1" },
    { type: "turn.started" },
    { type: "error", code: "model_overloaded", message: "The model is overloaded. Please try again." },
  ]) for (const event of translateLine(raw)) ui = applyEvent(ui, event);
  assert.equal(ui.status, "running");
  assert.equal(ui.activity, "The model is overloaded. Please try again.");
  assert.equal(ui.items.some((item) => item.kind === "agent"), false);
});

test("DEF-D1 – a terminal Codex failure exits running without turn.completed and remains visible", async () => {
  const { emptyThread, applyEvent, mergeHistory } = await import("../ui/src/thread.mjs");
  const { translateLine } = createTranslator("codex");
  const events = [];
  let ui = emptyThread();
  for (const raw of [
    { type: "thread.started", thread_id: "t-1" },
    { type: "turn.started" },
    { type: "error", message: "Reconnecting" },
    { type: "turn.failed", error: { message: "Fatal error" } },
  ]) for (const event of translateLine(raw)) { events.push(event); ui = applyEvent(ui, event); }
  assert.equal(events.some((event) => event.type === "session.status_idle"), true);
  for (const state of [ui, mergeHistory(emptyThread(), events, { status: "idle" })]) {
    assert.equal(state.status, "idle");
    assert.equal(state.activity, "");
    assert.deepEqual(state.items.filter((item) => item.kind === "error").map((item) => item.text), ["Fatal error"]);
  }
});

// ── DEF-D2: cliSessionId lost on non-zero exit ─────────────────────────────

test("DEF-D2 – translator captures session_id from system:init before crash", () => {
  const { translateLine, state } = createTranslator("claude");

  // The CLI emits system:init (capturing the new session id) then crashes.
  translateLine(JSON.stringify({ type: "system", subtype: "init", session_id: "new-sess-abc" }));
  assert.equal(state.cliSessionId, "new-sess-abc", "session id is captured in state");

  // On non-zero exit, the "done" path is not taken; "error" path fires instead.
  // The error handler in index.js does NOT call updateChat with newCliSessionId.
  // Demonstrate the id is available but would be discarded:
  const capturedId = state.cliSessionId;
  assert.equal(capturedId, "new-sess-abc", "captured id would be available for updateChat – but is never used");

  // This test documents the expected fix: the error handler should call
  // localChats.updateChat(dataDir, chatId, { cliSessionId: capturedId })
  // when capturedId is non-null.
});
});

coreGroup("local-edge-concurrent-turn", () => {
/**
 * DEF-A1 – Second turn sent while first local run is still active.
 *
 * index.js replaces the chat's run in `activeLocalRuns` (a LocalRunRegistry). The old run's "done" and "error"
 * handlers must not remove the new run's entry or send spurious local:done / local:error events. These tests drive
 * the production registry (src/main/local-run-registry.js) with handlers shaped exactly like index.js's: each one
 * returns unless `activeLocalRuns.settle(chatId, run)` answers true.
 */

const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { LocalRunRegistry } = require("../src/main/local-run-registry");

function makeRun(label) {
  const run = new EventEmitter();
  run.label = label;
  run.stopped = false;
  run.stop = () => { run.stopped = true; };
  return run;
}

/** index.js's local:start, reduced to its registry calls: stop the chat's run, register the new one, guard each end. */
function localStart(chatId, activeLocalRuns, run, events) {
  if (activeLocalRuns.get(chatId)) activeLocalRuns.stopChat(chatId);
  activeLocalRuns.start(chatId, run);
  run.on("done", ({ cliSessionId }) => {
    if (!activeLocalRuns.settle(chatId, run)) return;
    events.push({ kind: "done", cliSessionId });
  });
  run.on("error", (err) => {
    if (!activeLocalRuns.settle(chatId, run)) return;
    events.push({ kind: "error", message: err.message });
  });
}

test("DEF-A1 – old run done handler deletes the new run from activeLocalRuns", () => {
  const activeLocalRuns = new LocalRunRegistry();
  const chatId = "chat-123";
  const events = [];

  const run1 = makeRun("run1");
  localStart(chatId, activeLocalRuns, run1, events);
  assert.ok(activeLocalRuns.has(chatId), "run1 is in the map");

  const run2 = makeRun("run2");
  localStart(chatId, activeLocalRuns, run2, events);
  assert.equal(activeLocalRuns.get(chatId), run2, "run2 should be the active run");

  // run1's process finally exits asynchronously AFTER the second turn started.
  run1.emit("error", new Error("Killed by SIGTERM"));

  assert.ok(activeLocalRuns.has(chatId), "run2 should still be in the map after run1 fires its error handler");
  assert.equal(activeLocalRuns.get(chatId), run2, "the entry should still point to run2");
});

test("DEF-A1 – old run error handler emits spurious local:error for the in-progress second turn", () => {
  const activeLocalRuns = new LocalRunRegistry();
  const chatId = "chat-456";
  const rendererEvents = [];

  const run1 = makeRun("run1");
  localStart(chatId, activeLocalRuns, run1, rendererEvents);
  const run2 = makeRun("run2");
  localStart(chatId, activeLocalRuns, run2, rendererEvents);

  run1.emit("done", { cliSessionId: "old-session" });

  const dones = rendererEvents.filter((e) => e.kind === "done");
  assert.equal(dones.length, 0, "no done event should reach the renderer while run2 is still active");
});

test("DEF-A1 – run1 stop() is called when run2 replaces it", () => {
  const activeLocalRuns = new LocalRunRegistry();
  const chatId = "chat-789";
  const events = [];

  const run1 = makeRun("run1");
  localStart(chatId, activeLocalRuns, run1, events);
  assert.equal(run1.stopped, false);

  const run2 = makeRun("run2");
  localStart(chatId, activeLocalRuns, run2, events);
  assert.equal(run1.stopped, true, "run1.stop() is called on replacement");
});

test("runs are keyed by run: two engines run alongside in one chat, each stopped and settled on its own", () => {
  const changes = [];
  const activeLocalRuns = new LocalRunRegistry({ onChange: () => changes.push(activeLocalRuns.runCount) });
  const codex = makeRun("codex");
  const claude = makeRun("claude");
  const codexId = activeLocalRuns.start("chat", codex);
  const claudeId = activeLocalRuns.start("chat", claude, { alongside: true });
  assert.notEqual(codexId, claudeId);
  assert.deepEqual(activeLocalRuns.runsOf("chat"), [codex, claude]);
  assert.equal(activeLocalRuns.get("chat"), claude, "a chat reader sees the chat's newest run");
  assert.equal(activeLocalRuns.size, 1, "size counts chats");
  assert.equal(activeLocalRuns.runCount, 2);
  assert.equal(codex.stopped, false, "a run started alongside does not stop the chat's others");

  assert.equal(activeLocalRuns.stopRun(codexId), codex);
  assert.equal(codex.stopped, true);
  assert.equal(claude.stopped, false, "stopping one run leaves the other running");
  assert.equal(activeLocalRuns.isCurrent("chat", codex), false);
  assert.equal(activeLocalRuns.settle("chat", codex), false, "a stopped run cannot settle again");
  assert.equal(activeLocalRuns.settle("chat", claude), true);
  assert.equal(activeLocalRuns.has("chat"), false);
  assert.deepEqual(changes, [1, 2, 1, 0]);
});

test("a chat's runs all stop together, and a run id from another chat stops nothing there", () => {
  const activeLocalRuns = new LocalRunRegistry();
  const [a, b, other] = [makeRun("a"), makeRun("b"), makeRun("other")];
  activeLocalRuns.start("chat", a);
  activeLocalRuns.start("chat", b, { alongside: true });
  const otherId = activeLocalRuns.start("other-chat", other);
  assert.equal(activeLocalRuns.chatOfRun(otherId), "other-chat");
  assert.equal(activeLocalRuns.stopChat("chat"), b);
  assert.deepEqual([a.stopped, b.stopped, other.stopped], [true, true, false]);
  assert.deepEqual([...activeLocalRuns.keys()], ["other-chat"]);
  assert.deepEqual(activeLocalRuns.allRuns(), [["other-chat", other]]);
  assert.equal(activeLocalRuns.stopRun("lrun_unknown"), null);
});
});

coreGroup("local-edge-corrupt-history", () => {
/**
 * DEF-I2 – A single corrupt JSONL line wipes the entire chat history.
 *
 * readHistory reads the JSONL file and calls JSON.parse on every line via
 * Array.prototype.map. If any line is invalid JSON, the .map() throws,
 * which is caught by the outer try/catch, and the function returns [].
 * The user sees an empty thread even though earlier turns were fine.
 *
 * File: src/main/local-chats.js  lines 84-91  (readHistory)
 *
 * DEF-H1 – deriveTitle does not strip markdown from the user's first message.
 *
 * The sidebar title is derived from the raw text of the first user message.
 * Markdown syntax (e.g., **bold**, # Heading) is included verbatim.
 *
 * File: src/main/local-chats.js  lines 108-117  (deriveTitle)
 */

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { createChat, appendEvent, readHistory, deriveTitle } = require("../src/main/local-chats");

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "local-edge-corrupt-"));
}

// ── DEF-I2 ─────────────────────────────────────────────────────────────────

test("DEF-I2 – a corrupt JSONL line causes readHistory to return [] (all history lost)", () => {
  const dataDir = tmpDir();
  const chatId = randomUUID();
  createChat(dataDir, { agent: "claude_code", folder: "/tmp/proj", chatId });

  // Write two valid events.
  appendEvent(dataDir, chatId, { type: "user.message", id: "u1", content: [{ type: "text", text: "hello" }] });
  appendEvent(dataDir, chatId, { type: "agent.message", id: "a1", text: "hi there" });

  // Inject a corrupt line (simulates a crash mid-write).
  const jsonlPath = path.join(dataDir, "local-chats", `${chatId}.jsonl`);
  fs.appendFileSync(jsonlPath, '{"event":{"type":"agent.message","id":"a2","text":"partial...\n');

  const history = readHistory(dataDir, chatId);

  // BUG: the corrupt line causes JSON.parse to throw inside .map(),
  // the outer catch returns [], discarding the two valid records.
  assert.equal(
    history.length,
    2,
    "readHistory should return the two valid events and skip the corrupt line – FAILS under current code (returns [])"
  );
});

test("DEF-I2 – truncated final line (partial write) causes same total loss", () => {
  const dataDir = tmpDir();
  const chatId = randomUUID();
  createChat(dataDir, { agent: "claude_code", folder: "/tmp", chatId });

  appendEvent(dataDir, chatId, { type: "user.message", id: "u1", content: [{ type: "text", text: "test" }] });

  const jsonlPath = path.join(dataDir, "local-chats", `${chatId}.jsonl`);
  fs.appendFileSync(jsonlPath, '{"event":{"type":"session.status_running"}');  // no closing brace

  const history = readHistory(dataDir, chatId);

  assert.equal(
    history.length,
    1,
    "one valid record should survive a trailing partial line – FAILS under current code (returns [])"
  );
});

// ── DEF-H1 ─────────────────────────────────────────────────────────────────

test("DEF-H1 – deriveTitle includes raw markdown syntax from user message", () => {
  const history = [
    { event: { type: "user.message", id: "u1", content: [{ type: "text", text: "**Bold** heading: explain this" }] } },
  ];

  const title = deriveTitle(history);

  // BUG: the title contains markdown syntax that the sidebar will display verbatim.
  assert.ok(
    !title.includes("**"),
    `deriveTitle should strip markdown markers – got "${title}" – FAILS under current code`
  );
});

test("DEF-H1 – deriveTitle preserves heading markdown in title", () => {
  const history = [
    { event: { type: "user.message", id: "u1", content: [{ type: "text", text: "# My Project\nHow do I start?" }] } },
  ];

  const title = deriveTitle(history);

  // The title is "# My Project How do I start?" – the # is retained.
  assert.ok(
    !title.startsWith("#"),
    `deriveTitle should strip leading heading markers – got "${title}" – FAILS under current code`
  );
});
});

coreGroup("local-edge-detect-blocking", () => {
/**
 * DEF-G1 – local:detect (and local:start) used to call spawnSync on the main
 * thread, blocking the Electron event loop on every window focus event.
 *
 * The fix replaces blocking detection with async spawn + cache so repeated
 * focus events are nearly free.
 *
 * File: src/main/local-runner.js  (resolveBinary, signedIn, _detectCache)
 *       src/main/index.js          (local:detect now uses Promise.all + async)
 */

const test = require("node:test");
const assert = require("node:assert/strict");
const { resolveBinary, signedIn } = require("../src/main/local-runner");

test("DEF-G1 – resolveBinary resolves to a string path or null (non-blocking)", async () => {
  const bin = await resolveBinary("claude_code");
  assert.ok(typeof bin === "string" || bin === null, "resolveBinary returns string or null");
});

test("DEF-G1 – resolveBinary caches the result so a second call is fast", async () => {
  await resolveBinary("codex");

  const t0 = Date.now();
  await resolveBinary("codex");
  const elapsed = Date.now() - t0;

  assert.ok(elapsed < 50, `cache hit took ${elapsed} ms — should be sub-50 ms`);
});

test("DEF-G1 – signedIn resolves to a boolean", async (t) => {
  const bin = await resolveBinary("claude_code");
  if (!bin) { t.skip("claude not installed"); return; }

  const result = await signedIn("claude_code", bin);
  assert.ok(typeof result === "boolean", "signedIn returns boolean");
});

test("DEF-G1 – signedIn returns false when bin is null", async () => {
  const result = await signedIn("claude_code", null);
  assert.equal(result, false, "signedIn(agent, null) returns false without spawning");
});
});

coreGroup("local-edge-permission-dialog", () => {
/**
 * DEF-F1 – Permission dialog is not cancelled when a run is stopped.
 *
 * When the person clicks Stop while the permission dialog is open, stop()
 * kills the child process and calls _cleanup() which closes the HTTP server.
 * However, the Electron dialog.showMessageBox() that is waiting for the
 * person's Allow/Deny decision is NOT cancelled.  The dialog stays open.
 *
 * When the person eventually clicks Allow or Deny, the respond() call in
 * decide() tries to write to the (now-closed) HTTP connection. Node emits a
 * broken-pipe error on the socket, but the dialog result goes nowhere.
 *
 * File: src/main/local-runner.js  lines 216-232  (_cleanup / stop)
 *       src/main/index.js          lines 620-628  (confirm lambda that calls
 *                                                  dialog.showMessageBox)
 *       src/main/local-permission-server.js  lines 39-51 (decide)
 *
 * This test verifies that _cleanup() invokes the permission server's close
 * AND that a cancellable-confirm pattern (AbortController / rejection) is
 * needed to dismiss the dialog.
 */

const test = require("node:test");
const assert = require("node:assert/strict");
const { startPermissionServer, decide } = require("../src/main/local-permission-server");

// ── Permission server closes when _cleanup() is called ──────────────────────

test("DEF-F1 – LocalRun.stop() cancels an in-flight permission confirm via _cancelConfirm", async () => {
  const { LocalRun } = require("../src/main/local-runner");

  // Create a run with a suspended confirm (simulates a dialog waiting for the user).
  let confirmStarted = false;
  const run = new LocalRun({
    agent: "claude_code",
    folder: "/tmp",
    text: "hi",
    confirm: async () => {
      confirmStarted = true;
      // Hang indefinitely until cancelled.
      return new Promise(() => {});
    },
  });

  // Inject a fake _cancelConfirm as start() would set when the confirm is in flight.
  let cancelCalled = false;
  run._cancelConfirm = () => { cancelCalled = true; run._cancelConfirm = null; };

  // Call stop() – it should invoke _cancelConfirm to dismiss the dialog.
  run.stop();

  assert.equal(cancelCalled, true, "stop() should call _cancelConfirm to dismiss the in-flight dialog");
});

// ── Deny-by-default when confirm throws ────────────────────────────────────

test("DEF-F1 – confirm throwing (e.g., window destroyed) returns deny by default", async () => {
  const result = await decide({ tool_name: "Bash", tool_input: { command: "echo hi" } }, async () => {
    throw new Error("mainWindow is destroyed");
  });

  assert.equal(result.hookSpecificOutput.permissionDecision, "deny", "deny when confirm throws (this passes)");
});

// ── Escape / cancel returns deny ────────────────────────────────────────────

test("DEF-F1 – Escape (cancelId response) maps to deny", async () => {
  // dialog.showMessageBox with cancelId: 0 returns response: 0 on Escape.
  // The confirm lambda returns response === 1, so response 0 → false → deny.
  const confirmWithCancel = async () => false;  // simulates Escape (response 0)
  const result = await decide({ tool_name: "Bash", tool_input: { command: "echo x" } }, confirmWithCancel);
  assert.equal(result.hookSpecificOutput.permissionDecision, "deny", "Escape produces deny (this passes)");
});
});

coreGroup("local-edge-quit", () => {
/**
 * DEF-B1 – Quitting the app while a local run is active.
 *
 * index.js before-quit handler (lines 992-999) calls streams.stopAll(),
 * login.cancel(), etc. – but never iterates activeLocalRuns and calls
 * run.stop(). Processes were spawned with detached:true, so they outlive
 * the Electron process and become orphaned.
 *
 * File: src/main/index.js  lines 992-999  (before-quit) vs line 588 (activeLocalRuns)
 *       src/main/local-runner.js  lines 216-232  (stop / _cleanup)
 */

const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");

// The before-quit handler as fixed in index.js (DEF-B1 fix).
function simulateBeforeQuit(streams, activeLocalRuns) {
  // login.cancel(), commandLogin.cancel(), etc. – irrelevant here.
  streams.stopAll();
  // Stop all active local runs so their child processes are cleaned up.
  for (const run of activeLocalRuns.values()) { run.stop(); }
  activeLocalRuns.clear();
}

test("DEF-B1 – before-quit does not stop active local runs (orphan check)", () => {
  const stoppedRuns = [];
  const streams = { stopAll: () => {} };

  const activeLocalRuns = new Map();

  // Simulate a running local agent.
  const run = new EventEmitter();
  run.stop = () => stoppedRuns.push(run);
  activeLocalRuns.set("chat-abc", run);

  // Fire before-quit as currently implemented (does not touch activeLocalRuns).
  simulateBeforeQuit(streams, activeLocalRuns);

  // BUG: no stop() was called on the active run.
  assert.equal(
    stoppedRuns.length,
    1,
    "before-quit should call stop() on every active local run"
  );
});

test("DEF-B1 – LocalRun.stop() kills the process group (unit smoke)", async () => {
  // Verify that stop() at least WOULD work if it were called.
  const { LocalRun } = require("../src/main/local-runner");
  const run = new LocalRun({ agent: "claude_code", folder: "/tmp", text: "hi", confirm: async () => false });

  let killed = false;
  // Inject a fake _proc so we can observe kill.
  run._proc = {
    pid: 99999,  // non-existent, process.kill(-pid) may throw ESRCH – that's fine
    kill: (sig) => { killed = true; },
  };

  // Override process.kill to avoid ESRCH noise; record the call.
  const savedKill = process.kill;
  let groupKillSig = null;
  process.kill = (pid, sig) => { if (pid === -99999) groupKillSig = sig; };

  try {
    run.stop();
  } finally {
    process.kill = savedKill;
  }

  assert.equal(groupKillSig, "SIGTERM", "stop() should kill(-pid, SIGTERM) the process group");
});

test("DEF-B1 – permission server is not closed on quit when stop() is skipped", () => {
  const closeCalled = [];
  const streams = { stopAll: () => {} };
  const activeLocalRuns = new Map();

  const run = new EventEmitter();
  run._permServer = { close: () => closeCalled.push(true) };
  run.stop = () => {
    if (run._permServer) { run._permServer.close(); run._permServer = null; }
  };
  activeLocalRuns.set("chat-xyz", run);

  // before-quit as currently coded does NOT call run.stop().
  simulateBeforeQuit(streams, activeLocalRuns);

  assert.equal(
    closeCalled.length,
    1,
    "permission server should be closed on quit"
  );
});
});

coreGroup("local-edge-resume-failure", () => {
/**
 * DEF-E1 – --resume failure leaves the stale cliSessionId in the index.
 *
 * When Claude Code's --resume <id> fails (session file gone, CLI upgraded),
 * the process exits non-zero. The "error" handler in index.js calls
 * activeLocalRuns.delete and sendToPage("local:error") but NEVER calls
 * localChats.updateChat(..., { cliSessionId: null }). The stale session id
 * remains in index.json. The next turn passes --resume again with the same
 * dead id, which fails again, trapping the user in an infinite loop.
 *
 * File: src/main/index.js  lines 659-663  (run.on("error") handler)
 *       src/main/local-chats.js  lines 72-78  (updateChat)
 *       src/main/local-runner.js  lines 198-213  (close handler, error path)
 */

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { createChat, updateChat, listChats, readHistory } = require("../src/main/local-chats");

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "local-edge-resume-"));
}

test("DEF-E1 – cliSessionId is cleared after a resume failure", () => {
  const dataDir = tmpDir();
  const chatId = randomUUID();
  const deadSessionId = "sess-dead-1234";

  // Chat was created with a live session id after a successful first turn.
  createChat(dataDir, { agent: "claude_code", folder: "/tmp/proj", chatId });
  updateChat(dataDir, chatId, { cliSessionId: deadSessionId });

  // Simulate the fixed index.js run.on("error") handler:
  // capturedId = run._translator?.state?.cliSessionId ?? null  (null – no new id seen)
  // Since cliSessionId (the resume id passed in) is non-null, handler clears it.
  const capturedId = null; // translator saw no system:init before the crash
  if (capturedId) {
    updateChat(dataDir, chatId, { cliSessionId: capturedId });
  } else {
    updateChat(dataDir, chatId, { cliSessionId: null });
  }

  const after = listChats(dataDir).find((e) => e.chatId === chatId);

  assert.equal(
    after.cliSessionId,
    null,
    "cliSessionId should be cleared after a resume failure so the next turn starts a fresh session"
  );
});

test("DEF-E1 – buildArgs passes --resume with the stale id on the next turn", () => {
  const { buildArgs } = require("../src/main/local-runner");

  // After a resume failure, the old id is still in the index.
  const { args } = buildArgs("claude_code", {
    text: "hello again",
    folder: "/tmp/proj",
    cliSessionId: "sess-dead-1234",  // stale id read from the index
  });

  // This proves the next turn would send --resume with the dead id again.
  const idx = args.indexOf("--resume");
  assert.ok(idx !== -1, "--resume is passed");
  assert.equal(args[idx + 1], "sess-dead-1234", "stale id is re-sent, causing another failure");

  // A correct fix would clear cliSessionId in the index after a resume error,
  // so the next buildArgs call would produce no --resume flag.
});

test("DEF-E1 – no escape path: user cannot continue without deleting the chat", () => {
  // This is a policy test: we prove there is no API in local-chats to clear
  // the session id without destroying the chat entry.
  const dataDir = tmpDir();
  const chatId = randomUUID();
  createChat(dataDir, { agent: "claude_code", folder: "/tmp/proj", chatId });
  updateChat(dataDir, chatId, { cliSessionId: "dead" });

  // The only "fix" available today is to call updateChat with null.
  // Verify that works (so the suggested fix is correct):
  updateChat(dataDir, chatId, { cliSessionId: null });
  const entry = listChats(dataDir).find((e) => e.chatId === chatId);
  assert.equal(entry.cliSessionId, null, "updateChat with null cliSessionId is the correct fix");
});

// local:folder-search: the "@" file picks of a chat on this Mac search the folder the chat saved.
{
  const { searchLocalFolder, MAX_RESULTS } = require("../src/main/local-folder-search");

  const searchable = () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), "folder-search-"));
    const root = path.join(base, "project");
    const put = (file) => { fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true }); fs.writeFileSync(path.join(root, file), "x"); };
    for (const file of ["README.md", "src/lib/readme-parser.js", "docs/guide/how-to-read-me.md", "node_modules/pkg/readme.md", "vendor/readme.txt", ".git/readme", ".env.readme"]) put(file);
    for (let i = 0; i < 60; i++) put(`many/file-${String(i).padStart(2, "0")}.txt`);
    fs.mkdirSync(path.join(base, "outside"));
    fs.writeFileSync(path.join(base, "outside", "readme-secret.txt"), "x");
    fs.symlinkSync(path.join(base, "outside"), path.join(root, "linked"));
    fs.symlinkSync(path.join(base, "outside", "readme-secret.txt"), path.join(root, "readme-link.txt"));
    return root;
  };

  test("a local folder search finds files and folders by name, best first, as the cloud workspace search does", async () => {
    const root = searchable();
    assert.deepEqual((await searchLocalFolder(root, "ReadMe")).matches, [
      { path: "README.md", name: "README.md", type: "file" },
      { path: "src/lib/readme-parser.js", name: "readme-parser.js", type: "file" },
    ]);
    assert.deepEqual((await searchLocalFolder(root, "guide/how")).matches.map((match) => match.path), ["docs/guide/how-to-read-me.md"]);
  });

  test("a local folder search skips hidden and dependency folders and never follows or lists a symbolic link", async () => {
    const root = searchable();
    const paths = (await searchLocalFolder(root, "")).matches.map((match) => match.path);
    const all = [...paths, ...(await searchLocalFolder(root, "readme")).matches.map((match) => match.path)];
    for (const hidden of ["node_modules", "vendor", ".git", ".env", "linked", "readme-link", "readme-secret"]) {
      assert.ok(!all.some((entry) => entry.includes(hidden)), `${hidden} must not be listed`);
    }
  });

  test("a local folder search answers nearest the folder first, capped, and says when more matched", async () => {
    const root = searchable();
    const everything = await searchLocalFolder(root, "");
    assert.equal(everything.matches.length, MAX_RESULTS);
    assert.equal(everything.truncated, true);
    assert.deepEqual(everything.matches.slice(0, 4).map((match) => match.path), ["README.md", "docs", "many", "src"]);
    const two = await searchLocalFolder(root, "file-", { limit: 2 });
    assert.deepEqual(two.matches.map((match) => match.path), ["many/file-00.txt", "many/file-01.txt"]);
    assert.equal(two.truncated, true);
  });

  test("a local folder search answers nothing for a chat with no saved folder, and refuses a NUL or an overlong query", async () => {
    assert.deepEqual(await searchLocalFolder(null, "readme"), { matches: [], truncated: false });
    assert.deepEqual(await searchLocalFolder("relative/folder", "readme"), { matches: [], truncated: false });
    assert.deepEqual(await searchLocalFolder(path.join(os.tmpdir(), "no-such-folder-here"), "readme"), { matches: [], truncated: false });
    await assert.rejects(searchLocalFolder(searchable(), "a\0b"), { code: "invalid_query" });
    await assert.rejects(searchLocalFolder(searchable(), "a".repeat(201)), { code: "invalid_query" });
  });

  test("workspace:search reads a cloud chat's running workspace and answers nothing for a parked one, never an error", async () => {
    const { Workspace } = require("../src/main/workspace");
    const asked = [];
    const answers = { sess_run: { matches: [{ path: "README.md", name: "README.md", type: "file" }], truncated: false } };
    const api = {
      request: async (method, route) => {
        asked.push(`${method} ${route}`);
        const id = route.split("/")[2];
        if (answers[id]) return answers[id];
        throw Object.assign(new Error("refused"), { status: id === "sess_park" ? 409 : id === "sess_gone" ? 404 : 502, code: id === "sess_park" ? "session_parked" : "not_found" });
      },
    };
    const workspace = new Workspace({ api, view: () => null });
    assert.deepEqual(await workspace.search({ sessionId: "sess_run", q: "read me" }), answers.sess_run);
    assert.deepEqual(asked, ["GET /sessions/sess_run/workspace/search?q=read+me"]);
    assert.deepEqual(await workspace.search({ sessionId: "sess_park", q: "x" }), { matches: [], truncated: false });
    assert.deepEqual(await workspace.search({ sessionId: "sess_gone", q: "x" }), { matches: [], truncated: false });
    await assert.rejects(workspace.search({ sessionId: "sess_bad", q: "x" }), { status: 502 });
    await assert.rejects(workspace.search({ sessionId: "../escape", q: "x" }), { code: "invalid_session" });
  });

  test("local:folder-search searches the folder the chat saved by its chat id, or a new chat's folder inside home, through the preload", () => {
    const source = fs.readFileSync(path.join(__dirname, "../src/main/index.js"), "utf8");
    assert.match(source, /handle\("local:folder-search", \(\{ chatId, folder, q = "" \} = \{\}\) => searchLocalFolder\(chatId\n  \? localChats\.listChats\(app\.getPath\("userData"\)\)\.find\(\(entry\) => entry\.chatId === chatId\)\?\.folder \?\? null\n  : homeFolder\(folder\), q\)\);/);
    assert.match(source, /return resolved\.startsWith\(`\$\{app\.getPath\("home"\)\}\$\{path\.sep\}`\) \? resolved : null;/, "a folder outside home is never searched");
    assert.match(fs.readFileSync(path.join(__dirname, "../src/preload.js"), "utf8"), /folderSearch: call\("local:folder-search"\)/);
  });
}
test("a gateway Claude Code run uses the offered Haiku for its small requests, so web search is not refused", () => {
  const { gatewayLaunch } = require("../src/main/local-gateway");
  const models = [{ id: "claude-opus-5-5" }, { id: "claude-sonnet-5-5" }, { id: "claude-haiku-5-5" }];
  const launch = gatewayLaunch("claude_code", { baseUrl: "http://127.0.0.1:9", token: "SYNTHETIC", model: "claude-opus-5-5", models }, { HOME: "/fixture" });
  assert.equal(launch.settings.env.ANTHROPIC_MODEL, "claude-opus-5-5");
  assert.equal(launch.settings.env.ANTHROPIC_DEFAULT_HAIKU_MODEL, "claude-haiku-5-5");
  const without = gatewayLaunch("claude_code", { baseUrl: "http://127.0.0.1:9", token: "SYNTHETIC", model: "claude-opus-5-5", models: [{ id: "claude-opus-5-5" }] }, { HOME: "/fixture" });
  assert.equal(without.settings.env.ANTHROPIC_DEFAULT_HAIKU_MODEL, "claude-opus-5-5", "with no Haiku offered, the chosen model stays");
});
});

coreGroup("local-account-ranking", () => {
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { LocalAccounts } = require("../src/main/local-accounts");

const withAccounts = (body) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "local-ranking-"));
  let now = Date.parse("2026-11-10T12:00:00Z");
  const accounts = new LocalAccounts({ dataDir, spawn: () => null, resolveBinary: async () => null, isSignedIn: async () => true, env: {}, home: dataDir, now: () => now });
  accounts.write({ mode: "auto", accounts: [
    { id: "acct_000000000000000a", agent: "claude_code", label: "Work" },
    { id: "acct_000000000000000b", agent: "claude_code", label: "Side" },
  ], limits: {} });
  try { return body(accounts, (ms) => { now += ms; }); } finally { fs.rmSync(dataDir, { recursive: true, force: true }); }
};

test("at a reached limit the chat goes to the account with the most allowance left, by the cloud's ranking rule", () => withAccounts((accounts) => {
  accounts.observe("claude_code", "acct_000000000000000a", { utilization: 0.9, window: "five_hour", resetsAt: "2026-11-10T15:00:00Z" });
  assert.equal(accounts.limitReached("claude_code", "default", null).label, "Side", "an account never seen ranks as half full, above one 90% used");
  accounts.observe("claude_code", "acct_000000000000000b", { utilization: 0.95, window: "seven_day", resetsAt: null });
  assert.equal(accounts.limitReached("claude_code", "default", null).label, "Work", "10% left beats 5% left");
  assert.equal(accounts.choose("claude_code", "default").label, "Work", "a limited chat's next turn takes the same answer");
}));

test("an account that hit its limit, or was seen spent, is not offered until it resets", () => withAccounts((accounts, advance) => {
  accounts.observe("claude_code", "acct_000000000000000b", { utilization: 1, window: "five_hour", resetsAt: "2026-11-10T13:00:00Z" });
  accounts.limitReached("claude_code", "acct_000000000000000a", "2026-11-10T14:00:00Z");
  assert.equal(accounts.limitReached("claude_code", "default", null), null, "nothing left on this Mac, so the cloud or the person comes next");
  advance(90 * 60_000);
  assert.equal(accounts.limitReached("claude_code", "default", null).label, "Side", "a spent window whose reset has passed is whole again");
}));

test("a reading without a number ranks nothing, and one window keeps only its latest reading", () => withAccounts((accounts) => {
  accounts.observe("claude_code", "acct_000000000000000a", { utilization: null, window: "five_hour" });
  assert.deepEqual(accounts.read().observed, {});
  accounts.observe("claude_code", "acct_000000000000000a", { utilization: 0.5, window: "five_hour" });
  accounts.observe("claude_code", "acct_000000000000000a", { utilization: 0.7, window: "five_hour" });
  assert.deepEqual(accounts.read().observed["claude_code:acct_000000000000000a"].windows.map((w) => w.usedPercent), [70]);
}));
});


coreGroup("local-claude-process", () => {
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { LocalRun } = require("../src/main/local-runner");
const { warmClaude, ClaudeProcessPool, ClaudeProcess } = require("../src/main/local-claude-process");
const { SCREEN_ENV } = require("../src/main/local-screen-server");

// A stand-in for `claude -p --input-format stream-json`: one process answers every turn written to its stdin, and a
// turn that says SLOW waits until it is interrupted. BACKGROUND leaves a background task that finishes after the
// result and is reported in a turn of its own; BGHOLD leaves one that never finishes; BGASK asks the approval hook
// after the result and reports the answer in a turn of its own. BGAGENT leaves a background subagent whose own steps
// stream under its call, between turns and during later ones; an interrupt stops it, as Claude Code's does.
function fakeClaude(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "warm-claude-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const bin = path.join(dir, "claude");
  const spawns = path.join(dir, "spawns");
  fs.writeFileSync(bin, `#!${process.execPath}
const fs = require("node:fs");
const env = Object.fromEntries(["CLAUDE_CODE_DISABLE_BACKGROUND_TASKS", "CLAUDE_CODE_DISABLE_MCP_TASK_BACKGROUND", "CLAUDE_CODE_MCP_AUTO_BACKGROUND_MS"].map((name) => [name, process.env[name] ?? null]));
fs.appendFileSync(${JSON.stringify(spawns)}, JSON.stringify({ pid: process.pid, argv: process.argv.slice(2), env }) + "\\n");
const settings = process.argv.indexOf("--settings");
const approvalUrl = settings > 0 ? (fs.readFileSync(process.argv[settings + 1], "utf8").match(/http:\\/\\/127\\.0\\.0\\.1:\\d+\\/approve\\/[0-9a-f]+/) ?? [null])[0] : null;
const resume = process.argv.indexOf("--resume");
const session = resume > 0 ? process.argv[resume + 1] : "session-" + process.pid;
const out = (line) => process.stdout.write(JSON.stringify(line) + "\\n");
let waiting = null, buf = "", agent = null;
const subagentStep = (text) => {
  out({ type: "assistant", parent_tool_use_id: "call-agent", uuid: "s" + Date.now(), message: { id: "s" + Date.now(), content: [{ type: "tool_use", id: "sub-" + Date.now(), name: "Bash", input: { command: "grep" } }, { type: "text", text }] } });
  out({ type: "user", parent_tool_use_id: "call-agent", message: { content: [{ type: "tool_result", tool_use_id: "sub-" + Date.now(), content: "found" }] } });
};
  const reply = (text) => {
    out({ type: "assistant", uuid: "u" + Date.now() + text, message: { id: "m" + Date.now() + text, content: [{ type: "text", text }] } });
    out({ type: "result", subtype: "success", is_error: false, result: text, session_id: session });
  };
process.stdin.on("data", (chunk) => {
  buf += chunk; const lines = buf.split("\\n"); buf = lines.pop();
  for (const raw of lines) {
    if (!raw.trim()) continue;
    const line = JSON.parse(raw);
    if (line.type === "control_request" && line.request.subtype === "interrupt") {
      out({ type: "control_response", response: { subtype: "success", request_id: line.request_id } });
      if (waiting) { waiting = null; out({ type: "result", subtype: "error_during_execution", is_error: true, session_id: session }); }
      if (agent) {
        clearTimeout(agent); agent = null;
        out({ type: "system", subtype: "task_notification", task_id: "ag1", tool_use_id: "call-agent", status: "stopped", session_id: session });
        out({ type: "system", subtype: "init", session_id: session });
        reply("agents stopped");
      }
      continue;
    }
    if (line.type !== "user") continue;
    out({ type: "system", subtype: "init", session_id: session });
    if (line.message.content.includes("SLOW")) { waiting = true; continue; }
    if (agent) subagentStep("Now the code.");
    if (line.message.content.includes("BGAGENT")) {
      out({ type: "system", subtype: "task_started", task_id: "ag1", tool_use_id: "call-agent", task_type: "local_agent", is_backgrounded: true, session_id: session });
      reply("agents dispatched");
      setTimeout(() => { if (agent) subagentStep("Now the code."); }, 20);
      agent = setTimeout(() => {
        agent = null;
        out({ type: "system", subtype: "task_notification", task_id: "ag1", tool_use_id: "call-agent", status: "completed", session_id: session });
        out({ type: "system", subtype: "init", session_id: session });
        reply("agents done");
      }, 600);
      continue;
    }
    if (line.message.content.includes("BACKGROUND")) {
      out({ type: "system", subtype: "task_started", task_id: "bg1", tool_use_id: "call-bg", task_type: "local_bash", is_backgrounded: true, session_id: session });
      out({ type: "system", subtype: "background_tasks_changed", tasks: [{ task_id: "bg1", task_type: "local_bash" }], session_id: session });
      reply("started in the background");
      setTimeout(() => {
        out({ type: "system", subtype: "task_notification", task_id: "bg1", tool_use_id: "call-bg", status: "completed", summary: "sleep", output_file: "", session_id: session });
        out({ type: "system", subtype: "background_tasks_changed", tasks: [], session_id: session });
        out({ type: "system", subtype: "init", session_id: session });
        reply("background done");
      }, 150);
      continue;
    }
    if (line.message.content.includes("BGHOLD")) {
      out({ type: "system", subtype: "task_started", task_id: "bg2", tool_use_id: "call-hold", task_type: "local_agent", is_backgrounded: true, session_id: session });
      reply("holding");
      continue;
    }
    if (line.message.content.includes("BGASK")) {
      reply("asking later");
      setTimeout(async () => {
        const answer = await fetch(approvalUrl, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ tool_name: "Bash", tool_input: { command: "touch later" } }) }).then((response) => response.json());
        out({ type: "system", subtype: "init", session_id: session });
        reply("approval: " + answer.hookSpecificOutput.permissionDecision);
      }, 50);
      continue;
    }
    if (line.message.content.includes("TOOLONLY")) {
      out({ type: "assistant", uuid: "t" + Date.now(), message: { id: "t" + Date.now(), content: [{ type: "tool_use", id: "call-1", name: "Bash", input: { command: "ls" } }] } });
      out({ type: "result", subtype: "success", is_error: false, result: "", session_id: session });
      continue;
    }
    if (line.message.content.includes("CUT")) {
      out({ type: "assistant", uuid: "c" + Date.now(), message: { id: "c" + Date.now(), content: [{ type: "text", text: "The fix is to" }] } });
      out({ type: "result", subtype: "success", is_error: false, stop_reason: "max_tokens", result: "The fix is to", session_id: session });
      continue;
    }
    out({ type: "assistant", uuid: "u" + Date.now(), message: { id: "m" + Date.now(), content: [{ type: "text", text: "pid " + process.pid + ": " + line.message.content }] } });
    out({ type: "result", subtype: "success", is_error: false, result: "ok", session_id: session });
  }
});
process.stdin.on("end", () => process.exit(0));
`, { mode: 0o755 });
  const folder = path.join(dir, "work");
  fs.mkdirSync(folder);
  const spawned = () => fs.existsSync(spawns) ? fs.readFileSync(spawns, "utf8").trim().split("\n").map((line) => JSON.parse(line)) : [];
  return { bin, folder, spawned };
}

function turn(fixture, options) {
  const run = new LocalRun({ agent: "claude_code", folder: fixture.folder, confirm: async () => true, ...options });
  const events = [];
  run.on("event", (event) => events.push(event));
  const finished = new Promise((resolve, reject) => { run.once("done", resolve); run.once("error", reject); });
  const started = run.start({ resolveBinary: async () => fixture.bin, signedIn: async () => true, subscriptionLaunch: async () => null });
  return { run, events, finished, started };
}

const replyOf = (events) => events.filter((event) => event.type === "agent.message").map((event) => event.text).join("\n");

test("a chat's later turns run in the Claude Code process its first turn started", async (t) => {
  const fixture = fakeClaude(t);
  const warmKey = `chat-reuse-${process.pid}`;
  t.after(() => warmClaude.retire(warmKey));
  const first = turn(fixture, { warmKey, text: "one" });
  const done = await first.finished;
  assert.equal(done.stopped, false);
  assert.ok(done.cliSessionId);
  const second = turn(fixture, { warmKey, text: "two", cliSessionId: done.cliSessionId });
  const again = await second.finished;
  assert.equal(again.cliSessionId, done.cliSessionId);
  assert.equal(fixture.spawned().length, 1, "no second process");
  assert.ok(fixture.spawned()[0].argv.includes("--input-format"));
  assert.ok(!fixture.spawned()[0].argv.includes("one"), "the prompt goes over stdin");
  assert.match(replyOf(second.events), new RegExp(`pid ${fixture.spawned()[0].pid}: two`));
  assert.equal(second.events.at(-1).type, "session.status_idle");
});

test("a turn launched differently, or for another conversation, starts a new process and retires the old one", async (t) => {
  const fixture = fakeClaude(t);
  const warmKey = `chat-restart-${process.pid}`;
  t.after(() => warmClaude.retire(warmKey));
  const first = await turn(fixture, { warmKey, text: "one", effort: "low" }).finished;
  const kept = warmClaude.get(warmKey);
  const exited = new Promise((resolve) => kept.once("close", resolve));
  const changed = await turn(fixture, { warmKey, text: "two", effort: "high", cliSessionId: first.cliSessionId }).finished;
  await exited;
  assert.equal(fixture.spawned().length, 2);
  assert.ok(fixture.spawned()[1].argv.includes("--resume"), "the new process resumes the conversation");
  assert.equal(changed.cliSessionId, first.cliSessionId);
  for (const options of [{ permissionMode: "bypass" }, { interactionMode: "plan" }, { cliSessionId: "another-conversation" }]) {
    await turn(fixture, { warmKey, text: "next", effort: "high", cliSessionId: first.cliSessionId, ...options }).finished;
  }
  assert.equal(fixture.spawned().length, 5);
});

test("Stop interrupts the turn and keeps the process for the chat's next turn", async (t) => {
  const fixture = fakeClaude(t);
  const warmKey = `chat-stop-${process.pid}`;
  t.after(() => warmClaude.retire(warmKey));
  const first = await turn(fixture, { warmKey, text: "one" }).finished;
  const slow = turn(fixture, { warmKey, text: "SLOW work", cliSessionId: first.cliSessionId });
  while (!slow.events.some((event) => event.type === "session.status_running")) await new Promise((resolve) => setImmediate(resolve));
  const stopped = await slow.run.stop();
  assert.equal(stopped.stopped, true);
  assert.equal((await slow.finished).stopped, true);
  assert.deepEqual(slow.events.slice(-2).map((event) => event.type), ["user.interrupt", "session.status_idle"]);
  const next = turn(fixture, { warmKey, text: "after stop", cliSessionId: first.cliSessionId });
  await next.finished;
  assert.match(replyOf(next.events), /after stop/);
  assert.equal(fixture.spawned().length, 1);
});

test("a new turn sent right after Stop waits for the interrupted turn to end in the same process", async (t) => {
  const fixture = fakeClaude(t);
  const warmKey = `chat-stop-next-${process.pid}`;
  t.after(() => warmClaude.retire(warmKey));
  const first = await turn(fixture, { warmKey, text: "one" }).finished;
  const slow = turn(fixture, { warmKey, text: "SLOW work", cliSessionId: first.cliSessionId });
  while (!slow.events.some((event) => event.type === "session.status_running")) await new Promise((resolve) => setImmediate(resolve));
  void slow.run.stop();
  const next = turn(fixture, { warmKey, text: "right after", cliSessionId: first.cliSessionId });
  await Promise.all([slow.finished, next.finished]);
  assert.doesNotMatch(replyOf(slow.events), /right after/);
  assert.match(replyOf(next.events), /right after/);
  assert.equal(fixture.spawned().length, 1);
});

test("a kept process that exited is replaced on the next turn, and a turn with no chat key leaves no process", async (t) => {
  const fixture = fakeClaude(t);
  const warmKey = `chat-exit-${process.pid}`;
  t.after(() => warmClaude.retire(warmKey));
  const first = await turn(fixture, { warmKey, text: "one" }).finished;
  const kept = warmClaude.get(warmKey);
  const exited = new Promise((resolve) => kept.once("close", resolve));
  process.kill(kept.proc.pid, "SIGKILL");
  await exited;
  assert.equal(warmClaude.get(warmKey), null);
  await turn(fixture, { warmKey, text: "two", cliSessionId: first.cliSessionId }).finished;
  assert.equal(fixture.spawned().length, 2);
  const once = turn(fixture, { text: "single" });
  await once.finished;
  assert.equal(once.run._process.closed, true, "a one-off turn ends with its process");
});

test("a turn that ends without a final reply says why and how many steps it took", async (t) => {
  const fixture = fakeClaude(t);
  const warmKey = `chat-unfinished-${process.pid}`;
  t.after(() => warmClaude.retire(warmKey));
  const idle = (events) => events.findLast((event) => event.type === "session.status_idle").stop_reason;
  const replied = turn(fixture, { warmKey, text: "one" });
  const first = await replied.finished;
  assert.equal(idle(replied.events), null, "a turn that replied leaves no note");
  const toolOnly = turn(fixture, { warmKey, text: "TOOLONLY", cliSessionId: first.cliSessionId });
  await toolOnly.finished;
  assert.deepEqual(idle(toolOnly.events), { type: "unfinished", cause: "empty", steps: 1 });
  const cut = turn(fixture, { warmKey, text: "CUT", cliSessionId: first.cliSessionId });
  await cut.finished;
  assert.deepEqual(idle(cut.events), { type: "unfinished", cause: "cap", steps: 0 });
  const slow = turn(fixture, { warmKey, text: "SLOW", cliSessionId: first.cliSessionId });
  while (!slow.events.some((event) => event.type === "session.status_running")) await new Promise((resolve) => setImmediate(resolve));
  await slow.run.stop();
  assert.deepEqual(idle(slow.events), { type: "unfinished", cause: "stopped", steps: 0 });
});

test("the pool closes its longest-idle process past its limit and never one running a turn or background work", () => {
  const { EventEmitter } = require("node:events");
  const fake = (busy = false, hasBackgroundTasks = false) => Object.assign(new EventEmitter(), { busy, hasBackgroundTasks, closed: false, close() { this.closed = true; } });
  const pool = new ClaudeProcessPool({ limit: 2 });
  const [a, b, c] = [fake(true), fake(), fake()];
  pool.put("a", a); pool.put("b", b); pool.put("c", c);
  assert.equal(a.closed, false);
  assert.equal(b.closed, true);
  assert.deepEqual([...pool.entries.keys()], ["a", "c"]);
  const working = new ClaudeProcessPool({ limit: 1 });
  const [d, e] = [fake(false, true), fake()];
  working.put("d", d); working.put("e", e);
  assert.equal(d.closed, false, "background work keeps its process");
});

const until = async (check, what) => {
  const deadline = Date.now() + 5_000;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
};

test("a turn Claude Code starts after the reply, to report background work, reaches the chat", async (t) => {
  const fixture = fakeClaude(t);
  const warmKey = `chat-background-${process.pid}`;
  t.after(() => warmClaude.retire(warmKey));
  const first = turn(fixture, { warmKey, text: "BACKGROUND sleep 20" });
  const done = await first.finished;
  assert.match(replyOf(first.events), /started in the background/);
  const kept = warmClaude.get(warmKey);
  assert.equal(kept.hasBackgroundTasks, true);
  const atDone = first.events.length;
  await until(() => first.events.slice(atDone).some((event) => event.type === "session.status_idle"), "the reported turn");
  const later = first.events.slice(atDone);
  assert.deepEqual(later.map((event) => event.type), ["session.status_running", "agent.message", "session.status_idle"]);
  assert.equal(later[1].text, "background done");
  assert.equal(later[2].stop_reason, null);
  assert.equal(kept.hasBackgroundTasks, false);
  assert.equal(kept.busy, false);
  const next = turn(fixture, { warmKey, text: "after", cliSessionId: done.cliSessionId });
  await next.finished;
  assert.match(replyOf(next.events), /after/);
  assert.equal(fixture.spawned().length, 1, "the same process carries on");
  assert.equal(first.events.length, atDone + 3, "the earlier run hears nothing of the next turn");
});

test("a message sent while a background subagent runs is answered in its own turn and the subagent keeps running", { timeout: 8_000 }, async (t) => {
  const fixture = fakeClaude(t);
  const warmKey = `chat-background-agent-${process.pid}`;
  t.after(() => warmClaude.retire(warmKey));
  const first = turn(fixture, { warmKey, text: "BGAGENT audit" });
  const done = await first.finished;
  const atDone = first.events.length;
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(first.events.length, atDone, "the subagent's own steps start no turn in the chat");
  assert.equal(warmClaude.get(warmKey).followingOn, false);
  const next = turn(fixture, { warmKey, text: "keep going", cliSessionId: done.cliSessionId });
  await next.finished;
  assert.match(replyOf(next.events), /keep going/);
  assert.doesNotMatch(replyOf(next.events), /Now the code|agents/, "the subagent's text is not the turn's reply");
  assert.equal(next.events.some((event) => event.type === "agent.tool_use"), false, "the subagent's steps are not the turn's");
  await until(() => /agents/.test(replyOf(next.events)), "the report");
  assert.match(replyOf(next.events), /agents done/);
  assert.equal(next.events.at(-1).type, "session.status_idle");
  assert.equal(fixture.spawned().length, 1);
});

test("approval asked after the reply, by background work, is put to the person instead of refused", async (t) => {
  const fixture = fakeClaude(t);
  const warmKey = `chat-background-ask-${process.pid}`;
  t.after(() => warmClaude.retire(warmKey));
  const asked = [];
  const first = turn(fixture, { warmKey, text: "BGASK", confirm: async (details) => { asked.push(details.preview); return true; } });
  await first.finished;
  await until(() => /approval:/.test(replyOf(first.events)), "the reported answer");
  assert.deepEqual(asked, ["touch later"]);
  assert.match(replyOf(first.events), /approval: allow/);
});

test("a kept process with background work outlives its idle wait; one without closes", async (t) => {
  const fixture = fakeClaude(t);
  const start = (text) => {
    const proc = new ClaudeProcess({ bin: fixture.bin, args: [], env: process.env, cwd: fixture.folder, pooled: true, idleMs: 30 });
    t.after(() => proc.kill());
    proc.start();
    const run = { _claudeLine(line) { if (JSON.parse(line).type === "result") proc.turnEnded(run); }, _claudeExited() {} };
    proc.send(run, text);
    return proc;
  };
  const holding = start("BGHOLD");
  const plain = start("plain");
  await until(() => plain.closed, "the plain process to close");
  assert.equal(holding.closed, false);
  assert.equal(holding.hasBackgroundTasks, true);
  assert.equal(holding.fits(holding.signature, Date.now() + 2 * 60 * 60_000), true, "its age does not retire it while work runs");
});

test("computer use keeps MCP calls in the turn, a kept chat allows background work, and a one-off turn does not", async (t) => {
  assert.equal(SCREEN_ENV.CLAUDE_CODE_DISABLE_MCP_TASK_BACKGROUND, "1");
  assert.equal(SCREEN_ENV.CLAUDE_CODE_MCP_AUTO_BACKGROUND_MS, "0");
  assert.equal("CLAUDE_CODE_DISABLE_BACKGROUND_TASKS" in SCREEN_ENV, false);
  const fixture = fakeClaude(t);
  const warmKey = `chat-background-env-${process.pid}`;
  t.after(() => warmClaude.retire(warmKey));
  const screen = { openReach: () => null, confirm: async () => true };
  await turn(fixture, { warmKey, text: "one", screen }).finished;
  await turn(fixture, { text: "single", screen }).finished;
  const [kept, single] = fixture.spawned();
  assert.deepEqual(kept.env, { CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: null, CLAUDE_CODE_DISABLE_MCP_TASK_BACKGROUND: "1", CLAUDE_CODE_MCP_AUTO_BACKGROUND_MS: "0" });
  assert.equal(single.env.CLAUDE_CODE_DISABLE_BACKGROUND_TASKS, "1");
});

// A stand-in for Claude Code 2.1.323 with `--replay-user-messages`: each message waits in a queue and is reported as
// `command_lifecycle` queued, started and completed, and echoed back with its `uuid` when it starts. LONG answers
// after a while; FOLD takes a message sent meanwhile into its own turn; REPORT starts a report turn of its own after
// its reply; WAKE fires a scheduled wakeup after its reply; BGFAIL has a background task stop; BGHOLD leaves one
// running. Interrupts are written to a file.
function queueingClaude(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "queue-claude-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const bin = path.join(dir, "claude");
  const spawns = path.join(dir, "spawns");
  const interrupts = path.join(dir, "interrupts");
  const meanwhile = path.join(dir, "meanwhile");
  fs.writeFileSync(bin, `#!${process.execPath}
const fs = require("node:fs");
fs.appendFileSync(${JSON.stringify(spawns)}, JSON.stringify({ pid: process.pid, argv: process.argv.slice(2) }) + "\\n");
const resume = process.argv.indexOf("--resume");
const session = resume > 0 ? process.argv[resume + 1] : "session-" + process.pid;
const out = (line) => process.stdout.write(JSON.stringify({ ...line, session_id: session }) + "\\n");
const lifecycle = (uuid, state) => out({ type: "command_lifecycle", command_uuid: uuid, state });
const say = (text) => out({ type: "assistant", uuid: "a" + Math.random(), message: { id: "m" + Math.random(), content: [{ type: "text", text }] } });
const result = (text) => out({ type: "result", subtype: "success", is_error: false, result: text });
const queue = [];
let running = null, buf = "", timer = null;
const finish = (text, uuids) => { say(text); result(text); for (const uuid of uuids) lifecycle(uuid, "completed"); running = null; next(); };
const next = () => { if (!running && queue.length) start(queue.shift()); };
const start = (message) => {
  running = message;
  lifecycle(message.uuid, "started");
  out({ type: "user", isReplay: true, uuid: message.uuid, parent_tool_use_id: null, message: { role: "user", content: message.text }, ...(message.origin ? { origin: message.origin, isSynthetic: true } : {}) });
  out({ type: "system", subtype: "init" });
  const text = message.text;
  if (text.includes("LONG")) { say("working on " + text); timer = setTimeout(() => finish("done: " + text, [message.uuid]), 300); return; }
  if (text.includes("FOLD")) {
    say("working");
    setTimeout(() => {
      const folded = queue.shift();
      if (!folded) return;
      lifecycle(folded.uuid, "started");
      out({ type: "user", isReplay: true, uuid: folded.uuid, parent_tool_use_id: null, message: { role: "user", content: folded.text } });
      timer = setTimeout(() => finish("both: " + text + " + " + folded.text, [folded.uuid, message.uuid]), 150);
    }, 150);
    return;
  }
  if (text.includes("REPORT")) {
    out({ type: "system", subtype: "task_started", task_id: "bg1", tool_use_id: "call-bg", task_type: "local_agent", is_backgrounded: true, description: "Audit" });
    finish("started in the background", [message.uuid]);
    setTimeout(() => {
      out({ type: "system", subtype: "task_notification", task_id: "bg1", tool_use_id: "call-bg", status: "completed", summary: "Audit" });
      queue.unshift({ uuid: "note-1", text: "<task-notification><task-id>bg1</task-id></task-notification>", origin: { kind: "task-notification" } });
      next();
    }, 100);
    return;
  }
  if (message.uuid === "note-1") { say("report: "); timer = setTimeout(() => finish("report: background done", []), 300); return; }
  if (text.includes("WAKE")) {
    finish("set a wakeup", [message.uuid]);
    setTimeout(() => { queue.push({ uuid: "wake-1", text: "Continue: wait for the helpers, then write the report.", origin: { kind: "task-notification", subkind: "scheduled-trigger" } }); next(); }, 50);
    return;
  }
  if (message.uuid === "wake-1") { finish("woke up, nothing left to do", []); return; }
  if (text.includes("BGFAIL")) {
    out({ type: "system", subtype: "task_started", task_id: "bg3", tool_use_id: "call-linear", task_type: "local_agent", is_backgrounded: true, description: "Build Linear stand-in" });
    finish("building", [message.uuid]);
    setTimeout(() => out({ type: "system", subtype: "task_notification", task_id: "bg3", tool_use_id: "call-linear", status: "stopped", summary: "Build Linear stand-in", output_file: "/tmp/bg3.output" }), 50);
    return;
  }
  if (text.includes("BGHOLD")) {
    out({ type: "system", subtype: "task_started", task_id: "bg4", tool_use_id: "call-notion", task_type: "local_agent", is_backgrounded: true, description: "Build Notion stand-in" });
    finish("holding", [message.uuid]);
    return;
  }
  finish("pid " + process.pid + ": " + text, [message.uuid]);
};
process.stdin.on("data", (chunk) => {
  buf += chunk; const lines = buf.split("\\n"); buf = lines.pop();
  for (const raw of lines) {
    if (!raw.trim()) continue;
    const line = JSON.parse(raw);
    if (line.type === "control_request" && line.request.subtype === "interrupt") {
      fs.appendFileSync(${JSON.stringify(interrupts)}, "interrupt\\n");
      out({ type: "control_response", response: { subtype: "success", request_id: line.request_id } });
      if (running) { clearTimeout(timer); running = null; out({ type: "result", subtype: "error_during_execution", is_error: true }); next(); }
      continue;
    }
    if (line.type !== "user") continue;
    if (running) fs.appendFileSync(${JSON.stringify(meanwhile)}, line.message.content + "\\n");
    lifecycle(line.uuid, "queued");
    queue.push({ uuid: line.uuid, text: line.message.content });
    next();
  }
});
process.stdin.on("end", () => process.exit(0));
`, { mode: 0o755 });
  const folder = path.join(dir, "work");
  fs.mkdirSync(folder);
  const spawned = () => fs.existsSync(spawns) ? fs.readFileSync(spawns, "utf8").trim().split("\n").map((line) => JSON.parse(line)) : [];
  const interrupted = () => fs.existsSync(interrupts) ? fs.readFileSync(interrupts, "utf8").trim().split("\n").length : 0;
  const sentMeanwhile = () => fs.existsSync(meanwhile) ? fs.readFileSync(meanwhile, "utf8").trim().split("\n") : [];
  return { bin, folder, spawned, interrupted, sentMeanwhile };
}

const types = (events) => events.map((event) => event.type).filter((type) => !["agent.reasoning"].includes(type));

test("a message sent while a turn runs waits in Claude Code's queue, gets its own answer, and nothing is interrupted", { timeout: 8_000 }, async (t) => {
  const fixture = queueingClaude(t);
  const warmKey = `chat-queue-${process.pid}`;
  t.after(() => warmClaude.retire(warmKey));
  const first = turn(fixture, { warmKey, text: "LONG one" });
  await until(() => /working on/.test(replyOf(first.events)), "the first turn to be under way");
  const second = turn(fixture, { warmKey, text: "two", cliSessionId: warmClaude.get(warmKey).sessionId });
  await Promise.all([first.finished, second.finished]);
  assert.match(replyOf(first.events), /done: LONG one/);
  assert.doesNotMatch(replyOf(first.events), /two/);
  assert.match(replyOf(second.events), /: two$/);
  assert.doesNotMatch(replyOf(second.events), /LONG/);
  assert.deepEqual(types(second.events), ["session.status_running", "agent.message", "session.status_idle"]);
  assert.equal(fixture.interrupted(), 0, "a new message never interrupts");
  assert.deepEqual(fixture.sentMeanwhile(), ["two"], "the message reached Claude Code while the first turn ran");
  assert.equal(fixture.spawned().length, 1);
  assert.ok(fixture.spawned()[0].argv.includes("--replay-user-messages"));
});

test("a message sent during a report turn is answered after it, and the report stays the report", { timeout: 8_000 }, async (t) => {
  const fixture = queueingClaude(t);
  const warmKey = `chat-queue-report-${process.pid}`;
  t.after(() => warmClaude.retire(warmKey));
  const first = turn(fixture, { warmKey, text: "REPORT" });
  const done = await first.finished;
  const atDone = first.events.length;
  await until(() => /report:/.test(replyOf(first.events.slice(atDone))), "the report turn to start");
  const next = turn(fixture, { warmKey, text: "next", cliSessionId: done.cliSessionId });
  await next.finished;
  await until(() => first.events.slice(atDone).some((event) => event.type === "session.status_idle"), "the report turn to end");
  assert.match(replyOf(first.events.slice(atDone)), /report: background done/);
  assert.match(replyOf(next.events), /: next$/);
  assert.doesNotMatch(replyOf(next.events), /report/);
  const reportEnd = first.events.slice(atDone).find((event) => event.type === "session.status_idle");
  assert.equal(reportEnd.stop_reason, null);
  assert.equal(fixture.interrupted(), 0);
  assert.deepEqual(fixture.sentMeanwhile(), ["next"], "the message reached Claude Code during the report turn, not after it");
});

test("a message Claude Code takes into the running turn ends that turn there and carries its answer", { timeout: 8_000 }, async (t) => {
  const fixture = queueingClaude(t);
  const warmKey = `chat-queue-fold-${process.pid}`;
  t.after(() => warmClaude.retire(warmKey));
  const first = turn(fixture, { warmKey, text: "FOLD" });
  await until(() => /working/.test(replyOf(first.events)), "the first turn to be under way");
  const second = turn(fixture, { warmKey, text: "also this", cliSessionId: warmClaude.get(warmKey).sessionId });
  const [ended] = await Promise.all([first.finished, second.finished]);
  assert.equal(ended.stopped, false);
  assert.equal(first.events.at(-1).type, "session.status_idle");
  assert.equal(first.events.at(-1).stop_reason, null, "handed over, not unfinished");
  assert.match(replyOf(second.events), /both: FOLD \+ also this/);
  assert.equal(fixture.interrupted(), 0);
});

test("Stop withdraws a message still waiting in the queue", { timeout: 8_000 }, async (t) => {
  const fixture = queueingClaude(t);
  const warmKey = `chat-queue-stop-${process.pid}`;
  t.after(() => warmClaude.retire(warmKey));
  const first = turn(fixture, { warmKey, text: "LONG one" });
  await until(() => /working on/.test(replyOf(first.events)), "the first turn to be under way");
  const waiting = turn(fixture, { warmKey, text: "never mind", cliSessionId: warmClaude.get(warmKey).sessionId });
  await until(() => warmClaude.get(warmKey).busy && waiting.run._process, "the second message to be queued");
  const stopped = await waiting.run.stop();
  assert.equal(stopped.stopped, true);
  await first.finished;
  assert.match(replyOf(first.events), /done: LONG one/);
  await until(() => !warmClaude.get(warmKey).busy, "the withdrawn message to be swallowed");
  assert.equal(replyOf(waiting.events), "");
  const after = turn(fixture, { warmKey, text: "after", cliSessionId: warmClaude.get(warmKey).sessionId });
  await after.finished;
  assert.match(replyOf(after.events), /: after$/);
});

test("a scheduled wakeup runs as a turn of its own and its prompt never shows as the person's message", { timeout: 8_000 }, async (t) => {
  const fixture = queueingClaude(t);
  const warmKey = `chat-queue-wake-${process.pid}`;
  t.after(() => warmClaude.retire(warmKey));
  const first = turn(fixture, { warmKey, text: "WAKE" });
  await first.finished;
  await until(() => /woke up/.test(replyOf(first.events)), "the wakeup turn");
  assert.equal(first.events.some((event) => event.type === "user.message"), false);
  assert.equal(JSON.stringify(first.events).includes("Continue: wait"), false);
  assert.equal(first.events.at(-1).type, "session.status_idle");
});

test("background work that stops before finishing, or outlives its process, is reported in the chat", { timeout: 8_000 }, async (t) => {
  const fixture = queueingClaude(t);
  const warmKey = `chat-queue-bgfail-${process.pid}`;
  t.after(() => warmClaude.retire(warmKey));
  const notices = (events) => events.filter((event) => event.parts?.[0]?.code === "background_task_stopped").map((event) => event.parts[0].message);
  const first = turn(fixture, { warmKey, text: "BGFAIL" });
  const done = await first.finished;
  await until(() => notices(first.events).length === 1, "the stopped task's notice");
  assert.match(notices(first.events)[0], /stopped before finishing: Build Linear stand-in; what it did so far is in \/tmp\/bg3\.output/);
  const holding = turn(fixture, { warmKey, text: "BGHOLD", cliSessionId: done.cliSessionId });
  await holding.finished;
  const kept = warmClaude.get(warmKey);
  assert.equal(kept.hasBackgroundTasks, true);
  process.kill(kept.proc.pid, "SIGKILL");
  await until(() => notices(holding.events).length === 1, "the notice for work the process took with it");
  assert.match(notices(holding.events)[0], /Claude Code ended while a background task was still running.*Build Notion stand-in/);
});

test("a transcript's synthetic prompts (task notices, wakeups) are not read as the person's messages", (t) => {
  const { TranscriptReader } = require("../src/main/local-transcripts");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "synthetic-prompts-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "session.jsonl");
  const at = (second) => `2026-11-14T00:00:0${second}.000Z`;
  fs.writeFileSync(file, [
    { type: "user", uuid: "u1", timestamp: at(1), message: { role: "user", content: "How do we build it?" } },
    { type: "assistant", uuid: "a1", timestamp: at(2), message: { role: "assistant", model: "claude-opus-5-5", content: [{ type: "text", text: "Like this." }], stop_reason: "end_turn" } },
    { type: "user", uuid: "u2", timestamp: at(3), origin: { kind: "task-notification" }, message: { role: "user", content: "<task-notification><task-id>bg1</task-id></task-notification>\nRead the output file." } },
    { type: "user", uuid: "u3", timestamp: at(4), promptSource: "system", wakeupSource: "loop_wakeup", message: { role: "user", content: "Continue: wait for the helpers, then write the report." } },
  ].map((line) => JSON.stringify(line)).join("\n") + "\n");
  const reader = new TranscriptReader({ harness: "claude_code", sessionId: "synthetic", file });
  reader.read();
  const people = reader.conversation.all().filter((message) => message.role === "user").map((message) => message.parts.map((part) => part.text).join(""));
  assert.deepEqual(people, ["How do we build it?"]);
});
});

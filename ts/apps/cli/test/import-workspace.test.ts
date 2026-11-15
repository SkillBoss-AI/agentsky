import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { collectSessionFiles } from "../src/import-files.js";
import { codexThreadName, loadedSkills, mcpServers, sharedInstructionPaths, workspaceState } from "../src/import-workspace.js";
import { prepareImport } from "../src/import-local.js";

let root = "";
let home = "";
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "ast-import-workspace-"));
  home = join(root, "home");
  mkdirSync(join(home, ".claude"), { recursive: true });
  vi.stubEnv("HOME", home);
  vi.stubEnv("CLAUDE_CONFIG_DIR", join(home, ".claude"));
  vi.stubEnv("CODEX_HOME", join(home, ".codex"));
});
afterEach(() => { vi.unstubAllEnvs(); rmSync(root, { recursive: true, force: true }); });

const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { stdio: "pipe" });

function repo() {
  const ws = join(home, "lab");
  mkdirSync(join(ws, "src"), { recursive: true });
  writeFileSync(join(ws, "src", "a.ts"), "export const a = 1;\n");
  git(ws, "init", "-q", "-b", "main");
  git(ws, "remote", "add", "origin", "https://someone:ghp_AAAABBBBCCCCDDDDEEEEFFFF@github.com/acme/lab.git");
  git(ws, "add", "-A");
  git(ws, "commit", "-q", "-m", "first");
  writeFileSync(join(ws, "src", "a.ts"), "export const a = 2;\n");
  return ws;
}

function skill(dir: string, name: string) {
  mkdirSync(join(dir, name, "scripts"), { recursive: true });
  writeFileSync(join(dir, name, "SKILL.md"), `---\nname: ${name}\n---\nDo the ${name} thing.\n`);
  writeFileSync(join(dir, name, "scripts", "run.mjs"), "console.log('run');\n");
  return join(dir, name);
}

const tool = (name: string, input: unknown) => ({ type: "assistant", sessionId: "s", message: { role: "assistant", content: [{ type: "tool_use", id: name, name, input }] } });

it("keeps tracked credential changes and unauthorized file contents out of the workspace patch", () => {
  const ws = repo();
  writeFileSync(join(ws, ".env"), "PASSWORD=before\n");
  writeFileSync(join(ws, "private.txt"), "before\n");
  git(ws, "add", ".env", "private.txt"); git(ws, "commit", "-q", "-m", "fixture");
  writeFileSync(join(ws, ".env"), "PASSWORD=arbitrary-secret-value\n");
  writeFileSync(join(ws, "private.txt"), "unauthorized-body\n");
  const allowed = (path: string) => !path.endsWith("private.txt");
  const state = workspaceState(ws, "claude_code", { found: [], missing: [] }, home, null, allowed);
  expect(state.patch).toContain("export const a = 2");
  expect(state.patch).not.toContain("arbitrary-secret-value");
  expect(state.patch).not.toContain("unauthorized-body");
  expect(workspaceState(ws, "claude_code", { found: [], missing: [] }, home, null, () => false)).toMatchObject({ manifest: { git: null, tree: [], mcp_servers: [] }, patch: null });
});

describe("loadedSkills", () => {
  it("finds a skill by the directory Claude Code names, by a Skill call and by a read SKILL.md, each once", () => {
    const shared = join(home, ".agents", "skills");
    const assay = skill(shared, "assay");
    const plate = skill(join(home, ".claude", "skills"), "plate");
    const named = skill(shared, "named");
    const records = [
      tool("Skill", { skill: "plate" }),
      { type: "user", message: { role: "user", content: [{ type: "tool_result", content: `Base directory for this skill: ${assay}\n\nDo the assay thing.` }] } },
      tool("Skill", { skill: "assay" }),
      tool("Skill", { skill: "gone" }),
    ];
    const found = loadedSkills(records, [join(named, "SKILL.md")], join(home, "lab"), home);
    expect(found.found.map((s) => s.name).sort()).toEqual(["assay", "named", "plate"]);
    expect(found.found.find((s) => s.name === "plate")?.dir).toContain(plate.split("/").pop());
    expect(found.missing).toEqual(["gone"]);
  });

  it("finds a Claude app skill whose folder has a space in its path, called by its plugin name before its folder is named", () => {
    const desktop = join(home, "Library", "Application Support", "Claude", "local-agent-mode-sessions", "skills-plugin", "org", "user", "skills");
    const browser = skill(desktop, "built-in-browser");
    const records = [
      tool("Skill", { skill: "anthropic-skills:built-in-browser" }),
      { type: "user", message: { role: "user", content: [{ type: "tool_result", content: `Base directory for this skill: ${browser}\n\n# Built-in browser` }] } },
    ];
    const found = loadedSkills(records, [], join(home, "lab"), home);
    expect(found.found.map((s) => s.dir)).toEqual([realpathSync(browser)]);
    expect(found.missing).toEqual([]);
  });

  it("resolves a plugin skill named only by its call from the Claude app's skill folder", () => {
    const desktop = join(home, "Library", "Application Support", "Claude", "local-agent-mode-sessions", "skills-plugin", "org", "user", "skills");
    const docx = skill(desktop, "docx");
    const found = loadedSkills([tool("Skill", { skill: "anthropic-skills:docx" })], [], join(home, "lab"), home);
    expect(found.found).toEqual([{ name: "anthropic-skills:docx", dir: realpathSync(docx) }]);
    expect(found.missing).toEqual([]);
  });
});

describe("mcpServers", () => {
  it("lists Claude Code servers with only the names of their keys, never the values", () => {
    const ws = join(home, "lab");
    mkdirSync(ws, { recursive: true });
    writeFileSync(join(home, ".claude.json"), JSON.stringify({
      mcpServers: { search: { type: "http", url: "https://mcp.example.com/v1?apiKey=sekret123&region=us", headers: { Authorization: "Bearer topsecretvalue" } } },
      projects: { [ws]: { mcpServers: { db: { command: "npx", args: ["-y", "pg-mcp"], env: { DATABASE_URL: "postgres://u:p@h/db" } } } } },
    }));
    writeFileSync(join(ws, ".mcp.json"), JSON.stringify({ mcpServers: { files: { command: "node", args: ["server.js"] } } }));
    const servers = mcpServers("claude_code", ws, home);
    expect(servers).toEqual([
      { name: "db", scope: "local", transport: "stdio", command: "npx", args: ["-y", "pg-mcp"], env: ["DATABASE_URL"] },
      { name: "files", scope: "project", transport: "stdio", command: "node", args: ["server.js"] },
      { name: "search", scope: "user", transport: "http", url: "https://mcp.example.com/v1", query: ["apiKey", "region"], headers: ["Authorization"] },
    ]);
    expect(JSON.stringify(servers)).not.toMatch(/sekret|topsecret|postgres:/);
  });

  it("reads Codex's config.toml", () => {
    mkdirSync(join(home, ".codex"), { recursive: true });
    writeFileSync(join(home, ".codex", "config.toml"), `[mcp_servers.docs]\ncommand = "uvx"\nargs = ["docs-mcp"]\n[mcp_servers.docs.env]\nDOCS_TOKEN = "abc"\n`);
    expect(mcpServers("codex", "", home)).toEqual([{ name: "docs", scope: "user", transport: "stdio", command: "uvx", args: ["docs-mcp"], env: ["DOCS_TOKEN"] }]);
  });
});

describe("workspaceState", () => {
  it("records the branch, commit, credential-free remote, file list and the uncommitted change", () => {
    const ws = repo();
    const { manifest, patch } = workspaceState(ws, "claude_code", { found: [], missing: [] }, home);
    expect(manifest.git).toMatchObject({ remote: "https://github.com/acme/lab.git", branch: "main", dirty: ["src/a.ts"] });
    expect(manifest.git?.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(manifest.tree).toEqual(["src/a.ts"]);
    expect(manifest.project).toBe("lab");
    expect(patch).toContain("+export const a = 2;");
  });
});

describe("collectSessionFiles", () => {
  it("carries the workspace description, the patch, shared instructions and the loaded skill's files", () => {
    const ws = repo();
    writeFileSync(join(home, "AGENTS.md"), "Shared rules.\n");
    mkdirSync(join(home, ".agents", "rules"), { recursive: true });
    writeFileSync(join(home, ".agents", "rules", "workflow.md"), "Verify.\n");
    skill(join(home, ".agents", "skills"), "assay");
    expect(sharedInstructionPaths(home)).toEqual([join(home, "AGENTS.md"), join(home, ".agents", "rules", "workflow.md")]);
    const files = collectSessionFiles([tool("Skill", { skill: "assay" }), tool("Read", { file_path: join(ws, "src", "a.ts") })], { harness: "claude_code", cwd: ws, budget: 10 * 1024 * 1024, home });
    expect(files.attached.map((file) => file.name)).toEqual(expect.arrayContaining([
      "agentsky/workspace.json", "agentsky/uncommitted.patch", "workspace/src/a.ts",
      "files/~/AGENTS.md", "files/~/.agents/rules/workflow.md", "skills/assay/SKILL.md", "skills/assay/scripts/run.mjs",
    ]));
    expect(files.setup).toEqual({ skills: ["assay"], missingSkills: [], mcpServers: [], git: true });
    const manifest = JSON.parse(Buffer.from(JSON.parse(files.lines[0]!).data, "base64").toString("utf8"));
    expect(manifest.skills).toEqual([{ name: "assay", found: true }]);
    expect(JSON.stringify(manifest)).not.toContain("ghp_");
  });
});

describe("the session's own title", () => {
  it("reads Codex's thread name from its session index, newest entry winning", () => {
    mkdirSync(join(home, ".codex"), { recursive: true });
    writeFileSync(join(home, ".codex", "session_index.jsonl"), [
      { id: "019a-thread", thread_name: "Old name", updated_at: "2026-10-01" },
      { id: "other", thread_name: "Someone else", updated_at: "2026-10-02" },
      { id: "019a-thread", thread_name: "Fix import titles", updated_at: "2026-10-03" },
    ].map((entry) => JSON.stringify(entry)).join("\n") + "\n{torn");
    expect(codexThreadName("019a-thread", home)).toBe("Fix import titles");
    expect(codexThreadName("missing", home)).toBeNull();
  });

  it("travels in workspace.json: Claude Code's recorded title", () => {
    const ws = repo();
    const file = join(root, "s.jsonl");
    writeFileSync(file, [
      { type: "user", sessionId: "s", cwd: ws, message: { role: "user", content: "hello" } },
      { type: "custom-title", customTitle: "AgentSky scout 发现的问题自动处理", sessionId: "s" },
    ].map((record) => JSON.stringify(record)).join("\n") + "\n");
    const prepared = prepareImport({ harness: "claude_code", sessionId: "s", workspace: ws, title: null, mtimeMs: 0, files: [file] });
    const resource = prepared.body.split("\n").filter(Boolean).map((line) => JSON.parse(line)).find((record) => record.name === "agentsky/workspace.json");
    expect(JSON.parse(Buffer.from(resource.data, "base64").toString("utf8")).title).toBe("AgentSky scout 发现的问题自动处理");
  });
});

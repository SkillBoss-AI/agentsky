import { isUtf8 } from "node:buffer";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { parse as parseToml } from "smol-toml";
import type { LocalAgent, LocalAgentId } from "./local-agents.js";
import { redactImportLine } from "@agent/spec";
import { isInstalledSkill, SKILL_NAME as MCP_SERVER_NAME } from "./skill.js";

const MAX_SKILL_FILE_BYTES = 1024 * 1024;
const MAX_IMPORT_DEPTH = 5;
const SKIPPED_DIRS = new Set([".git", "node_modules"]);

/** Where an import reads from: an agent setup also installs into, or Hermes, which only setup's import reads. */
export type ImportSource = Omit<LocalAgent, "id"> & { id: LocalAgentId | "hermes" };

export type LocalSkillFile = { path: string; bytes: Uint8Array };

/** One skill folder found on this machine. */
export type LocalSkill = {
  name: string;
  agent: ImportSource["id"];
  dir: string;
  /** Paths are relative to the skills directory, so they start with the folder's name. */
  files: LocalSkillFile[];
  bytes: number;
};

/** A skill folder that was found and will not be sent, and why. */
export type IgnoredSkill = { agent: ImportSource["id"]; dir: string; reason: string };

function frontmatterName(skillMd: string): string | null {
  const block = /^---\r?\n([\s\S]*?)\r?\n---/.exec(skillMd)?.[1];
  const name = block?.match(/^name:\s*["']?([^"'\r\n]+?)["']?\s*$/m)?.[1];
  return name?.trim() || null;
}

function sensitive(name: string): boolean {
  return name.startsWith(".env") || name.endsWith(".pem") || name.endsWith(".key");
}

function redacted(data: Buffer): Uint8Array | null {
  if (data.includes(0) || !isUtf8(data)) return new Uint8Array(data);
  try {
    const line = redactImportLine(JSON.stringify({ type: "import.resource", name: "skill", media_type: "text/plain", data: data.toString("base64") }), { requireStructured: true }).line;
    return new Uint8Array(Buffer.from((JSON.parse(line) as { data: string }).data, "base64"));
  } catch {
    return null;
  }
}

function skillFiles(root: string, prefix: string): LocalSkillFile[] {
  const files: LocalSkillFile[] = [];
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const path = join(root, entry.name);
    if (entry.isDirectory()) {
      if (!SKIPPED_DIRS.has(entry.name)) files.push(...skillFiles(path, `${prefix}/${entry.name}`));
    } else if (entry.isFile() && !sensitive(entry.name) && statSync(path).size <= MAX_SKILL_FILE_BYTES) {
      const bytes = redacted(readFileSync(path));
      if (bytes) files.push({ path: `${prefix}/${entry.name}`, bytes });
    }
  }
  return files;
}

/** Every skill a person keeps in their agents' skills directories. A folder
 *  without a named SKILL.md, the skill setup itself installed, and a second
 *  folder under a name already taken are left out and listed as ignored.
 *  Inside a folder, version-control and dependency directories, environment
 *  and key files, and files over 1 MB are not read; text files are redacted
 *  with the import redactor, and one it cannot redact safely is left out. */
export function readLocalSkills(agents: ImportSource[]): { skills: LocalSkill[]; ignored: IgnoredSkill[] } {
  const skills: LocalSkill[] = [];
  const ignored: IgnoredSkill[] = [];
  for (const agent of agents) {
    if (!existsSync(agent.skillsDir)) continue;
    for (const entry of readdirSync(agent.skillsDir, { withFileTypes: true })) {
      const dir = join(agent.skillsDir, entry.name);
      let isDir = entry.isDirectory();
      if (entry.isSymbolicLink()) {
        try { isDir = statSync(dir).isDirectory(); } catch { isDir = false; }
      }
      if (!isDir || !existsSync(join(dir, "SKILL.md")) || isInstalledSkill(dir)) continue;
      const name = frontmatterName(readFileSync(join(dir, "SKILL.md"), "utf8"));
      if (!name) {
        ignored.push({ agent: agent.id, dir, reason: "SKILL.md has no name" });
        continue;
      }
      const taken = skills.find((skill) => skill.name === name);
      if (taken) {
        ignored.push({ agent: agent.id, dir, reason: `${taken.agent} already has a skill named ${name}` });
        continue;
      }
      const files = skillFiles(dir, entry.name);
      skills.push({ name, agent: agent.id, dir, files, bytes: files.reduce((sum, file) => sum + file.bytes.length, 0) });
    }
  }
  return { skills, ignored };
}

/** One agent's global instruction file, with the files it imports inlined. */
export type LocalInstructions = {
  agent: ImportSource["id"];
  agentName: string;
  path: string;
  content: string;
  /** The imported files whose contents were inlined. */
  imports: string[];
};

const INSTRUCTION_FILES: Partial<Record<ImportSource["id"], string>> = { claude_code: "CLAUDE.md", codex: "AGENTS.md", cursor: "AGENTS.md", hermes: "SOUL.md" };

function inlineImports(content: string, from: string, home: string, depth: number, seen: string[]): string {
  let fence: { character: string; length: number } | undefined;
  return content.split(/\r?\n/).map((line) => {
    const marker = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
    if (marker) {
      if (!fence) fence = { character: marker[1]![0]!, length: marker[1]!.length };
      else if (marker[1]![0] === fence.character && marker[1]!.length >= fence.length && !marker[2]!.trim()) fence = undefined;
      return line;
    }
    const target = fence ? undefined : line.match(/^@(\S+\.(?:md|markdown|txt))$/i)?.[1];
    if (!target || depth >= MAX_IMPORT_DEPTH) return line;
    const path = target.startsWith("~/") ? join(home, target.slice(2)) : isAbsolute(target) ? target : resolve(dirname(from), target);
    if (seen.includes(path)) return "";
    let imported: string;
    try { imported = readFileSync(path, "utf8"); } catch { return line; }
    seen.push(path);
    return inlineImports(imported, path, home, depth + 1, seen).trim();
  }).join("\n");
}

/** The global instruction file of each agent that has one. A line that
 *  imports another local text file is replaced by that file's contents, so
 *  what is sent reads the way the agent itself reads it. The whole text then
 *  goes through the import redactor; one it cannot redact safely is left out. */
export function readGlobalInstructions(agents: ImportSource[], home: string = homedir()): LocalInstructions[] {
  const found: LocalInstructions[] = [];
  for (const agent of agents) {
    const file = INSTRUCTION_FILES[agent.id];
    if (!file) continue;
    const path = join(agent.root, file);
    let raw: string;
    try { raw = readFileSync(path, "utf8"); } catch { continue; }
    if (!raw.trim()) continue;
    const imports: string[] = [];
    const content = redacted(Buffer.from(inlineImports(raw, path, home, 0, imports)));
    if (content) found.push({ agent: agent.id, agentName: agent.name, path, content: Buffer.from(content).toString("utf8"), imports });
  }
  return found;
}

/** The one text a workspace keeps as its instructions. A single agent's file
 *  goes as it is; several are joined under a heading each, and a file whose
 *  text repeats an earlier one is left out. */
export function combineInstructions(found: LocalInstructions[]): string {
  const distinct = found.filter((item, index) => found.findIndex((other) => other.content.trim() === item.content.trim()) === index);
  if (distinct.length <= 1) return distinct[0]?.content ?? "";
  return distinct.map((item) => `# From ${item.agentName}\n\n${item.content.trim()}`).join("\n\n");
}

/** A remote tool server a local agent reaches with a bearer token. */
export type LocalSecret = { name: string; agent: LocalAgentId; url: string; token: string };

type ServerDef = { url?: unknown; headers?: unknown; http_headers?: unknown; bearer_token?: unknown };

function readJson(path: string): unknown {
  try { return JSON.parse(readFileSync(path, "utf8")); } catch { return undefined; }
}

function bearerOf(def: ServerDef): string | null {
  if (typeof def.bearer_token === "string" && def.bearer_token.trim()) return def.bearer_token.trim();
  const headers = (def.headers ?? def.http_headers) as Record<string, unknown> | undefined;
  if (!headers || typeof headers !== "object") return null;
  const entry = Object.entries(headers).find(([name]) => name.toLowerCase() === "authorization");
  const match = typeof entry?.[1] === "string" ? /^Bearer\s+(\S+)$/i.exec(entry[1].trim()) : null;
  return match?.[1] ?? null;
}

function serversOf(agent: LocalAgent, home: string): Record<string, ServerDef> {
  if (agent.id === "claude_code") return (readJson(join(home, ".claude.json")) as { mcpServers?: Record<string, ServerDef> } | undefined)?.mcpServers ?? {};
  if (agent.id === "cursor") return (readJson(join(agent.root, "mcp.json")) as { mcpServers?: Record<string, ServerDef> } | undefined)?.mcpServers ?? {};
  try {
    return (parseToml(readFileSync(join(agent.root, "config.toml"), "utf8")) as { mcp_servers?: Record<string, ServerDef> }).mcp_servers ?? {};
  } catch {
    return {};
  }
}

/** The bearer tokens the agents' own configuration sends to remote tool
 *  servers over https, one per server address. Nothing else in those files is
 *  treated as a secret. */
export function findLocalSecrets(agents: LocalAgent[], home: string = homedir()): LocalSecret[] {
  const secrets: LocalSecret[] = [];
  for (const agent of agents) {
    for (const [name, def] of Object.entries(serversOf(agent, home))) {
      if (name === MCP_SERVER_NAME) continue;
      if (!def || typeof def !== "object" || typeof def.url !== "string" || !/^https:\/\//i.test(def.url)) continue;
      const token = bearerOf(def);
      if (!token || /^\$\{?[A-Za-z_]/.test(token)) continue;
      if (secrets.some((secret) => secret.url === def.url)) continue;
      secrets.push({ name: secrets.some((secret) => secret.name === name) ? `${name}-${agent.id}` : name, agent: agent.id, url: def.url, token });
    }
  }
  return secrets;
}

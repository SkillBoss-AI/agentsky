// The local files a conversation worked with, attached to `sky import` as
// import.resource records: what its tools read and wrote, and the instruction
// files it ran under. Text travels redacted like the transcript; documents and
// images travel as their original bytes into the person's own workspace.

import { isUtf8 } from "node:buffer";
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, extname, isAbsolute, join, relative, resolve, sep, basename } from "node:path";
import { redactImportLine } from "@agent/spec";
import { importPathAllowed, importReadAllowed, repositoryRoot, loadedSkills, sharedInstructionPaths, skillFiles, workspaceState } from "./import-workspace.js";

export type AttachedFile = { name: string; kind: FileKind; bytes: number };
/** What the import carries beyond the files: the skills it loaded and the tool servers it was configured with. */
export type SessionSetup = { skills: string[]; missingSkills: string[]; mcpServers: string[]; git: boolean };
export type LeftOutFile = { path: string; reason: "credential or build file" | "missing" | "unsupported type" | "too large" | "over the upload budget" | "not valid UTF-8 text" | "could not be redacted safely" };
export type SessionFiles = { lines: string[]; bytes: number; attached: AttachedFile[]; leftOut: LeftOutFile[]; setup: SessionSetup };

type FileKind = "text" | "document" | "image";

/** The most one attached file may be, before base64. */
export const MAX_ATTACHED_FILE_BYTES = 10 * 1024 * 1024;

const INSTRUCTION_FILES = ["CLAUDE.md", "AGENTS.md", "HERMES.md", "GEMINI.md", ".cursorrules"];

const DOCUMENTS: Record<string, string> = {
  ".pdf": "application/pdf",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ".doc": "application/msword",
  ".rtf": "application/rtf",
  ".odt": "application/vnd.oasis.opendocument.text",
};
const IMAGES: Record<string, string> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp" };
const TEXT: Record<string, string> = {
  ".md": "text/markdown", ".mdx": "text/markdown", ".txt": "text/plain", ".csv": "text/csv", ".tsv": "text/tab-separated-values",
  ".html": "text/html", ".htm": "text/html", ".css": "text/css", ".scss": "text/css",
  ".json": "application/json", ".jsonl": "application/x-ndjson", ".ndjson": "application/x-ndjson",
  ".yaml": "application/yaml", ".yml": "application/yaml", ".toml": "application/toml", ".xml": "application/xml",
  ".sql": "application/sql", ".svg": "image/svg+xml", ".js": "application/javascript", ".mjs": "application/javascript", ".cjs": "application/javascript",
  ".py": "text/x-python", ".sh": "text/x-shellscript", ".bash": "text/x-shellscript", ".zsh": "text/x-shellscript",
};
const PLAIN_TEXT = new Set([".ts", ".tsx", ".jsx", ".mts", ".cts", ".go", ".rs", ".java", ".kt", ".swift", ".rb", ".php", ".c", ".h", ".cc", ".cpp", ".hpp", ".cs", ".scala", ".lua", ".r", ".m", ".tex", ".bib", ".ipynb", ".prisma", ".graphql", ".proto", ".ini", ".cfg", ".conf", ".log", ".rst", ".vue", ".svelte", ".astro", ".tf", ".hcl", ".gradle", ".lock", ".patch", ".diff"]);
const PLAIN_NAMES = new Set(["Dockerfile", "Makefile", "Procfile", "Gemfile", "Rakefile", "LICENSE", "README", ".cursorrules", ".gitignore", ".dockerignore", ".editorconfig", ".prettierrc", ".eslintrc"]);

/** The import collector's media classification, shared with environment packers. */
export function importFileType(path: string): { kind: FileKind; mediaType: string } | null {
  const ext = extname(path).toLowerCase();
  if (DOCUMENTS[ext]) return { kind: "document", mediaType: DOCUMENTS[ext] };
  if (IMAGES[ext]) return { kind: "image", mediaType: IMAGES[ext] };
  if (TEXT[ext]) return { kind: "text", mediaType: TEXT[ext] };
  if (PLAIN_TEXT.has(ext) || PLAIN_NAMES.has(basename(path))) return { kind: "text", mediaType: "text/plain" };
  return null;
}

const SHELL_READ = /(?:^|[\s;&|(`"'])(?:cat|head|tail|nl|less|more|wc|bat|sed\s+-n\s+(?:'[^']*'|"[^"]*"|\S+))(?:\s+-[\w-]+(?:\s+\d+)?)*\s+((?:~|\.{0,2}\/)?[\w@%+./~-]*[\w-]\.[\w]{1,10}|\/[\w@%+./-]+)/g;
const PATH_KEYS = ["file_path", "path", "notebook_path", "filePath", "target_file"];

const obj = (value: unknown): Record<string, unknown> | null => (value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null);
const str = (value: unknown): string => (typeof value === "string" ? value : "");

export { importPathAllowed };

type RecordedTool = { name: string; input: unknown; cwd: string; record: number };

function recordedTools(records: readonly unknown[], cwd: string): RecordedTool[] {
  const out: RecordedTool[] = [];
  let context = cwd;
  records.forEach((raw, index) => {
    const record = obj(raw);
    if (!record) return;
    const payload = obj(record.payload);
    if (record.type === "turn_context" || record.type === "session_meta") context = str(payload?.cwd) || context;
    const base = str(record.cwd) || context;
    const add = (name: string, input: unknown) => out.push({ name, input, cwd: str(obj(input)?.workdir) || str(obj(input)?.cwd) || base, record: index });
    const content = obj(record.message)?.content;
    if (record.type === "assistant" && Array.isArray(content)) for (const rawBlock of content) {
      const block = obj(rawBlock);
      if (block?.type === "tool_use") add(str(block.name), block.input);
    }
    if (record.type === "response_item" && (payload?.type === "function_call" || payload?.type === "custom_tool_call")) {
      let input: unknown = payload.arguments ?? payload.input ?? "";
      if (typeof input === "string") { try { input = JSON.parse(input); } catch {} }
      add(str(payload.name), input);
    }
  });
  return out;
}

function literalPath(raw: string, cwd: string, home: string): string | null {
  if (!raw || raw.length > 1000 || /[\x00-\x1f$`*?{}\[\]\\]/.test(raw) || (raw.startsWith("~") && !raw.startsWith("~/"))) return null;
  const path = raw.replace(/^~(?=\/)/, home);
  return isAbsolute(path) ? resolve(path) : cwd ? resolve(cwd, path) : null;
}

function shellDirectories(text: string, cwd: string, home: string, onCommand?: (text: string, cwd: string) => void): { cwd: string; kind: "shell_cd" | "git_c" }[] {
  const tokens = text.match(/'[^']*'|"[^"]*"|&&|\|\||[;\n|&]|[^\s;&|]+/g) ?? [];
  const out: { cwd: string; kind: "shell_cd" | "git_c" }[] = [];
  let base = cwd;
  let segment: string[] = [];
  const visit = () => {
    // Keep a completed literal prefix (e.g. cd repo && rg 'a\\.b' | head),
    // but never infer directories or reads through unsupported shell syntax.
    if (segment.some(word => /[`$()<>\\]/.test(word) || /^['"]~/.test(word) || /^['"]/.test(word) && word.at(-1) !== word[0])) return false;
    onCommand?.(segment.join(" "), base);
    const words = segment.map(word => /^['"]/.test(word) ? word.slice(1, -1) : word);
    if (words[0] === "cd" && (words.length === 2 || words.length === 3 && words[1] === "--")) {
      const path = literalPath(words.at(-1)!, base, home);
      if (path) { base = path; out.push({ cwd: path, kind: "shell_cd" }); }
    }
    if (words[0] === "git") {
      let dir = base;
      for (let i = 1; words[i] === "-C" && words[i + 1]; i += 2) {
        const path = literalPath(words[i + 1]!, dir, home);
        if (!path) break;
        dir = path; out.push({ cwd: path, kind: "git_c" });
      }
    }
    segment = [];
    return true;
  };
  for (const token of tokens) {
    if ([";", "\n", "&&"].includes(token)) { if (!visit()) return out; }
    else if (["|", "||", "&"].includes(token)) return out;
    else segment.push(token);
  }
  visit();
  return out;
}

export type SessionWorkspace = { path: string; provenance: string[]; cwd: string; root: string | null; sources: { kind: "session_cwd" | "tool_cwd" | "shell_cd" | "git_c"; record: number | null; tool?: string }[] };

/** Existing directories and Git roots explicitly named by recorded tools. Reports denied candidate directories before Git reads; inaccessible ancestors only stop repository lookup. */
export function sessionWorkspaces(records: readonly unknown[], cwd: string, home = homedir(), pathAllowed: (path: string) => boolean = () => true, onDenied?: (path: string) => void): SessionWorkspace[] {
  const out = new Map<string, SessionWorkspace>();
  const roots = new Map<string, string | null>();
  const add = (raw: string, source: SessionWorkspace["sources"][number]) => {
    const path = literalPath(raw, cwd, home);
    if (!path) return;
    if (!pathAllowed(path)) {
      let directory = false;
      try { directory = statSync(path).isDirectory(); } catch {}
      if (directory) onDenied?.(path);
      return;
    }
    if (path === resolve(home) || path === dirname(path) || !importPathAllowed(path)) return;
    let real: string;
    try { real = realpathSync(path); if (!statSync(real).isDirectory()) return; } catch { return; }
    if (!pathAllowed(real)) { onDenied?.(real); return; }
    if (!importPathAllowed(real)) return;
    if (!roots.has(real)) roots.set(real, repositoryRoot(real, candidate => (candidate.endsWith("/.git") || importPathAllowed(candidate)) && pathAllowed(candidate)));
    let root: string | null = roots.get(real) ?? null;
    let realHome = resolve(home);
    try { realHome = realpathSync(home); } catch {}
    if (real === realHome || real === dirname(real)) return;
    if (root && (root === realHome || root === dirname(root) || !pathAllowed(root))) root = null;
    const key = root ?? real;
    const entry = out.get(key) ?? { path: key, provenance: [], cwd: real, root, sources: [] };
    if (!entry.sources.some(item => item.kind === source.kind && item.record === source.record && item.tool === source.tool)) entry.sources.push(source);
    entry.provenance = entry.sources.map(item => `${item.kind}${item.record === null ? "" : `:record=${item.record}`}${item.tool ? `:tool=${item.tool}` : ""}`);
    out.set(key, entry);
  };
  add(cwd, { kind: "session_cwd", record: null });
  for (const call of recordedTools(records, cwd)) {
    add(call.cwd, { kind: "tool_cwd", record: call.record, tool: call.name });
    if (!/bash|shell|exec|terminal|command|run/i.test(call.name)) continue;
    for (const entry of shellDirectories(shellText(call.input), literalPath(call.cwd, cwd, home) ?? "", home)) add(entry.cwd, { kind: entry.kind, record: call.record, tool: call.name });
  }
  return [...out.values()];
}

function shellText(input: unknown): string {
  if (typeof input === "string") return input;
  const i = obj(input);
  if (!i) return "";
  const command = Array.isArray(i.command) && i.command.length === 3 && /(?:^|\/)(?:bash|sh|zsh)$/.test(str(i.command[0])) && /^-[a-z]*c$/.test(str(i.command[1]))
    ? str(i.command[2]) : Array.isArray(i.command) ? i.command.filter((part): part is string => typeof part === "string").map(part => JSON.stringify(part)).join(" ") : str(i.command);
  return [command, str(i.cmd), str(i.script)].filter(Boolean).join("\n");
}

/** Every path a recorded tool call read or wrote, resolved against the directory it ran in. */
export function touchedPaths(records: readonly unknown[], cwd: string, home = homedir()): string[] {
  const out = new Set<string>();
  const add = (raw: string, base: string) => {
    if (!raw || raw.length > 1000) return;
    const path = raw.replace(/^~(?=\/)/, home);
    if (isAbsolute(path)) out.add(resolve(path));
    else if (base) out.add(resolve(base, path));
  };
  const call = (name: string, input: unknown, directory: string) => {
    const i = obj(input);
    const base = literalPath(directory, cwd, home) ?? "";
    if (i) for (const key of PATH_KEYS) add(str(i[key]), base);
    const patch = typeof input === "string" ? input : str(i?.input) || str(i?.patch);
    for (const match of patch.matchAll(/^\*\*\* (?:Add|Update) File: (.+)$/gm)) add(match[1]!.trim(), base);
    if (!/bash|shell|exec|terminal|command|run/i.test(name)) return;
    shellDirectories(shellText(input).replace(/\\n/g, "\n"), base, home, (text, directory) => {
      for (const match of text.matchAll(SHELL_READ)) add(match[1]!, directory);
    });
  };
  for (const entry of recordedTools(records, cwd)) call(entry.name, entry.input, entry.cwd);
  return [...out];
}

function gitRoot(dir: string, allowed: (path: string) => boolean = () => true): string | null {
  for (let d = dir; ; d = dirname(d)) {
    if (!allowed(d)) return null;
    if (existsSync(join(d, ".git"))) return d;
    if (d === dirname(d)) return null;
  }
}

/** Project instruction files from the working directory up to its repository root, then the harness's global one. */
export function instructionPaths(cwd: string, harness: string, home = homedir(), pathAllowed?: (path: string) => boolean): string[] {
  const out: string[] = [];
  if (cwd && importReadAllowed(cwd, pathAllowed) && existsSync(cwd)) {
    const root = gitRoot(cwd, path => importReadAllowed(path, pathAllowed)) ?? cwd;
    for (let d = resolve(cwd); ; d = dirname(d)) {
      for (const name of INSTRUCTION_FILES) out.push(join(d, name));
      if (d === root || d === dirname(d)) break;
    }
  }
  if (harness === "claude_code") out.push(join(process.env.CLAUDE_CONFIG_DIR ?? join(home, ".claude"), "CLAUDE.md"));
  if (harness === "codex") out.push(join(process.env.CODEX_HOME ?? join(home, ".codex"), "AGENTS.md"));
  out.push(...sharedInstructionPaths(home, pathAllowed));
  return out.filter((path) => { if (!importReadAllowed(path, pathAllowed)) return false; try { return statSync(path).isFile(); } catch { return false; } });
}

/** Where an attached file appears in the imported session: under `workspace/` inside the working directory, else under `files/`. */
export function resourceName(path: string, cwd: string, home = homedir()): string {
  const original = path;
  try { path = realpathSync(path); } catch {}
  try { cwd = cwd ? realpathSync(cwd) : cwd; } catch {}
  try { home = realpathSync(home); } catch {}
  const inside = cwd ? relative(resolve(cwd), path) : "";
  if (cwd && inside && !inside.startsWith("..") && !isAbsolute(inside)) return `workspace/${inside.split(sep).join("/")}`;
  const underHome = relative(home, path);
  const shown = !underHome.startsWith("..") && !isAbsolute(underHome) ? `~/${underHome}` : original.replace(/^\/+/, "");
  return `files/${shown.split(sep).join("/")}`;
}

const ORDER: Record<FileKind, number> = { text: 0, document: 1, image: 2 };

function resourceLine(name: string, mediaType: string, data: Buffer): string {
  return redactImportLine(JSON.stringify({ type: "import.resource", name, media_type: mediaType, data: data.toString("base64") }), { requireStructured: true }).line + "\n";
}

/**
 * The import.resource lines for a conversation's working picture, within `budget` bytes of upload body:
 * first `agentsky/workspace.json` (repository state, file list, skills and tool servers, see
 * `workspaceState`) and `agentsky/uncommitted.patch`, then the files it read, wrote or ran under and
 * the files of every skill it loaded as `skills/<name>/<path>`. Text first, then documents, then images,
 * smallest first within each; whatever does not fit is reported as left out, never silently dropped.
 */
export function collectSessionFiles(records: readonly unknown[], opts: { harness: string; cwd: string; budget: number; exclude?: readonly string[]; home?: string; title?: string | null; pathAllowed?: (path: string) => boolean }): SessionFiles {
  const home = opts.home ?? homedir();
  const exclude = new Set((opts.exclude ?? []).map((path) => resolve(path)));
  const leftOut: LeftOutFile[] = [];
  const candidates: { path: string; name: string; kind: FileKind; mediaType: string; size: number }[] = [];
  const seen = new Set<string>();
  const touched = touchedPaths(records, opts.cwd, home);
  const skills = loadedSkills(records, touched, opts.cwd, home, opts.pathAllowed);
  const workspaces = sessionWorkspaces(records, opts.cwd, home, opts.pathAllowed);
  const consider = (path: string, name: string) => {
    if (exclude.has(path)) return;
    if (!importReadAllowed(path, opts.pathAllowed)) { leftOut.push({ path, reason: "credential or build file" }); return; }
    let identity = path;
    try { identity = realpathSync(path); } catch {}
    if (seen.has(identity)) return;
    seen.add(identity);
    if (!importPathAllowed(path) || !importReadAllowed(path, opts.pathAllowed) || (existsSync(path) && !importPathAllowed(realpathSync(path)))) { leftOut.push({ path, reason: "credential or build file" }); return; }
    let size: number;
    try { const stat = statSync(path); if (!stat.isFile()) return; size = stat.size; }
    catch { leftOut.push({ path, reason: "missing" }); return; }
    const type = importFileType(path);
    if (!type) { leftOut.push({ path, reason: "unsupported type" }); return; }
    if (size > MAX_ATTACHED_FILE_BYTES) { leftOut.push({ path, reason: "too large" }); return; }
    candidates.push({ path, name, ...type, size });
  };
  for (const path of [...instructionPaths(opts.cwd, opts.harness, home, opts.pathAllowed), ...workspaces.flatMap(workspace => instructionPaths(workspace.cwd, opts.harness, home, opts.pathAllowed)), ...touched]) consider(path, resourceName(path, opts.cwd, home));
  for (const skill of skills.found) for (const file of skillFiles(skill, opts.pathAllowed)) consider(file.path, file.name);
  candidates.sort((a, b) => ORDER[a.kind] - ORDER[b.kind] || a.size - b.size);
  const lines: string[] = [];
  const attached: AttachedFile[] = [];
  let bytes = 0;
  const state = workspaceState(opts.cwd, opts.harness, skills, home, opts.title ?? null, opts.pathAllowed);
  const described = !!opts.cwd || !!state.manifest.title || state.manifest.skills.length > 0 || state.manifest.mcp_servers.length > 0;
  const generated: { name: string; mediaType: string; data: Buffer }[] = [
    ...(described ? [{ name: "agentsky/workspace.json", mediaType: "application/json", data: Buffer.from(JSON.stringify(state.manifest, null, 2)) }] : []),
    ...(state.patch ? [{ name: "agentsky/uncommitted.patch", mediaType: "text/x-diff", data: Buffer.from(state.patch) }] : []),
  ];
  const roots = [...new Set(workspaces.map(workspace => workspace.root).filter((root): root is string => !!root))];
  const initialRoot = workspaces.find(workspace => workspace.sources.some(source => source.kind === "session_cwd"))?.root ?? null;
  for (const [index, root] of roots.filter(root => root !== initialRoot).entries()) {
    const context = workspaceState(root, opts.harness, skills, home, opts.title ?? null, opts.pathAllowed);
    const sources = workspaces.filter(workspace => workspace.root === root).flatMap(workspace => workspace.sources);
    generated.push({ name: `agentsky/workspaces/${index + 1}/workspace.json`, mediaType: "application/json", data: Buffer.from(JSON.stringify({ ...context.manifest, sources }, null, 2)) });
    if (context.patch) generated.push({ name: `agentsky/workspaces/${index + 1}/uncommitted.patch`, mediaType: "text/x-diff", data: Buffer.from(context.patch) });
  }
  for (const file of generated) {
    let line: string;
    try { line = resourceLine(file.name, file.mediaType, file.data); }
    catch { leftOut.push({ path: file.name, reason: "could not be redacted safely" }); continue; }
    const size = Buffer.byteLength(line);
    if (bytes + size > opts.budget) { leftOut.push({ path: file.name, reason: "over the upload budget" }); continue; }
    bytes += size;
    lines.push(line);
    attached.push({ name: file.name, kind: "text", bytes: file.data.length });
  }
  for (const file of candidates) {
    let data: Buffer;
    try { if (!importReadAllowed(file.path, opts.pathAllowed) || !importPathAllowed(realpathSync(file.path))) throw new Error("Local file is no longer allowed"); data = readFileSync(file.path); } catch { leftOut.push({ path: file.path, reason: "missing" }); continue; }
    if (file.kind === "text" && data.includes(0)) { leftOut.push({ path: file.path, reason: "not valid UTF-8 text" }); continue; }
    let line: string;
    try {
      line = resourceLine(file.name, file.mediaType, data);
    } catch {
      leftOut.push({ path: file.path, reason: file.kind === "text" && !isUtf8(data) ? "not valid UTF-8 text" : "could not be redacted safely" });
      continue;
    }
    const size = Buffer.byteLength(line);
    if (bytes + size > opts.budget) { leftOut.push({ path: file.path, reason: "over the upload budget" }); continue; }
    bytes += size;
    lines.push(line);
    attached.push({ name: file.name, kind: file.kind, bytes: data.length });
  }
  const setup: SessionSetup = {
    skills: skills.found.map((skill) => skill.name), missingSkills: skills.missing,
    mcpServers: state.manifest.mcp_servers.map((server) => server.name), git: state.manifest.git !== null,
  };
  return { lines, bytes, attached, leftOut, setup };
}

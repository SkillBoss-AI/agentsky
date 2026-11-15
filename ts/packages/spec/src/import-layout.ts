// The folder an imported conversation is restored into, shared by the uploader
// (which packs it on the person's computer) and the continuation (which builds
// it from an older upload's resources). Node-only: imported as
// `@agent/spec/import-layout`, never through the package index.

import { gzipSync } from "node:zlib";

/** One file of an imported conversation, as the uploader named it (`workspace/…`, `files/…`, `skills/…`, `agentsky/…`, `imported-attachments/…`). */
export type ImportedFile = { name: string; mediaType: string; data: Buffer };

/** A tool server the source agent was configured with, every secret value removed. */
export type ImportedMcpServer = {
  name: string;
  scope?: string;
  transport: "stdio" | "http" | "sse";
  command?: string;
  args?: string[];
  url?: string;
  env?: string[];
  headers?: string[];
  query?: string[];
};

/** The uploader's description of where the conversation worked (`agentsky/workspace.json`). */
export type ImportedWorkspace = {
  title?: string | null;
  cwd?: string | null;
  project?: string | null;
  git?: { remote?: string | null; branch?: string | null; commit?: string | null; dirty?: string[]; ahead?: number | null } | null;
  tree?: string[];
  tree_truncated?: boolean;
  skills?: { name: string; found: boolean }[];
  mcp_servers?: ImportedMcpServer[];
};

/** Who runs the restored session: its name in the README, the host of its own tool server (never written to `.mcp.json`), and the folder inside the copy that holds the import's notes, outside files and attachments. */
export type LayoutPlatform = { name: string; ownHost: RegExp; notesDir: string };

/** The restored folder's name, the files that fill it (path → bytes), and what it carries. */
export type ImportLayout = { folder: string; entries: Map<string, Buffer>; skills: string[]; mcpServers: string[] };

function folderName(workspace: ImportedWorkspace | null, sourceCwd: string | null): string {
  const raw = workspace?.project || (sourceCwd ? sourceCwd.split("/").filter(Boolean).pop() : "") || "";
  const cleaned = raw.replace(/[^A-Za-z0-9._ -]/g, "-").replace(/^[^A-Za-z0-9_]+/, "").replace(/\.\.+/g, ".").slice(0, 80).trim();
  return cleaned || "imported-session";
}

function envName(server: string, field: string): string {
  return `${server}_${field}`.toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_+|_+$/g, "");
}

function ownServer(server: ImportedMcpServer, platform: LayoutPlatform): boolean {
  try { return server.transport !== "stdio" && platform.ownHost.test(new URL(server.url ?? "").hostname); } catch { return false; }
}

/** The servers in Claude Code's `.mcp.json` shape, every removed value written as `${NAME:-}`: the person supplies it, and an unset one expands to empty instead of failing the file. The platform's own server is left out; a session already has its tools. */
export function mcpJson(servers: readonly ImportedMcpServer[], platform: LayoutPlatform): string {
  const entries = servers.filter(server => !ownServer(server, platform)).map(server => {
    if (server.transport === "stdio") {
      return [server.name, {
        command: server.command, ...(server.args?.length ? { args: server.args } : {}),
        ...(server.env?.length ? { env: Object.fromEntries(server.env.map(name => [name, `\${${name}:-}`])) } : {}),
      }];
    }
    const query = server.query?.length ? `?${server.query.map(name => `${encodeURIComponent(name)}=\${${envName(server.name, name)}:-}`).join("&")}` : "";
    return [server.name, {
      type: server.transport, url: `${server.url}${query}`,
      ...(server.headers?.length ? { headers: Object.fromEntries(server.headers.map(name => [name, `\${${envName(server.name, name)}:-}`])) } : {}),
    }];
  });
  return JSON.stringify({ mcpServers: Object.fromEntries(entries) }, null, 2) + "\n";
}

function bullet(items: readonly string[], none: string): string {
  return items.length ? items.map(item => `- ${item}`).join("\n") : `- ${none}`;
}

type Counts = { project: number; outside: number; attachments: number; wholeFolder: boolean };

function readme(folder: string, workspace: ImportedWorkspace | null, counts: Counts, skills: string[], mcpWritten: boolean, platform: LayoutPlatform): string {
  const git = workspace?.git;
  const servers = workspace?.mcp_servers ?? [];
  const missingSkills = (workspace?.skills ?? []).filter(skill => !skill.found).map(skill => skill.name);
  const secrets = servers.filter(server => !ownServer(server, platform)).flatMap(server => [
    ...(server.env ?? []),
    ...(server.headers ?? []).map(name => envName(server.name, name)),
    ...(server.query ?? []).map(name => envName(server.name, name)),
  ]);
  const where = workspace?.cwd ? ` (${workspace.cwd})` : "";
  return [
    "# Imported working copy",
    "",
    `This folder (/workspace/${folder}) holds what the imported conversation worked with on the person's computer.`,
    "It is historical context: verify a path before acting on it, and follow the person's current message.",
    "",
    "## Files",
    counts.wholeFolder
      ? `- The whole working directory${where}, ${counts.project} files at the same relative paths: its tracked files and new files git does not ignore (every file when it is not a repository), without version-control data, dependency and build output, or credential files.`
      : `- ${counts.project} files from the original working directory${where}, at the same relative paths: the files the conversation read, wrote or edited and its instruction files. The rest of the working tree did not travel${workspace?.tree?.length ? `; its full file list is in ${platform.notesDir}/workspace.json (\`tree\`)` : ""}.`,
    ...(counts.outside ? [`- ${counts.outside} files from elsewhere on that computer (shared instructions such as ~/AGENTS.md, and files outside the working directory) under ${platform.notesDir}/files/, with ~ as home/.`] : []),
    ...(counts.attachments ? [`- ${counts.attachments} attachments of the conversation under ${platform.notesDir}/attachments/.`] : []),
    "- Text was redacted on that computer before upload: a masked value (●●●●●) is a secret that was removed, not the real content.",
    "",
    "## Repository",
    ...(git ? [
      `- Remote: ${git.remote ?? "none"}`,
      `- Branch: ${git.branch ?? "detached"} at commit ${git.commit ?? "unknown"}${git.ahead ? ` (${git.ahead} commits not pushed)` : ""}`,
      ...(git.dirty?.length ? [`- Uncommitted changes in ${git.dirty.length} paths${counts.wholeFolder ? " are already in these files" : ""}; the change against that commit is ${platform.notesDir}/uncommitted.patch (apply with \`git apply\` on a checkout of that commit).`] : ["- No uncommitted changes."]),
      counts.wholeFolder
        ? "- This folder's own git history starts with this copy; the project's history is on the remote."
        : `- To get the whole repository, clone the remote at that commit (connect GitHub in ${platform.name} if it is private), apply the patch, then use the files here.`,
    ] : ["- The working directory was not a git repository."]),
    "",
    "## Skills",
    bullet(skills.map(name => `${name}: .claude/skills/${name}/SKILL.md (also .agents/skills/${name}/)`), "No skills were loaded."),
    ...(missingSkills.length ? ["", `Loaded but no longer on that computer, so not carried: ${missingSkills.join(", ")}.`] : []),
    "",
    "## Tool servers (MCP)",
    bullet(servers.map(server => `${server.name} (${server.transport}${server.scope ? `, ${server.scope}` : ""}): ${server.transport === "stdio" ? [server.command, ...(server.args ?? [])].join(" ") : server.url}`), "None were configured."),
    ...(mcpWritten ? ["", `They are written to .mcp.json in this folder with every key as \${NAME:-}, except ${platform.name}'s own server, whose tools this session already has. Their values never leave the person's computer${secrets.length ? `; these must be supplied to use them: ${[...new Set(secrets)].join(", ")}` : ""}. A stdio server runs only if its command is installed here, and Claude Code connects a project server only once it is approved.`] : []),
    "",
  ].join("\n");
}

function parseWorkspace(file: ImportedFile | undefined): ImportedWorkspace | null {
  if (!file) return null;
  try {
    const value = JSON.parse(file.data.toString("utf8"));
    return value && typeof value === "object" && !Array.isArray(value) ? value as ImportedWorkspace : null;
  } catch {
    return null;
  }
}

/**
 * The folder an import restores into a continued session: the project's own
 * files at their paths, each loaded skill under `.claude/skills` and
 * `.agents/skills`, the source agent's tool servers as `.mcp.json`, and
 * everything else with a README under `.agentsky-import/`. Null when the
 * import carried no files. `wholeFolder` names how many files of the working
 * directory the uploader packed itself; the README then describes a whole
 * copy and the `workspace/` resources are not repeated.
 */
export function importLayout(files: readonly ImportedFile[], sourceCwd: string | null, platform: LayoutPlatform, wholeFolder?: { files: number; paths: ReadonlySet<string> }): ImportLayout | null {
  if (!files.length && !wholeFolder) return null;
  const workspace = parseWorkspace(files.find(file => file.name === "agentsky/workspace.json"));
  const folder = folderName(workspace, sourceCwd);
  const entries = new Map<string, Buffer>();
  const skills = new Set<string>();
  const counts: Counts = { project: wholeFolder?.files ?? 0, outside: 0, attachments: 0, wholeFolder: Boolean(wholeFolder) };
  for (const file of files) {
    const [kind, ...rest] = file.name.split("/");
    const path = rest.join("/");
    if (kind === "workspace") {
      if (wholeFolder) continue;
      entries.set(path, file.data);
      counts.project += 1;
    } else if (kind === "files") { entries.set(`${platform.notesDir}/files/${path.replace(/^~\//, "home/")}`, file.data); counts.outside += 1; }
    else if (kind === "imported-attachments") { entries.set(`${platform.notesDir}/attachments/${path}`, file.data); counts.attachments += 1; }
    else if (kind === "agentsky") entries.set(`${platform.notesDir}/${path}`, file.data);
    else if (kind === "skills" && rest.length > 1) {
      const skill = rest[0]!.split(":").pop()!;
      const inside = rest.slice(1).join("/");
      skills.add(skill);
      entries.set(`.claude/skills/${skill}/${inside}`, file.data);
      entries.set(`.agents/skills/${skill}/${inside}`, file.data);
    }
  }
  const servers = (workspace?.mcp_servers ?? []).filter(server => server && typeof server.name === "string" && (server.transport === "stdio" ? typeof server.command === "string" : typeof server.url === "string"));
  const mcpWritten = servers.length > 0 && !entries.has(".mcp.json") && !wholeFolder?.paths.has(".mcp.json");
  if (mcpWritten) entries.set(".mcp.json", Buffer.from(mcpJson(servers, platform)));
  entries.set(`${platform.notesDir}/README.md`, Buffer.from(readme(folder, workspace ? { ...workspace, mcp_servers: servers } : null, counts, [...skills], mcpWritten, platform)));
  if (wholeFolder) for (const path of wholeFolder.paths) entries.delete(path);
  return { folder, entries, skills: [...skills], mcpServers: servers.map(server => server.name) };
}

const TAR_BLOCK = 512;

/** The two zero blocks that end a tar archive. */
export const TAR_END = Buffer.alloc(TAR_BLOCK * 2);

function header(name: string, size: number, type: "0" | "x"): Buffer {
  const block = Buffer.alloc(TAR_BLOCK);
  block.write(name, 0, 100, "utf8");
  block.write("0000644\0", 100);
  block.write("0000000\0", 108);
  block.write("0000000\0", 116);
  block.write(size.toString(8).padStart(11, "0") + "\0", 124);
  block.write("00000000000\0", 136);
  block.write("        ", 148);
  block.write(type, 156);
  block.write("ustar\0" + "00", 257);
  let sum = 0;
  for (const byte of block) sum += byte;
  block.write(sum.toString(8).padStart(6, "0") + "\0 ", 148);
  return block;
}

function paxRecord(key: string, value: string): Buffer {
  const body = ` ${key}=${value}\n`;
  let length = Buffer.byteLength(body);
  for (;;) {
    const total = String(length).length + length;
    if (String(total).length + length === total) return Buffer.from(`${total}${body}`);
    length += 1;
  }
}

/** The zero bytes that pad an entry of `size` bytes to a whole tar block. */
export function tarPadding(size: number): Buffer {
  const rest = size % TAR_BLOCK;
  return Buffer.alloc(rest ? TAR_BLOCK - rest : 0);
}

/** The header blocks for one regular file of `size` bytes at `path`; a path longer than ustar holds travels in a pax header first. */
export function tarHeader(path: string, size: number): Buffer {
  if (Buffer.byteLength(path) <= 100) return header(path, size, "0");
  const pax = paxRecord("path", path);
  return Buffer.concat([header("PaxHeader", pax.length, "x"), pax, tarPadding(pax.length), header(path, size, "0")]);
}

/** A gzipped POSIX tar of `entries`. */
export function tarGz(entries: readonly { path: string; data: Buffer }[]): Buffer {
  const blocks: Buffer[] = [];
  for (const entry of entries) blocks.push(tarHeader(entry.path, entry.data.length), entry.data, tarPadding(entry.data.length));
  blocks.push(TAR_END);
  return gzipSync(Buffer.concat(blocks));
}

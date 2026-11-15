// An agent manifest file (agent.toml with apiVersion = "agentsky/v1"): the whole agent, one key per agent field, applied
// with `sky agent apply -f` and written by `sky agent export`. The server validates it; the CLI only inlines
// `prompt_file` and `instructions[].file`, keeps the agent's `id` in the file so the next apply updates it, and points a
// refused field at its line. Ported from claude/rfc0183-p2-manifest.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { parse as parseToml, stringify as stringifyToml } from "smol-toml";
import { stampIdText } from "./agent-file.js";

export const MANIFEST_API_VERSION = "agentsky/v1";

/** A manifest file read for sending: the agent id it names, and the manifest body with file references inlined. */
export type ManifestFile = { id: string | null; manifest: Record<string, unknown> };

/** One changed field, as the apply answers it. */
export type ManifestChange = { field: string; before: unknown; after: unknown };

/** Read a manifest file; refuses a file without the manifest apiVersion. */
export function readManifestFile(path: string): ManifestFile {
  return manifestFromText(readFileSync(path, "utf8"), dirname(resolve(path)), path);
}

/** `readManifestFile` on the file's text; `base` is the directory `file =` references are read from. */
export function manifestFromText(text: string, base: string, label = "agent.toml"): ManifestFile {
  const { id, prompt_file: promptFile, ...manifest } = parseToml(text) as Record<string, unknown>;
  if (manifest.apiVersion !== MANIFEST_API_VERSION) {
    throw new Error(`${label}: apiVersion = "${MANIFEST_API_VERSION}" is required for sky agent apply (sky deploy reads files without it)`);
  }
  if (typeof promptFile === "string") {
    if (manifest.prompt !== undefined) throw new Error(`${label}: set prompt or prompt_file, not both`);
    manifest.prompt = readFileSync(resolve(base, promptFile), "utf8");
  }
  if (Array.isArray(manifest.instructions)) {
    manifest.instructions = manifest.instructions.map((entry: Record<string, unknown>) => {
      const { file, ...rest } = entry;
      if (typeof file !== "string") return rest;
      if (rest.content !== undefined) throw new Error(`${label}: instruction ${String(rest.name)} sets content and file`);
      return { ...rest, content: readFileSync(resolve(base, file), "utf8") };
    });
  }
  return { id: typeof id === "string" && id ? id : null, manifest };
}

/** A manifest as the file `sky agent export` writes: the agent's id first, then the manifest. */
export function manifestToToml(id: string, manifest: Record<string, unknown>): string {
  const { apiVersion, name, ...rest } = manifest;
  return `# Apply changes with \`sky agent apply -f <this file>\`. A key left out goes back to its default.\n${stringifyToml({ apiVersion, name, id, ...rest })}\n`;
}

/** Write the created agent's id into the file, leaving the rest of it as it is. */
export function stampManifestId(path: string, id: string): void {
  writeFileSync(path, stampIdText(readFileSync(path, "utf8"), id));
}

/**
 * The 1-based line of the file a refused field (`mcpServers.0.url`, as the API names it) is written on: the key's own
 * line, inside the n-th `[[table]]` for an array entry, else that table's header, else the top-level key. Null when the
 * file does not write it (a field left out, or an inline value the search cannot see into).
 */
export function lineOfField(text: string, field: string): number | null {
  const lines = text.split("\n");
  const [top, index, key] = field.split(".");
  const keyLine = (name: string, from = 0, to = lines.length) => {
    const at = lines.slice(from, to).findIndex((line) => new RegExp(`^\\s*"?${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"?\\s*=`).test(line));
    return at < 0 ? null : from + at;
  };
  if (top === undefined) return null;
  if (index !== undefined && /^\d+$/.test(index)) {
    const headers = lines.map((line, at) => (new RegExp(`^\\s*\\[\\[\\s*${top}\\s*\\]\\]`).test(line) ? at : -1)).filter((at) => at >= 0);
    const header = headers[Number(index)];
    if (header !== undefined) {
      const end = lines.findIndex((line, at) => at > header && /^\s*\[/.test(line));
      const within = key ? keyLine(key, header + 1, end < 0 ? lines.length : end) : null;
      return (within ?? header) + 1;
    }
  }
  const tableHeader = lines.findIndex((line) => new RegExp(`^\\s*\\[\\s*${top}\\s*\\]`).test(line));
  if (tableHeader >= 0) {
    const end = lines.findIndex((line, at) => at > tableHeader && /^\s*\[/.test(line));
    const within = index !== undefined ? keyLine(index, tableHeader + 1, end < 0 ? lines.length : end) : null;
    return (within ?? tableHeader) + 1;
  }
  const firstTable = lines.findIndex((line) => /^\s*\[/.test(line));
  const line = keyLine(top, 0, firstTable < 0 ? lines.length : firstTable);
  return line === null ? null : line + 1;
}

type RefusedIssue = { field: string; message: string };

/**
 * The lines `sky agent apply` prints for a refused manifest: each wrong field at its line in the file
 * (`agent.toml:12: mcpServers.0.url: url must be https to a public host`), from the API's `error.issues`.
 */
export function refusalLines(label: string, text: string, issues: RefusedIssue[]): string[] {
  return issues.map((issue) => {
    const line = lineOfField(text, issue.field);
    return `${label}${line ? `:${line}` : ""}: ${issue.field}: ${issue.message}`;
  });
}

/** What `sky agent apply` prints for an apply's answer. */
export function applyReport(id: string, created: boolean, changes: ManifestChange[], applied: boolean, version?: number): string[] {
  if (created) return [`Created ${id} from the manifest`, ...changes.map((change) => `  ${change.field}`)];
  if (changes.length === 0) return [`${id} already is what the manifest declares — nothing changed${version ? ` (version ${version})` : ""}`];
  const head = applied ? `Applied to ${id}${version ? ` (now version ${version})` : ""}:` : `Would change on ${id} (dry run, nothing written):`;
  return [head, ...changes.map((change) => `  ${change.field}: ${short(change.before)} → ${short(change.after)}`)];
}

function short(value: unknown): string {
  const text = JSON.stringify(value) ?? "null";
  return text.length > 80 ? `${text.slice(0, 77)}...` : text;
}

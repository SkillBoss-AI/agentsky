// Design systems: artifacts whose files hold project/design-system.json, the
// same file table a Claude Design System artifact keeps.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { api } from "./api.js";
import type { Artifact } from "./task-files.js";

/** A design system as `GET /artifacts/{id}/design-system` answers it, in the fields the CLI prints. */
export type DesignSystem = {
  artifact_id: string;
  name: string;
  version: number;
  title: string;
  editable: boolean;
  readme: string | null;
  last_change: { by: string; at: string; via?: string; note?: string } | null;
  tokens: { themes: Array<{ id: string; name: string }>; colors: unknown[]; typeGroups: Array<{ styles: unknown[] }>; spacing: unknown[]; radius: unknown[]; dropped: Array<{ family: string; name: string; reason: string }> } | null;
  components: Array<{ name: string; group: string | null }>;
  assets: Array<{ name: string; files: unknown[] }>;
};

const TEXT = /\.(mdx?|markdown|txt|json|m?js|cjs|jsx|tsx?|css|html?|svg|xml|csv|ya?ml|toml)$/i;
const MEDIA: Record<string, string> = {
  woff2: "font/woff2", woff: "font/woff", ttf: "font/ttf", otf: "font/otf", png: "image/png", jpg: "image/jpeg",
  jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", pdf: "application/pdf", mp4: "video/mp4", webm: "video/webm",
};

export async function listDesignSystems(): Promise<Artifact[]> {
  return (await api<{ artifacts: Artifact[] }>("GET", "/artifacts?kind=design_system")).artifacts;
}

export async function getDesignSystem(id: string): Promise<DesignSystem> {
  return (await api<{ design_system: DesignSystem }>("GET", `/artifacts/${encodeURIComponent(id)}/design-system`)).design_system;
}

export async function importDesignSystem(task: string, files: Record<string, string>, title?: string): Promise<Artifact> {
  return (await api<{ artifact: Artifact }>("POST", "/artifacts/design-systems", { task_id: task, files, ...(title ? { title } : {}) })).artifact;
}

export async function saveDesignTokens(id: string, baseVersion: number, tokens: Record<string, unknown>, note?: string): Promise<Artifact> {
  return (await api<{ artifact: Artifact }>("PUT", `/artifacts/${encodeURIComponent(id)}/design-system/tokens`, {
    base_version: baseVersion, tokens, ...(note ? { note } : {}),
  })).artifact;
}

export async function saveDesignSystemFile(id: string, path: string, baseVersion: number, change: { content: string } | { restore_version: number }, note?: string): Promise<Artifact> {
  return (await api<{ artifact: Artifact }>("PUT", `/artifacts/${encodeURIComponent(id)}/design-system/files/${path.split("/").map(encodeURIComponent).join("/")}`, {
    base_version: baseVersion, ...change, ...(note ? { note } : {}),
  })).artifact;
}

/**
 * A local design-system folder as the import's file table: every file under
 * `dir` keyed by its path relative to it, text as text and anything else as a
 * `data:` URI. Point it at the folder that holds `project/`, or at `project/`
 * itself; dot-files and folders are skipped.
 */
export function fileTableFrom(dir: string): Record<string, string> {
  const files: Record<string, string> = {};
  const walk = (current: string) => {
    for (const name of readdirSync(current)) {
      if (name.startsWith(".") || name === "node_modules") continue;
      const path = join(current, name);
      if (statSync(path).isDirectory()) { walk(path); continue; }
      const key = relative(dir, path).split(sep).join("/");
      const bytes = readFileSync(path);
      files[key] = TEXT.test(name) ? bytes.toString("utf8") : `data:${MEDIA[name.split(".").pop()?.toLowerCase() ?? ""] ?? "application/octet-stream"};base64,${bytes.toString("base64")}`;
    }
  };
  walk(dir);
  return files;
}

export function renderDesignSystem(system: DesignSystem): string {
  const tokens = system.tokens;
  const lines = [
    `${system.artifact_id}  ${system.title}  v${system.version}${system.editable ? "" : "  read-only"}`,
    tokens
      ? `themes ${tokens.themes.map((theme) => theme.id).join(", ")} · ${tokens.colors.length} colors · ${tokens.typeGroups.reduce((sum, group) => sum + group.styles.length, 0)} type styles · ${tokens.spacing.length} spacing · ${tokens.radius.length} radius`
      : "no tokens.json",
    `components: ${system.components.map((component) => component.name).join(", ") || "none"}`,
    `assets: ${system.assets.map((group) => `${group.name} (${group.files.length})`).join(", ") || "none"}`,
  ];
  if (system.last_change) lines.push(`last change: ${system.last_change.by}${system.last_change.via ? ` via ${system.last_change.via}` : ""} at ${system.last_change.at}`);
  for (const token of tokens?.dropped ?? []) lines.push(`not read: ${token.family} ${token.name || "(unnamed)"}: ${token.reason}`);
  return lines.join("\n");
}

/** Read or add workspace-private feedback without starting an agent. */
export async function designComments(id: string, input?: { text: string; target: string; base_version: number }): Promise<unknown> {
  return api(input ? "POST" : "GET", `/artifacts/${encodeURIComponent(id)}/design-system/comments`, input);
}

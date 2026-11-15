// sky clone (RFC-0038 §8): read the local harness's configuration and launch
// it as a hosted agent — or, when this machine is already linked, push the
// current prompt to that agent. Deterministic twin of the web paste-prompt
// flow: the harness adapter reads config directly and the secretless split is
// a code path, not an instruction.
//
// Clone launches. Sync updates. If the bones changed, clone again.
import { spawn } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import {
  mcpServersFromKept,
  splitMcpServers,
  type DroppedServer,
  type McpServerDef,
  supersededBy,
} from "@agent/spec";
import { api, ApiError } from "./api.js";
import { apiBase } from "./config.js";

const PROMPT_CAP = 100_000; // createAgentSchema's prompt max
const HARNESSES = ["claude_code", "codex", "openclaw"] as const;
type Harness = (typeof HARNESSES)[number];

type LinkFile = {
  baseUrl: string;
  agentId: string;
  clonedAt: string;
  lastSyncedAt?: string;
  /** Recorded at clone time so sync can report immutable drift (§4.2). */
  llm?: string | null;
  mcpServers?: string[];
};

/** One env var from a dropped server whose value is ready to vault. */
type SecretCandidate = {
  serverName: string;
  envKey: string;
  /** The actual secret value — never printed to the terminal. */
  value: string;
  /** Remote URL of the server, when available, for `allowed_hosts` scoping. */
  url?: string;
};

type LocalAgentConfig = {
  harness: Harness;
  configRoot: string;
  /** Assembled prompt: global + project instructions, labeled divider, ≤100k. */
  prompt: string;
  promptSources: string[];
  truncated: boolean;
  model?: string;
  keptServers: Record<string, McpServerDef>;
  droppedServers: DroppedServer[];
  /** Env-var secrets from dropped servers, ready to confirm and write to vault. */
  secretCandidates: SecretCandidate[];
};

type CloneOptions = {
  harness?: string;
  new?: boolean;
  dryRun?: boolean;
  yes?: boolean;
  open?: boolean;
};

// ---------------------------------------------------------------------------
// claude_code adapter (M2 ships this one; codex/openclaw follow)
// ---------------------------------------------------------------------------

function claudeConfigRoot(): string {
  return process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude");
}

function readIfExists(path: string): string | undefined {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return undefined;
  }
}

function readJson<T>(path: string): T | undefined {
  const raw = readIfExists(path);
  if (raw === undefined) return undefined;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return undefined;
  }
}

/** Local model, most specific first: project settings → global settings. */
function claudeModel(configRoot: string): string | undefined {
  const candidates = [
    join(process.cwd(), ".claude", "settings.local.json"),
    join(process.cwd(), ".claude", "settings.json"),
    join(configRoot, "settings.json"),
  ];
  for (const path of candidates) {
    const model = readJson<{ model?: string }>(path)?.model;
    if (typeof model === "string" && model.trim()) return model.trim();
  }
  return undefined;
}

/** MCP definitions from ~/.claude.json (global + this project) and ./.mcp.json. */
function claudeMcpServers(): Record<string, McpServerDef> {
  const merged: Record<string, McpServerDef> = {};
  const userConfig = readJson<{
    mcpServers?: Record<string, McpServerDef>;
    projects?: Record<string, { mcpServers?: Record<string, McpServerDef> }>;
  }>(join(homedir(), ".claude.json"));
  Object.assign(merged, userConfig?.mcpServers ?? {});
  Object.assign(merged, userConfig?.projects?.[process.cwd()]?.mcpServers ?? {});
  const projectConfig = readJson<{ mcpServers?: Record<string, McpServerDef> }>(
    join(process.cwd(), ".mcp.json"),
  );
  Object.assign(merged, projectConfig?.mcpServers ?? {});
  return merged;
}

function assemblePrompt(parts: { label: string; content: string }[]): {
  prompt: string;
  truncated: boolean;
} {
  const joined = parts
    .map((p) => `# ── ${p.label} ──\n\n${p.content.trim()}`)
    .join("\n\n")
    .trim();
  if (joined.length <= PROMPT_CAP) return { prompt: joined, truncated: false };
  // Oversized files truncate project-last (§10): the tail — project content —
  // is what gets cut, and the notice replaces the cut.
  const notice = "\n\n[truncated by sky clone: local instructions exceeded the 100k prompt cap]";
  return { prompt: joined.slice(0, PROMPT_CAP - notice.length) + notice, truncated: true };
}

function readClaudeCode(): LocalAgentConfig {
  const configRoot = claudeConfigRoot();
  const parts: { label: string; content: string }[] = [];
  const sources: string[] = [];
  const global = readIfExists(join(configRoot, "CLAUDE.md"));
  if (global?.trim()) {
    parts.push({ label: "Global CLAUDE.md", content: global });
    sources.push("global CLAUDE.md");
  }
  for (const name of ["CLAUDE.md", "AGENTS.md"]) {
    const project = readIfExists(join(process.cwd(), name));
    if (project?.trim()) {
      parts.push({ label: `Project ${name}`, content: project });
      sources.push(`project ${name}`);
      break;
    }
  }
  const { prompt, truncated } = assemblePrompt(parts);
  const allServers = claudeMcpServers();
  const { kept, dropped } = splitMcpServers(allServers);
  const secretCandidates: SecretCandidate[] = [];
  for (const d of dropped) {
    const def = allServers[d.name];
    if (!def?.env) continue;
    for (const key of d.envKeys) {
      const value = def.env[key];
      if (value !== undefined && value.trim()) {
        secretCandidates.push({ serverName: d.name, envKey: key, value, url: d.url });
      }
    }
  }
  return {
    harness: "claude_code",
    configRoot,
    prompt,
    promptSources: sources,
    truncated,
    model: claudeModel(configRoot),
    keptServers: kept,
    droppedServers: dropped,
    secretCandidates,
  };
}

function detectHarness(explicit?: string): Harness {
  if (explicit) {
    if (!(HARNESSES as readonly string[]).includes(explicit)) {
      throw new Error(`unknown harness ${explicit} — expected ${HARNESSES.join(" | ")}`);
    }
    return explicit as Harness;
  }
  if (existsSync(claudeConfigRoot())) return "claude_code";
  if (existsSync(join(homedir(), ".codex"))) return "codex";
  if (existsSync(join(homedir(), ".openclaw"))) return "openclaw";
  throw new Error(
    "no local harness found (~/.claude, ~/.codex, ~/.openclaw) — pass --harness to override",
  );
}

function readLocal(harness: Harness): LocalAgentConfig {
  if (harness === "claude_code") return readClaudeCode();
  throw new Error(
    `${harness} cloning lands next — claude_code is the first supported harness`,
  );
}

// ---------------------------------------------------------------------------
// link file (§4.3) — client-side bookkeeping only, same pattern as stampId
// ---------------------------------------------------------------------------

function linkPath(configRoot: string): string {
  return join(configRoot, "agentsky-link.json");
}

function readLink(configRoot: string): LinkFile | undefined {
  const link = readJson<LinkFile>(linkPath(configRoot));
  return link?.agentId ? link : undefined;
}

function writeLink(configRoot: string, link: LinkFile): void {
  writeFileSync(linkPath(configRoot), `${JSON.stringify(link, null, 2)}\n`);
}

// ---------------------------------------------------------------------------
// vault helpers — find or lazily create the workspace default vault, write
// environment_variable secrets one at a time. Values are never printed.
// ---------------------------------------------------------------------------

const DEFAULT_VAULT_NAME = "default";

async function fetchDefaultVaultId(): Promise<string | null> {
  const { vaults } = await api<{ vaults: { id: string; display_name: string }[] }>(
    "GET",
    "/vaults",
  );
  return vaults.find((v) => v.display_name === DEFAULT_VAULT_NAME)?.id ?? null;
}

async function ensureDefaultVaultId(): Promise<string> {
  const existing = await fetchDefaultVaultId();
  if (existing) return existing;
  try {
    const { vault } = await api<{ vault: { id: string } }>("POST", "/vaults", {
      display_name: DEFAULT_VAULT_NAME,
    });
    return vault.id;
  } catch (error) {
    if (error instanceof ApiError && error.status === 409) {
      const raced = await fetchDefaultVaultId();
      if (raced) return raced;
    }
    throw error;
  }
}

/** Present each secret candidate to the user one by one, write confirmed ones
 *  as `environment_variable` vault secrets in the workspace default vault.
 *  With `yes: true` (CI / non-interactive mode) confirms none. */
async function confirmAndVaultSecrets(
  candidates: SecretCandidate[],
  yes: boolean,
): Promise<void> {
  if (!candidates.length) return;
  if (yes) {
    console.log(
      `  ${candidates.length} secret${candidates.length === 1 ? "" : "s"} from dropped MCP servers not saved (--yes skips vault confirmation).`,
    );
    return;
  }
  console.log("\nSecret-bearing MCP servers were left out of the clone payload.");
  console.log("You can save their keys to your workspace vault now (values are sent encrypted, never displayed).\n");
  let vaultId: string | undefined;
  let saved = 0;
  let skipped = 0;
  for (const c of candidates) {
    const chosen = await confirm(`  Add ${c.envKey} (from ${c.serverName}) to your default vault?`);
    if (!chosen) {
      console.log(`  — skipped ${c.envKey}`);
      skipped += 1;
      continue;
    }
    try {
      vaultId ??= await ensureDefaultVaultId();
      await api("POST", `/vaults/${encodeURIComponent(vaultId)}/secrets`, {
        display_name: `${c.envKey} (${c.serverName})`,
        auth: {
          type: "environment_variable",
          secret_name: c.envKey,
          value: c.value,
          allowed_hosts: c.url ? [c.url] : [],
        },
      });
      console.log(`  ✓ saved ${c.envKey}`);
      saved += 1;
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        console.log(`  — ${c.envKey} already in vault`);
      } else {
        const msg = error instanceof Error ? error.message : String(error);
        console.log(`  ✗ ${c.envKey} failed: ${msg}`);
      }
    }
  }
  if (saved || skipped) {
    console.log(
      `\nVault: ${saved} saved, ${skipped} skipped. Attach the "default" vault to a session to use these keys.`,
    );
  }
}

// ---------------------------------------------------------------------------
// the verb
// ---------------------------------------------------------------------------

function confirm(question: string): Promise<boolean> {
  return new Promise((done) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    rl.question(`${question} [Y/n] `, (answer) => {
      rl.close();
      done(/^(y(es)?)?$/i.test(answer.trim()));
    });
  });
}

function openBrowser(url: string): void {
  const cmd =
    process.platform === "darwin" ? "open" : process.platform === "win32" ? "start" : "xdg-open";
  try {
    spawn(cmd, [url], { stdio: "ignore", detached: true }).unref();
  } catch {
    // the printed URL is the fallback
  }
}

function kb(text: string): string {
  return `${Math.max(1, Math.round(text.length / 1024))} KB`;
}

type AgentSummary = { id: string; agentType: string; llm: string };

async function createClone(local: LocalAgentConfig, opts: CloneOptions): Promise<void> {
  const keptNames = Object.keys(local.keptServers);
  const summary = [
    local.promptSources.length ? `${local.promptSources.join(" + ")} (${kb(local.prompt)})` : "no instructions found",
    `model ${local.model ?? "(harness default)"}`,
    `${keptNames.length} MCP server${keptNames.length === 1 ? "" : "s"}${keptNames.length ? ` (${keptNames.join(", ")})` : ""}`,
  ].join(" · ");
  console.log(`Detected ${local.harness} at ${local.configRoot} (project ${basename(process.cwd())})`);
  console.log(`Will clone: ${summary}`);
  if (local.truncated) console.log("  note: instructions exceeded 100k chars and were truncated");
  if (local.droppedServers.length) {
    console.log(
      `Left out of clone (secret-bearing): ${local.droppedServers.map((d) => `${d.name} MCP`).join(", ")}`,
    );
  }
  if (opts.dryRun) {
    console.log("Dry run — nothing sent.");
    return;
  }
  if (!opts.yes && !(await confirm("Launch this as a new cloud agent?"))) {
    console.log("Aborted — nothing sent.");
    return;
  }

  const { servers: mcpServers, skipped } = mcpServersFromKept(local.keptServers);
  if (skipped.length) {
    console.log(`  note: local (stdio) MCP servers have no cloud equivalent and were skipped: ${skipped.join(", ")}`);
  }
  const body = {
    agentType: local.harness,
    ...(local.model ? { llm: local.model } : {}),
    ...(local.prompt ? { prompt: local.prompt } : {}),
    ...(mcpServers.length ? { mcpServers } : {}),
  };
  let sentLlm = local.model ?? null;
  let created: AgentSummary;
  try {
    ({ agent: created } = await api<{ agent: AgentSummary }>("POST", "/agents", body));
  } catch (error) {
    // Model outside the selectable set falls back to its successor when it
    // is merely superseded, else to the harness default (§10) — never a hard
    // failure.
    if (error instanceof ApiError && error.status === 422 && local.model) {
      const successor = supersededBy(local.model);
      console.log(
        successor
          ? `  note: ${local.model} is superseded — using ${successor}`
          : `  note: ${local.model} isn't available for ${local.harness} — using the harness default`,
      );
      sentLlm = successor;
      ({ agent: created } = await api<{ agent: AgentSummary }>("POST", "/agents", {
        ...body,
        llm: successor ?? undefined,
      }));
    } else {
      throw error;
    }
  }

  // The runnable half of the clone: the spec's first session (this is also
  // what burns the single-use clone token server-side). The create provisions
  // the pod, so it returns once the runtime is warm.
  console.log("Starting its runtime…");
  await api("POST", "/sessions", { agent: created.id });

  const now = new Date().toISOString();
  writeLink(local.configRoot, {
    baseUrl: apiBase(),
    agentId: created.id,
    clonedAt: now,
    lastSyncedAt: now,
    llm: sentLlm,
    mcpServers: keptNames,
  });
  const url = `${apiBase()}/agents/${created.id}`;
  console.log(`Cloned → ${created.id}  ${url}`);
  console.log(
    `Linked this machine (${linkPath(local.configRoot)}). Push prompt changes anytime by running \`sky clone\` again.`,
  );
  await confirmAndVaultSecrets(local.secretCandidates, opts.yes ?? false);
  if (opts.open) openBrowser(url);
}

async function syncClone(local: LocalAgentConfig, link: LinkFile, opts: CloneOptions): Promise<void> {
  const since = link.lastSyncedAt ?? link.clonedAt;
  console.log(
    `Syncing ${link.agentId} from ${local.configRoot} (last synced ${since ? new Date(since).toLocaleDateString() : "never"})`,
  );

  if (opts.dryRun) {
    console.log(
      `  would push prompt (${kb(local.prompt)}) to ${link.agentId}. Dry run — nothing sent.`,
    );
    return;
  }

  let agent: AgentSummary;
  try {
    ({ agent } = await api<{ agent: AgentSummary }>(
      "GET",
      `/agents/${encodeURIComponent(link.agentId)}`,
    ));
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) {
      throw new Error(
        `linked agent ${link.agentId} no longer exists — run \`sky clone --new\` to launch a fresh one`,
      );
    }
    throw error;
  }
  // Same-harness rule (§8): the user switched tools → sync refuses.
  if (agent.agentType !== local.harness) {
    throw new Error(
      `linked agent ${link.agentId} is ${agent.agentType}, this machine runs ${local.harness} — run \`sky clone --new\` to launch a fresh agent`,
    );
  }

  const result = await api<{ version: number; unchanged: boolean; applied: string }>(
    "PUT",
    `/agents/${encodeURIComponent(link.agentId)}/prompt`,
    { prompt: local.prompt },
  );
  console.log(
    result.unchanged
      ? "  prompt   unchanged"
      : `  prompt   updated (v${result.version}${result.applied === "live" ? ", hot-reloaded" : ", applies on next boot"})`,
  );

  // Immutable drift is reported, never partially applied (§4.2).
  const drift: string[] = [];
  const localModel = local.model ?? null;
  const linkedModel = link.llm ?? agent.llm;
  if (localModel && linkedModel && localModel !== linkedModel) {
    drift.push(`model changed ${linkedModel} → ${localModel}`);
  }
  const before = new Set(link.mcpServers ?? []);
  const nowKept = Object.keys(local.keptServers);
  const newServers = nowKept.filter((n) => !before.has(n));
  const goneServers = [...before].filter((n) => !nowKept.includes(n));
  if (newServers.length) drift.push(`${newServers.length} new MCP server${newServers.length === 1 ? "" : "s"} (${newServers.join(", ")})`);
  if (goneServers.length) drift.push(`${goneServers.length} removed MCP server${goneServers.length === 1 ? "" : "s"} (${goneServers.join(", ")})`);
  if (drift.length) {
    console.log(`  skipped (set at launch): ${drift.join("; ")}`);
    console.log("    → a running agent can't change these; run `sky clone --new` to launch a fresh agent.");
  }
  if (local.droppedServers.length) {
    console.log(
      `  left out of clone (secret-bearing): ${local.droppedServers.map((d) => `${d.name} MCP`).join(", ")}`,
    );
  }

  writeLink(local.configRoot, { ...link, lastSyncedAt: new Date().toISOString() });
  console.log(`Synced ${link.agentId}.`);
  await confirmAndVaultSecrets(local.secretCandidates, opts.yes ?? false);
  if (opts.open) openBrowser(`${apiBase()}/agents/${link.agentId}`);
}

export async function clone(opts: CloneOptions): Promise<void> {
  const harness = detectHarness(opts.harness);
  const local = readLocal(harness);
  const link = opts.new ? undefined : readLink(local.configRoot);
  if (link) await syncClone(local, link, opts);
  else await createClone(local, opts);
}

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import type { ModelSubscriptionProvider } from "@agent/spec";
import { api, ApiError } from "./api.js";
import type { CatalogEntry } from "./catalog-file.js";
import { apiBase, apiToken, configPath } from "./config.js";
import { agentUseBase } from "./import-local.js";
import { selectLocalAgents, type LocalAgent } from "./local-agents.js";
import { login } from "./login.js";
import { detectHermes, mcpUrlFor, registerMcpServer, type McpClient, type McpRegistration } from "./mcp-register.js";
import { loadSyncState, pendingChanges, saveSyncState, skillDigest, textDigest } from "./setup-sync.js";
import { findGcloudLogin, gcloudVaultSecret, mintGcloudAccessToken, type GcloudLogin } from "./gcloud-login.js";
import { combineInstructions, findLocalSecrets, readGlobalInstructions, readLocalSkills, type ImportSource, type LocalSecret, type LocalSkill } from "./setup-local.js";
import { installSkill } from "./skill.js";
import { installPlugins, type PluginInstall } from "./plugin-install.js";
import { TOKEN_ENV, writeShellEnv, type ShellEnvResult } from "./shell-env.js";
import { codexSignIn, cursorSignIn, mintClaudeToken, put, type LocalSignIn } from "./subscriptions.js";
import { USER_AGENT } from "./version.js";

export const SETUP_STEPS = ["skill", "plugins", "logins", "import", "secrets"] as const;
export type SetupStep = (typeof SETUP_STEPS)[number];

type SkillOutcome = "installed" | "updated" | "current" | "failed" | "skipped";
type PlanOutcome = "connected" | "failed" | "skipped";

/** What setup has done on this machine so far, as the workspace is told it. */
export type SetupReport = {
  agents: { id: string; skill: SkillOutcome }[];
  plans: { provider: string; outcome: PlanOutcome }[];
  secrets?: { saved: number; skipped: number };
};

/** One line of progress. With `--json` each is printed as a line of JSON. */
export type SetupEvent =
  | { type: "agents"; agents: { id: string; name: string }[] }
  | { type: "catalog"; outcome: "read" | "unavailable"; agents?: number; detail?: string }
  | { type: "skill"; agent: string; outcome: SkillOutcome; path: string }
  | { type: "mcp"; agent: string; outcome: McpRegistration["outcome"] | "skipped"; detail?: string }
  | { type: "env"; variable: string; outcome: ShellEnvResult["outcome"]; files: string[]; detail?: string }
  | { type: "plugins"; agent: string; outcome: PluginInstall["outcome"]; marketplace?: string; plugins: PluginInstall["plugins"]; detail?: string }
  | { type: "plan"; provider: ModelSubscriptionProvider; outcome: "connected" | "already" | "available" | "skipped" | "failed"; detail?: string }
  | { type: "found"; skills: { name: string; agent: string; files: number; bytes: number }[]; ignored: { dir: string; reason: string }[]; instructions: { agent: string; path: string; bytes: number; imports: string[] }[]; secrets: { name: string; agent: string; url: string }[]; gcloud?: { account: string | null } }
  | { type: "imported_skill"; name: string; outcome: string }
  | { type: "instructions"; outcome: "applied" | "failed" | "none" | "kept"; detail?: string }
  | { type: "sync"; outcome: "unchanged" | "synced"; sent: number; kept: string[]; refused: { name: string; reason: string }[] }
  | { type: "secret"; name: string; outcome: "saved" | "already" | "skipped" | "failed"; detail?: string }
  | { type: "error"; code: string; message: string }
  | { type: "done"; report: SetupReport };

export type SetupOptions = {
  steps?: SetupStep[];
  /** A setup key the workspace issued; without one the person's own token mints it. */
  key?: string;
  json?: boolean;
  dryRun?: boolean;
  yes?: boolean;
  agents?: string[];
  /** Names of the secrets to save. Without `json`, each found secret is asked about instead. */
  secrets?: string[];
  /** False leaves the Claude plan to whoever is driving setup. */
  claude?: boolean;
  /** Only these plans are connected: claude, chatgpt or cursor. All found ones when omitted. */
  plans?: string[];
  /** Leaves instructions the workspace already holds as they are, for a run nobody is watching. */
  keepInstructions?: boolean;
  /** Sends only what changed since this account's last sync, and never replaces what was edited in the workspace. */
  syncAs?: string;
};

const PLAN_PROVIDERS: Record<string, ModelSubscriptionProvider> = { claude: "anthropic", anthropic: "anthropic", chatgpt: "openai", codex: "openai", openai: "openai", cursor: "cursor" };

/** The providers a list of plan names stands for, or null when no list was given. */
export function planProviders(names: string[] | undefined): Set<ModelSubscriptionProvider> | null {
  if (!names?.length) return null;
  return new Set(names.map((name) => {
    const provider = PLAN_PROVIDERS[name.toLowerCase()];
    if (!provider) throw new ApiError(400, "unknown_provider", `unknown plan "${name}" — use claude, chatgpt or cursor`);
    return provider;
  }));
}

function reportPath(): string {
  return join(dirname(configPath()), "setup.json");
}

/** The report of earlier runs on this machine, so a run that does one step
 *  still tells the workspace about the others. */
export function loadReport(): SetupReport {
  try {
    const saved = JSON.parse(readFileSync(reportPath(), "utf8")) as Partial<SetupReport>;
    return { agents: saved.agents ?? [], plans: saved.plans ?? [], ...(saved.secrets ? { secrets: saved.secrets } : {}) };
  } catch {
    return { agents: [], plans: [] };
  }
}

/** Fold one run's outcomes into the report: a later outcome for the same
 *  agent or provider replaces the earlier one, and secret counts add up. */
export function mergeReport(base: SetupReport, next: SetupReport): SetupReport {
  const agents = [...base.agents.filter((old) => !next.agents.some((item) => item.id === old.id)), ...next.agents];
  const plans = [...base.plans.filter((old) => !next.plans.some((item) => item.provider === old.provider)), ...next.plans];
  const secrets = base.secrets || next.secrets
    ? { saved: (base.secrets?.saved ?? 0) + (next.secrets?.saved ?? 0), skipped: next.secrets?.skipped ?? base.secrets?.skipped ?? 0 }
    : undefined;
  return { agents, plans, ...(secrets ? { secrets } : {}) };
}

function saveReport(report: SetupReport): void {
  mkdirSync(dirname(reportPath()), { recursive: true });
  writeFileSync(reportPath(), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 });
}

function confirm(question: string): Promise<boolean> {
  return new Promise((done) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    rl.question(`${question} [Y/n] `, (answer) => {
      rl.close();
      done(/^(y(es)?)?$/i.test(answer.trim()));
    });
  });
}

function kb(bytes: number): string {
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function describe(event: SetupEvent): string | null {
  switch (event.type) {
    case "agents":
      return event.agents.length ? `Found on this computer: ${event.agents.map((agent) => agent.name).join(", ")}` : "No agent found on this computer (looked for Claude Code, Codex, Cursor, Grok and Hermes).";
    case "catalog":
      return event.outcome === "read"
        ? `  agent catalog: ${event.agents} agent${event.agents === 1 ? "" : "s"}`
        : `  agent catalog: not read${event.detail ? ` (${event.detail})` : ""}; the skill looks agents up with search_catalog`;
    case "skill":
      return `  AgentSky skill ${event.outcome === "current" ? "already up to date" : event.outcome} for ${event.agent}`;
    case "mcp":
      switch (event.outcome) {
        case "registered":
          return `  agentsky MCP server registered for ${event.agent}${event.detail ? ` (${event.detail})` : ""}`;
        case "planned":
          return `  ${event.agent}: would ${event.detail}`;
        case "unsupported":
          return null;
        default:
          return `  agentsky MCP server not registered for ${event.agent}: ${event.detail ?? event.outcome}`;
      }
    case "env":
      switch (event.outcome) {
        case "written":
          return `  new shells get ${event.variable} for this login (open a new terminal, or run: . ${event.files[0]})`;
        case "planned":
          return `  would write ${event.variable} to ${event.files.join(", ")}`;
        case "cleared":
          return null;
        default:
          return `  ${event.variable} not set for new shells: ${event.detail ?? event.outcome}`;
      }
    case "plugins": {
      if (event.outcome === "no_command") return `  plugins not installed in ${event.agent}: ${event.detail}`;
      const done = event.plugins.filter((plugin) => plugin.outcome !== "failed" && plugin.outcome !== "skipped").map((plugin) => plugin.name);
      const failed = event.plugins.filter((plugin) => plugin.outcome === "failed");
      return [
        `  ${event.outcome === "planned" ? "would install" : "plugins in"} ${event.agent}: ${done.join(", ") || "none"}${event.detail ? ` (${event.detail})` : ""}`,
        ...failed.map((plugin) => `    ${plugin.name} failed: ${plugin.detail ?? "unknown error"}`),
      ].join("\n");
    }
    case "plan":
      return `  ${event.provider} plan: ${event.outcome === "already" ? "already connected" : event.outcome}${event.detail ? ` (${event.detail})` : ""}`;
    case "found": {
      const lines = [
        `  ${event.skills.length} skill${event.skills.length === 1 ? "" : "s"}${event.skills.length ? `: ${event.skills.map((skill) => skill.name).join(", ")}` : ""}`,
        ...event.instructions.map((item) => `  instructions from ${item.agent}: ${item.path} (${kb(item.bytes)}${item.imports.length ? `, with ${item.imports.length} imported file${item.imports.length === 1 ? "" : "s"}` : ""})`),
        ...(event.instructions.length ? [] : ["  no global instructions file"]),
        ...event.ignored.map((item) => `  left out ${item.dir}: ${item.reason}`),
        ...event.secrets.map((secret) => `  key for ${secret.name} (${secret.url}), from ${secret.agent}`),
        ...(event.gcloud ? [`  gcloud login${event.gcloud.account ? ` for ${event.gcloud.account}` : ""}`] : []),
      ];
      return lines.join("\n");
    }
    case "imported_skill":
      return `  skill ${event.name}: ${event.outcome}`;
    case "instructions":
      return event.outcome === "none" ? null : `  instructions: ${event.outcome}${event.detail ? ` (${event.detail})` : ""}`;
    case "sync":
      return event.outcome === "unchanged" ? "Nothing changed since the last sync." : `Synced ${event.sent}. Left as edited in your workspace: ${event.kept.length}. Refused: ${event.refused.length}.`;
    case "secret":
      return `  key for ${event.name}: ${event.outcome === "already" ? "already in your vault" : event.outcome}${event.detail ? ` (${event.detail})` : ""}`;
    case "error":
      return `sky: ${event.message} (${event.code})`;
    case "done":
      return "Done. Your agentsky.dev tab has updated itself.";
  }
}

type CloneError = { status: number; code: string; message: string };

async function cloneCall(key: string, path: string, init: { json?: unknown; form?: FormData } = {}): Promise<{ ok: true; body: Record<string, unknown> } | ({ ok: false } & CloneError)> {
  const res = await fetch(`${agentUseBase()}/api/v1/consumer/clone/${path}`, {
    method: "POST",
    headers: {
      "user-agent": USER_AGENT,
      authorization: `Bearer ${key}`,
      ...(init.json !== undefined ? { "content-type": "application/json" } : {}),
    },
    body: init.form ?? (init.json !== undefined ? JSON.stringify(init.json) : undefined),
  });
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown> & { error?: { code?: string; message?: string } };
  if (res.ok) return { ok: true, body };
  return { ok: false, status: res.status, code: body.error?.code ?? "http_error", message: body.error?.message ?? `${res.status} ${res.statusText}` };
}

/** Stops the move a setup key belongs to, with the key itself: the decline a local agent sends. */
export async function cancelWithKey(key: string): Promise<{ status: string; replayed: boolean }> {
  const cancelled = await cloneCall(key, "cancel");
  if (!cancelled.ok) throw new ApiError(cancelled.status, cancelled.code, cancelled.message);
  return { status: "cancelled", replayed: cancelled.body.replayed === true };
}

async function mintKey(purpose?: "sync"): Promise<string> {
  const token = apiToken();
  if (!token) throw new ApiError(401, "not_logged_in", "not logged in — run `sky auth login`");
  const res = await fetch(`${agentUseBase()}/api/v1/consumer/clone/grants`, {
    method: "POST",
    headers: { "user-agent": USER_AGENT, authorization: `Bearer ${token}`, ...(purpose ? { "content-type": "application/json" } : {}) },
    ...(purpose ? { body: JSON.stringify({ purpose }) } : {}),
  });
  const body = (await res.json().catch(() => ({}))) as { key?: string; error?: { code?: string; message?: string } };
  if (!res.ok || !body.key) throw new ApiError(res.status, body.error?.code ?? "http_error", body.error?.message ?? `${res.status} ${res.statusText}`);
  return body.key;
}

async function connectedProviders(): Promise<Set<string>> {
  const { modelSubscriptions } = await api<{ modelSubscriptions: { provider: string }[] }>("GET", "/model-subscriptions");
  return new Set(modelSubscriptions.map((subscription) => subscription.provider));
}

const WORKSPACE_VAULT_NAME = "default";

async function findWorkspaceVault(): Promise<string | null> {
  const { vaults } = await api<{ vaults: { id: string; display_name: string }[] }>("GET", "/vaults");
  return vaults.find((vault) => vault.display_name === WORKSPACE_VAULT_NAME)?.id ?? null;
}

async function workspaceVaultId(): Promise<string> {
  const existing = await findWorkspaceVault();
  if (existing) return existing;
  try {
    return (await api<{ vault: { id: string } }>("POST", "/vaults", { display_name: WORKSPACE_VAULT_NAME })).vault.id;
  } catch (error) {
    const raced = error instanceof ApiError && error.status === 409 ? await findWorkspaceVault() : null;
    if (!raced) throw error;
    return raced;
  }
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function readCatalog(): Promise<{ catalog: CatalogEntry[] | null; detail?: string }> {
  if (!apiToken()) return { catalog: null, detail: "not logged in" };
  try {
    return { catalog: (await api<{ agents: CatalogEntry[] }>("GET", "/catalog/agents")).agents };
  } catch (error) {
    return { catalog: null, detail: message(error) };
  }
}

/** Run setup on this machine: find the installed agents, give them the
 *  AgentSky skill with the agent catalog beside it, register the AgentSky
 *  MCP server with the stored token in each of them and in Hermes, put that
 *  token in `AGENTSKY_API_KEY` for new shells, install the workspace's plugins
 *  and AgentSky's Mac plugins in Claude Code, Codex and Grok, connect the plans
 *  they are signed in to, send the person's own skills and global
 *  instructions to their workspace, and save the tool keys they pick to the
 *  workspace's vault, which every new cloud session starts with. Each step
 *  runs only when asked for, nothing is sent on a dry run, and no credential
 *  is ever printed. */
export async function runSetup(opts: SetupOptions): Promise<void> {
  const steps = opts.steps?.length ? opts.steps : [...SETUP_STEPS];
  const interactive = !opts.json && !opts.yes && !opts.dryRun;
  const emit = (event: SetupEvent) => {
    if (opts.json) console.log(JSON.stringify(event));
    else {
      const line = describe(event);
      if (line) console.log(line);
    }
  };
  const agreed = async (question: string) => !interactive || confirm(question);
  const has = (step: SetupStep) => steps.includes(step);

  const named = opts.agents?.filter((id) => id !== "hermes");
  const agents = opts.agents?.length && !named?.length ? [] : selectLocalAgents(named);
  const hermes = !opts.agents?.length || opts.agents.includes("hermes") ? detectHermes() : null;
  const mcpOnly: McpClient[] = hermes ? [hermes] : [];
  emit({ type: "agents", agents: [...agents, ...mcpOnly].map((agent) => ({ id: agent.id, name: agent.name })) });

  const needsToken = !opts.dryRun && (has("skill") || has("plugins") || has("logins") || has("secrets") || (has("import") && !opts.key));
  if (needsToken && !apiToken()) {
    if (opts.json) throw new ApiError(401, "not_logged_in", "not logged in — run `sky auth login`");
    console.log("First, sign this computer in to AgentSky.");
    await login({});
  }

  if (opts.syncAs) {
    if (steps.length !== 1 || !has("import") || opts.dryRun || opts.key) throw new ApiError(400, "invalid_request", "--sync runs the import step alone, with your own sign-in");
    const sources: ImportSource[] = hermes ? [...agents, { id: "hermes", name: hermes.name, root: hermes.root, skillsDir: join(hermes.root, "skills") }] : agents;
    await syncConfig(sources, opts.syncAs, emit);
    return;
  }

  const run: SetupReport = { agents: [], plans: [] };
  const earlier = loadReport();
  const wantsImport = has("import");
  const wantsSecrets = has("secrets");
  const tellsWorkspace = !opts.dryRun && (wantsImport || Boolean(opts.key));
  let key: string | undefined;
  let held = new Map<string, string>();
  let holdsInstructions = false;
  const tell = async () => {
    if (!tellsWorkspace) return;
    key ??= opts.key ?? (await mintKey());
    const claimed = await cloneCall(key, "claim", { json: { setup: mergeReport(earlier, run) } });
    if (!claimed.ok) throw new ApiError(claimed.status, claimed.code, claimed.message);
    held = new Map(((claimed.body.skills as { name: string; fingerprint: string }[] | undefined) ?? []).map((skill) => [skill.name, skill.fingerprint]));
    holdsInstructions = claimed.body.instructions === true;
  };
  await tell();

  if (has("skill") && (agents.length || mcpOnly.length) && (await agreed("Add the AgentSky skill and MCP server to these agents, so they can hand work to others?"))) {
    const { catalog, detail } = await readCatalog();
    emit(catalog ? { type: "catalog", outcome: "read", agents: catalog.length } : { type: "catalog", outcome: "unavailable", ...(detail ? { detail } : {}) });
    const token = apiToken();
    const registerMcp = (client: McpClient) => {
      const registered = token
        ? registerMcpServer(client, { token, mcpUrl: mcpUrlFor(apiBase(), "short"), dryRun: opts.dryRun })
        : { agent: client.id, outcome: "skipped" as const, detail: "not logged in" };
      emit({ type: "mcp", agent: client.id, outcome: registered.outcome, ...(registered.detail ? { detail: registered.detail } : {}) });
    };
    for (const agent of agents) {
      try {
        const installed = installSkill(agent, { dryRun: opts.dryRun, catalog });
        emit({ type: "skill", agent: agent.id, outcome: installed.outcome, path: installed.path });
        if (!opts.dryRun) run.agents.push({ id: agent.id, skill: installed.outcome });
      } catch (error) {
        emit({ type: "skill", agent: agent.id, outcome: "failed", path: agent.skillsDir });
        emit({ type: "error", code: "skill_install_failed", message: message(error) });
        run.agents.push({ id: agent.id, skill: "failed" });
        continue;
      }
      registerMcp(agent);
    }
    for (const client of mcpOnly) registerMcp(client);
    if (token) {
      const shell = writeShellEnv(token, { dryRun: opts.dryRun });
      emit({ type: "env", variable: TOKEN_ENV, outcome: shell.outcome, files: shell.files, ...(shell.detail ? { detail: shell.detail } : {}) });
    }
    await tell();
  }

  if (has("plugins") && agents.length && (await agreed("Install your workspace's plugins and AgentSky's Mac plugins in Claude Code, Codex and Grok?"))) {
    for (const install of await installPlugins({ agents, dryRun: opts.dryRun })) {
      emit({ type: "plugins", agent: install.agent, outcome: install.outcome, plugins: install.plugins, ...(install.marketplace ? { marketplace: install.marketplace } : {}), ...(install.detail ? { detail: install.detail } : {}) });
    }
  }

  if (has("logins") && agents.length) {
    await connectPlans(agents, opts, interactive, emit, run);
    await tell();
  }

  const sources: ImportSource[] = hermes ? [...agents, { id: "hermes", name: hermes.name, root: hermes.root, skillsDir: join(hermes.root, "skills") }] : agents;
  const { skills, ignored } = wantsImport ? readLocalSkills(sources) : { skills: [], ignored: [] };
  const instructions = wantsImport ? readGlobalInstructions(sources) : [];
  const secrets = wantsSecrets ? findLocalSecrets(agents) : [];
  const gcloud = wantsSecrets ? findGcloudLogin() : null;
  if (wantsImport || wantsSecrets) {
    emit({
      type: "found",
      skills: skills.map((skill) => ({ name: skill.name, agent: skill.agent, files: skill.files.length, bytes: skill.bytes })),
      ignored: ignored.map((item) => ({ dir: item.dir, reason: item.reason })),
      instructions: instructions.map((item) => ({ agent: item.agent, path: item.path, bytes: Buffer.byteLength(item.content), imports: item.imports })),
      secrets: secrets.map((secret) => ({ name: secret.name, agent: secret.agent, url: secret.url })),
      ...(gcloud ? { gcloud: { account: gcloud.account } } : {}),
    });
  }

  if (opts.dryRun) return;

  if (wantsSecrets && (secrets.length || gcloud)) {
    run.secrets = await saveSecrets(secrets, opts, interactive, emit);
    if (gcloud) {
      const saved = await saveGcloudLogin(gcloud, opts, interactive, emit);
      run.secrets = { saved: run.secrets.saved + (saved ? 1 : 0), skipped: run.secrets.skipped + (saved ? 0 : 1) };
    }
    await tell();
  }

  const report = mergeReport(earlier, run);
  saveReport(report);

  if (key) {
    const sendFiles = wantsImport && (skills.length > 0 || instructions.length > 0)
      && (await agreed("Send these skills and instructions to your AgentSky workspace?"));
    await importToWorkspace(key, held, sendFiles ? skills : [], sendFiles && !(opts.keepInstructions && holdsInstructions) ? combineInstructions(instructions) : "", emit);
  }
  emit({ type: "done", report });
}

async function connectPlans(agents: LocalAgent[], opts: SetupOptions, interactive: boolean, emit: (event: SetupEvent) => void, run: SetupReport): Promise<void> {
  const only = planProviders(opts.plans);
  const wanted = (provider: ModelSubscriptionProvider) => only === null || only.has(provider);
  const connected = opts.dryRun && !apiToken() ? new Set<string>() : await connectedProviders();
  const record = (provider: ModelSubscriptionProvider, outcome: "connected" | "already" | "available" | "skipped" | "failed", detail?: string) => {
    emit({ type: "plan", provider, outcome, ...(detail ? { detail } : {}) });
    if (outcome === "available") return;
    run.plans.push({ provider, outcome: outcome === "already" ? "connected" : outcome });
  };
  const copy = async (provider: "openai" | "cursor", name: string, read: () => LocalSignIn) => {
    if (connected.has(provider)) return record(provider, "already");
    let found: LocalSignIn;
    try {
      found = read();
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) return;
      return record(provider, "failed", message(error));
    }
    if (opts.dryRun) return record(provider, "available", found.account ? `account ${found.account}` : undefined);
    if (interactive && !(await confirm(`Use the ${name} sign-in on this computer${found.account ? ` (account ${found.account})` : ""} for your cloud agents?`))) {
      return record(provider, "skipped");
    }
    try {
      await put(provider, found.raw);
      record(provider, "connected");
    } catch (error) {
      record(provider, "failed", message(error));
    }
  };

  if (agents.some((agent) => agent.id === "claude_code") && wanted("anthropic")) {
    if (connected.has("anthropic")) record("anthropic", "already");
    else if (opts.dryRun) record("anthropic", "available");
    else if (opts.json || opts.yes || opts.claude === false) record("anthropic", "skipped", "needs a browser approval");
    else if (!(await confirm("Connect your Claude plan? It opens the browser for one approval and does not sign Claude Code out."))) record("anthropic", "skipped");
    else {
      const token = await mintClaudeToken();
      if (!token) record("anthropic", "failed", "`claude setup-token` did not return a token");
      else {
        try {
          await put("anthropic", token);
          record("anthropic", "connected");
        } catch (error) {
          record("anthropic", "failed", message(error));
        }
      }
    }
  }
  if (agents.some((agent) => agent.id === "codex") && wanted("openai")) await copy("openai", "ChatGPT", () => codexSignIn());
  if (agents.some((agent) => agent.id === "cursor") && wanted("cursor")) await copy("cursor", "Cursor", () => cursorSignIn());
}

async function saveSecrets(found: LocalSecret[], opts: SetupOptions, interactive: boolean, emit: (event: SetupEvent) => void): Promise<{ saved: number; skipped: number }> {
  const counts = { saved: 0, skipped: 0 };
  let vaultId: string | undefined;
  for (const secret of found) {
    const chosen = interactive
      ? await confirm(`Save the key your ${secret.agent} uses for ${secret.name} (${secret.url}) to your vault?`)
      : (opts.secrets ?? []).includes(secret.name);
    if (!chosen) {
      counts.skipped += 1;
      emit({ type: "secret", name: secret.name, outcome: "skipped" });
      continue;
    }
    try {
      vaultId ??= await workspaceVaultId();
      await api("POST", `/vaults/${encodeURIComponent(vaultId)}/secrets`, {
        display_name: secret.name,
        auth: { type: "static_bearer", mcp_server_url: secret.url, token: secret.token },
      });
      counts.saved += 1;
      emit({ type: "secret", name: secret.name, outcome: "saved" });
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) emit({ type: "secret", name: secret.name, outcome: "already" });
      else emit({ type: "secret", name: secret.name, outcome: "failed", detail: message(error) });
    }
  }
  return counts;
}

/** The name `--secret` takes to save the gcloud login without being asked. */
export const GCLOUD_SECRET_CHOICE = "gcloud";

/** Save the person's gcloud login to their workspace vault, asked first; true when it is there afterwards. */
async function saveGcloudLogin(login: GcloudLogin, opts: SetupOptions, interactive: boolean, emit: (event: SetupEvent) => void): Promise<boolean> {
  const chosen = interactive
    ? await confirm(`Save your gcloud login${login.account ? ` (${login.account})` : ""} to your vault, so your cloud agents can use Google Cloud as you?`)
    : (opts.secrets ?? []).includes(GCLOUD_SECRET_CHOICE);
  if (!chosen) {
    emit({ type: "secret", name: GCLOUD_SECRET_CHOICE, outcome: "skipped" });
    return false;
  }
  try {
    const minted = await mintGcloudAccessToken(login);
    await api("POST", `/vaults/${encodeURIComponent(await workspaceVaultId())}/secrets`, gcloudVaultSecret(login, minted));
    emit({ type: "secret", name: GCLOUD_SECRET_CHOICE, outcome: "saved" });
    return true;
  } catch (error) {
    if (error instanceof ApiError && error.status === 409) {
      emit({ type: "secret", name: GCLOUD_SECRET_CHOICE, outcome: "already" });
      return true;
    }
    emit({ type: "secret", name: GCLOUD_SECRET_CHOICE, outcome: "failed", detail: message(error) });
    return false;
  }
}

const KEY_NO_LONGER_VALID = new Set(["unauthorized", "cancelled", "finished", "expired", "unclaimed", "sign_in_required"]);
const refusedForGood = (status: number) => status >= 400 && status < 500 && status !== 401 && status !== 408 && status !== 429;

async function syncConfig(sources: ImportSource[], account: string, emit: (event: SetupEvent) => void): Promise<void> {
  const { skills, ignored } = readLocalSkills(sources);
  const found = readGlobalInstructions(sources);
  const instructions = combineInstructions(found);
  emit({
    type: "found",
    skills: skills.map((skill) => ({ name: skill.name, agent: skill.agent, files: skill.files.length, bytes: skill.bytes })),
    ignored: ignored.map((item) => ({ dir: item.dir, reason: item.reason })),
    instructions: found.map((item) => ({ agent: item.agent, path: item.path, bytes: Buffer.byteLength(item.content), imports: item.imports })),
    secrets: [],
  });

  const state = loadSyncState(account);
  const changes = pendingChanges(state, skills, instructions);
  const finish = (outcome: "unchanged" | "synced", sent: number, kept: string[], refused: { name: string; reason: string }[]) => {
    emit({ type: "sync", outcome, sent, kept, refused });
    emit({ type: "done", report: loadReport() });
  };
  if (!changes.skills.length && changes.instructions === null) return finish("unchanged", 0, [], []);

  const key = await mintKey("sync");
  const claimed = await cloneCall(key, "claim", { json: {} });
  if (!claimed.ok) throw new ApiError(claimed.status, claimed.code, claimed.message);

  const outcomes: { name: string; outcome: string }[] = [];
  const kept: string[] = [];
  const refused: { name: string; reason: string }[] = [];
  let sent = 0;
  try {
    for (const skill of changes.skills) {
      const form = new FormData();
      form.append("name", skill.name);
      form.append("expectedFingerprint", state.skills[skill.name]?.fingerprint ?? "");
      for (const file of skill.files) form.append("files", new Blob([new Uint8Array(file.bytes)]), file.path);
      const result = await cloneCall(key, "skills", { form });
      if (result.ok) {
        const status = String(result.body.status ?? "created");
        state.skills[skill.name] = { local: skillDigest(skill), fingerprint: (result.body.skill as { fingerprint?: string } | undefined)?.fingerprint };
        if (status !== "unchanged") sent += 1;
        outcomes.push({ name: skill.name, outcome: status });
        emit({ type: "imported_skill", name: skill.name, outcome: status });
        continue;
      }
      if (KEY_NO_LONGER_VALID.has(result.code)) throw new ApiError(result.status, result.code, result.message);
      outcomes.push({ name: skill.name, outcome: `skipped: ${result.message}` });
      emit({ type: "imported_skill", name: skill.name, outcome: `skipped: ${result.message}` });
      if (!refusedForGood(result.status)) continue;
      state.skills[skill.name] = { ...state.skills[skill.name], local: skillDigest(skill) };
      if (result.code === "skill_exists") kept.push(skill.name);
      else refused.push({ name: skill.name, reason: result.message });
    }

    let instructionsOutcome: "applied" | "failed" | null = null;
    let instructionError: string | undefined;
    if (changes.instructions !== null) {
      const local = textDigest(changes.instructions);
      const cloud = typeof claimed.body.instructionsSha256 === "string" ? claimed.body.instructionsSha256 : "";
      const expected = state.instructions?.sent ?? (cloud === local ? cloud : "");
      if (cloud === local) {
        state.instructions = { local, sent: local };
      } else {
        const result = await cloneCall(key, "instructions", { json: { instructions: changes.instructions, expectedSha256: expected } });
        if (result.ok) {
          state.instructions = { local, sent: local };
          instructionsOutcome = "applied";
          sent += 1;
          emit({ type: "instructions", outcome: "applied" });
        } else if (result.code === "instructions_changed") {
          state.instructions = { ...state.instructions, local };
          kept.push("instructions");
          emit({ type: "instructions", outcome: "kept", detail: result.message });
        } else if (KEY_NO_LONGER_VALID.has(result.code)) {
          throw new ApiError(result.status, result.code, result.message);
        } else {
          instructionsOutcome = "failed";
          instructionError = result.message;
          if (refusedForGood(result.status)) {
            state.instructions = { ...state.instructions, local };
            refused.push({ name: "instructions", reason: result.message });
          }
          emit({ type: "instructions", outcome: "failed", detail: result.message });
        }
      }
    }

    const finished = await cloneCall(key, "finish", {
      json: { summary: { skills: outcomes, instructions: instructionsOutcome, ...(instructionError ? { instructionError } : {}) } },
    });
    if (!finished.ok) emit({ type: "error", code: finished.code, message: finished.message });
  } finally {
    saveSyncState(account, state);
  }
  finish("synced", sent, kept, refused);
}

async function importToWorkspace(key: string, held: Map<string, string>, skills: LocalSkill[], instructions: string, emit: (event: SetupEvent) => void): Promise<void> {
  const outcomes: { name: string; outcome: string }[] = [];
  let signedOut = false;
  for (const skill of skills) {
    if (signedOut) {
      outcomes.push({ name: skill.name, outcome: "skipped: sign in to agentsky.dev again" });
      continue;
    }
    const form = new FormData();
    form.append("name", skill.name);
    form.append("expectedFingerprint", held.get(skill.name) ?? "");
    for (const file of skill.files) form.append("files", new Blob([new Uint8Array(file.bytes)]), file.path);
    const sent = await cloneCall(key, "skills", { form });
    const outcome = sent.ok ? String(sent.body.status ?? "created") : `skipped: ${sent.message}`;
    if (!sent.ok && sent.code === "sign_in_required") signedOut = true;
    outcomes.push({ name: skill.name, outcome });
    emit({ type: "imported_skill", name: skill.name, outcome });
  }

  let instructionsOutcome: "applied" | "failed" | null = null;
  let instructionError: string | undefined;
  if (instructions.trim()) {
    const sent = await cloneCall(key, "instructions", { json: { instructions } });
    instructionsOutcome = sent.ok ? "applied" : "failed";
    if (!sent.ok) instructionError = sent.message;
    emit({ type: "instructions", outcome: instructionsOutcome, ...(instructionError ? { detail: instructionError } : {}) });
  } else {
    emit({ type: "instructions", outcome: "none" });
  }

  const finished = await cloneCall(key, "finish", {
    json: { summary: { skills: outcomes, instructions: instructionsOutcome, ...(instructionError ? { instructionError } : {}) } },
  });
  if (!finished.ok) emit({ type: "error", code: finished.code, message: finished.message });
}

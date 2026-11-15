// Model subscriptions over the CLI (RFC-0053): connect the local harness's own
// headless credential to the platform. Credentials go straight from the local
// read (or `claude setup-token` stdout) into the PUT body over TLS — never into
// sky's config, never printed, never logged.
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { MODEL_SUBSCRIPTION_PROVIDER_NAME, type ModelSubscriptionProvider } from "@agent/spec";
import { api, ApiError } from "./api.js";
import { openBrowser } from "./login.js";

export type ModelSubscription = {
  accountId?: string;
  provider: ModelSubscriptionProvider;
  label: string;
  status: string;
  expiresAt: string | null;
  lastUsedAt: string | null;
  useForNewAgents: boolean;
  createdAt: string;
  agents: { id: string; agentId: string | null; name: string }[];
};

const ALIASES: Record<string, "anthropic" | "openai"> = {
  claude: "anthropic",
  anthropic: "anthropic",
  chatgpt: "openai",
  openai: "openai",
  codex: "openai",
};

export function providerFor(name: string): "anthropic" | "openai" {
  const provider = ALIASES[name.toLowerCase()];
  if (!provider) {
    throw new ApiError(400, "unknown_provider", `unknown provider "${name}" — use claude or chatgpt`);
  }
  return provider;
}

const MANAGED_ALIASES: Record<string, ModelSubscriptionProvider> = {
  ...ALIASES,
  cursor: "cursor",
  grok: "xai",
  xai: "xai",
  muse: "meta",
  meta: "meta",
};

/** Any provider a subscription can be managed under (browser sign-in, usage,
 *  list, disconnect); only Claude and ChatGPT can be connected from a local
 *  sign-in. */
export function managedProviderFor(name: string): ModelSubscriptionProvider {
  const provider = MANAGED_ALIASES[name.toLowerCase()];
  if (!provider) {
    throw new ApiError(400, "unknown_provider", `unknown provider "${name}" — use claude, chatgpt, cursor, grok or muse`);
  }
  return provider;
}

function accountQuery(account?: string): string {
  return account ? `?accountId=${encodeURIComponent(account)}` : "";
}

function ask(question: string): Promise<string> {
  return new Promise((done) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    rl.question(question, (answer) => {
      rl.close();
      done(answer.trim());
    });
  });
}

function confirm(question: string): Promise<boolean> {
  return new Promise((done) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    rl.question(`${question} [y/N] `, (answer) => {
      rl.close();
      done(/^y(es)?$/i.test(answer.trim()));
    });
  });
}

/** Run `claude setup-token` interactively, teeing stdout to the terminal while
 *  capturing it, and pull the minted sk-ant-oat… token out. Null when the CLI
 *  is missing or nothing token-shaped appeared (caller falls back to paste). */
export function mintClaudeToken(): Promise<string | null> {
  return new Promise((done) => {
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn("claude", ["setup-token"], { stdio: ["inherit", "pipe", "inherit"] });
    } catch {
      done(null);
      return;
    }
    let buffer = "";
    child.stdout?.on("data", (chunk: Buffer) => {
      buffer += chunk.toString();
      process.stdout.write(chunk);
    });
    child.on("error", () => done(null));
    child.on("close", () => {
      const match = buffer.match(/sk-ant-oat[A-Za-z0-9_-]+/);
      done(match ? match[0] : null);
    });
  });
}

/** Store a credential as the workspace's subscription for a provider. The
 *  credential goes into the request body and nowhere else. */
export async function put(provider: ModelSubscriptionProvider, credential: string): Promise<ModelSubscription> {
  const { modelSubscription } = await api<{ modelSubscription: ModelSubscription }>(
    "PUT",
    `/model-subscriptions/${provider}`,
    { credential },
  );
  return modelSubscription;
}

export async function connectClaude(): Promise<void> {
  let token = await mintClaudeToken();
  if (token) {
    console.log("\nCaptured the minted token — uploading.");
  } else {
    console.log("Couldn't mint a token via `claude setup-token` — paste one instead.");
    console.log("(Run `claude setup-token` on a machine with Claude Code and paste its sk-ant-oat… output.)");
    token = await ask("Token: ");
  }
  if (!token) throw new ApiError(400, "no_token", "no token provided");
  const sub = await put("anthropic", token);
  const expiry = sub.expiresAt ? ` (expires ~${sub.expiresAt.slice(0, 10)})` : "";
  console.log(`Connected Claude subscription${expiry}. Powers new eligible agents.`);
}

export type LocalSignIn = { path: string; raw: string; account?: string };

/** The sign-in file the Codex CLI keeps, exactly as it is on disk. */
export function codexSignIn(env: NodeJS.ProcessEnv = process.env, home: string = homedir()): LocalSignIn {
  const path = join(env.CODEX_HOME || join(home, ".codex"), "auth.json");
  if (!existsSync(path)) {
    throw new ApiError(404, "no_codex_auth", `no ${path} — run \`codex login\` first`);
  }
  const raw = readFileSync(path, "utf8");
  try {
    const parsed = JSON.parse(raw) as { tokens?: { account_id?: string } };
    return { path, raw, account: parsed.tokens?.account_id };
  } catch {
    throw new ApiError(400, "invalid_codex_auth", `${path} isn't valid JSON — re-run \`codex login\``);
  }
}

/** The sign-in file the Cursor CLI keeps, exactly as it is on disk. */
export function cursorSignIn(env: NodeJS.ProcessEnv = process.env, home: string = homedir()): LocalSignIn {
  const path = join(env.XDG_CONFIG_HOME || join(home, ".config"), "cursor", "auth.json");
  if (!existsSync(path)) {
    throw new ApiError(404, "no_cursor_auth", `no ${path} — run \`cursor-agent login\` first`);
  }
  const raw = readFileSync(path, "utf8");
  try {
    const parsed = JSON.parse(raw) as { accessToken?: unknown; refreshToken?: unknown };
    if (typeof parsed.accessToken !== "string" || typeof parsed.refreshToken !== "string") throw new Error("shape");
    return { path, raw };
  } catch {
    throw new ApiError(400, "invalid_cursor_auth", `${path} isn't a Cursor sign-in — re-run \`cursor-agent login\``);
  }
}

export async function connectChatgpt(opts: { yes?: boolean }): Promise<void> {
  const { path, raw, account: accountId } = codexSignIn();
  console.log(`Found Codex sign-in at ${path}${accountId ? ` (account ${accountId})` : ""}.`);
  if (!opts.yes) {
    const ok = await confirm("Upload it so your cloud Codex agents run on your ChatGPT plan?");
    if (!ok) {
      console.log("Aborted — nothing uploaded.");
      return;
    }
  }
  await put("openai", raw);
  console.log("Connected ChatGPT plan. Powers new eligible agents.");
}

export async function listSubscriptions(): Promise<void> {
  const { modelSubscriptions } = await api<{ modelSubscriptions: ModelSubscription[] }>(
    "GET",
    "/model-subscriptions?accounts=all",
  );
  if (modelSubscriptions.length === 0) {
    console.log("No model subscriptions connected. Try `sky auth connect claude` or `sky auth connect chatgpt`.");
    return;
  }
  for (const s of modelSubscriptions) {
    const bits = [
      MODEL_SUBSCRIPTION_PROVIDER_NAME[s.provider].toLowerCase(),
      s.label,
      s.accountId ? `account ${s.accountId}` : null,
      s.status,
      s.expiresAt ? `expires ~${s.expiresAt.slice(0, 10)}` : null,
      s.lastUsedAt ? `last used ${s.lastUsedAt.slice(0, 10)}` : null,
      `${s.agents.length} agent${s.agents.length === 1 ? "" : "s"}`,
      s.useForNewAgents ? "used for new agents" : "not used for new agents",
    ].filter(Boolean);
    console.log(bits.join(" · "));
    for (const a of s.agents) console.log(`    ${a.agentId ?? a.id} — ${a.name}`);
  }
}

export async function disconnect(name: string, opts: { account?: string; yes?: boolean }): Promise<void> {
  const provider = managedProviderFor(name);
  const label = MODEL_SUBSCRIPTION_PROVIDER_NAME[provider];
  if (!opts.yes) {
    const ok = await confirm(`Remove this ${label} account? Agents running on it move to another account of this plan, or pause if there is none.`);
    if (!ok) {
      console.log("Aborted.");
      return;
    }
  }
  const { removed, affectedAgents, movedAgents = [], movedTo = null } = await api<{
    removed: boolean;
    affectedAgents: RemovedAccountAgent[];
    movedAgents?: RemovedAccountAgent[];
    movedTo?: { accountId: string | null; label: string } | null;
  }>(
    "DELETE",
    `/model-subscriptions/${provider}${accountQuery(opts.account)}`,
  );
  console.log(removed ? `Removed ${label}.` : `This ${label} account was already gone.`);
  if (movedTo && movedAgents.length > 0) {
    console.log(`${agentCount(movedAgents)} moved to ${movedTo.label}: ${agentIds(movedAgents)}`);
  }
  if (affectedAgents.length > 0) {
    console.log(`${agentCount(affectedAgents)} paused: ${agentIds(affectedAgents)}`);
    console.log(`They resume on the next ${label} account you connect, or switch them to platform credits.`);
  }
}

type RemovedAccountAgent = { agentId: string | null; id: string; name: string };

function agentCount(agents: RemovedAccountAgent[]): string {
  return `${agents.length} agent${agents.length === 1 ? "" : "s"}`;
}

function agentIds(agents: RemovedAccountAgent[]): string {
  return agents.map((a) => a.agentId ?? a.id).join(", ");
}

/** Renames an account, or sets whether new tasks default to it. */
export async function updateSubscription(name: string, opts: { account?: string; label?: string; default?: boolean }): Promise<void> {
  const provider = managedProviderFor(name);
  if (opts.label === undefined && opts.default === undefined) throw new ApiError(400, "invalid_request", "Pass --label, --default or --no-default.");
  const { modelSubscription } = await api<{ modelSubscription: ModelSubscription }>(
    "PATCH",
    `/model-subscriptions/${provider}${accountQuery(opts.account)}`,
    { label: opts.label, useForNewAgents: opts.default },
  );
  console.log(`Updated ${modelSubscription.label}${modelSubscription.useForNewAgents ? " (default for new tasks)" : ""}.`);
}

/** Copies an account into another workspace the caller administers. */
export async function copySubscription(name: string, opts: { to: string; reason: string; account?: string; targetAccount?: string }): Promise<void> {
  const provider = managedProviderFor(name);
  await api("POST", `/model-subscriptions/${provider}/copy`, {
    targetWorkspace: opts.to,
    reason: opts.reason,
    sourceAccountId: opts.account,
    targetAccountId: opts.targetAccount,
  });
  console.log(`Copied ${MODEL_SUBSCRIPTION_PROVIDER_NAME[provider]} to ${opts.to}.`);
}

/** What a browser sign-in reports while it is open. */
export type SubscriptionLogin =
  | { state: "starting"; loginId: string }
  | { state: "waiting"; loginId: string; url: string; userCode: string | null; acceptsCode: boolean }
  | { state: "connected"; subscription: ModelSubscription }
  | { state: "cleanup_pending"; loginId: string; subscription: ModelSubscription }
  | { state: "failed"; reason: string; loginId?: string };

/** Signs a model plan in through the provider's own page: the platform runs
 *  the provider's CLI in a short-lived sandbox, this opens the link it prints
 *  and polls until the subscription is stored. Nothing touches this machine's
 *  local sign-ins. */
export async function browserSignIn(
  name: string,
  opts: { account?: string; label?: string; browser?: boolean; pollMs?: number; readCode?: (prompt: string) => Promise<string> },
): Promise<ModelSubscription> {
  const provider = managedProviderFor(name);
  const base = `/model-subscriptions/${provider}/logins`;
  const readCode = opts.readCode ?? ask;
  let { login } = await api<{ login: SubscriptionLogin }>("POST", base, {
    ...(opts.account ? { accountId: opts.account } : {}),
    ...(opts.label ? { label: opts.label } : {}),
  });
  let shown = false;
  let codeSent = false;
  const cancel = () => {
    if ("loginId" in login && login.loginId) {
      void api("DELETE", `${base}/${encodeURIComponent(login.loginId)}`).catch(() => undefined);
    }
  };
  process.once("SIGINT", cancel);
  try {
    for (;;) {
      if (login.state === "connected" || login.state === "cleanup_pending") {
        if (login.state === "cleanup_pending") cancel();
        return login.subscription;
      }
      if (login.state === "failed") {
        if (login.loginId) cancel();
        throw new ApiError(422, "sign_in_failed", login.reason);
      }
      if (login.state === "waiting" && !shown) {
        shown = true;
        console.log(`Sign in to ${MODEL_SUBSCRIPTION_PROVIDER_NAME[provider]} at:\n  ${login.url}`);
        if (login.userCode) console.log(`Confirm this code on that page: ${login.userCode}`);
        if (opts.browser !== false) openBrowser(login.url);
      }
      if (login.state === "waiting" && login.acceptsCode && !codeSent) {
        const code = await readCode("Paste the code the sign-in page shows: ");
        if (!code) throw new ApiError(400, "no_code", "no code provided");
        await api("POST", `${base}/${encodeURIComponent(login.loginId)}/code`, { code });
        codeSent = true;
      } else {
        await new Promise((r) => setTimeout(r, opts.pollMs ?? 2000));
      }
      ({ login } = await api<{ login: SubscriptionLogin }>("GET", `${base}/${encodeURIComponent(login.loginId)}`));
    }
  } finally {
    process.removeListener("SIGINT", cancel);
  }
}

const loginPath = (name: string, loginId?: string) =>
  `/model-subscriptions/${managedProviderFor(name)}/logins${loginId === undefined ? "" : `/${encodeURIComponent(loginId)}`}`;

/** Opens a browser sign-in without waiting on it: the caller reads its link
 *  and advances it with `subscriptionLogin` until it is `connected`. */
export async function beginSubscriptionLogin(name: string, opts: { account?: string; label?: string } = {}): Promise<SubscriptionLogin> {
  return (await api<{ login: SubscriptionLogin }>("POST", loginPath(name), {
    ...(opts.account ? { accountId: opts.account } : {}),
    ...(opts.label ? { label: opts.label } : {}),
  })).login;
}

/** Advances an open browser sign-in one step; stores the subscription when it finishes. */
export async function subscriptionLogin(name: string, loginId: string): Promise<SubscriptionLogin> {
  return (await api<{ login: SubscriptionLogin }>("GET", loginPath(name, loginId))).login;
}

/** Hands the code the provider's sign-in page shows to an open sign-in. */
export async function submitSubscriptionLoginCode(name: string, loginId: string, code: string): Promise<void> {
  await api("POST", `${loginPath(name, loginId)}/code`, { code });
}

/** Abandons an open browser sign-in and frees its sandbox. */
export async function cancelSubscriptionLogin(name: string, loginId: string): Promise<void> {
  await api("DELETE", loginPath(name, loginId));
}

/** What an open sign-in reports, as lines for the terminal. */
export function renderSubscriptionLogin(login: SubscriptionLogin): string[] {
  switch (login.state) {
    case "starting":
      return [`${login.loginId}  starting`];
    case "waiting":
      return [
        `${login.loginId}  waiting for sign-in at ${login.url}`,
        ...(login.userCode ? [`  confirm this code on that page: ${login.userCode}`] : []),
        ...(login.acceptsCode ? ["  the page shows a code to paste back: `sky auth sign-in code`"] : []),
      ];
    case "connected":
      return [`connected ${MODEL_SUBSCRIPTION_PROVIDER_NAME[login.subscription.provider]} (${login.subscription.label})`];
    case "cleanup_pending":
      return [`${login.loginId}  connected ${MODEL_SUBSCRIPTION_PROVIDER_NAME[login.subscription.provider]} (${login.subscription.label}); its sandbox is still closing`];
    case "failed":
      return [`${login.loginId ? `${login.loginId}  ` : ""}failed: ${login.reason}`];
  }
}

/** The plan allowance left on a connected account. */
export type SubscriptionUsage = {
  checkedAt: string;
  status: "known" | "unavailable";
  reason: string | null;
  plan: string | null;
  allowed: boolean | null;
  windows: { label: string; remainingPercent: number; resetsAt: string | null }[];
};

export async function subscriptionUsage(name: string, account?: string): Promise<SubscriptionUsage> {
  const provider = managedProviderFor(name);
  const { usage } = await api<{ usage: SubscriptionUsage }>("GET", `/model-subscriptions/${provider}/usage${accountQuery(account)}`);
  return usage;
}

/** One line per usage window, or why the provider could not be read. */
export function renderSubscriptionUsage(name: string, usage: SubscriptionUsage): string[] {
  const provider = managedProviderFor(name);
  const label = MODEL_SUBSCRIPTION_PROVIDER_NAME[provider];
  if (usage.status === "unavailable" && (usage.reason === "unsupported" || (provider === "anthropic" && usage.reason === "permission"))) return [`${label}: usage isn't available for this account type`];
  if (usage.status === "unavailable") return [`${label}: usage unavailable (${usage.reason ?? "unknown"})`];
  const head = [`${label}${usage.plan ? ` ${usage.plan}` : ""}`, usage.allowed === false ? "limit reached" : null].filter(Boolean).join(" · ");
  const rows = usage.windows.map((w) =>
    `  ${w.label}: ${Math.round(w.remainingPercent)}% left${w.resetsAt ? ` · resets ${w.resetsAt.slice(0, 16).replace("T", " ")}` : ""}`,
  );
  return [head, ...(rows.length ? rows : ["  no usage windows reported"])];
}

export async function switchToCredits(name: string, opts: { account?: string; yes?: boolean }): Promise<void> {
  const provider = managedProviderFor(name);
  const label = MODEL_SUBSCRIPTION_PROVIDER_NAME[provider];
  if (!opts.yes) {
    const ok = await confirm(`Move every agent on this ${label} account to platform credits? Their running sessions restart.`);
    if (!ok) {
      console.log("Aborted.");
      return;
    }
  }
  const result = await api<{ switched: number; restartFailures: string[] }>(
    "POST",
    `/model-subscriptions/${provider}/switch-to-credits${accountQuery(opts.account)}`,
  );
  console.log(`Moved ${result.switched} agent${result.switched === 1 ? "" : "s"} to platform credits.`);
  if (result.restartFailures.length) {
    console.log(`Couldn't restart: ${result.restartFailures.join(", ")} — they pick up credits on their next start.`);
  }
}

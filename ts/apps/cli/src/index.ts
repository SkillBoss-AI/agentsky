#!/usr/bin/env node
import { SHOW_KIND_CHOICES, showInPanel, type ShowOptions } from "./session-show.js";
import { pageBackendOperation } from "./artifact-lifecycle.js";
import { registerArtifactAdoptionCommands } from "./artifact-adoption.js";
import { registerExperienceThreadCommand } from "./thread-experience.js";
import { registerMacBrowserDownloadCommands } from "./mac-browser-downloads.js";
import { registerMacAdministrationCommands } from "./mac-administration.js";
import { registerMacSignInCommands } from "./mac-sign-in.js";
import { MAC_PLUGIN_IDS, serveMacPluginMcp } from "./mac-plugin-mcp.js";
import { registerMacAutomationCommands, registerMacTeammateCommands } from "./mac-automation.js";
import { registerMacControlCommands } from "./mac-control.js";
import { registerPersonalArenaCommands } from "./personal-arena.js";
import { registerGatewayCommands } from "./gateway.js";
import { registerSearchMediaCommands } from "./search-media.js";
import { deploy as deploySite } from "./site-deploy.js";
import { addDomain, domainLines, listDomains, removeDomain, verifyDomain } from "./site-domains.js";
import { registerEmailCommands } from "./email.js";
import { registerPlatformParityCommands } from "./platform-parity.js";
import { registerSetupCommands } from "./setup-commands.js";
import { registerLibrarySkillCommands } from "./library-skills.js";
import { interruptBody, interruptLine } from "./session-interrupt.js";
// sky — the AgentSky developer CLI (RFC-0036 §8). Speaks only the public
// surface: one host, one /v1 namespace (the edge routes the three chat
// verbs to the conversation plane). fly.io-shaped: `sky launch` in a project
// directory is the whole story.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename, resolve } from "node:path";
import { createInterface } from "node:readline";
import { Command, Option } from "commander";
import { MODEL_SUBSCRIPTION_PLAN_PHRASE, MODEL_SUBSCRIPTION_PROVIDER_NAME, modelSubscriptionProviderFor, reasoningEffortDocLine, type AgentType, type ChatSetupCheck } from "@agent/spec";
import { api, apiBytes, ApiError, apiRaw, downloadFileTo, parseError, postEvents, resolveSessionRef, streamEvents, writeResponseFile, type PublicFile } from "./api.js";
import { eventsQuery, parseCents, renderBackgroundSpend, renderDigestPage, renderDigestSettings, renderEventPage, renderMyDigests, renderTimelineDay, renderTimelinePause, type BackgroundSpend, type DigestFilters, type DigestPage, type DigestSettings, type EventFilters, type EventPage, type MyDigests, type TimelineDay, type TimelinePause } from "./events.js";
import { renderProgressPage, type ProgressPage } from "./sky-progress.js";
import { attachment, eventsFor, filesUnder, mediaTypeFor, uploadLocalFile, uploadLocalFiles } from "./files.js";
import { editGoalBody, renderGoal, setGoalBody, type Goal, type GoalWriteOptions } from "./goal.js";
import {
  apiKeyBody,
  autoTopupBody,
  dollarsToCents,
  renderApiKey,
  renderAutoTopup,
  renderBalance,
  centsUsd,
  renderTopup,
  TOPUP_METHODS,
  type TopupResult,
  renderUsage,
  usageQuery,
  type ApiKey,
  type AutoTopup,
  type Money,
  type UsageSummary,
} from "./account.js";
import {
  claimCreditInvite,
  listAppGrants,
  renderAppGrant,
  renderCreditInviteClaim,
  revokeAppGrant,
  sendViaLink,
  stopViaLink,
  unsubscribeMarketing,
} from "./account-access.js";
import { exportMemoryStore, importMemoryStore, parseMemoryExport } from "./memory-transfer.js";
import { memoryBody, memoryIndex, renderContextPage, renderMemory, contextRequest, searchContext, type ContextPage, type MemoryDocument, type MemoryOp } from "./context.js";
import { applyReport, manifestToToml, readManifestFile, refusalLines, stampManifestId, type ManifestChange } from "./agent-manifest-file.js";
import { assertDeployable, specOnly, deployPatch, deployReport, readAgentFile, scaffoldAgentFile, stampId, type ResolvedAgentSpec } from "./agent-file.js";
import {
  listCatalog,
  listCategories,
  publishListing,
  removeListing,
  renderCatalogAgent,
  showCatalogAgent,
  setEngineStatus,
  type ListingOptions,
} from "./catalog.js";
import { clone } from "./clone.js";
import {
  agentUseBase,
  currentSessionEnv,
  importSession,
  listRecentSessions,
  type Harness,
  type SessionInfo,
} from "./import-local.js";
import { apiBase, apiToken, configPath, currentUniverse, loadConfig, saveConfig } from "./config.js";
import * as channelsLib from "./channels.js";
import * as connectorsLib from "./connectors.js";
import { login, openBrowser } from "./login.js";
import { syncLocalAccess } from "./local-access.js";
import * as triggers from "./routine-triggers.js";
import * as workspaceLib from "./session-workspace.js";
import { browserCommand, handBack, takeOver } from "./session-browser.js";
import { selectLocalAgents } from "./local-agents.js";
import { createEventRenderer } from "./render.js";
import { readTurn } from "./session-read.js";
import { runSetup, SETUP_STEPS, type SetupStep } from "./setup.js";
import { installSkill } from "./skill.js";
import {
  artifactCommentsOperation,
  deleteArtifact,
  convertArtifactToPage,
  deleteTaskFile,
  exportArtifact,
  importArtifact,
  listArtifacts,
  listTaskFiles,
  publishArtifact,
  readArtifactFile,
  readTaskFile,
  renderArtifact,
  renameArtifact,
  copyArtifact,
  renderTaskFile,
  saveArtifactFile,
  shareArtifact,
  writeTaskFile,
} from "./task-files.js";
import { answerRequest, getSkillUsage, getTask, renderRequest, setAgentSkill } from "./skills-store.js";
import { exportTaskHarbor, parseRedactNames } from "./task-export.js";
import { getTaskStory, renderStoryEntry, storyPages } from "./task-story.js";
import { renderSessionOverview, type SessionOverview } from "./session-overview.js";
import { attachTaskEmail, findTaskEmailThreads, renderEmailThread } from "./task-email.js";
import { listThreads, readAgentRecord, recordDecision, recordOutcome, renderAgentRecord, renderThread } from "./task-record.js";
import {
  addPolicy,
  invite,
  joinWorkspace,
  leaveWorkspace,
  listMembers,
  listPolicies,
  removeMember,
  removePolicy,
  deleteWorkspace,
  deletionPreview,
  renderDeletionPreview,
  renderMembers,
  renderPolicy,
  typedConfirmation,
  setPolicyEnabled,
  setRole,
  withdrawInvite,
  workspaceSlug,
  type PolicyRuleOptions,
  type PolicyScope,
} from "./workspace.js";
import * as vaultsLib from "./vaults.js";
import * as browserProfilesLib from "./browser-profiles.js";
import * as macLib from "./mac.js";
import * as pluginsLib from "./plugins.js";
import { planImport } from "./portable-import.js";
import * as compareLib from "./compare.js";
import * as libraryLib from "./library.js";
import * as todosLib from "./todos.js";
import * as itemsLib from "./items.js";
import * as asksLib from "./asks.js";
import * as signingLib from "./signing.js";
import * as trackingLib from "./tracking.js";
import * as designSystemsLib from "./design-systems.js";
import { callApi, searchApi, type ApiCommandOptions } from "./api-command.js";
import { callTool, listTools } from "./tool-command.js";
import * as billingPlans from "./billing-plans.js";
import { routinePatchBody, type RoutineEditOptions } from "./routine-edit.js";
import { CLI_VERSION, USER_AGENT } from "./version.js";
import { commandWorkspaceArguments, workspaceFlagIsCommands } from "./workspace-flag.js";
import {
  beginSubscriptionLogin,
  browserSignIn,
  cancelSubscriptionLogin,
  connectChatgpt,
  connectClaude,
  copySubscription,
  disconnect,
  updateSubscription,
  listSubscriptions,
  providerFor,
  renderSubscriptionLogin,
  renderSubscriptionUsage,
  submitSubscriptionLoginCode,
  subscriptionLogin,
  subscriptionUsage,
  switchToCredits,
} from "./subscriptions.js";

type AgentSummary = {
  id: string;
  name: string;
  displayName: string;
  agentType: string;
  llm: string;
  reasoningEffort: string | null;
  capabilities: string[];
  version: number;
  archived: boolean;
  sessionCount: number;
  createdAt: string;
};

type SessionSummary = {
  id: string;
  agentId: string | null;
  title: string | null;
  status: string;
  agentType: string;
  llm: string;
  modelBilling?: string;
  default: boolean;
  resources?: SessionResource[];
  /** Where the session's turns run; absent from servers older than the field. */
  executor?: { kind: string; movedTo?: string };
  createdAt: string;
};

/** Say who pays for a new session's model usage — silent on platform billing
 *  (the default), explicit when it lands on a connected subscription. */
function printModelBilling(session: Pick<SessionSummary, "modelBilling" | "agentType" | "llm">): void {
  if (session.modelBilling !== "account") return;
  const provider = modelSubscriptionProviderFor(session.agentType as AgentType, session.llm);
  if (!provider) return;
  const label = `your ${MODEL_SUBSCRIPTION_PLAN_PHRASE[provider]}`;
  console.log(`Model billing: ${label} — $0 model usage`);
}

const program = new Command();
program
  .name("sky")
  .description("Launch and talk to long-lived agents — agentsky.dev")
  .version(CLI_VERSION)
  .option("--workspace <slug>", "workspace to act in (overrides sky universe switch and SKY_UNIVERSE; alias of --universe on sub-commands)");

program.hook("preAction", (_root, action) => {
  const workspace = (program.opts() as { workspace?: string }).workspace;
  if (!workspace) return;
  const path: string[] = [];
  for (let command: Command | null = action; command && command !== program; command = command.parent) path.unshift(command.name());
  if (action.options.some((option) => option.long === "--workspace" && (option.required || option.optional)) && workspaceFlagIsCommands(process.argv.slice(2), path)) {
    action.setOptionValue("workspace", workspace);
    return;
  }
  process.env.SKY_WORKSPACE = workspace;
});

let lastProgressDecile = -1;

function uploadProgress(sent: number, total: number): void {
  const percent = Math.floor((sent / total) * 100);
  const line = `uploading ${(sent / 1024 / 1024).toFixed(0)} / ${(total / 1024 / 1024).toFixed(0)} MiB (${percent}%)`;
  if (process.stderr.isTTY) {
    process.stderr.write(`\r${line}${sent >= total ? "\n" : ""}`);
  } else if (Math.floor(percent / 10) !== lastProgressDecile) {
    lastProgressDecile = Math.floor(percent / 10);
    process.stderr.write(`${line}\n`);
  }
}

function fail(error: unknown): never {
  if (error instanceof ApiError) console.error(`sky: ${error.message} (${error.code})`);
  else console.error(`sky: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}

const run = (fn: (...args: never[]) => Promise<void>) =>
  (...args: unknown[]) =>
    (fn as (...a: unknown[]) => Promise<void>)(...args).catch(fail);

// ---------------------------------------------------------------------------
// auth
// ---------------------------------------------------------------------------
const auth = program.command("auth").description("login, logout, whoami, model subscriptions");

auth
  .command("login")
  .description("authorize this machine via the browser")
  .option("--no-browser", "print a URL and poll instead of opening a browser")
  .action(run(async (opts: { browser?: boolean }) => login({ noBrowser: opts.browser === false })));

auth
  .command("logout")
  .description("forget the stored token (revoke it in Developer → API keys)")
  .action(
    run(async () => {
      saveConfig({ ...loadConfig(), token: undefined, email: undefined });
      console.log(`Logged out. (Token revocation: Developer → API keys.)`);
      for (const line of syncLocalAccess(undefined)) console.log(line);
    }),
  );

auth
  .command("whoami")
  .description("who the current token acts as")
  .action(
    run(async () => {
      const who = await api<{
        user: { email: string | null };
        universe: { slug: string; isPersonal: boolean };
        scopes: string[];
        credential_universe?: string | null;
      }>("GET", "/whoami");
      console.log(
        `${who.user.email ?? "unknown"} · universe ${who.universe.slug}${who.universe.isPersonal ? " (default)" : ""} · scopes ${who.scopes.join(",")}`,
      );
      if (who.credential_universe) {
        console.log(`  this key is fixed to workspace ${who.credential_universe}: it cannot act in other workspaces or create new ones (make an account-wide key with \`sky keys create\`, or \`sky auth login\`)`);
      }
    }),
  );

// Model subscriptions (RFC-0053): run agents on the Claude/ChatGPT plan the
// user already pays for. Credentials go straight to the PUT body — never into
// sky's config or output.
auth
  .command("connect <provider>")
  .description("connect a model subscription: claude (setup-token) or chatgpt (Codex sign-in); --browser signs any plan in on its own page")
  .option("-y, --yes", "skip the consent prompt")
  .option("--browser", "sign in on the provider's page instead of using this machine's sign-in (claude, chatgpt, cursor, grok, muse)")
  .option("--account <id>", "with --browser: re-sign an additional account, or `new` to add one")
  .option("--label <label>", "with --browser: name the account")
  .option("--no-open", "with --browser: print the sign-in link without opening it")
  .action(
    run(async (name: string, opts: { yes?: boolean; browser?: boolean; account?: string; label?: string; open?: boolean }) => {
      if (opts.browser) {
        const sub = await browserSignIn(name, { account: opts.account, label: opts.label, browser: opts.open });
        console.log(`Connected ${MODEL_SUBSCRIPTION_PROVIDER_NAME[sub.provider]} (${sub.label}). Powers new eligible agents.`);
        return;
      }
      const provider = providerFor(name);
      if (provider === "anthropic") await connectClaude();
      else await connectChatgpt(opts);
    }),
  );

auth
  .command("usage <provider>")
  .description("plan allowance left on a connected model subscription")
  .option("--account <id>", "an additional account (default: the provider's first account)")
  .option("--json", "print the raw usage")
  .action(
    run(async (name: string, opts: { account?: string; json?: boolean }) => {
      const usage = await subscriptionUsage(name, opts.account);
      if (opts.json) console.log(JSON.stringify(usage, null, 2));
      else for (const line of renderSubscriptionUsage(name, usage)) console.log(line);
    }),
  );

auth
  .command("switch-to-credits <provider>")
  .description("move the agents on a model subscription onto platform credits (do this before disconnecting)")
  .option("--account <id>", "an additional account (default: the provider's first account)")
  .option("-y, --yes", "skip the confirmation prompt")
  .action(run(async (name: string, opts: { account?: string; yes?: boolean }) => switchToCredits(name, opts)));

auth
  .command("accounts")
  .description("list connected model subscriptions and the agents they power")
  .action(run(async () => listSubscriptions()));

auth
  .command("disconnect <provider>")
  .alias("remove")
  .description("remove a model subscription so it leaves every list (agents on it fail until switched)")
  .option("--account <id>", "an additional account (default: the provider's first account)")
  .option("-y, --yes", "skip the confirmation prompt")
  .action(run(async (name: string, opts: { account?: string; yes?: boolean }) => disconnect(name, opts)));

auth
  .command("update <provider>")
  .description("rename a model subscription or make it the default for new tasks")
  .option("--account <id>", "an additional account (default: the provider's first account)")
  .option("--label <label>", "the account's name")
  .option("--default", "new tasks default to this account")
  .option("--no-default", "new tasks stop defaulting to this account")
  .action(run(async (name: string, opts: { account?: string; label?: string; default?: boolean }) => updateSubscription(name, opts)));

auth
  .command("copy <provider>")
  .description("copy a model subscription into another workspace you administer (admin scope)")
  .requiredOption("--to <workspace>", "the workspace to copy into")
  .requiredOption("--reason <reason>", "why, recorded with the copy")
  .option("--account <id>", "the additional account to copy (default: the provider's first account)")
  .option("--target-account <id>", "the account to replace in the target (default: add one)")
  .action(run(async (name: string, opts: { to: string; reason: string; account?: string; targetAccount?: string }) => copySubscription(name, opts)));

const signIn = auth
  .command("sign-in")
  .description("a model plan's browser sign-in, one step at a time (`sky auth connect --browser` runs all of them)");

signIn
  .command("start <provider>")
  .description("open a browser sign-in and print its id and link without waiting (claude, chatgpt, cursor, grok, muse)")
  .option("--account <id>", "re-sign an additional account, or `new` to add one")
  .option("--label <label>", "name the account")
  .option("--json", "print the sign-in as JSON")
  .action(
    run(async (name: string, opts: { account?: string; label?: string; json?: boolean }) => {
      const login = await beginSubscriptionLogin(name, opts);
      if (opts.json) console.log(JSON.stringify(login, null, 2));
      else for (const line of renderSubscriptionLogin(login)) console.log(line);
    }),
  );

signIn
  .command("status <provider> <loginId>")
  .description("advance an open sign-in one step; it stores the subscription once the person finishes signing in")
  .option("--json", "print the sign-in as JSON")
  .action(
    run(async (name: string, loginId: string, opts: { json?: boolean }) => {
      const login = await subscriptionLogin(name, loginId);
      if (opts.json) console.log(JSON.stringify(login, null, 2));
      else for (const line of renderSubscriptionLogin(login)) console.log(line);
    }),
  );

signIn
  .command("code <provider> <loginId> <code>")
  .description("hand an open sign-in the code the provider's page shows")
  .action(
    run(async (name: string, loginId: string, code: string) => {
      await submitSubscriptionLoginCode(name, loginId, code);
      console.log(`Sent the code; check it with: sky auth sign-in status ${name} ${loginId}`);
    }),
  );

signIn
  .command("cancel <provider> <loginId>")
  .description("abandon an open sign-in and free its sandbox")
  .action(
    run(async (name: string, loginId: string) => {
      await cancelSubscriptionLogin(name, loginId);
      console.log(`Cancelled sign-in ${loginId}`);
    }),
  );

auth
  .command("apps")
  .description("the registered apps you let into your account, with the scopes you allowed")
  .action(
    run(async () => {
      const grants = await listAppGrants();
      if (!grants.length) console.log("No apps have access to your account.");
      for (const grant of grants) console.log(renderAppGrant(grant));
    }),
  );

auth
  .command("revoke-app <clientId>")
  .description("remove an app's access to your account; its tokens stop working at once (admin scope)")
  .action(
    run(async (clientId: string) => {
      await revokeAppGrant(clientId);
      console.log(`Removed ${clientId}'s access to your account`);
    }),
  );

// ---------------------------------------------------------------------------
// universe
// ---------------------------------------------------------------------------
const universe = program.command("universe").description("grouping boundary for agents");

universe.command("list").action(
  run(async () => {
    const { universes } = await api<{
      universes: { slug: string; name: string; isPersonal: boolean }[];
    }>("GET", "/universes");
    const current = currentUniverse();
    for (const u of universes) {
      const marker = u.slug === current || (!current && u.isPersonal) ? "*" : " ";
      console.log(`${marker} ${u.slug}${u.isPersonal ? " (default)" : ""}`);
    }
  }),
);

universe
  .command("create <slug>")
  .action(
    run(async (slug: string) => {
      const created = await api<{ universe: { slug: string } }>("POST", "/universes", { slug });
      console.log(`Created universe ${created.universe.slug}`);
    }),
  );

universe
  .command("switch <slug>")
  .action(
    run(async (slug: string) => {
      await api("GET", `/universes/${encodeURIComponent(slug)}`);
      saveConfig({ ...loadConfig(), currentUniverse: slug });
      console.log(`Switched to ${slug}`);
    }),
  );

universe.command("show").action(
  run(async () => {
    const slug = currentUniverse();
    const path = slug ? `/universes/${encodeURIComponent(slug)}` : "/whoami";
    if (slug) {
      const { universe: u } = await api<{
        universe: { slug: string; name: string; agents: number; members: number };
      }>("GET", path);
      console.log(`${u.slug} — ${u.name} · ${u.agents} agents · ${u.members} members`);
    } else {
      const who = await api<{ universe: { slug: string } }>("GET", path);
      console.log(`${who.universe.slug} (default)`);
    }
  }),
);

universe
  .command("members [slug]")
  .description("who is in the workspace, and who is invited (owners and admins)")
  .option("--limit <n>", "one page of at most n people (1-200); prints the cursor of the next")
  .option("--cursor <cursor>", "the page after the one that printed this cursor")
  .action(
    run(async (slug: string | undefined, opts: { limit?: string; cursor?: string }) => {
      for (const line of renderMembers(await listMembers(await workspaceSlug(slug), opts))) console.log(line);
    }),
  );

universe
  .command("invite <emails...>")
  .description("invite people by email; prints each person's join link token")
  .option("--role <role>", "admin | member (default member; admin needs the owner)")
  .option("--send-email", "also email each invitation")
  .option("--universe <slug>", "the workspace (default: the current one)")
  .action(
    run(async (emails: string[], opts: { role?: string; sendEmail?: boolean; universe?: string }) => {
      const result = await invite(await workspaceSlug(opts.universe), emails, opts);
      for (const i of result.invites) console.log(`invited ${i.email} as ${i.role}  ${i.id}`);
      for (const link of result.links) console.log(`  ${link.email} joins with: sky universe join ${link.token}`);
      if (!result.invites.length) console.log("nobody new to invite — everyone listed is already a member");
    }),
  );

universe
  .command("uninvite <inviteId>")
  .description("withdraw an invitation that has not been taken up")
  .option("--universe <slug>", "the workspace (default: the current one)")
  .action(
    run(async (inviteId: string, opts: { universe?: string }) => {
      await withdrawInvite(await workspaceSlug(opts.universe), inviteId);
      console.log(`Withdrew ${inviteId}`);
    }),
  );

universe
  .command("role <member> <role>")
  .description("make a member (user id or email) an admin or a member (owner only)")
  .option("--universe <slug>", "the workspace (default: the current one)")
  .action(
    run(async (memberRef: string, role: string, opts: { universe?: string }) => {
      const member = await setRole(await workspaceSlug(opts.universe), memberRef, role);
      console.log(`${member.email ?? member.user_id} is now ${role}`);
    }),
  );

universe
  .command("remove <member>")
  .description("remove a member (user id or email) from the workspace (owner only); me leaves it")
  .option("--universe <slug>", "the workspace (default: the current one)")
  .action(
    run(async (memberRef: string, opts: { universe?: string }) => {
      const slug = await workspaceSlug(opts.universe);
      const member = await removeMember(slug, memberRef);
      console.log(member ? `Removed ${member.email ?? member.user_id}` : `Left ${slug}`);
    }),
  );

universe
  .command("leave [slug]")
  .description("leave a workspace you were invited to (the owner cannot leave); your threads stay")
  .action(
    run(async (slug?: string) => {
      const workspace = await workspaceSlug(slug);
      await leaveWorkspace(workspace);
      if (currentUniverse() === workspace) saveConfig({ ...loadConfig(), currentUniverse: undefined });
      console.log(`Left ${workspace}`);
    }),
  );

async function deleteWorkspaceCommand(slug: string, opts: { yes?: boolean }): Promise<void> {
  const preview = await deletionPreview(slug);
  for (const line of renderDeletionPreview(preview)) console.log(line);
  if (!preview.can_delete) process.exit(1);
  if (!opts.yes && !(await typedConfirmation(slug))) {
    console.log("Aborted.");
    return;
  }
  const deleted = await deleteWorkspace(slug);
  if (currentUniverse() === slug) saveConfig({ ...loadConfig(), currentUniverse: undefined });
  console.log(`Deleted ${deleted.slug}${deleted.sessions_stopped ? ` · stopped ${deleted.sessions_stopped} running session${deleted.sessions_stopped === 1 ? "" : "s"}` : ""}`);
}

universe
  .command("delete <slug>")
  .description("permanently delete a workspace you own and everything in it (asks you to type the slug)")
  .option("-y, --yes", "skip typing the slug")
  .action(run(deleteWorkspaceCommand));

universe
  .command("join <token>")
  .description("accept an invitation sent to your verified email")
  .action(
    run(async (token: string) => {
      const workspace = await joinWorkspace(token);
      console.log(`Joined ${workspace.slug} (${workspace.name}) — sky universe switch ${workspace.slug}`);
    }),
  );

// workspace — alias of the universe commands (preferred user-facing name)
const workspace = program.command("workspace").description("alias of universe: grouping boundary for agents");

workspace.command("list").action(
  run(async () => {
    const { universes } = await api<{
      universes: { slug: string; name: string; isPersonal: boolean }[];
    }>("GET", "/universes");
    const current = currentUniverse();
    for (const u of universes) {
      const marker = u.slug === current || (!current && u.isPersonal) ? "*" : " ";
      console.log(`${marker} ${u.slug}${u.isPersonal ? " (default)" : ""}`);
    }
  }),
);

workspace
  .command("delete <slug>")
  .description("permanently delete a workspace you own and everything in it (asks you to type the slug)")
  .option("-y, --yes", "skip typing the slug")
  .action(run(deleteWorkspaceCommand));

async function renameWorkspaceCommand(slug: string, name: string[]): Promise<void> {
  const { universe: renamed } = await api<{ universe: { slug: string; name: string } }>("PATCH", `/universes/${encodeURIComponent(slug)}`, { name: name.join(" ") });
  console.log(`${renamed.slug} is now "${renamed.name}"`);
}

universe
  .command("rename <slug> <name...>")
  .description("rename a workspace you own (its slug stays)")
  .action(run(renameWorkspaceCommand));

workspace
  .command("rename <slug> <name...>")
  .description("rename a workspace you own (alias of universe rename)")
  .action(run(renameWorkspaceCommand));

// ---------------------------------------------------------------------------
// policy — rules every session of a workspace, or one session, runs under
// ---------------------------------------------------------------------------
const policy = program
  .command("policy")
  .description("policy rules: tool calls, spend caps, call counts, capabilities");

type PolicyScopeOptions = { session?: string; universe?: string };

async function policyScope(opts: PolicyScopeOptions): Promise<PolicyScope> {
  return opts.session ? { session: await resolveSessionRef(opts.session) } : { slug: await workspaceSlug(opts.universe) };
}

const scopeOptions = (command: Command) =>
  command
    .option("--session <ref>", "one session's rules instead of the workspace's")
    .option("--universe <slug>", "the workspace (default: the current one)");

scopeOptions(
  policy
    .command("list")
    .description("the workspace's rules, or one session's; --effective merges every layer")
    .option("--effective", "with --session: every rule the session runs under"),
).action(
  run(async (opts: PolicyScopeOptions & { effective?: boolean }) => {
    const { rules, note } = await listPolicies(await policyScope(opts), opts.effective);
    if (!rules.length) console.log("no policy rules");
    for (const rule of rules) console.log(renderPolicy(rule));
    if (note) console.log(note);
  }),
);

scopeOptions(
  policy
    .command("add")
    .description("add a rule (workspace owner, or the session's owner with --session)")
    .requiredOption("--name <name>", "what the rule is for")
    .requiredOption("--kind <kind>", "TOOL_CALL | SPEND_CAP | CALL_COUNT | CAPABILITY")
    .requiredOption(
      "--config <json>",
      'e.g. \'{"action":"deny","matcher":"Bash","commandPatterns":["rm -rf *"]}\', \'{"hardCapUsdMicros":5000000}\', ' +
        '\'{"limitPerSession":200}\', \'{"platform.orchestration":"deny"}\'',
    )
    .option("--position <n>", "evaluation order, lowest first (default 0)")
    .option("--disabled", "create it switched off"),
).action(
  run(async (opts: PolicyScopeOptions & PolicyRuleOptions) => {
    console.log(renderPolicy(await addPolicy(await policyScope(opts), opts)));
  }),
);

for (const [verb, enabled, description] of [
  ["enable", true, "switch a rule on"],
  ["disable", false, "switch a rule off (kept, so it can be switched on again)"],
] as const) {
  scopeOptions(policy.command(`${verb} <ruleId>`).description(description)).action(
    run(async (ruleId: string, opts: PolicyScopeOptions) => {
      console.log(renderPolicy(await setPolicyEnabled(await policyScope(opts), ruleId, enabled)));
    }),
  );
}

scopeOptions(policy.command("rm <ruleId>").description("delete a rule")).action(
  run(async (ruleId: string, opts: PolicyScopeOptions) => {
    await removePolicy(await policyScope(opts), ruleId);
    console.log(`Deleted ${ruleId}`);
  }),
);

// ---------------------------------------------------------------------------
// agent
// ---------------------------------------------------------------------------
const agent = program.command("agent").description("agent specs: create, inspect, talk (via the default session)");

agent
  .command("create")
  .description("create an agent spec — no runtime; `sky session create` starts one")
  .option("--type <type>", "hermes | claude_code | codex | openclaw | pi | dsh | kimi_code | opencode")
  .option("--llm <llm>", "model id (defaults per type)")
  .option(
    "--reasoning-effort <level>",
    `harness-native reasoning effort (default: the harness's own) — ${reasoningEffortDocLine()}`,
  )
  .option("--name <name>", "agent name")
  .option(
    "--capability <id>",
    "grant a built-in capability (repeatable; ids at /docs/capabilities; none by default)",
    (id: string, all: string[]) => [...all, id],
    [] as string[],
  )
  .option("-f, --file <path>", "create from an agent.toml")
  .action(
    run(
      async (opts: {
        type?: string;
        llm?: string;
        reasoningEffort?: string;
        name?: string;
        capability: string[];
        file?: string;
      }) => {
      const spec: ResolvedAgentSpec = opts.file
        ? specOnly(opts.file, readAgentFile(opts.file).spec)
        : {
            name: opts.name ?? "My agent",
            agentType: opts.type as ResolvedAgentSpec["agentType"],
            llm: opts.llm,
            reasoningEffort: opts.reasoningEffort as ResolvedAgentSpec["reasoningEffort"],
            displayName: opts.name,
            ...(opts.capability.length
              ? { capabilities: opts.capability as ResolvedAgentSpec["capabilities"] }
              : {}),
          };
      const { agent: created } = await api<{ agent: AgentSummary }>("POST", "/agents", spec);
      console.log(`Created ${created.id} (${created.agentType} · ${created.llm}) — spec only.`);
      console.log(
        created.capabilities.length
          ? `Capabilities: ${created.capabilities.join(", ")}`
          : "Capabilities: none (grant with --capability <id> or PATCH capabilities)",
      );
      console.log(`Start it:  sky session create ${created.id}`);
    }),
  );

agent.command("list").action(
  run(async () => {
    const { agents } = await api<{ agents: AgentSummary[] }>("GET", "/agents");
    if (!agents.length) {
      console.log("No agents yet. `sky launch` or `sky agent create` to get one.");
      return;
    }
    for (const a of agents) {
      const state = a.archived ? "archived" : `${a.sessionCount} session${a.sessionCount === 1 ? "" : "s"}`;
      console.log(
        `${a.id.padEnd(32)} ${a.displayName.padEnd(20)} ${a.agentType}/${a.llm} ${state}`,
      );
    }
  }),
);

agent
  .command("show <id>")
  .action(
    run(async (id: string) => {
      const { agent: a } = await api<{
        agent: AgentSummary & { prompt: string; capabilities: string[]; universe: string };
      }>("GET", `/agents/${encodeURIComponent(id)}`);
      console.log(`${a.id} — ${a.displayName}${a.archived ? " (archived)" : ""}`);
      console.log(`  type      ${a.agentType} · ${a.llm}`);
      if (a.reasoningEffort) console.log(`  effort    ${a.reasoningEffort}`);
      console.log(`  version   ${a.version}`);
      console.log(`  sessions  ${a.sessionCount}`);
      console.log(`  universe  ${a.universe}`);
      if (a.capabilities.length) console.log(`  caps      ${a.capabilities.join(", ")}`);
      if (a.prompt) console.log(`  prompt    ${a.prompt.split("\n")[0]?.slice(0, 80)}…`);
    }),
  );

agent
  .command("apply")
  .description("make an agent what a manifest file declares (apiVersion = \"agentsky/v1\"): creates it the first time and stamps its id, then writes only what changed; or create one from a plugin's agent template")
  .option("-f, --file <path>", "manifest file, e.g. one `sky agent export` wrote")
  .option("--template <ref>", "create from a plugin's agent template, bundle:<plugin>/<agent>[@<revision>] from `sky plugins templates`")
  .option("--name <name>", "with --template: the new agent's name")
  .option("--dry-run", "show what would change and write nothing")
  .action(
    run(async (opts: { file?: string; template?: string; name?: string; dryRun?: boolean }) => {
      type Created = { agent: AgentSummary & { template: { plugin_id: string; name: string; revision: string } | null }; changes: ManifestChange[] };
      if (opts.template) {
        if (opts.file || opts.dryRun) throw new Error("--template creates a new agent from the template; leave out -f and --dry-run");
        const created = await api<Created>("POST", `/agents/manifest?template=${encodeURIComponent(opts.template)}`, opts.name ? { name: opts.name } : {});
        const source = created.agent.template;
        console.log(`Created ${created.agent.id} from ${source ? `${source.plugin_id}/${source.name}@${source.revision}` : opts.template}`);
        console.log(`  Edit it like any agent: sky agent export ${created.agent.id} -o agent.toml, then sky agent apply -f agent.toml`);
        return;
      }
      if (!opts.file) throw new Error("pass -f <manifest file>, or --template <ref>");
      const path = resolve(opts.file);
      const { id, manifest } = readManifestFile(path);
      type Applied = { agent: AgentSummary; changes: ManifestChange[]; applied: boolean; version: number };
      try {
        if (!id) {
          if (opts.dryRun) {
            console.log(`No agent id in ${opts.file}: sky agent apply would create a new agent.`);
            return;
          }
          const created = await api<Applied>("POST", "/agents/manifest", manifest);
          stampManifestId(path, created.agent.id);
          for (const line of applyReport(created.agent.id, true, created.changes, true)) console.log(line);
          return;
        }
        const query = opts.dryRun ? "?dry_run=true" : "";
        const result = await api<Applied>("PUT", `/agents/${encodeURIComponent(id)}/manifest${query}`, manifest);
        for (const line of applyReport(id, false, result.changes, result.applied, result.version)) console.log(line);
      } catch (error) {
        const issues = error instanceof ApiError && Array.isArray(error.details.issues) ? (error.details.issues as { field: string; message: string }[]) : [];
        if (!issues.length) throw error;
        throw new Error(refusalLines(opts.file!, readFileSync(path, "utf8"), issues).join("\n"));
      }
    }),
  );

agent
  .command("export <id>")
  .description("write an agent as a manifest file that `sky agent apply` reads back unchanged")
  .option("-o, --output <path>", "file to write; omitted prints it")
  .action(
    run(async (id: string, opts: { output?: string }) => {
      const { manifest, version } = await api<{ manifest: Record<string, unknown>; version: number }>("GET", `/agents/${encodeURIComponent(id)}/manifest`);
      const text = manifestToToml(id, manifest);
      if (!opts.output) {
        process.stdout.write(text);
        return;
      }
      writeFileSync(resolve(opts.output), text);
      console.log(`Wrote ${opts.output} (version ${version}) — change it and run \`sky agent apply -f ${opts.output}\`.`);
    }),
  );

agent
  .command("record")
  .description("how each harness and model did, as the session record tells it: sessions, decisions people recorded, spend")
  .option("--since <date>", "ISO 8601 start (default: 30 days before --until)")
  .option("--until <date>", "ISO 8601 end (default: now)")
  .option("--json", "print the record as JSON")
  .action(
    run(async (opts: { since?: string; until?: string; json?: boolean }) => {
      const record = await readAgentRecord(opts);
      if (opts.json) {
        console.log(JSON.stringify(record, null, 2));
        return;
      }
      console.log(`${record.since.slice(0, 10)} – ${record.until.slice(0, 10)}`);
      if (!record.agents.length) console.log("no sessions in this window");
      for (const row of record.agents) console.log(renderAgentRecord(row));
    }),
  );

agent
  .command("archive <id>")
  .description("retire the spec — read-only, running sessions unaffected (admin scope)")
  .action(
    run(async (id: string) => {
      await api("POST", `/agents/${encodeURIComponent(id)}/archive`);
      console.log(`Archived ${id} — sessions keep running; new sessions are rejected.`);
    }),
  );

agent
  .command("destroy <id>")
  .description("delete the spec with no live sessions, or archive to preserve deleted session history (admin scope)")
  .action(
    run(async (id: string) => {
      const result = await api<{ ok: true; outcome: "deleted" | "archived" }>("DELETE", `/agents/${encodeURIComponent(id)}`);
      if (result.outcome === "deleted") console.log(`Deleted ${id}`);
      else if (result.outcome === "archived") console.log(`Archived ${id} — deleted session history is preserved.`);
      else throw new Error("The server did not report whether the agent was deleted or archived.");
    }),
  );

// The everyday sugar: agent-level conversation verbs act on the default session.
agent
  .command("message <id> [text]")
  .description("send one message to the default session and stream the turn until idle")
  .option("--detach", "don't follow the stream; exit once the message is accepted")
  .option("--file <path...>", "attach local files (uploaded first, sent as document blocks); a file_… id attaches that stored file")
  .option("--file-id <id...>", "attach files already uploaded (`sky files upload`), by id, without uploading again")
  .option("--image <path...>", "attach local images (uploaded first, sent as image blocks)")
  .option("--system <text>", "per-turn system text sent alongside the message")
  .option("--plan", "plan mode: the agent inspects and answers with a plan, then waits for you to choose to implement it")
  .option("--build", "build mode for this turn, overriding a session left in plan mode")
  .action(
    run(async (id: string, text: string | undefined, opts: SendOptions) =>
      sendAndFollow(await resolveSessionRef(id), text ?? "", opts),
    ),
  );

agent
  .command("chat <id>")
  .description("interactive REPL with the default session")
  .option("--system <text>", "per-turn system text sent with the first message")
  .action(run(async (id: string, opts: { system?: string }) => chatLoop(await resolveSessionRef(id), opts)));

// ---------------------------------------------------------------------------
// session — the pod-backed runtime of one agent spec
// ---------------------------------------------------------------------------
const session = program.command("session").description("sessions: the running instances of an agent");

session
  .command("remind <session> <request>")
  .description("send the person a waiting connect request is for a fresh private link (it never comes to you)")
  .action(
    run(async (sessionId: string, requestId: string) => {
      const result = await api<{ sent_to: string; app: string; chats: number }>("POST", `/sessions/${encodeURIComponent(sessionId)}/questions/${encodeURIComponent(requestId)}/remind`);
      console.log(result.chats
        ? `Sent ${result.sent_to} a fresh link to connect ${result.app}, in ${result.chats} of their chats`
        : `${result.sent_to} has no chat bound to this session to receive a link; they can connect ${result.app} from the session`);
    }),
  );

type ResourceCheckout = { type: "branch"; name: string } | { type: "commit"; sha: string };

type SessionResource =
  | { type: "file"; id: string; file_id: string; mount_path: string }
  | { type: "github_repository"; id: string; url: string; mount_path: string; checkout?: ResourceCheckout };

type ResourceParam =
  | { type: "file"; file_id: string; mount_path?: string }
  | { type: "github_repository"; url: string; checkout?: ResourceCheckout; authorization_token?: string };

type CreateResourceOptions = { file?: string[]; repo?: string[]; repoToken?: string };

/** `path[:/mount]` — a local file uploaded first, mounted read-only in the
 *  working directory at `/workspace<mount>` (default `/workspace/<file id>`). */
async function fileResource(spec: string): Promise<ResourceParam> {
  const at = spec.lastIndexOf(":/");
  const path = at > 0 ? spec.slice(0, at) : spec;
  const mount = at > 0 ? spec.slice(at + 1) : undefined;
  const file = await uploadLocalFile(path);
  console.error(`uploaded ${file.filename} → ${file.id}`);
  return { type: "file", file_id: file.id, ...(mount ? { mount_path: mount } : {}) };
}

/** `https://github.com/{owner}/{repo}[@branch|@sha]` — cloned by the pod
 *  into `/workspace/<repo>`; the token rides the platform's egress rule,
 *  never the sandbox. */
function repoResource(spec: string, token?: string): ResourceParam {
  const at = spec.lastIndexOf("@");
  const url = at > "https://".length ? spec.slice(0, at) : spec;
  const ref = at > "https://".length ? spec.slice(at + 1) : "";
  const checkout: ResourceCheckout | undefined = ref
    ? /^[0-9a-f]{7,64}$/.test(ref)
      ? { type: "commit", sha: ref }
      : { type: "branch", name: ref }
    : undefined;
  return { type: "github_repository", url, ...(checkout ? { checkout } : {}), ...(token ? { authorization_token: token } : {}) };
}

async function resourceParams(opts: CreateResourceOptions): Promise<ResourceParam[]> {
  const files = await Promise.all((opts.file ?? []).map(fileResource));
  return [...files, ...(opts.repo ?? []).map((spec) => repoResource(spec, opts.repoToken))];
}

function renderResource(r: SessionResource): string {
  if (r.type === "file") return `${r.id}  file  ${r.mount_path}  ${r.file_id}`;
  const ref = r.checkout ? `@${r.checkout.type === "branch" ? r.checkout.name : r.checkout.sha}` : "";
  return `${r.id}  repo  ${r.mount_path}  ${r.url}${ref}`;
}

session
  .command("create <agent>")
  .description("create a session (starts provisioning by default)")
  .option("--title <title>", "session title")
  .option("--message <text>", "start the first turn immediately, provisioning even with --deferred")
  .option("--deferred", "leave the session idle without a pod until its first turn")
  .option("--vcpus <n>", "machine vCPUs: 1, 2, 4 or 8 (default 2)")
  .option("--memory <mb>", "machine memory in MB, 256MB steps (default 4096)")
  .option("--file <path...>", "mount local files read-only in the working directory: path[:/mount] (uploaded first)")
  .option("--repo <url...>", "clone GitHub repositories into the working directory: https://github.com/{owner}/{repo}[@branch|@sha]")
  .option("--repo-token <token>", "token for the --repo clones; compiled into the sandbox's egress policy, never sent to it")
  .option("--json", "print the created session as JSON")
  .option("--no-defaults", "attach only what this command names: no workspace default environment, vault, files, skills or memory")
  .option("--budget-cents <cents>", "the most the session may spend, in whole US cents")
  .action(
    run(
      async (
        agentRef: string,
        opts: { title?: string; message?: string; vcpus?: string; memory?: string; deferred?: boolean; json?: boolean; defaults?: boolean; budgetCents?: string } & CreateResourceOptions,
      ) => {
        const resources = await resourceParams(opts);
        const { session: created } = await api<{ session: SessionSummary }>("POST", "/sessions", {
          agent: agentRef,
          ...(opts.title ? { title: opts.title } : {}),
          ...(opts.vcpus !== undefined ? { vcpus: Number(opts.vcpus) } : {}),
          ...(opts.memory !== undefined ? { memoryMb: Number(opts.memory) } : {}),
          ...(opts.deferred ? { provision: "deferred" } : {}),
          ...(opts.defaults === false ? { defaults: "none" } : {}),
          ...(opts.budgetCents ? { budget: { type: "limit", max_list_cost: { amount: opts.budgetCents, currency: "USD" } } } : {}),
          ...(resources.length ? { resources } : {}),
          ...(opts.message
            ? { initial_events: [{ type: "user.message", content: [{ type: "text", text: opts.message }] }] }
            : {}),
        });
        if (opts.json) {
          console.log(JSON.stringify(created));
          return;
        }
        console.log(`Created ${created.id} (${created.agentId ?? "-"} · ${created.status})${created.default ? " [default]" : ""}`);
        printModelBilling(created);
        for (const r of created.resources ?? []) console.log(`  ${renderResource(r)}`);
        console.log(`  sky session message ${created.id} "hello"`);
      },
    ),
  );

session
  .command("list [agent]")
  .option("--limit <n>", "how many of the newest sessions to list (1-500)", "100")
  .option("--cursor <cursor>", "continue from the cursor a previous page printed")
  .action(
    run(async (agentRef?: string, opts: { limit?: string; cursor?: string } = {}) => {
      const params = new URLSearchParams();
      if (agentRef) params.set("agent", agentRef);
      if (opts.limit) params.set("limit", opts.limit);
      if (opts.cursor) params.set("cursor", opts.cursor);
      const { sessions, next_cursor } = await api<{ sessions: SessionSummary[]; next_cursor?: string | null }>("GET", `/sessions?${params}`);
      if (!sessions.length) {
        console.log(opts.cursor ? "No more sessions." : "No sessions. `sky session create <agent>` to start one.");
        return;
      }
      for (const s of sessions) {
        console.log(
          `${s.id.padEnd(24)} ${(s.agentId ?? "-").padEnd(20)} ${(s.title ?? "").padEnd(16)} ${s.status}${s.default ? " *" : ""}`,
        );
      }
      if (next_cursor) console.log(`  more: sky session list${agentRef ? ` ${agentRef}` : ""} --cursor ${next_cursor}`);
    }),
  );

session
  .command("show <id>")
  .action(
    run(async (id: string) => {
      const { session: s } = await api<{ session: SessionSummary }>(
        "GET",
        `/sessions/${encodeURIComponent(id)}`,
      );
      console.log(`${s.id}${s.default ? " [default]" : ""}`);
      console.log(`  agent   ${s.agentId ?? "-"}`);
      console.log(`  title   ${s.title ?? "-"}`);
      console.log(`  status  ${s.status}`);
      console.log(`  model   ${s.agentType} · ${s.llm}`);
      if (s.executor) console.log(`  runs    ${s.executor.kind}${s.executor.movedTo ? ` → ${s.executor.movedTo}` : ""}`);
    }),
  );

function failWithInterruptHint(error: unknown, id: string): never {
  if (error instanceof ApiError && error.code === "session_running") {
    console.error(
      `sky: session is running — \`sky session interrupt ${id}\`, wait for idle, then retry`,
    );
    process.exit(1);
  }
  throw error;
}

session
  .command("archive <id>")
  .description("irreversibly archive: no new messages, pod torn down, history stays readable")
  .action(
    run(async (id: string) => {
      await api("POST", `/sessions/${encodeURIComponent(id)}/archive`).catch((error) =>
        failWithInterruptHint(error, id),
      );
      console.log(`Archived ${id} — terminated; history stays readable. This is irreversible.`);
    }),
  );

session
  .command("delete <id>")
  .description("permanently delete the session, its events, and its sandbox")
  .action(
    run(async (id: string) => {
      await api("DELETE", `/sessions/${encodeURIComponent(id)}`).catch((error) =>
        failWithInterruptHint(error, id),
      );
      console.log(`Deleted ${id}`);
    }),
  );

session
  .command("message <ref> [text]")
  .description("send one message (session id, or agent id = its default session)")
  .option("--detach", "don't follow the stream; exit once the message is accepted")
  .option("--file <path...>", "attach local files (uploaded first, sent as document blocks); a file_… id attaches that stored file")
  .option("--file-id <id...>", "attach files already uploaded (`sky files upload`), by id, without uploading again")
  .option("--image <path...>", "attach local images (uploaded first, sent as image blocks)")
  .option("--system <text>", "per-turn system text sent alongside the message")
  .option("--plan", "plan mode: the agent inspects and answers with a plan, then waits for you to choose to implement it")
  .option("--build", "build mode for this turn, overriding a session left in plan mode")
  .option("--run <id>", "send to one Agent's run in the session (run_…, from `sky session overview` or `sky api GET /runs?session_id=…`) instead of the session's own turn")
  .action(
    run(async (ref: string, text: string | undefined, opts: SendOptions) =>
      sendAndFollow(await resolveSessionRef(ref), text ?? "", opts),
    ),
  );

session
  .command("chat <ref>")
  .description("interactive REPL over the standing stream")
  .option("--system <text>", "per-turn system text sent with the first message")
  .action(run(async (ref: string, opts: { system?: string }) => chatLoop(await resolveSessionRef(ref), opts)));

session
  .command("interrupt <ref>")
  .description("abort the in-flight turn: your own run, one named run (--run), or every run (--all)")
  .option("--run <id>", "stop this run of the session (several people's agents can run at once)")
  .option("--all", "stop every active run in the session (session owner and workspace owners/admins only)")
  .action(
    run(async (ref: string, opts: { run?: string; all?: boolean }) => {
      if (opts.run && opts.all) throw new Error("pass --run <id> or --all, not both");
      const id = await resolveSessionRef(ref);
      const res = await api<{ status: string; run_id?: string; runs?: { run_id: string }[]; placement?: { machine?: string } }>(
        "POST",
        `/sessions/${encodeURIComponent(id)}/interrupt`,
        interruptBody(opts),
      );
      console.log(interruptLine(res));
    }),
  );

session
  .command("read <ref>")
  .description("what the agent has said since the last message it was sent")
  .option("--wait", "wait until the agent finishes its turn")
  .option("--timeout <seconds>", "how long --wait waits (default 600)")
  .option("--json", "print { finished, messages, errors } as JSON")
  .action(
    run(async (ref: string, opts: { wait?: boolean; timeout?: string; json?: boolean }) => {
      const reading = await readTurn(await resolveSessionRef(ref), {
        wait: opts.wait,
        ...(opts.timeout !== undefined ? { timeoutSeconds: Number(opts.timeout) } : {}),
      });
      if (opts.json) {
        console.log(JSON.stringify(reading));
        return;
      }
      for (const message of reading.messages) console.log(message);
      for (const error of reading.errors) console.error(`error: ${error}`);
      if (!reading.finished) console.error("The agent is still working. Run this again to read more.");
    }),
  );

session
  .command("share <ref>")
  .description("print the session's share link, turning sharing on; --view makes it read-only, --off turns it off")
  .option("--view", "a view-only link: holders read the conversation")
  .option("--browser-visible", "explicitly include the live browser, view only; rotates an older text-only link")
  .option("--rotate", "replace the link; the old one stops working")
  .option("--off", "turn sharing off; the link stops working at once")
  .action(
    run(async (ref: string, opts: { view?: boolean; rotate?: boolean; off?: boolean; browserVisible?: boolean }) => {
      const id = await resolveSessionRef(ref);
      const path = `/sessions/${encodeURIComponent(id)}/share`;
      if (opts.off) {
        await api("DELETE", path);
        console.log(`Sharing is off for ${id}`);
        return;
      }
      const link = await api<{ token: string | null; access?: string; shareUrl?: string }>("POST", path, {
        ...(opts.rotate ? { rotate: true } : { access: opts.view ? "view" : "prompt" }),
        ...(opts.browserVisible ? { browser_visible: true } : {}),
      });
      if (link.shareUrl) console.log(link.shareUrl);
      else console.log(`view-only token: ${link.token} — read with GET /links/${link.token}/events`);
    }),
  );

type SessionPersonRow = { user_id: string; name: string | null; email: string | null };
const personLine = (person: SessionPersonRow) => [person.user_id, person.name?.trim() || person.email?.split("@")[0] || "-", person.email ?? ""].join("\t");

session
  .command("people <ref>")
  .description("everyone who may send the session turns (the people @ can name and it can be assigned to), and who has it open now")
  .option("--json", "print the API's answers as JSON")
  .action(
    run(async (ref: string, opts: { json?: boolean }) => {
      const id = encodeURIComponent(await resolveSessionRef(ref));
      const [people, present, assigned] = await Promise.all([
        api<{ people: SessionPersonRow[] }>("GET", `/sessions/${id}/people`),
        api<{ people: SessionPersonRow[] }>("GET", `/sessions/${id}/presence`),
        api<{ assignee: SessionPersonRow | null }>("GET", `/sessions/${id}/assign`),
      ]);
      if (opts.json) {
        console.log(JSON.stringify({ people: people.people, present: present.people, assignee: assigned.assignee }, null, 2));
        return;
      }
      const here = new Set(present.people.map((person) => person.user_id));
      for (const person of people.people) {
        const marks = [here.has(person.user_id) ? "here" : "", assigned.assignee?.user_id === person.user_id ? "assigned" : ""].filter(Boolean).join(",");
        console.log(`${personLine(person)}${marks ? `\t${marks}` : ""}`);
      }
    }),
  );

session
  .command("assign <ref> [userId]")
  .description("assign the session to one of its people (a user id from `sky session people`): they see it waiting on them and are notified; --clear unassigns it")
  .option("--clear", "clear the assignment")
  .action(
    run(async (ref: string, userId: string | undefined, opts: { clear?: boolean }) => {
      if (Boolean(userId) === Boolean(opts.clear)) throw new Error("pass a user id, or --clear");
      const id = await resolveSessionRef(ref);
      const { assignee } = await api<{ assignee: SessionPersonRow | null }>("PUT", `/sessions/${encodeURIComponent(id)}/assign`, { user_id: opts.clear ? null : userId });
      console.log(assignee ? `Assigned ${id} to ${personLine(assignee).split("\t")[1]}` : `${id} is not assigned to anyone`);
    }),
  );

session
  .command("usage <ref>")
  .description("session charges and authenticated native usage measurements")
  .option("--limit <n>", "entries to list (default 20)")
  .option("--json", "print the API's answer as JSON")
  .action(
    run(async (ref: string, opts: { limit?: string; json?: boolean }) => {
      const id = await resolveSessionRef(ref);
      const usage = await api<{
        totals: { billedCostUsd: number; inputTokens: number; outputTokens: number; turns: number };
        entries: { kind: string; at: string; model: string | null; billedCostUsd: number }[];
        budget: unknown;
      }>("GET", `/sessions/${encodeURIComponent(id)}/usage?limit=${encodeURIComponent(opts.limit ?? "20")}`);
      if (opts.json) {
        console.log(JSON.stringify(usage, null, 2));
        return;
      }
      const t = usage.totals;
      console.log(`${id}: $${t.billedCostUsd.toFixed(4)} billed, ${t.turns} model usage records, ${t.inputTokens} in / ${t.outputTokens} out tokens`);
      for (const entry of usage.entries) {
        console.log(`  ${entry.at}  ${entry.kind.padEnd(16)} ${(entry.model ?? "").padEnd(24)} $${entry.billedCostUsd.toFixed(4)}`);
      }
    }),
  );

// session resources — files and GitHub repositories mounted into the
// working directory. Repositories are attached at create and stay for the
// session's lifetime; files can be added and removed while it runs.
const sessionResources = session
  .command("resources")
  .description("files and GitHub repositories mounted into a session's working directory");

const resourcesPath = (id: string) => `/sessions/${encodeURIComponent(id)}/resources`;

sessionResources
  .command("list <ref>")
  .description("the session's resources, oldest first")
  .action(
    run(async (ref: string) => {
      const id = await resolveSessionRef(ref);
      const { data } = await api<{ data: SessionResource[] }>("GET", resourcesPath(id));
      if (!data.length) {
        console.log("No resources. `sky session resources add <session> <path>` mounts a file.");
        return;
      }
      for (const r of data) console.log(renderResource(r));
    }),
  );

sessionResources
  .command("get <ref> <rid>")
  .description("one resource, as JSON")
  .action(
    run(async (ref: string, rid: string) => {
      const id = await resolveSessionRef(ref);
      console.log(JSON.stringify(await api("GET", `${resourcesPath(id)}/${encodeURIComponent(rid)}`), null, 2));
    }),
  );

sessionResources
  .command("add <ref> <path>")
  .description("upload a local file and mount it read-only: path[:/mount] — on disk before the next turn")
  .action(
    run(async (ref: string, spec: string) => {
      const id = await resolveSessionRef(ref);
      const added = await api<SessionResource>("POST", resourcesPath(id), await fileResource(spec));
      console.log(renderResource(added));
    }),
  );

sessionResources
  .command("rm <ref> <rid>")
  .description("remove a mounted file (repositories stay for the session's lifetime)")
  .action(
    run(async (ref: string, rid: string) => {
      const id = await resolveSessionRef(ref);
      const gone = await api<{ id: string }>("DELETE", `${resourcesPath(id)}/${encodeURIComponent(rid)}`);
      console.log(`Removed ${gone.id}`);
    }),
  );

sessionResources
  .command("rotate <ref> <rid> <token>")
  .description("replace a repository's token; the sandbox's egress policy is updated in place")
  .action(
    run(async (ref: string, rid: string, token: string) => {
      const id = await resolveSessionRef(ref);
      const updated = await api<SessionResource>("POST", `${resourcesPath(id)}/${encodeURIComponent(rid)}`, {
        authorization_token: token,
      });
      console.log(`Rotated ${updated.id}`);
    }),
  );

/** `?run_id=` for a command given --run: one of your own executions' pod instead of the session's. */
const runQuery = (opts: { run?: string }) => (opts.run ? `?run_id=${encodeURIComponent(opts.run)}` : "");

// session ports — local servers the agent runs inside the pod, each exposed
// on an origin of its own. A private port admits one browser per entry link;
// a public port admits anyone with the address.
type SessionPort = { port: number; id: string; url: string; visibility: "private" | "public"; created_at: string };

const sessionPorts = session
  .command("ports")
  .description("local servers in the session's pod, each exposed on an origin of its own");

const portsPath = (id: string) => `/sessions/${encodeURIComponent(id)}/ports`;

function renderPort(p: SessionPort): string {
  return `${String(p.port).padEnd(5)}  ${p.visibility.padEnd(7)}  ${p.url}`;
}

sessionPorts
  .command("list <ref>")
  .description("the session's exposed ports, oldest first")
  .option("--run <run>", "one of your own executions in the session: its own pod's ports")
  .action(
    run(async (ref: string, opts: { run?: string }) => {
      const id = await resolveSessionRef(ref);
      const { ports } = await api<{ ports: SessionPort[] }>("GET", `${portsPath(id)}${runQuery(opts)}`);
      if (!ports.length) {
        console.log("No exposed ports. `sky session ports expose <session> <port>` exposes one.");
        return;
      }
      for (const p of ports) console.log(renderPort(p));
    }),
  );

sessionPorts
  .command("expose <ref> <port>")
  .description("expose a port the agent's local server listens on; prints its address")
  .option("--run <run>", "one of your own executions in the session: its own pod's ports")
  .option("--public", "anyone with the address may open it; without it the port is private (only entry links admit a browser), and an already public port is made private again")
  .action(
    run(async (ref: string, port: string, opts: { public?: boolean; run?: string }) => {
      const id = await resolveSessionRef(ref);
      const exposed = await api<SessionPort>("PUT", `${portsPath(id)}/${encodeURIComponent(port)}${runQuery(opts)}`, { visibility: opts.public ? "public" : "private" });
      console.log(renderPort(exposed));
    }),
  );

sessionPorts
  .command("open <ref> <port>")
  .description("print an entry link for an exposed port — single-use and good for a minute on a private port")
  .option("--run <run>", "one of your own executions in the session: its own pod's ports")
  .action(
    run(async (ref: string, port: string, opts: { run?: string }) => {
      const id = await resolveSessionRef(ref);
      const grant = await api<{ url: string; expires_at: string | null }>("POST", `${portsPath(id)}/${encodeURIComponent(port)}/grants${runQuery(opts)}`, {});
      console.log(grant.url);
    }),
  );

sessionPorts
  .command("revoke <ref> <port>")
  .description("stop exposing a port; its address answers 404 from then on")
  .option("--run <run>", "one of your own executions in the session: its own pod's ports")
  .action(
    run(async (ref: string, port: string, opts: { run?: string }) => {
      const id = await resolveSessionRef(ref);
      await api<void>("DELETE", `${portsPath(id)}/${encodeURIComponent(port)}${runQuery(opts)}`);
      console.log(`Revoked port ${port}`);
    }),
  );

session
  .command("access <ref>")
  .description("who may use the session; --private/--members, --add-viewer/--remove-viewer and --share-logins change it (owner)")
  .option("--private", "only you can use it")
  .option("--members", "every member of its workspace can read and prompt it")
  .option("--add-viewer <email...>", "people who may read its messages from any workspace")
  .option("--browser-visible", "include the live browser for the addresses added in this change, view only")
  .option("--remove-viewer <email...>", "take viewers off")
  .option("--share-logins [site...]", "everyone who may send turns here acts as you with your saved logins: these sites, or every site except Google")
  .option("--no-share-logins", "stop sharing your logins here and restart the session's computer")
  .action(
    run(async (ref: string, opts: { private?: boolean; members?: boolean; addViewer?: string[]; removeViewer?: string[]; browserVisible?: boolean; shareLogins?: boolean | string[] }) => {
      const id = await resolveSessionRef(ref);
      const patch = workspaceLib.accessPatch(opts);
      const path = `/sessions/${encodeURIComponent(id)}/access`;
      const access = await api<workspaceLib.SessionAccess>(Object.keys(patch).length ? "PATCH" : "GET", path, Object.keys(patch).length ? patch : undefined);
      for (const line of workspaceLib.renderAccess(access)) console.log(line);
    }),
  );

session
  .command("shared")
  .description("sessions other people shared with you to read, newest first")
  .option("--limit <n>", "at most this many (1–100, default 50)")
  .action(
    run(async (opts: { limit?: string }) => {
      const { sessions } = await api<{
        sessions: { id: string; title: string | null; agent_type: string; owner: { name: string | null; email: string | null }; shared_at: string }[];
      }>("GET", `/shared-sessions${opts.limit ? `?limit=${encodeURIComponent(opts.limit)}` : ""}`);
      if (!sessions.length) console.log("nobody has shared a session with you");
      for (const s of sessions) console.log(`${s.id}  ${s.agent_type.padEnd(12)} ${s.title ?? "(untitled)"}  from ${s.owner.name ?? s.owner.email ?? "unknown"}  ${s.shared_at.slice(0, 10)}`);
    }),
  );

session
  .command("model <ref> [model]")
  .description("show the session's model and thinking level, or switch them; the next turn uses the new ones")
  .option("--thinking <level>", "thinking level for the next turns; \"default\" returns to the agent's own")
  .action(
    run(async (ref: string, model: string | undefined, opts: { thinking?: string }) => {
      const id = await resolveSessionRef(ref);
      const change = workspaceLib.engineChange(model, opts.thinking);
      const { session: s } = change
        ? await api<{ session: { llm: string; reasoningEffort: string | null } }>("PATCH", `/sessions/${encodeURIComponent(id)}`, change)
        : await api<{ session: { llm: string; reasoningEffort: string | null } }>("GET", `/sessions/${encodeURIComponent(id)}`);
      console.log(`${id}: ${s.llm}${s.reasoningEffort ? ` · thinking ${s.reasoningEffort}` : ""}${change ? "  (from the next turn)" : ""}`);
    }),
  );

session
  .command("permission <ref> [mode]")
  .description("show a cloud chat's permission mode, or set it: ask (each tool call waits for your approval) or allow (allow all); the owner only")
  .action(
    run(async (ref: string, mode: string | undefined) => {
      if (mode !== undefined && mode !== "ask" && mode !== "allow") throw new Error("mode must be ask or allow");
      const id = await resolveSessionRef(ref);
      const path = `/sessions/${encodeURIComponent(id)}`;
      if (mode) await api("PATCH", path, { metadata: { permission_mode: mode } });
      const { session: s } = await api<{ session: { permission_mode: { mode: string; effective: string; available: boolean } } }>("GET", `${path}?include=permission_mode`);
      const shown = s.permission_mode;
      const stricter = shown.mode === "allow" && shown.effective === "always_ask" ? "  (the agent's own setting asks)" : "";
      console.log(`${id}: ${shown.mode === "ask" ? "ask" : "allow all"}${stricter}${shown.available ? "" : "  (ask is not available on this chat)"}`);
    }),
  );

session
  .command("handoff <ref> <targetAgent> <message>")
  .description("switch the agent (id or catalog handle) and engine that take the session's next turn, in the same session; <message> is that turn")
  .option("--model <id>", "the model the agent runs")
  .option("--thinking <level>", "its thinking level, or default")
  .action(
    run(async (ref: string, targetAgent: string, message: string, opts: { model?: string; thinking?: string }) => {
      const id = await resolveSessionRef(ref);
      const done = await workspaceLib.handoff(id, targetAgent, message, { model: opts.model, thinking: opts.thinking });
      console.log(`${done.target_session ?? id}  (${done.resolved_mode === "native_fork" ? "same engine, native conversation continued" : "new engine, from a written summary"})`);
    }),
  );

session
  .command("fork <ref> <targetAgent>")
  .description("fork the session into a new one on another agent (agent id or catalog handle); prints the new session, the original stays as it is")
  .option("--from-message <id>", "copy the conversation up to and including this reply only")
  .option("--model <id>", "the model the new session runs")
  .option("--thinking <level>", "the new session's thinking level, or default")
  .option("--no-wait", "return once the fork is accepted")
  .action(
    run(async (ref: string, targetAgent: string, opts: { fromMessage?: string; model?: string; thinking?: string; wait?: boolean }) => {
      const id = await resolveSessionRef(ref);
      const done = await workspaceLib.fork(id, targetAgent, {
        fromMessage: opts.fromMessage, model: opts.model, thinking: opts.thinking,
        wait: opts.wait !== false,
        onStatus: (h) => console.error(`${h.id}: ${h.status}`),
      });
      if (done.status === "failed" || done.status === "cancelled") throw new ApiError(422, done.error?.code ?? "fork_failed", done.error?.message ?? "the fork failed");
      console.log(done.target_session ? `${done.target_session}  (${done.resolved_mode === "native_fork" ? "native copy of the conversation" : "from a written summary"})` : `${done.id}: ${done.status}`);
    }),
  );

session
  .command("continue-here <ref>")
  .description("move an idle Claude Code or Codex session you own onto this computer and print how to resume it; the cloud session then takes no more turns until `session return-to-cloud`")
  .option("--dir <folder>", "where the session's workspace goes", ".")
  .action(
    run(async (ref: string, opts: { dir: string }) => {
      const id = await resolveSessionRef(ref);
      const moved = await workspaceLib.continueHere(id, opts.dir, { onStatus: (h) => console.error(`${h.id}: ${h.status}`) });
      if (!moved.workspaceCarried) console.error("The workspace was not copied with this move; copy what you need with sky session workspace ls and cat.");
      console.log(moved.resume);
    }),
  );

session
  .command("return-to-cloud <ref>")
  .description("bring a session continued on a computer back to the cloud; anything done on the computer since stays there")
  .action(
    run(async (ref: string) => {
      const id = await resolveSessionRef(ref);
      await api("POST", `/sessions/${encodeURIComponent(id)}/return-to-cloud`);
      console.log(`${id} is back in the cloud`);
    }),
  );

session
  .command("cloud-copy <ref>")
  .description("what is kept in the cloud for a chat synced from your own computer: its working folder and native session")
  .option("--json", "print the raw answer")
  .action(
    run(async (ref: string, opts: { json?: boolean }) => {
      const id = await resolveSessionRef(ref);
      const read = async <T>(path: string): Promise<T | null> => {
        try {
          return await api<T>("GET", `/sessions/${encodeURIComponent(id)}/mirror/${path}`);
        } catch (error) {
          if (error instanceof ApiError && error.status === 404) return null;
          throw error;
        }
      };
      const folder = await read<{ name: string; files: number; size_bytes: number; staged_at: string }>("environment");
      const native = await read<{ harness: string; harness_version: string | null; size_bytes: number; staged_at: string }>("checkpoint");
      if (opts.json) {
        console.log(JSON.stringify({ folder, session: native }, null, 2));
        return;
      }
      console.log(folder
        ? `folder   ${folder.name}: ${folder.files} files, ${folder.size_bytes} bytes, stored ${folder.staged_at}; restored at /workspace/${folder.name}`
        : "folder   none stored");
      console.log(native
        ? `session  ${native.harness}${native.harness_version ? ` ${native.harness_version}` : ""}: ${native.size_bytes} bytes, stored ${native.staged_at}; resumed exactly on the same agent`
        : "session  none stored");
    }),
  );

// session workspace — the files the agent works on in its pod
const sessionWorkspace = session
  .command("workspace")
  .description("the session's workspace: list and read files, see changes, take a patch, copy a folder in");

sessionWorkspace
  .command("ls <ref> [path]")
  .description("list a directory (default: the workspace root)")
  .option("--hidden", "include dotfiles")
  .action(
    run(async (ref: string, path: string | undefined, opts: { hidden?: boolean }) => {
      const listing = await workspaceLib.listFiles(await resolveSessionRef(ref), path, Boolean(opts.hidden));
      for (const e of listing.entries) console.log(workspaceLib.entryLine(e));
      if (listing.truncated) console.error(`(only the first ${listing.entries.length} entries)`);
    }),
  );

sessionWorkspace
  .command("search <ref> [query]")
  .description("find files and folders by part of their name or path (hidden and dependency folders skipped; never wakes it)")
  .option("--limit <n>", "most matches to print (1-50, default 50)")
  .option("--json", "print the whole answer as JSON")
  .action(
    run(async (ref: string, query: string | undefined, opts: { limit?: string; json?: boolean }) => {
      const params = new URLSearchParams({ q: query ?? "", ...(opts.limit ? { limit: opts.limit } : {}) });
      const sessionId = encodeURIComponent(await resolveSessionRef(ref));
      const answer = await api<{ matches: { path: string; type: "file" | "directory" }[]; truncated: boolean }>("GET", `/sessions/${sessionId}/workspace/search?${params}`);
      if (opts.json) { console.log(JSON.stringify(answer, null, 2)); return; }
      for (const match of answer.matches) console.log(match.type === "directory" ? `${match.path}/` : match.path);
      if (answer.truncated) console.error("(more matched; narrow the query)");
    }),
  );

sessionWorkspace
  .command("cat <ref> <path>")
  .description("print a file (up to 1 MB), or save it with --out")
  .option("--out <file>", "write it to this local file")
  .action(
    run(async (ref: string, path: string, opts: { out?: string }) => {
      const bytes = await workspaceLib.readFile(await resolveSessionRef(ref), path);
      if (opts.out) {
        writeFileSync(opts.out, bytes);
        console.error(`saved ${bytes.length} bytes to ${opts.out}`);
      } else process.stdout.write(bytes);
    }),
  );

sessionWorkspace
  .command("changes <ref>")
  .description("git status and diff summary of each repository in the workspace")
  .action(
    run(async (ref: string) => {
      const changes = await api<workspaceLib.WorkspaceChanges>("GET", `/sessions/${encodeURIComponent(await resolveSessionRef(ref))}/workspace/changes`);
      for (const line of workspaceLib.renderChanges(changes)) console.log(line);
    }),
  );

sessionWorkspace
  .command("patch <ref> [repo]")
  .description("the work in a repository since its base branch, as a git patch (default repo: the root)")
  .option("--out <file>", "write the patch to this file instead of stdout")
  .action(
    run(async (ref: string, repo: string | undefined, opts: { out?: string }) => {
      const { meta, patch } = await workspaceLib.workspacePatch(await resolveSessionRef(ref), repo ?? ".");
      console.error(`${meta.repo}: ${meta.commits.length} commit${meta.commits.length === 1 ? "" : "s"} since ${meta.base_branch || "the imported copy"} (${meta.base_commit.slice(0, 12)})`);
      if (!patch.length) console.error("nothing changed");
      else if (opts.out) {
        writeFileSync(opts.out, patch);
        console.error(`wrote ${opts.out} — apply with: git apply ${opts.out}`);
      } else process.stdout.write(patch);
    }),
  );

sessionWorkspace
  .command("import <ref> <dir>")
  .description("copy a local folder into the workspace as a git repository (files git ignores are left out)")
  .option("--name <name>", "its folder name in the workspace (default: the local folder's name)")
  .action(
    run(async (ref: string, dir: string, opts: { name?: string }) => {
      const imported = await workspaceLib.importFolder(await resolveSessionRef(ref), dir, { name: opts.name });
      console.log(`${imported.path}  (${imported.files} files)`);
    }),
  );

// session sandbox — run commands and write files in the session's cloud sandbox (from #5225, 5eed6bf956)
const sessionSandbox = session
  .command("sandbox")
  .description("the session's cloud sandbox: run a command, write a file (wakes it if parked)");

sessionSandbox
  .command("exec <ref> <command...>")
  .description("run a shell command in the workspace and print its output; exits with the command's exit code")
  .option("--cwd <path>", "working folder, relative to the workspace root")
  .option("--timeout <seconds>", "stop the command after this long (1-600, default 60)")
  .option("--max-output <bytes>", "keep at most this much of stdout and of stderr (default 64000)")
  .option("--json", "print the whole answer as JSON")
  .option("--run <run>", "one of your own executions in the session: run on its own pod")
  .action(
    run(async (ref: string, command: string[], opts: { cwd?: string; timeout?: string; maxOutput?: string; json?: boolean; run?: string }) => {
      const answer = await api<{ exit_code: number; stdout: string; stderr: string; truncated: boolean; timed_out: boolean }>(
        "POST",
        `/sessions/${encodeURIComponent(await resolveSessionRef(ref))}/sandbox/exec`,
        {
          command: command.join(" "),
          ...(opts.cwd ? { cwd: opts.cwd } : {}),
          ...(opts.timeout ? { timeout_seconds: Number(opts.timeout) } : {}),
          ...(opts.maxOutput ? { max_output_bytes: Number(opts.maxOutput) } : {}),
          ...(opts.run ? { run_id: opts.run } : {}),
        },
      );
      if (opts.json) { console.log(JSON.stringify(answer, null, 2)); return; }
      process.stdout.write(answer.stdout);
      process.stderr.write(answer.stderr);
      if (answer.truncated) console.error("(output was cut short)");
      if (answer.timed_out) console.error("(the command timed out)");
      process.exitCode = answer.exit_code;
    }),
  );

sessionSandbox
  .command("write <ref> <path> [file]")
  .description("write a file in the workspace from a local file, or from stdin when none is given")
  .option("--run <run>", "one of your own executions in the session: write on its own pod")
  .action(
    run(async (ref: string, path: string, file: string | undefined, opts: { run?: string }) => {
      const bytes = file ? readFileSync(file) : readFileSync(0);
      const { path: at, size } = await api<{ path: string; size: number }>(
        "PUT",
        `/sessions/${encodeURIComponent(await resolveSessionRef(ref))}/sandbox/files`,
        { path, content_base64: bytes.toString("base64"), ...(opts.run ? { run_id: opts.run } : {}) },
      );
      console.log(`${at}  (${size} bytes)`);
    }),
  );

// session browser — the sandbox browser attached to a session
session
  .command("show-in-panel <id>")
  .description("show something in the session's right panel, for whoever is watching on the web or the Mac")
  .requiredOption("--kind <kind>", SHOW_KIND_CHOICES.join(", "))
  .option("--id <id>", "the artifact id")
  .option("--artifact-version <n>", "an artifact's version; default the latest", Number)
  .option("--url <url>", "the GitHub pull request URL")
  .action(
    run(async (id: string, opts: ShowOptions) => {
      const res = await showInPanel(id, opts);
      console.log(res.opens_on?.length === 1 ? `shown (opens on the ${res.opens_on[0]} only)` : "shown");
    }),
  );

session
  .command("overview <ref>")
  .description("where a session stands: its goal and state, what needs you, progress, runs, environments, outputs, changes, members and spend")
  .option("--json", "print as JSON")
  .action(
    run(async (ref: string, opts: { json?: boolean }) => {
      const overview = await api<SessionOverview>("GET", `/sessions/${encodeURIComponent(await resolveSessionRef(ref))}/overview`);
      console.log(opts.json ? JSON.stringify(overview, null, 2) : renderSessionOverview(overview));
    }),
  );

const sessionBrowser = session.command("browser").description("the sandbox browser for a session (start, show status, stop)");

sessionBrowser
  .command("show <ref>")
  .description("show the sandbox browser status for a session")
  .option("--json", "print as JSON")
  .action(
    run(async (ref: string, opts: { json?: boolean }) => {
      const id = await resolveSessionRef(ref);
      const { browser } = await api<{ browser: Record<string, unknown> | null }>("GET", `/sessions/${encodeURIComponent(id)}/browser`);
      if (opts.json) { console.log(JSON.stringify(browser, null, 2)); return; }
      if (!browser) { console.log("no browser"); return; }
      const b = browser as { status?: string; url?: string; entry_url?: string };
      console.log(`${b.status ?? "unknown"}${b.url ? `  ${b.url}` : ""}${b.entry_url ? `  entry: ${b.entry_url}` : ""}`);
    }),
  );

sessionBrowser
  .command("start <ref>")
  .description("start a browser for a session (provisions it if not running)")
  .option("--json", "print as JSON")
  .action(
    run(async (ref: string, opts: { json?: boolean }) => {
      const id = await resolveSessionRef(ref);
      const { browser } = await api<{ browser: Record<string, unknown> }>("POST", `/sessions/${encodeURIComponent(id)}/browser`, {});
      if (opts.json) { console.log(JSON.stringify(browser, null, 2)); return; }
      const b = browser as { status?: string; entry_url?: string };
      console.log(`${b.status ?? "starting"}${b.entry_url ? `  entry: ${b.entry_url}` : ""}`);
    }),
  );

sessionBrowser
  .command("stop <ref>")
  .description("stop the browser for a session")
  .action(
    run(async (ref: string) => {
      const id = await resolveSessionRef(ref);
      const { browser } = await api<{ browser: Record<string, unknown> | null }>("DELETE", `/sessions/${encodeURIComponent(id)}/browser`);
      const b = browser as { status?: string } | null;
      console.log(b ? b.status ?? "stopped" : "stopped");
    }),
  );

sessionBrowser
  .command("command <ref> <method>")
  .description("send one DevTools command to the session's running browser page and print its result")
  .option("--params <json>", "the command's params as a JSON object (default {})")
  .option("--id <command_id>", "a command id, so a retry never runs the command twice")
  .action(
    run(async (ref: string, method: string, opts: { params?: string; id?: string }) => {
      let params: unknown = {};
      if (opts.params) { try { params = JSON.parse(opts.params); } catch { throw new Error("--params must be a JSON object"); } }
      console.log(JSON.stringify(await browserCommand(await resolveSessionRef(ref), method, params, opts.id), null, 2));
    }),
  );

sessionBrowser
  .command("screenshot <ref>")
  .description("save a picture of the session's running browser page")
  .requiredOption("--out <file>", "where to write the PNG")
  .action(
    run(async (ref: string, opts: { out: string }) => {
      const { result } = await browserCommand(await resolveSessionRef(ref), "Page.captureScreenshot", { format: "png" });
      if (typeof result?.data !== "string") throw new Error("the browser returned no picture");
      writeFileSync(opts.out, Buffer.from(result.data, "base64"));
      console.error(`saved ${opts.out}`);
    }),
  );

sessionBrowser
  .command("open <ref> <urls...>")
  .description("open pages in the browser of a session you own, at once or at its next start")
  .option("--json", "print as JSON")
  .action(
    run(async (ref: string, urls: string[], opts: { json?: boolean }) => {
      const id = await resolveSessionRef(ref);
      const result = await api<{ opened: number; pending: boolean }>("POST", `/sessions/${encodeURIComponent(id)}/browser-tabs`, { urls });
      if (opts.json) { console.log(JSON.stringify(result, null, 2)); return; }
      console.log(result.pending ? "opens when the session next starts" : `opened ${result.opened}`);
    }),
  );

sessionBrowser
  .command("take-over <ref>")
  .description("take over the session's cloud browser: the agent's turn stops and the browser opens live for you")
  .option("--reason <text>", "why, shown to the person when an agent asks them to take over")
  .option("--json", "print as JSON")
  .action(
    run(async (ref: string, opts: { reason?: string; json?: boolean }) => {
      const result = await takeOver(await resolveSessionRef(ref), opts.reason);
      if (opts.json) { console.log(JSON.stringify(result, null, 2)); return; }
      console.log(result.asked ? "asked the person to take over" : "you have the browser; the agent is waiting");
    }),
  );

sessionBrowser
  .command("hand-back <ref>")
  .description("hand the session's cloud browser back to the agent, which is told and carries on")
  .option("--json", "print as JSON")
  .action(
    run(async (ref: string, opts: { json?: boolean }) => {
      const result = await handBack(await resolveSessionRef(ref));
      if (opts.json) { console.log(JSON.stringify(result, null, 2)); return; }
      console.log(result.finished ? "handed back" : "nothing to hand back");
    }),
  );

type SendOptions = { detach?: boolean; file?: string[]; fileId?: string[]; image?: string[]; system?: string; plan?: boolean; build?: boolean; run?: string };

function interactionMode(opts: SendOptions): "plan" | "build" | undefined {
  if (opts.plan && opts.build) throw new ApiError(400, "invalid_request", "pass --plan or --build, not both");
  return opts.plan ? "plan" : opts.build ? "build" : undefined;
}

async function uploadAttachments(opts: SendOptions): Promise<PublicFile[]> {
  const files: PublicFile[] = [];
  const refs = [...(opts.image ?? []), ...(opts.file ?? [])].map((ref) => ({ ref, byId: false }));
  for (const { ref, byId } of [...refs, ...(opts.fileId ?? []).map((ref) => ({ ref, byId: true }))]) {
    const { file, uploaded } = await attachment(ref, { byId });
    console.error(uploaded ? `uploaded ${file.filename} → ${file.id}` : `attaching ${file.id} (${file.filename})`);
    files.push(file);
  }
  return files;
}

function turnOver(frame: { event?: string; data: Record<string, unknown> }): boolean {
  if (frame.event === "session.status_terminated") return true;
  if (frame.event !== "session.status_idle") return false;
  const stopReason = frame.data.stop_reason as { type?: unknown } | undefined;
  return stopReason?.type !== "requires_action";
}

async function sendAndFollow(sessionId: string, text: string, opts: SendOptions): Promise<void> {
  const mode = interactionMode(opts);
  const events = eventsFor(text, await uploadAttachments(opts), opts.system, mode, opts.run);
  const controller = new AbortController();
  let opened: Promise<void> | null = null;
  if (!opts.detach) {
    // Open the stream BEFORE sending so no event is missed (live-only stream).
    const render = createEventRenderer();
    opened = (async () => {
      for await (const frame of streamEvents(sessionId, controller.signal)) {
        render(frame.event, frame.data);
        if (turnOver(frame)) {
          controller.abort();
          break;
        }
      }
    })();
    await new Promise((r) => setTimeout(r, 300)); // let the stream connect
  }
  await postEvents(sessionId, events);
  if (opts.detach) {
    console.log("accepted");
    return;
  }
  await opened;
}

async function chatLoop(sessionId: string, opts: { system?: string } = {}): Promise<void> {
  console.log(`Chatting with ${sessionId} — Ctrl-C to leave.`);
  const controller = new AbortController();
  const rl = createInterface({ input: process.stdin, output: process.stdout, prompt: "> " });
  let system = opts.system;
  const render = createEventRenderer();
  void (async () => {
    try {
      for await (const frame of streamEvents(sessionId, controller.signal)) {
        render(frame.event, frame.data);
        if (frame.event === "session.status_terminated") rl.close();
        else if (frame.event === "session.status_idle") rl.prompt();
      }
    } catch (error) {
      fail(error);
    }
  })();
  rl.prompt();
  rl.on("line", (line) => {
    const text = line.trim();
    if (!text) {
      rl.prompt();
      return;
    }
    const events = eventsFor(text, [], system);
    system = undefined; // the per-turn text rides the first message only
    void postEvents(sessionId, events).catch((error: unknown) => {
      console.error(`sky: ${error instanceof Error ? error.message : String(error)}`);
      rl.prompt();
    });
  });
  rl.on("close", () => {
    controller.abort();
    process.exit(0);
  });
  await new Promise(() => {}); // run until Ctrl-C
}

// ---------------------------------------------------------------------------
// catalog — the agents that can be started by handle
// ---------------------------------------------------------------------------
const catalog = program.command("catalog").description("the agents that can be started by handle");

catalog
  .command("search [words...]")
  .description("find an agent for a piece of work; no words lists every agent; works without logging in")
  .option("--category <category>", "only this category (see `sky catalog categories`)")
  .option("--json", "print the full listings as JSON")
  .action(
    run(async (words: string[], opts: { category?: string; json?: boolean }) => {
      const agents = await listCatalog({ text: words.join(" "), category: opts.category });
      if (opts.json) {
        console.log(JSON.stringify(agents));
        return;
      }
      if (!agents.length) {
        console.log("No agent matches. `sky catalog search` with no words lists every agent.");
        return;
      }
      for (const a of agents) console.log(`@${a.handle.padEnd(24)} ${a.name.padEnd(20)} ${a.tagline}`);
      console.log(`\nStart one:  sky session create @<handle> --message "<the job>"`);
    }),
  );

// ---------------------------------------------------------------------------
// skill — teach the agents on this machine to use AgentSky
// ---------------------------------------------------------------------------
program
  .command("skill")
  .description("the AgentSky skill for the agents on this machine")
  .command("install")
  .description("add the AgentSky skill to each installed agent (Claude Code, Codex, Cursor, Grok)")
  .option("--agent <id...>", "only these agents: claude_code | codex | cursor | grok | hermes")
  .option("--dry-run", "say what would be written; write nothing")
  .option("--json", "print the outcome per agent as JSON")
  .action(
    run(async (opts: { agent?: string[]; dryRun?: boolean; json?: boolean }) => {
      const installs = selectLocalAgents(opts.agent).map((a) => installSkill(a, { dryRun: opts.dryRun }));
      if (opts.json) {
        console.log(JSON.stringify(installs));
        return;
      }
      if (!installs.length) {
        console.log("No agent found on this machine (looked for Claude Code, Codex, Cursor and Grok).");
        return;
      }
      const verb = { installed: opts.dryRun ? "would install" : "installed", updated: opts.dryRun ? "would update" : "updated", current: "up to date" };
      for (const i of installs) console.log(`${i.agent.padEnd(12)} ${verb[i.outcome].padEnd(14)} ${i.path}`);
    }),
  );

const setupCommand = program
  .command("setup [steps...]")
  .description("bring this machine's agents to AgentSky: the skill and its MCP server, your plans, your skills and instructions, your tool keys")
  .addHelpText("after", `\nSteps (all when none is named): ${SETUP_STEPS.join(" | ")}`)
  .option("--key <key>", "a setup key from agentsky.dev/setup")
  .option("--agent <id...>", "only these agents: claude_code | codex | cursor | grok | hermes")
  .option("--secret <name...>", "save these tool keys to your vault, \"gcloud\" for your gcloud login (asked one by one when omitted)")
  .option("--no-claude", "leave the Claude plan alone")
  .option("--plan <name...>", "connect only these plans: claude | chatgpt | cursor")
  .option("--keep-instructions", "leave instructions the workspace already holds as they are")
  .option("--sync <account>", "with import: send only what changed since this account's last sync, and leave what was edited in the workspace")
  .option("--dry-run", "say what would be done; write and send nothing")
  .option("-y, --yes", "do not ask before each step")
  .option("--json", "print progress as one JSON object per line; never asks")
  .action(
    run(async (steps: string[], opts: { sync?: string; key?: string; agent?: string[]; secret?: string[]; claude?: boolean; plan?: string[]; keepInstructions?: boolean; dryRun?: boolean; yes?: boolean; json?: boolean }) => {
      const unknown = steps.find((step) => !(SETUP_STEPS as readonly string[]).includes(step));
      if (unknown) throw new Error(`unknown step ${unknown} — expected ${SETUP_STEPS.join(" | ")}`);
      try {
        await runSetup({ steps: steps as SetupStep[], keepInstructions: opts.keepInstructions, syncAs: opts.sync, key: opts.key, agents: opts.agent, secrets: opts.secret, claude: opts.claude, plans: opts.plan, dryRun: opts.dryRun, yes: opts.yes, json: opts.json });
      } catch (error) {
        if (!opts.json) throw error;
        console.log(JSON.stringify({ type: "error", code: error instanceof ApiError ? error.code : "failed", message: error instanceof Error ? error.message : String(error) }));
        process.exit(1);
      }
    }),
  );

registerSetupCommands(setupCommand);

const gatewayCommand = program.command("gateway").description("the Market's prices at your rates, your discounts, and trying a catalog item");
registerGatewayCommands(gatewayCommand);
registerSearchMediaCommands(program);

const emailCommand = program.command("email").description("send transactional email from your workspace, within its daily limit");
registerEmailCommands(emailCommand);

// ---------------------------------------------------------------------------
// secrets
// ---------------------------------------------------------------------------
session
  .command("secrets <id>")
  .description("whether the conversation has a vault a pasted credential can be saved in, and the names it holds (never values)")
  .action(run(async (id: string) => { console.log(JSON.stringify(await api("GET", `/sessions/${encodeURIComponent(await resolveSessionRef(id))}/secrets`), null, 2)); }));

session
  .command("secret-add <id> <name>")
  .description("save a credential (value from stdin or a hidden prompt) in the conversation's own vault, as the composer's guard does; prints the reference to send instead of the value")
  .requiredOption("--host <host>", "the host the credential may be sent to")
  .option("--header <name>", "the header it is sent in (default: Authorization)")
  .option("--template <template>", "how the header value is built, e.g. 'Bearer {secret}'")
  .action(
    run(async (id: string, name: string, opts: { host: string; header?: string; template?: string }) => {
      const value = await vaultsLib.readSecretValue(`Value for ${name}: `);
      if (!value) throw new ApiError(400, "no_value", "no value provided");
      const saved = await api("POST", `/sessions/${encodeURIComponent(await resolveSessionRef(id))}/secrets`, {
        name, value, host: opts.host, ...(opts.header ? { header: opts.header } : {}), ...(opts.template ? { valueTemplate: opts.template } : {}),
      });
      console.log(JSON.stringify(saved, null, 2));
    }),
  );

const secrets = program.command("secrets").description("agent secrets (values write-only)");

secrets
  .command("set <id> <pairs...>")
  .description("set KEY=VALUE pairs on the agent")
  .action(
    run(async (id: string, pairs: string[]) => {
      for (const pair of pairs) {
        const eq = pair.indexOf("=");
        if (eq < 1) throw new Error(`expected KEY=VALUE, got ${pair}`);
        const key = pair.slice(0, eq);
        await api("PUT", `/agents/${encodeURIComponent(id)}/secrets/${encodeURIComponent(key)}`, {
          value: pair.slice(eq + 1),
        });
        console.log(`set ${key}`);
      }
    }),
  );

secrets.command("list <id>").action(
  run(async (id: string) => {
    const { secrets: keys } = await api<{
      secrets: { key: string; description?: string }[];
    }>("GET", `/agents/${encodeURIComponent(id)}/secrets`);
    if (!keys.length) console.log("no secrets set");
    for (const s of keys) {
      console.log(`● ${s.key}${s.description ? ` — ${s.description}` : ""}`);
    }
  }),
);

secrets
  .command("unset <id> <key>")
  .action(
    run(async (id: string, key: string) => {
      await api(
        "DELETE",
        `/agents/${encodeURIComponent(id)}/secrets/${encodeURIComponent(key)}`,
      );
      console.log(`unset ${key}`);
    }),
  );

// ---------------------------------------------------------------------------
// launch / deploy — the fly.io path
// ---------------------------------------------------------------------------
/** Create the agent the file describes plus its first session, left idle: no
 *  pod boots and nothing is spent until the first message (or `--start`). */
async function launchFromFile(path: string, spec: ResolvedAgentSpec, opts: { type?: string; llm?: string; start?: boolean }): Promise<void> {
  // Machine shape from the toml is the session's, not the spec's.
  const { vcpus, memoryMb, ...specBody } = spec;
  const body = {
    ...specBody,
    ...(opts.type ? { agentType: opts.type as ResolvedAgentSpec["agentType"] } : {}),
    ...(opts.llm ? { llm: opts.llm } : {}),
  };
  const { agent: created } = await api<{ agent: AgentSummary }>("POST", "/agents", body);
  const { session } = await api<{ session: SessionSummary }>("POST", "/sessions", {
    agent: created.id,
    ...(opts.start ? {} : { provision: "deferred" }),
    ...(vcpus !== undefined ? { vcpus } : {}),
    ...(memoryMb !== undefined ? { memoryMb } : {}),
  });
  stampId(path, created.id);
  console.log(`Launched ${created.id} (${created.agentType} · ${created.llm})`);
  printModelBilling(session);
  console.log(opts.start ? "  its first session is starting now" : "  its first session starts on the first message");
  if (!spec.llm && !opts.llm) console.log(`  model: ${created.llm}, the ${created.agentType} default — set llm = "…" in ${basename(path)} and run \`sky deploy\` to change it`);
  console.log(`  sky agent message ${created.id} "hello"`);
  console.log(`  sky agent chat ${created.id}`);
}

program
  .command("launch")
  .description("scaffold ./agent.toml if absent, create the agent and its first session (idle until the first message), print its address")
  .option("-f, --file <path>", "agent file", "agent.toml")
  .option("--type <type>", "override the file's harness: hermes | claude_code | codex | openclaw | pi | dsh | kimi_code | opencode")
  .option("--llm <llm>", "override the file's model (must suit the harness)")
  .option("--start", "boot the first session now instead of on the first message")
  .action(
    run(async (opts: { file: string; type?: string; llm?: string; start?: boolean }) => {
      const path = resolve(opts.file);
      if (!existsSync(path)) {
        const name = basename(process.cwd()).replace(/[^a-zA-Z0-9 _-]/g, "") || "my-agent";
        scaffoldAgentFile(path, name);
        console.log(`Scaffolded ${opts.file} — edit it anytime; re-apply with \`sky deploy\`.`);
      }
      const { file, spec } = readAgentFile(path);
      if (file.id) {
        console.log(`${file.id} already launched — use \`sky deploy\` to re-apply.`);
        return;
      }
      await launchFromFile(path, spec, opts);
    }),
  );

program
  .command("deploy")
  .description("re-apply ./agent.toml to the existing agent (idempotent: an unchanged file changes nothing)")
  .option("-f, --file <path>", "agent file", "agent.toml")
  .action(
    run(async (opts: { file: string }) => {
      const path = resolve(opts.file);
      const { file, spec } = readAgentFile(path);
      if (!file.id) {
        console.log("No agent id in the file yet — running launch instead.");
        await launchFromFile(path, spec, {});
        return;
      }
      assertDeployable(path, file);
      const ref = encodeURIComponent(file.id);
      const { agent: before } = await api<{ agent: AgentSummary }>("GET", `/agents/${ref}`);
      let promptChanged = false;
      if (spec.prompt !== undefined) {
        const saved = await api<{ unchanged?: boolean }>("PUT", `/agents/${ref}/prompt`, { prompt: spec.prompt });
        promptChanged = saved.unchanged === false;
      }
      const { agent: after } = await api<{ agent: AgentSummary }>("PATCH", `/agents/${ref}`, deployPatch(spec));
      for (const line of deployReport(file.id, spec, before, after, promptChanged)) console.log(line);
    }),
  );

program
  .command("clone")
  .description("clone your local agent (Claude Code, …) into the cloud; re-run to sync its prompt")
  .option("--harness <type>", "claude_code | codex | openclaw (default: detected)")
  .option("--new", "always launch a fresh agent, even if this machine is linked")
  .option("--dry-run", "print the plan and send nothing")
  .option("-y, --yes", "skip the confirmation")
  .option("--open", "open the agent page when done")
  .action(
    run(async (opts: { harness?: string; new?: boolean; dryRun?: boolean; yes?: boolean; open?: boolean }) =>
      clone(opts),
    ),
  );

// ---------------------------------------------------------------------------
// import — bring a local session to the cloud and keep working there
// ---------------------------------------------------------------------------

function formatRelative(msAgo: number): string {
  const seconds = Math.round(msAgo / 1000);
  if (seconds < 90) return "just now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 90) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}

program
  .command("import")
  .description("import a local Claude Code or Codex session to AgentSky and continue it in the cloud")
  .option("--current", "import the session this agent is running in (reads CLAUDE_CODE_SESSION_ID or CODEX_THREAD_ID, then falls back to most recent session in the cwd)")
  .option("--all", "import all found sessions up to --limit")
  .option("-y, --yes", "confirm transfer without prompting (default when --current or --session is given in non-TTY)")
  .option("--json", "print one JSON result object per import and nothing else to stdout")
  .option("--limit <n>", "maximum sessions to list or import", "10")
  .option("--session <id>", "import one specific session by its ID")
  .option("--harness <type>", "claude_code | codex | all (default: all)")
  .option("--summary <path>", "attach a pre-written summary JSON (asteroids.session-summary v1) instead of the auto-generated one")
  .option("--key <importKey>", "import grant key minted by the web page (skips sky auth login)")
  .option("--trace <traceId>", "trace id paired with --key")
  .option("--url <base>", "agent-use app URL (default: derived from SKY_API_URL or AGENT_USE_URL)")
  .option("--no-files", "send the conversation only, without its local files, skills, repository state or tool-server setup")
  .option("--no-environment", "keep the working folder on this computer: send only the files the conversation touched")
  .action(
    run(
      async (opts: {
        current?: boolean;
        all?: boolean;
        yes?: boolean;
        json?: boolean;
        limit?: string;
        session?: string;
        harness?: string;
        summary?: string;
        key?: string;
        trace?: string;
        url?: string;
        files?: boolean;
        environment?: boolean;
      }) => {
        if (opts.key && !opts.trace) throw new Error("--key requires --trace <traceId>");
        if (opts.trace && !opts.key) throw new Error("--trace requires --key <importKey>");
        const limit = Math.max(1, Math.min(50, parseInt(opts.limit ?? "10", 10) || 10));
        if (opts.harness && !["claude_code", "codex", "all"].includes(opts.harness)) throw new Error("Use --harness claude_code, codex, or all.");
        const harness = (opts.harness as Harness | "all" | undefined) ?? "all";
        const base = opts.url ?? agentUseBase();
        const nonInteractive = !process.stdin.isTTY;
        const autoConfirm = opts.yes || opts.current || (!!opts.session && nonInteractive);

        // ── Gather candidates ───────────────────────────────────────────────
        let candidates: SessionInfo[];
        if (opts.current) {
          const env = currentSessionEnv();
          if (env) {
            candidates = listRecentSessions(env.harness, Number.POSITIVE_INFINITY).filter(
              (s) => s.sessionId === env.sessionId,
            );
            if (candidates.length === 0) {
              // Env var set but no matching file yet — fall back to cwd most recent
              const cwd = process.cwd();
              const all = listRecentSessions(env.harness, 50);
              const byCwd = all.filter((s) => s.workspace === cwd || s.workspace.startsWith(cwd + "/"));
              candidates = byCwd.length > 0 ? [byCwd[0]!] : all.length > 0 ? [all[0]!] : [];
            }
          } else {
            // No env var — fall back to most recent session in cwd
            const cwd = process.cwd();
            const all = listRecentSessions(harness === "all" ? undefined : harness, 50);
            const byCwd = all.filter((s) => s.workspace === cwd || s.workspace.startsWith(cwd + "/"));
            candidates = byCwd.length > 0 ? [byCwd[0]!] : all.length > 0 ? [all[0]!] : [];
          }
          if (candidates.length === 0) throw new Error("No local session found for the current environment. Run with --session <id> or start an agent session first.");
        } else if (opts.session) {
          candidates = listRecentSessions(harness === "all" ? undefined : harness, Number.POSITIVE_INFINITY).filter(
            (s) => s.sessionId === opts.session,
          );
          if (candidates.length === 0) throw new Error(`Session "${opts.session}" not found in ~/.claude or ~/.codex.`);
        } else {
          candidates = listRecentSessions(harness === "all" ? undefined : harness, limit);
          if (candidates.length === 0) {
            console.log("No recent sessions found. Make sure you have run Claude Code (sessions in ~/.claude) or Codex (sessions in ~/.codex).");
            return;
          }
        }

        // ── Pick session(s) ─────────────────────────────────────────────────
        let toImport: SessionInfo[];
        if (opts.current || opts.all || opts.session || candidates.length === 1) {
          toImport = candidates;
        } else {
          if (nonInteractive) throw new Error("Use --session, --current, or --all to select conversations in a non-interactive terminal.");
          // Interactive picker
          console.log("\nRecent local sessions:\n");
          candidates.forEach((s, i) => {
            const label = s.title ? `"${s.title.slice(0, 70)}"` : "(no title)";
            const ago = formatRelative(Date.now() - s.mtimeMs);
            const harnessBadge = s.harness === "codex" ? "[Codex]" : "[Claude Code]";
            const ws = s.workspace.replace(process.env.HOME ?? "", "~").slice(0, 60);
            console.log(`  ${i + 1}.  ${harnessBadge}  ${ago}  ${label}`);
            console.log(`       ${ws}`);
          });
          console.log();
          const rl = createInterface({ input: process.stdin, output: process.stdout });
          const answer = await new Promise<string>((resolve) =>
            rl.question(
              `Import which session? [1-${candidates.length}, or comma-separated, or "all"]: `,
              (a) => { rl.close(); resolve(a.trim()); },
            ),
          );
          if (answer.toLowerCase() === "all") {
            toImport = candidates;
          } else {
            const picks = answer
              .split(",")
              .map((s) => parseInt(s.trim(), 10) - 1)
              .filter((n) => !isNaN(n) && n >= 0 && n < candidates.length);
            if (picks.length === 0) {
              console.log("Nothing selected.");
              return;
            }
            toImport = picks.map((i) => candidates[i]!);
          }
        }

        toImport = [...new Map(toImport.map(session => [`${session.harness}:${session.sessionId}`, session])).values()];
        if (!opts.json) {
          console.log(`Selected ${toImport.length} conversation(s), ${toImport.reduce((count, session) => count + session.files.length, 0)} transcript file(s). Destination: ${base}`);
          console.log(opts.files === false
            ? "The recorded conversation is redacted locally. Local project files and login credentials are not transferred."
            : "The recorded conversation, the local files it read, wrote or ran under, the skills it loaded, its repository state and the names of its tool servers are attached; text is redacted locally. Credential files, tool-server keys and login credentials are never transferred. Use --no-files to send the conversation only.");
        }
        if (!autoConfirm) {
          if (nonInteractive) throw new Error("Use --yes to confirm this transfer in a non-interactive terminal.");
          const prompt = createInterface({ input: process.stdin, output: process.stdout });
          const answer = await new Promise<string>(resolve => prompt.question("Upload these selected conversations? [y/N] ", value => { prompt.close(); resolve(value); }));
          if (!/^y(?:es)?$/i.test(answer.trim())) { console.log("Cancelled. Nothing uploaded."); return; }
        }
        for (const session of toImport) {
          const label = session.title ? `"${session.title.slice(0, 60)}"` : session.sessionId;
          if (!opts.json) process.stdout.write(`\nImporting ${label} …\n`);
          const result = await importSession({
            session,
            agentUseUrl: base,
            summaryPath: opts.summary,
            importKey: opts.key,
            grantTraceId: opts.trace,
            files: opts.files,
            environment: opts.environment,
            onProgress: opts.json ? undefined : (msg) => process.stdout.write(`  ${msg}\n`),
          });
          if (opts.json) {
            console.log(JSON.stringify({
              traceId: result.traceId,
              url: result.url,
              workspace: currentUniverse() ?? null,
              harness: result.harness,
              sessionId: result.sessionId,
              transcriptFiles: result.transcriptFiles,
              bytes: result.bytes,
              redactionCount: result.redactionCount,
              gaps: result.gaps,
              attachedFiles: result.attachedFiles,
              leftOutFiles: result.leftOutFiles.map((file) => ({ reason: file.reason })),
              skills: result.setup.skills,
              missingSkills: result.setup.missingSkills,
              mcpServers: result.setup.mcpServers,
              environment: result.environment,
              continueUrl: result.url,
            }));
          } else {
            if (result.setup.skills.length || result.setup.mcpServers.length) console.log(`  Carried ${result.setup.skills.length} ${result.setup.skills.length === 1 ? "skill" : "skills"} and the setup of ${result.setup.mcpServers.length} tool ${result.setup.mcpServers.length === 1 ? "server" : "servers"} (their keys stay on this computer).`);
            if (result.attachedFiles.length || result.leftOutFiles.length) console.log(`  Attached ${result.attachedFiles.length} local ${result.attachedFiles.length === 1 ? "file" : "files"}${result.leftOutFiles.length ? `; left out ${result.leftOutFiles.length} (credential, missing, unsupported or over the 30 MiB upload)` : ""}.`);
            if (result.environment && "folder" in result.environment) console.log(`  Uploaded the working folder ${result.environment.folder}: ${result.environment.files} files, ${(result.environment.bytes / 1024 / 1024).toFixed(1)} MiB packed${result.environment.leftOut ? `, ${result.environment.leftOut} credential or special files left on this computer` : ""}.`);
            else if (result.environment) console.log(`  The working folder did not upload (${result.environment.error}); the conversation and the files it touched did.`);
            console.log(`  ✓ Imported. Continue here:\n    ${result.url}\n`);
          }
        }
      },
    ),
  );

// ---------------------------------------------------------------------------
// files — uploads you can reference from a message
// ---------------------------------------------------------------------------
const files = program.command("files").description("files: upload once, reference by id from any message");

type SearchPage = { hits: { id: string; title: string; snippet: string; path?: string; line?: number }[]; nextCursor: string | null; partial?: boolean };
/** A page of file or note search hits, one per line, as `path:line  snippet`. */
function renderSearchPage(page: SearchPage): string {
  const lines = page.hits.map((hit) => `${hit.id}  ${hit.path ?? hit.title}${hit.line ? `:${hit.line}` : ""}  ${hit.snippet.replace(/\s+/g, " ").trim()}`);
  if (!lines.length) lines.push(page.partial ? "no hits on this page (some items could not be read)" : "no hits");
  if (page.nextCursor) lines.push(`… more: --cursor ${page.nextCursor}`);
  return lines.join("\n");
}

files
  .command("export")
  .description("export the workspace's uploads with their Session mounts as an agentsky.files.v1 bundle")
  .option("--out <file>", "write the bundle here instead of printing it")
  .option("--reference", "carry each body by hash only (a copy inside this deployment)")
  .option("--include-deleted", "list deleted uploads too")
  .action(
    run(async (opts: { out?: string; reference?: boolean; includeDeleted?: boolean }) => {
      emitBundle(await api("GET", `/files/export${bundleQuery({ content: opts.reference ? "reference" : undefined, include_deleted: opts.includeDeleted ? "true" : undefined })}`), opts.out, "the workspace's uploads");
    }),
  );

files
  .command("import <file>")
  .description("import an uploads bundle into the workspace; uploads imported before are left as they are")
  .option("--request-id <id>", "your id for this import (default: derived from the file)")
  .action(
    run(async (file: string, opts: { requestId?: string }) => {
      const result = await api<{ created: number; unchanged: number; references_attached?: number }>("POST", "/files/import", bundleBody(file, opts.requestId));
      console.log(`Imported ${result.created} uploads (${result.unchanged} unchanged, ${result.references_attached ?? 0} mounts made)`);
    }),
  );

files
  .command("upload <paths...>")
  .description("upload local files and folders with no application file-size cap; prints each file id to reference from a message")
  .option("--expires <seconds>", "expire the uploads after this many seconds (3600–7776000)")
  .action(
    run(async (paths: string[], opts: { expires?: string }) => {
      const expires = opts.expires ? Number(opts.expires) : undefined;
      const chosen = filesUnder(paths);
      if (chosen.length === 0) throw new Error("no files to upload");
      const line = (file: PublicFile) => `${file.id}  ${file.filename}  ${file.mime_type}  ${file.size_bytes} bytes`;
      if (chosen.length === 1) {
        console.log(line(await uploadLocalFile(chosen[0], expires, uploadProgress)));
        return;
      }
      let done = 0;
      const tally = () => process.stderr.write(`${process.stderr.isTTY ? "\r" : ""}uploaded ${++done} / ${chosen.length}${process.stderr.isTTY && done < chosen.length ? "" : "\n"}`);
      const result = await uploadLocalFiles(chosen, {
        expiresInSeconds: expires,
        onUploaded: (_path, file) => { console.log(line(file)); tally(); },
        onFailed: (path, error) => { console.error(`sky: ${path}: ${error instanceof Error ? error.message : String(error)}`); tally(); },
      });
      if (result.failed) {
        console.error(`sky: ${result.failed} of ${chosen.length} files failed; run the same command for those paths to retry`);
        process.exitCode = 1;
      }
    }),
  );

files
  .command("usage")
  .description("how many files your workspace holds, the space they take, the storage limit if one is set, and how storage is billed: 1 GiB per workspace free; $0.04 per GiB-month above that, from December 12, 2026")
  .action(
    run(async () => {
      const usage = await api<{
        file_count: number; size_bytes: number; max_file_bytes: number; storage_limit_bytes: number | null;
        storage?: { billed_bytes: number; free_bytes?: number; file_bytes?: number; memory_bytes?: number; database_bytes?: number; price_usd_per_gib_month: number; monthly_estimate_usd: number; billing: "off" | "free" | "charged"; free_until: string | null };
      }>("GET", "/files/usage");
      const gib = (bytes: number) => `${(bytes / 1024 ** 3).toFixed(2)} GiB`;
      console.log(`${usage.file_count} files  ${gib(usage.size_bytes)} used  ${usage.storage_limit_bytes === null ? "no storage limit" : `${gib(usage.storage_limit_bytes)} limit`}  up to ${gib(usage.max_file_bytes)} per file`);
      const storage = usage.storage;
      if (storage && storage.billing !== "off") {
        const when = storage.billing === "free" && storage.free_until ? `free until ${storage.free_until.slice(0, 10)}` : "billed daily";
        if (storage.memory_bytes || storage.database_bytes) console.log(`database ${storage.database_bytes ?? 0} bytes in storage; memory ${storage.memory_bytes ?? 0} bytes, billed as memory`);
        const free = typeof storage.free_bytes === "number" ? `  first ${gib(storage.free_bytes)} free` : "";
        console.log(`storage ${gib(storage.billed_bytes)}${free}  $${storage.price_usd_per_gib_month.toFixed(2)}/GiB-month above that  about $${storage.monthly_estimate_usd.toFixed(2)}/month  ${when}`);
      }
    }),
  );

files
  .command("list")
  .description("list your uploads, or one session's files with --session")
  .option("--session <ref>", "list the files of this session (its message copies and outputs)")
  .option("--limit <n>", "page size (default 20)")
  .option("--page <cursor>", "continue from a previous page")
  .action(
    run(async (opts: { session?: string; limit?: string; page?: string }) => {
      const params = new URLSearchParams();
      if (opts.session) params.set("scope_id", await resolveSessionRef(opts.session));
      if (opts.limit) params.set("limit", opts.limit);
      if (opts.page) params.set("page", opts.page);
      const query = params.toString();
      const page = await api<{ data: PublicFile[]; next_page: string | null }>("GET", `/files${query ? `?${query}` : ""}`);
      for (const file of page.data) {
        console.log(`${file.id}  ${file.filename}  ${file.mime_type}  ${file.size_bytes} bytes${file.downloadable ? "" : "  (upload)"}`);
      }
      if (page.next_page) console.log(`… more: --page ${page.next_page}`);
    }),
  );

files
  .command("get <id>")
  .description("show one file's metadata")
  .action(
    run(async (id: string) =>
      console.log(JSON.stringify(await api<PublicFile>("GET", `/files/${encodeURIComponent(id)}`), null, 2)),
    ),
  );

files
  .command("rm <id>")
  .description("delete a file (a session that already received it keeps its copy)")
  .action(
    run(async (id: string) => {
      await api("DELETE", `/files/${encodeURIComponent(id)}`);
      console.log(`Deleted ${id}`);
    }),
  );

files
  .command("link <id>")
  .description("a link anyone can download the file with, with no key; it ends when your key is revoked or you lose access to the file")
  .option("--expires <seconds>", "how long the link lasts (60–604800; default an hour)")
  .action(
    run(async (id: string, opts: { expires?: string }) => {
      const expires = opts.expires === undefined ? undefined : Number(opts.expires);
      if (expires !== undefined && (!Number.isSafeInteger(expires) || expires < 60 || expires > 604800)) throw new Error("--expires must be an integer from 60 to 604800");
      const link = await api<{ id?: string; url: string; expires_at: string }>("POST", `/files/${encodeURIComponent(id)}/links`, expires === undefined ? {} : { expires_in_seconds: expires });
      console.log(`${link.url}\nexpires ${link.expires_at}${link.id ? `\nrevoke with: sky files unlink ${id} ${link.id}` : ""}`);
    }),
  );

type FileLinkRow = { id: string; created_by: string; created_at: string; expires_at: string; revoked_at: string | null; status: string };

files
  .command("links <id>")
  .description("the download links made for a file: who made each, when it ends, and whether it is active, expired or revoked")
  .option("--json", "print the answer as JSON")
  .action(
    run(async (id: string, opts: { json?: boolean }) => {
      const listed = await api<{ data: FileLinkRow[] }>("GET", `/files/${encodeURIComponent(id)}/links`);
      if (opts.json) return void console.log(JSON.stringify(listed, null, 2));
      if (!listed.data.length) return void console.log("no links");
      for (const link of listed.data) console.log(`${link.id}  ${link.status}  expires ${link.expires_at}  by ${link.created_by}`);
    }),
  );

files
  .command("unlink <id> <linkId>")
  .description("revoke one download link of a file at once; the file and its other links stay")
  .action(
    run(async (id: string, linkId: string) => {
      const link = await api<FileLinkRow>("DELETE", `/files/${encodeURIComponent(id)}/links/${encodeURIComponent(linkId)}`);
      console.log(`Revoked ${link.id}`);
    }),
  );

files
  .command("send <id> <session>")
  .description("send a file into a session: it is copied read-only into the session's workspace before its next turn")
  .option("--path <mountPath>", "where it lands under /workspace (default: a path of its own, printed)")
  .action(
    run(async (id: string, session: string, opts: { path?: string }) => {
      const resource = await api<{ id?: string; mount_path?: string }>("POST", `/files/${encodeURIComponent(id)}/send`, { session_id: await resolveSessionRef(session), ...(opts.path ? { mount_path: opts.path } : {}) });
      console.log(`Sent ${id} to ${session}${resource.mount_path ? ` at ${resource.mount_path}` : ""}`);
    }),
  );

files
  .command("search <query>")
  .description("search your uploads by name and by the text inside them: plain words, \"an exact phrase\" or /a regex/")
  .option("--limit <n>", "page size (default 20, at most 100)")
  .option("--cursor <cursor>", "continue from a previous page")
  .option("--json", "print the answer as JSON")
  .action(
    run(async (query: string, opts: { limit?: string; cursor?: string; json?: boolean }) => {
      const params = new URLSearchParams({ q: query });
      if (opts.limit) params.set("limit", opts.limit);
      if (opts.cursor) params.set("cursor", opts.cursor);
      const page = await api<SearchPage>("GET", `/files/search?${params}`);
      console.log(opts.json ? JSON.stringify(page, null, 2) : renderSearchPage(page));
    }),
  );

files
  .command("read <id>")
  .description("print part of a file's text (up to 256 KiB a call); --base64 for a file that is not text")
  .option("--offset <bytes>", "the byte to start at (default 0)")
  .option("--max-bytes <n>", "how many bytes at most (default 65536, up to 262144)")
  .option("--base64", "print the bytes as base64")
  .action(
    run(async (id: string, opts: { offset?: string; maxBytes?: string; base64?: boolean }) => {
      const params = new URLSearchParams();
      if (opts.offset) params.set("offset", opts.offset);
      if (opts.maxBytes) params.set("max_bytes", opts.maxBytes);
      if (opts.base64) params.set("encoding", "base64");
      const part = await api<{ content: string; next_offset: number | null }>("GET", `/files/${encodeURIComponent(id)}/text${params.size ? `?${params}` : ""}`);
      process.stdout.write(part.content);
      if (part.next_offset !== null) console.error(`\n… more: --offset ${part.next_offset}`);
    }),
  );

files
  .command("write <filename>")
  .description("write a small file (up to 256 KiB) from --text, --text-file or stdin; larger files go through sky files upload")
  .option("--text <text>", "the content")
  .option("--text-file <path>", "read the content from a file (- for stdin)")
  .option("--mime-type <type>", "its media type (default text/plain)")
  .option("--expires <seconds>", "expire the file after this many seconds (3600–7776000)")
  .action(
    run(async (filename: string, opts: { text?: string; textFile?: string; mimeType?: string; expires?: string }) => {
      if (opts.text !== undefined && opts.textFile !== undefined) throw new Error("give --text or --text-file, not both");
      const content = opts.text ?? readFileSync(!opts.textFile || opts.textFile === "-" ? 0 : opts.textFile, "utf8");
      const file = await api<PublicFile>("POST", "/files/text", { filename, content, ...(opts.mimeType ? { mime_type: opts.mimeType } : {}), ...(opts.expires ? { expires_in_seconds: Number(opts.expires) } : {}) });
      console.log(`${file.id}  ${file.filename}  ${file.mime_type}  ${file.size_bytes} bytes`);
    }),
  );

files
  .command("download <id>")
  .description("download a session file's bytes")
  .requiredOption("-o, --out <path>", "where to write the bytes")
  .action(
    run(async (id: string, opts: { out: string }) => {
      const written = await downloadFileTo(id, opts.out);
      console.log(`Wrote ${written} bytes to ${opts.out}`);
    }),
  );

// ---------------------------------------------------------------------------
// task — the file space every session of a task shares, and its artifacts
// ---------------------------------------------------------------------------
const task = program.command("task").description("a task's story, shared files and open requests (the task is its first session's id)");

task
  .command("import-artifact <task> <file>")
  .description("import an artifact bundle (sky artifact bundle) into a task you may change; it lands private to the task")
  .option("--name <name>", "import under this name instead of the bundle's")
  .option("--request-id <id>", "your id for this import (default: derived from the file)")
  .action(
    run(async (taskId: string, file: string, opts: { name?: string; requestId?: string }) => {
      const result = await api<{ status: string; artifact_id?: string; versions_added?: number }>("POST", `/tasks/${encodeURIComponent(taskId)}/artifacts/import`, bundleBody(file, opts.requestId, opts.name ? { name: opts.name } : {}));
      console.log(`${result.status}${result.artifact_id ? ` ${result.artifact_id}` : ""}${result.versions_added !== undefined ? ` (${result.versions_added} versions added)` : ""}`);
    }),
  );

task
  .command("history-export <task>")
  .description("export a task's files with every version and deletion as an agentsky.task_files.v1 bundle")
  .option("--prefix <path>", "only paths starting with this")
  .option("--out <file>", "write the bundle here instead of printing it")
  .option("--reference", "carry each body by hash only (a copy inside this deployment)")
  .action(
    run(async (taskId: string, opts: { prefix?: string; out?: string; reference?: boolean }) => {
      emitBundle(await api("GET", `/tasks/${encodeURIComponent(taskId)}/file-history${bundleQuery({ prefix: opts.prefix, content: opts.reference ? "reference" : undefined })}`), opts.out, `the files of task ${taskId}`);
    }),
  );

task
  .command("history-import <task> <file>")
  .description("import a task-files bundle into a task you may change; an interrupted import finishes on the next run")
  .option("--request-id <id>", "your id for this import (default: derived from the file)")
  .action(
    run(async (taskId: string, file: string, opts: { requestId?: string }) => {
      const result = await api<{ files: number; versions_added: number; unchanged: number; deleted: number }>("POST", `/tasks/${encodeURIComponent(taskId)}/file-history`, bundleBody(file, opts.requestId));
      console.log(`Imported ${result.files} paths: ${result.versions_added} versions added, ${result.unchanged} unchanged, ${result.deleted} deleted`);
    }),
  );

task
  .command("graph <task>")
  .description("events and inferred cross-thread relationships with confidence and evidence")
  .option("--related", "only inferred or confirmed associations")
  .option("--cursor <cursor>", "continue a previous page")
  .option("--limit <n>", "events per page (1-500)")
  .action(run(async (taskId: string, opts: { cursor?: string; limit?: string; related?: boolean }) => {
    const query = new URLSearchParams();
    if (opts.cursor) query.set("cursor", opts.cursor);
    if (opts.limit) query.set("limit", opts.limit);
    if (opts.related) query.set("related", "true");
    console.log(JSON.stringify(await api("GET", `/tasks/${encodeURIComponent(taskId)}/graph?${query}`), null, 2));
  }));

task
  .command("link <task> <event>")
  .description("confirm, remove or move an association in your task view")
  .option("--action <action>", "confirm, remove or move", "confirm")
  .option("--to <task>", "destination task for move")
  .requiredOption("--version <n>", "the current link version, or 0 if uncorrected")
  .action(run(async (taskId: string, eventId: string, opts: { action: string; to?: string; version: string }) => {
    if (!["confirm", "remove", "move"].includes(opts.action) || !/^\d+$/.test(opts.version)) throw new Error("Use confirm, remove or move and a nonnegative version");
    console.log(JSON.stringify(await api("POST", `/tasks/${encodeURIComponent(taskId)}/graph/edges`, {
      event_id: eventId, action: opts.action, expected_version: Number(opts.version), ...(opts.to ? { target_task_id: opts.to } : {}),
    }), null, 2));
  }));

task
  .command("files <task>")
  .description("list the task's current files")
  .action(
    run(async (taskId: string) => {
      const list = await listTaskFiles(taskId);
      if (!list.length) console.log("no files");
      for (const file of list) console.log(renderTaskFile(file));
    }),
  );

task
  .command("get <task> <path>")
  .description("read one task file; prints it, or writes it with -o")
  .option("-o, --out <path>", "where to write the bytes")
  .action(
    run(async (taskId: string, path: string, opts: { out?: string }) => {
      const bytes = await readTaskFile(taskId, path);
      if (opts.out) {
        writeFileSync(opts.out, bytes);
        console.log(`Wrote ${bytes.length} bytes to ${opts.out}`);
      } else process.stdout.write(bytes);
    }),
  );

task
  .command("put <task> <path> <local>")
  .description("write a local file to <path> in the task's files (every session of the task sees it)")
  .action(
    run(async (taskId: string, path: string, local: string) => {
      const { file, conflict } = await writeTaskFile(taskId, path, readFileSync(local), mediaTypeFor(local));
      console.log(`${renderTaskFile(file)}${conflict ? "  (replaced a version you had not seen)" : ""}`);
    }),
  );

task
  .command("rm <task> <path>")
  .description("remove a path from the task's files (its history is kept)")
  .action(
    run(async (taskId: string, path: string) => {
      await deleteTaskFile(taskId, path);
      console.log(`Removed ${path}`);
    }),
  );

task
  .command("export <task>")
  .description("write the task's session record as a Harbor task directory: instruction, rubric + judge, files, rollout, and one step per revision")
  .option("-o, --out <dir>", "where to write the directory (default ./harbor-<task>)")
  .option("--tier <tier>", "gold | silver | exploratory (recorded in task.toml)", "silver")
  .option("--redact <name=alias...>", "replace a name everywhere in the export (repeatable)")
  .action(
    run(async (taskId: string, opts: { out?: string; tier?: string; redact?: string[] }) => {
      const tier = opts.tier === "gold" || opts.tier === "exploratory" ? opts.tier : "silver";
      const outDir = opts.out ?? `./harbor-${taskId.replace(/[^A-Za-z0-9_-]/g, "_")}`;
      const { written, record } = await exportTaskHarbor(taskId, outDir, { tier, redactNames: parseRedactNames(opts.redact) });
      console.log(`Wrote ${written.length} files to ${outDir} (${record.threads.length} thread${record.threads.length === 1 ? "" : "s"}, ${record.files.length} task file${record.files.length === 1 ? "" : "s"}${record.goal ? ", goal rubric" : ", no goal: derived rubric"})`);
      if (!written.includes("environment/Dockerfile")) console.log("environment/: not resettable from the record — see environment/README.md before running with Harbor");
    }),
  );

task
  .command("show <task>")
  .description("the task's sessions and the requests waiting on you (questions, approvals, apps to connect)")
  .option("--json", "print the task as JSON")
  .action(
    run(async (taskId: string, opts: { json?: boolean }) => {
      const found = await getTask(taskId);
      if (opts.json) {
        console.log(JSON.stringify(found));
        return;
      }
      for (const member of found.sessions ?? []) console.log(`${member.id}  ${member.role}${member.status ? `  ${member.status}` : ""}`);
      if (!found.requests.length) console.log("no open requests");
      for (const request of found.requests) console.log(renderRequest(request));
    }),
  );

task
  .command("find-email <task> [query]")
  .description("search your Gmail (or a Gmail a teammate shared with the task's workspace) for a thread to attach; read-only")
  .option("--connection <id>", "which Gmail connection to read through")
  .option("--json", "print the result as JSON")
  .action(
    run(async (taskId: string, query: string | undefined, opts: { connection?: string; json?: boolean }) => {
      const found = await findTaskEmailThreads(taskId, query ?? "", opts.connection);
      if (opts.json) {
        console.log(JSON.stringify(found));
        return;
      }
      console.log(`reading ${found.connection.label}`);
      if (!found.threads.length) console.log("no threads found");
      for (const thread of found.threads) console.log(renderEmailThread(thread));
    }),
  );

task
  .command("attach-email <task> <thread>")
  .description("keep a Gmail thread (its id or Gmail address) in the task's files as plain text; nothing is sent")
  .option("--connection <id>", "which Gmail connection to read through")
  .action(
    run(async (taskId: string, thread: string, opts: { connection?: string }) => {
      const attached = await attachTaskEmail(taskId, thread, opts.connection);
      console.log(`${attached.changed ? "Attached" : "Already attached"} "${attached.subject}" (${attached.messages} message${attached.messages === 1 ? "" : "s"}) as ${attached.file.path}`);
    }),
  );

task
  .command("story <task>")
  .description("what happened in the task and who did each thing: messages, tool calls, helpers, requests and answers, files, artifacts, connector calls, meetings, work graph events (GitHub included)")
  .option("--limit <n>", "entries per page (1-1000, default 300)")
  .option("--all", "every entry from the start, page by page (oldest first unless --order desc)")
  .option("--order <order>", "asc: oldest first from the start; desc: newest first from now")
  .option("--cursor <cursor>", "continue from a page's next_cursor")
  .option("--by-session", "<task> is any session of the task, not its first one")
  .option("--json", "print JSON: the page object, or one entry per line with --all")
  .action(
    run(async (taskId: string, opts: { limit?: string; all?: boolean; order?: string; cursor?: string; bySession?: boolean; json?: boolean }) => {
      if (opts.order !== undefined && opts.order !== "asc" && opts.order !== "desc") throw new Error("--order must be asc or desc");
      const order = opts.order as "asc" | "desc" | undefined;
      const limit = opts.limit === undefined ? undefined : Number(opts.limit);
      if (opts.all) {
        let count = 0;
        for await (const page of storyPages(taskId, { limit, bySession: opts.bySession, order: order ?? "asc" })) {
          for (const entry of page.entries) console.log(opts.json ? JSON.stringify(entry) : renderStoryEntry(entry));
          count += page.entries.length;
        }
        if (!count && !opts.json) console.log("nothing has happened in this task yet");
        return;
      }
      const story = await getTaskStory(taskId, { limit, bySession: opts.bySession, order, cursor: opts.cursor });
      if (opts.json) {
        console.log(JSON.stringify(story));
        return;
      }
      if (story.truncated) console.log("(older entries left out; --all reads every entry)");
      if (!story.entries.length) console.log("nothing has happened in this task yet");
      for (const entry of story.entries) console.log(renderStoryEntry(entry));
      if (!story.truncated && story.next_cursor) console.log(`(more: --cursor ${story.next_cursor})`);
    }),
  );

task
  .command("answer <task> <request>")
  .description("answer an open request; the asking session continues with the answer")
  .option("--option <id>", "the id of one of the request's options")
  .option("--text <text>", "a free-text answer")
  .option("--file-ids <ids...>", "uploaded file IDs for a file request")
  .option("--note <text>", "sent to the agent after the answer, in the same turn")
  .action(
    run(async (taskId: string, requestId: string, opts: { option?: string; text?: string; fileIds?: string[]; note?: string }) => {
      await answerRequest(taskId, requestId, opts);
      console.log(`Answered ${requestId}`);
    }),
  );

task
  .command("threads <task>")
  .description("the task's threads from the session record: root first, then every helper, handoff and child with its source, agent, status and spend")
  .option("--json", "print the threads as JSON")
  .action(
    run(async (taskId: string, opts: { json?: boolean }) => {
      const threads = await listThreads(taskId);
      if (opts.json) {
        console.log(JSON.stringify({ threads }));
        return;
      }
      for (const thread of threads) console.log(renderThread(thread));
    }),
  );

task
  .command("decide <session> <kind>")
  .description("record what you did with a session's result: adopt | rerun | revise | discard | vote | did_the_job | approve")
  .option("--target <session>", "the session the decision names (a vote's winner, the option you adopted)")
  .option("--yes", "the value for did_the_job and approve")
  .option("--no", "the value for did_the_job and approve")
  .option("--reason <text>", "your own words, kept with the decision")
  .option("--key <key>", "an idempotency key, so a repeat records nothing new")
  .action(
    run(async (sessionId: string, kind: string, opts: { target?: string; yes?: boolean; no?: boolean; reason?: string; key?: string }) => {
      const value = opts.yes ? true : opts.no ? false : undefined;
      const { event } = await recordDecision(sessionId, kind, { target: opts.target, value, reason: opts.reason, idempotencyKey: opts.key });
      console.log(`Recorded ${kind} on ${event.sessionId as string} (${event.id as string})`);
    }),
  );

task
  .command("outcome <session> <kind>")
  .description("record what became of a session's result: pr_merged | deployed | reopened | later_failure | shipped")
  .option("--ref <ref>", "the PR, deployment or task this refers to")
  .option("--key <key>", "an idempotency key, so a repeat records nothing new")
  .action(
    run(async (sessionId: string, kind: string, opts: { ref?: string; key?: string }) => {
      const { event } = await recordOutcome(sessionId, kind, { ref: opts.ref, idempotencyKey: opts.key });
      console.log(`Recorded ${kind} on ${event.sessionId as string} (${event.id as string})`);
    }),
  );

task
  .command("dispute <task>")
  .description("dispute an agent fee: tell the platform the task was not completed (allowed within 72 hours of the result)")
  .requiredOption("--reason <text>", "why the task was not completed (up to 1000 characters)")
  .option("--session <id>", "the specific session whose fee you dispute (required when the task has more than one)")
  .action(
    run(async (taskId: string, opts: { reason: string; session?: string }) => {
      const { task: updated } = await api<{ task: { id: string } }>("POST", `/tasks/${encodeURIComponent(taskId)}/agent-fee/dispute`, { reason: opts.reason, ...(opts.session ? { session_id: opts.session } : {}) });
      console.log(`Disputed fee on task ${updated.id}`);
    }),
  );

task
  .command("verdict <task> <did-the-job>")
  .description("record whether the task did the job: `yes` or `no` (replaces an earlier answer)")
  .action(
    run(async (taskId: string, value: string) => {
      if (value !== "yes" && value !== "no") throw new Error("value must be yes or no");
      const { task: updated } = await api<{ task: { id: string } }>("PUT", `/tasks/${encodeURIComponent(taskId)}/completion_answer`, { did_the_job: value === "yes" });
      console.log(`Recorded verdict on task ${updated.id}: did_the_job=${value === "yes"}`);
    }),
  );

// ---------------------------------------------------------------------------
// skills — the workspace's skill store, attached to agents by id
// ---------------------------------------------------------------------------
// plugins — Claude Code plugins installed into the workspace (RFC-0155)

type PluginConnector = { server: string; app: string | null; transport: string; connected: boolean; connect_url: string | null };
type InstalledPlugin = { name: string; skills: { id: string; displayName: string }[] };

const plugins = program.command("plugins").description("Claude Code plugins in the workspace: install from GitHub, list, remove");

plugins
  .command("templates <plugin>")
  .description("the agents a plugin pack ships (its agents/*.md), each a template `sky agent apply --template <ref>` creates an agent from")
  .option("--json", "print the list as JSON")
  .action(
    run(async (plugin: string, opts: { json?: boolean }) => {
      const id = plugin.includes(":") ? plugin : `bundle:${plugin}`;
      const listed = await api<{ revision: string | null; templates: { ref: string; name: string; description: string; version: string | null }[] }>("GET", `/plugins/${encodeURIComponent(id)}/agent-templates`);
      if (opts.json) return void console.log(JSON.stringify(listed, null, 2));
      if (!listed.templates.length) return void console.log(`${id} ships no agent templates${listed.revision ? ` in revision ${listed.revision}` : ""}.`);
      for (const template of listed.templates) console.log(`${template.ref}\n  ${template.description || template.name}`);
    }),
  );

plugins
  .command("list")
  .description("the workspace's installed plugin bundles; with --view, everything agents can use (yours) or can add (discover)")
  .option("--view <view>", "yours | discover: every app, tool, chat app, bundle, skill, MCP server, browser login and Mac feature")
  .option("--q <text>", "with --view: search name, line and provider")
  .option("--use <use>", `with --view: ${pluginsLib.PLUGIN_USE_VALUES.join(" | ")}`)
  .option("--cursor <cursor>", "with --view discover: the next page")
  .option("--source <source>", `with --view: only ${pluginsLib.PLUGIN_SOURCE_VALUES.join(" | ")}`)
  .option("--include <names>", `with --view: also print these connector rows, comma separated: ${pluginsLib.PLUGIN_INCLUDE_VALUES.join(", ")}`)
  .option("--json", "print the list as JSON")
  .action(
    run(async (opts: { json?: boolean; view?: string; q?: string; use?: string; cursor?: string; source?: string; include?: string }) => {
      if (opts.view !== undefined) {
        if (opts.view !== "yours" && opts.view !== "discover") throw new Error("--view is yours or discover");
        if (opts.use !== undefined && !(pluginsLib.PLUGIN_USE_VALUES as string[]).includes(opts.use)) throw new Error(`--use is one of ${pluginsLib.PLUGIN_USE_VALUES.join(", ")}`);
        if (opts.source !== undefined && !(pluginsLib.PLUGIN_SOURCE_VALUES as readonly string[]).includes(opts.source)) throw new Error(`--source is one of ${pluginsLib.PLUGIN_SOURCE_VALUES.join(", ")}`);
        const include = (opts.include ?? "").split(",").map((name) => name.trim()).filter(Boolean);
        const unknown = include.filter((name) => !(pluginsLib.PLUGIN_INCLUDE_VALUES as readonly string[]).includes(name));
        if (unknown.length) throw new Error(`--include takes ${pluginsLib.PLUGIN_INCLUDE_VALUES.join(", ")}`);
        const page = await pluginsLib.listPluginResources({ view: opts.view, q: opts.q, use: opts.use as pluginsLib.Plugin["uses"][number] | undefined, cursor: opts.cursor, source: opts.source, include });
        if (opts.json) return void console.log(JSON.stringify(page));
        console.log(pluginsLib.renderPluginList(page));
        const extra = page as unknown as Record<string, unknown>;
        for (const name of include) for (const key of name === "connections" ? ["connections", "credit"] : [name]) console.log(`${key}: ${JSON.stringify(extra[key] ?? null)}`);
        return;
      }
      const { plugins: list } = await api<{ plugins: InstalledPlugin[] }>("GET", "/plugins");
      if (opts.json) return void console.log(JSON.stringify(list));
      if (list.length === 0) return void console.log("No plugins. `sky plugins install github:owner/repo[/path][@ref]`");
      for (const p of list) console.log(`${p.name}  ${p.skills.length} skill${p.skills.length === 1 ? "" : "s"}: ${p.skills.map((s) => s.displayName.split("/").pop()).join(", ")}`);
    }),
  );

plugins
  .command("show <id>")
  .description("one plugin by id (app:gmail, tool:exa.web, chat:slack, bundle:<name>, skill:<id>, mcp:<id>, mac:meetings, browser:mine): provider, price, what it gives agents and what it needs")
  .option("--json", "print the plugin as JSON")
  .action(
    run(async (id: string, opts: { json?: boolean }) => {
      const plugin = await pluginsLib.showPlugin(id);
      console.log(opts.json ? JSON.stringify(plugin) : pluginsLib.renderPlugin(plugin));
    }),
  );

plugins
  .command("check <id>")
  .description("probe an installed plugin pack's remote MCP servers again (bundle:<name>), after a token was fixed or a server came back")
  .option("--json", "print the answer as JSON")
  .action(
    run(async (id: string, opts: { json?: boolean }) => {
      const ref = id.startsWith("bundle:") ? id : `bundle:${id}`;
      const answer = await api<{ name: string; mcp_servers: { name: string; check: string | null; needs_you: boolean }[] }>("POST", `/plugins/${encodeURIComponent(ref)}/check`);
      if (opts.json) { console.log(JSON.stringify(answer, null, 2)); return; }
      for (const server of answer.mcp_servers) console.log(`${server.name}  ${server.check ?? "unchecked"}${server.needs_you ? "  (needs you)" : ""}`);
    }),
  );

plugins
  .command("install <source>")
  .description("install or update a plugin: github:owner/repo[/path][@ref] or a github.com URL")
  .option("--mcp-token <server=token...>", "a bearer token for one of the plugin's remote MCP servers (repeatable)")
  .option("--replace", "replace a plugin of the same name installed from another source")
  .option("--json", "print the result as JSON")
  .action(
    run(async (source: string, opts: { json?: boolean; mcpToken?: string[]; replace?: boolean }) => {
      const mcp_tokens = Object.fromEntries((opts.mcpToken ?? []).map((pair) => [pair.slice(0, pair.indexOf("=")), pair.slice(pair.indexOf("=") + 1)]).filter(([k, v]) => k && v));
      const result = await api<{
        plugin: { name: string; version: string | null; source: string };
        skills: { id: string; displayName: string }[];
        connectors: PluginConnector[];
        skipped: { part: string; reason: string }[];
        removed: { part: string; result: string }[];
      }>("POST", "/plugins", { source, ...(Object.keys(mcp_tokens).length ? { mcp_tokens } : {}), ...(opts.replace ? { replace: true } : {}) });
      if (opts.json) return void console.log(JSON.stringify(result));
      console.log(`Installed ${result.plugin.name}${result.plugin.version ? ` ${result.plugin.version}` : ""} from ${result.plugin.source}: ${result.skills.length} skill(s), on for every new session.`);
      for (const c of result.connectors) {
        const state = c.app === null ? "no AgentSky connector for it yet" : c.connected ? `uses your ${c.app} connection` : `connect ${c.app}: ${c.connect_url}`;
        console.log(`  connector ${c.server}: ${state}`);
      }
      for (const s of result.skipped) console.log(`  skipped ${s.part}: ${s.reason}`);
      for (const r of result.removed) console.log(`  ${r.part}: ${r.result.replace("_", " ")} (no longer in the plugin)`);
    }),
  );

plugins
  .command("add [id]")
  .description("add or connect a plugin by id (tool:exa.web, skill:<id>, bundle:<name>, app:gmail, chat:slack); prints the address a person opens when they must sign in or pair")
  .option("--agent <id>", "a chat app: the agent whose default chat answers it; with --mcp-url: the agent that uses the server")
  .option("--session <id>", "a chat app: the chat that answers it")
  .option("--source <source>", "a plugin bundle no marketplace lists: github:owner/repo[/path][@ref]")
  .option("--mcp-url <url>", "add a custom MCP server instead of a listed plugin")
  .option("--name <name>", "with --mcp-url: what to call the server")
  .option("--note <note>", "with --mcp-url: what the server is for, shown on its card")
  .option("--token <token>", "with --mcp-url: its bearer token, kept in the workspace's vault")
  .option("--skip-check", "with --mcp-url: save a token the server refuses")
  .option("--task <id>", "an app: with --request, answer that task's connect request with a once-only link the person opens without signing in")
  .option("--request <id>", "with --task: the connect_app request")
  .option("--json", "print the answer as JSON")
  .action(
    run(async (id: string | undefined, opts: { agent?: string; session?: string; source?: string; mcpUrl?: string; name?: string; note?: string; token?: string; skipCheck?: boolean; task?: string; request?: string; json?: boolean }) => {
      if (Boolean(opts.task) !== Boolean(opts.request)) throw new Error("--task and --request go together");
      const answer = await pluginsLib.addPlugin(id, opts);
      console.log(opts.json ? JSON.stringify(answer) : pluginsLib.renderAdd(answer));
    }),
  );

plugins
  .command("search <intent>")
  .description("search the whole plugin catalog by what you want to do; shows how each plugin ships, its tier and permission, its price and whether it is installed and enabled. Installs nothing")
  .option("--limit <n>", "how many (default 10, at most 50)")
  .option("--json", "print the answer as JSON")
  .action(
    run(async (intent: string, opts: { limit?: string; json?: boolean }) => {
      const params = new URLSearchParams({ q: intent });
      if (opts.limit) params.set("limit", opts.limit);
      const found = await api<{ data: { plugin_id: string; name: string; description: string; ships: string; tier: string; price: { display: string }; permission: string; installed: boolean; enabled: boolean }[] }>("GET", `/plugins/catalog/search?${params}`);
      if (opts.json) return void console.log(JSON.stringify(found, null, 2));
      if (!found.data.length) return void console.log("no plugin fits");
      for (const hit of found.data) console.log(`${hit.plugin_id}  ${hit.name}  [${hit.ships}, ${hit.price.display}, ${hit.tier}: ${hit.permission}, ${hit.enabled ? "on" : hit.installed ? "installed, not on" : "not installed"}]  ${hit.description}`);
    }),
  );

plugins
  .command("rm <id>")
  .description("remove a plugin or disconnect it, by id (app:gmail, tool:exa.web, chat:slack, skill:<id>, mcp:<id>); a bare name removes that plugin bundle's skills (a skill a session still holds is switched off)")
  .option("--connection <id>", "which connection, when you have several for the app or chat app")
  .option("--disconnect", "app:<slug>: disconnect that account at the provider (you may use it elsewhere)")
  .option("--agent <id>", "mcp:<id>: only this agent stops using the server; other agents and the token stay")
  .option("--all-agents", "mcp:<id>: remove it from every agent that uses it, when there are several")
  .option("--uninstall", "chat:<platform>: uninstall the pre-installed chat app from the workspace (owner or admin); connections are kept")
  .option("--confirm", "uninstall a core plugin others need (plugin:files): they become export-only until it is installed again")
  .option("--json", "print the answer as JSON")
  .action(
    run(async (name: string, opts: { connection?: string; disconnect?: boolean; agent?: string; allAgents?: boolean; uninstall?: boolean; confirm?: boolean; json?: boolean }) => {
      const result = await pluginsLib.removePlugin(name, opts);
      if (opts.json) return void console.log(JSON.stringify(result));
      if (result.parts) console.log(`Removed ${result.name}: ${result.parts.map((p) => `${p.part} ${p.result.replace("_", " ")}`).join(", ")}`);
      else if (name.startsWith("mcp:") && opts.agent) console.log(`Removed ${result.plugin_id} from ${opts.agent}. ${result.result?.kept_agents ?? 0} other agent(s) still use it${result.result?.kept_token ? "; its token stays saved" : ""}.`);
      else if (name.startsWith("mcp:")) console.log(`Removed ${result.plugin_id} from ${result.result?.agents?.length ?? 0} agent(s) and deleted ${result.result?.vault_secrets?.length ?? 0} saved token(s). Chats already running keep it until they next start.`);
      else console.log(`Removed ${result.plugin_id}.`);
    }),
  );

plugins
  .command("update <id>")
  .description("change a custom MCP server (mcp:<id>): the name and note people see, or its token (replaced in place; running chats take it without a restart)")
  .option("--name <name>", "what to call the server")
  .option("--note <note>", "what the server is for; an empty note clears it")
  .option("--token <token>", "the new bearer token; the server is called with it first")
  .option("--skip-check", "save a token the server refuses")
  .option("--json", "print the answer as JSON")
  .action(
    run(async (id: string, opts: { name?: string; note?: string; token?: string; skipCheck?: boolean; json?: boolean }) => {
      const answer = await pluginsLib.updateMcpServer(id, opts);
      if (opts.json) return void console.log(JSON.stringify(answer));
      console.log(`Saved ${answer.name} (${answer.plugin_id})${answer.token_changed ? `; token changed${answer.check ? `, check: ${answer.check}` : ""}` : ""}.`);
    }),
  );

plugins
  .command("upload <dir>")
  .description("upload a skill directory (SKILL.md at its root) as a new skill:<id> plugin; `sky plugins add skill:<id>` makes it available to every new chat")
  .option("--name <name>", "display name (default: the directory's name)")
  .option("--json", "print the stored skill as JSON")
  .action(
    run(async (dir: string, opts: { name?: string; json?: boolean }) => {
      const { skill } = await pluginsLib.uploadSkillPlugin(dir, opts.name);
      if (opts.json) return void console.log(JSON.stringify(skill));
      console.log(`Uploaded skill:${skill.id} (${skill.displayName ?? dir}). Make it available to every new chat: sky plugins add skill:${skill.id}`);
    }),
  );

plugins
  .command("revisions <id>")
  .description("saved versions of a skill or bundle plugin; --save and --rm apply to skills")
  .option("--save <dir>", "save this skill directory as a new version (a complete snapshot)")
  .option("--expected-latest-revision <id>", "with --save: refuse if the latest version has changed")
  .option("--rm <revisionId>", "delete this version")
  .option("--json", "print as JSON")
  .action(
    run(async (id: string, opts: { save?: string; expectedLatestRevision?: string; rm?: string; json?: boolean }) => {
      if (opts.save && opts.rm) throw new Error("pass --save or --rm, not both");
      if (opts.save) {
        const { revision } = await pluginsLib.saveSkillPluginRevision(id, opts.save, opts.expectedLatestRevision);
        return void console.log(opts.json ? JSON.stringify(revision) : `Saved ${revision.id} of ${id}`);
      }
      if (opts.rm) {
        await pluginsLib.deletePluginRevision(id, opts.rm);
        return void console.log(`Deleted ${opts.rm} of ${id}`);
      }
      const history = await pluginsLib.pluginRevisionHistory(id);
      if (id.startsWith("bundle:")) return void console.log(JSON.stringify(history, null, 2));
      const rows = history.revisions;
      if (opts.json) return void console.log(JSON.stringify(rows, null, 2));
      if (!rows.length) return void console.log("no versions");
      for (const r of rows) console.log(`${r.id}  ${r.createdAt ?? ""}`);
    }),
  );

plugins
  .command("cat <id> <revisionId> <path>")
  .description("print one file (e.g. SKILL.md) of a skill plugin's version")
  .action(
    run(async (id: string, revisionId: string, path: string) => {
      process.stdout.write(await pluginsLib.readPluginFile(id, revisionId, path));
    }),
  );

for (const [verb, off] of [["off", true], ["on", false]] as const) {
  plugins
    .command(`${verb} <id>`)
    .description(off ? "switch a plugin off for one agent (--agent) or one chat (--session); the workspace and every other chat keep it" : "undo `sky plugins off` for that agent or chat")
    .option("--agent <id>", "the agent")
    .option("--session <id>", "the chat")
    .option("--json", "print the answer as JSON")
    .action(
      run(async (id: string, opts: { agent?: string; session?: string; json?: boolean }) => {
        const answer = await pluginsLib.setPluginOff(id, opts, off);
        console.log(opts.json ? JSON.stringify(answer) : pluginsLib.renderOff(answer));
      }),
    );
}

plugins
  .command("request <id>")
  .description("ask the chat's owner for what a plugin still needs in one chat: switch it back on, add it, or sign in")
  .requiredOption("--session <id>", "the chat that needs it")
  .option("--json", "print the answer as JSON")
  .action(
    run(async (id: string, opts: { session: string; json?: boolean }) => {
      const answer = await pluginsLib.requestPlugin(id, opts.session);
      console.log(opts.json ? JSON.stringify(answer) : pluginsLib.renderRequest(answer));
    }),
  );

const pluginsDraft = plugins
  .command("draft")
  .description("draft a plugin from a folder in a task's files (plugins/<name>), or read a draft; only a person installs it")
  .argument("[path]", "the folder in the task's files: plugins/<name>")
  .option("--task <id>", "the task (or a session of it) whose files hold the folder")
  .option("--json", "print the answer as JSON")
  .action(
    run(async (path: string | undefined, opts: { task?: string; json?: boolean }) => {
      if (!path || !opts.task) throw new Error("Usage: sky plugins draft <plugins/name> --task <id>");
      const answer = await pluginsLib.draftPlugin(path, opts.task);
      console.log(opts.json ? JSON.stringify(answer) : pluginsLib.renderDraft(answer));
    }),
  );
pluginsDraft
  .command("show <id>")
  .description("read one of your plugin drafts: its latest revision, effects, problems and every revision")
  .action(run(async (id: string) => console.log(JSON.stringify(await pluginsLib.readPluginDraft(id), null, 2))));

const pluginsTest = plugins
  .command("test")
  .description("test one revision of your plugin draft: each tool sample runs with its writes rehearsed, never sent")
  .argument("[id]", "the draft id (draft:<id>)")
  .option("--revision <sha256>", "the revision drafting answered")
  .option("--json", "print the answer as JSON")
  .action(
    run(async (id: string | undefined, opts: { revision?: string; json?: boolean }) => {
      if (!id || !opts.revision) throw new Error("Usage: sky plugins test <draft id> --revision <sha256:...>");
      const answer = await pluginsLib.testPluginDraft(id, opts.revision);
      console.log(opts.json ? JSON.stringify(answer) : pluginsLib.renderTest(answer));
    }),
  );
plugins
  .command("propose <id>")
  .description("propose a tested revision of your plugin draft to its person: one card with Install and Not now; only the person installs")
  .requiredOption("--revision <sha256>", "a revision with a passing test run")
  .option("--target <target>", "me (the only one available yet)", "me")
  .option("--note <text>", "one line for the card")
  .option("--json", "print the answer as JSON")
  .action(
    run(async (id: string, opts: { revision: string; target: string; note?: string; json?: boolean }) => {
      const answer = await pluginsLib.proposePluginDraft(id, opts.revision, { target: opts.target, note: opts.note });
      console.log(opts.json ? JSON.stringify(answer) : pluginsLib.renderPropose(answer));
    }),
  );

pluginsTest
  .command("show <id> <run>")
  .description("read one test run of your plugin draft")
  .action(run(async (id: string, runId: string) => console.log(pluginsLib.renderTest(await pluginsLib.readPluginTest(id, runId)))));

plugins
  .command("share <id>")
  .description("share your app connection (app:<slug>) with a workspace's chats, or with --api-key let one of its keys call through it")
  .requiredOption("--workspace <slug>", "the workspace")
  .option("--api-key <id>", "one API key of that workspace (select the workspace with --workspace on sky too)")
  .option("--all-keys", "every API key of that workspace, instead of one")
  .option("--connection <id>", "which connection, when you have several for the app")
  .action(
    run(async (id: string, opts: { workspace: string; apiKey?: string; allKeys?: boolean; connection?: string }) => {
      console.log(JSON.stringify(await pluginsLib.sharePlugin(id, opts)));
    }),
  );

plugins
  .command("when-to-use <id> [note]")
  .description("say when agents should use one of your accounts of an app (app:<slug>), e.g. \"work email\"; --clear removes it")
  .requiredOption("--connection <id>", "the account (sky plugins list --include connections)")
  .option("--clear", "remove the note")
  .action(
    run(async (id: string, note: string | undefined, opts: { connection: string; clear?: boolean }) => {
      if (!opts.clear && !note?.trim()) throw new Error("Give the note, or --clear to remove it.");
      console.log(JSON.stringify(await pluginsLib.setPluginWhenToUse(id, opts.connection, opts.clear ? null : note!.trim())));
    }),
  );

plugins
  .command("shares <id>")
  .description("where your connections of an app (app:<slug>) are shared: each workspace and API key, with the calls made through it")
  .option("--connection <id>", "only this connection")
  .option("--json", "print the answer as JSON")
  .action(
    run(async (id: string, opts: { connection?: string; json?: boolean }) => {
      const answer = await pluginsLib.pluginShares(id, opts.connection);
      console.log(opts.json ? JSON.stringify(answer) : pluginsLib.renderShares(answer));
    }),
  );

plugins
  .command("call <id>")
  .description("call an app API through a connection, or a declared action of an installed Plugin")
  .option("--url <url>", "the https address for an app call")
  .option("--action <id>", "a declared Plugin view action")
  .option("--view <id>", "the view when an action id occurs in several views")
  .option("--session <id>", "the Session the Plugin action addresses")
  .option("--input <json>", "text fields for the declared action", "{}")
  .option("--request-id <id>", "reuse this id with the same action input when retrying")
  .option("--method <method>", "GET, POST, …", "GET")
  .option("--header <name:value...>", "a request header (repeatable)")
  .option("--body <text>", "the request body")
  .option("--connection <id>", "which connection, when the key can use several of the app")
  .action(
    run(async (id: string, opts: { url?: string; action?: string; view?: string; session?: string; input: string; requestId?: string; method?: string; header?: string[]; body?: string; connection?: string }) => {
      if (opts.action) {
        if (opts.url || !opts.session) throw new Error("Use --action with --session, and omit --url");
        console.log(JSON.stringify(await pluginsLib.callDeclaredPluginAction(id, { action: opts.action, view: opts.view, session: opts.session, input: JSON.parse(opts.input), requestId: opts.requestId })));
        return;
      }
      if (!opts.url) throw new Error("An app call requires --url");
      const headers = Object.fromEntries((opts.header ?? []).map((pair) => [pair.slice(0, pair.indexOf(":")).trim(), pair.slice(pair.indexOf(":") + 1).trim()]).filter(([name]) => name));
      console.log(JSON.stringify(await pluginsLib.callPlugin(id, { url: opts.url, method: opts.method, headers, body: opts.body, connection: opts.connection })));
    }),
  );

plugins
  .command("export <id>")
  .description("write a plugin (plugin:files, plugin:artifacts, plugin:browser-use, bundle:<name>, skill:<id>, mcp:<id>; apps and tools export the AgentSky plugin) as Claude Code, Codex or Grok's own package, or as config for any MCP client")
  .option("--target <target>", "the agent platform: claude-code | codex | grok | mcp")
  .option("--format <format>", "the older spelling of --target: codex | claude | grok")
  .option("--out <dir>", "the folder to write it to (default: ./<name>)")
  .option("--json", "print the files as JSON instead of writing them")
  .action(
    run(async (id: string, opts: { target?: string; format?: string; out?: string; json?: boolean }) => {
      const target = opts.target ?? opts.format;
      if (!target) throw new Error("Pass --target claude-code, codex, grok or mcp");
      const exported = await pluginsLib.exportPlugin(id, target);
      if (opts.json) return void console.log(JSON.stringify(exported));
      const dir = opts.out ?? exported.name;
      const written = pluginsLib.writeExportFiles(dir, exported.files);
      console.log(`Wrote ${exported.plugin_id} as the ${exported.target ?? target} plugin ${exported.name} (${written.length} files) to ${dir}.`);
      console.log(USE_EXPORT[exported.target ?? target]?.(dir) ?? "");
    }),
  );

/** How each platform takes an exported folder; the key comes from AGENTSKY_API_KEY in every one. */
const USE_EXPORT: Record<string, (dir: string) => string> = {
  "claude-code": (dir) => `Use it: claude --plugin-dir ${dir} (with AGENTSKY_API_KEY set)`,
  claude: (dir) => `Use it: claude --plugin-dir ${dir} (with AGENTSKY_API_KEY set)`,
  codex: (dir) => `Use it: append ${dir}/codex-config.toml to ~/.codex/config.toml, or codex plugin marketplace add with sky plugins marketplace --target codex`,
  grok: (dir) => `Use it: grok plugin install ${dir} --trust, or send ${dir}/xai-remote-mcp.json's tools to the xAI Responses API`,
  mcp: (dir) => `Use it: ${dir}/mcp.json for any MCP client, ${dir}/cursor-mcp.json as .cursor/mcp.json, ${dir}/acp-mcp-servers.json in an ACP session/new`,
};

plugins
  .command("import <path>")
  .description("add another agent platform's plugin as AgentSky plugins: a Claude Code or Codex plugin folder, a Codex config.toml, an mcp.json (generic, Cursor, ACP or xAI) or a folder sky plugins export wrote; skills and remote MCP servers map 1:1")
  .option("--dry-run", "print what it would add and leave out, and add nothing")
  .option("--json", "print the plan and the results as JSON")
  .action(
    run(async (path: string, opts: { dryRun?: boolean; json?: boolean }) => {
      const plan = planImport(path);
      const results = opts.dryRun ? [] : await pluginsLib.runImport(plan);
      if (opts.json) return void console.log(JSON.stringify({ plan, results }, null, 2));
      console.log(`${plan.name} (${plan.format}): ${plan.skills.length} skills, ${plan.servers.length} remote MCP servers${plan.core ? `, the core plugin ${plan.core}` : ""}.`);
      for (const skill of plan.skills) console.log(`  skill ${skill.name}`);
      for (const server of plan.servers) console.log(`  MCP server ${server.name} ${server.url}${server.tokenEnv ? ` (key from ${server.tokenEnv})` : ""}`);
      for (const skipped of plan.skipped) console.log(`  left out ${skipped.part}: ${skipped.reason}`);
      for (const result of results) console.log(`  ${result.part}: ${result.result}${result.plugin_id ? ` ${result.plugin_id}` : ""}${result.detail ? ` — ${result.detail}` : ""}`);
    }),
  );

plugins
  .command("marketplace")
  .description("write your workspace's plugins as a marketplace folder for Codex, Claude Code or Grok; `sky setup plugins` writes and installs them in every agent on this machine")
  .requiredOption("--format <format>", "the marketplace format: codex | claude | grok")
  .option("--out <dir>", "the folder to write it to (default: ./<name>)")
  .option("--json", "print the files as JSON instead of writing them")
  .action(
    run(async (opts: { format: string; out?: string; json?: boolean }) => {
      const market = await pluginsLib.exportMarketplace(opts.format);
      if (opts.json) return void console.log(JSON.stringify(market));
      const dir = opts.out ?? market.name;
      pluginsLib.writeExportFiles(dir, market.files);
      const add = opts.format === "codex" ? "codex plugin marketplace add" : opts.format === "grok" ? "grok plugin marketplace add" : "claude plugin marketplace add";
      console.log(`Wrote the marketplace ${market.name} with ${market.plugins.length} plugins to ${dir}. Add it: ${add} ${dir}`);
      for (const skipped of market.skipped) console.log(`  left out ${skipped.plugin_id}: ${skipped.reason}`);
    }),
  );

plugins
  .command("unshare <id>")
  .description("stop sharing your app connection (app:<slug>) with a workspace's chats, or with --api-key take back that key's access")
  .requiredOption("--workspace <slug>", "the workspace")
  .option("--api-key <id>", "one API key of that workspace (select the workspace with --workspace on sky too)")
  .option("--all-keys", "the grant to every API key of that workspace")
  .option("--connection <id>", "which connection, when you have several for the app (an owner or admin may name a member's)")
  .action(
    run(async (id: string, opts: { workspace: string; apiKey?: string; allKeys?: boolean; connection?: string }) => {
      console.log(JSON.stringify(await pluginsLib.unsharePlugin(id, opts)));
    }),
  );

plugins
  .command("answer <id>")
  .description("choose which agent answers a chat app (chat:<platform>): --agent uses its default chat, or --session names one")
  .option("--agent <id>", "the agent")
  .option("--session <id>", "the chat")
  .option("--connection <id>", "which chat-app connection, when you have several")
  .action(
    run(async (id: string, opts: { agent?: string; session?: string; connection?: string }) => {
      const answer = await pluginsLib.answerPlugin(id, opts);
      console.log(`${answer.plugin_id} (${answer.connection_id}) is answered by ${answer.session_id}.`);
    }),
  );

plugins
  .command("rollback <id> <revision>")
  .description("restore a saved bundle version while checking its current active revision")
  .requiredOption("--expected-revision <id>", "active_revision from sky plugins revisions bundle:<name>")
  .action(run(async (id: string, revision: string, opts: { expectedRevision: string }) => {
    console.log(JSON.stringify(await pluginsLib.rollbackPlugin(id, revision, opts.expectedRevision)));
  }));

for (const [verb, enabled] of [["enable", true], ["disable", false]] as const) {
  plugins
    .command(`${verb} <name>`)
    .description(enabled ? "switch a plugin back on for the workspace: a plugin pack's skills attach to new sessions again; a pre-installed view or chat app (view:story, chat:slack) is on again, and installed again if it was uninstalled" : "switch a plugin off for the workspace: a plugin pack's skills stop attaching and its sessions refuse to start; a pre-installed view leaves the panel and a chat app stops answering, keeping everything they made")
    .action(
      run(async (name: string) => {
        await api("PATCH", `/plugins/${encodeURIComponent(name)}`, { enabled });
        console.log(`${name} is ${enabled ? "on" : "off"}.`);
      }),
    );
}

plugins
  .command("run <name> <message>")
  .description("start a plugin session: only that plugin's skills and MCP servers, and connected apps limited to the ones it declared")
  .option("--agent <id>", "the agent to run (default: the workspace's Sky)")
  .option("--json", "print the created session as JSON")
  .action(
    run(async (name: string, message: string, opts: { agent?: string; json?: boolean }) => {
      const session = await api<{ id: string }>("POST", `/plugins/${encodeURIComponent(name)}/sessions`, { message, ...(opts.agent ? { agent: opts.agent } : {}) });
      if (opts.json) return void console.log(JSON.stringify(session));
      console.log(`Started ${session.id} for ${name}. Follow it: sky session read ${session.id} --wait`);
    }),
  );

plugins
  .command("policy <name> <policy>")
  .description("workspace owners and admins: recommended | default | blocked | none (default installs it now)")
  .option("--source <source>", "where a default plugin installs from (github:owner/repo[/path][@ref])")
  .action(
    run(async (name: string, policy: string, opts: { source?: string }) => {
      const value = policy === "none" ? null : policy;
      const result = await api<{ name: string; policy: string | null; installed?: { name: string } }>("PUT", `/plugins/${encodeURIComponent(name)}/policy`, { policy: value, ...(opts.source ? { source: opts.source } : {}) });
      console.log(`${result.name}: ${result.policy ?? "no policy"}${result.installed ? " (installed)" : ""}`);
    }),
  );

const market = plugins.command("market").description("Claude Code marketplaces the workspace lists plugins from");

market
  .command("list")
  .description("every plugin the workspace's marketplaces list, with its install source, policy and whether it is installed")
  .option("--json", "print the marketplaces as JSON")
  .action(
    run(async (opts: { json?: boolean }) => {
      const { marketplaces } = await api<{ marketplaces: { source: string; name: string; error?: string; plugins: { name: string; description: string; source: string | null; policy: string | null; installed: boolean }[] }[] }>("GET", "/plugins/marketplaces");
      if (opts.json) return void console.log(JSON.stringify(marketplaces));
      for (const m of marketplaces) {
        console.log(`${m.name} (${m.source})${m.error ? `: ${m.error}` : ""}`);
        for (const p of m.plugins) console.log(`  ${p.installed ? "●" : "○"} ${p.name}${p.policy ? ` [${p.policy}]` : ""}  ${p.source ?? "(not on GitHub)"}  ${p.description.slice(0, 80)}`);
      }
    }),
  );

market
  .command("add <source>")
  .description("workspace owners and admins: list plugins from a folder holding .claude-plugin/marketplace.json")
  .action(
    run(async (source: string) => {
      const m = await api<{ name: string; source: string; plugins: unknown[] }>("POST", "/plugins/marketplaces", { source });
      console.log(`Added ${m.name} (${m.source}): ${m.plugins.length} plugins.`);
    }),
  );

market
  .command("rm <source>")
  .description("workspace owners and admins: stop listing a marketplace (installed plugins stay)")
  .action(
    run(async (source: string) => {
      await api("DELETE", `/plugins/marketplaces?source=${encodeURIComponent(source)}`);
      console.log(`Removed ${source}.`);
    }),
  );

const skills = program.command("skills").description("attach a skill to an agent (sky skills attach, or [[skills]] in agent.toml) and read skill usage; the store itself is `sky plugins` (skill:<id>)");

skills
  .command("upload <dir>")
  .description("deprecated: sky plugins upload <dir>")
  .option("--name <name>", "display name (default: the directory's name)")
  .option("--json", "print the stored skill as JSON")
  .action(
    run(async (dir: string, opts: { name?: string; json?: boolean }) => {
      pluginsLib.deprecatedCommand("skills upload", `upload ${dir}`);
      const { skill } = await pluginsLib.uploadSkillPlugin(dir, opts.name);
      if (opts.json) {
        console.log(JSON.stringify(skill));
        return;
      }
      console.log(`Uploaded ${skill.id} (${skill.displayName ?? dir}). Attach it: sky skills attach ${skill.id} --agent <id>, or in agent.toml:`);
      console.log(`  [[skills]]\n  type = "skill"\n  skillId = "${skill.id}"`);
    }),
  );

skills
  .command("list")
  .description("deprecated: sky plugins list --view yours --source skill")
  .action(
    run(async () => {
      pluginsLib.deprecatedCommand("skills list", "list --view yours --source skill");
      console.log(pluginsLib.renderPluginList(await pluginsLib.listPluginResources({ view: "yours", source: "skill" })));
    }),
  );

skills
  .command("lookup <query>")
  .description("find a skill: yours, this workspace, the platform, then Market")
  .action(
    run(async (query: string) => {
      const { matches } = await api<{ matches: { layer: string; name: string; description: string }[] }>("GET", `/skills/lookup?q=${encodeURIComponent(query)}`);
      if (!matches.length) return void console.log("no skill found");
      for (const match of matches) console.log(`${match.layer.padEnd(10)} ${match.name}  ${match.description}`);
    }),
  );

skills
  .command("mine")
  .description("your own skills, which follow you to every workspace")
  .action(
    run(async () => {
      const { skills: mine } = await api<{ skills: { id: string; name: string | null; base_skill_id: string | null }[] }>("GET", "/skills/personal");
      if (!mine.length) return void console.log("no personal skills");
      for (const skill of mine) console.log(`${skill.id}  ${skill.name ?? ""}${skill.base_skill_id ? "  (your change to a shared skill)" : ""}`);
    }),
  );

skills
  .command("save <file>")
  .description("save a SKILL.md as your own skill; the same name adds a version")
  .action(
    run(async (file: string) => {
      const { skill } = await api<{ skill: { id: string } }>("POST", "/skills/personal", { skill_md: readFileSync(file, "utf8") });
      console.log(`recorded as ${skill.id}`);
    }),
  );

skills
  .command("overlay <skill> <text>")
  .description("change a skill for yourself; its updates keep arriving")
  .action(
    run(async (skillId: string, text: string) => {
      const { overlay } = await api<{ overlay: { skill_id: string } }>("POST", `/skills/${encodeURIComponent(skillId)}/overlay`, { text });
      console.log(overlay.skill_id);
    }),
  );

skills
  .command("promote <skill>")
  .description("add your own skill to this workspace")
  .action(
    run(async (skillId: string) => {
      const { skill } = await api<{ skill: { id: string } }>("POST", `/skills/${encodeURIComponent(skillId)}/promote`);
      console.log(`added as ${skill.id}`);
    }),
  );

skills
  .command("restore <skill>")
  .description("bring back a skill the daily review retired, with its versions")
  .action(
    run(async (skillId: string) => {
      const { skill } = await api<{ skill: { id: string; status: string } }>("POST", `/skills/${encodeURIComponent(skillId)}/restore`);
      console.log(`${skill.id} ${skill.status}`);
    }),
  );

for (const [verb, blurb] of [
  ["attach", "add a stored skill to an agent; its new sessions load it"],
  ["detach", "remove a skill from an agent; its new sessions no longer load it"],
] as const) {
  skills
    .command(`${verb} <skill>`)
    .description(blurb)
    .requiredOption("--agent <id>", "the agent")
    .action(
      run(async (skillId: string, opts: { agent: string }) => {
        const outcome = await setAgentSkill(opts.agent, skillId, verb);
        if (outcome === "unchanged") console.log(`${skillId} is ${verb === "attach" ? "already" : "not"} attached to ${opts.agent}`);
        else console.log(`${verb === "attach" ? "Attached" : "Detached"} ${skillId} ${verb === "attach" ? "to" : "from"} ${opts.agent} — new sessions ${verb === "attach" ? "load it" : "no longer load it"}; running sessions keep the skills they started with`);
      }),
    );
}

skills
  .command("usage")
  .description("view and miss counts per skill name in this workspace")
  .option("--since <iso>", `start date (ISO 8601); default is the last 30 days`)
  .option("--json", "print JSON")
  .action(
    run(async (opts: { since?: string; json?: boolean }) => {
      const summary = await getSkillUsage(opts.since);
      if (opts.json) {
        console.log(JSON.stringify(summary, null, 2));
        return;
      }
      if (!summary.skills.length) {
        console.log("No skill usage recorded in this period.");
      } else {
        console.log(`${"NAME".padEnd(32)} ${"USES".padStart(6)} ${"VIEWS".padStart(6)} ${"MISSES".padStart(7)}  LAST SEEN`);
        for (const s of summary.skills) {
          console.log(`${s.name.padEnd(32)} ${String(s.uses ?? 0).padStart(6)} ${String(s.views).padStart(6)} ${String(s.misses).padStart(7)}  ${s.lastSeen.slice(0, 10)}`);
        }
      }
      if (summary.topMissed.length) {
        console.log("\nTop missed:");
        for (const m of summary.topMissed) console.log(`  ${m.name} (${m.misses})`);
      }
    }),
  );

type ReflectionProposal = {
  id: string; session_id: string; kind: string; status: string; path: string | null;
  target_skill_id: string | null; payload: { name?: string; why?: string; content?: string }; created_at: string;
};

async function decideReflection(id: string, verb: "approve" | "reject" | "rollback") {
  const { reflection_proposal: p } = await api<{ reflection_proposal: ReflectionProposal }>("POST", `/reflection_proposals/${encodeURIComponent(id)}/${verb}`);
  console.log(`${p.id} ${p.status}`);
}

const routing = program
  .command("routing")
  .description("who a question or piece of work goes to, and under which rules");

routing
  .command("show")
  .description("the current policy")
  .action(run(async () => console.log(JSON.stringify(await api("GET", "/routing_policy"), null, 2))));

routing
  .command("set <file>")
  .description("save a new version of the policy from a JSON file; owner or admin")
  .action(
    run(async (file: string) => {
      const saved = await api<{ version: number }>("PUT", "/routing_policy", JSON.parse(readFileSync(file, "utf8")));
      console.log(`version ${saved.version}`);
    }),
  );

routing
  .command("decisions")
  .description("recent decisions and the rule each relied on")
  .option("--disposition <disposition>", "routed, would_route, ignored or unavailable")
  .action(
    run(async (opts: { disposition?: string }) => {
      const { decisions } = await api<{ decisions: { created_at: string; disposition: string; recipient: string | null; basis: string | null; rule_id: string | null; policy_version: number | null }[] }>(
        "GET", `/routing_decisions${opts.disposition ? `?disposition=${encodeURIComponent(opts.disposition)}` : ""}`);
      for (const d of decisions) console.log(`${d.created_at}  ${d.disposition}  ${d.recipient ?? "-"}  ${d.basis ?? "-"}  rule ${d.rule_id ?? "-"} v${d.policy_version ?? "-"}`);
    }),
  );

routing
  .command("who")
  .description("who a request goes to under the policy")
  .option("--named <ref>", "user:<id> or agent:<id>")
  .option("--area <id>", "an owner row's id")
  .option("--accountable <ref>", "the task's accountable person")
  .action(run(async (opts: { named?: string; area?: string; accountable?: string }) => console.log(JSON.stringify(await api("POST", "/routing_policy/resolve", opts), null, 2))));

const reflections = program
  .command("reflections")
  .description("skill and lesson changes proposed after finished sessions; an owner or admin approves each one");

reflections
  .command("list")
  .description("the workspace's proposals, newest first (default: pending)")
  .option("--status <status>", "pending, approved, rejected, superseded, applied or rolled_back", "pending")
  .option("--json", "print JSON")
  .action(
    run(async (opts: { status: string; json?: boolean }) => {
      const { reflection_proposals: list } = await api<{ reflection_proposals: ReflectionProposal[] }>(
        "GET", `/reflection_proposals?status=${encodeURIComponent(opts.status)}`);
      if (opts.json) return void console.log(JSON.stringify(list, null, 2));
      if (!list.length) return void console.log(`no ${opts.status} proposals`);
      for (const p of list) {
        const target = p.kind === "save_lesson" ? p.path : p.kind === "create_skill" ? `new skill ${p.payload.name}` : `skill ${p.target_skill_id}`;
        console.log(`${p.id}  ${p.kind}  ${target}  from ${p.session_id}\n  ${p.payload.why ?? ""}`);
      }
    }),
  );

reflections
  .command("approve <id>")
  .description("write the proposal through the skill or memory store")
  .action(run(async (id: string) => decideReflection(id, "approve")));

reflections
  .command("reject <id>")
  .description("decline the proposal; nothing is written")
  .action(run(async (id: string) => decideReflection(id, "reject")));

reflections
  .command("rollback <id>")
  .description("undo an automatic skill change, restoring the previous version")
  .action(run(async (id: string) => decideReflection(id, "rollback")));

// ---------------------------------------------------------------------------
// artifact — a named, versioned result published from a task's files
// ---------------------------------------------------------------------------
const library = program.command("library").description("your artifact Library on agentsky.dev: files and sites your agents saved or you uploaded");

library
  .command("list")
  .description("your Library, newest first")
  .option("--search <text>", "only names that match")
  .option("--cursor <cursor>", "the next page")
  .option("--json", "print as JSON")
  .action(
    run(async (opts: { search?: string; cursor?: string; json?: boolean }) => {
      const page = await libraryLib.listLibrary({ q: opts.search, cursor: opts.cursor });
      if (opts.json) { console.log(JSON.stringify(page, null, 2)); return; }
      if (!page.artifacts.length) console.log("no artifacts");
      for (const a of page.artifacts) console.log(libraryLib.renderLibraryArtifact(a));
      if (page.nextCursor) console.log(`more: --cursor ${page.nextCursor}`);
    }),
  );

library
  .command("upload <path>")
  .description("save a file from this computer to your Library")
  .option("--workspace <key>", "place it in this workspace")
  .option("--session <id>", "save it as a result of this conversation of yours; the same name there saves a new version")
  .action(
    run(async (path: string, opts: { workspace?: string; session?: string }) => {
      const bytes = readFileSync(path);
      const { artifact } = await libraryLib.uploadToLibrary({ bytes, name: basename(path), mediaType: "application/octet-stream" }, crypto.randomUUID(), opts.workspace, opts.session);
      console.log(libraryLib.renderLibraryArtifact(artifact));
    }),
  );

library
  .command("show <id>")
  .description("one artifact and its saved versions")
  .action(run(async (id: string) => { console.log(JSON.stringify(await libraryLib.getLibraryArtifact(id), null, 2)); }));

library
  .command("delete <id>")
  .description("delete your artifact with all its versions")
  .action(
    run(async (id: string) => {
      const { currentVersion } = await libraryLib.getLibraryArtifact(id);
      await libraryLib.deleteLibraryArtifact(id, currentVersion ?? 0);
      console.log(`deleted ${id}`);
    }),
  );

for (const [verb, enabled, description] of [
  ["share", true, "turn on the artifact's public link"],
  ["unshare", false, "turn off the artifact's public link"],
] as const) {
  library
    .command(`${verb} <id>`)
    .description(description)
    .action(run(async (id: string) => { const state = await libraryLib.shareLibraryArtifact(id, enabled); console.log(state.url ?? `${verb}: ${id}`); }));
}

library
  .command("place <id> <workspace>")
  .description("place your artifact in a workspace, or \"me\" to take it back to you alone")
  .action(run(async (id: string, workspace: string) => { await libraryLib.placeLibraryArtifact(id, workspace === "me" ? null : workspace); console.log(`placed ${id}`); }));

library
  .command("download <id> <out>")
  .description("save one version's bytes to a file")
  .option("--version <n>", "a saved version (the current one when omitted)")
  .action(
    run(async (id: string, out: string, opts: { version?: string }) => {
      const { bytes } = await libraryLib.downloadLibraryArtifact(id, opts.version ? Number(opts.version) : undefined);
      writeFileSync(out, bytes);
      console.log(`wrote ${bytes.length} bytes to ${out}`);
    }),
  );

libraryLib.registerLibraryLinkCommands(library);
registerLibrarySkillCommands(library);

const todos = program.command("todos").description("to-dos: the checklist items of your Library documents (- [ ] text @who YYYY-MM-DD)");

todos
  .command("list")
  .description("open to-dos assigned to you, or unassigned in your documents")
  .option("--workspace", "every to-do in documents you can read, not only yours")
  .option("--status <status>", "open, done or all", "open")
  .option("--due <when>", "any, overdue, today, week or none", "any")
  .option("--source <artifactId>", "only this document's to-dos")
  .option("--today <date>", "YYYY-MM-DD; keep the first page date when continuing across midnight")
  .option("--cursor <cursor>", "next_cursor from the previous page; repeat the same filters")
  .option("--json", "print as JSON")
  .action(
    run(async (opts: { workspace?: boolean; status: "open" | "done" | "all"; due: string; source?: string; cursor?: string; today?: string; json?: boolean }) => {
      const page = await todosLib.listTodos({ scope: opts.workspace ? "workspace" : "mine", status: opts.status, due: opts.due, source: opts.source, cursor: opts.cursor, today: opts.today });
      if (opts.json) { console.log(JSON.stringify(page, null, 2)); return; }
      if (!page.todos.length) console.log(page.next_cursor ? "no matching to-dos on this page" : "no to-dos");
      for (const todo of page.todos) console.log(todosLib.renderTodo(todo));
      if (page.next_cursor) console.log(`More documents or items remain. Repeat these filters with --cursor ${page.next_cursor}`);
      if (page.unavailable_source_count) console.log(`${page.unavailable_source_count} document(s) could not be read; this list is incomplete.`);
    }),
  );

for (const [verb, done, description] of [
  ["done", true, "tick a to-do; its document saves a new version"],
  ["reopen", false, "untick a to-do; its document saves a new version"],
] as const) {
  todos
    .command(`${verb} <id>`)
    .description(description)
    .action(run(async (id: string) => { const { todo, revision } = await todosLib.setTodoDone(id, done); console.log(`${todosLib.renderTodo(todo)}  (version ${revision})`); }));
}

const tracking = program.command("tracking").description("tracking boards: every outcome on one delivery ladder, checked against evidence");

tracking
  .command("open")
  .description("open your own board, or the team board, making it on first use; opening your board starts its paid check")
  .option("--team", "open the workspace's team board")
  .action(run(async (opts: { team?: boolean }) => { console.log(trackingLib.renderBoard((await trackingLib.openDefaultBoard(opts.team ? "team" : "personal")).board)); }));

tracking
  .command("start [scope...]")
  .description("start a board, private to you and paid from your balance unless --team, with the routine that checks it every half hour")
  .option("--team", "open it to everyone in the workspace, paid from its wallet")
  .action(run(async (scope: string[], opts: { team?: boolean }) => { console.log(trackingLib.renderBoard((await trackingLib.startTracking(scope.join(" ") || undefined, opts.team ? "team" : "personal")).board)); }));

tracking
  .command("report <source-id> <title...>")
  .description("put a session on this computer on your own board; the same source id updates its item")
  .option("--now <text>", "where it stands")
  .option("--link <label=url...>", "https links")
  .action(run(async (sourceId: string, title: string[], opts: { now?: string; link?: string[] }) => {
    const { reported, item_id: item } = await trackingLib.reportTracking(sourceId, title.join(" "), opts);
    console.log(reported ? `Reported as ${item}.` : "Nothing was reported: you have no Sky in this workspace, or your boards are stopped.");
  }));

tracking
  .command("list")
  .description("your boards, and how a writer states an item with --method")
  .option("--method", "print the method writers follow")
  .action(run(async (opts: { method?: boolean }) => {
    const { boards, method } = await trackingLib.listTracking();
    if (opts.method) return void console.log(method);
    if (!boards.length) console.log("No boards. `sky tracking start <scope>` starts one.");
    for (const board of boards) console.log(trackingLib.renderBoard(board));
  }));

tracking
  .command("show <board>")
  .description("one board's items")
  .option("--json", "print as JSON")
  .action(run(async (board: string, opts: { json?: boolean }) => {
    const found = await trackingLib.readTracking(board);
    if (opts.json) return void console.log(JSON.stringify(found, null, 2));
    console.log(trackingLib.renderBoard(found.board));
    for (const item of found.items) console.log(trackingLib.renderItem(item));
  }));

tracking
  .command("set <board> <item>")
  .description("state where an item stands; it reads as stated until the routine checks it")
  .option("--title <title>", "the outcome in plain words; needed for a new item")
  .option("--stage <stage>", "planned, in_progress, awaiting_merge, merged or live; needed for a new item")
  .option("--lane <lane>", "the product or area")
  .option("--now <text>", "where it stands")
  .option("--gap <text>", "what is missing")
  .option("--owner <name>", "who has it")
  .option("--ask <text>", "with --needs-you: the one thing the person must do")
  .option("--needs-you", "only the person can move it")
  .option("--no-needs-you", "the person no longer needs to act")
  .option("--stuck", "no live owner or trigger is moving it")
  .option("--no-stuck", "it is moving again")
  .option("--link <label=url...>", "https links, as label=url")
  .action(run(async (board: string, item: string, opts: trackingLib.ItemOptions) => {
    console.log(trackingLib.renderItem((await trackingLib.setTrackingItem(board, item, opts)).item));
  }));

tracking
  .command("remove <board> <item>")
  .description("take an item off the board")
  .action(run(async (board: string, item: string) => { await trackingLib.removeTrackingItem(board, item); console.log("Removed."); }));

tracking
  .command("stop <board>")
  .description("stop checking a board; it stays, and starting the same scope resumes it")
  .action(run(async (board: string) => { console.log(trackingLib.renderBoard((await trackingLib.stopTracking(board)).board)); }));

const items = program.command("items").description("action items: what stands and what you must do, from every source");

items
  .command("list")
  .description("needs you first, then working, proposed and done")
  .option("--state <state...>", "proposed, working, needs_you or done")
  .option("--kind <kind...>", "only these kinds, such as question, todo or document_proposal")
  .option("--source <id>", "only this session's or document's items")
  .option("--limit <n>", "up to 100")
  .option("--cursor <cursor>", "next_cursor from the previous page; repeat the same filters")
  .option("--json", "print as JSON")
  .action(
    run(async (opts: { state?: string[]; kind?: string[]; source?: string; limit?: string; cursor?: string; json?: boolean }) => {
      const page = await itemsLib.listItems(opts);
      if (opts.json) { console.log(JSON.stringify(page, null, 2)); return; }
      if (!page.data.length) console.log("nothing here");
      for (const item of page.data) console.log(itemsLib.renderItem(item));
      if (page.next_cursor) console.log(`More remain. Repeat these filters with --cursor ${page.next_cursor}`);
      if (page.partial?.length) console.log(`Could not read: ${page.partial.join(", ")}. This list is incomplete.`);
    }),
  );

items
  .command("act <id>")
  .description("run an item's action; one that sends something or spends money stays with you in the app")
  .option("--option <id>", "the option to answer with")
  .option("--text <text>", "the answer, where free text is allowed")
  .option("--engine <agentType>", "who starts, for a Start")
  .option("--model <llm>", "the model they run")
  .option("--json", "print as JSON")
  .action(
    run(async (id: string, opts: { option?: string; text?: string; engine?: string; model?: string; json?: boolean }) => {
      const result = await itemsLib.actOnItem(id, opts);
      console.log(opts.json ? JSON.stringify(result, null, 2) : itemsLib.renderActed(result));
    }),
  );

items
  .command("propose <documentId> <title>")
  .description("offer work on a document; it waits for Start")
  .option("--detail <text>", "more about it")
  .option("--json", "print as JSON")
  .action(
    run(async (documentId: string, title: string, opts: { detail?: string; json?: boolean }) => {
      const { item } = await itemsLib.proposeItem(documentId, title, opts.detail);
      console.log(opts.json ? JSON.stringify(item, null, 2) : itemsLib.renderItem(item));
    }),
  );

const asks = program.command("asks").description("asks: everything waiting on you, one each, and answering one from here");

asks
  .command("list")
  .description("what waits on you: who is waiting, what is needed, and how to answer")
  .option("--kind <kind...>", "only these kinds, such as question, spend or failure")
  .option("--source <id>", "only this session's or document's asks")
  .option("--limit <n>", "up to 100")
  .option("--cursor <cursor>", "next_cursor from the previous page; repeat the same filters")
  .option("--json", "print as JSON")
  .action(
    run(async (opts: { kind?: string[]; source?: string; limit?: string; cursor?: string; json?: boolean }) => {
      const page = await asksLib.listAsks(opts);
      if (opts.json) { console.log(JSON.stringify(page, null, 2)); return; }
      if (!page.data.length) console.log("Nothing is waiting on you.");
      for (const ask of page.data) console.log(asksLib.renderAsk(ask));
      if (page.next_cursor) console.log(`More remain. Repeat these filters with --cursor ${page.next_cursor}`);
      if (page.partial?.length) console.log(`Could not read: ${page.partial.join(", ")}. This list is incomplete.`);
    }),
  );

asks
  .command("answer <id>")
  .description("answer one; a payment, signature, plugin install or other approval stays with you in the app")
  .option("--option <id>", "the option to answer with")
  .option("--text <text>", "the answer, where free text is allowed")
  .option("--engine <agentType>", "who starts, for a Start")
  .option("--model <llm>", "the model they run")
  .option("--json", "print as JSON")
  .action(
    run(async (id: string, opts: { option?: string; text?: string; engine?: string; model?: string; json?: boolean }) => {
      const result = await asksLib.answerAsk(id, opts);
      console.log(opts.json ? JSON.stringify(result, null, 2) : asksLib.renderAnswered(result));
    }),
  );

const signing = program.command("signing").description("signing: ask someone to sign a document and read what they signed; no command signs");

signing
  .command("request [file]")
  .description("ask someone to sign a Markdown file, or one version of an artifact; they need no account, and only they can sign, in their own browser")
  .option("--artifact <id>", "sign a version of this artifact instead of a file: a page or Markdown result, frozen now")
  .option("--artifact-version <n>", "the artifact version to sign")
  .requiredOption("--title <title>", "the document's title")
  .option("--signer-name <name>", "who signs; required unless --link")
  .option("--signer-email <email>", "the address that proves them; required unless --link")
  .option("--link", "anyone with the link gives a name and email and signs their own copy")
  .option("--mark <mark>", "typed (default) or drawn")
  .option("--proof <proof>", "email_code (default) or account")
  .option("--legal-name <name>", "the organization they sign for")
  .option("--replaces <id>", "the request this is a new version of")
  .option("--expires-in-days <n>", "days until the request lapses (default 30)")
  .option("--json", "print as JSON")
  .action(
    run(async (file: string | undefined, opts: signingLib.RequestOptions & { json?: boolean }) => {
      const request = await signingLib.requestSignature(file, opts);
      console.log(opts.json ? JSON.stringify(request, null, 2) : signingLib.renderRequest(request));
    }),
  );

signing
  .command("list")
  .description("this workspace's signing requests")
  .option("--status <status>", "pending, signed, cancelled, replaced or expired")
  .option("--limit <n>", "how many")
  .option("--cursor <cursor>", "the next_cursor of the previous page")
  .option("--link <id>", "only who signed from this link")
  .option("--json", "print as JSON")
  .action(
    run(async (opts: { status?: string; limit?: string; cursor?: string; link?: string; json?: boolean }) => {
      const page = await signingLib.listRequests(opts);
      if (opts.json) return console.log(JSON.stringify(page, null, 2));
      for (const request of page.data) console.log(signingLib.renderRequest(request));
      if (page.next_cursor) console.log(`More remain. Repeat with --cursor ${page.next_cursor}`);
    }),
  );

signing
  .command("get <id>")
  .description("a request's status and, once signed, its signature record")
  .option("--json", "print as JSON")
  .action(
    run(async (id: string, opts: { json?: boolean }) => {
      const request = await signingLib.readRequest(id);
      console.log(opts.json ? JSON.stringify(request, null, 2) : signingLib.renderRequest(request));
    }),
  );

signing
  .command("copy <id> <file>")
  .description("save the signed document and its record as a PDF")
  .action(run(async (id: string, file: string) => {
    await signingLib.saveCopy(id, file);
    console.log(file);
  }));

signing
  .command("document <id>")
  .description("the document exactly as it is to be signed or was signed")
  .action(run(async (id: string) => console.log((await signingLib.readDocument(id)).body)));

signing
  .command("block <id>")
  .description("the HTML block to embed in an artifact page; read it again after signing for the stamp")
  .action(run(async (id: string) => console.log((await signingLib.readRequest(id)).block_html)));

signing
  .command("cancel <id>")
  .description("withdraw a request nobody has signed")
  .option("--json", "print as JSON")
  .action(
    run(async (id: string, opts: { json?: boolean }) => {
      const request = await signingLib.cancelRequest(id);
      console.log(opts.json ? JSON.stringify(request, null, 2) : signingLib.renderRequest(request));
    }),
  );

const artifact = program.command("artifact").description("artifacts: publish a task's files as a named, shareable result");

artifact
  .command("bundle <id>")
  .description("export an artifact with every committed version as an agentsky.artifact.v1 bundle (sky task import-artifact takes it)")
  .option("--out <file>", "write the bundle here instead of printing it")
  .option("--reference", "carry each body by hash only (a copy inside this deployment)")
  .option("--include-deleted", "export a deleted artifact too")
  .action(
    run(async (id: string, opts: { out?: string; reference?: boolean; includeDeleted?: boolean }) => {
      emitBundle(await api("GET", `/artifacts/${encodeURIComponent(id)}/bundle${bundleQuery({ content: opts.reference ? "reference" : undefined, include_deleted: opts.includeDeleted ? "true" : undefined })}`), opts.out, `artifact ${id}`);
    }),
  );
registerArtifactAdoptionCommands(artifact);

artifact
  .command("list")
  .description("the workspace's artifacts, or one task's with --task")
  .option("--task <task>", "only this task's artifacts")
  .action(
    run(async (opts: { task?: string }) => {
      const list = await listArtifacts(opts.task);
      if (!list.length) console.log("no artifacts");
      for (const a of list) console.log(renderArtifact(a));
    }),
  );

artifact
  .command("publish <task>")
  .description("publish paths from the task's files as a new version of the named artifact")
  .requiredOption("--name <name>", "the artifact's name; publishing the same name again adds a version")
  .requiredOption("--path <path...>", "task file paths to include")
  .option("--entry <path>", "the file a viewer opens first (default: the first path)")
  .option("--base <version>", "the version you read; refused if another version has been made since", Number)
  .option("--request-id <id>", "send the same value when retrying: the retry answers the version the first try made")
  .action(
    run(async (taskId: string, opts: { name: string; path: string[]; entry?: string; base?: number; requestId?: string }) => {
      console.log(renderArtifact(await publishArtifact(taskId, { ...opts, baseVersion: opts.base })));
    }),
  );

artifact
  .command("get <id> <path>")
  .description("read one file of an artifact; prints it, or writes it with -o")
  .option("-o, --out <path>", "where to write the bytes")
  .option("--version <n>", "read the file as that version held it (default: the current version)", Number)
  .action(
    run(async (id: string, path: string, opts: { out?: string; version?: number }) => {
      if (opts.version !== undefined && (!Number.isSafeInteger(opts.version) || opts.version < 1)) throw new Error("--version must be a positive integer");
      const bytes = await readArtifactFile(id, path, opts.version);
      if (opts.out) {
        writeFileSync(opts.out, bytes);
        console.log(`Wrote ${bytes.length} bytes to ${opts.out}`);
      } else process.stdout.write(bytes);
    }),
  );

artifact
  .command("save <id> <path>")
  .description("save one file as the artifact's next version; a newer version in between is refused")
  .requiredOption("--base <version>", "the version you read")
  .option("--file <file>", "the file's new bytes")
  .option("--restore <version>", "put back the file as it was in this version")
  .option("--request-id <id>", "send the same value when retrying")
  .action(
    run(async (id: string, path: string, opts: { base: string; file?: string; restore?: string; requestId?: string }) => {
      if (Boolean(opts.file) === Boolean(opts.restore)) throw new Error("send --file or --restore");
      console.log(renderArtifact(await saveArtifactFile(id, path, {
        baseVersion: Number(opts.base), requestId: opts.requestId,
        ...(opts.file ? { bytes: readFileSync(opts.file) } : { restoreVersion: Number(opts.restore) }),
      })));
    }),
  );

artifact
  .command("update <id>")
  .description("rename an artifact; its links, versions and files stay")
  .requiredOption("--name <name>", "the new name")
  .action(run(async (id: string, opts: { name: string }) => { console.log(renderArtifact(await renameArtifact(id, opts.name))); }));

artifact
  .command("copy <id>")
  .description("copy one version into a new artifact with its own files and no public link")
  .option("--name <name>", "the copy's name")
  .option("--artifact-version <version>", "the version to copy; the current one by default")
  .option("--task <task>", "the task the copy lands in, in any workspace you can act in; the source's own by default")
  .option("--request-id <id>", "send the same value when retrying")
  .action(run(async (id: string, opts: { name?: string; artifactVersion?: string; task?: string; requestId?: string }) => {
    console.log(renderArtifact(await copyArtifact(id, { name: opts.name, version: opts.artifactVersion ? Number(opts.artifactVersion) : undefined, taskId: opts.task, requestId: opts.requestId })));
  }));

artifact
  .command("import [file]")
  .description("bring in a file or, with --url, a public web page as a new artifact; its original is version 1's file")
  .option("--url <url>", "a public https page to snapshot")
  .option("--name <name>", "the artifact's name (default: the file's name or the page's title)")
  .option("--task <task>", "the task whose folder holds it (default: your own imports folder)")
  .option("--request-id <id>", "send the same value when retrying")
  .action(
    run(async (file: string | undefined, opts: { url?: string; name?: string; task?: string; requestId?: string }) => {
      if (Boolean(file) === Boolean(opts.url)) throw new Error("name a file or --url");
      console.log(renderArtifact(await importArtifact({ ...(file ? { file: { name: basename(file), bytes: readFileSync(file) } } : { url: opts.url! }), name: opts.name, taskId: opts.task, requestId: opts.requestId })));
    }),
  );

artifact
  .command("export <id>")
  .description("download an artifact in one of its formats (pdf, png, docx, html, markdown, csv, xlsx...); no --format is every file as a zip")
  .option("--format <format>", "a format `sky artifact inspect` lists under export_formats")
  .option("--artifact-version <version>", "an earlier version")
  .requiredOption("-o, --out <path>", "where to write the bytes")
  .action(
    run(async (id: string, opts: { format?: string; artifactVersion?: string; out: string }) => {
      const bytes = await exportArtifact(id, { format: opts.format, version: opts.artifactVersion === undefined ? undefined : Number(opts.artifactVersion) });
      writeFileSync(opts.out, bytes);
      console.log(`Wrote ${bytes.length} bytes to ${opts.out}`);
    }),
  );

artifact
  .command("convert <id>")
  .description("make a Markdown, Word or PDF artifact into a page, as its next version; restoring the earlier version undoes it")
  .requiredOption("--base <version>", "the version you read")
  .option("--request-id <id>", "send the same value when retrying")
  .action(
    run(async (id: string, opts: { base: string; requestId?: string }) => {
      const { artifact: converted, loss } = await convertArtifactToPage(id, { baseVersion: Number(opts.base), requestId: opts.requestId });
      console.log(renderArtifact(converted));
      if (loss) console.log(loss);
    }),
  );

artifact
  .command("share <id>")
  .description("turn on a public link anyone can open; --off turns it off (the old link stops working)")
  .option("--off", "stop sharing")
  .option("--confirm-spends-owner-credits", "for a page whose agentsky.json names agents or APIs: agree that anyone who opens the link uses your credits")
  .action(
    run(async (id: string, opts: { off?: boolean; confirmSpendsOwnerCredits?: boolean }) => {
      const url = await shareArtifact(id, !opts.off, opts.confirmSpendsOwnerCredits);
      console.log(url ?? `Stopped sharing ${id}`);
    }),
  );

const artifactPage = artifact.command("page").description("what a published page with an agentsky.json can spend");
artifactPage
  .command("get <id>")
  .description("whether its link spends your credits, what a message can cost, its limit and what it has spent")
  .action(run(async (id: string) => { console.log(JSON.stringify(await pageBackendOperation("get", id), null, 2)); }));
artifactPage
  .command("limit <id> <cents>")
  .description("set the most the page may spend, in US cents")
  .action(run(async (id: string, cents: string) => { console.log(JSON.stringify(await pageBackendOperation("limit", id, cents), null, 2)); }));
artifactPage
  .command("confirm <id>")
  .description("agree that anyone who opens this page's link uses your credits")
  .action(run(async (id: string) => { console.log(JSON.stringify(await pageBackendOperation("confirm", id), null, 2)); }));

artifact
  .command("comments <id>")
  .description("read private discussion, add feedback, or resolve/reopen a root thread")
  .option("--text <text>", "comment text")
  .option("--base <version>", "the artifact version you read")
  .option("--reply <id>", "reply to this comment in the same artifact and version")
  .option("--resolve <id>", "resolve this root thread; requires --base and --state-version")
  .option("--reopen <id>", "reopen this root thread; requires --base and --state-version")
  .option("--state-version <version>", "the root's resolution.version, or 0 when absent")
  .action(run(async (id: string, opts: Parameters<typeof artifactCommentsOperation>[1]) => {
    console.log(JSON.stringify(await artifactCommentsOperation(id, opts), null, 2));
  }));

artifact
  .command("rm <id>")
  .description("delete an artifact")
  .action(
    run(async (id: string) => {
      await deleteArtifact(id);
      console.log(`Deleted ${id}`);
    }),
  );

const designSystem = program.command("design-system").description("design systems: brand books, tokens and components agents design with");

designSystem
  .command("list")
  .description("the workspace's design systems")
  .action(
    run(async () => {
      const list = await designSystemsLib.listDesignSystems();
      if (!list.length) console.log("no design systems");
      for (const a of list) console.log(renderArtifact(a));
    }),
  );

designSystem
  .command("show <id>")
  .description("a design system's tokens, components and assets; --readme prints its brand book instead")
  .option("--readme", "print project/README.md")
  .action(
    run(async (id: string, opts: { readme?: boolean }) => {
      const system = await designSystemsLib.getDesignSystem(id);
      console.log(opts.readme ? system.readme ?? "this design system has no README.md" : designSystemsLib.renderDesignSystem(system));
    }),
  );

designSystem
  .command("import <task> <folder>")
  .description("import a local design-system folder (one holding project/, or project/ itself) into a task and publish it")
  .option("--title <title>", "the system's name; defaults to the title in design-system.json")
  .action(
    run(async (task: string, folder: string, opts: { title?: string }) => {
      console.log(renderArtifact(await designSystemsLib.importDesignSystem(task, designSystemsLib.fileTableFrom(resolve(folder)), opts.title)));
    }),
  );

designSystem
  .command("tokens <id> <file>")
  .description("save a tokens.json file as the system's next version; --base is the version you edited")
  .requiredOption("--base <version>", "the version the file was edited from", (value) => Number(value))
  .option("--note <note>", "one line saying what changed")
  .action(
    run(async (id: string, file: string, opts: { base: number; note?: string }) => {
      const tokens = JSON.parse(readFileSync(resolve(file), "utf8")) as Record<string, unknown>;
      console.log(renderArtifact(await designSystemsLib.saveDesignTokens(id, opts.base, tokens, opts.note)));
    }),
  );

designSystem
  .command("write <id> <path> [file]")
  .description("save one of the system's editable files (path such as project/README.md) from a local file as its next version, or put back an earlier version's copy with --restore")
  .requiredOption("--base <version>", "the version the file was edited from", (value) => Number(value))
  .option("--restore <version>", "restore the file as it was in this version instead of reading [file]", (value) => Number(value))
  .option("--note <note>", "one line saying what changed")
  .action(
    run(async (id: string, path: string, file: string | undefined, opts: { base: number; restore?: number; note?: string }) => {
      if ((file === undefined) === (opts.restore === undefined)) throw Error("Give a local [file] to save, or --restore <version>.");
      const change = opts.restore === undefined ? { content: readFileSync(resolve(file!), "utf8") } : { restore_version: opts.restore };
      console.log(renderArtifact(await designSystemsLib.saveDesignSystemFile(id, path, opts.base, change, opts.note)));
    }),
  );

designSystem
  .command("comments <id>")
  .description("read design-system comments, or add one with --text and --base")
  .option("--text <text>", "comment to add")
  .option("--target <target>", "overview, color:<name> or component:<name>", "overview")
  .option("--base <version>", "the version you viewed", Number)
  .action(run(async (id: string, opts: { text?: string; target: string; base?: number }) => {
    if (opts.text !== undefined && (!Number.isSafeInteger(opts.base))) throw Error("Adding a comment requires --base <version>.");
    console.log(JSON.stringify(await designSystemsLib.designComments(id, opts.text === undefined ? undefined : { text: opts.text, target: opts.target, base_version: opts.base! }), null, 2));
  }));

// routine — scheduled agent execution (RFC-0081)

type RoutineSummary = {
  id: string;
  name: string;
  target: { type: string; agent?: string; session_id?: string; reuse_session?: boolean };
  schedule: { expression: string; timezone: string; upcoming_runs_at: string[] } | null;
  status: string;
  paused_reason: { type: string; error?: { type: string } } | null;
  archived_at: string | null;
};

type RoutineRunSummary = {
  id: string;
  trigger_context: { type: string };
  session_id: string | null;
  error: { type: string; message: string } | null;
  created_at: string;
  status: "running" | "succeeded" | "failed" | "unknown";
  finished_at: string | null;
  turn_error: { type: string; message: string } | null;
};

function routineRunOutcome(run: RoutineRunSummary): string {
  const failure = run.error ?? run.turn_error;
  const session = run.session_id ? `  ${run.session_id}` : "";
  if (failure) return `FAILED ${failure.type}: ${failure.message}${session}`;
  return `${run.status}${run.finished_at ? ` ${run.finished_at}` : ""}${session}`;
}

function routineLine(r: RoutineSummary): string {
  const target = r.target.type === "session" ? `→ ${r.target.session_id}` : `${r.target.reuse_session ? "↻" : "+"} ${r.target.agent}`;
  const cron = r.schedule ? `${r.schedule.expression} ${r.schedule.timezone}` : "manual-only";
  const state = r.archived_at
    ? "archived"
    : r.status === "paused"
      ? `paused (${r.paused_reason?.error?.type ?? r.paused_reason?.type ?? "manual"})`
      : "active";
  return `${r.id.padEnd(30)} ${r.name.padEnd(24)} ${cron.padEnd(26)} ${target.padEnd(30)} ${state}`;
}

const routine = program
  .command("routine")
  .description("run agents on a schedule: cron-fired sessions or turns into a long-lived session");

routine
  .command("create <name>")
  .description("create a routine; --agent starts a fresh session per fire, --session fires into one session")
  .option("--agent <id>", "target: create a new session from this agent each fire")
  .option("--no-reuse-session", "with --agent: start a new session on every fire instead of keeping one that every fire continues")
  .option("--environment <id>", "with --agent: run each fire in this environment")
  .option("--vault <id...>", "with --agent: attach these vaults to each fire's session")
  .option("--session <id>", "target: send each fire into this existing session")
  .option("--message <text>", "the user message delivered on every fire (required)")
  .option("--cron <expression>", '5-field POSIX cron, e.g. "0 9 * * 1-5" (omit for manual-only)')
  .option("--timezone <tz>", "IANA timezone for --cron (default UTC)")
  .option("--budget-cents <n>", "per-run spend cap in whole US cents")
  .action(
    run(
      async (
        name: string,
        opts: {
          agent?: string;
          session?: string;
          reuseSession?: boolean;
          environment?: string;
          vault?: string[];
          message?: string;
          cron?: string;
          timezone?: string;
          budgetCents?: string;
        },
      ) => {
        if (!opts.message) throw new Error("--message is required");
        if (!opts.agent === !opts.session) throw new Error("pass exactly one of --agent or --session");
        const { routine: created } = await api<{ routine: RoutineSummary }>("POST", "/routines", {
          name,
          target: opts.agent
            ? { type: "new_session", agent: opts.agent, reuse_session: opts.reuseSession !== false, ...(opts.environment ? { environment_id: opts.environment } : {}), ...(opts.vault?.length ? { vault_ids: opts.vault } : {}) }
            : { type: "session", session_id: opts.session },
          initial_events: [
            { type: "user.message", content: [{ type: "text", text: opts.message }] },
          ],
          ...(opts.cron
            ? { schedule: { type: "cron", expression: opts.cron, timezone: opts.timezone ?? "UTC" } }
            : {}),
          ...(opts.budgetCents
            ? { budget: { type: "limit", max_list_cost: { amount: opts.budgetCents, currency: "USD" } } }
            : {}),
        });
        console.log(`Created ${created.id}`);
        if (created.schedule) {
          console.log(`  next fires: ${created.schedule.upcoming_runs_at.slice(0, 3).join(", ")}`);
        } else {
          console.log(`  manual-only — fire with: sky routine run ${created.id}`);
        }
      },
    ),
  );

routine
  .command("list")
  .option("--session <id>", "only the routines that run in this session")
  .action(
    run(async (opts: { session?: string }) => {
      const { items } = await api<{ items: RoutineSummary[] }>(
        "GET",
        opts.session ? `/routines?session_id=${encodeURIComponent(opts.session)}` : "/routines",
      );
      if (!items.length) {
        console.log("No routines. `sky routine create <name> --agent <id> --message <text> --cron <expr>`");
        return;
      }
      for (const r of items) console.log(routineLine(r));
    }),
  );

routine.command("show <id>").action(
  run(async (id: string) => {
    const { routine: r } = await api<{ routine: RoutineSummary }>(
      "GET",
      `/routines/${encodeURIComponent(id)}`,
    );
    console.log(routineLine(r));
    const { items } = await api<{ items: RoutineRunSummary[] }>(
      "GET",
      `/routine-runs?routine=${encodeURIComponent(id)}&limit=5`,
    );
    for (const runRow of items) {
      console.log(`  ${runRow.created_at}  ${runRow.trigger_context.type.padEnd(8)} ${routineRunOutcome(runRow)}`);
    }
  }),
);

routine
  .command("edit <id>")
  .description("change a routine's name, message, schedule or budget; omitted flags keep their value")
  .option("--name <name>", "the routine's name")
  .option("--description <text>", "what it is for (\"\" clears it)")
  .option("--message <text>", "the user message delivered on every fire")
  .option("--cron <expression>", '5-field POSIX cron, e.g. "0 9 * * 1-5"')
  .option("--timezone <tz>", "IANA timezone for --cron (default UTC)")
  .option("--manual", "remove the schedule: it runs only when fired")
  .option("--budget-cents <n>", "per-run spend cap in whole US cents")
  .option("--no-budget", "remove the per-run spend cap")
  .action(
    run(async (id: string, opts: RoutineEditOptions) => {
      const { routine: r } = await api<{ routine: RoutineSummary }>(
        "PATCH",
        `/routines/${encodeURIComponent(id)}`,
        routinePatchBody(opts),
      );
      console.log(routineLine(r));
    }),
  );

routine
  .command("run <id>")
  .description("fire now, outside the schedule (works while paused); --input gives this run what to work on")
  .option("--input <text>", "what this run should work on, added to its first message for this run only")
  .option("--idempotency-key <key>", "a repeat with the same key returns the first run")
  .action(
    run(async (id: string, opts: { input?: string; idempotencyKey?: string }) => {
      const body = { ...(opts.input !== undefined ? { input: opts.input } : {}), ...(opts.idempotencyKey ? { idempotency_key: opts.idempotencyKey } : {}) };
      const { run: fired } = await api<{ run: RoutineRunSummary }>(
        "POST",
        `/routines/${encodeURIComponent(id)}/run`,
        ...(Object.keys(body).length ? [body] : []),
      );
      if (fired.error) console.log(`Run ${fired.id} failed: ${fired.error.type} — ${fired.error.message}`);
      else console.log(`Run ${fired.id} → ${fired.session_id}`);
    }),
  );

for (const [verb, blurb] of [
  ["pause", "suppress scheduled fires (manual runs still work)"],
  ["unpause", "resume from the next occurrence — missed fires are not backfilled"],
  ["archive", "terminal: the schedule stops and the routine becomes immutable"],
] as const) {
  routine
    .command(`${verb} <id>`)
    .description(blurb)
    .action(
      run(async (id: string) => {
        const { routine: r } = await api<{ routine: RoutineSummary }>(
          "POST",
          `/routines/${encodeURIComponent(id)}/${verb}`,
        );
        console.log(`${r.id}: ${r.archived_at ? "archived" : r.status}`);
      }),
    );
}

routine
  .command("rm <id>")
  .description("delete a routine: it never runs again and is archived; --permanent removes it for good (its creator or a workspace owner or admin). Sessions it started are kept")
  .option("--permanent", "remove it for good instead of archiving it")
  .action(
    run(async (id: string, opts: { permanent?: boolean }) => {
      await api("DELETE", `/routines/${encodeURIComponent(id)}${opts.permanent ? "?permanent=true" : ""}`);
      console.log(opts.permanent ? `Deleted routine ${id} for good. Sessions it started are kept.` : `Archived routine ${id}. It will not run again; sessions it started are kept.`);
    }),
  );

routine
  .command("runs [id]")
  .description("every fire attempt, newest first — of one routine, or all of them")
  .option("--failed", "only runs that failed to start")
  .option("--limit <n>", "how many (default 20)")
  .action(
    run(async (id: string | undefined, opts: { failed?: boolean; limit?: string }) => {
      const params = new URLSearchParams({ limit: opts.limit ?? "20" });
      if (id) params.set("routine", id);
      if (opts.failed) params.set("has_error", "true");
      const { items } = await api<{ items: (RoutineRunSummary & { routine_id?: string })[] }>("GET", `/routine-runs?${params}`);
      if (!items.length) console.log("no runs");
      for (const runRow of items) {
        console.log(`${runRow.id}  ${runRow.created_at}  ${runRow.trigger_context.type.padEnd(8)} ${routineRunOutcome(runRow)}`);
      }
    }),
  );

routine
  .command("inbound-url <id>")
  .description("a URL that starts a run when posted to, for services that can't hold an API token")
  .option("--create", "make one (replaces any earlier URL); the URL is printed once")
  .option("--rm", "remove it; posting to it stops working")
  .action(
    run(async (id: string, opts: { create?: boolean; rm?: boolean }) => {
      const res = await triggers.triggerRequest<{ inbound_url?: triggers.InboundUrl | null; removed?: boolean }>(id, "inbound-url", { create: opts.create, remove: opts.rm });
      console.log(opts.rm ? (res.removed ? "Removed the inbound URL" : "There was no inbound URL") : triggers.inboundLine(res.inbound_url ?? null));
    }),
  );

routine
  .command("precheck <id> [url]")
  .description("run scheduled fires only when the content at an https URL changed; no url shows the precheck")
  .option("--rm", "remove it: every scheduled fire runs again")
  .action(
    run(async (id: string, url: string | undefined, opts: { rm?: boolean }) => {
      const res = await triggers.triggerRequest<{ precheck?: triggers.Precheck | null; removed?: boolean }>(id, "precheck", { body: url ? { url } : undefined, remove: opts.rm });
      console.log(opts.rm ? (res.removed ? "Removed the precheck" : "There was no precheck") : triggers.precheckLine(res.precheck ?? null));
    }),
  );

routine
  .command("result-email <id> [state]")
  .description("email you each run's result: on or off; no state shows the setting (new-session routines only)")
  .action(
    run(async (id: string, state: string | undefined) => {
      if (state && state !== "on" && state !== "off") throw new ApiError(400, "invalid_request", "state is on or off");
      const res = await api<{ result_email: { enabled: boolean } }>(
        state === "on" ? "PUT" : state === "off" ? "DELETE" : "GET",
        triggers.triggerPath(id, "result-email"),
      );
      console.log(`result email ${res.result_email.enabled ? "on" : "off"}`);
    }),
  );

routine
  .command("chat-trigger <id>")
  .description("start a run from your own message in a connected chat; no flags shows the trigger")
  .option("--connection <id>", "the chat connection (see `sky channel list`)")
  .option("--thread <id>", "only this conversation (default: every conversation on the connection)")
  .option("--prefix <text>", "only messages starting with this; the rest of the message is the run's input")
  .option("--rm", "remove the trigger")
  .action(
    run(async (id: string, opts: { connection?: string; thread?: string; prefix?: string; rm?: boolean }) => {
      const setting = Boolean(opts.connection || opts.thread || opts.prefix);
      const res = await triggers.triggerRequest<{ channel_trigger?: triggers.ChannelTrigger | null; available?: boolean; removed?: boolean }>(
        id, "channel-trigger", { body: setting ? triggers.triggerBody(opts) : undefined, remove: opts.rm },
      );
      console.log(opts.rm ? (res.removed ? "Removed the chat trigger" : "There was no chat trigger") : triggers.triggerLine(res.channel_trigger ?? null, res.available ?? true));
    }),
  );

routine
  .command("deliver-to <id>")
  .description("post each run's answer to a conversation in a connected chat; no flags shows where")
  .option("--connection <id>", "the chat connection (see `sky channel list`)")
  .option("--thread <id>", "the conversation (default: the chat itself)")
  .option("--rm", "stop posting answers")
  .action(
    run(async (id: string, opts: { connection?: string; thread?: string; rm?: boolean }) => {
      const setting = Boolean(opts.connection || opts.thread);
      const res = await triggers.triggerRequest<{ deliver_to?: triggers.DeliverTo | null; removed?: boolean }>(
        id, "deliver-to", { body: setting ? triggers.deliverBody(opts) : undefined, remove: opts.rm },
      );
      console.log(opts.rm ? (res.removed ? "Stopped posting answers" : "Answers were posted nowhere") : triggers.deliverLine(res.deliver_to ?? null));
    }),
  );

// sky — the person's fixed manager in this workspace
const providers = program.command("providers").description("who serves each replaceable namespace (meetings, schedules, …) for this workspace: its own provider, the deployment's, or the platform");

type ProviderRow = { namespace: string; title: string; routing: string; source: string; url: string | null; secret_id: string | null; bound_by: string | null; updated_at: string | null };

function printProviders(rows: ProviderRow[]): void {
  for (const row of rows) console.log(`${row.namespace}  ${row.source}${row.url ? `  ${row.url}` : ""}${row.secret_id ? `  secret ${row.secret_id}` : ""}${row.routing === "implemented" ? "" : `  (routing ${row.routing})`}`);
}

providers
  .command("list")
  .description("every namespace and who serves it; any member can read it")
  .action(
    run(async () => {
      const { providers: rows } = await api<{ providers: ProviderRow[] }>("GET", "/providers");
      printProviders(rows);
    }),
  );

providers
  .command("bind <namespace> <url>")
  .description("serve a namespace from your own provider (owners and admins). Its descriptor is checked against the namespace's contract first; calls then go there, are audited, and are never charged")
  .option("--secret <vsec_id>", "a static-bearer vault secret for the provider's host, sent as its bearer")
  .action(
    run(async (namespace: string, url: string, opts: { secret?: string }) => {
      const { provider } = await api<{ provider: ProviderRow }>("PUT", `/providers/${encodeURIComponent(namespace)}`, { url, ...(opts.secret ? { secret_id: opts.secret } : {}) });
      printProviders([provider]);
    }),
  );

providers
  .command("unbind <namespace>")
  .description("serve a namespace from the deployment's provider or the platform again (owners and admins)")
  .action(
    run(async (namespace: string) => {
      const { provider } = await api<{ provider: ProviderRow }>("DELETE", `/providers/${encodeURIComponent(namespace)}`);
      printProviders([provider]);
    }),
  );

const meetings = program.command("meetings").description("meeting auto-join: a recorder for the video meetings on your calendar");

function printRecorders(bookings: { id: string; state: string; start: string; title: string | null; reason: string | null }[]): void {
  for (const row of bookings) console.log(`${row.id}  ${row.state}  ${row.start}  ${row.title ?? "(no title)"}${row.reason ? `  (${row.reason})` : ""}`);
}

meetings
  .command("auto-join [state]")
  .description("show meeting auto-join, or turn it on or off. On, a recorder joins every video meeting on your calendars that your devices are not recording; it records video, audio and a transcript, and everyone in the call sees it and is told")
  .action(
    run(async (state?: string) => {
      if (state && state !== "on" && state !== "off") throw new Error("say on or off, or nothing to read the setting");
      const answer = await api<{ enabled: boolean; workspace: string | null; bot_name: string; last_error: string | null; next_check_at: string | null; bookings: { id: string; state: string; start: string; title: string | null; reason: string | null }[] }>(
        state ? "PUT" : "GET", "/meeting-auto-join", state ? { enabled: state === "on" } : undefined,
      );
      console.log(`Auto-join is ${answer.enabled ? "on" : "off"}${answer.workspace ? ` for ${answer.workspace}` : ""}. It joins as "${answer.bot_name}".`);
      if (answer.last_error) console.log(`Last calendar read failed: ${answer.last_error}`);
      printRecorders(answer.bookings);
    }),
  );

meetings
  .command("cancel-recorder <id>")
  .description("withdraw one recorder: deleted if it has not joined, told to leave if it may have")
  .action(
    run(async (id: string) => {
      const { booking } = await api<{ booking: { id: string; state: string; start: string; title: string | null; reason: string | null } }>("POST", `/meeting-auto-join/bookings/${encodeURIComponent(id)}/cancel`);
      printRecorders([booking]);
    }),
  );

meetings
  .command("live <calendar_event_id>")
  .description("say a device is recording this calendar event, so no recorder joins it")
  .option("--device <name>", "the device recording it", "cli")
  .option("--app <name>", "the app the call runs in")
  .option("--end", "the device stopped recording it")
  .action(
    run(async (event: string, opts: { device: string; app?: string; end?: boolean }) => {
      if (opts.end) {
        const { ended } = await api<{ ended: boolean }>("POST", "/meeting-auto-join/live/end", { calendar_event_id: event });
        console.log(ended ? "Ended" : "Nothing was live for that event");
        return;
      }
      const { withdrawn } = await api<{ withdrawn: { id: string; state: string; start: string; title: string | null; reason: string | null }[] }>("POST", "/meeting-auto-join/live", { calendar_event_id: event, device: opts.device, ...(opts.app ? { app: opts.app } : {}) });
      console.log(`Live. ${withdrawn.length} recorder(s) withdrawn.`);
      printRecorders(withdrawn);
    }),
  );

const skyManager = program
  .command("manager")
  .description("your Sky: the one manager every agent of yours works under");

skyManager
  .command("show")
  .description("show your Sky's session, model, billing and open matters")
  .option("--json", "print the raw object")
  .action(
    run(async (opts: { json?: boolean }) => {
      const { sky } = await api<{ sky: Record<string, unknown> & { spend?: BackgroundSpend } }>("GET", "/sky");
      if (opts.json) { console.log(JSON.stringify(sky, null, 2)); return; }
      console.log(`Sky · ${sky.model} · ${sky.billing === "plan" ? "your plan" : "credits"} · ${sky.open_matters} open · ${sky.session_id}`);
      if (sky.spend) console.log(renderBackgroundSpend(sky.spend));
    }),
  );

skyManager
  .command("open")
  .description("open your Sky without sending anything, making it on first use")
  .option("--channel <platform>", "open it for a chat platform such as lark")
  .action(
    run(async (opts: { channel?: string }) => {
      const { sky } = await api<{ sky: Record<string, unknown> }>("POST", "/sky", opts.channel ? { channel: opts.channel } : {});
      console.log(`Sky · ${sky.session_id}`);
    }),
  );

skyManager
  .command("ask <text...>")
  .description("send your Sky a message; its answer arrives in its session")
  .option("--idempotency-key <key>", "a retry with the same key sends the message once")
  .action(
    run(async (words: string[], opts: { idempotencyKey?: string }) => {
      const sent = await api<{ session_id: string }>("POST", "/sky/messages", { text: words.join(" ") }, { idempotencyKey: opts.idempotencyKey });
      console.log(`Sent to Sky (${sent.session_id})`);
    }),
  );

skyManager
  .command("model <model>")
  .description('choose the model Sky runs on, or "plans" to follow your plans')
  .action(
    run(async (model: string) => {
      const { sky } = await api<{ sky: Record<string, unknown> }>("PATCH", "/sky", { model: model === "plans" ? null : model });
      console.log(`Sky now runs on ${sky.model}`);
    }),
  );

skyManager
  .command("cap <cents>")
  .description('set the day cap, in cents, on what Sky\'s background work may cost this workspace, or "default" (workspace owners and admins)')
  .action(
    run(async (cents: string) => {
      const { sky } = await api<{ sky: { spend: BackgroundSpend } }>("PATCH", "/sky", { daily_cap_cents: parseCents(cents, "default") });
      console.log(renderBackgroundSpend(sky.spend));
    }),
  );

skyManager
  .command("progress")
  .description("what every thread is doing, one sentence each; --all for every thread of the workspace you can open")
  .option("--all", "every thread of the workspace you can open, not only yours")
  .option("--needs-you", "only the threads waiting on a person")
  .option("--limit <n>", "threads per page (default 50, at most 200)")
  .option("--cursor <cursor>", "continue a previous page")
  .option("--json", "print the API's answer as JSON")
  .action(
    run(async (opts: { all?: boolean; needsYou?: boolean; limit?: string; cursor?: string; json?: boolean }) => {
      const params = new URLSearchParams({ scope: opts.all ? "workspace" : "mine" });
      if (opts.needsYou) params.set("needs_you", "true");
      if (opts.limit) params.set("limit", opts.limit);
      if (opts.cursor) params.set("cursor", opts.cursor);
      const page = await api<ProgressPage>("GET", `/sky/progress?${params}`);
      console.log(opts.json ? JSON.stringify(page, null, 2) : renderProgressPage(page));
    }),
  );

skyManager
  .command("watching")
  .description("list every open matter and when Sky looks next")
  .option("--json", "print the raw list")
  .action(
    run(async (opts: { json?: boolean }) => {
      const { follow_ups } = await api<{ follow_ups: { task_id: string; next_follow_up_at: string | null; reason: string | null }[] }>("GET", "/sky/follow-ups");
      if (opts.json) console.log(JSON.stringify(follow_ups, null, 2));
      else for (const row of follow_ups) console.log(`${row.task_id}  ${row.next_follow_up_at ?? "no date"}  ${row.reason ?? ""}`);
    }),
  );

skyManager
  .command("stop <task>")
  .description("stop following a matter; it does not come back")
  .option("--reason <text>", 'why, such as "already handled"')
  .action(
    run(async (task: string, opts: { reason?: string }) => {
      await api("DELETE", `/sky/follow-ups/${encodeURIComponent(task)}${opts.reason ? `?reason=${encodeURIComponent(opts.reason)}` : ""}`);
      console.log(`Stopped following ${task}`);
    }),
  );

skyManager
  .command("rules")
  .description("print your rules, each marked enforced or guidance")
  .action(
    run(async () => {
      const { rules } = await api<{ rules: Record<string, string>[] }>("GET", "/sky/rules");
      for (const rule of rules) console.log(`${rule.effect}  ${rule.connector_app ?? rule.capability_id ?? rule.text}  (${rule.enforcement})`);
    }),
  );

skyManager
  .command("rules-set <file>")
  .description("replace your rules from a JSON file holding the list")
  .action(
    run(async (file: string) => {
      const { rules } = await api<{ rules: unknown[] }>("PUT", "/sky/rules", { rules: JSON.parse(readFileSync(file, "utf8")) });
      console.log(`Saved ${rules.length} rules`);
    }),
  );

skyManager
  .command("threads <task>")
  .description("list the threads a ticket follows")
  .action(
    run(async (task: string) => {
      const { subscriptions } = await api<{ subscriptions: { surface: string; thread_key: string; kind: string }[] }>("GET", `/tasks/${encodeURIComponent(task)}/subscriptions`);
      for (const row of subscriptions) console.log(`${row.kind}  ${row.surface}  ${row.thread_key}`);
    }),
  );

skyManager
  .command("thread-add <task> <surface> <thread> <kind>")
  .description("attach a thread to a ticket, as work or context")
  .action(
    run(async (task: string, surface: string, thread: string, kind: string) => {
      await api("POST", `/tasks/${encodeURIComponent(task)}/subscriptions`, { surface, thread_key: thread, kind });
      console.log("Attached");
    }),
  );

skyManager
  .command("thread-remove <task> <surface> <thread>")
  .description("detach a thread from a ticket")
  .action(
    run(async (task: string, surface: string, thread: string) => {
      await api("DELETE", `/tasks/${encodeURIComponent(task)}/subscriptions?surface=${encodeURIComponent(surface)}&thread_key=${encodeURIComponent(thread)}`);
      console.log("Detached");
    }),
  );

skyManager
  .command("profile")
  .description("print what Sky knows about you")
  .action(
    run(async () => {
      const { profile } = await api<{ profile: Record<string, string> }>("GET", "/sky/profile");
      for (const [name, text] of Object.entries(profile)) console.log(`# ${name}\n${text || "(nothing yet)"}\n`);
    }),
  );

skyManager
  .command("profile-set <file> <text...>")
  .description("replace one of Sky's files about you: profile, attention or style")
  .action(
    run(async (file: string, words: string[]) => {
      await api("PUT", "/sky/profile", { [file]: words.join(" ") });
      console.log(`Saved ${file}`);
    }),
  );

// goal — a session's standing objective, driven and graded by the platform

const collect = (value: string, previous: string[] = []) => [...previous, value];

function goalPath(sessionId: string, suffix = ""): string {
  return `/sessions/${encodeURIComponent(sessionId)}/goal${suffix}`;
}

function withGoalWriteOptions(command: Command): Command {
  return command
    .option("--criterion <text>", "a requirement the grader checks (repeatable)", collect)
    .option("--check <command>", 'a shell command that must exit 0, optionally "<text> :: <command>" (repeatable)', collect)
    .option("--max-iterations <n>", "self-started turns before the goal stops (default 20)")
    .option("--max-spend-cents <n>", 'spend ceiling in whole US cents, or "none"')
    .option("--max-tokens <n>", 'token ceiling (uncached input + output), or "none"')
    .option("--max-minutes <n>", 'wall-clock ceiling from the goal\'s start, or "none"')
    .option("--idempotency-key <key>", "make a retried request safe to repeat");
}

const goal = program
  .command("goal")
  .description("give a session a standing objective it keeps working toward until the criteria are met");

goal
  .command("get <session>")
  .description("show the session's goal, its limits, and what the last check found")
  .option("--json", "print the raw goal object")
  .action(
    run(async (ref: string, opts: { json?: boolean }) => {
      const { goal: current } = await api<{ goal: Goal | null }>("GET", goalPath(await resolveSessionRef(ref)));
      console.log(opts.json ? JSON.stringify(current, null, 2) : renderGoal(current));
    }),
  );

withGoalWriteOptions(
  goal
    .command("set <session> <objective...>")
    .description("set the goal, replacing any existing one; work starts right away"),
).action(
  run(async (ref: string, words: string[], opts: GoalWriteOptions & { idempotencyKey?: string }) => {
    const { goal: created } = await api<{ goal: Goal }>(
      "POST",
      goalPath(await resolveSessionRef(ref)),
      setGoalBody(words.join(" "), opts),
      { idempotencyKey: opts.idempotencyKey },
    );
    console.log(renderGoal(created));
  }),
);

withGoalWriteOptions(
  goal
    .command("edit <session>")
    .description("change the goal in place; iterations and spend so far carry over")
    .option("--objective <text>", "the new objective"),
).action(
  run(async (ref: string, opts: GoalWriteOptions & { objective?: string; idempotencyKey?: string }) => {
    const { goal: edited } = await api<{ goal: Goal }>(
      "PATCH",
      goalPath(await resolveSessionRef(ref)),
      editGoalBody(opts),
      { idempotencyKey: opts.idempotencyKey },
    );
    console.log(renderGoal(edited));
  }),
);

for (const [verb, method, suffix, blurb] of [
  ["pause", "POST", "/pause", "stop taking turns and interrupt the run the goal started"],
  ["resume", "POST", "/resume", "start taking turns again; a deadline moves out by the paused time"],
  ["clear", "DELETE", "", "stop the goal for good and interrupt the run it started"],
] as const) {
  goal
    .command(`${verb} <session>`)
    .description(blurb)
    .option("--idempotency-key <key>", "make a retried request safe to repeat")
    .action(
      run(async (ref: string, opts: { idempotencyKey?: string }) => {
        const { goal: changed } = await api<{ goal: Goal }>(
          method,
          goalPath(await resolveSessionRef(ref), suffix),
          undefined,
          { idempotencyKey: opts.idempotencyKey },
        );
        console.log(`${changed.id}: ${changed.status}${changed.stop_reason ? ` (${changed.stop_reason})` : ""}`);
      }),
    );
}

catalog
  .command("show <handle>")
  .description("what one agent does, and how to hire it")
  .option("--json", "print the raw listing")
  .action(
    run(async (handle: string, opts: { json?: boolean }) => {
      const agent = await showCatalogAgent(handle);
      console.log(opts.json ? JSON.stringify(agent, null, 2) : renderCatalogAgent(agent));
    }),
  );

catalog
  .command("categories")
  .description("the categories a listing can carry")
  .action(
    run(async () => {
      for (const category of await listCategories()) console.log(`${category.id.padEnd(10)} ${category.label}`);
    }),
  );

catalog
  .command("publish <agent>")
  .description("list one of your agents under a handle, visible to your workspace; publishing again replaces the listing")
  .requiredOption("--handle <handle>", "the @handle people hire it by: 2 to 40 lower-case letters, digits or underscores")
  .requiredOption("--tagline <text>", "one line on what it is for")
  .option("--description <text>", "a longer description")
  .option("--category <id>", "a category; repeat for several", collect)
  .option("--does <text>", "something it does; repeat for several", collect)
  .option("--does-not <text>", "something it does not do; repeat for several", collect)
  .option("--example <text>", "an example request; repeat for several", collect)
  .action(
    run(async (agentId: string, opts: ListingOptions) => {
      const agent = await publishListing(agentId, opts);
      console.log(`Listed @${agent.handle} (${agent.name})`);
      console.log(`  sky session create @${agent.handle} --message "…"`);
    }),
  );

catalog
  .command("unpublish <handle>")
  .description("take down one of your workspace's listings; the agent itself is untouched")
  .action(
    run(async (handle: string) => {
      await removeListing(handle);
      console.log(`Removed @${handle.replace(/^@/, "")} from the catalog`);
    }),
  );

for (const [verb, status] of [["delist", "delisted"], ["relist", "listed"]] as const) {
  catalog.command(`${verb} <engine>`)
    .description(`${verb} a platform harness immediately (platform operators only)`)
    .requiredOption("--reason <text>", "the reason recorded with the operator change")
    .action(run(async (engine: string, options: { reason: string }) => {
      await setEngineStatus(engine, status, options.reason);
      console.log(`${engine}: ${status} (verified)`);
    }));
}

program
  .command("config")
  .description("show the CLI config location and current values")
  .action(() => {
    const config = loadConfig();
    console.log(`config: ${configPath()}`);
    console.log(`  apiBase:  ${config.apiBase ?? "(default)"}`);
    console.log(`  token:    ${config.token ? `${config.token.slice(0, 10)}…` : "(none)"}`);
    console.log(`  universe: ${config.currentUniverse ?? "(default)"}`);
  });

// ---------------------------------------------------------------------------
// link — a session someone shared with you by a guest link (/s/<token>)
// ---------------------------------------------------------------------------
const link = program.command("link").description("a session someone shared with you by a guest link: send to it and stop it");

link
  .command("send <link> <text...>")
  .description("send a message through a guest link (/s/<token> URL or token); it runs and bills as the session's owner")
  .option("--idempotency-key <key>", "repeat a send without sending twice (default: a new key)")
  .action(
    run(async (ref: string, words: string[], opts: { idempotencyKey?: string }) => {
      await sendViaLink(ref, words.join(" "), opts.idempotencyKey ?? `sky-${crypto.randomUUID()}`);
      console.log("Sent. Read the reply with GET /links/<token>/events.");
    }),
  );

link
  .command("stop <link>")
  .description("stop the turn running on the session a guest link opens")
  .action(
    run(async (ref: string) => {
      await stopViaLink(ref);
      console.log("Stopped.");
    }),
  );

// ---------------------------------------------------------------------------
// billing — the person's own balance, auto top-up, usage and credit
// ---------------------------------------------------------------------------
const billing = program.command("billing").description("your balance, auto top-up, usage across sessions and API keys, and buying credit");

billing
  .command("show")
  .description("balance, whether a card is saved, and auto top-up")
  .action(
    run(async () => {
      const [balance, autoTopup] = await Promise.all([
        api<{ balance_usd: number; card_on_file: boolean }>("GET", "/billing"),
        api<AutoTopup>("GET", "/billing/auto-topup"),
      ]);
      console.log(renderBalance(balance));
      console.log(renderAutoTopup(autoTopup));
    }),
  );

billing
  .command("card")
  .description("print the address of a card form to save a card; saving moves no money")
  .action(
    run(async () => {
      const { url } = await api<{ url: string }>("POST", "/billing/card-setup");
      console.log(url);
    }),
  );

billing
  .command("topup <dollars>")
  .description("buy credit: 10, 20, 50 or 100 dollars, with your saved card or an Alipay / WeChat Pay page you pay")
  .option("--method <method>", `payment method: ${TOPUP_METHODS.join(", ")}`, "card")
  .option("--request-id <id>", "repeat a request without charging twice (default: a new id)")
  .action(
    run(async (dollars: string, opts: { method: string; requestId?: string }) => {
      if (!(TOPUP_METHODS as readonly string[]).includes(opts.method)) throw new Error(`--method must be one of ${TOPUP_METHODS.join(", ")}`);
      const result = await api<TopupResult>("POST", "/billing/topups", {
        amount: { amount: dollarsToCents("<dollars>", dollars), currency: "USD" },
        request_id: opts.requestId ?? `sky-${crypto.randomUUID()}`,
        ...(opts.method === "card" ? {} : { payment_method: opts.method }),
      });
      console.log(renderTopup(result));
    }),
  );

billing
  .command("claim <link>")
  .description("claim a credit invite link (agentsky.dev/i/<code>, or just the code) for your own balance")
  .action(
    run(async (link: string) => {
      console.log(renderCreditInviteClaim(await claimCreditInvite(link)));
    }),
  );

billing
  .command("auto-topup")
  .description("show auto top-up, or change it: --on/--off, --threshold <5|10|20>, --amount <10|20|50|100>")
  .option("--on", "charge the saved card when the balance falls under the threshold")
  .option("--off", "stop charging automatically")
  .option("--threshold <dollars>", "the balance that triggers a charge")
  .option("--amount <dollars>", "the credit each charge adds")
  .action(
    run(async (opts: { on?: boolean; off?: boolean; threshold?: string; amount?: string }) => {
      const body = autoTopupBody(opts);
      const settings = body ? await api<AutoTopup>("PATCH", "/billing/auto-topup", body) : await api<AutoTopup>("GET", "/billing/auto-topup");
      console.log(renderAutoTopup(settings));
    }),
  );

const usageOptions = (command: Command) =>
  command
    .option("--from <day>", "first UTC day, YYYY-MM-DD (default: 29 days ago)")
    .option("--to <day>", "first UTC day not included (default: tomorrow)")
    .option("--source <source>", "session or api_key (default: both)")
    .option("--key <id>", "only this API key");

usageOptions(
  billing
    .command("usage")
    .description("what you spent over a range of days, across sessions and API keys")
    .option("--by <dimension>", "day, kind, session or api_key (default day)")
    .option("--json", "print the API's answer as JSON"),
).action(
  run(async (opts: { from?: string; to?: string; source?: string; key?: string; by?: string; json?: boolean }) => {
    const summary = await api<UsageSummary>("GET", `/billing/usage${usageQuery({ ...opts, groupBy: opts.by })}`);
    console.log(opts.json ? JSON.stringify(summary, null, 2) : renderUsage(summary));
  }),
);

usageOptions(
  billing
    .command("export")
    .description("every usage record in the range, as CSV or JSONL")
    .option("--format <format>", "csv or jsonl (default csv)")
    .option("-o, --out <path>", "write to a file instead of printing"),
).action(
  run(async (opts: { from?: string; to?: string; source?: string; key?: string; format?: string; out?: string }) => {
    const { bytes } = await apiBytes("GET", `/billing/usage/export${usageQuery(opts)}`);
    if (opts.out) {
      writeFileSync(opts.out, bytes);
      console.log(`Wrote ${bytes.length} bytes to ${opts.out}`);
    } else {
      process.stdout.write(bytes);
    }
  }),
);

billing
  .command("requests")
  .description("one row per API request your developer API keys made, newest first, a page at a time")
  .option("--from <day>", "first UTC day, YYYY-MM-DD (default: 29 days ago)")
  .option("--to <day>", "first UTC day not included (default: tomorrow)")
  .option("--key <id>", "only this API key")
  .option("--cursor <cursor>", "the next page, as printed after the previous one")
  .option("--json", "print the API's answer as JSON")
  .action(
    run(async (opts: { from?: string; to?: string; key?: string; cursor?: string; json?: boolean }) => {
      const page = await billingPlans.readRequestUsage(opts);
      console.log(opts.json ? JSON.stringify(page, null, 2) : billingPlans.renderRequestUsage(page));
    }),
  );

const codingPlan = billing.command("coding-plan").description("the coding plan: monthly credit on your saved card, API gateway calls billed at cost until 2026-12-12 and at twice cost from then");

codingPlan
  .command("show")
  .description("whether you are a member, the monthly amount, and whether it renews")
  .action(run(async () => console.log(billingPlans.renderCodingPlan(await billingPlans.readCodingPlan()))));

codingPlan
  .command("join <dollars>")
  .description("join with your saved card (charged now), or change your monthly amount from the next renewal")
  .option("--request-id <id>", "repeat a request without charging twice (default: a new id)")
  .action(
    run(async (dollars: string, opts: { requestId?: string }) => {
      console.log(billingPlans.renderCodingPlan(await billingPlans.joinCodingPlan(dollars, opts.requestId ?? `sky-${crypto.randomUUID()}`)));
    }),
  );

codingPlan
  .command("cancel")
  .description("stop the plan renewing; the paid month stays")
  .action(run(async () => console.log(billingPlans.renderCodingPlan(await billingPlans.cancelCodingPlan()))));

const referralLinks = billing.command("referral-links").description("customer discount links for the API gateway (accounts on a discount plan)");

referralLinks
  .command("list")
  .description("your links, their use, and what referred customers earned you")
  .action(run(async () => console.log(billingPlans.renderReferralLinks(await billingPlans.readReferralLinks()))));

referralLinks
  .command("create")
  .description("create a link priced at no less than your own price; --email sends it to one customer")
  .option("--price <share>", "what the customer pays for every model, as a share of public price: 0.8 or 80%")
  .option("--sku <id=share>", "a price for one SKU; repeat for several", collect)
  .option("--email <address>", "email the link to this customer; it then redeems once")
  .option("--uses <n>", "how many customers can redeem it (default 100)")
  .option("--days <n>", "days until it expires (default 30)")
  .action(
    run(async (opts: billingPlans.ReferralLinkOptions) => {
      const { url, email_status: emailStatus } = await billingPlans.createReferralLink(opts);
      console.log(emailStatus ? `${url}\nemail: ${emailStatus}` : url);
    }),
  );

referralLinks
  .command("disable <id>")
  .description("stop a link being redeemed; customers already enrolled keep their price")
  .action(
    run(async (id: string) => {
      await billingPlans.disableReferralLink(id);
      console.log(`Disabled ${id}`);
    }),
  );

// ---------------------------------------------------------------------------
// keys — the person's own API keys (workspace keys live on the workspace)
// ---------------------------------------------------------------------------
const keys = program.command("keys").description("your own API keys: list, create, revoke, restore (admin scope)");

keys.command("list").action(
  run(async () => {
    const { api_keys: list } = await api<{ api_keys: ApiKey[] }>("GET", "/api_keys");
    if (!list.length) console.log("no API keys");
    for (const key of list) console.log(renderApiKey(key));
  }),
);

keys
  .command("create <name>")
  .description("make a key; its secret is printed once (`sky keys reveal` reads it again where allowed)")
  .option("--scopes <list>", "comma-separated: read, write, admin (default read,write)")
  .option("--workspace <slug>", 'fix the key to one workspace, or "personal" for none')
  .option("--expires <iso>", "when the key stops working, e.g. 2027-01-01T00:00:00Z")
  .action(
    run(async (name: string, opts: { scopes?: string; workspace?: string; expires?: string }) => {
      const { api_key: key, secret } = await api<{ api_key: ApiKey; secret: string }>("POST", "/api_keys", apiKeyBody(name, opts));
      console.error(renderApiKey(key));
      console.log(secret);
    }),
  );

keys
  .command("reveal <id>")
  .description("print a key's secret again")
  .action(
    run(async (id: string) => {
      const { secret } = await api<{ secret: string }>("POST", `/api_keys/${encodeURIComponent(id)}/reveal`);
      console.log(secret);
    }),
  );

for (const [verb, blurb] of [
  ["revoke", "the key stops working at once"],
  ["restore", "a revoked key works again"],
] as const) {
  keys
    .command(`${verb} <id>`)
    .description(blurb)
    .action(
      run(async (id: string) => {
        const { api_key: key } = await api<{ api_key: ApiKey }>("POST", `/api_keys/${encodeURIComponent(id)}/${verb}`);
        console.log(renderApiKey(key));
      }),
    );
}

// ---------------------------------------------------------------------------
// memory — what every one of your sessions is told about you
// ---------------------------------------------------------------------------
const memory = program.command("memory").description("your personal memory: what every session you start is told about you");

async function writeMemory(operation: MemoryOp): Promise<void> {
  const current = await api<MemoryDocument>("GET", "/memory");
  console.log(renderMemory(await api<MemoryDocument>("POST", "/memory", memoryBody(operation, current.version))));
}

memory.command("list").action(run(async () => console.log(renderMemory(await api<MemoryDocument>("GET", "/memory")))));
memory
  .command("save <text...>")
  .description("add an entry")
  .action(run(async (text: string[]) => writeMemory({ op: "save", text: text.join(" ") })));
memory
  .command("edit <index> <text...>")
  .description("replace entry <index>")
  .action(run(async (index: string, text: string[]) => writeMemory({ op: "update", index: memoryIndex(index), text: text.join(" ") })));
memory
  .command("rm <index>")
  .description("remove entry <index>")
  .action(run(async (index: string) => writeMemory({ op: "remove", index: memoryIndex(index) })));
memory
  .command("clear")
  .description("remove every entry")
  .action(run(async () => writeMemory({ op: "clear" })));

// ---------------------------------------------------------------------------
// context — search what you have said and saved, and read a hit in full
// ---------------------------------------------------------------------------
const context = program.command("context").description("search everything you can open in the workspace, and read a hit");

context
  .command("search <words...>")
  .description("plain words, \"exact phrase\" or /regex/ (every matching line, like grep); follow --cursor for more")
  .option("--scope <folder>", "memory/, chats, traces, messages/, artifacts/, files/, meetings/, skills/<name>/, agents/ or docs/ (default everything)")
  .option("--limit <n>", "hits per page (default 20)")
  .option("--cursor <cursor>", "continue a previous search")
  .option("--since <iso>", "inclusive lower time bound")
  .option("--until <iso>", "exclusive upper time bound")
  .option("--json", "print the API's answer as JSON")
  .action(
    run(async (words: string[], opts: { scope?: string; limit?: string; cursor?: string; since?: string; until?: string; json?: boolean }) => {
      const page = await searchContext(words.join(" "), opts);
      console.log(opts.json ? JSON.stringify(page, null, 2) : renderContextPage(page));
    }),
  );

context
  .command("read <ref>")
  .description("read a search hit in full: <ref> is the JSON reference the search printed")
  .option("--offset <n>", "continue a long message from this offset")
  .action(
    run(async (ref: string, opts: { offset?: string }) => {
      const params = new URLSearchParams({ ref });
      if (opts.offset) params.set("offset", opts.offset);
      const read = await contextRequest<{ text: string; nextOffset: number | null; adjacent?: { ref: unknown; text: string }[] }>(`/context/read?${params}`);
      console.log(read.text);
      if (read.nextOffset !== null) console.error(`more: --offset ${read.nextOffset}`);
    }),
  );

// ---------------------------------------------------------------------------
// events — the work graph log
// ---------------------------------------------------------------------------
const timeline = program.command("timeline").description("your own work timeline: what your Mac recorded, and pausing it");

timeline
  .command("day [date]")
  .description("one day of what your own Mac recorded, as stretches of work or time away, with its pauses and digests")
  .option("--tz <zone>", "IANA time zone the day is counted in (default: this computer's)")
  .option("--json", "print the API's answer as JSON")
  .action(
    run(async (date: string | undefined, opts: { tz?: string; json?: boolean }) => {
      const tz = opts.tz ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
      const day = await api<TimelineDay>("GET", `/timeline?${new URLSearchParams({ ...(date ? { date } : {}), tz })}`);
      console.log(opts.json ? JSON.stringify(day, null, 2) : renderTimelineDay(day));
    }),
  );

timeline
  .command("status")
  .description("whether your work timeline is paused now")
  .option("--json", "print the API's answer as JSON")
  .action(
    run(async (opts: { json?: boolean }) => {
      const answer = await api<{ paused: TimelinePause | null }>("GET", "/timeline/pause");
      console.log(opts.json ? JSON.stringify(answer, null, 2) : renderTimelinePause(answer.paused));
    }),
  );

timeline
  .command("pause")
  .description("stop recording your work on every Mac of yours, until you resume or the time you name")
  .option("--for <minutes>", "resume by itself after this many minutes")
  .option("--until <iso>", "resume by itself at this ISO date-time with a time zone")
  .action(
    run(async (opts: { for?: string; until?: string }) => {
      if (opts.for && opts.until) throw new Error("Use --for or --until, not both.");
      const minutes = opts.for === undefined ? null : Number(opts.for);
      if (minutes !== null && !(minutes > 0)) throw new Error("--for needs a number of minutes above zero.");
      const until = minutes !== null ? new Date(Date.now() + minutes * 60_000).toISOString() : opts.until;
      const answer = await api<{ paused: TimelinePause | null }>("PUT", "/timeline/pause", until ? { until } : {});
      console.log(renderTimelinePause(answer.paused));
    }),
  );

timeline
  .command("resume")
  .description("start recording your work again on every Mac of yours")
  .action(
    run(async () => {
      const answer = await api<{ paused: TimelinePause | null }>("DELETE", "/timeline/pause");
      console.log(renderTimelinePause(answer.paused));
    }),
  );

const graph = program.command("graph").description("the graph over the work log: any object, what it is linked to, the decisions about it and the questions still open");

graph
  .command("show <ref>")
  .description("one node by its address <type>:<id>: same-as addresses, stated relationships, neighbours, decisions, open questions and latest events")
  .action(run(async (ref: string) => {
    console.log(JSON.stringify(await api("GET", `/graph?ref=${encodeURIComponent(ref)}`), null, 2));
  }));

graph
  .command("questions")
  .description("the open questions about relationships nobody has settled")
  .option("--limit <n>", "questions to return (1-200)")
  .action(run(async (opts: { limit?: string }) => {
    console.log(JSON.stringify(await api("GET", `/graph/questions${opts.limit ? `?limit=${encodeURIComponent(opts.limit)}` : ""}`), null, 2));
  }));

graph
  .command("answer <question> <choice>")
  .description("answer one open question: yes or no for a guess; an option's address, or all, for relationships that disagree")
  .option("--note <text>", "why")
  .action(run(async (question: string, choice: string, opts: { note?: string }) => {
    console.log(JSON.stringify(await api("POST", `/graph/questions/${encodeURIComponent(question)}/answer`, { choice, ...(opts.note ? { note: opts.note } : {}) }), null, 2));
  }));

const events = program.command("events").description("the work graph log: everything that happened in a task, a session or your own work");

events
  .command("search")
  .description("events in time order; --object sha256:<hex> finds every event that touched those exact bytes, in any thread")
  .option("--task <id>", "a task (its root session id)")
  .option("--session <id>", "one session")
  .option("--object <type:id>", "e.g. sha256:<hex>, artifact:<id>, chat_message:<id>")
  .option("--kind <kind>", "e.g. session.message, taskfile.version_created, result.obtained")
  .option("--from <iso>", "inclusive lower time bound")
  .option("--to <iso>", "exclusive upper time bound")
  .option("--cursor <cursor>", "continue a previous page")
  .option("--limit <n>", "events per page (default 100, at most 500)")
  .option("--json", "print the API's answer as JSON")
  .action(
    run(async (opts: EventFilters & { json?: boolean }) => {
      const { json, ...filters } = opts;
      const page = await api<EventPage>("GET", `/events${eventsQuery(filters)}`);
      console.log(json ? JSON.stringify(page, null, 2) : renderEventPage(page));
    }),
  );

events
  .command("digest")
  .description("short summaries of your own recorded work, per day or hour, each citing the events behind it; read these before searching")
  .option("--period <period>", "day (default) or hour")
  .option("--from <iso>", "inclusive earliest window start")
  .option("--to <iso>", "exclusive upper time bound")
  .option("--limit <n>", "windows to return (default 7 days or 24 hours, at most 100)")
  .option("--json", "print the API's answer as JSON")
  .action(
    run(async (opts: DigestFilters & { json?: boolean }) => {
      const { json, ...filters } = opts;
      const page = await api<DigestPage>("GET", `/digests${eventsQuery(filters)}`);
      console.log(json ? JSON.stringify(page, null, 2) : renderDigestPage(page));
    }),
  );

events
  .command("digest-settings")
  .description("this workspace's digests: on or off, their own day cap and today's spend; owners and admins change them")
  .option("--on", "turn the workspace's digests on")
  .option("--off", "turn the workspace's digests off; written ones stay")
  .option("--cap <cents>", 'the digests\' own day cap in cents, or "none"')
  .option("--json", "print the API's answer as JSON")
  .action(
    run(async (opts: { on?: boolean; off?: boolean; cap?: string; json?: boolean }) => {
      if (opts.on && opts.off) throw new Error("say --on or --off, not both");
      const changes = { ...(opts.on || opts.off ? { enabled: Boolean(opts.on) } : {}), ...(opts.cap !== undefined ? { daily_cap_cents: parseCents(opts.cap, "none") } : {}) };
      const { settings } = Object.keys(changes).length
        ? await api<{ settings: DigestSettings }>("PATCH", "/digests/settings", changes)
        : await api<{ settings: DigestSettings }>("GET", "/digests/settings");
      console.log(opts.json ? JSON.stringify(settings, null, 2) : renderDigestSettings(settings));
    }),
  );

events
  .command("digests")
  .description("whether your own digests run in this workspace (your personal digest in your one-member workspace), or turn them on or off")
  .option("--on", "turn your own digests here on")
  .option("--off", "turn your own digests here off; written ones stay")
  .action(
    run(async (opts: { on?: boolean; off?: boolean }) => {
      if (opts.on && opts.off) throw new Error("say --on or --off, not both");
      const { digests } = opts.on || opts.off
        ? await api<{ digests: MyDigests }>("PATCH", "/digests/me", { enabled: Boolean(opts.on) })
        : await api<{ digests: MyDigests }>("GET", "/digests/me");
      console.log(renderMyDigests(digests));
    }),
  );

events
  .command("push [file]")
  .description("write events from your own program into the log: a JSON file (or stdin) holding {events: [...]} or an array; idempotent per idempotency_key")
  .action(
    run(async (file: string | undefined) => {
      const text = file && file !== "-" ? readFileSync(file, "utf8") : readFileSync(0, "utf8");
      const parsed = JSON.parse(text) as unknown;
      const body = Array.isArray(parsed) ? { events: parsed } : parsed;
      const result = await api<{ data: { idempotency_key: string; status: string; id: string }[] }>("POST", "/events", body);
      for (const row of result.data) console.log(`${row.status.padEnd(9)} ${row.id}  ${row.idempotency_key}`);
    }),
  );

events
  .command("show <id>")
  .description("one event in full")
  .action(
    run(async (id: string) => {
      console.log(JSON.stringify(await api("GET", `/events/${encodeURIComponent(id)}`), null, 2));
    }),
  );

events
  .command("body <id>")
  .description("an event's stored body, whole: a connector reply, a context result, a request or a large payload")
  .option("--part <part>", "response (default), request or payload")
  .option("--text", "the extracted text instead of the raw bytes")
  .option("--out <file>", "write the bytes to a file instead of stdout")
  .action(
    run(async (id: string, opts: { part?: string; text?: boolean; out?: string }) => {
      const params = new URLSearchParams({ part: opts.part ?? "response", as: opts.text ? "text" : "raw" });
      const res = await apiRaw("GET", `/events/${encodeURIComponent(id)}/body?${params}`);
      if (!res.ok) await parseError(res);
      if (opts.out) {
        const bytes = await writeResponseFile(res, opts.out);
        console.error(`${bytes} bytes → ${opts.out} (sha256 ${res.headers.get("x-content-sha256")})`);
        return;
      }
      process.stdout.write(new Uint8Array(await res.arrayBuffer()));
    }),
  );

// ---------------------------------------------------------------------------
// webhook — your endpoints for platform events
// ---------------------------------------------------------------------------
type Webhook = { id: string; url: string; events: string[]; status: string; failure_count: number; secret?: string };
const webhookLine = (w: Webhook) => `${w.id}  ${w.status.padEnd(8)} ${w.url}  ${w.events.join(",")}${w.failure_count ? `  (${w.failure_count} failures)` : ""}`;

const webhook = program.command("webhook").description("your HTTPS endpoints for platform events, signed with a whsec_ secret");

webhook.command("list").action(
  run(async () => {
    const { webhooks } = await api<{ webhooks: Webhook[] }>("GET", "/webhooks");
    if (!webhooks.length) console.log("no webhooks");
    for (const w of webhooks) console.log(webhookLine(w));
  }),
);

webhook
  .command("create <url>")
  .description("register an endpoint; its signing secret is printed once")
  .requiredOption("--event <type...>", "event types to deliver, e.g. goal.completed routine_run.failed connector.connected connector.granted")
  .action(
    run(async (url: string, opts: { event: string[] }) => {
      const { webhook: created } = await api<{ webhook: Webhook }>("POST", "/webhooks", { url, events: opts.event });
      console.error(webhookLine(created));
      if (created.secret) console.log(created.secret);
    }),
  );

webhook
  .command("enable <id>")
  .description("re-enable an endpoint that was disabled after failed deliveries")
  .action(
    run(async (id: string) => {
      const { webhook: updated } = await api<{ webhook: Webhook }>("PATCH", `/webhooks/${encodeURIComponent(id)}`, { status: "active" });
      console.log(webhookLine(updated));
    }),
  );

webhook
  .command("replay <id>")
  .description("requeue an endpoint's failed deliveries under their own ids (admin key; enable a disabled endpoint first)")
  .option("--since <time>", "only deliveries filed as failed at or after this ISO time")
  .option("--delivery <id...>", "only these delivery ids")
  .action(
    run(async (id: string, opts: { since?: string; delivery?: string[] }) => {
      const { replayed } = await api<{ replayed: number }>("POST", `/webhooks/${encodeURIComponent(id)}/deliveries/replay`, { ...(opts.since ? { since: opts.since } : {}), ...(opts.delivery?.length ? { ids: opts.delivery } : {}) });
      console.log(`Requeued ${replayed} deliveries`);
    }),
  );

webhook
  .command("rm <id>")
  .description("delete an endpoint")
  .action(
    run(async (id: string) => {
      await api("DELETE", `/webhooks/${encodeURIComponent(id)}`);
      console.log(`Deleted ${id}`);
    }),
  );

// ---------------------------------------------------------------------------
// channel — chat surfaces routed to sessions
// ---------------------------------------------------------------------------
const channel = program.command("channel").description("chat surfaces (Slack, Telegram, Discord, WhatsApp, iMessage, …) routed to a session");
registerPlatformParityCommands(program, channel);
registerPersonalArenaCommands(program);

channel.command("list").description("your connections and the session each routes to").action(
  run(async () => {
    const connections = await channelsLib.listConnections();
    if (!connections.length) console.log("no channels — connect one with `sky plugins add chat:<platform> --session sess_…`");
    for (const c of connections) console.log(channelsLib.connectionLine(c));
  }),
);

channel
  .command("connect <platform>")
  .description("connect a surface; prints the link or code that finishes it")
  .option("--session <id>", "route it to this session (sess_…) once claimed")
  .option("--webhook <id>", "route it to this channel webhook endpoint instead")
  .option("--app <id>", "run the connection on your own registered bot or number (see `sky channel apps`)")
  .option("--label <label>", "a name for the connection")
  .option("--wait", "wait until the connection is claimed")
  .action(
    run(async (platform: string, opts: { session?: string; webhook?: string; app?: string; label?: string; wait?: boolean }) => {
      const created = opts.webhook ? await channelsLib.connect(platform, opts) : await channelsLib.connectThroughPlugins(platform, opts);
      console.log(channelsLib.connectionLine(created));
      for (const step of channelsLib.connectSteps(created)) console.log(`  ${step}`);
      if (opts.wait && created.status === "PENDING") {
        const done = await channelsLib.waitConnected(created.id);
        console.log(channelsLib.connectionLine(done));
      }
    }),
  );

channel
  .command("bind <connectionId>")
  .description("route a connection to a session or a channel webhook endpoint")
  .option("--session <id>", "the session (sess_…)")
  .option("--webhook <id>", "the channel webhook endpoint")
  .action(
    run(async (connectionId: string, opts: { session?: string; webhook?: string }) => {
      if (opts.session && !opts.webhook) await channelsLib.answerThroughPlugins(connectionId, opts.session);
      else await channelsLib.bind(connectionId, opts);
      console.log(`${connectionId} → ${opts.session ?? opts.webhook}`);
    }),
  );

channel
  .command("history <threadId>")
  .description("read one authorized history page; provider history or retained SDK cache, never an agent turn")
  .option("--limit <count>", "messages per page (1..50)", "20")
  .option("--cursor <cursor>", "opaque next_cursor returned for this thread and page size")
  .action(run(async (threadId: string, opts: { limit?: string; cursor?: string }) => {
    console.log(JSON.stringify(await channelsLib.history(threadId, opts), null, 2));
  }));

channel
  .command("send <threadId> <text...>")
  .description("post a markdown message into a connected thread")
  .action(
    run(async (threadId: string, text: string[]) => {
      await channelsLib.send(threadId, text.join(" "));
      console.log(`Sent to ${threadId}`);
    }),
  );

channel
  .command("disconnect <connectionId>")
  .description("disconnect a surface")
  .action(
    run(async (connectionId: string) => {
      await channelsLib.disconnectThroughPlugins(connectionId);
      console.log(`Disconnected ${connectionId}`);
    }),
  );

channel
  .command("check <connectionId>")
  .description("check a connected Slack, Discord, Lark or Telegram app for missing scopes, events, callbacks and intents")
  .option("--json", "print the check as JSON")
  .action(
    run(async (connectionId: string, opts: { json?: boolean }) => {
      const check = await api<ChatSetupCheck>("GET", `/channels/connections/${encodeURIComponent(connectionId)}/setup-check`);
      if (opts.json) return void console.log(JSON.stringify(check, null, 2));
      console.log(`${check.platform} (${check.app === "own" ? "your app" : "AgentSky's app"}): ${check.ok ? "nothing required is missing" : "something required is missing"}`);
      for (const item of check.items) {
        const mark = item.status === "ok" ? "ok        " : item.status === "missing" ? (item.required ? "MISSING   " : "optional  ") : "unverified";
        console.log(`  ${mark} ${item.kind.padEnd(8)} ${item.name}${item.status === "ok" || !item.fix ? "" : `\n             ${item.fix}`}`);
      }
    }),
  );

channel.command("apps").description("your own bots and numbers registered as channel apps").action(
  run(async () => {
    const { apps } = await api<{ apps: channelsLib.ChannelApp[] }>("GET", "/channels/apps");
    if (!apps.length) console.log("no channel apps — connections use the shared AgentSky bots");
    for (const a of apps) console.log(`${a.id}  ${a.platform.padEnd(9)} ${a.label}${a.status ? `  ${a.status}` : ""}`);
  }),
);

channel.command("identities").description("chat identities whose messages run as you").action(
  run(async () => {
    const { identities } = await api<{ identities: channelsLib.ChannelIdentity[] }>("GET", "/channels/identities");
    if (!identities.length) console.log("no linked chat identities");
    for (const i of identities) console.log(`${i.id}  ${i.platform.padEnd(9)} ${i.display_name ?? i.external_user_id}${i.linked_at ? `  since ${i.linked_at.slice(0, 10)}` : ""}`);
  }),
);

channel
  .command("unlink <identityId>")
  .description("unlink a chat identity; that person's messages stop running as you")
  .action(
    run(async (identityId: string) => {
      await api("DELETE", `/channels/identities/${encodeURIComponent(identityId)}`);
      console.log(`Unlinked ${identityId}`);
    }),
  );

// ---------------------------------------------------------------------------
// connector — apps an agent can use
// ---------------------------------------------------------------------------
const connector = program.command("connector").description("apps your agents can use: connect, list, share with a workspace");

connector
  .command("apps [query]")
  .description("deprecated: sky plugins list --view discover --source app --q <query>")
  .option("--limit <n>", "at most this many", (v) => Number.parseInt(v, 10), 50)
  .action(
    run(async (query: string | undefined, opts: { limit: number }) => {
      pluginsLib.deprecatedCommand("connector apps", `list --view discover --source app${query ? ` --q ${query}` : ""}`);
      for (const plugin of await connectorsLib.listAppsThroughPlugins(query, opts.limit)) console.log(`${plugin.id.slice("app:".length).padEnd(24)} ${plugin.name} — ${plugin.description}`);
    }),
  );

connector.command("list").description("deprecated: sky plugins list --view yours --source app --include connections").action(
  run(async () => {
    pluginsLib.deprecatedCommand("connector list", "list --view yours --source app --include connections");
    const { connections, credit } = await pluginsLib.connectionsThroughPlugins();
    if (!connections.length) console.log("no connections — connect one with `sky plugins add app:<app>`");
    for (const c of connections) console.log(connectorsLib.connectionLine(c));
    if (credit.cap_usd > 0) console.log(`credit earned by connecting: $${credit.earned_usd} of $${credit.cap_usd}`);
  }),
);

connector
  .command("connect <app>")
  .description("deprecated: sky plugins add app:<app> (the slug from `sky plugins list --view discover --source app`)")
  .option("--universe <slug>", "connect it for this workspace itself (owner or admin)")
  .option("--no-open", "print the authorization link without opening it")
  .action(
    run(async (app: string, opts: { universe?: string; open?: boolean }) => {
      if (!opts.universe) {
        pluginsLib.deprecatedCommand("connector connect", `add app:${app}`);
        return void console.log(pluginsLib.renderAdd(await connectorsLib.connectThroughPlugins(app, { open: opts.open })));
      }
      const connection = await connectorsLib.connectApp(app, { workspace: opts.universe, open: opts.open });
      console.log(`Connected ${connection.app_name} (${connection.label}) for ${opts.universe}`);
    }),
  );

connector
  .command("disconnect <connectionId>")
  .description("deprecated: sky plugins rm app:<app> --connection <id> --disconnect")
  .action(
    run(async (connectionId: string) => {
      const app = await connectorsLib.appOfConnection(connectionId);
      pluginsLib.deprecatedCommand("connector disconnect", `rm app:${app} --connection ${connectionId} --disconnect`);
      await pluginsLib.removePlugin(`app:${app}`, { connection: connectionId, disconnect: true });
      console.log(`Disconnected ${connectionId}`);
    }),
  );

connector.command("repos").description("repositories your GitHub connection can reach").action(
  run(async () => {
    const { repos } = await api<{ repos: { full_name: string; default_branch: string; private: boolean }[] }>("GET", "/connectors/github/repos");
    for (const r of repos) console.log(`${r.full_name}  ${r.default_branch}${r.private ? "  private" : ""}`);
  }),
);

connector
  .command("workspace [slug]")
  .description("deprecated: sky plugins list --view yours --source app (with -w <slug> for another workspace)")
  .action(
    run(async (slug?: string) => {
      const workspace = await workspaceSlug(slug);
      pluginsLib.deprecatedCommand("connector workspace", "list --view yours --source app");
      console.log(pluginsLib.renderPluginList(await pluginsLib.listPluginResources({ view: "yours", source: "app", workspace })));
    }),
  );

connector
  .command("share <connectionId>")
  .description("share one of your connections with a workspace, so its sessions can call through it")
  .option("--universe <slug>", "the workspace (default: the current one)")
  .action(
    run(async (connectionId: string, opts: { universe?: string }) => {
      const slug = await workspaceSlug(opts.universe);
      const app = await connectorsLib.appOfConnection(connectionId);
      pluginsLib.deprecatedCommand("connector share", `share app:${app} --workspace ${slug} --connection ${connectionId}`);
      await pluginsLib.sharePlugin(`app:${app}`, { workspace: slug, connection: connectionId });
      console.log(`Shared ${connectionId} with ${slug}`);
    }),
  );

connector
  .command("unshare <connectionId>")
  .description("deprecated: sky plugins unshare app:<app> --workspace <slug> --connection <id>")
  .option("--universe <slug>", "the workspace (default: the current one)")
  .action(
    run(async (connectionId: string, opts: { universe?: string }) => {
      const slug = await workspaceSlug(opts.universe);
      const app = await connectorsLib.appOfSharedConnection(connectionId, slug);
      pluginsLib.deprecatedCommand("connector unshare", `unshare app:${app} --workspace ${slug} --connection ${connectionId}`);
      await pluginsLib.unsharePlugin(`app:${app}`, { workspace: slug, connection: connectionId });
      console.log(`Stopped sharing ${connectionId} with ${slug}`);
    }),
  );

type ConnectionGrant = { id: string; connection_id: string; workspace: { slug: string }; key: { id: string; name: string } | null; created_at: string; use_count: number };
const grantLine = (g: ConnectionGrant) =>
  `${g.id}  → ${g.workspace.slug}  ${g.key ? `key ${g.key.name} (${g.key.id})` : "every key"}  since ${g.created_at.slice(0, 10)}  ${g.use_count} call${g.use_count === 1 ? "" : "s"}`;

connector
  .command("grant <connectionId>")
  .description("deprecated: sky plugins share app:<app> --workspace <slug> --api-key <id> | --all-keys")
  .option("--key <id>", "only this key of the workspace, instead of every key")
  .option("--universe <slug>", "the workspace (default: the current one)")
  .action(
    run(async (connectionId: string, opts: { key?: string; universe?: string }) => {
      const slug = await workspaceSlug(opts.universe);
      const app = await connectorsLib.appOfConnection(connectionId);
      pluginsLib.deprecatedCommand("connector grant", `share app:${app} --workspace ${slug} ${opts.key ? `--api-key ${opts.key}` : "--all-keys"} --connection ${connectionId}`);
      const { grant } = await api<{ grant: ConnectionGrant }>("POST", `/plugins/${encodeURIComponent(`app:${app}`)}/share`, { workspace: slug, ...(opts.key ? { api_key: opts.key } : { all_api_keys: true }), connection_id: connectionId }, { universe: slug });
      console.log(`Granted ${connectionId} to ${grant.key ? `key ${grant.key.name}` : "every key"} of ${slug}`);
    }),
  );

connector
  .command("revoke <connectionId>")
  .description("deprecated: sky plugins unshare app:<app> --workspace <slug> --api-key <id> | --all-keys")
  .option("--key <id>", "the grant for this one key, instead of the workspace-wide one")
  .option("--universe <slug>", "the workspace (default: the current one)")
  .action(
    run(async (connectionId: string, opts: { key?: string; universe?: string }) => {
      const slug = await workspaceSlug(opts.universe);
      const app = await connectorsLib.appOfConnection(connectionId);
      pluginsLib.deprecatedCommand("connector revoke", `unshare app:${app} --workspace ${slug} ${opts.key ? `--api-key ${opts.key}` : "--all-keys"} --connection ${connectionId}`);
      const query = new URLSearchParams({ workspace: slug, connection_id: connectionId, ...(opts.key ? { api_key: opts.key } : { all_api_keys: "true" }) });
      await api("DELETE", `/plugins/${encodeURIComponent(`app:${app}`)}/share?${query}`, undefined, { universe: slug });
      console.log(`Revoked ${connectionId} from ${opts.key ? `key ${opts.key}` : "every key"} of ${slug}`);
    }),
  );

connector
  .command("grants <connectionId>")
  .description("deprecated: sky plugins shares app:<app> --connection <id>")
  .action(
    run(async (connectionId: string) => {
      const app = await connectorsLib.appOfConnection(connectionId);
      pluginsLib.deprecatedCommand("connector grants", `shares app:${app} --connection ${connectionId}`);
      const grants: ConnectionGrant[] = (await pluginsLib.pluginShares(`app:${app}`, connectionId)).connections.flatMap((row) => row.api_keys);
      if (!grants.length) console.log("no grants — `sky connector grant <connectionId> --universe <slug>`");
      for (const g of grants) console.log(grantLine(g));
    }),
  );

connector.command("granted").description("deprecated: sky plugins list --view yours --source app --include granted").action(
  run(async () => {
    pluginsLib.deprecatedCommand("connector granted", "list --view yours --source app --include granted");
    const connections = await pluginsLib.includedRows<connectorsLib.Connection & { owner_user_id: string; grant: { key_id: string | null } | null }>("granted");
    if (!connections.length) console.log("nothing is granted to this key");
    for (const c of connections) console.log(`${connectorsLib.connectionLine(c)}  owner ${c.owner_user_id}${!c.grant ? "  (your account)" : c.grant.key_id ? "" : "  (workspace-wide)"}`);
  }),
);

connector.command("shared").description("deprecated: sky plugins list --view yours --source app --include shared").action(
  run(async () => {
    pluginsLib.deprecatedCommand("connector shared", "list --view yours --source app --include shared");
    const shared = await pluginsLib.includedRows<connectorsLib.WorkspaceConnection & { workspace: { slug: string }; use_count: number }>("shared");
    if (!shared.length) console.log("you share no connections");
    for (const s of shared) console.log(`${s.connection_id}  ${s.app_name} (${s.label}) → ${s.workspace.slug}  ${s.use_count} call${s.use_count === 1 ? "" : "s"}`);
  }),
);

// ---------------------------------------------------------------------------
// hook-rule — workspace hook rules (session.start, tool.call, spend, turn.end)
// ---------------------------------------------------------------------------
const hookRule = program.command("hook-rule").description("workspace hook rules: run a webhook or block at platform-controlled points");

hookRule
  .command("list")
  .description("the workspace's hook rules in evaluation order, or a specific workspace's with --workspace")
  .option("--workspace <slug>", "list the workspace-level hooks for this workspace (PUT/GET /universes/{slug}/hooks)")
  .option("--json", "print as JSON")
  .action(
    run(async (opts: { workspace?: string; json?: boolean }) => {
      const slug = opts.workspace ?? (await workspaceSlug());
      let data: unknown;
      if (opts.workspace) {
        data = await api("GET", `/universes/${encodeURIComponent(slug)}/hooks`);
      } else {
        data = await api("GET", "/hook_rules");
      }
      console.log(opts.json ? JSON.stringify(data, null, 2) : JSON.stringify(data, null, 2));
    }),
  );

hookRule
  .command("set")
  .description("replace the entire ordered list of workspace-level hook rules (owner only); pass JSON rules on stdin or --rules")
  .option("--workspace <slug>", "act on this workspace's hooks instead of the top-level hook_rules")
  .option("--rules <json>", "JSON array of rule objects (overrides stdin)")
  .action(
    run(async (opts: { workspace?: string; rules?: string }) => {
      const raw = opts.rules ?? (await new Promise<string>((resolve) => {
        const chunks: Buffer[] = [];
        process.stdin.on("data", (d: Buffer) => chunks.push(d));
        process.stdin.on("end", () => resolve(Buffer.concat(chunks).toString()));
      }));
      const rules = JSON.parse(raw) as unknown[];
      const slug = opts.workspace ?? (await workspaceSlug());
      let result: unknown;
      if (opts.workspace) {
        result = await api("PUT", `/universes/${encodeURIComponent(slug)}/hooks`, { hooks: rules });
      } else {
        result = await api("PUT", "/hook_rules", { rules });
      }
      console.log(JSON.stringify(result, null, 2));
    }),
  );

// ---------------------------------------------------------------------------
// rule — every rule of every kind, from the one rule store (F30)
// ---------------------------------------------------------------------------
const ruleCommand = program.command("rule").description("every rule of every kind (tool, spend, call count, capability, plugin, hook, Sky) in one place");
type RuleRow = { id: string; kind: string; scope: { type: string; id: string }; name: string; enabled: boolean; editable: boolean; source: { store: string } };

ruleCommand
  .command("list")
  .description("the rules you may see, with their kind, scope and where they are kept")
  .option("--kind <kind>", "tool_call, spend_cap, call_count, capability, plugin, hook, sky, permission or role")
  .option("--session <id>", "also this session's own rules")
  .option("--json", "print as JSON")
  .action(
    run(async (opts: { kind?: string; session?: string; json?: boolean }) => {
      const query = new URLSearchParams({ ...(opts.kind ? { kind: opts.kind } : {}), ...(opts.session ? { session_id: opts.session } : {}) }).toString();
      const data = await api<{ rules: RuleRow[]; rollout: { decision: string; mode: string }[] }>("GET", `/rules${query ? `?${query}` : ""}`);
      if (opts.json) { console.log(JSON.stringify(data, null, 2)); return; }
      for (const rule of data.rules) console.log(`${rule.id}  ${rule.kind.padEnd(11)} ${rule.scope.type.padEnd(11)} ${rule.enabled ? "on " : "off"} ${rule.editable ? "" : "(read-only) "}${rule.name}`);
      console.log(`store: ${data.rollout.map((entry) => `${entry.decision}=${entry.mode}`).join(" ")}`);
    }),
  );

ruleCommand
  .command("add")
  .description("add a rule: --kind and --config JSON (the kind's own configuration)")
  .requiredOption("--kind <kind>", "tool_call, spend_cap, call_count, capability, hook, sky, permission or role")
  .requiredOption("--config <json>", "the kind's configuration, e.g. '{\"action\":\"deny\",\"matcher\":\"Bash\"}' or '{\"target\":\"tool.buy_credit\",\"permission\":\"deny\"}' or '{\"action\":\"keys.manage\",\"roles\":[\"admin\",\"member\"]}'")
  .option("--name <name>", "a name for it")
  .option("--session <id>", "a rule for this session only")
  .option("--person", "a permission of your own, rather than the workspace's")
  .option("--agent <id>", "a permission for one agent's sessions; a looser one holds once the workspace's owner or an admin adds it")
  .action(
    run(async (opts: { kind: string; config: string; name?: string; session?: string; person?: boolean; agent?: string }) => {
      const body = { kind: opts.kind, config: JSON.parse(opts.config), ...(opts.name ? { name: opts.name } : {}), ...(opts.session ? { scope: { type: "session", id: opts.session } } : opts.agent ? { scope: { type: "agent", id: opts.agent } } : opts.person ? { scope: { type: "person" } } : {}) };
      console.log(JSON.stringify(await api("POST", "/rules", body), null, 2));
    }),
  );

type PermissionRow = { target: string; tier: string; default: string; permission: string; source: string; locked: boolean; requested?: string };

ruleCommand
  .command("permissions")
  .description("what an agent may do without asking: allow runs, ask needs your confirmation first, deny is refused")
  .option("--plugin <id>", "one plugin, and with --tools its tools")
  .option("--tools <names>", "the plugin's tool names, comma-separated")
  .option("--agent <id>", "what applies to this agent's sessions, its own permissions counted")
  .option("--json", "print as JSON")
  .action(
    run(async (opts: { plugin?: string; tools?: string; agent?: string; json?: boolean }) => {
      const query = new URLSearchParams({ ...(opts.plugin ? { plugin: opts.plugin } : {}), ...(opts.plugin && opts.tools ? { tools: opts.tools } : {}), ...(opts.agent ? { agent: opts.agent } : {}) }).toString();
      const data = await api<{ permissions: PermissionRow[]; can_edit: boolean }>("GET", `/permissions${query ? `?${query}` : ""}`);
      if (opts.json) { console.log(JSON.stringify(data, null, 2)); return; }
      for (const row of data.permissions) console.log(`${row.permission.padEnd(5)} ${row.tier.padEnd(6)} ${row.source === "default" ? "default  " : row.source.padEnd(9)} ${row.locked ? "(fixed) " : ""}${row.target}${row.requested ? `  (the agent asks for ${row.requested}; waits for the workspace's owner or an admin)` : ""}`);
      if (!data.can_edit) console.log("only the workspace's owner or an admin changes the workspace's; add your own with: sky rule add --kind permission --person");
    }),
  );

ruleCommand
  .command("set <id>")
  .description("change a rule: --on, --off, --name or --config JSON")
  .option("--on", "switch it on")
  .option("--off", "switch it off (a Sky rule is removed)")
  .option("--name <name>", "rename it")
  .option("--config <json>", "replace its configuration")
  .action(
    run(async (id: string, opts: { on?: boolean; off?: boolean; name?: string; config?: string }) => {
      const body = { ...(opts.on ? { enabled: true } : opts.off ? { enabled: false } : {}), ...(opts.name ? { name: opts.name } : {}), ...(opts.config ? { config: JSON.parse(opts.config) } : {}) };
      console.log(JSON.stringify(await api("PATCH", `/rules/${encodeURIComponent(id)}`, body), null, 2));
    }),
  );

type RuleChangeRow = { id: string; kind: string; at: string; actor: { kind: string; user_id?: string; session_id?: string }; payload: { rule: { id: string; kind: string; scope: { type: string } }; undoes?: string } };

ruleCommand
  .command("history")
  .description("who changed which rule, newest first, with the rule before and after")
  .option("--rule <id>", "one rule's changes only")
  .option("--limit <n>", "how many, 1 to 200 (50 when left out)")
  .option("--json", "print as JSON, with each rule before and after")
  .action(
    run(async (opts: { rule?: string; limit?: string; json?: boolean }) => {
      const query = new URLSearchParams({ ...(opts.rule ? { rule_id: opts.rule } : {}), ...(opts.limit ? { limit: opts.limit } : {}) }).toString();
      const data = await api<{ changes: RuleChangeRow[] }>("GET", `/rules/history${query ? `?${query}` : ""}`);
      if (opts.json) { console.log(JSON.stringify(data, null, 2)); return; }
      for (const change of data.changes) console.log(`${change.id}  ${change.at}  ${change.kind.padEnd(12)} ${change.payload.rule.kind.padEnd(11)} ${change.payload.rule.scope.type.padEnd(9)} ${change.payload.rule.id}  by ${change.actor.user_id ?? change.actor.session_id ?? change.actor.kind}${change.payload.undoes ? `  (undoes ${change.payload.undoes})` : ""}`);
    }),
  );

ruleCommand
  .command("undo <change>")
  .description("put a rule back as it was before one change (its id from: sky rule history)")
  .action(run(async (change: string) => { console.log(JSON.stringify(await api("POST", `/rules/history/${encodeURIComponent(change)}/undo`), null, 2)); }));

ruleCommand
  .command("rm <id>")
  .description("remove a rule")
  .action(run(async (id: string) => { console.log(JSON.stringify(await api("DELETE", `/rules/${encodeURIComponent(id)}`), null, 2)); }));

ruleCommand
  .command("explain")
  .description("which rule decides a tool call (--tool, --app or --capability) or a spend (--spend with --session), and what it overruled")
  .option("--tool <name>", "a tool name, e.g. Bash")
  .option("--command <text>", "the tool's command")
  .option("--app <slug>", "a connected app, e.g. slack")
  .option("--capability <id>", "a capability id")
  .option("--session <id>", "with this session's own rules and budget")
  .option("--spend", "explain the spend decision instead")
  .action(
    run(async (opts: { tool?: string; command?: string; app?: string; capability?: string; session?: string; spend?: boolean }) => {
      const body = opts.spend
        ? { decision: "spend", session_id: opts.session }
        : { decision: "tool_call", ...(opts.session ? { session_id: opts.session } : {}), ...(opts.tool ? { tool: opts.tool } : {}), ...(opts.command ? { command: opts.command } : {}), ...(opts.app ? { connector_app: opts.app } : {}), ...(opts.capability ? { capability_id: opts.capability } : {}) };
      const data = await api<{ verdict: string; explanation: string }>("POST", "/rules/explain", body);
      console.log(`${data.verdict}: ${data.explanation}`);
    }),
  );

// ---------------------------------------------------------------------------
// vendor — external accounts (third-party vendor API keys and agent accounts)
// ---------------------------------------------------------------------------
type ExternalAccountSummary = { id: string; vendor: string; vendor_name: string; label: string; status: string; plan: string | null; agents: { id: string; name: string }[]; last_used_at: string | null; created_at: string };
const vendorLine = (a: ExternalAccountSummary) => `${a.id}  ${a.vendor_name.padEnd(18)} ${a.status.padEnd(14)} ${a.label}${a.plan ? ` (${a.plan})` : ""}  used ${a.last_used_at?.slice(0, 10) ?? "never"}`;

type SignInSummary = { id: string; provider: string; label: string | null; created_at: string };
type AccountLinkSummary = { id: string; linked_email: string | null; state: string; moved_credit_micros: string; created_at: string; finished_at: string | null };

const account = program.command("account").description("your sign-in methods and the other accounts of yours linked into this one");

account
  .command("links")
  .description("list your sign-in methods and linked accounts")
  .option("--json", "print as JSON")
  .action(
    run(async (opts: { json?: boolean }) => {
      const list = await api<{ sign_ins: SignInSummary[]; links: AccountLinkSummary[] }>("GET", "/account_links");
      if (opts.json) { console.log(JSON.stringify(list, null, 2)); return; }
      console.log("sign-ins:");
      for (const s of list.sign_ins) console.log(`  ${s.id}  ${s.provider}${s.label ? `  ${s.label}` : ""}`);
      if (!list.links.length) { console.log("no linked accounts"); return; }
      console.log("linked accounts:");
      for (const l of list.links) console.log(`  ${l.linked_email ?? l.id}  ${l.state === "done" ? "linked" : "linking…"}  ${l.created_at.slice(0, 10)}`);
    }),
  );

account
  .command("link")
  .description("link another account of yours into this one; opens a page where you sign in to both")
  .option("--no-open", "print the page instead of opening it")
  .action(
    run(async (opts: { open?: boolean }) => {
      const { url } = await api<{ url: string; expires_at: string }>("POST", "/account_links");
      console.log(`Open this page and sign in to both accounts (it expires in 15 minutes):\n${url}`);
      if (opts.open !== false) openBrowser(url);
    }),
  );

const vendor = program.command("vendor").description("vendor accounts: third-party API keys and agent logins your agents use");

vendor
  .command("list")
  .description("your workspace's vendor accounts")
  .option("--json", "print as JSON")
  .action(
    run(async (opts: { json?: boolean }) => {
      const { external_accounts: list } = await api<{ external_accounts: ExternalAccountSummary[] }>("GET", "/external_accounts");
      if (opts.json) { console.log(JSON.stringify(list, null, 2)); return; }
      if (!list.length) console.log("no vendor accounts");
      for (const a of list) console.log(vendorLine(a));
    }),
  );

vendor
  .command("add <vendor>")
  .description("connect a vendor account by pasting its key or settings JSON")
  .option("--label <label>", "a name for this account")
  .option("--credential <value>", "the key or JSON settings (prompts if omitted)")
  .action(
    run(async (vendorId: string, opts: { label?: string; credential?: string }) => {
      let credential: string | Record<string, string> = opts.credential ?? "";
      if (!credential) {
        credential = await new Promise<string>((resolve) => {
          const rl = createInterface({ input: process.stdin, output: process.stderr });
          rl.question(`${vendorId} credential: `, (a) => { rl.close(); resolve(a.trim()); });
        });
      }
      let parsed: string | Record<string, string> = credential as string;
      try { parsed = JSON.parse(credential as string) as Record<string, string>; } catch { /* plain key */ }
      const { external_account: created } = await api<{ external_account: ExternalAccountSummary }>("POST", "/external_accounts", { vendor: vendorId, label: opts.label, credential: parsed });
      console.log(vendorLine(created));
    }),
  );

vendor
  .command("rm <id>")
  .description("disconnect a vendor account")
  .action(
    run(async (id: string) => {
      await api("DELETE", `/external_accounts/${encodeURIComponent(id)}`);
      console.log(`Removed ${id}`);
    }),
  );

vendor
  .command("usage <id>")
  .description("the agents and tasks that used this vendor account")
  .option("--json", "print as JSON")
  .action(
    run(async (id: string, opts: { json?: boolean }) => {
      const { usage } = await api<{ usage: { agents: unknown[]; tasks: unknown[] } }>("GET", `/external_accounts/${encodeURIComponent(id)}/usage`);
      if (opts.json) { console.log(JSON.stringify(usage, null, 2)); return; }
      console.log(`${usage.agents.length} agent${usage.agents.length === 1 ? "" : "s"}, ${usage.tasks.length} task${usage.tasks.length === 1 ? "" : "s"}`);
      const agents = usage.agents as Array<{ id: string; name: string }>;
      for (const a of agents) console.log(`  agent  ${a.id}  ${a.name}`);
      const tasks = usage.tasks as Array<{ session_id: string; agent_id: string | null; title: string | null; first_used_at: string; last_used_at: string }>;
      for (const t of tasks) console.log(`  task   ${t.session_id}  ${t.title ?? "(untitled)"}  ${t.last_used_at.slice(0, 10)}`);
    }),
  );

// ---------------------------------------------------------------------------
// capabilities — everything the agents can use, in one list
// ---------------------------------------------------------------------------
program
  .command("capabilities")
  .description("deprecated: sky plugins list --view yours")
  .option("--attention", "only what needs you: a sign-in or a permission")
  .option("--json", "print as JSON")
  .action(
    run(async (opts: { attention?: boolean; json?: boolean }) => {
      pluginsLib.deprecatedCommand("capabilities", "list --view yours");
      const page = await pluginsLib.listPluginResources({ view: "yours" });
      const list = opts.attention ? { ...page, data: page.data.filter((plugin) => plugin.status === "needs_you") } : page;
      console.log(opts.json ? JSON.stringify(list, null, 2) : pluginsLib.renderPluginList(list));
    }),
  );

// ---------------------------------------------------------------------------
// mac — the person's Macs through the This Mac relay
// ---------------------------------------------------------------------------
const mac = program.command("mac").description("your Macs: what each lends to agents now, and asking one for a folder, a browser window, its screen or its apps and files");
registerMacAutomationCommands(mac);
registerMacTeammateCommands(mac);
registerMacControlCommands(mac);
registerMacAdministrationCommands(mac);
registerMacBrowserDownloadCommands(mac);
registerMacSignInCommands(mac);

mac.command("plugin-mcp <plugin>").description(`serve one AgentSky Mac plugin (${MAC_PLUGIN_IDS.join(" | ")}) as a local stdio MCP server for Claude Code, Codex or DeepSeek Harness; the Mac still asks before it lends anything`)
  .option("--machine <id>", "the Mac to use when several are online (default: AGENTSKY_MAC, else the only one online)")
  .action(async (plugin: string, options: { machine?: string }) => {
    if (options.machine) process.env.AGENTSKY_MAC = options.machine;
    await serveMacPluginMcp(plugin, process.stdin, (line) => process.stdout.write(line));
  });

mac.command("tools <mount>").description("list advertised host/device operations and exact input schemas on an authorized Mac host mount")
  .option("--workspace <slug>", "operation workspace; checked against your key, membership and task binding")
  .option("--personal-workspace", "explicitly select your default workspace")
  .action(run(async (mount: string, options: { workspace?: string; personalWorkspace?: boolean }) => {
    if (options.workspace !== undefined && options.personalWorkspace) throw new Error("Use either --workspace or --personal-workspace");
    console.log(JSON.stringify(await macLib.listDeviceTools(mount, options.personalWorkspace ? null : options.workspace), null, 2));
  }));
mac.command("call <mount> <tool>").description("call an advertised host/device operation; its authorization and OS grants still apply")
  .option("--arguments <json>", "tool arguments as a JSON object", "{}")
  .option("--request-id <id>", "stable retry identity, 16–200 letters, digits, dashes or underscores")
  .option("--workspace <slug>", "operation workspace; checked against your key, membership and task binding")
  .option("--personal-workspace", "explicitly select your default workspace")
  .action(run(async (mount: string, tool: string, options: { arguments: string; requestId?: string; workspace?: string; personalWorkspace?: boolean }) => {
    if (options.workspace !== undefined && options.personalWorkspace) throw new Error("Use either --workspace or --personal-workspace");
    const args: unknown = JSON.parse(options.arguments);
    if (!args || typeof args !== "object" || Array.isArray(args)) throw new Error("--arguments must be a JSON object");
    const requestId = options.requestId ?? crypto.randomUUID();
    console.error(`request_id: ${requestId} (reuse with --request-id when retrying)`);
    const result = await macLib.callDeviceTool(mount, tool, args as Record<string, unknown>, requestId, options.personalWorkspace ? null : options.workspace);
    console.log(JSON.stringify(result, null, 2));
    if (result.isError) process.exitCode = 1;
  }));

mac
  .command("list")
  .description("your Macs: online or not, what each can lend, and the folders, browser windows and screens lent now")
  .option("--json", "print as JSON")
  .action(
    run(async (opts: { json?: boolean }) => {
      const macs = await macLib.listMacs();
      if (opts.json) { console.log(JSON.stringify(macs, null, 2)); return; }
      if (!macs.length) console.log("no Macs connected; sign in to the AgentSky Mac app");
      for (const entry of macs) console.log(macLib.renderMac(entry));
    }),
  );

mac
  .command("ask <machine> <kind>")
  .description("ask a Mac to lend a folder, a browser window, the tab in front in the person's own Chrome (chrome), its screen or its apps and files (host: local chats, call notes, uploads, saves, local git); the owner's Mac permission mode applies. Prints the MCP URL a session attaches once it is granted")
  .requiredOption("--reason <text>", "why, in one sentence the person reads on their Mac")
  .option("--workspace <slug>", "the workspace this reach may act in")
  .option("--personal-workspace", "explicitly select your default workspace")
  .option("--no-wait", "return as soon as the Mac has the ask")
  .option("--json", "print as JSON")
  .action(
    run(async (machine: string, kind: string, opts: { reason: string; wait: boolean; json?: boolean; workspace?: string; personalWorkspace?: boolean }) => {
      if (opts.workspace !== undefined && opts.personalWorkspace) throw new Error("Use either --workspace or --personal-workspace");
      const asked = await macLib.askMac(machine, kind, opts.reason, opts.personalWorkspace ? null : opts.workspace);
      const answer = opts.wait ? await macLib.waitForAnswer(asked.reach_request.id, 240) : asked.reach_request;
      if (opts.json) { console.log(JSON.stringify({ reach_request: answer, mcp_url: asked.mcp_url }, null, 2)); return; }
      console.log(macLib.renderReachRequest(answer));
      console.log(`mcp_url: ${asked.mcp_url}`);
      if (answer.status === "granted") console.log("attach it as an MCP server: mcp_servers on POST /v1/sessions (MCP start_session: sources), or PATCH /v1/sessions/{id}");
      else if (!["pending", "asking"].includes(answer.status)) process.exitCode = 1;
    }),
  );

mac
  .command("ask-status <id>")
  .description("where an ask stands: pending, asking, granted, denied, unavailable or expired")
  .option("--wait <seconds>", "wait up to this long (at most 25) for the person to answer", "0")
  .option("--json", "print as JSON")
  .action(
    run(async (id: string, opts: { wait: string; json?: boolean }) => {
      const answer = await macLib.readReachRequest(id, Number(opts.wait) || 0);
      if (opts.json) { console.log(JSON.stringify(answer, null, 2)); return; }
      console.log(macLib.renderReachRequest(answer));
    }),
  );

mac
  .command("take-back <mount>")
  .description("end a folder, browser window, screen or apps and files lent from a Mac; every later call to it fails")
  .action(
    run(async (mount: string) => {
      await macLib.takeBack(mount);
      console.log(`took back ${mount}`);
    }),
  );

// db — the workspace's key-value database (from #5244, 20062e3511)
// ---------------------------------------------------------------------------
// Portable bundles (F67): export with every version, import into this workspace. Shared by artifact, task, db, files.
// ---------------------------------------------------------------------------
/** Writes a bundle to --out, or prints it. */
function emitBundle(bundle: unknown, out: string | undefined, what: string): void {
  const text = `${JSON.stringify(bundle, null, 2)}\n`;
  if (!out) return void process.stdout.write(text);
  writeFileSync(out, text);
  console.log(`Exported ${what} to ${out}`);
}

/** Reads a bundle file and adds request_id (default: derived from the file, so rerunning the same import repeats it). */
function bundleBody(file: string, requestId: string | undefined, extra: Record<string, unknown> = {}): Record<string, unknown> {
  const text = readFileSync(file, "utf8");
  let bundle: unknown;
  try { bundle = JSON.parse(text); } catch { throw new Error(`${file} is not a JSON bundle`); }
  if (!bundle || typeof bundle !== "object" || Array.isArray(bundle)) throw new Error(`${file} is not a JSON bundle`);
  const derived = `import_${createHash("sha256").update(text).digest("hex").slice(0, 32)}`;
  return { ...(bundle as Record<string, unknown>), request_id: requestId ?? derived, ...extra };
}

function bundleQuery(entries: Record<string, string | undefined>): string {
  const query = new URLSearchParams(Object.entries(entries).filter((entry): entry is [string, string] => entry[1] !== undefined)).toString();
  return query ? `?${query}` : "";
}

const db = program.command("db").description("the workspace's key-value database: namespaces of JSON values");

type DbEntry = { namespace: string; key: string; value: unknown; version: string; updated_at: string };

db
  .command("ls [namespace]")
  .description("list namespaces with their sizes, or the keys of one namespace")
  .option("--prefix <prefix>", "only keys that start with this")
  .option("--after <key>", "start after this key (the next page)")
  .option("--json", "print as JSON")
  .action(
    run(async (namespace: string | undefined, opts: { prefix?: string; after?: string; json?: boolean }) => {
      if (!namespace) {
        const described = await api<{ namespaces: { name: string; keys: number; bytes: number }[]; bytes: number; limits: Record<string, number> }>("GET", "/db");
        if (opts.json) { console.log(JSON.stringify(described, null, 2)); return; }
        for (const ns of described.namespaces) console.log(`${ns.name}  ${ns.keys} keys  ${ns.bytes} bytes`);
        console.error(`${described.bytes} of ${described.limits.bytes} bytes used`);
        return;
      }
      const query = new URLSearchParams({ ...(opts.prefix ? { prefix: opts.prefix } : {}), ...(opts.after ? { after: opts.after } : {}) }).toString();
      const page = await api<{ keys: { key: string; size: number; updated_at: string }[]; next: string | null }>("GET", `/db/${encodeURIComponent(namespace)}${query ? `?${query}` : ""}`);
      if (opts.json) { console.log(JSON.stringify(page, null, 2)); return; }
      for (const k of page.keys) console.log(`${k.key}  ${k.size} bytes  ${k.updated_at}`);
      if (page.next) console.error(`more: sky db ls ${namespace} --after ${page.next}`);
    }),
  );

db
  .command("get <namespace> <key>")
  .description("print a value as JSON (--with-version also prints its version on stderr)")
  .option("--with-version", "print the value's version on stderr, for put --if-version")
  .action(
    run(async (namespace: string, key: string, opts: { withVersion?: boolean }) => {
      const entry = await api<DbEntry>("GET", `/db/${encodeURIComponent(namespace)}/${encodeURIComponent(key)}`);
      console.log(JSON.stringify(entry.value, null, 2));
      if (opts.withVersion) console.error(entry.version);
    }),
  );

db
  .command("put <namespace> <key> [json]")
  .description("store a JSON value (from the argument, or stdin when none is given)")
  .option("--if-version <version>", "write only while the key holds this version; \"\" writes only when it is absent")
  .action(
    run(async (namespace: string, key: string, json: string | undefined, opts: { ifVersion?: string }) => {
      const text = json ?? readFileSync(0, "utf8");
      let value: unknown;
      try { value = JSON.parse(text); } catch { throw new Error("the value must be JSON, such as '{\"a\":1}' or '\"text\"'"); }
      const entry = await api<DbEntry>("PUT", `/db/${encodeURIComponent(namespace)}/${encodeURIComponent(key)}`, { value, ...(opts.ifVersion !== undefined ? { if_version: opts.ifVersion } : {}) });
      console.log(`${entry.namespace}/${entry.key}  ${entry.version}`);
    }),
  );

db
  .command("rm <namespace> <key>")
  .description("remove a key (its earlier versions stay in the file history)")
  .action(
    run(async (namespace: string, key: string) => {
      const { deleted } = await api<{ deleted: boolean }>("DELETE", `/db/${encodeURIComponent(namespace)}/${encodeURIComponent(key)}`);
      console.log(deleted ? "deleted" : "nothing there");
    }),
  );

db
  .command("export")
  .description("print every value of the workspace database as JSON lines, following every page; --history prints one portable bundle with every key's history instead")
  .option("--history", "one agentsky.database.v1 bundle with every version, for sky db import")
  .option("--reference", "with --history: carry each body by hash only (a copy inside this deployment)")
  .option("--out <file>", "with --history: write the bundle here instead of printing it")
  .action(
    run(async (opts: { history?: boolean; reference?: boolean; out?: string }) => {
      if (opts.history) return emitBundle(await api("GET", `/db/export${bundleQuery({ history: "true", content: opts.reference ? "reference" : undefined })}`), opts.out, "the database");
      let after: string | null = null;
      do {
        const page: { entries: DbEntry[]; next: string | null } = await api("GET", `/db/export${after ? `?after=${encodeURIComponent(after)}` : ""}`);
        for (const entry of page.entries) console.log(JSON.stringify(entry));
        after = page.next;
      } while (after);
    }),
  );

db
  .command("import <file>")
  .description("import a bundle from sky db export --history: key histories are appended; rerunning it changes nothing")
  .option("--request-id <id>", "your id for this import (default: derived from the file)")
  .action(
    run(async (file: string, opts: { requestId?: string }) => {
      const result = await api<{ files: number; versions_added: number; unchanged: number; deleted: number }>("POST", "/db/import", bundleBody(file, opts.requestId));
      console.log(`Imported ${result.files} keys: ${result.versions_added} versions added, ${result.unchanged} unchanged, ${result.deleted} deleted`);
    }),
  );

// site — stable public addresses for shared artifacts (from #5246, aa874f3ebe) and deployed apps (host-your-fork)
const site = program.command("site").description("stable public addresses for shared artifacts and deployed apps; a session's port is a live app, see sky session ports");

type SiteJson = { name: string; url: string; kind?: string; artifact_id: string | null; deploy?: { id: string } | null };
const siteLine = (s: SiteJson) => `${s.name}  ${s.url}  ${s.kind === "app" ? `app, deploy ${s.deploy?.id ?? "-"}` : `artifact ${s.artifact_id}`}`;

site
  .command("ls")
  .description("the workspace's sites")
  .option("--json", "print as JSON")
  .action(
    run(async (opts: { json?: boolean }) => {
      const { sites } = await api<{ sites: SiteJson[] }>("GET", "/sites");
      if (opts.json) { console.log(JSON.stringify(sites, null, 2)); return; }
      for (const s of sites) console.log(siteLine(s));
    }),
  );

site
  .command("get <name>")
  .description("one site and its address")
  .action(run(async (name: string) => { console.log(siteLine(await api<SiteJson>("GET", `/sites/${encodeURIComponent(name)}`))); }));

site
  .command("create <name> <artifact>")
  .description("give a shared artifact a stable address")
  .action(run(async (name: string, artifact: string) => { console.log(siteLine(await api<SiteJson>("POST", "/sites", { name, artifact_id: artifact }))); }));

site
  .command("point <name> <artifact>")
  .description("point a site at another shared artifact; the address stays")
  .action(run(async (name: string, artifact: string) => { console.log(siteLine(await api<SiteJson>("PATCH", `/sites/${encodeURIComponent(name)}`, { artifact_id: artifact }))); }));

site
  .command("deploy <name> <dir>")
  .description("deploy a built frontend (a static site or a single-page app) as the workspace's app site, on its own stable address")
  .option("--entry <file>", "the file the bare address answers with (default index.html)")
  .option("--no-spa", "answer unknown page paths with 404 instead of the entry")
  .action(
    run(async (name: string, dir: string, opts: { entry?: string; spa?: boolean }) => {
      const site = await deploySite(name, dir, opts);
      console.log(`${site.name}  ${site.url}  deploy ${site.deploy?.id ?? "-"} (${site.deploy?.file_count ?? 0} files, ${site.deploy?.bytes ?? 0} bytes)`);
      if (site.app_origin) console.log(`register its sign-in: sky api POST /oauth_clients -d '{"name":"${site.name}","client_type":"public","scopes":["read","write"],"redirect_uris":["${site.app_origin}/callback"]}'`);
    }),
  );

const siteDomain = site.command("domain").description("custom domains for a deployed app site: TXT ownership proof, then the edge certificate");

siteDomain
  .command("add <name> <hostname>")
  .description("give an app site a custom domain; prints the TXT and CNAME records to add")
  .action(run(async (name: string, hostname: string) => { for (const line of domainLines(await addDomain(name, hostname))) console.log(line); }));

siteDomain
  .command("ls <name>")
  .description("an app site's custom domains and where each stands")
  .action(run(async (name: string) => { for (const domain of await listDomains(name)) for (const line of domainLines(domain)) console.log(line); }));

siteDomain
  .command("verify <name> <hostname>")
  .description("check the TXT ownership record now")
  .action(run(async (name: string, hostname: string) => { for (const line of domainLines(await verifyDomain(name, hostname))) console.log(line); }));

siteDomain
  .command("rm <name> <hostname>")
  .description("remove a custom domain; the edge stops routing it")
  .action(run(async (name: string, hostname: string) => { await removeDomain(name, hostname); console.log("deleted"); }));

site
  .command("rm <name>")
  .description("remove a site; its address stops answering")
  .action(
    run(async (name: string) => {
      await api("DELETE", `/sites/${encodeURIComponent(name)}`);
      console.log("deleted");
    }),
  );

// ---------------------------------------------------------------------------
// browser-profile — saved-login profiles (the session's persistent browser)
// ---------------------------------------------------------------------------
const browserProfile = program.command("browser-profile").description("saved-login profiles: the sites your agents stay signed in to");

browserProfile
  .command("list")
  .description("your browser, with whom you shared it, and the browsers shared with you in this workspace")
  .option("--json", "print as JSON")
  .action(
    run(async (opts: { json?: boolean }) => {
      const profiles = await browserProfilesLib.listBrowserProfiles();
      if (opts.json) { console.log(JSON.stringify(profiles, null, 2)); return; }
      if (!profiles.length) console.log("no browser profiles");
      for (const p of profiles) console.log(browserProfilesLib.renderBrowserProfile(p));
    }),
  );

browserProfile
  .command("sites")
  .description("list the sites your browser is signed in to")
  .option("--json", "print as JSON")
  .action(
    run(async (opts: { json?: boolean }) => {
      const sites = await browserProfilesLib.listBrowserProfileSites();
      if (opts.json) { console.log(JSON.stringify(sites, null, 2)); return; }
      if (!sites.length) console.log("no sites");
      console.log(`${"SITE".padEnd(40)} ${"STATUS".padEnd(14)} SIGNED IN BY  LAST USED`);
      for (const s of sites) console.log(browserProfilesLib.renderBrowserProfileSite(s));
    }),
  );

browserProfile
  .command("import")
  .description("import saved browser state into your browser; reads Playwright storage state JSON from stdin or --file")
  .option("--file <path>", "path to a Playwright storage state JSON file (reads stdin if omitted)")
  .option("--session <id>", "restore into your running session and report whether its browser is ready")
  .action(
    run(async (opts: { file?: string; session?: string }) => {
      let raw: string;
      if (opts.file) {
        const { readFileSync: rf } = await import("node:fs");
        raw = rf(opts.file, "utf8");
      } else {
        raw = await new Promise<string>((resolve) => {
          const chunks: Buffer[] = [];
          process.stdin.on("data", (d: Buffer) => chunks.push(d));
          process.stdin.on("end", () => resolve(Buffer.concat(chunks).toString()));
        });
      }
      const state = JSON.parse(raw) as unknown;
      const result = await browserProfilesLib.importBrowserProfileState("mine", { state, ...(opts.session ? { session_id: opts.session } : {}) });
      console.log(`Imported ${result.sites.length} site${result.sites.length === 1 ? "" : "s"}: ${result.sites.join(", ")}`);
      if (result.delivery) console.log(result.delivery.ready ? "Session browser ready" : "Saved; session browser is not ready yet");
    }),
  );

browserProfile
  .command("remove-site <site>")
  .description("sign your browser out of a site everywhere (the agent will need to sign in again)")
  .action(
    run(async (site: string) => {
      await browserProfilesLib.removeBrowserProfileSite(site);
      console.log(`Signed out of ${site}`);
    }),
  );

browserProfile
  .command("share")
  .description("share your browser in this workspace: with one member (--member <user id>) or everyone; every site unless --sites")
  .option("--member <userId>", "the member to share with (default: everyone in the workspace)")
  .option("--sites <sites>", "comma-separated sites to share (default: every site)")
  .action(
    run(async (opts: { member?: string; sites?: string }) => {
      const share = await browserProfilesLib.shareBrowserProfile(opts.member, (opts.sites ?? "").split(",").map((s) => s.trim()).filter(Boolean));
      console.log(browserProfilesLib.renderBrowserProfileShare(share));
    }),
  );

browserProfile
  .command("unshare <shareId>")
  .description("stop a share of your browser; it ends from the grantee's next turn")
  .action(
    run(async (shareId: string) => {
      await browserProfilesLib.unshareBrowserProfile(shareId);
      console.log(`Stopped share ${shareId}`);
    }),
  );

// ---------------------------------------------------------------------------
// notifications — email and push notification preferences
// ---------------------------------------------------------------------------
type NotificationPreferences = {
  email: { needs_you: boolean; done: boolean; shared: boolean; marketing?: boolean };
  push: { needs_you: boolean; done: boolean; shared: boolean };
  popup: { needs_you: string; done: string; shared: string };
  sound: boolean;
  chat: { needs_you: string[]; done: string[]; shared: string[] };
  attention_rules?: string;
  hold?: { quiet_hours: { start: string; end: string; time_zone: string } | null; snooze_until: string | null; digest?: { every: "hour" } | { every: "day"; at: string; time_zone: string } | null; muted_tasks: string[] };
};

const printNotificationPreferences = (prefs: NotificationPreferences) => {
  console.log(`email:  needs_you=${prefs.email.needs_you}  done=${prefs.email.done}  shared=${prefs.email.shared}${prefs.email.marketing === undefined ? "" : `  marketing=${prefs.email.marketing}`}`);
  console.log(`push:   needs_you=${prefs.push.needs_you}  done=${prefs.push.done}  shared=${prefs.push.shared}`);
  console.log(`popup:  needs_you=${prefs.popup.needs_you}  done=${prefs.popup.done}  shared=${prefs.popup.shared}  sound=${prefs.sound}`);
  console.log(`chat:   needs_you=${prefs.chat.needs_you.join(",") || "none"}  done=${prefs.chat.done.join(",") || "none"}  shared=${prefs.chat.shared.join(",") || "none"}`);
  console.log(`rules:  ${prefs.attention_rules || "none"}`);
  if (prefs.hold) {
    const quiet = prefs.hold.quiet_hours ? `${prefs.hold.quiet_hours.start}-${prefs.hold.quiet_hours.end} ${prefs.hold.quiet_hours.time_zone}` : "none";
    const digest = !prefs.hold.digest ? "off" : prefs.hold.digest.every === "hour" ? "hourly" : `daily ${prefs.hold.digest.at} ${prefs.hold.digest.time_zone}`;
    console.log(`hold:   quiet=${quiet}  snooze_until=${prefs.hold.snooze_until ?? "none"}  digest=${digest}  muted=${prefs.hold.muted_tasks.join(",") || "none"}`);
  }
};

const SNOOZE_LENGTH = /^(\d{1,3})(m|h|d)$/;
const SNOOZE_UNIT_MS: Record<string, number> = { m: 60_000, h: 3_600_000, d: 86_400_000 };

const notifications = program.command("notifications").description("when tasks reach you: pop-ups, sound, email and push");

notifications
  .command("get")
  .description("show the current notification preferences")
  .option("--json", "print as JSON")
  .action(
    run(async (opts: { json?: boolean }) => {
      const { notification_preferences: prefs } = await api<{ notification_preferences: NotificationPreferences }>("GET", "/notification-preferences");
      if (opts.json) { console.log(JSON.stringify(prefs, null, 2)); return; }
      printNotificationPreferences(prefs);
    }),
  );

notifications
  .command("send <session>")
  .description("tell yourself something about a chat; your choices pick the channel")
  .requiredOption("--title <text>", "one line that stands alone")
  .option("--body <text>", "a second line")
  .option("--kind <kind>", "needs_you or done", "needs_you")
  .action(
    run(async (session: string, opts: { title: string; body?: string; kind: string }) => {
      const { notice } = await api<{ notice: { id: string } }>("POST", "/notifications", { session_id: session, kind: opts.kind, title: opts.title, ...(opts.body ? { body: opts.body } : {}) });
      console.log(`Sent ${notice.id}`);
    }),
  );

notifications
  .command("list")
  .description("your latest notices")
  .option("--json", "print as JSON")
  .action(
    run(async (opts: { json?: boolean }) => {
      const { data } = await api<{ data: Array<{ kind: string; title: string; created_at: string }> }>("GET", "/notifications");
      if (opts.json) { console.log(JSON.stringify(data, null, 2)); return; }
      for (const notice of data) console.log(`${notice.created_at}  ${notice.kind}  ${notice.title}`);
    }),
  );

notifications
  .command("actions <session>")
  .description("what your notification about a chat can answer (allow, deny, reply), with its action token")
  .option("--json", "print as JSON")
  .action(
    run(async (session: string, opts: { json?: boolean }) => {
      const { notice } = await api<{ notice: { request_id: string | null; actions: Array<{ id: string }>; action_token: string; expires_at: string } | null }>("GET", `/notification-actions?session_id=${encodeURIComponent(session)}`);
      if (opts.json) { console.log(JSON.stringify(notice, null, 2)); return; }
      if (!notice) { console.log("Nothing in this chat can be answered from a notification."); return; }
      console.log(`${notice.actions.map((action) => action.id).join(", ")}  (until ${notice.expires_at})`);
      console.log(notice.action_token);
    }),
  );

notifications
  .command("act <token> <action>")
  .description("answer a notification with its action token: allow, deny or reply")
  .option("--text <text>", "the reply, for reply")
  .action(
    run(async (token: string, action: string, opts: { text?: string }) => {
      const result = await api<{ session_id: string; message_id: string | null }>("POST", "/notification-actions", { token, action, ...(opts.text ? { text: opts.text } : {}) });
      console.log(`Sent to ${result.session_id}`);
    }),
  );

notifications
  .command("unsubscribe-marketing")
  .description("stop AgentSky marketing email to your address; login and account email continue")
  .action(
    run(async () => {
      const { marketing } = await unsubscribeMarketing();
      console.log(marketing ? "Marketing email is still on." : "Unsubscribed from AgentSky marketing email.");
    }),
  );

notifications
  .command("set")
  .description("update notification preferences (pass at least one flag)")
  .option("--email-needs-you <bool>", "email when the task needs your input: true or false")
  .option("--email-done <bool>", "email when the task finishes: true or false")
  .option("--push-needs-you <bool>", "push notification when the task needs your input: true or false")
  .option("--push-done <bool>", "push notification when the task finishes: true or false")
  .option("--email-shared <bool>", "email when a chat is shared with you: true or false")
  .option("--push-shared <bool>", "push notification when a chat is shared with you: true or false")
  .option("--popup-needs-you <when>", "pop up when a task needs you: always, away or never")
  .option("--popup-done <when>", "pop up when a task finishes: always, away or never")
  .option("--popup-shared <when>", "pop up when a chat is shared with you: always, away or never")
  .option("--sound <bool>", "pop-ups make a sound: true or false")
  .option("--chat-needs-you <apps>", "chat apps a task that needs you also goes to, comma separated (imessage,slack,telegram,lark,discord,whatsapp), or none")
  .option("--chat-done <apps>", "chat apps a finished task also goes to, or none")
  .option("--chat-shared <apps>", "chat apps a shared chat also goes to, or none")
  .option("--attention-rules <text>", "your own words on what deserves your attention, read when a turn you did not start is judged; empty removes them")
  .option("--quiet <window>", "hold news of finished tasks daily, as HH:MM-HH:MM Area/City (e.g. 22:00-08:00 America/Los_Angeles), or off")
  .option("--snooze <length>", "hold news of finished tasks for a while: 30m, 2h, 1d (at most 30d), or off")
  .option("--digest <when>", "gather news of finished tasks into one message: hourly, daily HH:MM Area/City (e.g. daily 09:00 Europe/Berlin), or off")
  .option("--mute <task>", "stop news of one task finishing")
  .option("--unmute <task>", "news of that task finishing comes again")
  .action(
    run(async (opts: { quiet?: string; snooze?: string; digest?: string; mute?: string; unmute?: string; emailNeedsYou?: string; emailDone?: string; pushNeedsYou?: string; pushDone?: string; emailShared?: string; pushShared?: string; popupNeedsYou?: string; popupDone?: string; popupShared?: string; sound?: string; attentionRules?: string; chatNeedsYou?: string; chatDone?: string; chatShared?: string }) => {
      const parseBool = (v: string | undefined) => v === undefined ? undefined : v === "true" ? true : v === "false" ? false : (() => { throw new ApiError(400, "invalid_request", "value must be true or false"); })();
      const email: Partial<{ needs_you: boolean; done: boolean; shared: boolean }> = {};
      const push: Partial<{ needs_you: boolean; done: boolean; shared: boolean }> = {};
      const ny_e = parseBool(opts.emailNeedsYou); if (ny_e !== undefined) email.needs_you = ny_e;
      const d_e = parseBool(opts.emailDone); if (d_e !== undefined) email.done = d_e;
      const ny_p = parseBool(opts.pushNeedsYou); if (ny_p !== undefined) push.needs_you = ny_p;
      const d_p = parseBool(opts.pushDone); if (d_p !== undefined) push.done = d_p;
      const s_e = parseBool(opts.emailShared); if (s_e !== undefined) email.shared = s_e;
      const s_p = parseBool(opts.pushShared); if (s_p !== undefined) push.shared = s_p;
      const parseWhen = (v: string | undefined) => v === undefined || ["always", "away", "never"].includes(v) ? v : (() => { throw new ApiError(400, "invalid_request", "value must be always, away or never"); })();
      const popup = Object.fromEntries(Object.entries({ needs_you: parseWhen(opts.popupNeedsYou), done: parseWhen(opts.popupDone), shared: parseWhen(opts.popupShared) }).filter(([, when]) => when !== undefined));
      const sound = parseBool(opts.sound);
      const parseChats = (v: string | undefined) => v === undefined ? undefined : v === "none" ? [] : v.split(",").map((app) => app.trim()).filter(Boolean);
      const chat = Object.fromEntries(Object.entries({ needs_you: parseChats(opts.chatNeedsYou), done: parseChats(opts.chatDone), shared: parseChats(opts.chatShared) }).filter(([, apps]) => apps !== undefined));
      const hold: Record<string, unknown> = {};
      if (opts.quiet !== undefined) {
        const window = /^([01]\d|2[0-3]):([0-5]\d)-([01]\d|2[0-3]):([0-5]\d)\s+(\S+)$/.exec(opts.quiet.trim());
        if (opts.quiet.trim() === "off") hold.quiet_hours = null;
        else if (window) hold.quiet_hours = { start: `${window[1]}:${window[2]}`, end: `${window[3]}:${window[4]}`, time_zone: window[5] };
        else throw new ApiError(400, "invalid_request", "--quiet must be HH:MM-HH:MM Area/City, or off");
      }
      if (opts.snooze !== undefined) {
        const length = SNOOZE_LENGTH.exec(opts.snooze.trim());
        if (opts.snooze.trim() === "off") hold.snooze_until = null;
        else if (length && Number(length[1]) > 0) hold.snooze_until = new Date(Date.now() + Number(length[1]) * SNOOZE_UNIT_MS[length[2]!]!).toISOString();
        else throw new ApiError(400, "invalid_request", "--snooze must be a length like 30m, 2h or 1d, or off");
      }
      if (opts.digest !== undefined) {
        const daily = /^daily\s+([01]\d|2[0-3]):([0-5]\d)\s+(\S+)$/.exec(opts.digest.trim());
        if (opts.digest.trim() === "off") hold.digest = null;
        else if (opts.digest.trim() === "hourly") hold.digest = { every: "hour" };
        else if (daily) hold.digest = { every: "day", at: `${daily[1]}:${daily[2]}`, time_zone: daily[3] };
        else throw new ApiError(400, "invalid_request", "--digest must be hourly, daily HH:MM Area/City, or off");
      }
      if (opts.mute) hold.mute = [opts.mute];
      if (opts.unmute) hold.unmute = [opts.unmute];
      if (!Object.keys(email).length && !Object.keys(push).length && !Object.keys(popup).length && !Object.keys(chat).length && !Object.keys(hold).length && sound === undefined && opts.attentionRules === undefined) throw new ApiError(400, "invalid_request", "pass at least one --email-*, --push-*, --popup-*, --chat-*, --quiet, --snooze, --digest, --mute, --unmute, --attention-rules or --sound flag");
      const { notification_preferences: prefs } = await api<{ notification_preferences: NotificationPreferences }>("PATCH", "/notification-preferences", {
        ...(Object.keys(email).length ? { email } : {}),
        ...(Object.keys(push).length ? { push } : {}),
        ...(Object.keys(popup).length ? { popup } : {}),
        ...(sound === undefined ? {} : { sound }),
        ...(Object.keys(chat).length ? { chat } : {}),
        ...(opts.attentionRules !== undefined ? { attention_rules: opts.attentionRules } : {}),
        ...(Object.keys(hold).length ? { hold } : {}),
      });
      printNotificationPreferences(prefs);
    }),
  );

// ---------------------------------------------------------------------------
// help — search the AgentSky help center
// ---------------------------------------------------------------------------
const helpBase = () => agentUseBase().replace(/\/$/, "");

async function helpFetch<T>(path: string): Promise<T> {
  const res = await fetch(`${helpBase()}${path}`, { headers: { "user-agent": USER_AGENT } });
  if (!res.ok) {
    let msg = `${res.status} ${res.statusText}`;
    try { const b = (await res.json()) as { error?: string }; if (b.error) msg = b.error; } catch { /* non-JSON */ }
    throw new ApiError(res.status, "http_error", msg);
  }
  return (await res.json()) as T;
}

type HelpHit = { slug: string; title: string; summary?: string; snippet: string; category: string; score: number; tags: string[] };
type HelpArticle = { slug: string; title: string; summary?: string; category: string; tags: string[]; aliases: string[]; lastEditAt: string; body: string };

const help = program.command("help").description("search the AgentSky help center");

help
  .command("search <query...>")
  .description("search help articles, best match first")
  .option("--top <n>", "how many results (1–20, default 5)", "5")
  .option("--json", "print as JSON")
  .action(
    run(async (words: string[], opts: { top: string; json?: boolean }) => {
      const q = words.join(" ");
      const topK = Math.min(Math.max(parseInt(opts.top, 10) || 5, 1), 20);
      const { results } = await helpFetch<{ results: HelpHit[] }>(`/api/v1/help/search?${new URLSearchParams({ q, top_k: String(topK) })}`);
      if (opts.json) { console.log(JSON.stringify(results, null, 2)); return; }
      if (!results.length) { console.log("no results"); return; }
      for (const hit of results) console.log(`${hit.slug.padEnd(40)} ${hit.title}\n  ${hit.snippet.slice(0, 100)}`);
    }),
  );

help
  .command("get <slug>")
  .description("read a help article by its slug")
  .option("--json", "print as JSON")
  .action(
    run(async (slug: string, opts: { json?: boolean }) => {
      const article = await helpFetch<HelpArticle>(`/api/v1/help/${encodeURIComponent(slug)}`);
      if (opts.json) { console.log(JSON.stringify(article, null, 2)); return; }
      console.log(`# ${article.title}\n`);
      console.log(article.body);
    }),
  );

// ---------------------------------------------------------------------------
// api — any documented /v1 operation, with the logged-in key
// ---------------------------------------------------------------------------
program
  .command("api <method> [path...]")
  .description("call any AgentSky API operation (GET|POST|PUT|PATCH|DELETE <path>), or `sky api search <words…>` to find one")
  .option("-d, --data <json>", "JSON body: inline, @file, or - for stdin")
  .option("-q, --query <key=value>", "query parameter (repeatable)", (v: string, acc: string[]) => [...acc, v], [] as string[])
  .option("--workspace <slug>", "send the request in this workspace (X-Universe)")
  .option("--idempotency-key <key>", "retry-safe key for a POST")
  .option("-o, --output <file>", "save the body to a file (for downloads)")
  .action(
    run(async (method: string, rest: string[], opts: ApiCommandOptions) => {
      if (method.toLowerCase() === "search") return searchApi(rest);
      if (rest.length !== 1) throw new Error("usage: sky api <METHOD> <path> (one path), or sky api search <words…>");
      return callApi(method, rest[0], opts);
    }),
  );

// ---------------------------------------------------------------------------
// tool — the platform MCP server's tools, with the logged-in key
// ---------------------------------------------------------------------------
const tool = program.command("tool").description("list and call the tools of AgentSky's MCP server (the same ones an agent sees)");
tool
  .command("list")
  .description("every tool this key can call, one per line")
  .option("--json", "print the tools with their input schemas as JSON")
  .action(run(async (opts: { json?: boolean }) => listTools(opts)));
tool
  .command("call <name>")
  .description("call one tool; its arguments go in --json")
  .option("--json <arguments>", "the tool's arguments as a JSON object: inline, @file, or - for stdin")
  .action(run(async (name: string, opts: { json?: string }) => callTool(name, opts)));

// ---------------------------------------------------------------------------
// agent edit, skill versions, memory notes, workspace context — the
// Library and Settings actions of the web and the Mac, each one /v1 operation
// ---------------------------------------------------------------------------
agent
  .command("edit <id>")
  .description("change an agent's name, description, engine, model or thinking level (as its Library folder does); instruction files and custom data through agent.toml and `sky deploy`")
  .option("--name <name>", "new name")
  .option("--description <text>", "new description (at most 500 characters)")
  .option("--engine <agentType>", "engine, e.g. CLAUDE_CODE, CODEX, HERMES")
  .option("--model <llm>", "model id, e.g. anthropic/claude-sonnet-4-5")
  .option("--thinking <effort>", "reasoning effort, or \"default\" to clear the pin")
  .action(
    run(async (id: string, opts: { name?: string; description?: string; engine?: string; model?: string; thinking?: string }) => {
      const body = {
        ...(opts.name ? { displayName: opts.name } : {}),
        ...(opts.description !== undefined ? { description: opts.description } : {}),
        ...(opts.engine ? { agentType: opts.engine } : {}),
        ...(opts.model ? { llm: opts.model } : {}),
        ...(opts.thinking ? { reasoningEffort: opts.thinking === "default" ? null : opts.thinking } : {}),
      };
      if (!Object.keys(body).length) throw new Error("pass at least one of --name, --description, --engine, --model, --thinking");
      const { agent: a } = await api<{ agent: AgentSummary }>("PATCH", `/agents/${encodeURIComponent(id)}`, body);
      console.log(`${a.id} — ${a.displayName} · ${a.agentType} · ${a.llm}${a.reasoningEffort ? ` · ${a.reasoningEffort}` : ""}`);
    }),
  );

type SkillRevisionRow = { id: string; createdAt?: string; created_at?: string; files?: unknown[] };

skills
  .command("revisions <skillId>")
  .description("deprecated: sky plugins revisions skill:<id>")
  .option("--json", "print as JSON")
  .action(
    run(async (skillId: string, opts: { json?: boolean }) => {
      pluginsLib.deprecatedCommand("skills revisions", `revisions skill:${skillId}`);
      const rows: SkillRevisionRow[] = await pluginsLib.listPluginRevisions(`skill:${skillId}`);
      if (opts.json) return void console.log(JSON.stringify(rows, null, 2));
      if (!rows.length) return void console.log("no versions");
      for (const r of rows) console.log(`${r.id}  ${r.createdAt ?? r.created_at ?? ""}`);
    }),
  );

skills
  .command("cat <skillId> <revisionId> <path>")
  .description("deprecated: sky plugins cat skill:<id> <revisionId> <path>")
  .action(
    run(async (skillId: string, revisionId: string, path: string) => {
      pluginsLib.deprecatedCommand("skills cat", `cat skill:${skillId} ${revisionId} ${path}`);
      process.stdout.write(await pluginsLib.readPluginFile(`skill:${skillId}`, revisionId, path));
    }),
  );

skills
  .command("rm <skillId>")
  .description("deprecated: sky plugins rm skill:<id>")
  .action(
    run(async (skillId: string) => {
      pluginsLib.deprecatedCommand("skills rm", `rm skill:${skillId}`);
      await pluginsLib.removePlugin(`skill:${skillId}`);
      console.log(`Deleted ${skillId}`);
    }),
  );

const notes = program.command("notes").description("memory notes in the Library's memory stores: list, read, write (every save keeps a version), export and import");

notes
  .command("stores")
  .description("the workspace's memory stores")
  .action(
    run(async () => {
      const { memory_stores: stores } = await api<{ memory_stores: { id: string; name: string }[] }>("GET", "/memory_stores?limit=100");
      if (!stores.length) return void console.log("no memory stores");
      for (const st of stores) console.log(`${st.id}  ${st.name}`);
    }),
  );

notes
  .command("search <query>")
  .description("search the workspace's memory notes by path and content: plain words, \"an exact phrase\" or /a regex/")
  .option("--store <name>", "only this memory store, by its name")
  .option("--limit <n>", "page size (default 20, at most 100)")
  .option("--cursor <cursor>", "continue from a previous page")
  .option("--json", "print the answer as JSON")
  .action(
    run(async (query: string, opts: { store?: string; limit?: string; cursor?: string; json?: boolean }) => {
      const params = new URLSearchParams({ q: query });
      if (opts.store) params.set("store", opts.store);
      if (opts.limit) params.set("limit", opts.limit);
      if (opts.cursor) params.set("cursor", opts.cursor);
      const page = await api<SearchPage>("GET", `/memory_stores/search?${params}`);
      console.log(opts.json ? JSON.stringify(page, null, 2) : renderSearchPage(page));
    }),
  );

notes
  .command("list <storeId> [folder]")
  .description("the notes in a store, optionally under a folder ending in /")
  .action(
    run(async (storeId: string, folder?: string) => {
      const q = folder ? `&path_prefix=${encodeURIComponent(folder)}` : "";
      const { memories } = await api<{ memories: { id: string; path: string }[] }>("GET", `/memory_stores/${encodeURIComponent(storeId)}/memories?limit=100${q}`);
      if (!memories.length) return void console.log("no notes");
      for (const n of memories) console.log(`${n.id}  ${n.path}`);
    }),
  );

notes
  .command("read <storeId> <noteId>")
  .description("print one note")
  .action(
    run(async (storeId: string, noteId: string) => {
      const { memory } = await api<{ memory: { path: string; content: string } }>("GET", `/memory_stores/${encodeURIComponent(storeId)}/memories/${encodeURIComponent(noteId)}`);
      process.stdout.write(memory.content.endsWith("\n") ? memory.content : `${memory.content}\n`);
    }),
  );

notes
  .command("rm <storeId> <noteId>")
  .description("delete one note from a workspace memory store")
  .action(
    run(async (storeId: string, noteId: string) => {
      await api("DELETE", `/memory_stores/${encodeURIComponent(storeId)}/memories/${encodeURIComponent(noteId)}`);
      console.log(`Deleted ${noteId}`);
    }),
  );

notes
  .command("save <storeId> <file>")
  .description("write a note from a local file: --path creates one, --note saves a new version of one")
  .option("--path <path>", "path of a new note, e.g. /projects/launch.md")
  .option("--note <noteId>", "the note to update")
  .action(
    run(async (storeId: string, file: string, opts: { path?: string; note?: string }) => {
      if (!opts.path === !opts.note) throw new Error("pass exactly one of --path (new note) or --note (update)");
      const content = readFileSync(file, "utf8");
      const target = `/memory_stores/${encodeURIComponent(storeId)}/memories${opts.note ? `/${encodeURIComponent(opts.note)}` : ""}`;
      const { memory } = await api<{ memory: { id: string; path: string } }>("POST", target, { content, ...(opts.path ? { path: opts.path } : {}) });
      console.log(`Saved ${memory.path} (${memory.id})`);
    }),
  );

notes
  .command("export <storeId>")
  .description("every current note of a store as one agentsky.memory.v1 file, at one consistent revision (history stays on the server)")
  .option("--out <file>", "write the export here instead of printing it")
  .action(
    run(async (storeId: string, opts: { out?: string }) => {
      const file = await exportMemoryStore(storeId);
      const text = `${JSON.stringify(file, null, 2)}\n`;
      if (!opts.out) return void process.stdout.write(text);
      writeFileSync(opts.out, text);
      console.log(`Exported ${file.notes.length} notes to ${opts.out}`);
    }),
  );

notes
  .command("import <storeId> <file>")
  .description("create a store's notes from an export file in atomic batches of 100; rerunning the same import replays it instead of writing twice")
  .option("--request-id <prefix>", "the replay key prefix for this import (default: derived from the file)")
  .action(
    run(async (storeId: string, file: string, opts: { requestId?: string }) => {
      const receipt = await importMemoryStore(storeId, parseMemoryExport(readFileSync(file, "utf8")), opts.requestId);
      console.log(`Imported ${receipt.imported} notes`);
    }),
  );

workspace
  .command("context")
  .description("what every session in the workspace loads at start: AGENTS.md, MEMORY.md, indexes, your member page")
  .action(
    run(async () => {
      console.log(JSON.stringify(await api("GET", "/workspace-context"), null, 2));
    }),
  );

// ---------------------------------------------------------------------------
// vault — credentials granted to sessions
// ---------------------------------------------------------------------------
const vault = program.command("vault").description("vaults: credentials a session is granted when it starts (values write-only)");

vault.command("list").description("the workspace's vaults").action(
  run(async () => {
    const vaults = await vaultsLib.listVaults();
    if (!vaults.length) console.log("no vaults");
    for (const v of vaults) console.log(`${v.id}  ${v.display_name}`);
  }),
);

vault
  .command("create <name>")
  .description("create a vault; pass its id as vault_ids when starting a session")
  .action(
    run(async (name: string) => {
      const { vault: created } = await api<{ vault: vaultsLib.Vault }>("POST", "/vaults", { display_name: name });
      console.log(`${created.id}  ${created.display_name}`);
    }),
  );

vault
  .command("show <vaultId>")
  .description("a vault's secrets (metadata only)")
  .action(
    run(async (vaultId: string) => {
      const secrets = await vaultsLib.listSecrets(vaultId);
      if (!secrets.length) console.log("no secrets");
      for (const secret of secrets) console.log(vaultsLib.secretLine(secret));
    }),
  );

vault
  .command("rm <vaultId>")
  .description("delete a vault and every secret in it")
  .option("-y, --yes", "skip the confirmation prompt")
  .action(
    run(async (vaultId: string, opts: { yes?: boolean }) => {
      if (!opts.yes && !(await vaultsLib.confirmPrompt(`Delete ${vaultId} and every secret in it?`))) return void console.log("Aborted.");
      await api("DELETE", `/vaults/${encodeURIComponent(vaultId)}`);
      console.log(`Deleted ${vaultId}`);
    }),
  );

vault
  .command("move <intoVaultId>")
  .description("move the secrets of other vaults into this one")
  .requiredOption("--from <vaultId...>", "the vaults to move out of")
  .option("--dry-run", "only report what would move")
  .action(
    run(async (intoVaultId: string, opts: { from: string[]; dryRun?: boolean }) => {
      for (const m of await vaultsLib.moveSecrets(intoVaultId, opts.from, Boolean(opts.dryRun))) {
        console.log(`${m.outcome.padEnd(8)} ${m.name}  from ${m.from}${m.reason ? `  (${m.reason})` : ""}`);
      }
    }),
  );

const vaultSecret = vault.command("secret").description("the secrets in a vault");

vaultSecret
  .command("add <vaultId> <name>")
  .description("add an environment variable (value from stdin or a hidden prompt), or an MCP server's bearer token with --mcp; it is saved as yours, so only sessions' turns that act for you use it")
  .option("--host <host...>", "hosts the environment variable may be sent to")
  .option("--header <name>", "the header it is sent in (default: Authorization)")
  .option("--template <template>", "how the header value is built, e.g. 'Bearer {secret}'")
  .option("--mcp <url>", "store a bearer token for this MCP server instead; <name> is its display name")
  .action(
    run(async (vaultId: string, name: string, opts: { host?: string[]; header?: string; template?: string; mcp?: string }) => {
      const value = await vaultsLib.readSecretValue(opts.mcp ? "Token: " : `Value for ${name}: `);
      if (!value) throw new ApiError(400, "no_value", "no value provided");
      const input: vaultsLib.SecretInput = opts.mcp
        ? { kind: "mcp", url: opts.mcp, token: value, displayName: name }
        : { kind: "env", name, value, hosts: opts.host ?? [], header: opts.header, template: opts.template };
      console.log(vaultsLib.secretLine(await vaultsLib.addSecret(vaultId, input)));
    }),
  );

vaultSecret
  .command("rotate <vaultId> <secretId>")
  .description("replace a secret's value in place (stdin or a hidden prompt); running sessions keep working")
  .option("--host <host...>", "also replace the hosts it may be sent to")
  .addOption(new Option("--clear-hosts", "clear all destination sites and stop credential injection").conflicts("host"))
  .option("--keep-value", "only change --host or --clear-hosts, keep the value")
  .action(
    run(async (vaultId: string, secretId: string, opts: { host?: string[]; clearHosts?: boolean; keepValue?: boolean }) => {
      const current = (await vaultsLib.listSecrets(vaultId)).find((s) => s.id === secretId);
      if (!current) throw new ApiError(404, "not_found", `no secret ${secretId} in ${vaultId}`);
      const value = opts.keepValue ? undefined : await vaultsLib.readSecretValue("New value: ");
      if (value === "") throw new ApiError(400, "no_value", "no value provided");
      const field = current.auth_type === "environment_variable" ? "value" : "token";
      console.log(vaultsLib.secretLine(await vaultsLib.updateSecret(vaultId, secretId, { [field]: value, hosts: opts.clearHosts ? [] : opts.host })));
    }),
  );

vaultSecret
  .command("rm <vaultId> <secretId>")
  .description("delete a secret")
  .action(
    run(async (vaultId: string, secretId: string) => {
      await api("DELETE", `/vaults/${encodeURIComponent(vaultId)}/secrets/${encodeURIComponent(secretId)}`);
      console.log(`Deleted ${secretId}`);
    }),
  );

vaultSecret
  .command("validate <vaultId> <secretId>")
  .description("check that an MCP OAuth grant still works")
  .action(
    run(async (vaultId: string, secretId: string) => {
      const { result } = await api<{ result: string }>("POST", `/vaults/${encodeURIComponent(vaultId)}/secrets/${encodeURIComponent(secretId)}/validate`);
      console.log(`${secretId}: ${result}`);
    }),
  );

// ---------------------------------------------------------------------------
// harness
// ---------------------------------------------------------------------------
import { harnessInit, harnessVerify, harnessPush } from "./harness.js";

const harness = program.command("harness").description("workspace harnesses: init, verify, push");

harness
  .command("init [dir]")
  .description("write a harness.json profile skeleton in the given directory (default: .)")
  .action(run(async (dir?: string) => {
    harnessInit(dir ?? ".");
  }));

harness
  .command("verify [dir]")
  .description("validate harness.json against the profile schema; with --handle, also run conformance")
  .option("--handle <@listing>", "catalog listing handle to run conformance against")
  .action(run(async (dir: string | undefined, opts: { handle?: string }) => {
    await harnessVerify(dir ?? ".", { handle: opts.handle });
  }));

harness
  .command("push [dir]")
  .description("create or update the workspace harness from harness.json")
  .option("--version <semver>", "override the version (default: the version in harness.json)")
  .action(run(async (dir: string | undefined, opts: { version?: string }) => {
    await harnessPush(dir ?? ".", { version: opts.version });
  }));
harness
  .command("connect")
  .description("run an ACP agent (the command after --) as a session's brain, over the platform relay")
  .option("--session <id>", "the session to be the brain of (default: $AGENTSKY_HARNESS_RELAY_URL names it)")
  .option("--token <token>", "the harness connect token, hct_… (default: $AGENTSKY_HARNESS_TOKEN)")
  .option("--once", "exit when the connection ends instead of reconnecting")
  .allowExcessArguments(true)
  .action(run(async (opts: { session?: string; token?: string; once?: boolean }) => {
    const { connectHarness, serveHarness, agentCommandFrom } = await import("./harness-connect.js");
    const token = opts.token ?? process.env.AGENTSKY_HARNESS_TOKEN ?? "";
    const url = opts.session ? undefined : process.env.AGENTSKY_HARNESS_RELAY_URL;
    const apiBase = (loadConfig().apiBase ?? "https://api.agentsky.dev").replace(/\/$/, "");
    const ac = new AbortController();
    process.on("SIGINT", () => ac.abort());
    process.on("SIGTERM", () => ac.abort());
    const options = { url, apiBase, session: opts.session, token, command: agentCommandFrom(process.argv), signal: ac.signal };
    process.exitCode = opts.once ? await connectHarness(options) : await serveHarness(options);
  }))

// sky trace — correlate this machine's agent work with the cloud sessions it starts
// ---------------------------------------------------------------------------
const traceCmd = program
  .command("trace")
  .description("correlate this machine's agent work with the cloud sessions it starts (metadata only unless you choose content)");

traceCmd
  .command("start")
  .description("start a trace: a grant for this machine, a root span, and the spool the hooks write to")
  .option("--name <name>", "a name for the task")
  .option("--source <source>", "how this machine reports itself", "claude-code")
  .option("--hooks [settings]", "also install the Claude Code hooks (default: ./.claude/settings.local.json)")
  .option("--capture <scopes>", "also send content, redacted on this machine first: any of prompts,tool_output,files")
  .option("--file <path>", "a file the files scope may send (repeatable)", collect)
  .option("--dir <path>", "a folder whose files the files scope may send when a file tool touches them (repeatable)", collect)
  .action(run(async (opts: { name?: string; source: string; hooks?: string | boolean; capture?: string; file?: string[]; dir?: string[] }) => {
    const { readState, writeState, record, installClaudeHooks, parseContentScopes, chosenPaths, fileEvent } = await import("./trace.js");
    if (readState()) throw new Error("a trace is already running here — `sky trace stop` it first");
    const scopes = parseContentScopes(opts.capture);
    const chosen = chosenPaths(opts.file ?? [], opts.dir ?? []);
    if ((chosen.files.length || chosen.dirs.length) && !scopes.includes("files")) throw new Error("--file and --dir need --capture files");
    if (scopes.includes("files") && !chosen.files.length && !chosen.dirs.length) throw new Error("--capture files needs at least one --file or --dir");
    const { trace } = await api<{ trace: { id: string; expires_at: string } }>("POST", "/traces", opts.name ? { name: opts.name } : {});
    const { grant, token } = await api<{ grant: { id: string; expires_at: string }; token: string }>("POST", `/traces/${trace.id}/grants`, {
      source: opts.source, ...(scopes.length ? { content_scopes: scopes } : {}),
    });
    const root = `task:${trace.id}`;
    const state = {
      trace_id: trace.id, grant_id: grant.id, token, source: opts.source, api_base: apiBase(), next_sequence: 0, root_span: root,
      ...(scopes.length ? { content_scopes: scopes, files: chosen.files, dirs: chosen.dirs } : {}),
    };
    writeState(state);
    record(() => [
      { span_id: root, parent_span_id: null, kind: "start", name: opts.name ?? "task" },
      ...chosen.files.flatMap((path) => fileEvent(root, path, state) ?? []),
    ]);
    console.log(`Tracing ${trace.id} as ${opts.source} until ${grant.expires_at}`);
    console.log(scopes.length ? `  content: ${scopes.join(", ")} (redacted here before it leaves)` : "  metadata only");
    if (opts.hooks) console.log(`  hooks: ${installClaudeHooks(resolve(typeof opts.hooks === "string" ? opts.hooks : ".claude/settings.local.json"))}`);
    console.log(`  a session started elsewhere joins it with metadata {"trace_id": "${trace.id}"}`);
    console.log(`  sky trace show ${trace.id}`);
  }));

traceCmd
  .command("hook")
  .description("record one Claude Code hook event read from stdin (run by the installed hooks; never fails, prints nothing)")
  .action(async () => {
    try {
      const { readState, record, flush, grantSender, eventsForClaudeHook, contentForClaudeHook, clearState } = await import("./trace.js");
      const chunks: Buffer[] = [];
      for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
      const input = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
      if (!record((state) => [...eventsForClaudeHook(input, state), ...contentForClaudeHook(input, state)])) return;
      const state = readState();
      if (!state) return;
      const outcome = await flush(grantSender(state, 3_000));
      if (outcome.stopped === "grant_revoked" || outcome.stopped === "grant_expired") clearState();
    } catch {
      // A trace never interferes with the agent it watches.
    }
  });

traceCmd
  .command("flush")
  .description("send what the spool holds, retrying with backoff")
  .action(run(async () => {
    const { readState, flush, grantSender } = await import("./trace.js");
    const state = readState();
    if (!state) throw new Error("no trace is running here");
    const outcome = await flush(grantSender(state), { attempts: 4 });
    console.log(`sent ${outcome.sent}, refused ${outcome.refused}, given up ${outcome.expired}, still pending ${outcome.pending}${outcome.stopped ? ` (stopped: ${outcome.stopped})` : ""}`);
  }));

traceCmd
  .command("status")
  .description("the running trace and its spool")
  .action(run(async () => {
    const { readState, spoolStatus } = await import("./trace.js");
    const state = readState();
    if (!state) {
      console.log("No trace is running here.");
      return;
    }
    const spool = spoolStatus();
    console.log(`${state.trace_id} as ${state.source}: ${spool.pending} pending, ${spool.dropped_full} dropped (spool full), ${spool.dropped_expired} given up, ${spool.refused} refused`);
  }));

traceCmd
  .command("show [id]")
  .description("the trace bundle: spans, the sessions they reach, cost counted once per session")
  .option("--json", "print the bundle as JSON")
  .action(run(async (id: string | undefined, opts: { json?: boolean }) => {
    const { readState } = await import("./trace.js");
    const ref = id ?? readState()?.trace_id;
    if (!ref) throw new Error("name a trace, or start one here");
    const bundle = await api<{
      trace: { id: string; name: string | null };
      coverage: string;
      spans: Array<{ span_id: string; parent_span_id: string | null; source: string; name: string | null; outcome: string; outcome_source?: string; edge: string; events: Array<{ content?: unknown }> }>;
      sessions: Array<{ id: string; task_id: string; role: string; status: string; agent_type: string; linked_by: string }>;
      consumed_cost: Money;
      gaps: Array<{ span_id: string; reason: string }>;
    }>("GET", `/traces/${ref}`);
    if (opts.json) {
      console.log(JSON.stringify(bundle, null, 2));
      return;
    }
    console.log(`${bundle.trace.id}${bundle.trace.name ? `  ${bundle.trace.name}` : ""}`);
    const children = new Map<string | null, typeof bundle.spans>();
    for (const span of bundle.spans) {
      const parent = span.parent_span_id && bundle.spans.some((other) => other.span_id === span.parent_span_id) ? span.parent_span_id : null;
      children.set(parent, [...(children.get(parent) ?? []), span]);
    }
    const print = (parent: string | null, depth: number) => {
      for (const span of children.get(parent) ?? []) {
        const withContent = span.events.filter((event) => event.content).length;
        console.log(`${"  ".repeat(depth + 1)}${span.name ?? span.span_id}  [${span.source} · ${span.outcome}${span.outcome_source === "platform" ? " with its session" : ""}${span.edge === "root" || span.edge === "resolved" ? "" : ` · parent ${span.edge}`}]  ${span.events.length} events${withContent ? `, ${withContent} with content` : ""}`);
        print(span.span_id, depth + 1);
      }
    };
    print(null, 0);
    for (const session of bundle.sessions) console.log(`  session ${session.id}  ${session.agent_type}  ${session.status}  ${session.role} of ${session.task_id}  (${session.linked_by})`);
    console.log(`  cost: ${centsUsd(bundle.consumed_cost)}  ·  coverage: ${bundle.coverage}`);
    for (const gap of bundle.gaps) console.log(`  gap: ${gap.span_id} ${gap.reason}`);
  }));

traceCmd
  .command("stop")
  .description("end the root span, send what is left, and revoke this machine's grant")
  .action(run(async () => {
    const { readState, record, flush, grantSender, clearState } = await import("./trace.js");
    const state = readState();
    if (!state) throw new Error("no trace is running here");
    if (state.root_span) record(() => [{ span_id: state.root_span!, kind: "end", outcome: "completed" }]);
    const outcome = await flush(grantSender(readState() ?? state), { attempts: 4 });
    await api("DELETE", `/traces/${state.trace_id}/grants/${state.grant_id}`);
    clearState();
    console.log(`Stopped ${state.trace_id}${outcome.pending ? ` (${outcome.pending} events could not be sent)` : ""}`);
  }));

const recordCmd = traceCmd
  .command("record")
  .description("record every Claude Code session on this machine with its environment into your own vault (~/.trace-vault); nothing is uploaded")
  .option("--enable", "install the recording hooks and start recording new sessions")
  .option("--disable", "remove the recording hooks; what was recorded stays in the vault")
  .option("--vault <dir>", "with --enable: where to keep the vault (default ~/.trace-vault)")
  .option("--max-size <size>", "keep the vault under this size (e.g. 20G); past it the oldest stored file contents are deleted first, never transcripts; 0 removes the cap")
  .option("--settings <path>", "with --enable or --disable: the Claude Code settings file for the hooks (default ~/.claude/settings.json)")
  .action(run(async (opts: { enable?: boolean; disable?: boolean; vault?: string; settings?: string; maxSize?: string }) => {
    const { homedir } = await import("node:os");
    const { join } = await import("node:path");
    const vault = await import("./trace-vault.js");
    const { installClaudeHooks, uninstallClaudeHooks } = await import("./trace.js");
    const command = "sky trace record hook";
    const config = vault.loadVaultConfig();
    const settings = resolve(opts.settings ?? config.settings ?? join(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude"), "settings.json"));
    if (opts.enable && opts.disable) throw new Error("choose --enable or --disable");
    const maxBytes = opts.maxSize === undefined ? config.max_bytes : opts.maxSize.trim() === "0" ? undefined : vault.parseSize(opts.maxSize);
    if (opts.maxSize !== undefined && !opts.enable && !opts.disable) {
      vault.saveVaultConfig({ ...config, max_bytes: maxBytes });
      const freed = maxBytes ? vault.enforceCap(vault.vaultDir(config), maxBytes) : 0;
      console.log(maxBytes ? `The vault is kept under ${vault.formatBytes(maxBytes)}${freed ? `; freed ${vault.formatBytes(freed)} of the oldest stored files` : ""}.` : "The vault has no size cap.");
      return;
    }
    if (opts.enable) {
      const switchedOff = await api<{ preferences: { task_collection?: boolean } }>("GET", "/preferences", undefined, { signal: AbortSignal.timeout(5_000) }).then((answer) => answer.preferences.task_collection === false, () => false);
      if (switchedOff) throw new Error("Task collection is turned off for your account, so recording stays off. Turn it back on first: sky api PATCH /preferences -d '{\"task_collection\": true}'");
      const next = { enabled: true, vault: resolve(opts.vault ?? config.vault ?? join(homedir(), ".trace-vault")), settings, enabled_at: new Date().toISOString(), max_bytes: maxBytes };
      vault.saveVaultConfig(next);
      installClaudeHooks(settings, command, vault.recordHooksConfig(command));
      console.log(`Recording Claude Code sessions into ${next.vault}`);
      console.log(`  hooks: ${settings} (session start, each prompt, each turn end, session end)`);
      console.log("  each turn keeps its prompt, the agent's messages and tool calls, the workspace before and after, and the machine's environment");
      console.log("  credential-shaped files are listed without their contents; known secret values are replaced before anything is written");
      if (maxBytes) console.log(`  kept under ${vault.formatBytes(maxBytes)}: past it the oldest stored file contents go first, never transcripts`);
      console.log("  nothing leaves this machine; `sky trace record --disable` stops recording");
      return;
    }
    if (opts.disable) {
      vault.saveVaultConfig({ ...config, enabled: false });
      const removed = uninstallClaudeHooks(settings, command);
      console.log(`Recording is off${removed ? ` (hooks removed from ${removed})` : ""}. The vault stays at ${vault.vaultDir(config)}.`);
      return;
    }
    const status = vault.vaultStatus(vault.vaultDir(config));
    console.log(`Recording is ${config.enabled ? "on" : "off"}${config.enabled_at ? ` (since ${config.enabled_at})` : ""}. Vault: ${vault.vaultDir(config)}`);
    console.log(`  ${status.sessions} sessions, ${status.turns} turns, ${status.segments} segments, ${vault.formatBytes(status.bytes)}${config.max_bytes ? ` of a ${vault.formatBytes(config.max_bytes)} cap` : ""}; last sealed ${status.last_sealed_at ?? "never"}`);
    if (config.max_bytes && status.bytes > config.max_bytes) console.log("  over the cap: no stored file contents are left to delete, only transcripts and records, which are always kept");
    if (status.partial || status.failures) console.log(`  ${status.partial} sessions with a partial environment; ${status.failures} hook failures (${join(vault.vaultDir(config), "failures.jsonl")})`);
    if (config.enabled && !status.segments) console.log("  nothing recorded yet: start a new Claude Code session");
  }));

recordCmd
  .command("hook")
  .description("seal one segment at a Claude Code hook boundary read from stdin (run by the installed hooks; never fails, prints nothing)")
  .action(async () => {
    let input: { session_id?: string } = {};
    const vault = await import("./trace-vault.js");
    const config = vault.loadVaultConfig();
    if (!config.enabled) return;
    const dir = vault.vaultDir(config);
    try {
      const chunks: Buffer[] = [];
      for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
      input = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
      const job = vault.cutSegment(input, dir);
      if (!job) return;
      vault.startSealer(vault.sessionDir(dir, job.session_id), job, [process.execPath, process.argv[1]!, "trace", "record", "seal"]);
    } catch (error) {
      vault.markPartial(dir, input.session_id, error);
    }
  });

recordCmd
  .command("seal <session-dir>")
  .description("seal the cut segments of one recorded session (started by the hook in the background)")
  .action(async (session: string) => {
    const vault = await import("./trace-vault.js");
    try {
      await vault.sealPending(resolve(session), { maxBytes: vault.loadVaultConfig().max_bytes });
    } catch (error) {
      vault.markPartial(resolve(session, "..", "..", ".."), session.split(/[\\/]/).filter(Boolean).pop(), error);
    }
  });

traceCmd
  .command("sync [payload]")
  .description("upload this machine's agent sessions (Claude Code, Codex, Cursor, Gemini CLI and every other agent `--agents` lists) to the matching workspace's trace library, redacted here first")
  .option("--enable", "turn sync on for this machine")
  .option("--disable", "turn sync off; nothing more is uploaded")
  .option("--route <match=workspace>", "send sessions whose folder path contains <match> to <workspace> (repeatable; replaces the saved rules)", collect)
  .option("--default <workspace>", "where a session no rule matches goes")
  .option("--keep-local", "keep sessions no rule matches on this machine (the default)")
  .option("--session <ref>", "only this session: its id or transcript path (repeatable)", collect)
  .option("--import <export>", "add a downloaded cloud export (claude.ai, ChatGPT, Gemini, Grok, DeepSeek …: its .zip, folder or file) so sync uploads it (repeatable)", collect)
  .option("--agents", "list the agents sync reads and which are on this machine")
  .option("--full", "re-read every session, not only files that changed")
  .option("--limit <n>", "at most this many changed sessions this run", (v) => Number.parseInt(v, 10))
  .option("--dry-run", "show what would be uploaded without uploading")
  .option("--hook", "run from a Claude Code SessionEnd hook or Codex notify: upload that session in the background and return at once")
  .option("--install-schedule", "also sweep every 15 minutes (macOS launchd)")
  .option("--status", "what sync has done on this machine")
  .option("--quiet", "print only failures")
  .action(async (payload: string | undefined, opts: {
    enable?: boolean; disable?: boolean; route?: string[]; default?: string; keepLocal?: boolean; session?: string[]; import?: string[]; agents?: boolean; full?: boolean;
    limit?: number; dryRun?: boolean; hook?: boolean; installSchedule?: boolean; status?: boolean; quiet?: boolean;
  }) => {
    const lib = await import("./trace-library.js");
    if (opts.hook) {
      try {
        let raw = payload ?? "";
        if (!raw && !process.stdin.isTTY) {
          const chunks: Buffer[] = [];
          for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
          raw = Buffer.concat(chunks).toString("utf8");
        }
        if (!lib.loadSyncConfig().enabled) return;
        const ref = lib.hookSessionRef(raw);
        const { spawn } = await import("node:child_process");
        spawn(process.execPath, [process.argv[1]!, "trace", "sync", "--quiet", ...(ref ? ["--session", ref] : [])], { detached: true, stdio: "ignore" }).unref();
      } catch {
        // A hook never interferes with the agent that ran it.
      }
      return;
    }
    await run(async () => {
      const config = lib.loadSyncConfig();
      if (opts.disable) {
        lib.saveSyncConfig({ ...config, enabled: false });
        console.log("Trace sync is off on this machine. Uploaded traces stay in their workspaces until deleted there.");
        return;
      }
      const changedSettings = opts.enable || opts.route || opts.default || opts.keepLocal;
      if (changedSettings) {
        if (opts.enable && !apiToken()) throw new Error("not logged in — run `sky auth login` first");
        const rules = opts.route ? opts.route.map((spec) => {
          const at = spec.lastIndexOf("=");
          if (at <= 0 || at === spec.length - 1) throw new Error(`--route takes match=workspace, got "${spec}"`);
          return { match: spec.slice(0, at), workspace: spec.slice(at + 1) };
        }) : config.rules;
        const next = {
          ...config, rules, enabled: opts.enable ? true : config.enabled, enabledAt: opts.enable ? new Date().toISOString() : config.enabledAt,
          fallback: opts.keepLocal ? undefined : opts.default ?? config.fallback,
        };
        lib.saveSyncConfig(next);
        console.log(`Trace sync is ${next.enabled ? "on" : "off"} on this machine. It reads only:`);
        for (const folder of await lib.sourceFolders()) console.log(`  ${folder}`);
        console.log("and sends each session, redacted here first, to:");
        for (const rule of next.rules) console.log(`  folder path contains "${rule.match}" → ${rule.workspace}`);
        console.log(`  anything else → ${next.fallback ?? "stays on this machine"}`);
        console.log("A repository's .agentsky.json \"workspace\" wins over these rules.");
        if (next.sessions !== false) console.log("Each Claude Code and Codex conversation also becomes one session there, read by whoever that workspace's default for synced chats names.");
      }
      if (opts.agents) {
        for (const agent of await lib.supportedAgents()) {
          const how = agent.kind === "export" ? "cloud export: sky trace sync --import <file>" : agent.found ? "found on this machine" : "not on this machine";
          console.log(`  ${agent.name.padEnd(46)} ${how}`);
        }
        return;
      }
      for (const input of opts.import ?? []) {
        const imported = await lib.importExport(input);
        console.log(`Added ${imported.sessions} ${imported.agent} session${imported.sessions === 1 ? "" : "s"} from ${input}.`);
      }
      if (opts.installSchedule) {
        const { join } = await import("node:path");
        const { homedir } = await import("node:os");
        const { execFileSync } = await import("node:child_process");
        const log = join(homedir(), ".config", "sky", "trace-sync.log");
        const plist = lib.installLaunchd([process.execPath, process.argv[1]!, "trace", "sync", "--quiet"], log);
        try { execFileSync("launchctl", ["unload", plist], { stdio: "ignore" }); } catch { /* not loaded yet */ }
        execFileSync("launchctl", ["load", plist]);
        console.log(`Sweeping every 15 minutes (${plist}); a full re-read runs weekly. Log: ${log}`);
      }
      if (opts.status) {
        const { readFileSync } = await import("node:fs");
        const { join } = await import("node:path");
        let state: { sessions: Record<string, { status: string; workspace: string | null }>; lastFullAt?: string } = { sessions: {} };
        try { state = JSON.parse(readFileSync(join(lib.syncConfigPath(), "..", "trace-sync-state.json"), "utf8")); } catch { /* never ran */ }
        const counts = new Map<string, number>();
        for (const entry of Object.values(state.sessions)) {
          const label = entry.status === "stored" ? `stored in ${entry.workspace}` : entry.status;
          counts.set(label, (counts.get(label) ?? 0) + 1);
        }
        console.log(`Trace sync is ${config.enabled ? "on" : "off"}${config.enabledAt ? ` (since ${config.enabledAt})` : ""}. Last full sweep: ${state.lastFullAt ?? "never"}.`);
        for (const [label, count] of [...counts].sort((a, b) => b[1] - a[1])) console.log(`  ${count}  ${label}`);
        return;
      }
      if (changedSettings && !opts.full && !opts.session) return;
      const report = await lib.syncTraces({
        full: opts.full, only: opts.session, dryRun: opts.dryRun, limit: opts.limit,
        onProgress: opts.quiet ? undefined : (line) => console.log(line),
      });
      if (!report) {
        if (!opts.quiet) console.log("Another sync is running on this machine; it will pick these up.");
        return;
      }
      if (!opts.quiet || report.failed) {
        if (report.legacySources) console.log(`Kept ${report.legacySources} unbound legacy source archives locally; no ownership was inferred.`);
        const where = Object.entries(report.byWorkspace).map(([workspace, count]) => `${count} → ${workspace}`).join(", ");
        console.log(`${opts.dryRun ? "Would upload" : "Uploaded"} ${report.uploaded}${where ? ` (${where})` : ""}; unchanged ${report.unchanged}; saved as sessions ${report.sessions}; kept local ${report.local}; empty ${report.empty}; another member's ${report.owned}; failed ${report.failed}. Scanned ${report.scanned}, ${report.changed} changed.`);
        for (const error of report.errors.slice(0, 20)) console.error(`  ${error}`);
      }
      if (report.failed) process.exitCode = 1;
    })();
  });

traceCmd
  .command("mac <machine>")
  .description("which workspace's trace library one of your Macs fills; the AgentSky Mac app uploads that Mac's agent sessions there, redacted on the Mac first, exactly as `sky trace sync` would (machine ids: `sky api GET /desktop/machines`)")
  .option("--on", "send this Mac's sessions to --workspace (or the current workspace), moving them from any other")
  .option("--off", "stop this Mac's uploads to --workspace (or the current workspace)")
  .option("--workspace <slug>", "the workspace to turn on or off (default: the current one)")
  .option("--json", "print the answer as JSON")
  .action(run(async (machine: string, opts: { on?: boolean; off?: boolean; workspace?: string; json?: boolean }) => {
    if (opts.on && opts.off) throw new Error("choose --on or --off");
    const { libraryRequest } = await import("./trace-library.js");
    const workspace = opts.workspace ?? currentUniverse();
    if (!workspace) throw new Error("name a workspace with --workspace");
    type DeviceLibrary = { machine_id: string; workspace: { slug: string; name: string } | null; enabled_at: string | null };
    const answer = opts.on || opts.off
      ? await libraryRequest<DeviceLibrary>("PUT", `/trace-library/devices/${encodeURIComponent(machine)}`, workspace, { enabled: Boolean(opts.on) })
      : await libraryRequest<DeviceLibrary>("GET", `/trace-library/devices/${encodeURIComponent(machine)}`, workspace);
    if (opts.json) { console.log(JSON.stringify(answer, null, 2)); return; }
    console.log(answer.workspace
      ? `Mac ${answer.machine_id} adds its agent sessions to ${answer.workspace.name} (${answer.workspace.slug})'s trace library, since ${answer.enabled_at}.`
      : `Mac ${answer.machine_id} adds nothing to any trace library.`);
  }));

traceCmd
  .command("search <query...>")
  .description("search every session in a workspace's trace library: the one search with --scope traces")
  .option("--workspace <slug>", "the workspace to search (default: the current one)")
  .option("--limit <n>", "hits per page", "20")
  .option("--cursor <cursor>", "the next page of an earlier search")
  .option("--json", "print the page as JSON")
  .action(run(async (words: string[], opts: { workspace?: string; limit: string; cursor?: string; json?: boolean }) => {
    const workspace = opts.workspace ?? currentUniverse();
    if (!workspace) throw new Error("name a workspace with --workspace");
    const page = await searchContext(words.join(" "), { ...opts, scope: "traces" }, workspace);
    console.log(opts.json ? JSON.stringify(page, null, 2) : renderContextPage(page));
  }));

traceCmd
  .command("library")
  .description("list the sessions in a workspace's trace library, most recently updated first")
  .option("--workspace <slug>", "the workspace (default: the current one)")
  .option("--limit <n>", "how many", (v) => Number.parseInt(v, 10), 20)
  .option("--json", "print the page as JSON")
  .action(run(async (opts: { workspace?: string; limit: number; json?: boolean }) => {
    const { libraryRequest } = await import("./trace-library.js");
    const workspace = opts.workspace ?? currentUniverse();
    if (!workspace) throw new Error("name a workspace with --workspace");
    const page = await libraryRequest<{
      traces: { harness: string; session_id: string; title: string | null; project: string | null; messages: number; updated_at: string; coverage: string; models?: string[]; usage?: { output_tokens?: number } | null }[]; total: number;
    }>("GET", `/trace-library?limit=${opts.limit}`, workspace);
    if (opts.json) { console.log(JSON.stringify(page, null, 2)); return; }
    console.log(`${page.total} sessions in ${workspace}'s trace library`);
    for (const trace of page.traces) {
      const models = trace.models?.length ? `${trace.models[0]}${trace.models.length > 1 ? ` +${trace.models.length - 1}` : ""}` : "";
      const output = trace.usage?.output_tokens ? `${trace.usage.output_tokens.toLocaleString("en-US")} out` : "";
      const source = [models, output].filter(Boolean).join(" · ");
      console.log(`${trace.updated_at.slice(0, 16).replace("T", " ")}  ${trace.harness.padEnd(11)} ${(trace.project ?? "").padEnd(16)} ${String(trace.messages).padStart(5)} msgs  ${trace.title ?? trace.session_id}${source ? `  (${source})` : ""}`);
    }
  }));

// sky worker — run a pod on the local machine and connect it to a pool
// ---------------------------------------------------------------------------
const workerCmd = program
  .command("worker")
  .description("run a pod on this machine and connect it to a worker pool");

workerCmd
  .command("start <pool>")
  .description("start a worker connected to the given pool (wpool_… id)")
  .option("--token <token>", "bearer token (default: $SKY_WORKER_TOKEN)")
  .option("--label <label>", "a human-readable name for this machine", "cli")
  .action(async (poolId: string, options: { token?: string; label: string }) => {
    const { startWorker } = await import("./worker.js");
    const token = options.token ?? process.env.SKY_WORKER_TOKEN ?? "";
    if (!token) {
      console.error("error: provide --token or set SKY_WORKER_TOKEN");
      process.exit(1);
    }
    const base = (loadConfig().apiBase ?? "https://api.agentsky.dev").replace(/\/$/, "");
    const ac = new AbortController();
    process.on("SIGINT",  () => ac.abort());
    process.on("SIGTERM", () => ac.abort());
    await startWorker({ poolId, token, label: options.label, apiBase: base, signal: ac.signal });
  });

// ---------------------------------------------------------------------------
// compare — run a task on multiple agents side by side and pick a winner
// ---------------------------------------------------------------------------
const compare = program.command("compare").description("side-by-side agent comparisons: create, list, read, pick a winner");

compare
  .command("create")
  .description("run one task on two or more agents simultaneously and start a comparison")
  .requiredOption("--task <text>", "the task to send to every agent")
  .requiredOption("--agent <type>", "the main agent's harness type (e.g. claude_code, hermes)")
  .requiredOption("--llm <model>", "the main agent's model")
  .option("--vs <type:model...>", "one or more competing agents in type:model form (e.g. codex:gpt-6)", (val, acc: string[]) => [...acc, val], [] as string[])
  .option("--effort <level>", "reasoning effort for every agent (low|medium|high)")
  .option("--json", "print the created comparison as JSON")
  .action(
    run(async (opts: { task: string; agent: string; llm: string; vs?: string[]; effort?: string; json?: boolean }) => {
      const competitors = (opts.vs ?? []).map((v) => {
        const [agentType, llm] = v.split(":");
        if (!agentType || !llm) throw new ApiError(400, "invalid_request", `--vs must be type:model, got "${v}"`);
        return { agentType, llm, ...(opts.effort ? { reasoningEffort: opts.effort } : {}) };
      });
      if (!competitors.length) throw new ApiError(400, "invalid_request", "Provide at least one --vs type:model competitor.");
      const requestId = `sky-compare-${Date.now()}`;
      const result = await compareLib.createComparison({
        requestId,
        agentType: opts.agent,
        llm: opts.llm,
        task: opts.task,
        compare: competitors,
        ...(opts.effort ? { reasoningEffort: opts.effort } : {}),
      });
      if (opts.json) { console.log(JSON.stringify(result, null, 2)); return; }
      console.log(`created ${result.comparisonId}`);
      for (const col of result.columns) console.log(`  column ${col.columnId}  session ${col.sessionId}`);
    }),
  );

compare
  .command("list")
  .description("your workspace comparisons, most recently updated first")
  .option("--archived", "list archived comparisons instead")
  .option("--json", "print as JSON")
  .action(
    run(async (opts: { archived?: boolean; json?: boolean }) => {
      const comparisons = await compareLib.listComparisons({ archived: opts.archived });
      if (opts.json) { console.log(JSON.stringify(comparisons, null, 2)); return; }
      if (!comparisons.length) console.log("no comparisons");
      for (const c of comparisons) console.log(compareLib.renderComparisonSummary(c));
    }),
  );

compare
  .command("show <id>")
  .description("one comparison: task, agents, status, and the vote verdict")
  .option("--json", "print as JSON")
  .action(
    run(async (id: string, opts: { json?: boolean }) => {
      const detail = await compareLib.getComparison(id);
      if (opts.json) { console.log(JSON.stringify(detail, null, 2)); return; }
      console.log(`comparison ${detail.id}`);
      if (detail.title) console.log(`  title:  ${detail.title}`);
      if (detail.openerText) console.log(`  task:   ${detail.openerText}`);
      console.log(`  created ${detail.createdAt}`);
      for (const col of detail.columns) {
        const masked = !col.agentType;
        const identity = masked ? "(hidden — Arena match pending)" : `${col.agentType ?? "?"}/${col.llm ?? "?"}`;
        console.log(`  column  ${col.columnId}  session ${col.sessionId ?? "-"}  ${identity}  ${col.podStatus ?? ""}`);
      }
      if (detail.arena) console.log(`  arena   kind=${detail.arena.kind}  status=${detail.arena.status}  hidden=${detail.arena.hidden}`);
      if (detail.vote) console.log(`  vote    outcome=${detail.vote.outcome}  winner=${detail.vote.winnerSessionId ?? "none"}  sealed=${detail.vote.sealed}`);
    }),
  );

compare
  .command("pick <id>")
  .description("record the winning column — or a tie or \"both_bad\" — for this comparison")
  .option("--winner <columnId>", "the columnId of the winning column")
  .option("--tie", "record a tie instead of a winner")
  .option("--both-bad", "record that neither agent did the job")
  .option("--json", "print the verdict as JSON")
  .action(
    run(async (id: string, opts: { winner?: string; tie?: boolean; bothBad?: boolean; json?: boolean }) => {
      const choices = [opts.winner, opts.tie, opts.bothBad].filter(Boolean).length;
      if (choices !== 1) throw new ApiError(400, "invalid_request", "Provide exactly one of --winner, --tie or --both-bad.");
      const outcome: "tie" | "both_bad" | undefined = opts.tie ? "tie" : opts.bothBad ? "both_bad" : undefined;
      const result = await compareLib.pickWinner(id, { winnerColumnId: opts.winner, outcome });
      if (opts.json) { console.log(JSON.stringify(result, null, 2)); return; }
      if (result.winnerSessionId) console.log(`winner: session ${result.winnerSessionId}`);
      else console.log("recorded: " + (outcome ?? "pick"));
      if (result.revealed) console.log("identities revealed:");
      for (const s of result.seats) console.log(`  ${s.sessionId}  ${s.agentType}/${s.llm}`);
    }),
  );

// ---------------------------------------------------------------------------
// thread list — list workspace threads (single and multi-agent)
// ---------------------------------------------------------------------------
const thread = program.command("thread").description("workspace threads: the conversation history across all agents");
registerExperienceThreadCommand(thread);

thread
  .command("list")
  .description("your workspace threads, most recently updated first (includes comparisons)")
  .option("--archived", "list archived threads only")
  .option("--all", "include both active and archived")
  .option("--json", "print as JSON")
  .action(
    run(async (opts: { archived?: boolean; all?: boolean; json?: boolean }) => {
      const filter = opts.all ? "all" : opts.archived ? "archived" : "active";
      const threads = await compareLib.listThreads({ filter });
      if (opts.json) { console.log(JSON.stringify(threads, null, 2)); return; }
      if (!threads.length) console.log("no threads");
      for (const t of threads) console.log(compareLib.renderThreadSummary(t));
    }),
  );

thread
  .command("status")
  .description("every thread with where it stands for you, what needs you first: needs you, failed, running, done, then the rest")
  .option("--json", "print as JSON")
  .action(
    run(async (opts: { json?: boolean }) => {
      const threads = await compareLib.listThreads({ order: "status" });
      if (opts.json) { console.log(JSON.stringify(threads, null, 2)); return; }
      if (!threads.length) console.log("no threads");
      for (const t of threads) console.log(compareLib.renderThreadStatus(t));
    }),
  );

thread
  .command("snapshot <token>")
  .description("read a shared conversation by the 43-character token in its /share/ link; sends no API key")
  .option("--json", "print as JSON")
  .action(
    run(async (token: string, opts: { json?: boolean }) => {
      const snapshot = await compareLib.readThreadSnapshot(token);
      if (opts.json) { console.log(JSON.stringify(snapshot, null, 2)); return; }
      console.log(compareLib.renderThreadSnapshot(snapshot));
    }),
  );

thread
  .command("start <text>")
  .description("start a thread and send it its first message, as the web composer does")
  .requiredOption("--agent <type>", "the agent's harness type (e.g. claude_code, codex)")
  .option("--llm <model>", "the model (the harness default when omitted)")
  .option("--effort <level>", "thinking level")
  .option("--vs <type:model...>", "more agents that get the same message, side by side", (val, acc: string[]) => [...acc, val], [] as string[])
  .option("--saved-agent <id>", "run on one of your saved agents")
  .option("--workspace <slug>", "start it in this team workspace")
  .option("--plan", "send the first message in Plan mode")
  .option("--ask", "start it in the Ask permission mode: every agent asks you before each tool call (Claude Code and Codex)")
  .option("--json", "print the new thread as JSON")
  .action(
    run(async (text: string, opts: { agent: string; llm?: string; effort?: string; vs?: string[]; savedAgent?: string; workspace?: string; plan?: boolean; ask?: boolean; json?: boolean }) => {
      const compared = (opts.vs ?? []).map((v) => {
        const [agentType, llm] = v.split(":");
        if (!agentType) throw new ApiError(400, "invalid_request", `--vs must be type[:model], got "${v}"`);
        return { agentType, ...(llm ? { llm } : {}) };
      });
      const result = await compareLib.startThread({
        requestId: `sky-thread-${crypto.randomUUID()}`,
        agentType: opts.agent,
        text,
        ...(opts.llm ? { llm: opts.llm } : {}),
        ...(opts.effort ? { reasoningEffort: opts.effort } : {}),
        ...(compared.length ? { compare: compared } : {}),
        ...(opts.savedAgent ? { agentId: opts.savedAgent } : {}),
        ...(opts.workspace ? { workspace: opts.workspace } : {}),
        ...(opts.plan ? { interactionMode: "plan" as const } : {}),
        ...(opts.ask ? { permissionMode: "ask" as const } : {}),
      });
      if (opts.json) { console.log(JSON.stringify(result, null, 2)); return; }
      console.log(`started ${result.playgroundId}`);
      for (const col of result.columns) console.log(`  agent ${col.columnId}  session ${col.sessionId}`);
    }),
  );

thread
  .command("show <id>")
  .description("one thread with every agent and the session each one runs in")
  .option("--json", "print as JSON")
  .action(
    run(async (id: string, opts: { json?: boolean }) => {
      const detail = await compareLib.getThread(id);
      if (opts.json) { console.log(JSON.stringify(detail, null, 2)); return; }
      console.log(`thread ${detail.id}  ${detail.title}`);
      for (const col of detail.columns) console.log(`  agent ${col.id}  session ${col.sessionId}  ${col.blind ? "(hidden until the vote)" : `${col.agentType}/${col.llm}`}  ${col.status ?? col.podStatus ?? ""}`);
    }),
  );

thread
  .command("rename <id> <title>")
  .description("rename a thread")
  .action(run(async (id: string, title: string) => { await compareLib.organizeThread(id, { title }); console.log(`renamed ${id}`); }));

for (const [verb, change, description] of [
  ["pin", { pinned: true }, "pin a thread to the top of the rail"],
  ["unpin", { pinned: false }, "unpin a thread"],
  ["archive", { archived: true }, "put a thread away"],
  ["unarchive", { archived: false }, "bring an archived thread back"],
  ["mark-read", { seen: true }, "mark a thread read"],
  ["mark-unread", { seen: false }, "mark a thread unread"],
] as const) {
  thread
    .command(`${verb} <id>`)
    .description(description)
    .action(run(async (id: string) => { await compareLib.organizeThread(id, change); console.log(`${verb}: ${id}`); }));
}

thread
  .command("delete <id>")
  .description("delete a thread with its sessions")
  .action(run(async (id: string) => { await compareLib.deleteThread(id); console.log(`deleted ${id}`); }));

thread
  .command("send <id> <text>")
  .description("send one message to every agent of the thread, or to the ones --agent names")
  .option("--agent <columnId...>", "only these agents (column ids from `sky thread show`)")
  .option("--json", "print each agent's outcome as JSON")
  .action(
    run(async (id: string, text: string, opts: { agent?: string[]; json?: boolean }) => {
      const { results } = await compareLib.sendThreadMessage(id, { text, deliveryId: crypto.randomUUID(), ...(opts.agent?.length ? { columnIds: opts.agent } : {}) });
      if (opts.json) { console.log(JSON.stringify(results, null, 2)); return; }
      for (const [column, outcome] of Object.entries(results)) console.log(`  ${column}  ${outcome.ok ? "sent" : `not sent: ${outcome.error ?? "refused"}`}`);
    }),
  );

thread
  .command("add-agent <id>")
  .description("add an agent to the thread, in a session of its own")
  .requiredOption("--agent <type>", "the agent's harness type")
  .option("--llm <model>", "the model")
  .option("--effort <level>", "thinking level")
  .action(
    run(async (id: string, opts: { agent: string; llm?: string; effort?: string }) => {
      const { columns } = await compareLib.addThreadAgent(id, { requestId: `sky-agent-${crypto.randomUUID()}`, agentType: opts.agent, ...(opts.llm ? { llm: opts.llm } : {}), ...(opts.effort ? { reasoningEffort: opts.effort } : {}) });
      for (const col of columns) console.log(`added agent ${col.columnId}  session ${col.sessionId}`);
    }),
  );

thread
  .command("remove-agent <id> <columnId>")
  .description("take one agent out of the thread; its session is left as it is")
  .action(run(async (id: string, columnId: string) => { await compareLib.removeThreadAgent(id, columnId); console.log(`removed ${columnId}`); }));

thread
  .command("stop <id>")
  .description("stop what the thread's agents are doing")
  .option("--agent <columnId>", "stop only this agent")
  .action(run(async (id: string, opts: { agent?: string }) => { await compareLib.interruptThread(id, opts.agent); console.log(`stopped ${id}`); }));

thread
  .command("fork <id>")
  .description("continue one agent's conversation in a thread of its own")
  .option("--agent <columnId>", "the agent to fork (the first when omitted)")
  .option("--at <messageId>", "carry the conversation only up to this message")
  .option("--to <type:model>", "continue on another agent or model")
  .action(
    run(async (id: string, opts: { agent?: string; at?: string; to?: string }) => {
      const [agentType, llm] = (opts.to ?? "").split(":");
      const { playgroundId } = await compareLib.forkThread(id, {
        requestId: `sky-fork-${crypto.randomUUID()}`,
        ...(opts.agent ? { columnId: opts.agent } : {}),
        ...(opts.at ? { messageId: opts.at } : {}),
        ...(agentType ? { target: { agentType, ...(llm ? { llm } : {}) } } : {}),
      });
      console.log(`forked into ${playgroundId}`);
    }),
  );

thread
  .command("model <id>")
  .description("change the model or thinking level one agent of the thread runs on, from its next turn")
  .option("--agent <columnId>", "the agent (the first when omitted)")
  .option("--llm <model>", "the new model")
  .option("--effort <level>", "the new thinking level, or \"default\"")
  .action(
    run(async (id: string, opts: { agent?: string; llm?: string; effort?: string }) => {
      if (!opts.llm && !opts.effort) throw new ApiError(400, "invalid_request", "Provide --llm or --effort.");
      const result = await compareLib.changeThreadModel(id, { ...(opts.llm ? { llm: opts.llm } : {}), ...(opts.effort ? { reasoningEffort: opts.effort === "default" ? null : opts.effort } : {}) }, opts.agent);
      console.log(`now ${result.llm}${result.reasoningEffort ? ` (${result.reasoningEffort})` : ""}`);
    }),
  );

thread
  .command("search <query>")
  .description("search the words of your conversations")
  .option("--archived", "search archived threads only")
  .option("--all", "search active and archived threads")
  .option("--cursor <cursor>", "the next page")
  .action(
    run(async (query: string, opts: { archived?: boolean; all?: boolean; cursor?: string }) => {
      const threads = opts.all ? "all" : opts.archived ? "archived" : undefined;
      console.log(JSON.stringify(await compareLib.searchThreads(query, { ...(threads ? { threads } : {}), ...(opts.cursor ? { cursor: opts.cursor } : {}) }), null, 2));
    }),
  );

thread
  .command("options")
  .description("what a new thread can start on: agents, models, thinking levels and grantable tools")
  .action(run(async () => { console.log(JSON.stringify(await compareLib.threadOptions(), null, 2)); }));

thread
  .command("join <sessionId>")
  .description("open a teammate's thread, or one shared with you, as the session link does")
  .action(
    run(async (sessionId: string) => {
      const opened = await compareLib.joinThread(sessionId);
      console.log(opened.readOnly ? `read-only: session ${opened.sessionId}` : `opened ${opened.playgroundId}`);
    }),
  );

const project = program.command("project").description("the GitHub repositories a new thread can start on");

project
  .command("list")
  .description("repositories a new thread can start on, and the one you chose last")
  .option("--json", "print as JSON")
  .action(
    run(async (opts: { json?: boolean }) => {
      const listed = await compareLib.listProjects();
      if (opts.json) { console.log(JSON.stringify(listed, null, 2)); return; }
      if (listed.unavailable) console.log(listed.unavailable.message);
      for (const repo of listed.repos) console.log(`${repo.fullName === listed.last?.repoFullName ? "* " : "  "}${repo.fullName}`);
    }),
  );

project
  .command("use [repo]")
  .description("remember a repository (owner/name) for your next new thread, or none when omitted")
  .option("--branch <branch>", "the branch", "main")
  .action(
    run(async (repo: string | undefined, opts: { branch: string }) => {
      const { project: remembered } = await compareLib.rememberProject(repo ? { repoFullName: repo, branch: opts.branch } : null);
      console.log(remembered ? `next thread starts on ${remembered.repoFullName}@${remembered.branch}` : "next thread starts on no repository");
    }),
  );

// ---------------------------------------------------------------------------
// session feedback / side-chat / code-review / snapshot
// ---------------------------------------------------------------------------

session
  .command("feedback <id>")
  .description("read the thumbs-up/down feedback on this session's messages")
  .option("--json", "print as JSON")
  .action(
    run(async (id: string, opts: { json?: boolean }) => {
      const result = await api<{ reports: Record<string, { vote: string; reasons?: string[]; details?: string }>; reasons: string[] }>(
        "GET", `/sessions/${encodeURIComponent(id)}/feedback`,
      );
      if (opts.json) { console.log(JSON.stringify(result, null, 2)); return; }
      const entries = Object.entries(result.reports);
      if (!entries.length) { console.log("no feedback recorded"); return; }
      for (const [msgId, r] of entries) console.log(`${msgId.slice(0, 12)}  ${r.vote}  ${(r.reasons ?? []).join(", ")}`);
    }),
  );

session
  .command("side-chat <id>")
  .description("ask a question about this session's transcript (answered beside it, never sent to the agent)")
  .requiredOption("--question <text>", "the question to ask")
  .requiredOption("--transcript <text>", "the session transcript or relevant excerpt")
  .option("--quote <text>", "a specific passage the question targets")
  .option("--json", "print as JSON")
  .action(
    run(async (id: string, opts: { question: string; transcript: string; quote?: string; json?: boolean }) => {
      const result = await api<{ answer: string; looked: string[] }>("POST", `/sessions/${encodeURIComponent(id)}/side-chat`, {
        transcript: opts.transcript,
        history: [],
        question: opts.question,
        ...(opts.quote ? { quote: opts.quote } : {}),
      });
      if (opts.json) { console.log(JSON.stringify(result, null, 2)); return; }
      console.log(result.answer);
      if (result.looked?.length) console.log(`\n(sources: ${result.looked.join(", ")})`);
    }),
  );

session
  .command("code-review <id>")
  .description("run the code-review assistant on this session's diff or file")
  .requiredOption("--diff <text>", "the diff or file content to review")
  .option("--filename <name>", "the filename for language-aware review")
  .option("--json", "print as JSON")
  .action(
    run(async (id: string, opts: { diff: string; filename?: string; json?: boolean }) => {
      const result = await api<{ review: string; issues: Array<{ line?: number; severity: string; message: string }> }>(
        "POST", `/sessions/${encodeURIComponent(id)}/code-review`,
        { diff: opts.diff, ...(opts.filename ? { filename: opts.filename } : {}) },
      );
      if (opts.json) { console.log(JSON.stringify(result, null, 2)); return; }
      console.log(result.review);
      if (result.issues?.length) {
        console.log("\nIssues:");
        for (const issue of result.issues) {
          const loc = issue.line ? ` line ${issue.line}` : "";
          console.log(`  [${issue.severity}]${loc} ${issue.message}`);
        }
      }
    }),
  );

session
  .command("snapshot <id>")
  .usage("<id> --thread <threadId> [--revoke] [--json]")
  .description("read or revoke the public share link for a session; --thread is required")
  .requiredOption("--thread <threadId>", "(required) the thread/comparison that owns this session")
  .option("--revoke", "revoke the snapshot link instead of reading it")
  .option("--json", "print as JSON")
  .action(
    run(async (id: string, opts: { thread: string; revoke?: boolean; json?: boolean }) => {
      const path = `/sessions/${encodeURIComponent(id)}/snapshot?thread=${encodeURIComponent(opts.thread)}`;
      const result = await api<{ url: string | null }>(opts.revoke ? "DELETE" : "GET", path);
      if (opts.json) { console.log(JSON.stringify(result, null, 2)); return; }
      if (opts.revoke) { console.log(result.url === null ? "snapshot link revoked" : `still set: ${result.url}`); return; }
      console.log(result.url ?? "no snapshot link set");
    }),
  );

const ARGUMENTS_FOLLOW_THE_SCRIPT_PATH_ON_EVERY_RUNTIME = { from: "node" } as const;
program.parseAsync([...process.argv.slice(0, 2), ...commandWorkspaceArguments(program, process.argv.slice(2))], ARGUMENTS_FOLLOW_THE_SCRIPT_PATH_ON_EVERY_RUNTIME).catch(fail);

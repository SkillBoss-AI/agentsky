import type { Command } from "commander";
import { api } from "./api.js";

const FIELDS = new Set(["mode", "enabled", "workspaces", "reachKinds", "hostTools", "folderRoots", "browserOrigins", "deviceAuthorities"]);
const path = (machine: string) => `/desktop/machines/${encodeURIComponent(machine)}/automation`;

const teammatesPath = (machine: string) => `/desktop/machines/${encodeURIComponent(machine)}/teammates`;

/** Registers the owner's per-teammate choice for a Mac, and the list of Macs lent to the caller. */
export function registerMacTeammateCommands(mac: Command): void {
  const print = (value: unknown) => console.log(JSON.stringify(value, null, 2));
  const teammates = mac.command("teammates").description("who may act on your Mac; requires your own account-wide admin key");
  teammates.command("show <machine>").description("read each teammate above Never, what they may do and what they did")
    .action(async (machine: string) => print(await api("GET", teammatesPath(machine))));
  teammates.command("set <machine> <user> <tier>").description("set a teammate to never, ask or allowed; any change ends their running work")
    .requiredOption("--expected-revision <number>", "current revision from show; reject concurrent changes")
    .requiredOption("--request-id <id>", "stable retry identity, 16–200 letters, digits, dashes or underscores")
    .option("--workspace <slug>", "the workspace you share with them; omit for your default workspace")
    .option("--scope <json>", "for allowed: hostTools, folderRoots and browserOrigins, no wider than your own approval")
    .action(async (machine: string, user: string, tier: string, options: { expectedRevision: string; requestId: string; workspace?: string; scope?: string }) => {
      const expectedRevision = Number(options.expectedRevision);
      if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) throw new Error("--expected-revision must be a nonnegative safe integer");
      if (!/^[a-zA-Z0-9_-]{16,200}$/.test(options.requestId)) throw new Error("--request-id must be 16–200 letters, digits, dashes or underscores");
      if (!["never", "ask", "allowed"].includes(tier)) throw new Error("tier must be never, ask or allowed");
      if (tier === "allowed" && !options.scope) throw new Error("allowed needs --scope");
      print(await api("PATCH", teammatesPath(machine), { expectedRevision, request_id: options.requestId, user_id: user, workspace: options.workspace ?? null, tier, ...(options.scope ? { scope: JSON.parse(options.scope) as unknown } : {}) }));
    });
  mac.command("lent").description("list the Macs teammates lend to you in a workspace; ask one with `sky mac ask <machine> <kind> --workspace <slug>`")
    .option("--workspace <slug>", "the workspace you share with the Mac's owner")
    .action(async (options: { workspace?: string }) => {
      if (!options.workspace) throw new Error("sky mac lent needs --workspace <slug>");
      print(await api("GET", `/desktop/lent-machines?workspace=${encodeURIComponent(options.workspace)}`));
    });
}

/** Registers owner-admin automation settings; task and workspace keys cannot grant themselves access. */
export function registerMacAutomationCommands(mac: Command): void {
  const automation = mac.command("automation").description("persistent Mac authorization; requires your own account-wide admin key");
  const print = (value: unknown) => console.log(JSON.stringify(value, null, 2));
  automation.command("show <machine>").description("read the current revision and supported authorization choices")
    .action(async (machine: string) => print(await api("GET", path(machine))));
  const set = automation.command("set <machine>").description("update explicit automation grants using the revision you read; workspaces ['*'] covers all current and future memberships");
  const revoke = automation.command("revoke <machine>").description("disable automation immediately; retain the configured choices");
  for (const [action, command] of [["set", set], ["revoke", revoke]] as const) {
    command.requiredOption("--expected-revision <number>", "current revision from show; reject concurrent changes")
      .requiredOption("--request-id <id>", "stable retry identity, 16–200 letters, digits, dashes or underscores");
    if (action === "set") command.requiredOption("--policy <json>", "patch of mode (bypass, auto or manual), enabled, workspaces, reachKinds, hostTools, folderRoots, browserOrigins or deviceAuthorities");
    command.action(async (machine: string, options: { expectedRevision: string; requestId: string; policy?: string }) => {
      const expectedRevision = Number(options.expectedRevision);
      if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) throw new Error("--expected-revision must be a nonnegative safe integer");
      if (!/^[a-zA-Z0-9_-]{16,200}$/.test(options.requestId)) throw new Error("--request-id must be 16–200 letters, digits, dashes or underscores");
      const policy: unknown = action === "set" ? JSON.parse(options.policy!) : {};
      if (!policy || typeof policy !== "object" || Array.isArray(policy) || Object.keys(policy).some((key) => !FIELDS.has(key))) throw new Error("--policy must contain only supported automation fields");
      print(await api(action === "set" ? "PATCH" : "DELETE", path(machine), { ...policy, expectedRevision, request_id: options.requestId }));
    });
  }
}

// sky plugins list --view / sky plugins show — everything the agents can use, from GET /v1/plugins, in the same words
// as the Plugins page on the web and the Mac.
import { chmodSync, lstatSync, mkdirSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, resolve, sep } from "node:path";
import { randomUUID } from "node:crypto";
import { api, apiForm, ApiError } from "./api.js";
import { skillBundle } from "./skills-store.js";
import type { ImportPlan } from "./portable-import.js";
import {
  PLUGIN_PART_LABEL,
  PLUGIN_SOURCES,
  PLUGIN_STATUS_LABEL,
  PLUGIN_USES,
  priceLine,
  type Plugin,
  type PluginDetail,
  type PluginList,
  type PluginUse,
} from "../../../packages/uikit-components/src/plugins.js";

export type { Plugin, PluginDetail, PluginList };

/** The uses `--use` takes: every chip the apps show, plus `skills`, which the API still filters by. */
export const PLUGIN_USE_VALUES: PluginUse[] = [...PLUGIN_USES.flatMap((chip) => (chip.use ? [chip.use] : [])), "skills"];

/** The sources `--source` takes. */
export const PLUGIN_SOURCE_VALUES = PLUGIN_SOURCES;

/** The connector rows `--include` asks for beside the list. */
export const PLUGIN_INCLUDE_VALUES = ["connections", "granted", "shared", "services"] as const;

/** One page of the unified list; `workspace` reads another workspace than the current one; `include` adds connector rows. */
export async function listPluginResources(options: { view: "yours" | "discover"; q?: string; use?: PluginUse; cursor?: string; source?: string; workspace?: string; include?: readonly string[] }): Promise<PluginList> {
  const query = new URLSearchParams({ view: options.view });
  if (options.q) query.set("q", options.q);
  if (options.use) query.set("use", options.use);
  if (options.cursor) query.set("cursor", options.cursor);
  if (options.source) query.set("source", options.source);
  if (options.include?.length) query.set("include", options.include.join(","));
  return options.workspace ? api<PluginList>("GET", `/plugins?${query}`, undefined, { universe: options.workspace }) : api<PluginList>("GET", `/plugins?${query}`);
}

/** Tell the person, on stderr, that an old command now runs its `sky plugins` replacement. */
export function deprecatedCommand(old: string, replacement: string): void {
  process.stderr.write(`sky ${old} is deprecated; it now runs: sky plugins ${replacement}\n`);
}

/** A skill's stored record, as `POST /plugins` answers it for an upload. */
export type UploadedSkill = { skill: { id: string; displayName: string | null; latestRevisionId: string | null }; revision: { id: string; name: string } };

/** One revision of a skill plugin. */
export type PluginRevision = { id: string; name?: string; createdAt?: string; created_at?: string; version?: string | null; source?: string; files?: unknown[] };

function skillForm(dir: string, fields: { name?: string; expectedLatestRevision?: string } = {}): FormData {
  const form = new FormData();
  for (const file of skillBundle(dir)) form.append("files", new Blob([new Uint8Array(file.bytes)]), file.path);
  form.append("displayName", fields.name ?? basename(resolve(dir)));
  if (fields.expectedLatestRevision !== undefined) form.append("expectedLatestRevision", fields.expectedLatestRevision);
  return form;
}

/** Upload a skill directory (SKILL.md at its root) as a new skill:<id> plugin. */
export async function uploadSkillPlugin(dir: string, name?: string): Promise<UploadedSkill> {
  return apiForm<UploadedSkill>("POST", "/plugins", skillForm(dir, { name }));
}

/** Save a skill directory as a new revision of a skill:<id> plugin. */
export async function saveSkillPluginRevision(id: string, dir: string, expectedLatestRevision?: string): Promise<{ revision: PluginRevision }> {
  const form = skillForm(dir, { expectedLatestRevision });
  form.delete("displayName");
  return apiForm<{ revision: PluginRevision }>("POST", `/plugins/${encodeURIComponent(id)}/revisions`, form);
}

/** A skill plugin's revisions, newest first. */
export async function listPluginRevisions(id: string): Promise<PluginRevision[]> {
  return (await pluginRevisionHistory(id)).revisions;
}

/** Version metadata from the same endpoint, including a bundle's current CAS value. */
export async function pluginRevisionHistory(id: string): Promise<{ revisions: PluginRevision[]; active_revision?: string | null }> {
  return api("GET", `/plugins/${encodeURIComponent(id)}/revisions`);
}

/** Restore a bundle version only if its current activation still matches. */
export async function rollbackPlugin(id: string, revision: string, expectedRevision: string): Promise<{ name: string; enabled: boolean; active_revision: string; version: string | null }> {
  return api("PATCH", `/plugins/${encodeURIComponent(id)}`, { rollback_revision: revision, expected_revision: expectedRevision });
}

/** Delete one revision of a skill plugin. */
export async function deletePluginRevision(id: string, revisionId: string): Promise<void> {
  await api("DELETE", `/plugins/${encodeURIComponent(id)}/revisions/${encodeURIComponent(revisionId)}`);
}

/** One UTF-8 file of a skill plugin's revision. */
export async function readPluginFile(id: string, revisionId: string, path: string): Promise<string> {
  const file = await api<{ path?: unknown; content?: unknown }>("GET", `/plugins/${encodeURIComponent(id)}/revisions/${encodeURIComponent(revisionId)}/content?path=${encodeURIComponent(path)}`);
  if (!file || typeof file !== "object" || file.path !== path || typeof file.content !== "string") throw new ApiError(502, "invalid_response", "The skill file response did not contain the requested text file.");
  if (file.content.includes("\0")) throw new ApiError(415, "unsupported_media_type", "This binary file cannot be printed as text");
  return file.content;
}

/** Remove a plugin by id; for an app or chat app, the one connection named. */
export async function removePlugin(id: string, options: { connection?: string; disconnect?: boolean; agent?: string; allAgents?: boolean; uninstall?: boolean; confirm?: boolean } = {}): Promise<{ name?: string; parts?: { part: string; result: string }[]; plugin_id?: string; result?: { agents?: string[]; vault_secrets?: string[]; kept_agents?: number; kept_token?: boolean } }> {
  const params = new URLSearchParams();
  if (options.connection) params.set("connection_id", options.connection);
  if (options.disconnect) params.set("disconnect", "true");
  if (options.agent) params.set("agent_id", options.agent);
  if (options.allAgents) params.set("all_agents", "true");
  if (options.uninstall) params.set("uninstall", "true");
  if (options.confirm) params.set("confirm", "true");
  const query = params.size ? `?${params}` : "";
  return api("DELETE", `/plugins/${encodeURIComponent(id)}${query}`);
}

/** One plugin by id; a bare name is a plugin bundle's. */
export async function showPlugin(id: string): Promise<PluginDetail> {
  return api<PluginDetail>("GET", `/plugins/${encodeURIComponent(id)}`);
}

/** What `POST /plugins/{id}/add` and `POST /plugins` with `mcp_url` answer. */
export type PluginAddAnswer = { plugin_id: string; status: "added" | "needs_you"; next?: { url?: string; steps?: string[] }; result: unknown };

/** What `PUT /plugins/{id}/off` answers: that agent's or chat's whole list after the switch. */
export type PluginOffAnswer = { plugin_id: string; off: boolean; agent_id?: string; session_id?: string; plugins_off: string[]; plugins_on?: string[] };

/** Where an agent-or-chat switch applies; exactly one. */
export type OffTarget = { agent?: string; session?: string };

function target(where: OffTarget): { agent_id?: string; session_id?: string } {
  if (Boolean(where.agent) === Boolean(where.session)) throw new Error("pass exactly one of --agent or --session");
  return where.agent ? { agent_id: where.agent } : { session_id: where.session };
}

/** Add or connect a plugin by id; a custom MCP server by address. */
export async function addPlugin(id: string | undefined, options: { agent?: string; session?: string; source?: string; mcpUrl?: string; name?: string; note?: string; token?: string; skipCheck?: boolean; task?: string; request?: string }): Promise<PluginAddAnswer> {
  if (options.mcpUrl) {
    if (id) throw new Error("pass a plugin id or --mcp-url, not both");
    return api<PluginAddAnswer>("POST", "/plugins", { mcp_url: options.mcpUrl, ...(options.name ? { name: options.name } : {}), ...(options.note ? { note: options.note } : {}), ...(options.token ? { token: options.token } : {}), ...(options.agent ? { agent_id: options.agent } : {}), ...(options.skipCheck ? { skip_check: true } : {}) });
  }
  if (!id) throw new Error("name the plugin to add (sky plugins list --view discover), or pass --mcp-url");
  return api<PluginAddAnswer>("POST", `/plugins/${encodeURIComponent(id)}/add`, {
    ...(options.agent ? { agent_id: options.agent } : {}),
    ...(options.session ? { session_id: options.session } : {}),
    ...(options.source ? { source: options.source } : {}),
    ...(options.task ? { task_id: options.task } : {}),
    ...(options.request ? { request_id: options.request } : {}),
  });
}

/** What `PATCH /plugins/mcp:<id>` answers. */
export type McpServerAnswer = { plugin_id: string; name: string; note: string | null; url: string; token_changed: boolean; check: string | null };

/** Change a custom MCP server's name, note or token. An empty note clears it. */
export async function updateMcpServer(id: string, options: { name?: string; note?: string; token?: string; skipCheck?: boolean }): Promise<McpServerAnswer> {
  if (options.name === undefined && options.note === undefined && options.token === undefined) throw new Error("pass --name, --note or --token");
  return api<McpServerAnswer>("PATCH", `/plugins/${encodeURIComponent(id)}`, {
    ...(options.name !== undefined ? { name: options.name } : {}),
    ...(options.note !== undefined ? { note: options.note || null } : {}),
    ...(options.token !== undefined ? { token: options.token } : {}),
    ...(options.skipCheck ? { skip_check: true } : {}),
  });
}

/** Switch a plugin off (or back on) for one agent or one chat. */
export async function setPluginOff(id: string, where: OffTarget, off: boolean): Promise<PluginOffAnswer> {
  return api<PluginOffAnswer>("PUT", `/plugins/${encodeURIComponent(id)}/off`, { ...target(where), off });
}

/** Share an app connection with a workspace, or grant it to one (`apiKey`) or every (`allKeys`) key of the request's workspace. */
export async function sharePlugin(id: string, options: { workspace: string; apiKey?: string; allKeys?: boolean; connection?: string }): Promise<Record<string, unknown>> {
  return api("POST", `/plugins/${encodeURIComponent(id)}/share`, {
    workspace: options.workspace,
    ...(options.apiKey ? { api_key: options.apiKey } : {}),
    ...(options.allKeys ? { all_api_keys: true } : {}),
    ...(options.connection ? { connection_id: options.connection } : {}),
  });
}

/** Stop sharing an app connection with a workspace, or take back the grant to one (`apiKey`) or every (`allKeys`) key. */
export async function unsharePlugin(id: string, options: { workspace: string; apiKey?: string; allKeys?: boolean; connection?: string }): Promise<Record<string, unknown>> {
  const params = new URLSearchParams({ workspace: options.workspace });
  if (options.apiKey) params.set("api_key", options.apiKey);
  if (options.allKeys) params.set("all_api_keys", "true");
  if (options.connection) params.set("connection_id", options.connection);
  return api("DELETE", `/plugins/${encodeURIComponent(id)}/share?${params}`);
}

/** Write, or clear with null, when agents should use one account of an app; it guides their choice and limits nothing. */
export async function setPluginWhenToUse(id: string, connection: string, whenToUse: string | null): Promise<Record<string, unknown>> {
  return api("PATCH", `/plugins/${encodeURIComponent(id)}`, { connection_id: connection, when_to_use: whenToUse });
}

/** Choose the agent (its default chat) or the chat that answers a chat app. */
export async function answerPlugin(id: string, where: OffTarget & { connection?: string }): Promise<{ plugin_id: string; connection_id: string; session_id: string }> {
  return api("PUT", `/plugins/${encodeURIComponent(id)}/answer`, { ...target(where), ...(where.connection ? { connection_id: where.connection } : {}) });
}

/** The lines `sky plugins add` prints: what happened and, when a person must finish, where and how. */
export function renderAdd(answer: PluginAddAnswer): string {
  const lines = [answer.status === "added" ? `Added ${answer.plugin_id}.` : `${answer.plugin_id} needs you to finish:`];
  if (answer.next?.url) lines.push(`  open ${answer.next.url}`);
  for (const step of answer.next?.steps ?? []) lines.push(`  ${step}`);
  return lines.join("\n");
}

/** What `POST /plugins/{id}/request` answers. */
export type PluginRequestAnswer = { plugin_id: string; need: "off" | "not_added" | "sign_in" | null; status: "available" | "question" | "decided"; call_id?: string; decision?: "allow_once" | "allow_always" | "deny"; next?: { url?: string; steps?: string[] } };

/** Ask the chat's owner for what a plugin still needs in that chat. */
export async function requestPlugin(id: string, session: string): Promise<PluginRequestAnswer> {
  return api<PluginRequestAnswer>("POST", `/plugins/${encodeURIComponent(id)}/request`, { session_id: session });
}

/** The line `sky plugins request` prints. */
export function renderRequest(answer: PluginRequestAnswer): string {
  if (answer.status === "available") return `${answer.plugin_id} can be used now.`;
  if (answer.status === "question") return `Asked the chat's owner about ${answer.plugin_id} (${answer.need}). End your turn and wait for the answer.`;
  return `${answer.plugin_id}: ${answer.decision === "deny" ? "the person said not now" : "the person allowed it"}.${answer.next?.url ? ` Finish at ${answer.next.url}` : ""}`;
}

/** What `POST /plugins/drafts` answers. */
export type PluginDraftAnswer = { id: string; task_id: string; path: string; name: string | null; status: string; revision: string; problems: { path: string; message: string }[]; effects: Record<string, "read" | "write">; created: boolean };

/** Validate a plugin folder (plugins/<name>) in a task's files and record it as a revision of its draft. */
export async function draftPlugin(path: string, task: string): Promise<PluginDraftAnswer> {
  return api<PluginDraftAnswer>("POST", "/plugins/drafts", { task_id: task, path });
}

/** One of the caller's plugin drafts. */
export async function readPluginDraft(id: string): Promise<unknown> {
  return api<unknown>("GET", `/plugins/drafts/${encodeURIComponent(id)}`);
}

/** What `POST /plugins/drafts/{id}/test` answers. */
export type PluginTestAnswer = { id: string; draft_id: string; revision: string; status: string; results: { sample: string; passed: boolean; skipped?: string; reason?: string }[] };

/** Run one revision's samples, writes rehearsed. */
export async function testPluginDraft(id: string, revision: string): Promise<PluginTestAnswer> {
  return api<PluginTestAnswer>("POST", `/plugins/drafts/${encodeURIComponent(id)}/test`, { revision });
}

/** One test run of a draft. */
export async function readPluginTest(id: string, run: string): Promise<PluginTestAnswer> {
  return api<PluginTestAnswer>("GET", `/plugins/drafts/${encodeURIComponent(id)}/tests/${encodeURIComponent(run)}`);
}

/** What `POST /plugins/drafts/{id}/propose` answers. */
export type PluginProposeAnswer = { draft_id: string; revision: string; target: string; status: "proposed" | "installed" | "declined"; call_id?: string; plugin?: { name: string; active_revision: string } };

/** Propose a tested revision to the person whose task drafted it. */
export async function proposePluginDraft(id: string, revision: string, options: { target?: string; note?: string } = {}): Promise<PluginProposeAnswer> {
  return api<PluginProposeAnswer>("POST", `/plugins/drafts/${encodeURIComponent(id)}/propose`, { revision, target: options.target ?? "me", ...(options.note ? { note: options.note } : {}) });
}

/** The line `sky plugins propose` prints. */
export function renderPropose(answer: PluginProposeAnswer): string {
  if (answer.status === "installed") return `${answer.plugin?.name ?? answer.draft_id} is installed.`;
  if (answer.status === "declined") return `The person said not now to ${answer.draft_id}.`;
  return `Proposed ${answer.draft_id} ${answer.revision}. The person answers on its card; end your turn, then propose again to finish.`;
}

/** The lines `sky plugins test` prints: the run, its status and each sample. */
export function renderTest(answer: PluginTestAnswer): string {
  const lines = [`${answer.id} ${answer.revision}: ${answer.status}`];
  for (const result of answer.results) lines.push(`  ${result.passed ? "pass" : result.skipped ? "skip" : "fail"} ${result.sample}${result.reason ? `: ${result.reason}` : ""}${result.skipped ? `: ${result.skipped}` : ""}`);
  return lines.join("\n");
}

/** The lines `sky plugins draft` prints: the revision, each tool's effect, and every problem to fix. */
export function renderDraft(answer: PluginDraftAnswer): string {
  const lines = [`${answer.id} ${answer.name ?? answer.path} ${answer.revision}${answer.created ? " (new revision)" : ""}`];
  for (const [tool, effect] of Object.entries(answer.effects)) lines.push(`  tool ${tool}: ${effect}`);
  if (answer.problems.length === 0) lines.push("No problems.");
  for (const problem of answer.problems) lines.push(`  ${problem.path}: ${problem.message}`);
  return lines.join("\n");
}

/** The line `sky plugins off` and `on` print. */
export function renderOff(answer: PluginOffAnswer): string {
  const where = answer.agent_id ? `agent ${answer.agent_id}` : `chat ${answer.session_id}`;
  const line = `${answer.plugin_id} is ${answer.off ? "off" : "on"} for ${where}. Off there: ${answer.plugins_off.length ? answer.plugins_off.join(", ") : "nothing"}.`;
  return answer.plugins_on?.length ? `${line} On there although its agent has them off: ${answer.plugins_on.join(", ")}.` : line;
}

function statusWord(plugin: Plugin): string {
  return plugin.status === "added" ? "" : `  ${PLUGIN_STATUS_LABEL[plugin.status].toLowerCase()}`;
}

/** One line per plugin: id, name, provider · price, and a status other than added; then what could not be read. */
export function renderPluginList(list: PluginList): string {
  const lines = list.data.map((plugin) => `${plugin.id}  ${plugin.name}  ${priceLine(plugin)}${statusWord(plugin)}`);
  for (const gap of list.unavailable) lines.push(`(${gap.message})`);
  if (list.next_cursor) lines.push(`more: --cursor ${list.next_cursor}`);
  return lines.length ? lines.join("\n") : "nothing here yet: sky plugins list --view discover";
}

/** A plugin's details: what it is, what it gives agents, what it needs and what the person has to finish. */
export function renderPlugin(plugin: PluginDetail): string {
  const lines = [
    `${plugin.name}  (${plugin.id})`,
    `  ${[priceLine(plugin), PLUGIN_STATUS_LABEL[plugin.status], plugin.scope === "me" ? "yours" : "workspace"].filter(Boolean).join("  ·  ")}`,
  ];
  if (plugin.description) lines.push(`  ${plugin.description}`);
  if (plugin.mcp && plugin.mcp.url !== plugin.description) lines.push(`  ${plugin.mcp.url}`);
  if (plugin.mcp) lines.push(`  ${plugin.mcp.has_token ? "token saved" : "no token"}`);
  for (const gift of plugin.gives) lines.push(`  gives ${gift.type}: ${gift.name}`);
  for (const part of plugin.parts ?? []) lines.push(`  part ${PLUGIN_PART_LABEL[part.type].toLowerCase()}: ${part.name}${part.category ? ` (any ${part.category} app)` : ""}${part.status === "added" ? "" : `  ${part.status.replace("_", " ")}`}`);
  for (const need of plugin.requires) lines.push(`  needs ${need.plugin_id}: ${need.reason}`);
  if (plugin.next?.url) lines.push(`  finish at ${plugin.next.url}`);
  for (const step of plugin.next?.steps ?? []) lines.push(`  next: ${step}`);
  for (const gap of plugin.unavailable) lines.push(`  (${gap.message})`);
  return lines.join("\n");
}

/** One API-key grant on a connection, as `GET /plugins/{id}/share` lists it. */
export type PluginKeyGrant = { id: string; connection_id: string; workspace: { slug: string }; key: { id: string; name: string } | null; created_at: string; use_count: number };

/** Where one connection of an app is shared. */
export type PluginShareRow = { connection_id: string; label: string; workspaces: { workspace: { slug: string; name: string }; shared_at: string; use_count: number }[]; api_keys: PluginKeyGrant[] };

/** Where the caller's connections of an app are shared: workspaces and API-key grants, with their calls. */
export async function pluginShares(id: string, connection?: string): Promise<{ plugin_id: string; connections: PluginShareRow[] }> {
  const query = connection ? `?${new URLSearchParams({ connection_id: connection })}` : "";
  return api("GET", `/plugins/${encodeURIComponent(id)}/share${query}`);
}

/** The lines `sky plugins shares` prints: each connection, then each workspace and key it is shared with. */
export function renderShares(answer: { plugin_id: string; connections: PluginShareRow[] }): string {
  if (!answer.connections.length) return `you have no connection of ${answer.plugin_id}`;
  const calls = (n: number) => `${n} call${n === 1 ? "" : "s"}`;
  return answer.connections.flatMap((row) => [
    `${row.connection_id}  ${row.label}`,
    ...row.workspaces.map((share) => `  workspace ${share.workspace.slug}  since ${share.shared_at.slice(0, 10)}  ${calls(share.use_count)}`),
    ...row.api_keys.map((grant) => `  ${grant.key ? `key ${grant.key.name} (${grant.key.id})` : "every key"} of ${grant.workspace.slug}  since ${grant.created_at.slice(0, 10)}  ${calls(grant.use_count)}`),
    ...(row.workspaces.length || row.api_keys.length ? [] : ["  not shared"]),
  ]).join("\n");
}

/** What `POST /plugins/{id}/call` answers: the third party's status and body. */
export type PluginCallAnswer = { status: number; ok: boolean; body: unknown };

/** Call an app's API through a connection of it granted to this API key. */
export async function callPlugin(id: string, call: { url: string; method?: string; headers?: Record<string, string>; body?: string; connection?: string }): Promise<PluginCallAnswer> {
  return api<PluginCallAnswer>("POST", `/plugins/${encodeURIComponent(id)}/call`, {
    url: call.url,
    ...(call.method ? { method: call.method } : {}),
    ...(call.headers && Object.keys(call.headers).length ? { headers: call.headers } : {}),
    ...(call.body !== undefined ? { body: call.body } : {}),
    ...(call.connection ? { connection_id: call.connection } : {}),
  });
}

/** Resolve the declared action and current revision through the public API.
 * The server checks both again at the owner's write boundary. */
export async function callDeclaredPluginAction(id: string, options: { action: string; view?: string; session: string; input: unknown; requestId?: string }): Promise<unknown> {
  if (!options.input || typeof options.input !== "object" || Array.isArray(options.input)
    || Object.values(options.input).some(value => typeof value !== "string")) throw new Error("--input must be a JSON object of text fields");
  const plugin = await api<PluginDetail>("GET", `/plugins/${encodeURIComponent(id)}?session_id=${encodeURIComponent(options.session)}`);
  const matches = (plugin.contributions ?? []).flatMap(view => options.view && view.id !== options.view ? []
    : (view.actions ?? []).filter(action => action.id === options.action).map(action => ({ view, action })));
  if (matches.length !== 1) throw new Error(matches.length ? "Choose the view with --view" : "That declared action is unavailable");
  const { view, action } = matches[0]!;
  if (view.read_only) throw new Error("That view is read-only for this Session");
  return api("POST", `/plugins/${encodeURIComponent(id)}/call`, {
    operation_id: action.operation_id, revision_id: view.revision_id, view_id: view.id,
    action_id: action.id, session_id: options.session, input: { ...action.input, ...options.input },
  }, { idempotencyKey: options.requestId ?? randomUUID() });
}

/** A connected account as `include=connections` answers it. */
export type IncludedConnection = { id: string; app: string; app_name: string; label: string; created_at: string };

/** The caller's own connected accounts and the credit they earned, read with `include=connections`. */
export async function connectionsThroughPlugins(): Promise<{ connections: IncludedConnection[]; credit: { earned_usd: number; cap_usd: number; granted_apps: string[]; eligible_apps: string[] } }> {
  const page = await listPluginResources({ view: "yours", source: "app", include: ["connections"] }) as PluginList & { connections?: IncludedConnection[]; credit?: { earned_usd: number; cap_usd: number; granted_apps: string[]; eligible_apps: string[] } };
  return { connections: page.connections ?? [], credit: page.credit ?? { earned_usd: 0, cap_usd: 0, granted_apps: [], eligible_apps: [] } };
}

/** One `include=` section of the list alone, e.g. `granted` or `shared`. */
export async function includedRows<T>(include: (typeof PLUGIN_INCLUDE_VALUES)[number]): Promise<T[]> {
  const page = await listPluginResources({ view: "yours", source: "app", include: [include] }) as PluginList & Record<string, unknown>;
  return Array.isArray(page[include]) ? (page[include] as T[]) : [];
}

/** One file of an exported package or marketplace, as `GET /plugins/{id}/export` and `/plugins/marketplace.json`
 *  answer it. */
export type ExportFile = { path: string; encoding: "utf-8" | "base64"; content: string; executable?: boolean };

/** One plugin as a package in the format asked for. */
export type PluginExport = { format: "codex" | "claude" | "grok" | "mcp"; target?: "claude-code" | "codex" | "grok" | "mcp"; plugin_id: string; name: string; files: ExportFile[] };

/** The workspace's plugins as a marketplace root in the format asked for. */
export type MarketplaceExport = { format: "codex" | "claude" | "grok"; name: string; files: ExportFile[]; plugins: { plugin_id: string; name: string }[]; skipped: { plugin_id: string; reason: string }[] };

/** `GET /plugins/{id}/export?format=`: one plugin as a package. */
export async function exportPlugin(id: string, format: string): Promise<PluginExport> {
  const param = ["codex", "claude", "grok"].includes(format) ? "format" : "target";
  return api<PluginExport>("GET", `/plugins/${encodeURIComponent(id)}/export?${param}=${encodeURIComponent(format)}`);
}

/** `GET /plugins/marketplace.json?format=`: the workspace's plugins as a marketplace root. */
export async function exportMarketplace(format: string): Promise<MarketplaceExport> {
  return api<MarketplaceExport>("GET", `/plugins/marketplace.json?format=${encodeURIComponent(format)}`);
}

/** Write exported files under `dir` (created as needed) and answer the paths written. A path outside `dir` or through
 *  an existing symbolic link is refused before anything is written. */
export function writeExportFiles(dir: string, files: readonly ExportFile[]): string[] {
  const root = resolve(dir);
  const targets = files.map((file) => {
    const target = resolve(root, file.path);
    if (isAbsolute(file.path) || !target.startsWith(`${root}${sep}`)) throw new Error(`The export names a file outside the folder: ${file.path}`);
    return { file, target };
  });
  for (const { target } of targets) {
    let current = target;
    while (true) {
      if (lstatSync(current, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error(`The export passes through a symbolic link: ${current}`);
      if (current === root) break;
      current = dirname(current);
    }
  }
  for (const { file, target } of targets) {
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, file.encoding === "base64" ? Buffer.from(file.content, "base64") : file.content);
    if (file.executable) chmodSync(target, 0o755);
  }
  return targets.map(({ file }) => file.path);
}

/** What `sky plugins import` did with each part of a plan. */
export type ImportResult = { part: string; result: "added" | "needs_key" | "already_in_workspace" | "failed"; plugin_id?: string; detail?: string };

/**
 * Adds a plan's skills as skill plugins and its remote MCP servers as custom MCP server plugins, each through the same
 * `POST /v1/plugins` the Plugins page uses. A server's key is read from the variable its config names and sent once;
 * a server whose variable is not set is added without one and answers needs_key. A core plugin is never added again.
 */
export async function runImport(plan: ImportPlan, env: NodeJS.ProcessEnv = process.env): Promise<ImportResult[]> {
  if (plan.core) return [{ part: plan.core, result: "already_in_workspace", plugin_id: plan.core, detail: "AgentSky core plugins are in every workspace; switch it on in Plugins." }];
  const results: ImportResult[] = [];
  for (const skill of plan.skills) {
    try {
      const uploaded = await uploadSkillPlugin(skill.dir, skill.name);
      results.push({ part: `skills/${skill.name}`, result: "added", plugin_id: `skill:${uploaded.skill.id}` });
    } catch (error) {
      results.push({ part: `skills/${skill.name}`, result: "failed", detail: error instanceof Error ? error.message : String(error) });
    }
  }
  for (const server of plan.servers) {
    const token = server.tokenEnv ? env[server.tokenEnv] : undefined;
    try {
      const added = await addPlugin(undefined, { mcpUrl: server.url, name: server.name, ...(token ? { token } : {}) });
      results.push({ part: server.name, result: server.tokenEnv && !token ? "needs_key" : "added", plugin_id: added.plugin_id, ...(server.tokenEnv && !token ? { detail: `set ${server.tokenEnv} and run sky plugins update <id> --token` } : {}) });
    } catch (error) {
      results.push({ part: server.name, result: "failed", detail: error instanceof Error ? error.message : String(error) });
    }
  }
  return results;
}

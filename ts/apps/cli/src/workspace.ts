// Workspace administration: who is in a workspace, who is invited, and the
// policy rules every session of the workspace (or one session) runs under.
import { createInterface } from "node:readline";
import { api, ApiError } from "./api.js";
import { currentUniverse } from "./config.js";

export type WorkspaceRole = "owner" | "admin" | "member";

export type Member = { user_id: string; email: string | null; name: string | null; role: WorkspaceRole; joined_at: string };

export type Invite = { id: string; email: string; role: "admin" | "member"; invited_by: string; expires_at: string };

export type PolicyKind = "TOOL_CALL" | "SPEND_CAP" | "CALL_COUNT" | "CAPABILITY";

export type PolicyRule = {
  id: string;
  name: string;
  kind: PolicyKind;
  enabled: boolean;
  config: Record<string, unknown>;
  layer: "workspace" | "agent" | "session";
  position: number;
};

export type PolicyRuleOptions = {
  name: string;
  kind: string;
  config: string;
  position?: string;
  disabled?: boolean;
};

const KINDS: readonly PolicyKind[] = ["TOOL_CALL", "SPEND_CAP", "CALL_COUNT", "CAPABILITY"];

/** The workspace a command acts on: the one `sky universe switch` chose, else the caller's personal one. */
export async function workspaceSlug(explicit?: string): Promise<string> {
  if (explicit) return explicit;
  const current = currentUniverse();
  if (current) return current;
  return (await api<{ universe: { slug: string } }>("GET", "/whoami")).universe.slug;
}

const workspacePath = (slug: string) => `/universes/${encodeURIComponent(slug)}`;

/** Everyone at once, or one page when a limit or cursor is given (`next_cursor` then names the next page). */
export async function listMembers(slug: string, page: { limit?: string; cursor?: string } = {}): Promise<{ role: WorkspaceRole; members: Member[]; invites: Invite[]; next_cursor?: string | null }> {
  const query = new URLSearchParams({ ...(page.limit ? { limit: page.limit } : {}), ...(page.cursor ? { cursor: page.cursor } : {}) }).toString();
  return api("GET", `${workspacePath(slug)}/members${query ? `?${query}` : ""}`);
}

/** The member a user id or an email names. */
export function findMember(members: Member[], ref: string): Member {
  const needle = ref.toLowerCase();
  const found = members.find((m) => m.user_id === ref || m.email?.toLowerCase() === needle);
  if (!found) throw new ApiError(404, "not_found", `no member ${ref} in this workspace`);
  return found;
}

export function inviteBody(emails: string[], options: { role?: string; sendEmail?: boolean }): Record<string, unknown> {
  if (options.role && options.role !== "admin" && options.role !== "member") {
    throw new ApiError(400, "invalid_request", "--role is admin or member");
  }
  return {
    emails,
    ...(options.role ? { role: options.role } : {}),
    ...(options.sendEmail ? { send_email: true } : {}),
  };
}

export async function invite(
  slug: string,
  emails: string[],
  options: { role?: string; sendEmail?: boolean },
): Promise<{ invites: Invite[]; links: { email: string; token: string }[] }> {
  return api("POST", `${workspacePath(slug)}/invites`, inviteBody(emails, options));
}

export async function withdrawInvite(slug: string, inviteId: string): Promise<void> {
  await api("DELETE", `${workspacePath(slug)}/invites/${encodeURIComponent(inviteId)}`);
}

export async function setRole(slug: string, memberRef: string, role: string): Promise<Member> {
  if (role !== "admin" && role !== "member") throw new ApiError(400, "invalid_request", "a role is admin or member");
  const member = findMember((await listMembers(slug)).members, memberRef);
  await api("PATCH", `${workspacePath(slug)}/members/${encodeURIComponent(member.user_id)}`, { role });
  return member;
}

/** Remove a member by user id or email; `me` leaves, as `DELETE /members/me` does on every other door. */
export async function removeMember(slug: string, memberRef: string): Promise<Member | null> {
  if (memberRef === "me") {
    await leaveWorkspace(slug);
    return null;
  }
  const member = findMember((await listMembers(slug)).members, memberRef);
  await api("DELETE", `${workspacePath(slug)}/members/${encodeURIComponent(member.user_id)}`);
  return member;
}

/** Leave a workspace. The owner cannot (400): a workspace always has its owner. */
export async function leaveWorkspace(slug: string): Promise<void> {
  await api("DELETE", `${workspacePath(slug)}/members/me`);
}

export async function joinWorkspace(token: string): Promise<{ slug: string; name: string }> {
  return (await api<{ workspace: { slug: string; name: string } }>("POST", `/invites/${encodeURIComponent(token)}`)).workspace;
}

/** A member list with its waiting invitations, one line each. */
export function renderMembers(page: { members: Member[]; invites: Invite[]; next_cursor?: string | null }): string[] {
  const lines = page.members.map((m) => `${m.role.padEnd(6)}  ${m.email ?? m.user_id}${m.name ? `  (${m.name})` : ""}  ${m.user_id}`);
  for (const i of page.invites) lines.push(`invited ${i.email} as ${i.role} by ${i.invited_by} until ${i.expires_at.slice(0, 10)}  ${i.id}`);
  if (page.next_cursor) lines.push(`more: --cursor ${page.next_cursor}`);
  return lines;
}

/** The body that creates one rule. `config` is the rule's JSON config. */
export function policyRuleBody(options: PolicyRuleOptions): Record<string, unknown> {
  const kind = options.kind.toUpperCase().replace(/-/g, "_");
  if (!KINDS.includes(kind as PolicyKind)) throw new ApiError(400, "invalid_request", `--kind is one of ${KINDS.join(", ")}`);
  let config: unknown;
  try {
    config = JSON.parse(options.config);
  } catch {
    throw new ApiError(400, "invalid_request", "--config must be a JSON object");
  }
  if (!config || typeof config !== "object" || Array.isArray(config)) {
    throw new ApiError(400, "invalid_request", "--config must be a JSON object");
  }
  const position = options.position === undefined ? undefined : Number(options.position);
  if (position !== undefined && !Number.isInteger(position)) throw new ApiError(400, "invalid_request", "--position is a whole number");
  return {
    name: options.name,
    kind,
    config,
    ...(position !== undefined ? { position } : {}),
    ...(options.disabled ? { enabled: false } : {}),
  };
}

/** Where a rule lives: the workspace's rules, or one session's. */
export type PolicyScope = { slug: string } | { session: string };

const policiesPath = (scope: PolicyScope) =>
  "session" in scope ? `/sessions/${encodeURIComponent(scope.session)}/policies` : `${workspacePath(scope.slug)}/policies`;

export async function listPolicies(scope: PolicyScope, effective = false): Promise<{ rules: PolicyRule[]; note?: string }> {
  if (effective && "session" in scope) return api("GET", `/sessions/${encodeURIComponent(scope.session)}/effective-policy`);
  return api("GET", policiesPath(scope));
}

export async function addPolicy(scope: PolicyScope, options: PolicyRuleOptions): Promise<PolicyRule> {
  return (await api<{ rule: PolicyRule }>("POST", policiesPath(scope), policyRuleBody(options))).rule;
}

export async function setPolicyEnabled(scope: PolicyScope, ruleId: string, enabled: boolean): Promise<PolicyRule> {
  return (await api<{ rule: PolicyRule }>("PATCH", `${policiesPath(scope)}/${encodeURIComponent(ruleId)}`, { enabled })).rule;
}

export async function removePolicy(scope: PolicyScope, ruleId: string): Promise<void> {
  await api("DELETE", `${policiesPath(scope)}/${encodeURIComponent(ruleId)}`);
}

/** One rule on one line: state, layer, kind, name, config, id. */
export function renderPolicy(rule: PolicyRule): string {
  const state = rule.enabled ? "on " : "off";
  return `${state}  ${rule.layer.padEnd(9)}  ${rule.kind.padEnd(10)}  ${rule.name}  ${JSON.stringify(rule.config)}  ${rule.id}`;
}

/** What deleting a workspace would remove, as `GET /universes/{slug}/deletion` answers. */
export type DeletionPreview = {
  workspace: { slug: string; name: string };
  can_delete: boolean;
  blockers: { code: string; message: string }[];
  removes: Record<string, number>;
  wallet: { balance_micros: number; returns_to: string | null } | null;
};

const REMOVED_KINDS: [key: string, label: string][] = [
  ["sessions", "sessions and their transcripts"], ["agents", "agents"], ["artifacts", "artifacts"], ["files", "task files"],
  ["memory_stores", "memory stores"], ["routines", "routines"], ["channels", "channel connections"], ["webhooks", "webhooks"],
  ["api_keys", "API keys"], ["vaults", "vaults"], ["skills", "skills"], ["environments", "environments"],
  ["connections", "connected apps"], ["traces", "uploaded traces"], ["members", "other members"], ["invites", "pending invitations"],
];

export async function deletionPreview(slug: string): Promise<DeletionPreview> {
  return api<DeletionPreview>("GET", `/universes/${encodeURIComponent(slug)}/deletion`);
}

/** The lines `sky universe delete` prints before it asks for the slug. */
export function renderDeletionPreview(preview: DeletionPreview): string[] {
  if (!preview.can_delete) return [`${preview.workspace.slug} cannot be deleted:`, ...preview.blockers.map((b) => `  ${b.message}`)];
  const lines = [`Deleting ${preview.workspace.slug} (${preview.workspace.name}) permanently removes:`];
  const removed = REMOVED_KINDS.filter(([key]) => (preview.removes[key] ?? 0) > 0);
  for (const [key, label] of removed) lines.push(`  ${preview.removes[key]} ${label}`);
  if (!removed.length) lines.push("  nothing: the workspace is empty");
  const running = preview.removes.running_sessions ?? 0;
  if (running) lines.push(`${running} running session${running === 1 ? " is" : "s are"} stopped first.`);
  if (preview.wallet) lines.push(`$${(preview.wallet.balance_micros / 1_000_000).toFixed(2)} in its wallet goes back to ${preview.wallet.returns_to ?? "you"}.`);
  lines.push("This cannot be undone.");
  return lines;
}

/** Permanently delete a workspace the caller owns. */
export async function deleteWorkspace(slug: string): Promise<{ slug: string; sessions_stopped: number; wallet_returned_micros: number }> {
  return (await api<{ deleted: { slug: string; sessions_stopped: number; wallet_returned_micros: number } }>("DELETE", `/universes/${encodeURIComponent(slug)}`)).deleted;
}

/** Ask the person to type the slug; true only when they typed it exactly. */
export function typedConfirmation(slug: string): Promise<boolean> {
  return new Promise((done) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    rl.question(`Type ${slug} to delete it: `, (answer) => {
      rl.close();
      done(answer.trim() === slug);
    });
  });
}

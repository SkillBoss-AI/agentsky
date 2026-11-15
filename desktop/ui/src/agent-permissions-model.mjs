// An agent's own permissions, read the way the web's agent page reads them from `GET /permissions?agent=`: which rows
// the page offers, which of them this agent sets for itself, and what one row says.

/** The select's value for "follow the workspace's setting": no permission of the agent's own. */
export const INHERIT = "workspace";

/** The rows the page offers: neither a locked one nor a plugin's (a plugin's page has its own). */
export const offeredPermissions = (rows) => (rows ?? []).filter((row) => !row.locked && !row.target.startsWith("plugin:"));

/** The agent's own permission for a row, whether it holds or still waits; null when the row follows the workspace. */
export const ownPermission = (row) => (row.source === "agent" ? row.permission : row.requested ?? null);

/** Whether a row's own permission is a looser one a member set, which waits for a workspace owner or admin. */
export const permissionWaits = (row) => row.source !== "agent" && row.requested != null;

/** The rows this agent sets for itself, listed at once, and the rest, opened on request. */
export function permissionGroups(rows) {
  const offered = offeredPermissions(rows);
  return { own: offered.filter((row) => ownPermission(row) !== null), rest: offered.filter((row) => ownPermission(row) === null) };
}

/**
 * The English names of the actions a person sets most often, by target, so the page can translate them; any other
 * target keeps the server's title.
 */
export const ACTION_NAMES = {
  "api_key.create": "Create an API key",
  "api_key.list": "List your API keys",
  "api_key.reveal": "Show an API key's secret again",
  "rule.create": "Add a rule",
  "rule.update": "Change a rule",
  "rule.delete": "Remove a rule",
  "rule.list": "List every rule",
  "universe.create": "Create a workspace",
  "universe.update": "Rename a workspace",
  "universe.member.list": "List workspace members",
  "universe.member.remove": "Remove someone from a workspace, or leave it",
  "universe.member.set_role": "Make someone an admin or a member",
  "universe.invite.create": "Invite people to a workspace",
  "universe.invite.revoke": "Withdraw an invitation",
  "vault.secrets.add": "Add a secret to a vault",
  "agent.secret.set": "Set an agent's secret",
  "agent.secret.unset": "Unset an agent's secret",
  "sessions.secrets.save": "Save a credential in a conversation's vault",
  "db.export": "Export the workspace database",
  "db.import": "Import a database bundle into the workspace database",
  "file.export": "Export the workspace's uploads",
  "tool.delete_workspace": "Delete a workspace",
  "tool.buy_credit": "Buy credit",
  "tool.get_billing": "Read balance and payments",
  "tool.get_usage": "Spend and balance",
  "tool.set_auto_topup": "Change auto top-up",
  "tool.start_card_setup": "Start saving a card",
  "tool.claim_credit_invite": "Claim a credit invite",
  "tool.dispute_agent_fee": "Dispute a paid agent's fee",
  "tool.create_routine": "Schedule an agent",
  "tool.run_routine": "Run a routine now",
  "tool.delete_routine": "Delete a routine",
  "tool.install_plugin": "Install a plugin",
  "tool.uninstall_plugin": "Uninstall a plugin",
  "tool.add_plugin": "Add or connect a plugin",
  "tool.remove_plugin": "Remove or disconnect a plugin",
  "tool.connect_workspace_app": "Connect an app for a workspace",
  "tool.send_message": "Send a message",
  "tool.stop_session": "Stop a session",
  "tool.share_session": "Share or unshare a session",
  "tool.switch_model": "Switch a session's model",
  "tool.share_browser": "Share my browser",
  "tool.publish_artifact": "Publish task files as an artifact",
  "tool.share_artifact": "Share or unshare an artifact",
  "tool.set_permission_mode": "Set a chat's permission mode",
};

/** A row's action name in English, for the page to translate: its own name for the target, else the server's title. */
export const actionName = (row) => ACTION_NAMES[row.target] ?? row.title ?? row.target;

/** What a row's select shows: what is in force while a looser setting waits, else the agent's own, else the workspace's. */
export const selectedPermission = (row) => (permissionWaits(row) ? row.permission : ownPermission(row) ?? INHERIT);

/**
 * What a row's line adds to its select: the looser permission that waits for approval (`requested`), what following
 * the workspace means for this row (`follows`), or null when the select already says it all.
 */
export function permissionNote(row) {
  if (permissionWaits(row)) return { kind: "requested", permission: row.requested };
  if (ownPermission(row) === null) return { kind: "follows", permission: row.permission };
  return null;
}

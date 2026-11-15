/** What a chat app's own configuration must hold for AgentSky to work in it, and the shape of a check against it. */

/** The kind of configuration a setup check item is about. */
export type ChatSetupItemKind = "scope" | "event" | "callback" | "intent";

/**
 * One thing a chat app's configuration must hold. `ok` is confirmed by the platform, `missing` is confirmed absent,
 * `unverified` cannot be read with the app's own credentials. `required` items stop AgentSky from working when
 * missing; the others limit it (`fix` says how).
 */
export type ChatSetupItem = {
  kind: ChatSetupItemKind;
  name: string;
  status: "ok" | "missing" | "unverified";
  required: boolean;
  fix?: string;
};

/**
 * The result of checking one chat connection's app. `app` is `shared` for AgentSky's own app and `own` for an app
 * the person registered. `ok` is false when a required item is missing.
 */
export type ChatSetupCheck = {
  connection_id: string;
  platform: string;
  app: "shared" | "own";
  checked_at: string;
  ok: boolean;
  items: ChatSetupItem[];
};

/** The platforms a setup check reads. */
export const CHAT_SETUP_PLATFORMS = ["slack", "discord", "lark", "telegram"] as const;

/** Bot scopes AgentSky's shared Slack app asks for at install; equal to its manifest's. */
export const SLACK_SHARED_BOT_SCOPES = [
  "app_mentions:read",
  "assistant:write",
  "channels:history",
  "channels:join",
  "channels:manage",
  "channels:read",
  "chat:write",
  "chat:write.customize",
  "chat:write.public",
  "commands",
  "files:read",
  "files:write",
  "groups:history",
  "groups:read",
  "groups:write",
  "im:history",
  "im:read",
  "im:write",
  "mpim:history",
  "mpim:read",
  "reactions:read",
  "reactions:write",
  "team:read",
  "users:read",
  "users:read.email",
] as const;

/** Bot scopes the manifest AgentSky gives for a person's own Slack app declares. */
export const SLACK_OWN_APP_BOT_SCOPES = [
  "app_mentions:read",
  "channels:history",
  "channels:manage",
  "channels:read",
  "chat:write",
  "chat:write.customize",
  "commands",
  "files:read",
  "files:write",
  "groups:history",
  "im:history",
  "im:read",
  "im:write",
  "reactions:read",
  "reactions:write",
  "users:read",
  "users:read.email",
] as const;

/** Bot events a person's own Slack app subscribes to. */
export const SLACK_OWN_APP_BOT_EVENTS = ["app_mention", "message.channels", "message.groups", "message.im", "reaction_added"] as const;

/** Tenant scopes a Lark app needs; the optional ones only widen what it can do. */
export const LARK_TENANT_SCOPES: readonly { name: string; required: boolean }[] = [
  { name: "im:message", required: true },
  { name: "im:message.p2p_msg:readonly", required: true },
  { name: "im:message.group_at_msg:readonly", required: true },
  { name: "im:message:send_as_bot", required: true },
  { name: "im:message.group_msg", required: false },
  { name: "im:message:update", required: false },
  { name: "im:message:recall", required: false },
  { name: "im:message.reactions:read", required: false },
  { name: "im:resource", required: false },
  { name: "docx:document:readonly", required: false },
];

/** The updates a Telegram bot's webhook must deliver. */
export const TELEGRAM_UPDATES = ["message", "callback_query"] as const;

/** What a person should do, one line per missing required item, in the order the check found them. */
export function chatSetupSteps(check: ChatSetupCheck): string[] {
  return check.items.filter((item) => item.required && item.status === "missing").map((item) => item.fix ?? `Add ${item.name} to the app.`);
}

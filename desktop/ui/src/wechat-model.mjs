import { t } from "./i18n.mjs";

const PROBLEMS = {
  sign_in: { text: "Sign in again to keep sending WeChat messages." },
  account_changed: { text: "You signed in as someone else. Choose Send here to send WeChat from this account.", action: "confirm" },
  needs_full_disk_access: { text: "AgentSky needs Full Disk Access to read WeChat.", action: "fullDiskAccess" },
  wechat_missing: { text: "WeChat is not signed in on this Mac yet." },
  no_key: { text: "Import your WeChat keys to read your chats.", action: "import" },
  keys_need_permission: { text: "macOS needs your OK before AgentSky can open your WeChat keys. Choose Allow, then Always Allow on each prompt.", action: "authorize" },
  no_keys_stored: { text: "None of those keys opened a chat on this Mac. Check that the file is for this Mac.", action: "import" },
  wrong_key: { text: "Your WeChat keys no longer open your chats. Import them again.", action: "import" },
  not_allowed: { text: "Your role in this workspace cannot send to its CRM." },
  too_large: { text: "Some messages were too large for the CRM. AgentSky tries them again on the next sync." },
  rejected: { text: "The CRM turned some messages down. AgentSky tries them again on the next sync." },
  unavailable: { text: "The CRM is not answering. AgentSky tries again shortly." },
  offline: { text: "This Mac is offline. AgentSky tries again shortly." },
  helper_missing: { text: "This version of AgentSky can't read WeChat. Update it from agentsky.dev." },
  sqlcipher_missing: { text: "This copy of AgentSky cannot read WeChat. Install the latest version from agentsky.dev." },
};

/** What the person needs to know about the WeChat reader, as `{ text, action }`, or null when nothing is wrong. */
export function wechatProblem(status, workspaceName = null) {
  const code = status?.lastError;
  if (!code) return status?.contactsUnreadable ? { text: t("AgentSky can't read your WeChat contacts, so people show as WeChat ids. Import your WeChat keys again."), action: "import" } : null;
  if (code === "workspace_changed") {
    return { text: `You switched workspace. Choose Send here to send WeChat to ${workspaceName ?? "this workspace"} instead.`, action: "confirm" };
  }
  return PROBLEMS[code] ?? { text: "WeChat could not be read just now. Try Sync now." };
}

/** Whether the reader has any chat to read: every chat, or at least one picked chat. */
export function readsSomething(status) {
  return Boolean(status?.readAll || status?.allowlist?.length);
}

/**
 * The chat picker's rows, most recent first. Reading every chat, a row is on
 * unless the person turned it off, and official accounts (never read) are left
 * out; reading picked chats, a row is on when picked, plus picked chats WeChat
 * no longer lists.
 */
export function chatRows(chats, status) {
  const label = (chat) => ({ table: chat.table, label: chat.name || chat.chatId || t("Unnamed chat"), kind: chat.isGroup ? "Group" : "Direct" });
  if (status?.readAll) {
    const off = new Set(status.excluded ?? []);
    return (chats ?? []).filter((chat) => !String(chat.chatId || "").startsWith("gh_")).map((chat) => ({ ...label(chat), on: !off.has(chat.table) }));
  }
  const picked = new Set(status?.allowlist ?? []);
  const rows = (chats ?? []).map((chat) => ({ ...label(chat), on: picked.has(chat.table) }));
  const listed = new Set(rows.map((row) => row.table));
  for (const table of picked) if (!listed.has(table)) rows.push({ table, label: t("A chat WeChat no longer lists"), kind: "", on: true });
  return rows;
}

/** The setting change that turns one chat on or off: the turned-off list when every chat is read, else the picked list. */
export function chatPatch(status, table, on) {
  return status?.readAll
    ? { excluded: toggleChat(status.excluded, table, !on) }
    : { allowlist: toggleChat(status?.allowlist, table, on) };
}

/** The line under "Chats": what is read, and how far back a chat seen for the first time goes. */
export function chatsLabel(status) {
  const days = status?.backfillDays ?? 30;
  if (status?.readAll) {
    const off = status.excluded?.length ?? 0;
    return `Every chat except ${off ? `${off} turned off and ` : ""}official accounts, from ${days} days back.`;
  }
  const chosen = status?.allowlist?.length ?? 0;
  return chosen ? `${chosen} chosen. New messages, and the last ${days} days of a new chat.` : "Nothing is read until you choose a chat.";
}

/** The allowlist with one chat added or removed. */
export function toggleChat(allowlist, table, on) {
  const rest = (allowlist ?? []).filter((entry) => entry !== table);
  return on ? [...rest, table] : rest;
}

/** "Last sent …" for the status line, or a plain line when nothing has been sent yet. */
export function lastSentLabel(status) {
  if (!status?.lastSentAt) return readsSomething(status) ? "Nothing sent yet" : "Pick the chats to send";
  const at = new Date(status.lastSentAt);
  return `Last sent ${at.toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}`;
}

/** The saved sync destination; selecting another workspace does not move it. */
export function syncDestinationLabel(status) {
  if (!status?.scope || typeof status.scope.workspace !== "string") return t("Sync");
  return t("Sync to {workspace}", { workspace: status.scope.workspace || t("Your workspace") });
}

/** The outcome of letting macOS ask for the keys, in one line. */
export function authorizeLabel(result) {
  if (!result) return null;
  if (result.error) return "AgentSky could not ask macOS for the keys. Try again.";
  if (!result.asked) return "Your WeChat keys already open.";
  if (result.stillBlocked) return `${result.opened} of ${result.asked} keys allowed. Choose Allow again for the rest.`;
  return `${result.opened} ${result.opened === 1 ? "key" : "keys"} allowed.`;
}

/** The import's outcome in one line. */
export function importLabel(result) {
  if (!result) return null;
  if (result.error && !result.stored) return (PROBLEMS[result.error] ?? { text: "The keys file could not be imported. Check that it is the file made for this Mac." }).text;
  return `${result.stored} ${result.stored === 1 ? "key" : "keys"} imported${result.failed ? `, ${result.failed} did not match this Mac` : ""}.`;
}

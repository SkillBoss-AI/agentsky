import { t } from "./i18n.mjs";

/** What the person needs to know about sync, or null when it is simply working. */
export function syncProblem(status) {
  if (!status?.enabled) return null;
  if (status.platformOff) return t("AgentSky has paused saving chats to the cloud. They go up when it's back.");
  return status.error || null;
}

/** What a chat that has not synced yet says, in words a person can use; the answer's code stays out of it. */
export function failureLine(chat) {
  return chat?.status ? t("Not saved to the cloud yet. AgentSky will try again.") : t("Can't reach AgentSky. It will try again.");
}

/** What is kept in the cloud for continuing chats without this Mac, as one line; null before anything is stored. */
export function cloudCopyLine(copy, formatTime = (iso) => new Date(iso).toLocaleString()) {
  if (!copy || (!copy.folders && !copy.sessions)) return null;
  const chats = Math.max(copy.folders ?? 0, copy.sessions ?? 0);
  const stored = t(chats === 1 ? "Stored for {count} chat" : "Stored for {count} chats", { count: chats });
  return copy.lastStoredAt ? t("{stored}, last {time}.", { stored, time: formatTime(copy.lastStoredAt) }) : `${stored}.`;
}

/** What came to this account from one of the person's other computers: how many of its chats are here, and how many
 *  of those have their files in the cloud, so they continue there with them. The rest continue from the conversation. */
export function otherComputerLine(computer) {
  const chats = t(computer.chats === 1 ? "{count} chat" : "{count} chats", { count: computer.chats });
  if (!computer.with_files) return t("{chats}, none with files in the cloud", { chats });
  if (computer.with_files >= computer.chats) return t("{chats}, all with files in the cloud", { chats });
  return t("{chats}, {count} with files in the cloud", { chats, count: computer.with_files });
}

/** Why one chat's folder or session is not in the cloud yet; the answer's code stays out of it. */
export function cloudFailureLine(chat) {
  const session = chat?.kind === "session";
  if (chat?.code === "too_large") return t(session ? "Chat is too large to keep in the cloud." : "Folder is too large to keep in the cloud.");
  return t(session ? "Chat not stored yet. AgentSky will try again." : "Folder not stored yet. AgentSky will try again.");
}

/** The change the switch asks for: sync on or off for the workspace the status describes. */
export function switchPatch(status, enabled) {
  return { workspace: status?.workspace ?? "", enabled, config: enabled };
}

const itemName = (name) => name === "instructions" ? t("Your instructions") : name;

/** What did not reach the cloud, one plain sentence each; nothing when all of it did. */
export function configNotes(config) {
  if (!config || config.enabled === false) return [];
  const kept = config.kept ?? [];
  return [
    ...(config.error ? [t("Your skills and instructions didn't reach the cloud. AgentSky will try again.")] : []),
    ...(kept.length ? [t("{names} changed in the cloud, so the cloud version stays.", { names: kept.map(itemName).join(", ") })] : []),
    ...(config.refused ?? []).map((item) => /credential/i.test(item.reason ?? "")
      ? t("{name} has a key in it, so it was not uploaded.", { name: itemName(item.name) })
      : t("{name} was not uploaded: {reason}", { name: itemName(item.name), reason: item.reason })),
  ];
}

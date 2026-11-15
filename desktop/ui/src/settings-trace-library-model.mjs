import { t } from "./i18n.mjs";

/** The line under the trace library switch: why it cannot turn on, where this Mac's uploads go instead, or what the last run did. */
export function traceLibraryLine(status, workspace) {
  if (!status) return null;
  if (status.reason === "unavailable") return t("This version of the app cannot add to the trace library. Update it first.");
  if (status.reason === "not_registered") return t("This Mac is not registered yet. Try again in a minute.");
  if (status.workspace && status.workspace.slug !== workspace) return t("On for {workspace}", { workspace: status.workspace.name });
  if (!status.workspace) return null;
  if (status.running) return t("Adding chats…");
  const run = status.lastRun;
  if (!run) return null;
  if (run.failed) return t("{count} chats could not be added. Retrying in 15 minutes.", { count: run.failed });
  return t("{count} chats added, {unchanged} already there", { count: run.uploaded, unchanged: run.unchanged });
}

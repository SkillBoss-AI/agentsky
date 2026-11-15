/// The plugin cards' rows and sentences, from the status the main process
/// resolved against each manifest. Pure, so a test states every wording.
/// The plugin's own words (name, blurb, tagline, summary, requirement lines,
/// questions) are the manifest's, the same ones agentsky.dev/plugins shows,
/// translated through the site's shared dictionary.

import { t } from "./i18n.mjs";

export const CONNECTORS_URL = "https://agentsky.dev/connectors";

const DONE = new Set(["connected", "included"]);
const capital = (text) => (text ? text[0].toUpperCase() + text.slice(1) : text);

/**
 * A plugin's setup as one checklist, in manifest order: each step's title,
 * whether it is done, and the one thing to do when it is not (a Connect link,
 * an Allow for a macOS grant, or a short note when nothing here can fix it).
 * The manifest's longer `detail` is the step's tooltip, never page text.
 */
export function pluginSteps(status, { connectorsUrl = CONNECTORS_URL } = {}) {
  if (!status?.requirements) return [];
  // A built-in step with nothing to grant or connect is never shown: no one can act on it.
  const actionable = (row) => !(DONE.has(row.state) && row.kind === "local" && !row.permission);
  return status.requirements.filter(actionable).map((row) => {
    const done = DONE.has(row.state);
    // A missing connector is connected in one place: agentsky.dev › Settings › Connectors.
    const connect = row.state === "missing" && row.connect ? `${connectorsUrl}${row.connect === "/connectors" ? "" : row.connect}` : null;
    const allow = row.state === "missing" && row.kind === "local" && row.permission ? row.permission : null;
    const note = done || connect || allow ? null : row.state === "unknown" ? t("Could not check") : capital(row.note) ?? null;
    return { id: row.id, title: t(row.label), optional: row.required === false, tooltip: row.detail ? t(row.detail) : null, apps: row.apps ?? [], state: row.state, done, connect, allow, note };
  });
}

/** The one line under a plugin's name in the list: its blurb, or the one thing still missing. */
export function pluginLine(status) {
  if (!status) return "";
  const own = t(status.blurb ?? status.tagline ?? "");
  if (status.enabled !== true) return own;
  if (status.workspace?.enabled === false) return t("Off for the workspace.");
  if (status.ready) return own;
  const missing = (status.requirements ?? []).filter((row) => row.required && row.state !== "connected").map((row) => t(row.label));
  return missing.length ? t("Needs {missing}", { missing: missing.join(", ") }) : own;
}

/** The word beside a plugin's switch on its page: Off, Off for the workspace, Ready, or Finish setup. */
export function pluginState(status) {
  if (!status) return t("Checking…");
  if (status.builtIn) return t(status.tagline ?? "");
  if (status.enabled !== true) return t("Off");
  if (status.workspace?.enabled === false) return t("Off for the workspace");
  return t(status.ready ? "Ready" : "Finish setup");
}

/** The plugin's questions and answers, the same ones its agentsky.dev page answers. */
export function pluginFaq(status) {
  return (status?.faq ?? []).map((item) => ({ q: t(item.q), a: t(item.a) }));
}

/** The connector slugs a plugin uses, each once, for the marks on its card. */
export function pluginApps(status) {
  return [...new Set((status?.requirements ?? []).flatMap((row) => row.apps ?? []).filter(Boolean))];
}

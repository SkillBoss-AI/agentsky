import { html, useCallback, useEffect, useState } from "htm/preact/standalone";
import * as bridge from "./bridge.mjs";
import { Switch, Section, SettingRow } from "./parts.mjs";
import { useFresh } from "./settings-workspace.mjs";
import { currentWorkspace } from "./thread-actions.mjs";
import { t } from "./i18n.mjs";

import { syncProblem, failureLine, cloudCopyLine, cloudFailureLine, configNotes, otherComputerLine, switchPatch } from "./settings-sync-model.mjs";


/**
 * Settings › This Mac › Sync: one switch for the current workspace, a line for
 * each chat whose folder is not in the cloud yet, each chat the platform
 * stopped taking and each chat whose last attempt failed, with what AgentSky
 * answered, then one line for each of the person's other computers saying how
 * many of its chats are here and how many have their files in the cloud. Sync is on by default, needs no setup and retries on its own.
 * `render` receives `main` (the switch and those lines) and `advanced` (the
 * Terminal-runs and cloud-folder switches; null while sync is off) to place
 * them apart; without it they render one after the other.
 */
export function SessionSync({ workspaceName, render = null }) {
  const read = useCallback(() => bridge.localSync.status(), []);
  const { value: status, error, refresh, setValue: setStatus, setError } = useFresh(read);
  const [busy, setBusy] = useState(false);
  const [others, setOthers] = useState([]);
  useEffect(() => {
    let live = true;
    bridge.localSync.otherComputers().then((computers) => { if (live) setOthers(Array.isArray(computers) ? computers : []); }, () => {});
    return () => { live = false; };
  }, [workspaceName]);
  useEffect(() => bridge.on("localSync:changed", (next) => {
    if (next && (next.workspace ?? "") === currentWorkspace()) { setStatus(next); setError(null); }
  }), []);
  const change = async (patch) => {
    setBusy(true);
    setError(null);
    try { setStatus(await bridge.localSync.configure(patch)); } catch (cause) { setError(cause.message); } finally { setBusy(false); }
  };
  const on = status?.enabled === true;
  const label = t("Sync to the cloud");
  const detail = workspaceName ? t("Chats, skills and instructions sync with {workspace}. Anyone in {workspace} can read the chats.", { workspace: workspaceName }) : t("Chats, skills and instructions sync with your account.");
  const notes = on ? configNotes(status?.config) : [];
  const problem = syncProblem(status);
  const cloudFolders = status?.cloudFolders !== false;
  const lines = on ? [
    ...(cloudFolders ? status?.cloudCopy?.failing ?? [] : []).map((chat) => ["cloud-failing", chat, cloudFailureLine(chat)]),
    ...(status?.stopped ?? []).map((chat) => ["stopped", chat, t("Stopped: {reason}", { reason: chat.reason })]),
    ...(status?.failing ?? []).map((chat) => ["failing", chat, failureLine(chat)]),
  ] : [];
  const main = html`
    <${Section} data-session-sync>
      ${error ? html`<p class="alert pad" role="alert">${error} <button type="button" class="ui-button" data-variant="secondary" data-size="sm" disabled=${busy} onClick=${refresh}>${t("Try again")}</button></p>` : null}
      <${SettingRow} title=${label} description=${detail}>
        <${Switch} label=${label} checked=${on} disabled=${!status || busy} onChange=${(next) => change(switchPatch(status, next))} />
      </${SettingRow}>
      ${notes.length ? html`<div class="setting" data-config-notes><div class="setting-text">${notes.map((note) => html`<span class="wrap">${note}</span>`)}</div></div>` : null}
      ${problem ? html`<p class="quiet pad" role="status" data-sync-problem>${problem}</p>` : null}
      ${lines.map(([kind, chat, line], index) => html`
        <div class="setting" key=${`${kind}-${index}`} ...${{ [`data-sync-${kind}`]: "" }}>
          <div class="setting-text"><strong>${chat.title || chat.folder || t("A chat")}</strong><span class="wrap">${line}</span></div>
        </div>`)}
      ${on ? others.map((computer, index) => html`
        <${SettingRow} key=${`other-${index}`} data-sync-other-computer title=${computer.machine || t("Another computer")} description=${otherComputerLine(computer)} />`) : null}
    </${Section}>
  `;
  const advanced = on ? html`
    <${Section} data-session-sync-advanced>
      <div class="setting" data-sync-terminal>
        <div class="setting-text"><strong data-tooltip=${t("Claude Code and Codex started outside the app. Teammates here can read them.")}>${t("Also sync runs from Terminal")}</strong><span>${t("Teammates can read them")}</span></div>
        <${Switch} label=${t("Also sync runs from Terminal")} checked=${status?.terminal === true} disabled=${busy} onChange=${(next) => change({ terminal: next })} />
      </div>
      <div class="setting" data-sync-cloud-folders>
        <div class="setting-text"><strong data-tooltip=${t("Files and .git, so a chat continues in the cloud without this Mac. Credential files such as .env stay on this Mac.")}>${t("Keep working folders in the cloud")}</strong><span>${t("Files and .git, not .env")}</span></div>
        <${Switch} label=${t("Keep working folders in the cloud")} checked=${cloudFolders} disabled=${busy} onChange=${(next) => change({ cloudFolders: next })} />
      </div>
      ${cloudFolders && cloudCopyLine(status?.cloudCopy) ? html`<p class="quiet pad" role="status" data-sync-cloud-copy>${cloudCopyLine(status.cloudCopy)}</p>` : null}
    </${Section}>
  ` : null;
  return render ? render({ main, advanced }) : html`${main}${advanced}`;
}

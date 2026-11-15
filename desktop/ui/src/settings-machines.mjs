import { html, useCallback, useEffect, useState } from "htm/preact/standalone";
import * as bridge from "./bridge.mjs";
import { Spinner } from "./icons.mjs";
import { ConfirmDialog, Section } from "./parts.mjs";
import { groupMachines, machineLine, olderLabel } from "./settings-machines-model.mjs";
import { t } from "./i18n.mjs";
import { CloudGate } from "./cloud-state.mjs";
import { readableMachineName } from "./web-display-names.mjs";

/**
 * Settings › This Mac › Connected Macs: every Mac signed in to this account,
 * with its folders, one row per Mac with its earlier installs folded under it.
 * Removing a Mac revokes it and every folder it lent; removing a folder
 * revokes only that folder.
 */
export function ConnectedMacs() {
  return html`<${CloudGate} feature="Your Macs"><${ConnectedMacsContent} /></${CloudGate}>`;
}

function ConnectedMacsContent() {
  const [machines, setMachines] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState(null);
  const [unfolded, setUnfolded] = useState(() => new Set());
  const toggleFold = (id) => setUnfolded((current) => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  });
  const load = useCallback(() => bridge.thisMac.machines().then((list) => { setMachines(list.map((machine) => ({ ...machine, name: readableMachineName(machine.name) }))); setError(null); }, (cause) => setError(cause.message || t("Your Macs could not be loaded."))), []);
  useEffect(() => {
    void load();
    return bridge.on("thisMac:changed", () => { void load(); });
  }, [load]);
  const run = async (work) => {
    setBusy(true);
    setError(null);
    try { await work(); await load(); return true; } catch (cause) { setError(cause.message || t("This Mac could not be changed. Try again.")); return false; } finally { setBusy(false); }
  };
  const removeMachine = async () => {
    if (await run(() => bridge.thisMac.revokeMachine({ id: removing.id }))) setRemoving(null);
  };
  if (machines === null && !error) return html`<${Section}><div class="setting"><div class="setting-text"><span><${Spinner} /> ${t("Loading your Macs…")}</span></div></div></${Section}>`;
  return html`
    <${Section} data-connected-macs>
      ${error ? html`<div class="setting"><div class="setting-text"><span class="wrap is-alert" role="alert">${error}</span></div><button type="button" class="ui-button" data-variant="secondary" data-size="sm" onClick=${load}>${t("Try again")}</button></div>` : null}
      ${machines?.length === 0 ? html`<div class="setting"><div class="setting-text"><span class="wrap">${t("No Mac connected yet")}</span></div></div>` : null}
      ${groupMachines(machines ?? []).map(({ machine, older }) => html`
        <div class="setting" key=${machine.id} data-machine=${machine.id} data-online=${machine.online ? "true" : "false"}>
          <div class="setting-text"><strong>${machine.thisMac ? t("{name} (this Mac)", { name: machine.name }) : machine.name}</strong>${[machineLine(machine, new Date(), { status: false })].filter(Boolean).map((line) => html`<span class="wrap">${line}</span>`)}</div>
          <span class=${`grant ${machine.online ? "is-on" : ""}`}>${machine.online ? t("Online") : t("Offline")}</span>
          <button type="button" class="ui-button" data-variant="secondary" data-size="sm" disabled=${busy} aria-label=${t("Remove {name}", { name: machine.name })} onClick=${() => setRemoving(machine)}>${t("Remove")}</button>
        </div>
        ${machine.mounts.map((mount) => html`
          <div class="setting setting-nested" key=${mount.id} data-machine-mount=${mount.id}>
            <div class="setting-text"><strong>${mount.label || mount.root || t("Folder")}</strong>${mount.root ? html`<span class="wrap">${mount.root}</span>` : null}</div>
            <button type="button" class="ui-button" data-variant="secondary" data-size="sm" disabled=${busy} aria-label=${t("Remove {folder} from {name}", { folder: mount.label || mount.root || t("Folder"), name: machine.name })} onClick=${() => run(() => bridge.thisMac.removeMachineMount({ id: mount.id }))}>${t("Remove")}</button>
          </div>
        `)}
        ${older.length ? html`
          <div class="setting setting-nested" key=${`${machine.id}-older`} data-machine-older=${machine.id}>
            <div class="setting-text"><span><button type="button" class="ui-button" data-variant="ghost" data-size="sm" aria-expanded=${unfolded.has(machine.id) ? "true" : "false"} onClick=${() => toggleFold(machine.id)}>${olderLabel(older.length, unfolded.has(machine.id))}</button></span></div>
          </div>
        ` : null}
        ${unfolded.has(machine.id) ? older.map((earlier) => html`
          <div class="setting setting-nested" key=${earlier.id} data-machine=${earlier.id} data-machine-earlier=${machine.id} data-online=${earlier.online ? "true" : "false"}>
            <div class="setting-text"><strong>${t("Earlier install")}</strong><span class="wrap">${machineLine(earlier)}</span></div>
            <button type="button" class="ui-button" data-variant="secondary" data-size="sm" disabled=${busy} aria-label=${t("Remove an earlier install of {name}", { name: earlier.name })} onClick=${() => setRemoving(earlier)}>${t("Remove")}</button>
          </div>
        `) : null}
      `)}
    </${Section}>
    ${removing ? html`
      <${ConfirmDialog} title=${t("Remove {name}?", { name: removing.name })} tone="danger" busy=${busy} busyLabel=${t("Removing…")} confirmLabel=${t("Remove Mac")} error=${error} onClose=${() => { setRemoving(null); setError(null); }} onConfirm=${removeMachine}
        description=${removing.thisMac
          ? t("Cloud agents lose this Mac's folders, browser and screen until AgentSky starts here again.")
          : t("Cloud agents lose its live folders and can no longer reach it until AgentSky starts on that Mac again.")} />
    ` : null}
  `;
}

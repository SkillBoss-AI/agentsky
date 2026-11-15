import { html, useEffect, useState } from "htm/preact/standalone";
import * as bridge from "./bridge.mjs";
import { ConfirmDialog, Switch, Section } from "./parts.mjs";
import { t } from "./i18n.mjs";
import { CloudGate } from "./cloud-state.mjs";

/**
 * Settings › This Mac › Phone control: the switch that lets paired devices control the agents on this Mac, and the
 * devices the person allowed here, each with Remove. Devices are only added from the device itself, approved on this Mac.
 */
export function RemoteControlSettings() {
  return html`<${CloudGate} feature="Phone control"><${RemoteControlContent} /></${CloudGate}>`;
}

function RemoteControlContent() {
  const [state, setState] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState(null);
  useEffect(() => {
    let current = true;
    bridge.remoteControl.state().then((next) => { if (current) setState(next); }, (cause) => { if (current) setError(cause.message || t("That did not work. Try again.")); });
    const stop = bridge.on("remoteControl:changed", (next) => { if (current) setState(next); });
    return () => { current = false; stop(); };
  }, []);
  const run = async (work) => {
    setBusy(true);
    setError(null);
    try { setState(await work()); return true; } catch (cause) { setError(cause.message || t("That did not work. Try again.")); return false; } finally { setBusy(false); }
  };
  const remove = async () => {
    if (await run(() => bridge.remoteControl.remove({ id: removing.id }))) setRemoving(null);
  };
  const devices = state?.controllers ?? [];
  return html`
    <${Section} data-remote-control>
      <div class="setting">
        <div class="setting-text"><strong>${t("Control from your phone")}</strong><span class="wrap">${t("Stop runs and answer questions")}</span></div>
        <${Switch} label=${t("Control from your phone")} checked=${state?.enabled === true} disabled=${!state || busy} onChange=${(next) => run(() => bridge.remoteControl.setEnabled({ enabled: next }))} />
      </div>
      ${error && !removing ? html`<div class="setting"><div class="setting-text"><span class="wrap is-alert" role="alert">${error}</span></div></div>` : null}
      ${state && devices.length === 0 ? html`<div class="setting setting-nested"><div class="setting-text"><span class="wrap">${t("No device paired yet")}</span></div></div>` : null}
      ${devices.map((device) => html`
        <div class="setting setting-nested" key=${device.id} data-remote-controller=${device.id}>
          <div class="setting-text"><strong>${device.label}</strong><span class="wrap">${device.kind === "sky" ? t("Starts and stops chats") : device.kind === "channel" ? (device.canApprove ? t("Chat app · can approve commands") : t("Chat app")) : device.kind !== "api_key" ? t("Device") : device.canApprove ? t("API key · can approve commands") : t("API key")}</span></div>
          <button type="button" class="ui-button" data-variant="secondary" data-size="sm" disabled=${busy} aria-label=${t("Remove {name}", { name: device.label })} onClick=${() => setRemoving(device)}>${t("Remove")}</button>
        </div>
      `)}
    </${Section}>
    ${removing ? html`
      <${ConfirmDialog} title=${t("Remove {name}?", { name: removing.label })} tone="danger" busy=${busy} busyLabel=${t("Removing…")} confirmLabel=${t("Remove device")} error=${error}
        onClose=${() => { setRemoving(null); setError(null); }} onConfirm=${remove}
        description=${t("It can no longer control the agents on this Mac.")} />
    ` : null}
  `;
}

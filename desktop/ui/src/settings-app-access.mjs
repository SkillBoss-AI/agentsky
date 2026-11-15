import { html, useEffect, useState } from "htm/preact/standalone";
import * as bridge from "./bridge.mjs";
import { Button, Section } from "./parts.mjs";
import { t } from "./i18n.mjs";

/** Separate app consent and folder exclusions for cloud agents using this Mac. */
export function AppAccessSection() {
  const [state, setState] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const load = () => bridge.thisMac.appsState().then(setState);
  useEffect(() => {
    const read = () => { void load().catch((cause) => setError(cause.message)); };
    read();
    window.addEventListener("focus", read);
    const stop = bridge.on("thisMac:changed", read);
    return () => { window.removeEventListener("focus", read); stop(); };
  }, []);
  const run = async (work) => {
    setBusy(true);
    setError(null);
    try { await work(); await load(); } catch (cause) { setError(cause.message || t("Could not update access. Try again.")); } finally { setBusy(false); }
  };
  return html`
    <${Section} data-app-access>
      <div class="setting"><div class="setting-text"><strong data-tooltip=${t("Each app asks on first use. Creating anything asks every time.")}>${t("App data")}</strong><span>${t("Asks on first use")}</span></div></div>
      ${error ? html`<div class="setting"><div class="setting-text"><span class="is-alert wrap" role="alert">${error}</span></div><${Button} size="sm" variant="secondary" onClick=${() => run(load)}>${t("Try again")}</${Button}></div>` : null}
      ${!state && !error ? html`<div class="setting"><div class="setting-text"><span role="status">${t("Loading access…")}</span></div></div>` : null}
      ${(state?.apps ?? []).map((app) => html`
        <div class="setting" key=${app.id} data-mac-app=${app.id}>
          <div class="setting-text"><strong>${app.name}</strong><span data-tooltip=${app.allowed && !app.blocked ? t("macOS permission is also required.") : null}>${app.blocked ? t("Blocked") : app.allowed ? t("Granted") : t("Ask on first use")}</span></div>
          ${app.allowed ? html`<${Button} size="sm" variant="secondary" disabled=${busy} onClick=${() => run(() => bridge.thisMac.configureApp({ app: app.id, blocked: false }))}>${t("Remove access")}</${Button}>` : null}
          <${Button} size="sm" variant="secondary" disabled=${busy} onClick=${() => run(() => bridge.thisMac.configureApp({ app: app.id, blocked: !app.blocked }))}>${app.blocked ? t("Unblock") : t("Block")}</${Button}>
        </div>
      `)}
      <div class="setting"><div class="setting-text"><strong data-tooltip=${t("Excluded from This Mac's folder tools, including live mounts.")}>${t("Blocked folders")}</strong><span>${t("Hidden from folder tools")}</span></div><${Button} size="sm" variant="secondary" disabled=${busy} onClick=${() => run(() => bridge.thisMac.blockFolder({}))}>${t("Choose folder")}</${Button}></div>
      ${(state?.folders ?? []).map((folder) => html`<div class="setting setting-nested" key=${folder}><div class="setting-text"><span class="wrap">${folder}</span></div><${Button} size="sm" variant="secondary" disabled=${busy} onClick=${() => run(() => bridge.thisMac.blockFolder({ remove: folder }))}>${t("Unblock")}</${Button}></div>`)}
    </${Section}>
  `;
}

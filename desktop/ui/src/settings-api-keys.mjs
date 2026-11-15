import { html, useCallback, useEffect, useState } from "htm/preact/standalone";
import * as bridge from "./bridge.mjs";
import { t } from "./i18n.mjs";
import { copyText } from "./notices.mjs";
import { Button, ConfirmDialog, Notice, SkeletonRows, timeLabel, Section, Select, SettingRow } from "./parts.mjs";

/** A key's line: its prefix, what it can do and when it last worked. */
export function apiKeyLine(key) {
  return [`${key.token_prefix}…`, (key.scopes ?? []).join(" + "), key.last_used_at ? t("Last used {time}", { time: timeLabel(key.last_used_at) }) : t("Never used")].join(" · ");
}

/** The person's own API keys, as the web's Settings › API keys: create one, copy it once or again where it can be shown, revoke one. The key this app signed in with stays. */
export function ApiKeys() {
  const [keys, setKeys] = useState(null);
  const [error, setError] = useState(null);
  const [name, setName] = useState("");
  const [access, setAccess] = useState("write");
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState(null);
  const [revoking, setRevoking] = useState(null);
  const load = useCallback(() => bridge.apiKeys.list().then((list) => { setKeys(list.filter((key) => key.status === "active")); setError(null); }, () => setError(t("Could not load your API keys."))), []);
  useEffect(() => { void load(); }, [load]);
  const run = async (work) => {
    setBusy(true);
    setError(null);
    try { await work(); await load(); } catch (cause) { setError(cause.message || t("This key could not be changed. Try again.")); } finally { setBusy(false); }
  };
  const create = (event) => {
    event.preventDefault();
    if (!name.trim() || busy) return;
    void run(async () => {
      const answer = await bridge.apiKeys.create({ name, access });
      setCreated(answer.secret ?? null);
      setName("");
    });
  };
  const copyKey = (key) => void run(async () => {
    const { secret } = await bridge.apiKeys.reveal({ id: key.id });
    if (secret) await copyText(secret, { done: t("Copied {name}", { name: key.name }) });
  });
  return html`
    <div class="settings-stack" data-api-keys>
      ${error ? html`<${Notice} tone="danger">${error}<//>` : null}
      ${created ? html`<${Notice} data-api-key-created>
        <p>${t("Copy this key now. It is shown once.")}</p>
        <div class="sheet-buttons"><${Button} size="sm" onClick=${() => void copyText(created, { done: t("Copied") })}>${t("Copy key")}<//></div>
      <//>` : null}
      <${Section} as="form" onSubmit=${create}>
        <div class="setting">
          <input class="ui-input" aria-label=${t("Name this key")} placeholder=${t("Name this key")} value=${name} maxLength="60" disabled=${busy} onInput=${(event) => setName(event.target.value)} />
          <${Select} class="ui-select" aria-label=${t("Access")} value=${access} disabled=${busy} onChange=${(event) => setAccess(event.target.value)}>
            <option value="write">${t("Read and write")}</option>
            <option value="read">${t("Read only")}</option>
          </${Select}>
          <${Button} size="sm" type="submit" disabled=${busy || !name.trim()}>${busy ? t("Creating…") : t("Create key")}<//>
        </div>
      </${Section}>
      ${keys === null && !error ? html`<${SkeletonRows} rows=${2} label=${t("Loading…")} />` : null}
      ${keys?.length === 0 ? html`<p class="quiet">${t("No API keys yet.")}</p>` : null}
      ${keys?.length ? html`<${Section}>${keys.map((key) => html`
        <${SettingRow} key=${key.id} data-api-key=${key.id} title=${key.name} description=${apiKeyLine(key)}>
          ${key.current ? html`<span class="quiet">${t("This app")}</span>` : html`<div class="sheet-buttons">
            ${key.can_reveal ? html`<${Button} variant="secondary" size="sm" disabled=${busy} onClick=${() => copyKey(key)}>${t("Copy key")}<//>` : null}
            <${Button} variant="secondary" size="sm" disabled=${busy} onClick=${() => setRevoking(key)}>${t("Revoke")}<//>
          </div>`}
        </${SettingRow}>`)}</${Section}>` : null}
      ${revoking ? html`<${ConfirmDialog} title=${t("Revoke {name}?", { name: revoking.name })} description=${t("Anything using this key stops working.")} tone="danger" confirmLabel=${t("Revoke key")} busy=${busy}
        onConfirm=${() => { const key = revoking; setRevoking(null); void run(() => bridge.apiKeys.revoke({ id: key.id })); }} onClose=${() => setRevoking(null)} />` : null}
    </div>
  `;
}

import { html, useCallback, useEffect, useState } from "htm/preact/standalone";
import * as bridge from "./bridge.mjs";
import { Icon, Spinner } from "./icons.mjs";
import { Dialog, Notice, timeLabel, Section, SettingRow, SkeletonRows } from "./parts.mjs";
import { useFresh } from "./settings-workspace.mjs";
import { dollars } from "./settings-schedule.mjs";
import { secretEditPatch } from "./vault-secret-edit.mjs";
import { CloudGate } from "./cloud-state.mjs";
import { t } from "./i18n.mjs";
import { chatOfSecretsGroup, isSystemSecret, readableSecretName } from "./web-display-names.mjs";

const KINDS = { environment_variable: "Environment variable", static_bearer: "Tool token", mcp_oauth: "Tool sign-in" };
const kindLabel = (kind) => (KINDS[kind] ? t(KINDS[kind]) : kind);

/** What Validate says about an MCP server sign-in, in the web's words. */
export function validationLine({ result, detail }) {
  if (result === "valid") return t("This sign-in works.");
  if (result === "invalid") return t("This sign-in stopped working. Sign in again.");
  return `${t("Could not reach the sign-in service.")}${detail ? ` ${detail}` : ""}`;
}

function SecretSheet({ vault, secret, onClose, onSaved }) {
  const [name, setName] = useState(secret?.name ?? "");
  const [variable, setVariable] = useState(secret?.variable ?? "");
  const [value, setValue] = useState("");
  const [hosts, setHosts] = useState(secret?.hosts?.join(", ") ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const editable = !secret || secret.kind === "environment_variable";
  const sitesKnown = !secret || Array.isArray(secret.hosts);
  const changes = secret ? secretEditPatch(secret, { name, value, hosts }) : null;
  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (secret) await bridge.vaults.editSecret({ vaultId: vault.id, secretId: secret.id, ...changes });
      else await bridge.vaults.addSecret({ vaultId: vault.id, name, variable, value, hosts });
      setValue("");
      onSaved();
    } catch (cause) {
      setError(cause.message);
    } finally {
      setBusy(false);
    }
  };
  return html`
    <${Dialog} title=${secret ? t("Edit {name}", { name: secret.name }) : t("Add a secret to {vault}", { vault: vault.name })} dismissible=${!busy} onClose=${onClose}>
      <form class="form" data-secret-form onSubmit=${submit}>
        <label class="field"><span>${t("Name")}</span><input type="text" maxlength="128" value=${name} aria-label=${t("Secret name")} placeholder=${t("Stripe test key")} onInput=${(event) => setName(event.target.value)} /></label>
        ${secret ? null : html`<label class="field"><span>${t("Variable the agent reads")}</span><input type="text" maxlength="128" value=${variable} aria-label=${t("Variable name")} placeholder="STRIPE_API_KEY" autocapitalize="off" spellcheck=${false} onInput=${(event) => setVariable(event.target.value)} /></label>`}
        ${editable ? html`
          <label class="field"><span>${secret ? t("New value") : t("Value")}</span><input type="password" value=${value} aria-label=${t("Secret value")} placeholder=${secret ? t("Leave blank to keep") : ""} autocomplete="off" onInput=${(event) => setValue(event.target.value)} /></label>
          <label class="field"><span>${t("Allowed sites")}</span><input type="text" value=${hosts} aria-label=${t("Allowed sites")} disabled=${busy || !sitesKnown} placeholder=${t("api.stripe.com, api.example.com")} autocapitalize="off" spellcheck=${false} onInput=${(event) => setHosts(event.target.value)} /></label>
        ` : html`<p class="agents-hint">${t("A tool sign-in. Renew it where it was connected.")}</p>`}
        ${editable ? html`<p class="agents-hint">${sitesKnown ? t("Only sent to these sites. No sites, never sent.") : t("Current sites are unavailable. Edits keep their existing scope.")}</p>` : null}
        <p class="agents-hint">${t("Stored encrypted and never shown again.")}</p>
        ${error ? html`<${Notice} tone="danger">${error}<//>` : null}
        <div class="sheet-buttons">
          <button type="button" class="ui-button" data-variant="secondary" data-size="sm" disabled=${busy} onClick=${onClose}>${t("Cancel")}</button>
          <button type="submit" class="ui-button" data-variant="default" data-size="sm" disabled=${busy || (secret ? Object.keys(changes).length === 0 : !variable.trim() || !value)}>${busy ? t("Saving…") : secret ? t("Save") : t("Add Secret")}</button>
        </div>
      </form>
    <//>
  `;
}

/** Settings → Vaults: the workspace's vaults and their secrets, with add, edit and delete. A value is typed, sent and never read back. */
export function Vaults() {
  return html`<${CloudGate} feature="Secrets"><${VaultsContent} /></${CloudGate}>`;
}

function VaultsContent() {
  const [failure, setError] = useState(null);
  const [sheet, setSheet] = useState(null);
  const [newName, setNewName] = useState("");
  const [busy, setBusy] = useState(false);
  const [checked, setChecked] = useState(null);
  const read = useCallback(() => bridge.vaults.list(), []);
  const { value: vaults, error, refresh: load } = useFresh(read);
  const run = async (work) => {
    setBusy(true);
    setError(null);
    try { await work(); await load(); } catch (cause) { setError(cause.message); } finally { setBusy(false); }
  };
  const validate = (vault, secret) => run(async () => {
    setChecked(null);
    const answer = await bridge.vaults.validateSecret({ vaultId: vault.id, secretId: secret.id });
    setChecked({ secretId: secret.id, ok: answer.result === "valid", line: validationLine(answer) });
  });
  const create = (event) => {
    event.preventDefault();
    if (!newName.trim()) return;
    void run(async () => { await bridge.vaults.create({ name: newName }); setNewName(""); });
  };
  const visibleSecrets = (vault) => vault.secrets.filter((secret) => !isSystemSecret(secret.variable ?? secret.name));
  const named = (vaults ?? []).filter((vault) => chatOfSecretsGroup(vault.name) === null);
  const fromChats = (vaults ?? []).filter((vault) => chatOfSecretsGroup(vault.name) !== null && vault.secrets.length > 0);
  const group = (vault) => html`
        <section key=${vault.id} data-vault=${vault.name}>
          <div class="secret-group-head">
            <h3 class="settings-heading">${chatOfSecretsGroup(vault.name) ? t(chatOfSecretsGroup(vault.name)) : vault.name}</h3>
            <button type="button" class="ui-button" data-variant="ghost" data-size="sm" disabled=${busy} data-add-secret onClick=${() => setSheet({ vault, secret: null })}>${t("Add Secret…")}</button>
            <button type="button" class="ui-button" data-variant="ghost" data-size="icon-sm" disabled=${busy} aria-label=${t("Delete group")} data-tooltip=${t("Delete group")} onClick=${() => run(() => bridge.vaults.remove({ vaultId: vault.id, name: vault.name }))}><${Icon} name="lucide-trash-2" /></button>
          </div>
          <${Section}>
            ${visibleSecrets(vault).length === 0 ? html`<div class="setting"><div class="setting-text"><span>${t("No secrets yet.")}</span></div></div>` : null}
            ${visibleSecrets(vault).map((secret) => html`
              <div class="setting" key=${secret.id} data-secret=${secret.variable ?? secret.name}>
                <div class="setting-text"><strong>${readableSecretName(secret.name)}</strong><span data-tooltip=${secret.variable ?? kindLabel(secret.kind)}>${[secret.server, secret.status && secret.status !== "active" ? secret.status : null, secret.updatedAt ? t("changed {time}", { time: timeLabel(secret.updatedAt) }) : null].filter(Boolean).join(" · ")}</span>${checked?.secretId === secret.id ? html`<span class=${`wrap ${checked.ok ? "" : "is-alert"}`} role="status" data-validated>${checked.line}</span>` : null}</div>
                ${secret.kind === "mcp_oauth" ? html`<button type="button" class="ui-button" data-variant="secondary" data-size="sm" disabled=${busy} aria-label=${t("Validate {name}", { name: secret.name })} onClick=${() => validate(vault, secret)}>${t("Validate")}</button>` : null}
                <button type="button" class="ui-button" data-variant="ghost" data-size="sm" disabled=${busy} aria-label=${t("Edit {name}", { name: secret.name })} onClick=${() => setSheet({ vault, secret })}>${t("Edit")}</button>
                <button type="button" class="ui-button" data-variant="ghost" data-size="icon-sm" disabled=${busy} aria-label=${t("Delete {name}", { name: secret.name })} data-tooltip=${t("Delete")} onClick=${() => run(() => bridge.vaults.removeSecret({ vaultId: vault.id, secretId: secret.id, name: secret.name }))}><${Icon} name="trash" /></button>
              </div>
            `)}
          </${Section}>
        </section>
  `;
  return html`
    <div class="settings-stack" data-vaults>
      ${error || failure ? html`<${Notice} tone="danger">${failure ?? error} <button type="button" class="ui-button" data-variant="secondary" data-size="sm" onClick=${() => { setError(null); void load(); }}>${t("Try again")}</button><//>` : null}
      ${vaults === null && !error ? html`<${SkeletonRows} rows=${3} label=${t("Loading your secrets…")} />` : null}
      ${vaults && named.length === 0 && fromChats.length === 0 ? html`<p class="quiet">${t("No secrets yet. Create a group for your agents' keys.")}</p>` : null}
      ${vaults ? html`
        <${Section} as="form" data-new-vault onSubmit=${create}>
          <${SettingRow} title=${t("New group")}>
            <input class="settings-input" type="text" maxlength="128" value=${newName} aria-label=${t("New group name")} placeholder=${t("Name")} onInput=${(event) => setNewName(event.target.value)} />
            <button type="submit" class="ui-button" data-variant="secondary" data-size="sm" disabled=${busy || !newName.trim()}>${t("Create")}</button>
          </${SettingRow}>
        </${Section}>
      ` : null}
      ${named.map(group)}
      ${fromChats.map(group)}
      ${sheet ? html`<${SecretSheet} vault=${sheet.vault} secret=${sheet.secret} onClose=${() => setSheet(null)} onSaved=${() => { setSheet(null); void load(); }} />` : null}
    </div>
  `;
}

const tokens = (count) => (count >= 1_000_000 ? `${(count / 1_000_000).toFixed(1)}M` : count >= 1000 ? `${(count / 1000).toFixed(1)}K` : String(count));

/** Settings → Billing's usage: what each recent chat has spent, as the platform's ledger reports it for its session. */
export function Usage() {
  const [usage, setUsage] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);
  const load = useCallback(() => {
    setLoading(true);
    return bridge.usage.chats().then((next) => { setUsage(next); setError(null); }, (cause) => setError(cause.message)).finally(() => setLoading(false));
  }, []);
  useEffect(() => { void load(); }, [load]);
  return html`
    <div data-usage>
      <h3 class="settings-heading">${t("Usage by chat")}</h3>
      ${error ? html`<${Notice} tone="danger">${error} <button type="button" class="ui-button" data-variant="secondary" data-size="sm" onClick=${load}>${t("Try again")}</button><//>` : null}
      ${usage === null && !error ? html`<${SkeletonRows} rows=${3} label=${t("Loading")} />` : null}
      ${usage ? html`
        <${Section}>
          ${usage.chats.length === 0 ? html`<div class="setting"><div class="setting-text"><span>${t("No usage yet.")}</span></div></div>` : null}
          ${usage.chats.map((row) => html`
            <div class="setting" key=${row.sessionId} data-usage-row=${row.sessionId} data-usage-billed=${row.billedUsd.toFixed(2)}>
              <div class="setting-text"><strong>${row.title}</strong><span class="wrap" title=${t("{read} tokens read · {written} tokens written", { read: tokens(row.inputTokens), written: tokens(row.outputTokens) })}>${[t(row.turns === 1 ? "{count} charge" : "{count} charges", { count: row.turns }), row.onPlan ? t("ran on your plan") : null].filter(Boolean).join(" · ")}</span></div>
              <span class="settings-value">${dollars(row.billedUsd)}</span>
            </div>
          `)}
          <${SettingRow} title=${t("Total")} description=${t("Last {count} chats", { count: usage.limit })}>
            <span class="settings-value" data-usage-total=${usage.totalUsd.toFixed(2)}>${dollars(usage.totalUsd)}</span>
            <button type="button" class="ui-button" data-variant="ghost" data-size="icon-sm" aria-label=${t("Refresh usage")} data-tooltip=${t("Refresh")} disabled=${loading} onClick=${load}>${loading ? html`<${Spinner} />` : html`<${Icon} name="reload" />`}</button>
          </${SettingRow}>
        </${Section}>
      ` : null}
    </div>
  `;
}

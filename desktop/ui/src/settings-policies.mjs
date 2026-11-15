import { html, useCallback, useEffect, useState } from "htm/preact/standalone";
import { mountPolicyHooks, mountPolicyRules } from "/editors/settings.mjs";
import { CatalogIsland } from "./catalog-island.mjs";
import * as bridge from "./bridge.mjs";
import { Icon, Spinner } from "./icons.mjs";
import { useFresh } from "./settings-workspace.mjs";
import { CloudGate } from "./cloud-state.mjs";
import { ConfirmDialog, StatePanel, Section, Select } from "./parts.mjs";
import { t } from "./i18n.mjs";

const KINDS = [["TOOL_CALL", t("Tool call")], ["SPEND_CAP", t("Spend cap")], ["CALL_COUNT", t("Call count")], ["CAPABILITY", t("Plugin")]];
const KIND_LABEL = Object.fromEntries(KINDS);
const ACTIONS = [["allow", t("Allow")], ["ask", t("Ask")], ["deny", t("Deny")]];
const HOOK_EVENTS = ["pre_session_start", "session_start", "user_prompt_submit", "pre_tool_use", "post_tool_use", "stop", "session_end"];

/** The config a new rule is saved with, or an error to show instead. */
export function ruleConfig({ kind, action, matcher, hardCap, callLimit, capability }) {
  if (kind === "TOOL_CALL") return { config: { action, ...(matcher.trim() ? { matcher: matcher.trim() } : {}) } };
  if (kind === "SPEND_CAP") {
    const usd = Number.parseFloat(hardCap);
    return Number.isNaN(usd) || usd <= 0 ? { error: t("Enter a valid hard cap in USD.") } : { config: { hardCapUsdMicros: Math.round(usd * 1_000_000) } };
  }
  if (kind === "CALL_COUNT") {
    const limit = Number.parseInt(callLimit, 10);
    return Number.isNaN(limit) || limit < 1 ? { error: t("Enter a valid call limit.") } : { config: { limitPerSession: limit } };
  }
  return capability ? { config: { [capability]: action } } : { error: t("Choose a plugin.") };
}

function AddRule({ slug, capabilities, onAdded }) {
  const [form, setForm] = useState({ kind: "TOOL_CALL", name: "", action: "deny", matcher: "", hardCap: "1.00", callLimit: "100", capability: "" });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const set = (key) => (event) => setForm((current) => ({ ...current, [key]: event.target.value }));
  const submit = async (event) => {
    event.preventDefault();
    if (!form.name.trim()) { setError(t("Name is required.")); return; }
    const built = ruleConfig({ ...form, capability: form.capability || capabilities[0] || "" });
    if (built.error) { setError(built.error); return; }
    setSaving(true);
    setError(null);
    try {
      await bridge.policies.addRule({ slug, kind: form.kind, name: form.name, config: built.config });
      setForm((current) => ({ ...current, name: "", matcher: "" }));
      await onAdded();
    } catch (cause) { setError(cause.message); } finally { setSaving(false); }
  };
  const actionPicker = html`<${Select} aria-label=${t("Policy action")} value=${form.action} onChange=${set("action")}>${ACTIONS.map(([action, label]) => html`<option key=${action} value=${action}>${label}</option>`)}</${Select}>`;
  return html`
    <h3 class="settings-heading">${t("Add rule")}</h3>
    <${Section} as="form" onSubmit=${submit} data-add-rule>
      <div class="setting">
        <${Select} aria-label=${t("Rule type")} value=${form.kind} onChange=${set("kind")}>${KINDS.map(([kind, label]) => html`<option key=${kind} value=${kind}>${label}</option>`)}</${Select}>
        <input class="settings-input" type="text" aria-label=${t("Rule name")} placeholder=${t("Rule name")} value=${form.name} onInput=${set("name")} />
      </div>
      <div class="setting">
        ${form.kind === "TOOL_CALL" ? html`${actionPicker}<input class="settings-input" type="text" aria-label=${t("Which tools")} placeholder=${t("Which tools (e.g. Bash)")} value=${form.matcher} onInput=${set("matcher")} />` : null}
        ${form.kind === "SPEND_CAP" ? html`<span class="grant">US$</span><input class="settings-input is-short" type="number" min="0.01" step="0.01" aria-label=${t("Hard cap USD")} placeholder=${t("Hard cap USD (e.g. 1.00)")} value=${form.hardCap} onInput=${set("hardCap")} />` : null}
        ${form.kind === "CALL_COUNT" ? html`<input class="settings-input is-short" type="number" min="1" aria-label=${t("Call limit")} placeholder=${t("Max tool calls / chat")} value=${form.callLimit} onInput=${set("callLimit")} /><span class="grant">${t("calls per chat")}</span>` : null}
        ${form.kind === "CAPABILITY" ? html`<${Select} aria-label=${t("Plugin")} value=${form.capability || capabilities[0] || ""} onChange=${set("capability")}>${capabilities.map((id) => html`<option key=${id} value=${id}>${id}</option>`)}</${Select}>${actionPicker}` : null}
        <span class="toolbar-space"></span>
        <button type="submit" class="ui-button" data-variant="default" data-size="sm" disabled=${saving}>${saving ? html`<${Spinner} />` : t("Add rule")}</button>
      </div>
      ${error ? html`<div class="setting" role="alert"><div class="setting-text"><span class="wrap is-alert">${error}</span></div></div>` : null}
    </${Section}>
  `;
}

function AddHook({ slug, hooks, onSaved }) {
  const [event, setEvent] = useState("pre_tool_use");
  const [command, setCommand] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const submit = async (submitted) => {
    submitted.preventDefault();
    if (!command.trim()) { setError(t("Command is required.")); return; }
    setSaving(true);
    setError(null);
    try {
      onSaved(await bridge.policies.saveHooks({ slug, hooks: [...hooks, { event, command: command.trim() }] }));
      setCommand("");
    } catch (cause) { setError(cause.message); } finally { setSaving(false); }
  };
  return html`
    <h3 class="settings-heading">${t("Add hook")}</h3>
    <${Section} as="form" onSubmit=${submit} data-add-hook>
      <div class="setting">
        <${Select} aria-label=${t("Hook event")} value=${event} onChange=${(changed) => setEvent(changed.target.value)}>${HOOK_EVENTS.map((name) => html`<option key=${name} value=${name}>${name}</option>`)}</${Select}>
        <input class="settings-input" type="text" aria-label=${t("Shell command")} placeholder=${t("Shell command")} value=${command} onInput=${(changed) => setCommand(changed.target.value)} />
        <button type="submit" class="ui-button" data-variant="default" data-size="sm" disabled=${saving}>${saving ? html`<${Spinner} />` : t("Add Hook")}</button>
      </div>
      ${error ? html`<div class="setting" role="alert"><div class="setting-text"><span class="wrap is-alert">${error}</span></div></div>` : null}
    </${Section}>
  `;
}

/** Settings → Policies as the web has it: the selected workspace's policy rules and shared hooks; only its owner changes them. */
export function Policies() {
  return html`<${CloudGate} feature="Policies"><${PoliciesContent} /></${CloudGate}>`;
}

function PoliciesContent() {
  const [busy, setBusy] = useState(null);
  const [removingHook, setRemovingHook] = useState(null);
  const [capabilities, setCapabilities] = useState([]);
  const read = useCallback(() => bridge.policies.read(), []);
  const { value: view, error, refresh: load, setValue: setView } = useFresh(read);
  const [failure, setError] = useState(null);
  useEffect(() => {
    let live = true;
    bridge.composer.catalog().then((catalog) => { if (live) setCapabilities([...new Set(catalog.tools.flatMap((tool) => tool.ids ?? []))].sort()); }, () => {});
    return () => { live = false; };
  }, []);
  const run = async (key, work) => {
    setBusy(key);
    setError(null);
    try { await work(); await load(); } catch (cause) { setError(cause.message); } finally { setBusy(null); }
  };
  const slug = view?.workspace.slug;
  return html`
    <div class="settings-stack" data-policies>
      ${error || failure ? html`<${StatePanel} kind="error" inline action=${html`<button type="button" class="ui-button" data-variant="secondary" data-size="sm" onClick=${() => { setError(null); void load(); }}>${t("Try again")}</button>`}>${failure ?? error}</${StatePanel}>` : null}
      ${view === null && !error ? html`<p class="quiet"><${Spinner} /> ${t("Loading workspace policies…")}</p>` : null}
      ${view ? html`
        ${view.owner ? null : html`<p class="quiet">${t("Only the workspace owner can change these.")}</p>`}
        <h3 class="settings-heading" data-tooltip=${t("Deny beats ask beats allow. Tool call and call-count rules run only on Claude Code or Codex; spend caps check recorded costs, so a running call may pass the cap.")}>${t("Policy rules")}</h3>
        <${Section} data-policy-rules>
          ${view.rules.length === 0 ? html`<div class="setting"><div class="setting-text"><span>${t("No rules yet.")}</span></div></div>` : null}
          ${view.rules.length ? html`<${CatalogIsland} mount=${mountPolicyRules} props=${{
            rules: view.rules,
            canEdit: view.owner,
            busy,
            kindLabel: (kind) => KIND_LABEL[kind] ?? kind,
            labels: { enable: t("Enable"), disable: t("Disable"), remove: t("Delete…"), off: t("Off") },
            onToggle: (rule) => run(rule.id, () => bridge.policies.setRule({ slug, id: rule.id, enabled: !rule.enabled })),
            onRemove: (rule) => run(rule.id, () => bridge.policies.removeRule({ slug, id: rule.id, name: rule.name })),
          }} />` : null}
        </${Section}>
        ${view.owner ? html`<${AddRule} slug=${slug} capabilities=${capabilities} onAdded=${load} />` : null}
        <h3 class="settings-heading" data-tooltip=${t("Run before each agent's own hooks, from the next turn. Up to 20 with agent hooks.")}>${t("Shared hooks")}</h3>
        <${Section} data-shared-hooks>
          ${view.hooks.length === 0 ? html`<div class="setting"><div class="setting-text"><span>${t("No shared hooks yet.")}</span></div></div>` : null}
          ${view.hooks.length ? html`<${CatalogIsland} mount=${mountPolicyHooks} props=${{
            hooks: view.hooks,
            canEdit: view.owner,
            busy,
            removeLabel: t("Delete…"),
            onRemove: (index) => setRemovingHook(index),
          }} />` : null}
        </${Section}>
        ${view.owner ? html`<${AddHook} slug=${slug} hooks=${view.hooks} onSaved=${(hooks) => setView((current) => ({ ...current, hooks }))} />` : null}
      ` : null}
      ${view?.hooks[removingHook] ? html`
        <${ConfirmDialog} title=${t("Delete this hook?")} description=${view.hooks[removingHook].command} tone="danger" confirmLabel=${t("Delete")} data-confirm-hook-delete
          onClose=${() => setRemovingHook(null)}
          onConfirm=${() => { const index = removingHook; setRemovingHook(null); void run(`hook-${index}`, () => bridge.policies.saveHooks({ slug, hooks: view.hooks.filter((_, at) => at !== index) })); }} />
      ` : null}
    </div>
  `;
}

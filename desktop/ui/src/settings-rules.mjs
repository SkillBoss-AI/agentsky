import { html, useEffect, useLayoutEffect, useRef, useState } from "htm/preact/standalone";
import { mountRuleForm } from "/editors/settings.mjs";
import * as bridge from "./bridge.mjs";
import { Icon } from "./icons.mjs";
import { copyText } from "./notices.mjs";
import { CloudGate } from "./cloud-state.mjs";
import { RULE_POINTS, centsFromDollars, ruleActions, webhookHost } from "./settings-routine-model.mjs";
import { hookRuleMessage, renderRuleMessage } from "./web-rules-model.mjs";
import { t } from "./i18n.mjs";
import { ConfirmDialog, IconButton, SkeletonRows, StatePanel, Section, SettingRow, Switch } from "./parts.mjs";

const TOOLS = [["any", t("Any tool")], ["app", t("A connected app")], ["builtin", t("A built-in tool")]];
const NEW_WEBHOOK = "new";

function RuleEditor({ rule = null, webhooks, onClose, onWebhook, onSave }) {
  const usable = webhooks.filter((webhook) => webhook.status === "active");
  const [point, setPoint] = useState(rule?.point ?? "tool.call");
  const [action, setAction] = useState(rule?.action ?? "require_approval");
  const [tool, setTool] = useState(rule?.match?.connector_app ? "app" : rule?.match?.capability_id ? "builtin" : "any");
  const [toolName, setToolName] = useState(rule?.match?.connector_app ?? rule?.match?.capability_id ?? "");
  const [amount, setAmount] = useState(rule?.match?.amount ? (Number(rule.match.amount) / 100).toFixed(2) : "");
  const [webhook, setWebhook] = useState(rule?.webhook_id ?? usable[0]?.id ?? NEW_WEBHOOK);
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const actions = ruleActions(point);
  const chosen = actions.some((option) => option.value === action) ? action : actions[0].value;
  const cents = centsFromDollars(amount);
  const named = toolName.trim();
  const ready = (point !== "spend" || cents !== null) && (point !== "tool.call" || tool === "any" || named.length > 0) && (chosen !== "notify" || webhook !== NEW_WEBHOOK || url.trim().length > 0);
  const add = async () => {
    setBusy(true); setError(null);
    try {
      let webhookId = null;
      if (chosen === "notify") {
        if (webhook === NEW_WEBHOOK) {
          const made = await bridge.rules.addWebhook({ url: url.trim() }).catch(() => { throw new Error(t("Use a public https:// address.")); });
          onWebhook(made.webhook);
          setWebhook(made.webhook.id);
          webhookId = made.webhook.id;
        } else webhookId = webhook;
      }
      const match = point === "spend" ? { amount: cents } : point === "tool.call" && tool === "app" ? { connector_app: named.toLowerCase() } : point === "tool.call" && tool === "builtin" ? { capability_id: named } : {};
      await onSave({ ...(rule?.id ? { id: rule.id } : {}), point, match, action: chosen, webhook_id: webhookId, enabled: rule?.enabled ?? true });
    } catch (cause) {
      setError(cause.message || t("This rule could not be saved. Try again."));
    } finally { setBusy(false); }
  };
  return html`
    <h3 class="settings-heading">${rule ? t("Edit rule") : t("Add a rule")}</h3>
    <${Section} data-add-rule>
      <${RuleFields} values=${{ point, tool, toolName, amount, action: chosen, webhook, url }} busy=${busy}
        options=${{ points: RULE_POINTS, tools: TOOLS.map(([value, label]) => ({ value, label })), actions, webhooks: [...usable.map((candidate) => ({ value: candidate.id, label: webhookHost(candidate.url) })), { value: NEW_WEBHOOK, label: t("A new address") }] }}
        labels=${{ when: t("When"), whichTool: t("Which tool"), appName: t("App name"), toolId: t("Tool id"), amount: t("Amount in US dollars"), then: t("Then"), webhook: t("Webhook"), address: t("Address to notify") }}
        onChange=${(field, value) => { switch (field) {
          case "point": setPoint(value); break;
          case "action": setAction(value); break;
          case "tool": setTool(value); break;
          case "toolName": setToolName(value); break;
          case "amount": setAmount(value); break;
          case "webhook": setWebhook(value); break;
          case "url": setUrl(value); break;
        } }} />
    </${Section}>
    ${chosen === "model_review" ? html`<p class="wrap">${t("Before each use, a model compares it with what the person asked for in the task. Ordinary work goes ahead; anything it is unsure about is asked of the person whose task it is, with the reason. It never refuses on its own. Each check is a small model charge on the task.")}</p>` : null}
    ${error ? html`<${StatePanel} kind="error" inline>${error}</${StatePanel}>` : null}
    <div class="settings-row">
      <button type="button" class="ui-button" data-variant="default" data-size="sm" disabled=${busy || !ready} onClick=${add}>${busy ? t("Saving…") : rule ? t("Save rule") : t("Add rule")}</button>
      <button type="button" class="ui-button" data-variant="secondary" data-size="sm" disabled=${busy} onClick=${onClose}>${t("Cancel")}</button>
    </div>
  `;
}

function RuleFields(props) {
  const host = useRef(null);
  const mounted = useRef(null);
  useLayoutEffect(() => {
    mounted.current = mountRuleForm(host.current, props);
    return () => { mounted.current?.destroy(); mounted.current = null; };
  }, []);
  useLayoutEffect(() => { mounted.current?.update(props); });
  return html`<div style="display:contents" ref=${host}></div>`;
}

function RuleRow({ rule, index, count, webhooks, busy, onToggle, onEdit, onMove, onDelete }) {
  const webhook = webhooks.find((candidate) => candidate.id === rule.webhook_id);
  const more = async () => {
    const items = [
      { id: "edit", label: t("Edit") },
      index > 0 ? { id: "up", label: t("Move up") } : null,
      index < count - 1 ? { id: "down", label: t("Move down") } : null,
      { id: "delete", label: t("Delete"), danger: true },
    ].filter(Boolean);
    const chosen = await bridge.menu({ items });
    if (chosen === "edit") onEdit(index);
    else if (chosen === "up") onMove(index, -1);
    else if (chosen === "down") onMove(index, 1);
    else if (chosen === "delete") onDelete(index);
  };
  return html`
    <${SettingRow} data-rule=${rule.id} data-rule-enabled=${rule.enabled} title=${html`<span class="wrap">${renderRuleMessage(hookRuleMessage(rule, webhook ? webhookHost(webhook.url) : null), t)}</span>`}>
      <${Switch} label=${t("Rule on")} checked=${rule.enabled} disabled=${busy} onChange=${(enabled) => onToggle(index, enabled)} />
      <${IconButton} icon="lucide-ellipsis" label=${t("Actions for this rule")} tooltip=${t("More")} aria-haspopup="menu" data-row-menu disabled=${busy} onClick=${more} />
    </${SettingRow}>
  `;
}

/** The workspace's rules, for its owner: what happens when a task starts, an agent uses a tool, spending reaches an amount or a turn ends; every change is saved at once. */
export function Rules(props) {
  return html`<${CloudGate} feature="Rules"><${RulesContent} ...${props} /></${CloudGate}>`;
}

function RulesContent() {
  const [rules, setRules] = useState(null);
  const [webhooks, setWebhooks] = useState([]);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState(null);
  const [deleting, setDeleting] = useState(null);
  const [secret, setSecret] = useState(null);
  const [revision, reload] = useState(0);
  useEffect(() => {
    let live = true;
    setError(null);
    bridge.rules.read().then((list) => { if (live) { setRules(list.hook_rules); setWebhooks(list.webhooks ?? []); } }, (cause) => { if (live) setError(cause.message || t("Your rules could not be loaded.")); });
    return () => { live = false; };
  }, [revision]);
  const save = async (next) => {
    setBusy(true); setError(null);
    try { setRules((await bridge.rules.save({ rules: next })).hook_rules); return true; }
    catch (cause) { setError(cause.message || t("This rule could not be saved. Try again.")); return false; }
    finally { setBusy(false); }
  };
  const move = (index, by) => {
    const next = [...rules];
    const [rule] = next.splice(index, 1);
    next.splice(index + by, 0, rule);
    void save(next);
  };
  return html`
    <div class="settings-stack" data-rules>
      <div class="settings-row">
        <span class="toolbar-space"></span>
        <button type="button" class="ui-button" data-variant="secondary" data-size="sm" disabled=${!rules || busy || rules.length >= 20 || adding} onClick=${() => { setEditing(null); setAdding(true); }}><${Icon} name="plus" size=${12} /> ${t("Add rule")}</button>
      </div>
      ${error ? html`<${StatePanel} kind="error" inline action=${rules ? null : html`<button type="button" class="ui-button" data-variant="secondary" data-size="sm" onClick=${() => reload((value) => value + 1)}>${t("Try again")}</button>`}>${error}</${StatePanel}>` : null}
      ${!rules && !error ? html`<${SkeletonRows} rows=${3} label=${t("Loading…")} />` : null}
      ${rules?.length === 0 && !adding ? html`<${StatePanel} kind="empty" inline title=${t("No rules yet.")} />` : null}
      ${rules?.length ? html`
        <${Section}>
          ${rules.map((rule, index) => html`<${RuleRow} key=${rule.id ?? index} rule=${rule} index=${index} count=${rules.length} webhooks=${webhooks} busy=${busy}
            onToggle=${(at, enabled) => save(rules.map((other, position) => (position === at ? { ...other, enabled } : other)))}
            onEdit=${(at) => { setAdding(false); setEditing(at); }} onMove=${move} onDelete=${setDeleting} />`)}
        </${Section}>
      ` : null}
      ${secret?.secret ? html`
        <${Section} data-rule-secret><div class="setting setting-column">
          <p>${t("Signing secret for {host}. Shown only once.", { host: webhookHost(secret.url) })}</p>
          <code class="developer-snippet wrap">${secret.secret}</code>
          <div class="settings-inline"><button type="button" class="ui-button" data-variant="secondary" data-size="sm" onClick=${() => void copyText(secret.secret, { done: t("Secret copied") })}>${t("Copy")}</button><button type="button" class="ui-button" data-variant="secondary" data-size="sm" onClick=${() => setSecret(null)}>${t("Done")}</button></div>
        </div></${Section}>
      ` : null}
      ${adding && rules ? html`<${RuleEditor} webhooks=${webhooks}
        onClose=${() => setAdding(false)}
        onWebhook=${(webhook) => { setWebhooks((current) => [webhook, ...current]); setSecret(webhook); }}
        onSave=${async (rule) => { if (await save([...rules, rule])) setAdding(false); }} />` : null}
      ${editing !== null && rules?.[editing] ? html`<${RuleEditor} key=${`edit-${editing}`} rule=${rules[editing]} webhooks=${webhooks}
        onClose=${() => setEditing(null)}
        onWebhook=${(webhook) => { setWebhooks((current) => [webhook, ...current]); setSecret(webhook); }}
        onSave=${async (rule) => { if (await save(rules.map((other, at) => (at === editing ? rule : other)))) setEditing(null); }} />` : null}
      ${deleting !== null && rules?.[deleting] ? html`<${ConfirmDialog} title=${t("Delete this rule?")} description=${t("It stops applying at once.")} tone="danger" confirmLabel=${t("Delete rule")} busy=${busy}
        onConfirm=${async () => { const at = deleting; if (await save(rules.filter((_, position) => position !== at))) setDeleting(null); }} onClose=${() => setDeleting(null)} />` : null}
    </div>
  `;
}

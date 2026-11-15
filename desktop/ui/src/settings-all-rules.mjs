import { html, useEffect, useState } from "htm/preact/standalone";
import * as bridge from "./bridge.mjs";
import { SkeletonRows, StatePanel, Switch, Section } from "./parts.mjs";
import { t } from "./i18n.mjs";
import { RULE_SCOPE_LABELS, explainMessage, groupRules, renderRuleMessage, ruleMessage, ruleSwitchable } from "./web-rules-model.mjs";

/**
 * Every rule of every kind in one list (F30), as Settings › Rules shows it on agentsky.dev
 * (`ts/apps/agent-use/src/components/settings/AllRules.tsx`): grouped by kind, who each applies to, whether this
 * person may change it here, and a check of which rule decides a tool use. The words come from the shared rules model.
 * `without` names the kinds of rule the page already lists above it, which are not listed twice. A rule this person
 * cannot change keeps its switch, held.
 */
export function AllRules({ without = [] }) {
  const [list, setList] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(null);
  const [revision, reload] = useState(0);
  const [tool, setTool] = useState("");
  const [explained, setExplained] = useState(null);
  useEffect(() => {
    let live = true;
    bridge.rules.all().then((next) => { if (live) setList(next); }, (cause) => { if (live) setError(cause.message || t("Your rules could not be loaded.")); });
    return () => { live = false; };
  }, [revision]);
  const toggle = async (rule, enabled) => {
    setBusy(rule.id); setError(null);
    try { await bridge.rules.update({ id: rule.id, enabled }); reload((value) => value + 1); }
    catch (cause) { setError(cause.message || t("That could not be saved. Try again.")); }
    finally { setBusy(null); }
  };
  const check = async () => {
    if (!tool.trim()) return;
    setBusy("explain"); setError(null);
    try { setExplained(await bridge.rules.explain({ tool: tool.trim() })); }
    catch (cause) { setError(cause.message || t("That could not be checked. Try again.")); }
    finally { setBusy(null); }
  };
  const groups = list ? groupRules(list.rules).filter((group) => !without.includes(group.kind)) : [];
  return html`
    <section class="settings-stack" data-all-rules>
      <h3 class="settings-heading">${t("Every rule")}</h3>
      <p class="quiet">${t("All the rules that apply here, whoever set them and wherever they were set.")}</p>
      ${error ? html`<${StatePanel} kind="error" inline title=${error} />` : null}
      ${!list ? (error ? null : html`<${SkeletonRows} rows=${4} label=${t("Loading rules…")} />`)
        : list.rules.length === 0 ? html`<${StatePanel} kind="empty" title=${t("No rules yet.")} />`
        : groups.map((group) => html`
          <${Section} data-rule-group=${group.kind}>
            <div class="setting setting-column"><strong>${t(group.label)}</strong></div>
            ${group.rules.map((rule) => html`
              <div class="setting" data-rule=${rule.id}>
                <div class="setting-text">
                  <span class="wrap">${renderRuleMessage(ruleMessage(rule), t)}</span>
                  <span class="quiet">${t(RULE_SCOPE_LABELS[rule.scope.type])}${rule.editable ? "" : ` · ${t("Read-only here")}`}</span>
                </div>
                <${Switch} label=${t("Rule on")} checked=${rule.enabled} disabled=${busy !== null || !ruleSwitchable(rule)} onChange=${(enabled) => void toggle(rule, enabled)} />
              </div>`)}
          </${Section}>`)}
      <${Section} data-rule-explain>
        <div class="setting setting-column">
          <strong>${t("Which rule decides?")}</strong>
          <div class="settings-inline">
            <input class="ui-input" aria-label=${t("A tool or connected app")} placeholder=${t("A tool, such as Bash, or an app, such as slack")} value=${tool}
              onInput=${(event) => setTool(event.currentTarget.value)} onKeyDown=${(event) => { if (event.key === "Enter") void check(); }} />
            <button type="button" class="ui-button" data-variant="default" data-size="sm" disabled=${busy !== null || !tool.trim()} onClick=${check}>${busy === "explain" ? t("Checking…") : t("Check")}</button>
          </div>
          ${explained ? html`<p data-rule-explained data-verdict=${explained.verdict}>${renderRuleMessage(explainMessage(explained), t)}</p>` : null}
        </div>
      </${Section}>
    </section>
  `;
}

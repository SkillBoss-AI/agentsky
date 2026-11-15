// What an agent may do with a plugin and each of its tools without asking (S1): run, ask the person first, or not at
// all. The default follows the plugin's tier; a workspace owner or admin changes it on the plugin's details (a
// permission rule, `plugins:set-permission`). The same section as the web's plugin details.
import { html, useCallback, useEffect, useState } from "htm/preact/standalone";
import * as bridge from "./bridge.mjs";
import { t } from "./i18n.mjs";
import { Select } from "./parts.mjs";

/** The parts of a plugin an agent calls by name: its tools and its MCP servers' tools. */
export function callableParts(plugin) {
  return (plugin.parts ?? []).filter((part) => part.type === "tool" || part.type === "mcp").map((part) => part.name);
}

export const PERMISSION_LABEL = { allow: "Runs without asking", ask: "Asks you first", deny: "Off for agents" };

/// S1: what an agent may do with this plugin and each of its tools without asking: run, ask the person first, or not
/// at all. The default follows the plugin's tier; a workspace owner or admin changes it here (a permission rule).
export function PluginPermissions({ plugin }) {
  const tools = callableParts(plugin);
  const key = tools.join(",");
  const [rows, setRows] = useState(null);
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(null);
  const load = useCallback(() => bridge.plugins.permissions({ id: plugin.id, tools: key ? key.split(",") : [] }).then((answer) => { setRows(answer); setError(null); }, (cause) => setError(cause.message)), [plugin.id, key]);
  useEffect(() => { load(); }, [load]);
  const save = async (row, permission) => {
    setSaving(row.target);
    try { await bridge.plugins.setPermission({ target: row.target, permission, ruleId: row.source === "workspace" ? row.rule_id : null }); }
    catch (cause) { setError(cause.message); }
    finally { setSaving(null); load(); }
  };
  if (!rows && !error) return null;
  return html`
    <div class="plugin-gives" data-plugin-permissions>
      <h4>${t("What agents may do")}</h4>
      ${error ? html`<p class="quiet" role="alert">${t("What agents may do could not be read.")}</p>` : null}
      <ul class="plugin-parts">
        ${(rows?.permissions ?? []).map((row) => {
          const name = row.target === `plugin:${plugin.id}` ? t("Everything in this plugin") : row.target.slice(`plugin:${plugin.id}/`.length);
          return html`<li key=${row.target} data-plugin-permission=${row.target} data-permission=${row.permission}>
            <span>${name}${row.source === "default" ? html`<span class="quiet"> · ${t("default")}</span>` : null}</span>
            ${rows.can_edit && !row.locked && row.source !== "person"
              ? html`<${Select} aria-label=${t("What agents may do with {name}", { name })} value=${row.permission} disabled=${saving === row.target} onChange=${(event) => save(row, event.target.value)}>
                  ${["allow", "ask", "deny"].map((value) => html`<option key=${value} value=${value}>${t(PERMISSION_LABEL[value])}</option>`)}
                </${Select}>`
              : html`<span class="quiet">${t(PERMISSION_LABEL[row.permission])}</span>`}
          </li>`;
        })}
      </ul>
    </div>
  `;
}

// What this agent may do: the agent's own permissions over the workspace's, the same section as the web's agent page.
// The ones this agent sets are listed; the rest open on request. A looser one a member sets waits for a workspace owner
// or admin: its select shows what applies meanwhile, and its line names what was asked for.
import { html, useCallback, useEffect, useState } from "htm/preact/standalone";
import * as bridge from "./bridge.mjs";
import { t } from "./i18n.mjs";
import { Badge, Button, Notice, Select, SettingRow } from "./parts.mjs";
import { PERMISSION_LABEL } from "./plugin-permissions.mjs";
import { actionName, INHERIT, permissionGroups, permissionNote, selectedPermission } from "./agent-permissions-model.mjs";

/** The section's name on the agent page, in English; the page translates it. */
export const AGENT_PERMISSIONS_LABEL = "What this agent may do";

const CHOICES = [INHERIT, "allow", "ask", "deny"];

/** Whether this app's shell reads and writes an agent's own permissions; an older one does not, and the section stays out. */
export const agentPermissionsShown = () => typeof bridge.agents.permissions === "function" && typeof bridge.agents.setPermission === "function";

function noteText(note) {
  if (!note) return undefined;
  const permission = t(PERMISSION_LABEL[note.permission]);
  return note.kind === "requested" ? t("You asked for {permission}", { permission }) : permission;
}

/** The section's body: what applies to this agent, and a select per row for its own setting. */
export function AgentPermissions({ agentId }) {
  const [rows, setRows] = useState(null);
  const [failed, setFailed] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const [saving, setSaving] = useState(null);
  const [all, setAll] = useState(false);
  const load = useCallback(() => bridge.agents.permissions({ id: agentId }).then((answer) => { setRows(answer.permissions ?? []); setFailed(false); }, () => setFailed(true)), [agentId]);
  useEffect(() => { void load(); }, [load]);
  const save = async (row, value) => {
    setSaving(row.target);
    setSaveFailed(false);
    try { await bridge.agents.setPermission({ id: agentId, target: row.target, permission: value === INHERIT ? null : value }); }
    catch { setSaveFailed(true); }
    finally { setSaving(null); await load(); }
  };
  const { own, rest } = permissionGroups(rows);
  const line = (row) => {
    const name = t(actionName(row));
    const note = permissionNote(row);
    const waits = note?.kind === "requested";
    const title = waits ? html`${name} <${Badge} tone="warning" data-tooltip=${t("Waits for a workspace owner or admin")}>${t("Awaiting approval")}<//>` : name;
    return html`<${SettingRow} key=${row.target} title=${title} description=${noteText(note)}
      data-agent-permission=${row.target} data-permission=${row.permission} data-waits=${waits ? "" : undefined}>
      <${Select} aria-label=${t("What this agent may do with {name}", { name })} value=${selectedPermission(row)} disabled=${saving === row.target} onChange=${(event) => void save(row, event.target.value)}>
        ${CHOICES.map((value) => html`<option key=${value} value=${value}>${value === INHERIT ? t("Workspace setting") : t(PERMISSION_LABEL[value])}</option>`)}
      </${Select}>
    </${SettingRow}>`;
  };
  // The disclosure's body lays the rows out, so they are drawn straight into it; the toggle stays below the last row.
  return html`
      ${failed ? html`<p class="quiet" role="alert" data-agent-permissions>${t("What this agent may do could not be read.")}</p>` : null}
      ${!failed && rows ? html`
        <p class="agents-hint" data-agent-permissions>${own.length ? t("This agent's own settings. Everything else follows the workspace.") : t("This agent follows the workspace's settings.")}</p>
        ${own.map(line)}
        ${all ? rest.map(line) : null}
        ${rest.length ? html`<div><${Button} variant="ghost" size="sm" aria-expanded=${all ? "true" : "false"} data-agent-permissions-all onClick=${() => setAll((open) => !open)}>${all ? t("Hide the rest") : t("Set one for this agent")}</${Button}></div>` : null}
      ` : null}
      ${saveFailed ? html`<${Notice} tone="danger">${t("The setting could not be saved.")}<//>` : null}
  `;
}

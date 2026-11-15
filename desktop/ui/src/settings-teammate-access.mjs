import { t } from "./i18n.mjs";
import { html, useEffect, useRef, useState } from "htm/preact/standalone";
import * as bridge from "./bridge.mjs";
import { automationToolLabel } from "./settings-automation-access.mjs";
import { Spinner } from "./icons.mjs";
import { Button, StatePanel, Checkbox, Section, Select, SettingRow } from "./parts.mjs";

const TIERS = [["never", "Never"], ["ask", "Ask me each time"], ["allowed", "Allowed"]];
const DECISIONS = { allowed: "Allowed", denied: "Denied", no_answer: "No answer", removed: "Removed" };
const lines = (text) => [...new Set(text.split("\n").map((line) => line.trim()).filter(Boolean))];

/** The workspace a grant is kept under: the same slug-or-null the platform names a caller's workspace with. */
export function teammateWorkspace(workspace) {
  return workspace?.personal ? null : workspace?.slug ?? null;
}

/** Everyone else in the workspace with their tier; someone with no saved entry is at Never. */
export function teammateRows(view, access, selfId) {
  const workspace = teammateWorkspace(view?.workspace);
  const saved = new Map((access?.teammates ?? []).filter((entry) => entry.workspace === workspace).map((entry) => [entry.user_id, entry]));
  return (view?.members ?? []).filter((member) => member.user_id !== selfId).map((member) => {
    const entry = saved.get(member.user_id);
    return { userId: member.user_id, name: member.name || member.email, email: member.email, tier: entry?.tier ?? "never", scope: entry?.scope ?? { hostTools: [], folderRoots: [], browserOrigins: [] } };
  });
}

function TeammateScope({ row, offered, busy, onSave }) {
  const [tools, setTools] = useState(row.scope.hostTools ?? []);
  const [folders, setFolders] = useState((row.scope.folderRoots ?? []).join("\n"));
  const [sites, setSites] = useState((row.scope.browserOrigins ?? []).join("\n"));
  const scope = { hostTools: tools, folderRoots: lines(folders), browserOrigins: lines(sites) };
  const empty = !scope.hostTools.length && !scope.folderRoots.length && !scope.browserOrigins.length;
  return html`
    <${SettingRow} class="setting-column setting-nested" data-teammate-scope=${row.userId} title=${t("Folders")} description=${t("Full paths inside your approved folders, one per line")}>
      <textarea rows="2" aria-label=${t("Folders")} disabled=${busy} value=${folders} onInput=${(event) => setFolders(event.target.value)}></textarea>
    </${SettingRow}>
    <${SettingRow} class="setting-column setting-nested" title=${t("Sites")} description=${t("Exact http/https origins, one per line; their browser has none of your sign-ins")}>
      <textarea rows="2" aria-label=${t("Sites")} disabled=${busy} value=${sites} onInput=${(event) => setSites(event.target.value)}></textarea>
    </${SettingRow}>
    ${(offered?.hostTools ?? []).map((tool) => html`<div class="setting setting-nested" key=${tool}><div class="setting-text"><strong class="wrap">${t(automationToolLabel(tool))}</strong></div><${Checkbox} aria-label=${t(automationToolLabel(tool))} checked=${tools.includes(tool)} disabled=${busy} onChange=${(event) => setTools(event.target.checked ? [...new Set([...tools, tool])] : tools.filter((entry) => entry !== tool))} /></div>`)}
    <div class="setting setting-nested"><div class="setting-text"><span>${t("Never includes Google sign-in, passwords or keychain.")}</span></div><button type="button" class="ui-button" data-variant="secondary" data-size="sm" disabled=${busy || empty} onClick=${() => onSave(scope)}>${t("Save")}</button></div>
  `;
}

/** The owner's per-teammate choice for this Mac, and the record of what teammates did on it. Hidden until the platform has the feature on. */
export function TeammateAccess({ auth }) {
  const [access, setAccess] = useState(null);
  const [view, setView] = useState(null);
  const [editing, setEditing] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [lendings, setLendings] = useState(null);
  const live = useRef(true);
  const load = async () => {
    if (typeof bridge.thisMac.teammateAccess !== "function") return;
    setError(null);
    try {
      const next = await bridge.thisMac.teammateAccess();
      if (live.current) setAccess(next);
      if (next?.available === true) {
        const members = await bridge.members.list();
        if (live.current) setView(members);
        if (typeof bridge.thisMac.lendings === "function") {
          // Lending needs this Mac connected; when it is not, the lend buttons stay hidden instead of failing.
          const lent = await bridge.thisMac.lendings().catch(() => null);
          if (live.current) setLendings(lent);
        }
      }
    } catch (cause) { if (live.current) setError(cause.message || t("Teammate access could not be loaded.")); }
  };
  useEffect(() => { live.current = true; void load(); return () => { live.current = false; }; }, [auth?.generation]);
  const save = async (row, tier, scope) => {
    setBusy(true);
    setError(null);
    try {
      const next = await bridge.thisMac.configureTeammate({ user_id: row.userId, workspace: teammateWorkspace(view.workspace), name: row.name, tier, ...(scope ? { scope } : {}), expectedRevision: access.revision });
      if (live.current) { setAccess(next); setEditing(null); }
    } catch (cause) { if (live.current) setError(cause.message || t("Approval was not saved. Try again.")); }
    finally { if (live.current) setBusy(false); }
  };
  const lend = async (row, on) => {
    setBusy(true);
    setError(null);
    try {
      if (on) {
        const lending = await bridge.thisMac.lend({ teammateUserId: row.userId, teammateName: row.name, workspace: view.workspace.slug, workspaceName: view.workspace.name });
        if (live.current) setLendings([...(lendings ?? []).filter((entry) => entry.teammate_user_id !== row.userId), lending]);
      } else {
        await bridge.thisMac.endLending({ teammateUserId: row.userId });
        if (live.current) setLendings((lendings ?? []).filter((entry) => entry.teammate_user_id !== row.userId));
      }
    } catch (cause) {
      // Saying no in the confirmation is not an error.
      if (live.current && !/did not lend/i.test(cause.message ?? "")) setError(cause.message || t("This Mac could not be lent. Try again."));
    } finally { if (live.current) setBusy(false); }
  };
  if (access?.available !== true) return null;
  const rows = teammateRows(view, access, auth?.userId);
  const canLend = Array.isArray(lendings) && Boolean(view?.workspace?.slug) && !view?.workspace?.personal;
  const lentTo = (row) => (lendings ?? []).some((entry) => entry.teammate_user_id === row.userId);
  const choose = (row, tier) => {
    if (tier === "allowed") { setEditing(row.userId); return; }
    void save(row, tier);
  };
  return html`
    <${Section} data-teammate-access>
      <div class="setting"><div class="setting-text"><strong data-tooltip=${t("Their agents stay inside what you have approved for yourself. Changing a choice ends their running work.")}>${t("Teammates on this Mac")}</strong><span>${t("What each workspace member's agents can do here")}</span></div>${view ? null : html`<${Spinner} />`}</div>
      ${error ? html`<${StatePanel} kind="error" inline action=${html`<button type="button" class="ui-button" data-variant="secondary" data-size="sm" disabled=${busy} onClick=${load}>${t("Try again")}</button>`}>${t(error)}<//>` : null}
      ${view && !rows.length ? html`<p class="quiet">${t("No one else is in this workspace yet.")}</p>` : null}
      ${rows.map((row) => html`
        <div class="setting" key=${row.userId} data-teammate=${row.userId}>
          <div class="setting-text"><strong class="wrap">${row.name}</strong>${row.name === row.email ? null : html`<span class="wrap">${row.email}</span>`}</div>
          <${Select} class="ui-select" aria-label=${t("Access for {name}", { name: row.name })} value=${editing === row.userId ? "allowed" : row.tier} disabled=${busy} onChange=${(event) => choose(row, event.target.value)}>
            ${TIERS.map(([value, label]) => html`<option value=${value}>${t(label)}</option>`)}
          </${Select}>
          ${canLend ? html`<${Button} variant="secondary" size="sm" data-lend=${row.userId} disabled=${busy} onClick=${() => lend(row, !lentTo(row))}>${lentTo(row) ? t("End lending") : t("Lend for runs")}</${Button}>` : null}
        </div>
        ${editing === row.userId || row.tier === "allowed" ? html`<${TeammateScope} key=${`${row.userId}-scope`} row=${row} offered=${access.offered} busy=${busy} onSave=${(scope) => save(row, "allowed", scope)} />` : null}
      `)}
    </${Section}>
    <${Section} data-teammate-activity>
      <${SettingRow} title=${t("Teammate activity")} description=${t("Who did what on this Mac, and when")} />
      ${(access.activity ?? []).length ? null : html`<p class="quiet">${t("No teammate activity yet.")}</p>`}
      ${(access.activity ?? []).map((entry) => html`<div class="setting setting-nested" key=${`${entry.at}-${entry.tool}-${entry.target}`}><div class="setting-text"><strong class="wrap">${entry.teammate ?? entry.teammateId} · ${t(DECISIONS[entry.decision] ?? entry.decision)}</strong><span class="wrap">${[entry.tool, entry.target, entry.action].filter(Boolean).join(" · ")}</span><span>${new Date(entry.at).toLocaleString()}</span></div></div>`)}
    </${Section}>
  `;
}

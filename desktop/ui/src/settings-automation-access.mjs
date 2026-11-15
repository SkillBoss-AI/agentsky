import { t } from "./i18n.mjs";
import { useMacOnlyMode } from "./cloud-state.mjs";
import { html, useEffect, useRef, useState } from "htm/preact/standalone";
import { Button, ConfirmDialog, Switch, Tabs, StatePanel, Section, Select, SettingRow } from "./parts.mjs";
import * as bridge from "./bridge.mjs";
import { sameDraftOwner } from "./drafts.mjs";
import { Spinner } from "./icons.mjs";
import { PERMISSION_MODES } from "./permission-modes.mjs";

const KINDS = { folder: "Folders", browser: "Browser windows", screen: "Screen actions", host: "Host tools" };
const AUTHORITIES = {
  device_configuration: "Change device settings",
  recording_administration: "Manage recordings",
  speaker_administration: "Manage saved voices",
  data_sharing_administration: "Change data-sharing choices",
  wechat_key_administration: "Manage WeChat keys",
  native_navigation: "Open windows and pages",
  application_lifecycle: "Restart and update the app",
  screen_administration: "Manage screen and browser access",
  local_services_export: "Export local databases and services",
};
const fields = ["enabled", "workspaces", "reachKinds", "hostTools", "folderRoots", "browserOrigins", "deviceAuthorities"];
const scopeOf = (policy) => Object.fromEntries(fields.filter((field) => field !== "browserOrigins" || Array.isArray(policy[field])).map((field) => [field, policy[field]]));
const lines = (text) => [...new Set(text.split("\n").map((line) => line.trim()).filter(Boolean))];

export { PERMISSION_MODES };

/** Whether an approval names usable workspace and action scopes, without widening them. */
export function automationScopeReady(policy) {
  if (!policy?.workspaces?.length || !policy?.reachKinds?.length) return false;
  if (policy.reachKinds.includes("folder") && !policy.folderRoots?.length) return false;
  if (policy.reachKinds.includes("host") && !policy.hostTools?.length) return false;
  return true;
}

function sameAccount(a, b) {
  return Boolean(a && b && a.generation === b.generation && a.signedIn === b.signedIn && (!a.signedIn || sameDraftOwner(a, b)));
}

/** A readable action label for exact tool identifiers shown only in advanced settings. */
export function automationToolLabel(name) {
  let words = name.replace(/^device_/, "").split("_");
  if (["wechat", "reminders", "crm", "apps"].includes(words[0]) && ["list", "read", "get", "set", "configure", "create", "update", "delete", "forget", "import", "authorize", "stop", "start"].includes(words[1])) words = [words[1], words[0], ...words.slice(2)];
  const names = { wechat: "WeChat", crm: "CRM", mac: "Mac", api: "API", url: "URL", urls: "URLs", tts: "speech" };
  return words.map((word, index) => names[word] ?? (index === 0 ? word.charAt(0).toUpperCase() + word.slice(1) : word)).join(" ");
}

function useAutomationApproval(auth) {
  const cloudAvailable = useMacOnlyMode() === false;
  const [policy, setPolicy] = useState(null);
  const [draft, setDraft] = useState(null);
  const [spaces, setSpaces] = useState([]);
  const [rootsText, setRootsText] = useState("");
  const [sitesText, setSitesText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [saved, setSaved] = useState(false);
  const scope = useRef({ live: true, auth, context: null, accepted: null, request: 0 });
  scope.current.auth = auth;
  scope.current.cloudAvailable = cloudAvailable;
  const cloud = useRef(cloudAvailable);
  const current = (auth, request) => scope.current.live && scope.current.request === request && sameAccount(auth, scope.current.auth);
  const adopt = (next, auth) => { scope.current.accepted = auth; setPolicy(next); setDraft(scopeOf(next)); setRootsText(next.folderRoots.join("\n")); setSitesText((next.browserOrigins ?? []).join("\n")); };
  const loadSpaces = (auth, request) => {
    const attempt = scope.current.spacesRequest = (scope.current.spacesRequest ?? 0) + 1;
    const active = () => current(auth, request) && scope.current.cloudAvailable && scope.current.spacesRequest === attempt;
    if (scope.current.cloudAvailable) bridge.threads.workspaces().then((read) => {
      if (active()) setSpaces([{ slug: null, name: read.own?.name ?? t("Your workspace") }, ...(read.workspaces ?? [])]);
    }, (cause) => { if (active()) setError(cause.message || t("Workspaces could not be loaded. Reload approval and try again.")); });
  };
  const load = async () => {
    const auth = scope.current.auth;
    if (!scope.current.live || !auth) return;
    const request = ++scope.current.request;
    setBusy(true);
    setError(null);
    loadSpaces(auth, request);
    try {
      if (typeof bridge.thisMac.automationPolicy !== "function") throw new Error("Update AgentSky to configure unattended actions.");
      const next = await bridge.thisMac.automationPolicy();
      if (!next || !Array.isArray(next.folderRoots)) throw new Error(t("Automation approval could not be loaded."));
      if (current(auth, request)) adopt(next, auth);
    } catch (cause) { if (current(auth, request)) setError(cause.message || t("Automation approval could not be loaded.")); }
    finally { if (current(auth, request)) setBusy(false); }
  };
  useEffect(() => () => { scope.current.live = false; ++scope.current.request; scope.current.accepted = null; }, []);
  useEffect(() => {
    const changed = !sameAccount(scope.current.context, auth);
    scope.current.context = auth;
    if (!changed) return;
    ++scope.current.request;
    scope.current.accepted = null;
    setPolicy(null); setDraft(null); setSpaces([]); setRootsText(""); setSitesText(""); setError(null); setSaved(false);
    void load();
  }, [auth]);
  useEffect(() => {
    if (cloud.current === cloudAvailable) return;
    cloud.current = cloudAvailable;
    setSpaces([]);
    if (scope.current.auth) loadSpaces(scope.current.auth, scope.current.request);
  }, [cloudAvailable]);
  const edit = (patch) => { setDraft((value) => ({ ...value, ...patch })); setSaved(false); };
  const run = async (work) => {
    const auth = scope.current.auth;
    if (!scope.current.live || !sameAccount(scope.current.accepted, auth)) return;
    const request = ++scope.current.request;
    setBusy(true); setError(null); setSaved(false);
    try {
      const next = await work();
      if (current(auth, request)) { adopt(next, auth); setSaved(true); }
    } catch (cause) { if (current(auth, request)) setError(cause.message || t("Approval was not saved. Try again.")); }
    finally { if (current(auth, request)) setBusy(false); }
  };
  const visible = sameAccount(scope.current.accepted, auth);
  return { policy: visible ? policy : null, draft: visible ? draft : null, spaces: visible ? spaces : [], rootsText: visible ? rootsText : "", sitesText: visible ? sitesText : "", busy, error: visible ? error : policy === null ? error : null, saved: visible && saved, edit, setRootsText, setSitesText, load, run };
}

/** The trusted Settings editor for this machine's account-bound automation approval. */
export function AutomationAccess({ auth }) {
  const [revoking, setRevoking] = useState(false);
  const { policy, draft, spaces, rootsText, sitesText, busy, error, saved, edit, setRootsText, setSitesText, load, run } = useAutomationApproval(auth);
  const [open, setOpen] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  const toggle = (field, value, on) => edit({ [field]: on ? [...new Set([...draft[field], value])] : draft[field].filter((entry) => entry !== value) });
  const detailOf = (tool) => policy?.supportedHostToolDetails?.find((entry) => entry.name === tool);
  const toolLabel = automationToolLabel;
  const workspaceRows = [...new Map([...(draft?.workspaces ?? []).filter((slug) => slug !== "*").map((slug) => ({ slug, name: slug ?? t("Your workspace") })), ...spaces].map((space) => [space.slug, space])).values()];
  const available = policy?.identityReady === true && !busy;
  const valid = automationScopeReady(draft);
  return html`
    <${Section} data-automation-access>
      <div class="setting">
        <div class="setting-text"><strong>${t("Permission mode")}</strong>${policy ? html`<span class="wrap">${t(PERMISSION_MODES.find((entry) => entry.id === policy.mode)?.detail ?? "")}</span>` : error ? null : html`<span class="skeleton-bar" data-short role="status" aria-label=${t("Loading")} data-approval-loading></span>`}</div>
        <${Tabs} label=${t("Permission mode")} value=${policy?.mode} disabled=${!policy || busy} tabs=${PERMISSION_MODES.map((entry) => ({ id: entry.id, label: t(entry.label) }))} onChange=${(mode) => mode !== policy.mode && run(() => bridge.thisMac.configureAutomation({ mode, expectedRevision: policy.revision }))} />
      </div>
      <div class="setting"><div class="setting-text"><span class="wrap">${t("A teammate's agent, pairing another device and macOS's own permission dialogs still ask in every mode.")}</span></div></div>
      ${policy && policy.mode !== "bypass" ? html`<div class="setting">
        <div class="setting-text"><strong data-tooltip=${t("Agents use your approved scope without asking again. Existing app, plugin and macOS permissions still apply.")}>${t("Unattended actions")}</strong><span>${policy.enabled ? t("Approved scopes only") : t("Off")}</span></div>
        <${Button} variant="secondary" size="sm" aria-expanded=${open} onClick=${() => setOpen(!open)}>${open ? t("Done") : t("Change…")}</${Button}>
      </div>` : null}
    </${Section}>
    ${error ? html`<${StatePanel} kind="error" inline action=${html`<${Button} variant="secondary" size="sm" disabled=${busy} onClick=${load}>${t("Reload approval")}</${Button}>`}>${t(error)}</${StatePanel}>` : null}
    ${policy?.requiredAction ? html`<p class="quiet" role="status" data-required-action=${policy.requiredAction.kind}>${t(policy.requiredAction.message)} <${Button} variant="secondary" size="sm" disabled=${busy} onClick=${load}>${t("Reload approval")}</${Button}></p>` : null}
    ${open && draft && policy?.mode !== "bypass" ? html`
      <${Section} data-automation-scope>
        <${SettingRow} title=${t("Allow approved actions")} description=${valid ? t("Applies to the scope below") : t("Choose a workspace and usable action scope first")}><${Switch} label=${t("Allow approved actions")} checked=${draft.enabled} disabled=${!available || !valid} onChange=${(enabled) => edit({ enabled })} /></${SettingRow}>
        <${SettingRow} title=${t("All workspaces")} description=${t("Current and future workspaces you belong to")}><${Switch} label=${t("All workspaces")} checked=${draft.workspaces.includes("*")} disabled=${!available} onChange=${(on) => edit({ workspaces: on ? ["*"] : [] })} /></${SettingRow}>
        ${!draft.workspaces.includes("*") && workspaceRows.map((space) => html`<${SettingRow} key=${space.slug ?? "own"} title=${space.name} description=${t("Workspace")}><${Switch} label=${t("Approve workspace {workspace}", { workspace: space.name })} checked=${draft.workspaces.includes(space.slug)} disabled=${!available} onChange=${(on) => toggle("workspaces", space.slug, on)} /></${SettingRow}>`)}
        ${(policy.supportedReachKinds ?? []).map((kind) => html`<${SettingRow} key=${kind} title=${t(KINDS[kind] ?? kind)} description=${t("Action scope")}><${Switch} label=${t("Approve {scope}", { scope: t(KINDS[kind] ?? kind) })} checked=${draft.reachKinds.includes(kind)} disabled=${!available} onChange=${(on) => toggle("reachKinds", kind, on)} /></${SettingRow}>`)}
      </${Section}>
      <${Section}><${SettingRow} title=${t("Advanced")} description=${t("Folder boundaries, exact tools and administration")}><${Button} variant="secondary" size="sm" aria-expanded=${advanced} aria-controls="automation-advanced" onClick=${() => setAdvanced(!advanced)}>${advanced ? t("Done") : t("Change…")}</${Button}></${SettingRow}></${Section}>
      <div id="automation-advanced" hidden=${!advanced}>
      <${Section}>
        <${SettingRow} class="setting-column" title=${t("Folder boundaries")} description=${t("Full paths, one per line; first is the default")}><textarea rows="3" aria-label=${t("Approved folder roots")} disabled=${!available} value=${rootsText} onInput=${(event) => { setRootsText(event.target.value); edit({ folderRoots: lines(event.target.value) }); }}></textarea></${SettingRow}>
        <div class="setting setting-column"><div class="setting-text"><strong data-tooltip=${t("Approved sites can use your sign-ins. Site approval never grants local files.")}>${t("Browser sites")}</strong><span>${t("Exact http/https origins, one per line; includes local and private addresses")}</span></div><textarea rows="3" aria-label=${t("Approved browser origins")} disabled=${!available || !Array.isArray(policy.browserOrigins)} value=${sitesText} placeholder="https://example.com" onInput=${(event) => { setSitesText(event.target.value); edit({ browserOrigins: lines(event.target.value) }); }}></textarea></div>
        <${SettingRow} title=${t("Host tools")} description=${t("Only tools you select are approved")}><${Select} aria-label=${t("Add approved host tool")} value="" disabled=${!available} onChange=${(event) => { if (event.target.value) toggle("hostTools", event.target.value, true); }}><option value="">${t("Choose a tool…")}</option>${(policy.supportedHostTools ?? []).filter((tool) => !draft.hostTools.includes(tool)).map((tool) => html`<option key=${tool} value=${tool}>${t(toolLabel(tool))}</option>`)}</${Select}></${SettingRow}>
        ${draft.hostTools.map((tool) => html`<div class="setting setting-nested" key=${tool}><div class="setting-text"><strong class="wrap">${t(toolLabel(tool))}</strong><span class="wrap">${detailOf(tool)?.description ?? tool}</span>${detailOf(tool)?.description ? html`<span>${tool}</span>` : null}</div><${Button} variant="secondary" size="sm" disabled=${!available} onClick=${() => toggle("hostTools", tool, false)}>${t("Remove")}</${Button}></div>`)}
        ${(policy.supportedDeviceAuthorities ?? []).map((authority) => html`<${SettingRow} key=${authority} title=${t(AUTHORITIES[authority] ?? "Additional device administration")} description=${AUTHORITIES[authority] ? t("Also requires the matching host tool") : authority}><${Switch} label=${t(AUTHORITIES[authority] ?? "Additional device administration")} checked=${draft.deviceAuthorities.includes(authority)} disabled=${!available || !AUTHORITIES[authority] && !draft.deviceAuthorities.includes(authority)} onChange=${(on) => toggle("deviceAuthorities", authority, on)} /></${SettingRow}>`)}
      </${Section}>
      </div>
      <${Section}>
        <div class="setting"><div class="setting-text"><span>${saved ? t("Saved.") : t("Only the Mac owner can change this approval.")}</span></div><${Button} variant="secondary" size="sm" disabled=${!available || draft.enabled && !valid} onClick=${() => run(() => bridge.thisMac.configureAutomation({ ...draft, expectedRevision: policy.revision }))}>${busy ? html`<${Spinner} />` : t("Save approval")}</${Button}></div>
      </${Section}>
    ` : null}
    ${policy?.enabled && !policy.everything ? html`<p><${Button} variant="ghost" size="sm" disabled=${busy} onClick=${() => setRevoking(true)}>${t("Revoke unattended actions")}</${Button}></p>` : null}
    ${revoking ? html`<${ConfirmDialog} title=${t("Revoke unattended actions?")} description=${t("Agents stop acting on this Mac without you. You can turn this on again.")} confirmLabel=${t("Revoke")} tone="danger" busy=${busy} onClose=${() => setRevoking(false)} onConfirm=${() => { setRevoking(false); return run(() => bridge.thisMac.revokeAutomation({ expectedRevision: policy.revision })); }} />` : null}
  `;
}

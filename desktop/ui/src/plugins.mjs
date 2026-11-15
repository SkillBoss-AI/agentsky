import { html, useCallback, useEffect, useRef, useState } from "htm/preact/standalone";
import * as bridge from "./bridge.mjs";
import { thisMacPlugins } from "./this-mac-plugins.mjs";
import { Icon, Spinner } from "./icons.mjs";
import { AccountShareChoice, Logo, useAccountSharing, useConnectors } from "./connectors.mjs";
import { connectApp } from "./connect-app.mjs";
import { ConnectStatusLine, PluginList, PluginMark, priceText } from "./plugin-list.mjs";
import { ChatAppConnect, ChatAppDetails } from "./channels.mjs";
import { BrowserLogins } from "./browser-logins.mjs";
import { BrowserImportSettings } from "./browser-import.mjs";
import { PluginPermissions } from "./plugin-permissions.mjs";
import { ADD_CUSTOM_COPY, PREINSTALLED_COPY, preinstalledSwitch, CONNECT_SLOW_MS, EDIT_CUSTOM_COPY, MEETING_AUTO_JOIN_COPY, meetingRecorderOpen, meetingRecorderState, PROVIDER_NOT_REVOKED_COPY, USE_IN_AGENTS_COPY, useInAgents, PLUGIN_PART_LABEL, PRODUCT_CHAT_TITLE, PLUGIN_USES, PLUGINS_COPY, customCheckNotice, customPluginBody, matchesPlugin, byUse, parsePluginId, partsNeedingYou, pluginSetups, withoutSetups, pluginControl, pluginAccounts, pluginAccountRows, pluginAccountState, pluginAccountDate, pluginAccountLabel, pluginSavedConnectionTitle, pluginAccountIdentities, pluginAccountIdentityState, pluginAccountIdentityPurpose, pluginAccountToReconnect, pluginVerb, priceLine, productChatPart, removeCustomCopy, USED_BY_COPY, usedByLine, withoutListedChats, partSwitchId, listsBrowserLogins, agentGifts, catalogText, PLUGIN_TABS, pluginTab } from "./web-plugins.mjs";
import { copyText, notify } from "./notices.mjs";
import { showMenu } from "./menu.mjs";
import { BackButton, Button, ConfirmDialog, Dialog, Field, IconButton, Notice, PageFrame, SetupStep, SkeletonRows, Switch, Tabs, StatePanel, Section, Select } from "./parts.mjs";
import { openPage, registerPage, usePageShown } from "./pages.mjs";
import { MacPermissions } from "./mac-permissions.mjs";
import { PluginVersions } from "./plugin-versions.mjs";
import { SkillsSection } from "./library-skills.mjs";
import { CloudGate } from "./cloud-state.mjs";
import { WechatDetails } from "./settings-wechat.mjs";
import { SavedVoices } from "./saved-voices.mjs";
import { CHAT_APPS } from "./web-logos.mjs";
import { PLUGIN_CONNECTOR_NOTES } from "./web-app-copy.mjs";
import { pluginFaq, pluginLine, pluginState, pluginSteps } from "./plugins-model.mjs";
import { t } from "./i18n.mjs";
import { useFresh } from "./settings-workspace.mjs";
import { currentWorkspace, onWorkspaceChanged } from "./thread-actions.mjs";
import { StatusBar } from "./status-bar.mjs";

const CHAT_APP_MARKS = Object.fromEntries(CHAT_APPS.map((entry) => [entry.id, { name: entry.name, bundled: entry.src }]));
const MARKS = { ...CHAT_APP_MARKS, google_calendar: { name: PLUGIN_CONNECTOR_NOTES.google_calendar, platform: "/connector-logos/google_calendar.webp" }, microsoft_outlook_calendar: { name: PLUGIN_CONNECTOR_NOTES.microsoft_outlook_calendar, platform: "/connector-logos/microsoft_outlook_calendar.webp" }, recall: { name: "Recall.ai" } };
const OPENS_LABEL = { plugins: "Connect chat apps", settings: "Open Settings" };

/** A plugin's name in the interface language. */
const nameOf = (status) => t(status.name);

function usePluginStatus() {
  const read = useCallback(() => bridge.plugins.status(), []);
  const { value: list, error, refresh, setError } = useFresh(read);
  useEffect(() => {
    const stops = ["meeting-notes:event", "wechat:changed", "thisMac:changed"].map((event) => bridge.on(event, (payload) => {
      if (payload?.type !== "transcript") void refresh();
    }));
    return () => stops.forEach((stop) => stop?.());
  }, [refresh]);
  usePageShown(refresh);
  return { list, error, refresh, setError };
}

function AppMark({ slug }) {
  const mark = MARKS[slug] ?? { name: slug };
  if (mark.bundled) return html`<span class="connector-logo has-mark" aria-hidden="true"><img src=${mark.bundled} alt="" /></span>`;
  return html`<${Logo} name=${mark.name} slug=${slug} src=${mark.platform ?? null} />`;
}

function AppMarks({ apps }) {
  if (!apps.length) return null;
  return html`<span class="plugin-marks" aria-label=${t("Uses {value}", { value: apps.map((slug) => MARKS[slug]?.name ?? slug).join(", ") })}>
    ${apps.map((slug) => html`<span key=${slug} data-tooltip=${MARKS[slug]?.name ?? slug}><${AppMark} slug=${slug} /></span>`)}
  </span>`;
}

function StepControl({ step }) {
  if (step.connect) return html`<button type="button" class="ui-button" data-variant="secondary" data-size="sm" onClick=${() => bridge.app.openExternal({ url: step.connect })}>${t("Connect")}</button>`;
  if (step.allow) return html`<button type="button" class="ui-button" data-variant="secondary" data-size="sm" data-plugin-allow=${step.allow} onClick=${() => step.onAllow(step.allow)}>${t("Allow…")}</button>`;
  return null;
}

function PluginStep({ step, index, onAllow }) {
  return html`<${SetupStep} key=${step.id} index=${index} done=${step.done} title=${step.title} meta=${step.note} tooltip=${step.tooltip} optional=${step.optional}
    data-plugin-requirement=${step.id} data-state=${step.state}>
    <${AppMarks} apps=${step.apps} />
    <${StepControl} step=${{ ...step, onAllow }} />
  </${SetupStep}>`;
}

// The WeChat reader's own steps (Full Disk Access, keys, chats) stand in for its two `check` requirements.
const OWN_STEPS = { wechat: new Set(["wechat-accounts", "wechat-allowlist"]) };

/** The detail page's head controls: the plugin's state in a word, then its switch (and the page where it is set up in
 *  full, when it has one), or, built in, only that page. */
function PluginHeadActions({ status, busy, onFlip }) {
  const state = pluginState(status);
  return html`
    ${status.builtIn ? null : html`<span class=${`plugin-state ${status.ready ? "is-ready" : status.enabled ? "is-pending" : ""}`} data-plugin-state>${state}</span>`}
    ${status.builtIn
      ? (status.opens ? html`<button type="button" class="ui-button" data-variant="secondary" data-size="sm" onClick=${() => openPage(status.opens.page, status.opens.payload ?? null)}>${OPENS_LABEL[status.opens.page] ?? t("Open")}</button>` : null)
      : html`${status.opens ? html`<${Button} variant="ghost" size="sm" data-plugin-opens onClick=${() => openPage(status.opens.page, status.opens.payload ?? null)}>${OPENS_LABEL[status.opens.page] ?? t("Open")}</${Button}>` : null}<${Switch} label=${nameOf(status)} checked=${status.enabled === true} disabled=${busy} onChange=${onFlip} />`}
  `;
}

function MeetingAutoJoin() {
  const [view, setView] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  useEffect(() => {
    let current = true;
    bridge.meetingAutoJoin.read().then((answer) => { if (current) setView(answer); }, () => { if (current) setError(MEETING_AUTO_JOIN_COPY.failed); });
    return () => { current = false; };
  }, []);
  const act = async (work) => {
    setSaving(true);
    setError(null);
    try { setView(await work()); }
    catch (cause) { setError(cause?.code === "calendar_not_connected" ? MEETING_AUTO_JOIN_COPY.connect : MEETING_AUTO_JOIN_COPY.failed); }
    finally { setSaving(false); }
  };
  const cancel = (id) => act(async () => { await bridge.meetingAutoJoin.cancel({ id }); return bridge.meetingAutoJoin.read(); });
  return html`
    <h3 class="settings-heading">${t(MEETING_AUTO_JOIN_COPY.title)}</h3>
    <${Section} data-meeting-auto-join=${view?.enabled ? "on" : "off"}>
      <div class="setting">
        <div class="setting-text"><strong>${t(MEETING_AUTO_JOIN_COPY.label)}</strong><span class="wrap">${t(MEETING_AUTO_JOIN_COPY.what)} ${t(MEETING_AUTO_JOIN_COPY.told)} ${t(MEETING_AUTO_JOIN_COPY.where)}</span></div>
        <${Switch} label=${t(MEETING_AUTO_JOIN_COPY.label)} checked=${view?.enabled === true} disabled=${!view || view.available === false || saving} onChange=${(enabled) => act(() => bridge.meetingAutoJoin.set({ enabled }))} />
      </div>
      ${view?.last_error ? html`<div class="setting"><div class="setting-text"><strong>${t(MEETING_AUTO_JOIN_COPY.calendarFailed)}</strong><span class="wrap">${view.last_error}</span></div></div>` : null}
      ${view?.enabled && !view.bookings.length ? html`<div class="setting"><div class="setting-text"><span class="wrap">${t(MEETING_AUTO_JOIN_COPY.none)}</span></div></div>` : null}
      ${(view?.bookings ?? []).map((row) => html`
        <div class="setting" key=${row.id} data-meeting-recorder=${row.state}>
          <div class="setting-text"><strong>${row.title ?? t(MEETING_AUTO_JOIN_COPY.recorders)}</strong><span class="wrap">${new Date(row.start).toLocaleString()} · ${t(meetingRecorderState(row))}${row.reason ? ` · ${row.reason}` : ""}</span></div>
          ${meetingRecorderOpen(row) ? html`<${Button} variant="secondary" size="sm" disabled=${saving} onClick=${() => cancel(row.id)}>${t(MEETING_AUTO_JOIN_COPY.cancel)}<//>` : null}
        </div>`)}
    </${Section}>
    ${error ? html`<${StatePanel} kind="error" inline>${t(error)}</${StatePanel}>` : null}`;
}

function PluginDetail({ status, busy, onWorkspace, onChanged, workspaceName }) {
  const [granting, setGranting] = useState(null);
  const [followUpError, setFollowUpError] = useState(null);
  const [notesSaving, setNotesSaving] = useState(false);
  const [crmWorkspaces, setCrmWorkspaces] = useState([]);
  const [crmSaving, setCrmSaving] = useState(false);
  useEffect(() => {
    if (status.id !== "crm") return;
    let current = true;
    bridge.threads.workspaces().then((answer) => { if (current) setCrmWorkspaces(answer?.workspaces ?? []); }, () => {});
    return () => { current = false; };
  }, [status.id]);
  const own = OWN_STEPS[status.id] ?? new Set();
  const steps = pluginSteps(status).filter((step) => !own.has(step.id));
  const wechat = status.id === "wechat";
  const meetings = status.id === "meetings" && status.enabled;
  const faq = pluginFaq(status);
  const renderStep = (step, index) => html`<${PluginStep} key=${step.id} step=${step} index=${index} onAllow=${setGranting} />`;
  return html`
    <div class="settings-stack plugin-detail" data-plugin=${status.id} data-plugin-ready=${status.ready === true}>
      ${meetings && status.problem ? html`
        <${StatusBar} placement="composer" role="status" data-meeting-notes-problem label=${status.problem.message} />` : null}
      ${wechat
        ? html`<${WechatDetails} workspaceName=${workspaceName} onChanged=${onChanged} requirements=${status.requirements ?? []} steps=${steps} renderStep=${renderStep} />`
        : steps.length ? html`
          <h3 class="settings-heading">${t(status.builtIn ? "Uses" : "Set up")}</h3>
          <${Section} data-plugin-steps>${steps.map((step, i) => renderStep(step, i + 1))}</${Section}>` : null}
      ${status.id === "crm" ? html`
        <h3 class="settings-heading">${t("Meetings")}</h3>
        <${Section}>
          <div class="setting" data-crm-meeting-workspace>
            <div class="setting-text"><strong data-tooltip=${t("Approved business notes use this CRM. Chats keep their workspace.")}>${t("Workspace for meeting CRM")}</strong></div>
            <${Select} aria-label=${t("Workspace for meeting CRM")} value=${status.meetingWorkspace ?? ""} disabled=${busy || crmSaving}
              onChange=${async (event) => {
                setFollowUpError(null);
                setCrmSaving(true);
                try { await bridge.plugins.set({ id: "crm", meetingWorkspace: event.target.value || null }); onChanged(); }
                catch { setFollowUpError("The meeting CRM workspace could not be saved. Check its connection and try again."); }
                finally { setCrmSaving(false); }
              }}>
              <option value="">${t("Current workspace")}</option>
              ${status.meetingWorkspace && !crmWorkspaces.some((workspace) => workspace.slug === status.meetingWorkspace) ? html`<option value=${status.meetingWorkspace}>${t("{meetingWorkspace} (unavailable)", { meetingWorkspace: status.meetingWorkspace })}</option>` : null}
              ${crmWorkspaces.map((workspace) => html`<option key=${workspace.slug} value=${workspace.slug}>${workspace.name}</option>`)}
            </${Select}>
          </div>
        </${Section}>
        ${followUpError ? html`<${StatePanel} kind="error" inline>${followUpError}</${StatePanel}>` : null}` : null}
      ${meetings ? html`
        <h3 class="settings-heading" data-tooltip=${t("Summaries use an online model when cloud is on. Recordings and voiceprints stay on this Mac.")}>${t("Notes")}</h3>
        <${Section}>
          <div class="setting" data-meeting-notes-language>
            <div class="setting-text"><strong data-tooltip=${status.autoLanguage ? t("Chinese, English, Cantonese, Japanese and Korean, on this Mac.") : null}>${t("Live transcription")}</strong>
              <span>${status.autoLanguage ? t("Automatic language") : html`<${Button} variant="link" size="sm" onClick=${() => openPage("settings", { section: "voice" })}>${t("Download SenseVoice in Settings › This Mac › Voice")}</${Button}>`}</span></div>
          </div>
          <div class="setting">
            <div class="setting-text"><strong data-tooltip=${t("Prepares your action items and writes results back to the meeting document. The agent may use an online model.")}>${t("Agent follow-up")}</strong></div>
            <${Select} aria-label=${t("Meeting follow-up agent")} value=${status.agent ?? "off"} disabled=${busy || notesSaving} onChange=${async (event) => {
              setFollowUpError(null);
              setNotesSaving(true);
              try { await bridge.meetingNotes.set({ agent: event.target.value === "off" ? null : event.target.value }); onChanged(); }
              catch { setFollowUpError("The follow-up setting could not be saved. Try again."); }
              finally { setNotesSaving(false); }
            }}>
              <option value="off">${t("Off")}</option><option value="codex">${t("Codex on this Mac")}</option><option value="claude_code">${t("Claude Code on this Mac")}</option>
            </${Select}>
          </div>
          <div class="setting" data-meeting-notes-keep>
            <div class="setting-text"><strong data-tooltip=${t("A recording is deleted once its call is transcribed, or after 30 days. Notes are kept.")}>${t("Keep recordings")}</strong></div>
            <${Select} aria-label=${t("Keep call recordings")} value=${status.keep ?? "transcribed"} disabled=${busy || notesSaving} onChange=${async (event) => {
              const keep = event.target.value;
              setFollowUpError(null);
              setNotesSaving(true);
              try { await bridge.meetingNotes.set({ keep }); onChanged(); }
              catch { setFollowUpError("The recording retention setting could not be saved. Try again."); }
              finally { setNotesSaving(false); }
            }}>
              <option value="transcribed">${t("Until transcribed")}</option><option value="30d">${t("30 days")}</option>
            </${Select}>
          </div>
        </${Section}>
        ${followUpError ? html`<${StatePanel} kind="error" inline>${followUpError}</${StatePanel}>` : null}` : null}
      ${status.id === "meetings" ? html`<${MeetingAutoJoin} />` : null}
      ${status.id === "meetings" ? html`<${SavedVoices} />` : null}
      ${status.id === "browser" ? html`<div data-plugin-browser-logins><${BrowserImportSettings} /><${BrowserLogins} /></div>` : null}
      ${status.workspace?.enabled !== null && status.workspace?.enabled !== undefined ? html`
        <h3 class="settings-heading">${t("Workspace")}</h3>
        <${Section}>
          <div class="setting" data-plugin-workspace=${status.workspace.enabled === false ? "off" : "on"}>
            <div class="setting-text"><strong data-tooltip=${t("A workspace rule turns it on or off for every member. Only the owner can change it.")}>${status.workspace.enabled === false ? t("Off for every member") : t("On for every member")}</strong></div>
            <${Switch} label=${t("On for every member")} checked=${status.workspace.enabled !== false} disabled=${busy} onChange=${(on) => onWorkspace(on)} />
          </div>
        </${Section}>` : null}
      ${faq.length ? html`
        <h3 class="settings-heading">${t("Questions")}</h3>
        <${Section} data-plugin-faq>
          ${faq.map((item) => html`
            <div class="setting" key=${item.q}>
              <div class="setting-text"><strong>${item.q}</strong><span class="wrap">${item.a}</span></div>
            </div>`)}
        </${Section}>` : null}
      ${granting ? html`<${MacPermissions} focus=${granting} start onClose=${() => { setGranting(null); onChanged?.(); }} />` : null}
    </div>
  `;
}

function EditCustomDialog({ plugin, onClose, onSaved }) {
  const [name, setName] = useState(plugin.name);
  const [note, setNote] = useState(plugin.mcp?.note ?? "");
  const [token, setToken] = useState("");
  const [agent, setAgent] = useState("");
  const [agents, setAgents] = useState(null);
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState(false);
  const [error, setError] = useState(null);
  useEffect(() => {
    const using = new Set(plugin.gives.map((gift) => gift.ref));
    bridge.agents.list().then((list) => setAgents((list ?? []).filter((row) => !using.has(row.id)).map((row) => ({ id: row.id, name: row.name }))), () => setAgents([]));
  }, [plugin.gives]);
  const send = async (skipCheck) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    setRefused(false);
    try {
      const changes = { ...(name.trim() && name.trim() !== plugin.name ? { name: name.trim() } : {}), ...(note.trim() !== (plugin.mcp?.note ?? "") ? { note: note.trim() || null } : {}), ...(token.trim() ? { token: token.trim() } : {}) };
      const answer = Object.keys(changes).length ? await bridge.plugins.update({ id: plugin.id, body: { ...changes, ...(skipCheck ? { skip_check: true } : {}) } }) : null;
      if (agent) await bridge.plugins.add({ id: plugin.id, body: { agent_id: agent } });
      notify(customCheckNotice(answer?.check) ? t(customCheckNotice(answer.check)) : t(EDIT_CUSTOM_COPY.saved, { name: name.trim() || plugin.name }));
      onSaved();
    } catch (cause) {
      setRefused(cause.code === "mcp_token_rejected" || /refused this token/.test(cause.message ?? ""));
      setError(cause.message || t("This plugin could not be changed. Try again."));
      setBusy(false);
    }
  };
  return html`
    <${Dialog} title=${t(EDIT_CUSTOM_COPY.title, { name: plugin.name })} dismissible=${!busy} onClose=${onClose} data-plugin-edit-custom>
      <form class="form plugin-custom-form" onSubmit=${(event) => { event.preventDefault(); void send(false); }}>
        ${error ? html`<${Notice} tone="danger">${error}<//>` : null}
        ${plugin.mcp ? html`<div class="field"><span>${t(EDIT_CUSTOM_COPY.address)}</span><small class="ui-dialog-description" data-plugin-edit-custom-url>${plugin.mcp.url}</small></div>` : null}
        <label class="field"><span>${t(EDIT_CUSTOM_COPY.name)}</span><input type="text" maxlength="64" required autofocus value=${name} disabled=${busy} data-plugin-edit-custom-name onInput=${(event) => setName(event.target.value)} /></label>
        <label class="field"><span>${t(EDIT_CUSTOM_COPY.note)}</span><input type="text" maxlength="500" placeholder=${t(EDIT_CUSTOM_COPY.notePlaceholder)} value=${note} disabled=${busy} data-plugin-edit-custom-note onInput=${(event) => setNote(event.target.value)} /></label>
        <label class="field"><span>${t(EDIT_CUSTOM_COPY.token)}</span><input type="password" autocomplete="off" placeholder=${t(plugin.mcp?.has_token ? EDIT_CUSTOM_COPY.tokenSaved : EDIT_CUSTOM_COPY.tokenNone)} value=${token} disabled=${busy} data-plugin-edit-custom-token onInput=${(event) => { setToken(event.target.value); setRefused(false); }} /></label>
        ${agents?.length ? html`<label class="field"><span>${t(EDIT_CUSTOM_COPY.agent)}</span>
          <${Select} value=${agent} disabled=${busy} onChange=${(event) => setAgent(event.target.value)}>
            <option value="">${t(EDIT_CUSTOM_COPY.noAgent)}</option>
            ${agents.map((row) => html`<option key=${row.id} value=${row.id}>${row.name}</option>`)}
          </${Select}></label>` : null}
        <div class="sheet-buttons">
          <button type="button" class="ui-button" data-variant="secondary" data-size="sm" onClick=${onClose}>${t("Cancel")}</button>
          ${refused ? html`<button type="button" class="ui-button" data-variant="secondary" data-size="sm" disabled=${busy} data-plugin-edit-custom-anyway onClick=${() => void send(true)}>${t(EDIT_CUSTOM_COPY.saveAnyway)}</button>` : null}
          <button type="submit" class="ui-button" data-variant="default" data-size="sm" disabled=${busy} data-plugin-edit-custom-submit>${t(EDIT_CUSTOM_COPY.save)}</button>
        </div>
      </form>
    <//>`;
}

function AddCustomDialog({ onClose, onAdded }) {
  const [address, setAddress] = useState("");
  const [name, setName] = useState("");
  const [note, setNote] = useState("");
  const [token, setToken] = useState("");
  const [agent, setAgent] = useState("");
  const [agents, setAgents] = useState(null);
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState(false);
  const [error, setError] = useState(null);
  const body = customPluginBody(address);
  const mcp = Boolean(body?.mcp_url);
  useEffect(() => {
    if (!mcp || agents !== null) return;
    bridge.agents.list().then((list) => {
      const rows = (list ?? []).map((row) => ({ id: row.id, name: row.name }));
      setAgents(rows);
      setAgent((current) => current || rows[0]?.id || "");
    }, () => setAgents([]));
  }, [mcp, agents]);
  const send = async (skipCheck) => {
    if (busy) return;
    if (!body) { setError(t(ADD_CUSTOM_COPY.invalid)); return; }
    if (mcp && !token.trim() && !agent) { setError(t(agents?.length === 0 ? ADD_CUSTOM_COPY.needsFirstAgent : ADD_CUSTOM_COPY.needsAgent)); return; }
    setBusy(true);
    setError(null);
    setRefused(false);
    try {
      const answer = await bridge.plugins.create({ body: mcp ? { ...body, ...(name.trim() ? { name: name.trim() } : {}), ...(note.trim() ? { note: note.trim() } : {}), ...(token.trim() ? { token: token.trim() } : {}), ...(agent ? { agent_id: agent } : {}), ...(skipCheck ? { skip_check: true } : {}) } : body });
      notify(t((answer?.status === "needs_you" ? answer.next?.steps?.[0] : null) ?? customCheckNotice(answer?.result?.check) ?? "Plugin added"));
      onAdded();
    } catch (cause) {
      setRefused(cause.code === "mcp_token_rejected" || /refused this token/.test(cause.message ?? ""));
      setError(cause.message || t("This plugin could not be added. Try again."));
      setBusy(false);
    }
  };
  const save = (event) => { event.preventDefault(); void send(false); };
  return html`
    <${Dialog} title=${t(ADD_CUSTOM_COPY.title)} dismissible=${!busy} onClose=${onClose} data-plugin-add-custom>
      <form class="form plugin-custom-form" onSubmit=${save}>
        ${error ? html`<${Notice} tone="danger">${error}<//>` : null}
        <label class="field"><span>${t(ADD_CUSTOM_COPY.field)}</span>
          <input type="text" aria-label=${t(ADD_CUSTOM_COPY.field)} maxlength="2000" required autofocus spellcheck="false" value=${address} disabled=${busy}
            placeholder=${ADD_CUSTOM_COPY.placeholder} data-plugin-add-custom-address onInput=${(event) => { setAddress(event.target.value); setError(null); }} /></label>
        ${mcp ? html`
          <label class="field"><span>${t(ADD_CUSTOM_COPY.name)}</span><input type="text" maxlength="64" placeholder=${t(ADD_CUSTOM_COPY.namePlaceholder)} value=${name} disabled=${busy} data-plugin-add-custom-name onInput=${(event) => setName(event.target.value)} /></label>
          <label class="field"><span>${t(ADD_CUSTOM_COPY.note)}</span><input type="text" maxlength="500" placeholder=${t(ADD_CUSTOM_COPY.notePlaceholder)} value=${note} disabled=${busy} data-plugin-add-custom-note onInput=${(event) => setNote(event.target.value)} /></label>
          <label class="field"><span>${t(ADD_CUSTOM_COPY.token)}</span><input type="password" autocomplete="off" placeholder=${t(ADD_CUSTOM_COPY.tokenPlaceholder)} value=${token} disabled=${busy} data-plugin-add-custom-token onInput=${(event) => { setToken(event.target.value); setRefused(false); }} /></label>
          ${agents?.length ? html`<label class="field"><span>${t(ADD_CUSTOM_COPY.agent)}</span>
            <${Select} value=${agent} disabled=${busy} onChange=${(event) => setAgent(event.target.value)}>
              ${agents.map((row) => html`<option key=${row.id} value=${row.id}>${row.name}</option>`)}
            </${Select}></label>` : null}` : null}
        <div class="sheet-buttons">
          <button type="button" class="ui-button" data-variant="secondary" data-size="sm" onClick=${onClose}>${t("Cancel")}</button>
          ${refused ? html`<button type="button" class="ui-button" data-variant="secondary" data-size="sm" disabled=${busy} data-plugin-add-custom-anyway onClick=${() => void send(true)}>${t(ADD_CUSTOM_COPY.saveAnyway)}</button>` : null}
          <button type="submit" class="ui-button" data-variant="default" data-size="sm" disabled=${busy || !address.trim()} data-plugin-add-custom-submit>${busy ? t("Adding…") : t("Add")}</button>
        </div>
      </form>
    <//>
  `;
}

function useCurrentWorkspace() {
  const [workspace, setWorkspace] = useState(null);
  useEffect(() => {
    Promise.all([bridge.threads.workspaces(), bridge.settings.workspaceSlug()]).then(([list, { slug }]) => {
      setWorkspace((slug ? list?.workspaces?.find((entry) => entry.slug === slug) : list?.own) ?? null);
    }).catch(() => {});
  }, []);
  return workspace;
}

function useWorkspaceName() {
  return useCurrentWorkspace()?.name ?? null;
}

function PluginsPage({ payload }) {
  const state = usePluginStatus();
  const { list, error, refresh, setError } = state;
  const workspaceName = useWorkspaceName();
  const [open, setOpen] = useState(payload?.id ?? null);
  const [busy, setBusy] = useState(null);
  const [adding, setAdding] = useState(false);
  const [added, setAdded] = useState(0);
  const [query, setQuery] = useState("");
  const skillsAsked = payload?.tab === "skills" || payload?.use === "skills";
  const [tab, setTab] = useState(skillsAsked ? "skills" : "public");
  const consumedBring = useRef(null);
  const bring = payload?.bring === true && consumedBring.current !== payload;
  useEffect(() => { if (payload?.tab === "skills" || payload?.use === "skills") setTab("skills"); }, [payload]);
  useEffect(() => { if (payload?.id) setOpen(payload.id); }, [payload?.id]);
  useEffect(() => { if (payload?.use) setOpen(null); }, [payload]);
  const flip = async (id, enabled) => {
    setBusy(id);
    try { setError(null); await bridge.plugins.set({ id, enabled }); await refresh(); } catch (cause) { setError(cause.message); } finally { setBusy(null); }
  };
  const flipWorkspace = async (id, enabled) => {
    setBusy(id);
    try { setError(null); await bridge.plugins.workspaceSet({ id, enabled }); await refresh(); } catch (cause) { setError(cause.message); } finally { setBusy(null); }
  };
  const shown = list?.find((status) => status.id === open) ?? null;
  if (shown) {
    return html`
      <${PageFrame} name="plugin" title=${nameOf(shown)} back=${{ label: t("All plugins"), onClick: () => setOpen(null) }}
        subtitle=${shown.tagline ? html`<span data-tooltip=${shown.summary ? t(shown.summary) : null}>${t(shown.tagline)}</span>` : null}
        actions=${html`<${PluginHeadActions} status=${shown} busy=${busy === shown.id} onFlip=${(enabled) => flip(shown.id, enabled)} />`}>
        ${error ? html`<${StatePanel} kind="error" inline action=${html`<button type="button" class="ui-button" data-variant="secondary" data-size="sm" onClick=${refresh}>${t("Try again")}</button>`}>${error}</${StatePanel}>` : null}
        <${PluginDetail} key=${shown.id} status=${shown} busy=${busy === shown.id} workspaceName=${workspaceName}
          onWorkspace=${(enabled) => flipWorkspace(shown.id, enabled)} onChanged=${refresh} />
      </${PageFrame}>
    `;
  }
  const actions = tab === "skills" ? null : html`
    <label class="plugins-search" data-market-search>
      <${Icon} name="lucide-search" size=${16} />
      <input type="search" value=${query} placeholder=${t(PLUGINS_COPY.search)} aria-label=${t(PLUGINS_COPY.search)}
        onInput=${(event) => setQuery(event.target.value)} onKeyDown=${(event) => { if (event.key === "Escape") setQuery(""); }} />
    </label>
    <${IconButton} icon="lucide-refresh-cw" label=${t("Refresh")} size="icon" data-plugins-refresh onClick=${() => setAdded((count) => count + 1)} />
    <button type="button" class="ui-button plugins-add" data-variant="default" data-size="sm" data-plugin-add-custom-open onClick=${() => setAdding(true)}>${t("Add")}</button>
  `;
  return html`
    <${PageFrame} name="plugins" title=${tab === "skills" ? t("Skills") : t("Plugins")} actions=${actions}>
      <${Tabs} class="plugins-tabs" label=${t("Plugins")} value=${tab} onChange=${setTab} tabs=${PLUGIN_TABS.map((entry) => ({ ...entry, label: t(entry.label), attrs: { "data-plugins-tab": entry.id } }))} />
      ${tab === "skills" ? cloudSkills(html`<${SkillsSection} bring=${bring} onBringHandled=${() => { consumedBring.current = payload; }} />`)
        : html`<${PluginHub} busy=${busy} onFlip=${flip} onOpen=${setOpen} initial=${payload?.plugin ?? null} initialUse=${payload?.use === "skills" ? null : payload?.use ?? null} revision=${added} query=${query} tab=${tab} />`}
      ${adding ? html`<${AddCustomDialog} onClose=${() => setAdding(false)} onAdded=${() => { setAdding(false); setAdded((count) => count + 1); }} />` : null}
    </${PageFrame}>
  `;
}

const cloudSkills = (content) => html`<${CloudGate} feature="skills">${content}</${CloudGate}>`;


const SUGGESTED = 6;

function useCatalog(view, query, use) {
  const [workspace, setWorkspace] = useState(currentWorkspace());
  const [account, setAccount] = useState(0);
  const owner = JSON.stringify([workspace, account, view]);
  const needle = query.trim();
  const key = JSON.stringify([owner, needle, use]);
  const empty = { key, data: null, next: null, gaps: [], error: null, loadingMore: false, refreshing: true };
  const [state, setState] = useState(empty);
  const kept = useRef({ owner, data: null });
  const request = useRef(0);
  const refreshing = useRef(false);
  const scope = useRef(key);
  if (kept.current.owner !== owner) kept.current = { owner, data: null };
  if (scope.current !== key) { scope.current = key; request.current++; }
  const fallback = () => ({ ...empty, data: kept.current.data === null ? null : byUse(kept.current.data, use).filter(plugin => matchesPlugin(plugin, needle)) });
  const read = useCallback((cursor = null) => bridge.plugins.catalog({ view, q: needle, use, cursor }), [owner, view, needle, use]);
  const load = useCallback(() => {
    const attempt = ++request.current;
    refreshing.current = true;
    setState((current) => ({ ...(current.key === key ? current : fallback()), error: null, loadingMore: false, refreshing: true }));
    read().then((answer) => {
      if (attempt !== request.current) return;
      const data = (answer.data ?? []);
      if (!needle && !use) kept.current = { owner, data };
      refreshing.current = false;
      setState({ key, data, next: answer.next_cursor ?? null, gaps: answer.unavailable ?? [], error: null, loadingMore: false, refreshing: false });
    }, (cause) => {
      if (attempt !== request.current) return;
      refreshing.current = false;
      setState((current) => ({ ...(current.key === key ? current : fallback()), error: cause.message, refreshing: false }));
    });
    return () => { if (attempt === request.current) request.current++; };
  }, [read]);
  useEffect(() => {
    const wait = setTimeout(load, needle ? 200 : 0);
    return () => { clearTimeout(wait); request.current++; refreshing.current = false; };
  }, [load]);
  useEffect(() => () => { request.current++; }, []);
  useEffect(() => bridge.onRefreshed(["plugins"], () => { load(); }), [load]);
  useEffect(() => {
    const changed = () => { request.current++; setAccount(value => value + 1); };
    const stopAccount = bridge.on("auth:changed", changed);
    const stopWorkspace = onWorkspaceChanged(value => { request.current++; setWorkspace(value); });
    return () => { stopAccount(); stopWorkspace(); };
  }, []);
  usePageShown(() => { load(); });
  const more = async () => {
    if (refreshing.current || state.key !== key || !state.next || state.loadingMore) return;
    const attempt = request.current;
    setState((current) => ({ ...current, loadingMore: true }));
    try {
      const answer = await read(state.next);
      if (attempt === request.current) setState((current) => {
        const data = [...(current.data ?? []), ...(answer.data ?? [])];
        if (!needle && !use) kept.current = { owner, data };
        return { ...current, data, next: answer.next_cursor ?? null, loadingMore: false };
      });
    } catch (cause) {
      if (attempt === request.current) setState((current) => ({ ...current, error: cause.message, loadingMore: false }));
    }
  };
  return { ...(state.key === key ? state : fallback()), reload: load, more };
}

const chatApp = (key) => CHAT_APPS.find((entry) => entry.id === key) ?? null;

function UsedBy({ usedBy, compact = false }) {
  const line = usedByLine(usedBy);
  if (compact) return html`<p class="plugin-account-used-by quiet" data-plugin-used-by=${usedBy.all ? "all" : String(usedBy.agents.length)}>${t("Available to")}: ${line ? t(line === USED_BY_COPY.none ? "None" : line) : usedBy.agents.map((agent, index) => html`<span key=${agent.id} data-used-by-agent=${agent.id}>${index ? ", " : ""}${agent.name}</span>`)}</p>`;
  return html`
    <div class="plugin-gives" data-plugin-used-by=${usedBy.all ? "all" : String(usedBy.agents.length)}>
      <h4>${t(USED_BY_COPY.title)}</h4>
      ${line ? html`<p class="quiet">${t(line)}</p>` : html`<ul>${usedBy.agents.map((agent) => html`<li key=${agent.id} data-used-by-agent=${agent.id}>${agent.name}</li>`)}</ul>`}
    </div>
  `;
}

/** A part's own workspace switch: a tool group on a card (or on another plugin's card) is added or removed by its id. */
function PartSwitch({ part, pluginId, onChanged }) {
  const [busy, setBusy] = useState(false);
  const on = part.status !== "available";
  const toggle = async (next) => {
    setBusy(true);
    try { await (next ? bridge.plugins.add({ id: pluginId }) : bridge.plugins.remove({ id: pluginId })); onChanged(); }
    catch (cause) { notify(cause.message || t("This plugin could not be changed. Try again."), { tone: "warning" }); }
    finally { setBusy(false); }
  };
  return html`<${Switch} label=${`${part.name}: ${t(on ? "On" : "Off")}`} checked=${on} disabled=${busy} data-plugin-part-switch=${pluginId} onChange=${toggle} />`;
}

/** What a plugin is made of, the parts waiting on the person first; a tool group's part carries its own switch. */
function PluginParts({ plugin, onChanged = () => {} }) {
  const parts = plugin.parts ?? [];
  if (!parts.length) return null;
  const waiting = partsNeedingYou(plugin);
  const ordered = [...waiting, ...parts.filter((part) => !waiting.includes(part))];
  return html`
    <div class="plugin-gives" data-plugin-parts>
      <h4>${t("What's inside")}</h4>
      <ul class="plugin-parts">
        ${ordered.map((part) => html`<li key=${`${part.type}:${part.ref}`} data-plugin-part=${part.type} data-part-status=${part.status}>
          <span>${part.name}</span>
          <span class="quiet">${t(PLUGIN_PART_LABEL[part.type] ?? part.type)}${part.status === "needs_you" ? html` · <span class="plugin-needs-you">${t("Needs you")}</span>` : part.status === "paused" ? ` · ${t("Paused")}` : part.status === "available" ? ` · ${t("Not added")}` : ""}</span>
          ${partSwitchId(plugin, part) ? html`<${PartSwitch} part=${part} pluginId=${partSwitchId(plugin, part)} onChanged=${onChanged} />` : null}
        </li>`)}
      </ul>
    </div>
  `;
}

/** One plugin's details as a dialog: what it does and gives, who uses it, its parts, its accounts, and its one
 *  action (`onAdd`, or `onRemove` after a confirmation). Plugins › Skills opens a skill pack's here too. */
function AccountKeys({ plugin, account }) {
  const [view, setView] = useState(null);
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const load = useCallback(() => { setError(null); return bridge.plugins.keys().then(setView, cause => setError(cause.message)); }, []);
  useEffect(() => { void load(); }, [load]);
  const save = async (allow) => {
    if (!view?.workspace) { setError(t("The selected workspace could not be confirmed. Try again.")); return; }
    if (!key) return;
    setBusy(true); setError(null);
    try {
      await (allow ? bridge.plugins.share : bridge.plugins.unshare)({ id: account.plugin_id ?? plugin.id, workspace: view.workspace, apiKey: key, connectionId: account.ref });
      notify(t(allow ? "That API key can use {name}" : "That API key can no longer use {name}", { name: account.name }));
    } catch (cause) { setError(cause.message); }
    finally { setBusy(false); }
  };
  return html`<div class="plugin-account-keys" data-plugin-account-keys=${account.ref}>
    <p class="quiet plugin-account-context">${pluginAccountLabel(account, pluginAccountRows(plugin))}</p>
    ${error || (view && !view.workspace) ? html`<${StatePanel} kind="error" inline action=${html`<${Button} variant="ghost" size="sm" onClick=${load}>${t("Try again")}</${Button}>`}>${error || t("The selected workspace could not be confirmed. Try again.")}</${StatePanel}>` : null}
    ${!view && !error ? html`<${SkeletonRows} rows=${2} label=${t("Loading…")} />` : view?.keys.length === 0 ? html`<${StatePanel} kind="empty" inline title=${t("No API keys")} />` : view ? html`
      <${Field} label=${t("API key")}><${Select} class="ui-select" aria-label=${t("API key")} value=${key} disabled=${busy} onChange=${event => setKey(event.target.value)}>
        <option value="">${t("Choose an API key")}</option>${view.keys.map(entry => html`<option key=${entry.id} value=${entry.id}>${entry.name}</option>`)}
      </${Select}></${Field}>
      <div class="plugin-account-actions"><${Button} variant="secondary" size="sm" disabled=${!key || !view.workspace || busy} onClick=${() => save(true)}>${t("Allow this key")}</${Button}><${Button} variant="ghost" size="sm" disabled=${!key || !view.workspace || busy} onClick=${() => save(false)}>${t("Stop sharing")}</${Button}></div>
    ` : null}
  </div>`;
}

function AccountPurpose({ pluginId, account, value, onChange, onSaved }) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const save = async () => {
    setSaving(true); setError(null);
    try { await bridge.plugins.setPurpose({ id: account.plugin_id ?? pluginId, connectionId: account.ref, whenToUse: value.trim() || null }); onSaved(); }
    catch (cause) { setError(cause.message || t("This plugin could not be changed. Try again.")); }
    finally { setSaving(false); }
  };
  return html`<div class="plugin-account-purpose" data-plugin-purpose=${account.ref}>
    <${Field} label=${html`<span class="sr-only">${t("When to use")}</span>`}><input class="ui-input" value=${value} maxlength=${500} disabled=${saving || !bridge.plugins.setPurpose} placeholder=${t("Use for work tasks")} onInput=${event => onChange(event.target.value)} /></${Field}>
    <${Button} variant="secondary" size="sm" disabled=${saving || !bridge.plugins.setPurpose} onClick=${save}>${t("Save")}</${Button}>
    ${error ? html`<${StatePanel} kind="error" inline>${error}</${StatePanel}>` : null}
  </div>`;
}

/** "Use in other agents", as on the web: one button per platform, each copying the `sky plugins export` command that
 *  writes the platform's own package pointed at AgentSky's MCP endpoint with the person's key. */
function UseInAgents({ plugin }) {
  const targets = useInAgents(plugin);
  if (!targets.length) return null;
  return html`<section class="plugin-flat-section" data-plugin-use-in><h3>${t(USE_IN_AGENTS_COPY.title)}</h3>
    <div class="plugin-use-in">${targets.map(entry => html`<${Button} key=${entry.target} variant="secondary" size="sm" data-tooltip=${entry.command} data-plugin-use-in-target=${entry.target} onClick=${() => void copyText(entry.command, { done: t(USE_IN_AGENTS_COPY.copied) })}>${t(entry.label)}</${Button}>`)}</div>
    <p class="quiet">${t(USE_IN_AGENTS_COPY.note)}</p></section>`;
}

/** The Mac halves a plugin's card lists as parts (the Web browser's "On this Mac"), each switched on this Mac's own page. */
const macHalves = (plugin) => parsePluginId(plugin.id)?.source === "mac" ? [] : (plugin.parts ?? []).filter((part) => part.type === "mac" && parsePluginId(part.plugin_id ?? "")?.source === "mac");

export function PluginDetails({ plugin, apps, busy, connect = null, onCancelConnect = () => {}, onRetryConnect = () => {}, onAdd, onRemove, onChanged = () => {}, onOpenMac, onClose }) {
  const [detail, setDetail] = useState(null);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState(null);
  const [keyAccount, setKeyAccount] = useState(null);
  const [purposeAccount, setPurposeAccount] = useState(null);
  const [purposeDrafts, setPurposeDrafts] = useState({});
  const [purposeRound, setPurposeRound] = useState(0);
  const [identityKey, setIdentityKey] = useState(null);
  const [removing, setRemoving] = useState(null);
  const [editingCustom, setEditingCustom] = useState(false);
  const returnToAccount = useRef(null);
  const parsed = parsePluginId(plugin.id);
  useEffect(() => {
    let current = true;
    bridge.plugins.detail({ id: plugin.id }).then(value => { if (current) setDetail(value); }, () => { if (current) setDetail(plugin); });
    return () => { current = false; };
  }, [plugin.id, apps.connections, busy, purposeRound]);
  useEffect(() => {
    if (keyAccount || purposeAccount || (identityKey && !returnToAccount.current)) {
      const frame = requestAnimationFrame(() => document.querySelector("[data-back]")?.focus());
      return () => cancelAnimationFrame(frame);
    }
    if (removing || !returnToAccount.current) return;
    const id = returnToAccount.current;
    const frame = requestAnimationFrame(() => {
      const row = [...document.querySelectorAll("[data-plugin-account]")].find(node => node.dataset.pluginAccount === id);
      const trigger = [...document.querySelectorAll("[data-plugin-identity-open]")].find(node => node.dataset.pluginIdentityOpen === id);
      (row?.querySelector('button[aria-haspopup="menu"]') ?? trigger ?? document.querySelector("[data-back]"))?.focus();
      returnToAccount.current = null;
    });
    return () => cancelAnimationFrame(frame);
  }, [keyAccount, purposeAccount, removing, identityKey]);
  const shown = detail ?? plugin;
  const accounts = parsed?.source === "app" ? pluginAccounts(shown) : [];
  const accountRows = parsed?.source === "app" ? pluginAccountRows(shown) : [];
  const identities = pluginAccountIdentities(shown);
  const identity = identities.find(group => group.key === identityKey);
  const managingAccounts = accountRows.length > 0;
  const sharing = useAccountSharing({ pluginId: shown.id, workspace: useCurrentWorkspace()?.slug ?? null, enabled: parsed?.source === "app" && managingAccounts });
  const listed = withoutListedChats({ gives: shown.gives ?? [], parts: shown.parts ?? [] });
  const gifts = agentGifts({ id: shown.id, description: shown.description ?? "", gives: shown.gives ?? [], parts: shown.parts ?? [] });
  const verb = pluginVerb(shown);
  const control = pluginControl(shown, "workspace");
  const chatGroup = productChatPart({ id: shown.id, parts: shown.parts ?? [] });
  const chatPart = chatGroup ? { ...chatGroup.parts[0], plugin_id: chatGroup.plugin_id } : null;
  const app = parsed?.source === "chat" ? chatApp(parsed.key) : chatGroup ? chatApp(chatGroup.platform) : null;
  const pairsHere = app && parsed?.source !== "chat";
  const chatsChanged = () => { setPurposeRound(value => value + 1); onChanged(); };
  const chatRows = app ?? (parsed?.source === "chat" ? { id: parsed.key } : chatGroup ? { id: chatGroup.platform } : null);
  const anotherChat = app?.another ?? "Connect another chat";
  const working = busy === plugin.id;
  const addAccount = async (account = null) => {
    setError(null);
    try {
      const result = await onAdd(shown, account?.ref, account?.plugin_id);
      if (result?.kind === "failed") setError(result.message);
    } catch (cause) { setError(cause.message || t("This plugin could not be changed. Try again.")); }
  };
  const accountMenu = async (event, account) => {
    returnToAccount.current = account.ref;
    await showMenu({ anchor: event.currentTarget.getBoundingClientRect(), align: "end", label: `${t("More actions")}: ${pluginAccountLabel(account, accountRows)}`, rows: [
      { label: t("When to use"), glyph: html`<${Icon} name="pencil" size=${16} />`, action: () => setPurposeAccount(account) },
      { label: t("API keys"), glyph: html`<${Icon} name="lucide-key-round" size=${16} />`, action: () => setKeyAccount(account) },
      { label: t("Disconnect"), glyph: html`<${Icon} name="lucide-log-out" size=${16} />`, danger: true, action: () => { setRemoving(account); setError(null); } },
    ] });
  };
  if (removing) return html`<${ConfirmDialog} title=${`${t("Disconnect")} ${removing.name}?`} description=${pluginAccountDate(removing, accountRows)} cancelAutoFocus=${true} confirmLabel=${t("Disconnect")} tone="danger" busy=${working} error=${error}
    onClose=${() => { setRemoving(null); setError(null); }} onConfirm=${async () => { if (await onRemove(shown, { connectionId: removing.ref })) setRemoving(null); else setError(t("This plugin could not be removed. Try again.")); }} />`;
  if (editingCustom) return html`<${EditCustomDialog} plugin=${shown} onClose=${() => setEditingCustom(false)} onSaved=${() => { setEditingCustom(false); setPurposeRound(value => value + 1); }} />`;
  if (confirming) return html`<${ConfirmDialog} title=${`${t(verb.remove)} ${shown.name}?`} description=${parsed?.source === "mcp" ? removeCustomCopy(shown, t) : t("Every agent stops using it. You can add it again from Discover.")} confirmLabel=${t(verb.remove)} tone="danger"
    busy=${working} error=${error} onClose=${() => { setConfirming(false); setError(null); }} onConfirm=${async () => { if (await onRemove(shown)) onClose(); else setError(t("This plugin could not be removed. Try again.")); }} />`;
  const backHeading = (title, onBack) => html`<span class="plugin-dialog-heading"><${BackButton} label=${t("Back")} onClick=${onBack} /><span>${title}</span></span>`;
  if (keyAccount) return html`<${Dialog} title=${backHeading(t("API keys"), () => setKeyAccount(null))} aria-label=${t("API keys")} onClose=${onClose}><${AccountKeys} plugin=${shown} account=${keyAccount} /></${Dialog}>`;
  if (purposeAccount) return html`<${Dialog} title=${backHeading(t("When to use"), () => setPurposeAccount(null))} aria-label=${t("When to use")} onClose=${onClose} class="plugin-account-dialog plugin-account-manager"><p class="quiet plugin-account-context">${pluginAccountLabel(purposeAccount, accountRows)}</p><${AccountPurpose} pluginId=${shown.id} account=${purposeAccount} value=${purposeDrafts[purposeAccount.ref] ?? purposeAccount.when_to_use ?? ""} onChange=${value => setPurposeDrafts(current => ({ ...current, [purposeAccount.ref]: value }))} onSaved=${() => setPurposeRound(value => value + 1)} /></${Dialog}>`;
  const action = parsed?.source === "mac" ? html`<${Button} onClick=${() => { onClose(); onOpenMac(parsed.key); }}>${t(shown.status === "available" ? verb.add : "Settings")}</${Button}>`
    : parsed?.source === "mcp" ? html`<${Button} variant="secondary" disabled=${working} data-plugin-action="remove" onClick=${() => setConfirming(true)}>${t(verb.remove)}</${Button}><${Button} disabled=${working} data-plugin-action="edit" onClick=${() => setEditingCustom(true)}>${t(EDIT_CUSTOM_COPY.action)}</${Button}>`
    : parsed?.source === "browser" || managingAccounts || control.kind === "switch" || (parsed?.source === "plugin" && control.kind === "finish" && !control.url) || (parsed?.source === "chat" && !app && control.kind === "remove") ? null
    : app && !pairsHere ? html`<${ChatAppConnect} app=${app} label=${shown.status === "available" ? verb.add : anotherChat} onConnected=${onClose} />`
    : control.kind === "finish" || control.kind === "add" || parsed?.source === "app" ? html`<${Button} disabled=${working} onClick=${() => addAccount()}>${t(control.kind === "remove" ? "Connect" : control.label)}</${Button}>`
    : html`<${Button} variant="secondary" disabled=${working} onClick=${() => setConfirming(true)}>${t(control.label)}</${Button}>`;
  if (identity) {
    return html`<${Dialog} title=${backHeading(identity.name, () => { returnToAccount.current = identity.key; setIdentityKey(null); })} aria-label=${identity.name} onClose=${onClose} class="plugin-account-dialog plugin-account-manager">
      <section data-plugin-saved-connections><h3>${t("Saved connections")}</h3><ul class="plugin-account-list">${identity.accounts.map(account => html`<li key=${account.ref} class="plugin-account-row" data-plugin-account=${account.ref}>
        <span class="plugin-account-identity"><span class="plugin-account-name">${t(pluginSavedConnectionTitle(account, identity.accounts))}</span><span class="plugin-account-meta quiet">${t(pluginAccountState(account))}${account.when_to_use ? html` · ${account.when_to_use}` : null}</span></span>
        ${account.owned ? html`<span class="plugin-account-actions">${account.status === "needs_you" ? html`<${Button} variant="secondary" size="sm" disabled=${working} data-plugin-reconnect=${account.ref} onClick=${() => addAccount(account)}>${t("Reconnect")}</${Button}>` : null}<${IconButton} icon="lucide-ellipsis" label=${`${t("More actions")}: ${pluginAccountLabel(account, identity.accounts)}`} aria-haspopup="menu" disabled=${working} onClick=${event => accountMenu(event, account)} /></span>` : null}

      </li>`)}</ul></section>
      ${detail?.used_by ? html`<${UsedBy} compact usedBy=${detail.used_by} />` : null}
      ${gifts.length ? html`<section class="plugin-flat-section"><h3>${t("Agents get")}</h3><ul>${gifts.map(gift => html`<li key=${gift.ref}>${gift.name}</li>`)}</ul></section>` : null}
      <${PluginParts} plugin=${{ ...shown, parts: listed.parts.filter(part => !accountRows.includes(part)) }} onChanged=${chatsChanged} />
      ${chatRows ? html`<${ChatAppDetails} app=${chatRows} parts=${shown.parts} onChanged=${chatsChanged} />` : null}
      ${pairsHere ? html`<${ChatAppConnect} app=${app} label=${anotherChat} />` : null}
      ${error ? html`<${StatePanel} kind="error" inline>${error}</${StatePanel}>` : null}
    </${Dialog}>`;
  }
  const heading = html`<span class="plugin-dialog-heading"><${PluginMark} plugin=${shown} /><span><span>${shown.name}</span>${managingAccounts ? null : html`<span class="plugin-dialog-provider">${priceText(shown)}</span>`}</span></span>`;
  return html`<${PageFrame} name="detail" title=${heading} back=${{ label: t("All plugins"), onClick: onClose }} actions=${action}><div class=${managingAccounts ? "plugin-account-dialog plugin-account-manager" : "plugin-account-dialog"}>
    ${managingAccounts ? html`<section data-plugin-identities><ul class="plugin-account-list" aria-label=${t("Accounts")}>${identities.map(group => { const repair = pluginAccountToReconnect(group); return html`<li key=${group.key} class="plugin-account-row" data-plugin-identity=${group.key}>
      <span class="plugin-account-identity"><span class="plugin-account-name">${group.name}</span><span class="plugin-account-meta plugin-account-summary quiet">${!pluginAccountIdentityPurpose(group) || pluginAccountIdentityState(group) === "Needs you" ? html`<span class="plugin-account-state" data-plugin-identity-state>${t(pluginAccountIdentityState(group))}</span>` : null}${pluginAccountIdentityPurpose(group) ? html`<span class="plugin-purpose-summary" data-plugin-purpose-summary title=${pluginAccountIdentityPurpose(group)}>${pluginAccountIdentityPurpose(group)}</span>` : null}</span></span>
      <span class="plugin-account-actions">${repair ? html`<${Button} variant="secondary" size="sm" disabled=${working} data-plugin-identity-reconnect=${repair.ref} onClick=${() => addAccount(repair)}>${t("Reconnect")}</${Button}>` : html`<${AccountShareChoice} identity=${group} sharing=${sharing} disabled=${working} />`}<${IconButton} icon="lucide-ellipsis" label=${`${t("More actions")}: ${group.name}`} data-plugin-identity-open=${group.key} disabled=${working} onClick=${() => { returnToAccount.current = null; setIdentityKey(group.key); }} /></span>
    </li>`; })}</ul>${sharing.failed ? html`<p class="quiet" role="alert">${t("Who can use each account could not be loaded.")} <${Button} variant="ghost" size="sm" onClick=${sharing.retry}>${t("Try again")}</${Button}></p>` : null}<${Button} variant="ghost" size="sm" disabled=${working} onClick=${() => addAccount()}><${Icon} name="lucide-plus" size=${16} />${t("Connect another account")}</${Button}></section>` : html`<p class="plugin-dialog-description" title=${shown.description}>${catalogText(shown.description ?? "", t)}</p>${shown.mcp && shown.mcp.url !== shown.description ? html`<p class="quiet library-mono" data-plugin-mcp-url>${shown.mcp.url}</p>` : null}`}
    ${connect?.id === plugin.id ? html`<${ConnectStatusLine} status=${connect} onCancel=${onCancelConnect} onRetry=${onRetryConnect} />` : null}
    ${!managingAccounts && shown.status === "needs_you" && shown.next?.steps?.length ? html`<ol class="plugin-next" data-plugin-next>${shown.next.steps.map(step => html`<li key=${step}>${catalogText(step, t)}</li>`)}</ol>` : null}
    ${!managingAccounts && gifts.length ? html`<section class="plugin-flat-section"><h3>${t("Agents get")}</h3><ul class="plugin-flat-list">${gifts.map(gift => html`<li key=${gift.ref}>${gift.name}</li>`)}</ul></section>` : null}
    ${detail?.used_by && !managingAccounts && parsed?.source !== "chat" ? html`<${UsedBy} usedBy=${detail.used_by} />` : null}
    ${shown.preinstalled && !managingAccounts ? html`<${PreinstalledSection} plugin=${shown} onChanged=${chatsChanged} onUninstalled=${onClose} />` : null}
    ${!managingAccounts ? html`<${PluginParts} plugin=${{ ...shown, ...listed }} onChanged=${chatsChanged} />` : null}
    ${!managingAccounts && parsed?.source !== "chat" ? html`<${PluginPermissions} plugin=${{ ...shown, ...listed }} />` : null}
    ${chatRows && !managingAccounts ? html`<${ChatAppDetails} app=${chatRows} parts=${shown.parts} onChanged=${chatsChanged} />` : null}
    ${pairsHere && !managingAccounts ? html`<section class="plugin-flat-section" data-plugin-chat-part=${chatPart.plugin_id}><h3>${t(PRODUCT_CHAT_TITLE, { name: shown.name })}</h3><${ChatAppConnect} app=${app} label=${chatPart.status === "available" ? pluginVerb({ id: chatPart.plugin_id }).add : anotherChat} /></section>` : null}
    ${parsed?.source === "bundle" && shown.bundle ? html`<${PluginVersions} pluginId=${shown.id} onChanged=${chatsChanged} />` : null}
    ${listsBrowserLogins(shown) ? html`<div data-plugin-browser-logins><${BrowserImportSettings} /><${BrowserLogins} /></div>` : null}
    ${!managingAccounts ? macHalves(shown).map((part) => html`<section key=${part.plugin_id} class="plugin-flat-section" data-plugin-mac-part=${part.plugin_id}><h3>${t(part.name)}</h3><${Button} variant="secondary" size="sm" onClick=${() => { onClose(); onOpenMac(part.ref); }}>${t("Settings")}</${Button}></section>`) : null}
    ${!managingAccounts ? html`<${UseInAgents} plugin=${shown} />` : null}
    ${error ? html`<${StatePanel} kind="error" inline>${error}</${StatePanel}>` : null}
  </div></${PageFrame}>`;
}

/** A pre-installed plugin's workspace lifecycle, as on the web: its switch for the workspace (`PATCH /v1/plugins/{id}
 *  {enabled}`) and its Uninstall (`DELETE /v1/plugins/{id}`), which keeps what it made. An uninstalled one is installed
 *  again by the details' own Add. */
function PreinstalledSection({ plugin, onChanged, onUninstalled }) {
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState(null);
  const control = preinstalledSwitch(plugin);
  // A product lists its pre-installed chat app under its own first id (Slack's app:slack_v2): write by the member's id.
  const target = plugin.preinstalled?.plugin_id ?? plugin.id;
  const changed = () => window.dispatchEvent(new Event("agentsky:plugins-changed"));
  const toggle = async (on) => {
    setBusy(true);
    setError(null);
    try { await bridge.plugins.update({ id: target, body: { enabled: on } }); changed(); onChanged(); }
    catch (cause) { setError(cause.message || t("This plugin could not be changed. Try again.")); }
    finally { setBusy(false); }
  };
  if (confirming) return html`<${ConfirmDialog} title=${`${t(PREINSTALLED_COPY.uninstall)} ${plugin.name}?`} description=${t(PREINSTALLED_COPY.keeps)} confirmLabel=${t(PREINSTALLED_COPY.uninstall)} tone="danger" busy=${busy} error=${error}
    onClose=${() => { setConfirming(false); setError(null); }} onConfirm=${async () => {
      setBusy(true);
      try { await bridge.plugins.remove({ id: target, uninstall: true }); notify(t(PREINSTALLED_COPY.uninstalled, { name: plugin.name })); changed(); onUninstalled(); }
      catch (cause) { setError(cause.message || t("This plugin could not be removed. Try again.")); }
      finally { setBusy(false); }
    }} />`;
  return html`<section class="plugin-flat-section" data-plugin-preinstalled=${plugin.preinstalled?.state ?? ""}>
    <h3>${t(PREINSTALLED_COPY.label)}</h3>
    ${control ? html`<div class="plugin-preinstalled-row"><span>${t(control.label)}</span><${Switch} label=${`${plugin.name}: ${t(control.label)}`} checked=${control.on} disabled=${busy} data-plugin-workspace-switch=${control.on ? "on" : "off"} onChange=${toggle} /></div>` : null}
    <p class="quiet">${t(PREINSTALLED_COPY.keeps)}</p>
    ${control ? html`<${Button} variant="secondary" size="sm" disabled=${busy} data-plugin-action="uninstall" onClick=${() => { setError(null); setConfirming(true); }}>${t(PREINSTALLED_COPY.uninstall)}</${Button}>` : null}
    ${error ? html`<${StatePanel} kind="error" inline>${error}</${StatePanel}>` : null}
  </section>`;
}

/**
 * The Plugins page: everything an agent can use, read from `GET /v1/plugins` (Yours, then a few of Discover until
 * Show more; the search finds the rest; a page opened on one use shows it as a pill that clears it), drawn
 * with the shared words of web-plugins.mjs in the one PluginList. Adding and removing go through
 * `POST /v1/plugins/{id}/add` and `DELETE /v1/plugins/{id}`; connecting an app goes through `connectApp`, whose card
 * shows Connecting… and flips to Connected by itself, and an add that needs the person otherwise opens its details. Mac features are switched on this Mac, where they run.
 */
function PluginHub({ busy: macBusy, onFlip, onOpen, initial = null, initialUse = null, revision = 0, query = "", tab = "public" }) {
  const [use, setUse] = useState(initialUse);
  useEffect(() => { if (initialUse) setUse(initialUse); }, [initialUse]);
  const [allSuggested, setAllSuggested] = useState(false);
  const [shown, setShown] = useState(null);
  const [busy, setBusy] = useState(null);
  const [flipped, setFlipped] = useState(() => new Set());
  const [failure, setFailure] = useState(null);
  const [connect, setConnect] = useState(null);
  const signIn = useRef({ stop: null, slow: null, again: null });
  const yours = useCatalog("yours", query, use);
  const discover = useCatalog("discover", query, use);
  const apps = useConnectors();
  const reload = () => { yours.reload(); discover.reload(); apps.load?.(); window.dispatchEvent(new Event("agentsky:plugins-changed")); };
  const firstRevision = useRef(revision);
  useEffect(() => { if (revision !== firstRevision.current) reload(); }, [revision]);
  useEffect(() => {
    if (!initial) return;
    bridge.plugins.detail({ id: initial }).then(setShown, () => {});
  }, [initial]);
  useEffect(() => {
    const again = () => reload();
    window.addEventListener("focus", again);
    return () => window.removeEventListener("focus", again);
  }, [yours.reload, discover.reload]);

  const add = async (plugin, connectionId = null, accountPluginId = null) => {
    const parsed = parsePluginId(plugin.id);
    if (!parsed) return;
    if (parsed.source === "mac") { await onFlip(parsed.key, true); onOpen(parsed.key); return; }
    if (parsed.source === "chat" || parsed.source === "browser") { setShown(plugin); return; }
    const control = pluginControl(plugin, "workspace");
    if (control.kind === "finish" && control.url && parsed.source !== "app") { await bridge.app.openExternal({ url: control.url }).catch((cause) => setFailure(cause.message)); return; }
    if (control.kind === "finish" && parsed.source === "plugin") { setShown(plugin); return; }
    setBusy(plugin.id);
    setFailure(null);
    const signsIn = parsed.source === "app";
    if (signsIn) {
      signIn.current.stop?.();
      clearTimeout(signIn.current.slow);
      signIn.current.again = () => add(plugin, connectionId, accountPluginId);
      setConnect({ id: plugin.id, phase: "connecting", slow: false });
      signIn.current.slow = setTimeout(() => setConnect((now) => (now?.id === plugin.id && now.phase === "connecting" ? { ...now, slow: true } : now)), CONNECT_SLOW_MS);
    }
    const settle = (next) => { clearTimeout(signIn.current.slow); signIn.current.stop = null; setConnect(next); };
    const result = await connectApp(accountPluginId ? { ...plugin, id: accountPluginId } : plugin, {
      plugins: bridge.plugins,
      ...(connectionId ? { connectionId } : {}),
      openExternal: (url) => bridge.app.openExternal({ url }),
      notify,
      t,
      onLateConnect: reload,
      onResult: (listener) => bridge.on("plugins:connect-result", listener),
      onSettled: ({ kind }) => settle(kind === "connected" ? null : kind === "failed" ? { id: plugin.id, phase: "failed", message: t("Couldn't connect {name}.", { name: plugin.name }) } : { id: plugin.id, phase: "cancelled" }),
    });
    setBusy(null);
    if (signsIn) {
      if (result.kind === "opened") signIn.current.stop = result.stop;
      else if (result.kind === "failed") { settle({ id: plugin.id, phase: "failed", message: result.message }); return result; }
      else settle(null);
    }
    if (result.kind === "connected" || result.kind === "added") {
      if (parsed.source !== "app") setFlipped((ids) => new Set(ids).add(plugin.id));
      reload();
    } else if (result.kind === "needs_you") {
      setShown(plugin);
      reload();
    } else if (result.kind === "failed") {
      setFailure(result.message);
    }
    return result;
  };
  const shownAs = (list) => (list && flipped.size ? list.map((plugin) => (flipped.has(plugin.id) && plugin.status !== "added" ? { ...plugin, status: "added" } : plugin)) : list);
  const remove = async (plugin, { connectionId = null } = {}) => {
    const parsed = parsePluginId(plugin.id);
    if (parsed?.source === "mac") { onOpen(parsed.key); return false; }
    setBusy(plugin.id);
    setFailure(null);
    try {
      const answer = await bridge.plugins.remove({ id: plugin.id, ...(connectionId ? { connectionId } : {}), ...(parsed?.source === "app" ? { disconnect: true } : {}), ...(parsed?.source === "mcp" ? { allAgents: true } : {}) });
      if (answer?.result?.provider_revoked === false) notify(t(PROVIDER_NOT_REVOKED_COPY, { name: plugin.name }), { tone: "warning", duration: 0 });
      reload();
      return true;
    } catch (cause) {
      setFailure(cause.message || t("This plugin could not be removed. Try again."));
      return false;
    } finally {
      setBusy(null);
    }
  };

  // A pre-installed plugin's workspace switch on its card: the panel and every agent follow it.
  const switchWorkspace = async (plugin, on) => {
    setBusy(plugin.id);
    setFailure(null);
    try {
      await bridge.plugins.update({ id: plugin.id, body: { enabled: on } });
      notify(t(on ? PREINSTALLED_COPY.switchedOn : PREINSTALLED_COPY.switchedOff, { name: plugin.name }));
      reload();
    } catch (cause) {
      setFailure(cause.message || t("This plugin could not be changed. Try again."));
    } finally {
      setBusy(null);
    }
  };
  const open = (plugin) => {
    const parsed = parsePluginId(plugin.id);
    if (parsed?.source === "mac") onOpen(parsed.key);
    else setShown(plugin);
  };
  const cancelConnect = () => {
    signIn.current.stop?.();
    signIn.current.stop = null;
    clearTimeout(signIn.current.slow);
    setConnect((now) => (now ? { id: now.id, phase: "cancelled" } : now));
  };
  const working = busy ?? (macBusy ? `mac:${macBusy}` : null);
  const section = (title, list, refreshing, { ruled = false, onMore = null, lines = null, mark = null } = {}) => list?.length || refreshing ? html`
    <section class=${`plugin-section ${ruled ? "is-ruled" : ""}`} aria-label=${title} data-plugins-section=${mark}>
      <div class="plugin-section-head">${onMore
        ? html`<button type="button" class="plugin-section-more" data-plugins-show-more onClick=${onMore}><h3>${title}</h3><${Icon} name="lucide-chevron-right" size=${16} /></button>`
        : html`<h3>${title}</h3>`}</div>
      ${list?.length ? html`<${PluginList} plugins=${list} lines=${lines} layer="workspace" busy=${working} connect=${connect} onAdd=${add} onOpen=${open} onSwitch=${switchWorkspace} />` : null}
      ${refreshing ? html`<p class="quiet" role="status"><${Spinner} /> ${t(query.trim() ? "Searching…" : list === null ? "Loading plugins…" : "Refreshing…")}</p>` : null}
    </section>
  ` : null;
  const gaps = [...new Set([...yours.gaps, ...discover.gaps].map((gap) => gap.message))];
  // The Personal tab holds what runs on this Mac; Public holds the rest of the cloud catalog. Skills and skill packs are
  // listed only under Skills.
  const onTab = (plugin) => pluginTab(plugin) === tab;
  // Every unfinished setup in one place, above both tabs' lists: Finish setup is offered there and nowhere else.
  const setups = pluginSetups(shownAs(yours.data ?? []));
  const mine = yours.data && withoutSetups(shownAs(yours.data).filter(onTab));
  const others = discover.data && discover.data.filter(onTab);
  const personal = tab === "personal";
  const empty = !yours.refreshing && !discover.refreshing && mine !== null && others !== null && !mine.length && !others.length && !setups.length;
  const folded = !personal && !query.trim() && !allSuggested && (others?.length ?? 0) > SUGGESTED;
  const suggested = others && shownAs(folded ? others.slice(0, SUGGESTED) : others);
  return html`
    <div class="market-section plugin-hub" data-plugin-hub data-plugins-tab-shown=${tab}>
      ${use ? html`<div class="market-toolbar"><button type="button" class="ui-button" data-variant="secondary" data-size="sm" data-plugins-use=${use} aria-label=${t("Show all plugins")} onClick=${() => setUse(null)}>${t(PLUGIN_USES.find((entry) => entry.use === use)?.label ?? "")} <${Icon} name="lucide-x" size=${11} /></button></div>` : null}
      ${yours.error || discover.error ? html`<${StatePanel} kind="error" inline action=${html`<button type="button" class="ui-button" data-variant="secondary" data-size="sm" onClick=${reload}>${t("Try again")}</button>`}>${yours.error ?? discover.error}</${StatePanel}>` : null}
      ${failure ? html`<${StatePanel} kind="error" inline>${failure}</${StatePanel}>` : null}
      ${setups.length ? section(t(PLUGINS_COPY.needsYou), setups.map((setup) => setup.plugin), false, { ruled: true, mark: "needs-you", lines: new Map(setups.map((setup) => [setup.plugin.id, setup.step])) }) : null}
      ${personal
        ? section(t("This Mac"), (mine || others) && shownAs(withoutSetups(thisMacPlugins([...(mine ?? []), ...(others ?? [])]))), yours.refreshing || discover.refreshing)
        : html`${section(t(PLUGINS_COPY.yours), mine && shownAs(mine), yours.refreshing, { ruled: true })}
          ${section(t(PLUGINS_COPY.discover), suggested, discover.refreshing, { onMore: folded ? () => setAllSuggested(true) : null })}`}
      ${!personal && !folded && discover.next ? html`<button type="button" class="ui-button plugin-show-all" data-variant="secondary" data-size="sm" disabled=${discover.loadingMore} onClick=${discover.more}>${discover.loadingMore ? html`<${Spinner} />` : t("Show more")}</button>` : null}
      ${empty ? html`<${StatePanel}>${t(query ? "No plugins match" : "No plugins here yet. Plugins your workspace adds show up here, for every agent.")}</${StatePanel}>` : null}
      ${gaps.length ? html`<p class="quiet" data-plugin-gaps>${gaps.map((message) => t(message)).join(" ")}</p>` : null}
      ${shown ? html`<${PluginDetails} plugin=${shown} apps=${apps} busy=${busy} connect=${connect} onCancelConnect=${cancelConnect} onRetryConnect=${() => signIn.current.again?.()} onAdd=${add} onRemove=${remove} onChanged=${reload} onOpenMac=${onOpen} onClose=${() => { setShown(null); reload(); }} />` : null}
    </div>
  `;
}

registerPage({ id: "plugins", title: t("Plugins"), icon: "lucide-package-open", order: 30, keep: true, render: (context) => html`<${PluginsPage} payload=${context.payload} />` });

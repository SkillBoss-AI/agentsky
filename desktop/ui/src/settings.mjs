import { BrowserReachControls, browserReachPage } from "./browser-reach-controls.mjs";
import { currentWorkspace, onWorkspaceChanged } from "./thread-actions.mjs";
import { LegacyDraftRecovery } from "./settings-legacy-drafts.mjs";
import { ComputerHistory } from "./computer-history.mjs";
import { AutomationAccess } from "./settings-automation-access.mjs";
import { TeammateAccess } from "./settings-teammate-access.mjs";
import { AppAccessSection } from "./settings-app-access.mjs";
import { html, useEffect, useLayoutEffect, useRef, useState } from "htm/preact/standalone";
import * as bridge from "./bridge.mjs";
import { PermissionsSection } from "./mac-permissions.mjs";
import { pluginOffer } from "./device-plugin-offer.mjs";
import { Icon, Spinner } from "./icons.mjs";
import { openPage, registerPage } from "./pages.mjs";
import { keep, recalled } from "./page-memory.mjs";
import { Automations } from "./settings-automations.mjs";
import { Reminders } from "./settings-reminders.mjs";
import { Members, Plans, WorkspaceBillingPage } from "./settings-workspace.mjs";
import { Vaults } from "./settings-surfaces.mjs";
import { Billing as BillingPage } from "./settings-billing.mjs";
import { ImportHub } from "./settings-import.mjs";
import { SessionSync } from "./settings-sync.mjs";
import { TraceLibrarySwitch } from "./settings-trace-library.mjs";
import { ConnectedMacs } from "./settings-machines.mjs";
import { RemoteControlSettings } from "./settings-remote-control.mjs";
import { Policies } from "./settings-policies.mjs";
import { Rules } from "./settings-rules.mjs";
import { AllRules } from "./settings-all-rules.mjs";
import { NotificationGrantRow } from "./views.mjs";
import { CloudModeChoice } from "./settings-cloud.mjs";
import { ExecutionSettings } from "./settings-execution.mjs";
import { LocalAccountsSection } from "./settings-local-accounts.mjs";
import { SignInMethods } from "./settings-sign-ins.mjs";
import { CloudGate, useMacOnlyMode } from "./cloud-state.mjs";
import { ACCENTS, DEFAULT_ACCENT } from "./web-accents.mjs";
import { applyAccent } from "./look.mjs";
import { saveLocalSetting, useLocalSetting } from "./local-settings.mjs";
import { SettingsFrame } from "./settings-frame.mjs";
import { ApiKeys } from "./settings-api-keys.mjs";
import { Button, Notice, StatePanel, Checkbox, Section as SectionCard, Select, SettingRow, Progress } from "./parts.mjs";
import { showMenu } from "./menu.mjs";
import { SignOutDialog, useUpdateReady } from "./sidebar.mjs";
import { LANGUAGE, t } from "./i18n.mjs";
import { LanguageRow } from "./settings-language.mjs";
import { MemorySection } from "./library-memory.mjs";
import { SETTINGS_SECTIONS, TASK_EMAIL_COPY } from "./web-app-copy.mjs";


/**
 * Navigation IA (three scopes):
 *   You · This Mac — personal, no label
 *   [workspace name] — everything workspace-scoped, the web's Settings sections and words
 *     (SETTINGS_SECTIONS, generated from the web's workspace navigation), in the
 *     web's groups split by space, with no label of their own. Advanced is one row,
 *     as on the web: its page lists Secrets, and its row stays lit while it is
 *     open. Import is a row of its own
 *
 * You and This Mac share one unlabeled group: a heading over a single row of the
 * same name only repeats it. `workspaceSeparator: true` renders the workspace
 * name, the list's one label, over the groups below it.
 */
const SECTION_IDS = { account: "you" };
const asSection = ({ key, label, description, parent, tabLabel, icon }) => {
  const id = SECTION_IDS[key] ?? key;
  return { id, title: label, icon: icon ?? "lucide-settings", detail: description, parent: parent ? SECTION_IDS[parent] ?? parent : null, tabTitle: tabLabel ?? null };
};
const [personal, ...workspaceGroups] = SETTINGS_SECTIONS;
const WORKSPACE_SECTIONS = workspaceGroups.flatMap((group) => group.items.map(asSection));

export const SECTIONS = [
  { label: null, items: [
    ...personal.items.map(asSection),
    { id: "mac", title: "This Mac", icon: "lucide-monitor", detail: "Sync, permissions, voice and shortcuts." },
    { id: "computer-history", title: "Computer history", icon: "lucide-history", detail: "Activity, collection permissions and local memories." },
  ] },
  { workspaceSeparator: true },
  ...workspaceGroups.map((group) => ({ label: null, items: group.items.map(asSection).filter((entry) => !entry.parent) })),
];

/** The sections a parent row opens, in the web's order: Advanced's Secrets. */
export const childSections = (parent) => WORKSPACE_SECTIONS.filter((entry) => entry.parent === parent);

/** The row lit while a section is open: its parent's, when it has one. */
export const litSection = (section) => WORKSPACE_SECTIONS.find((entry) => entry.id === section)?.parent ?? section;

/** Old section ids that moved; the value is the new section id for settings-internal redirects. */
const SECTION_ALIASES = {
  // personal and pre-rename
  general: "you",
  "data-controls": "you",
  // This Mac sub-pages (first two nav rounds) all collapse to one page
  permissions: "mac",
  notifications: "mac",
  "app-access": "mac",
  automation: "mac",
  reminders: "mac",
  sync: "mac",
  "computer-use": "mac",
  voice: "mac",
  "model-subscriptions": "plans",
  subscriptions: "plans",
  policies: "rules",
  "mac-import": "import",
  setup: "import",
  shortcuts: "mac",
  about: "mac",
};

/** Sections the web moved out of Settings, and the page each now opens. */
export const MOVED = {
  channels: ["plugins", null], connectors: ["plugins", null], connections: ["plugins", null], capabilities: ["plugins", null], skills: ["plugins", { tab: "skills" }],
  "browser-logins": ["plugins", { plugin: "browser:mine" }], plugins: ["plugins", null],
};

const ALL = [...SECTIONS.flatMap((group) => group.items ?? []), ...WORKSPACE_SECTIONS.filter((entry) => entry.parent)];
function WebRow({ title, detail, page, button = t("Open in browser") }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const pending = useRef(false);
  const open = async () => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true); setFailed(false);
    try { await bridge.settings.openWeb({ page }); }
    catch { setFailed(true); }
    finally { pending.current = false; setBusy(false); }
  };
  return html`
    <${SectionCard} class="web-setting">
      <div class="setting" aria-busy=${busy}>
        <div class="setting-text"><strong>${title}</strong>${detail ? html`<span>${detail}</span>` : null}</div>
        <button type="button" class="ui-button" data-variant="secondary" data-size="sm" data-web=${page} disabled=${busy} onClick=${open}>${busy ? html`<${Spinner} label="" />` : null}${button} <${Icon} name="external" size=${11} /></button>
      </div>
      ${failed ? html`<${Notice} tone="danger">${t("Couldn't open the browser. Try again.")}<//>` : null}
    </${SectionCard}>
  `;
}

// Settings draws what it read last time at once and reads again behind it.
const accountMemory = () => `settings:account:${currentWorkspace() ?? ""}`;

function useAccount(enabled) {
  const [account, setAccount] = useState(() => recalled(accountMemory(), null));
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);
  const [reading, setReading] = useState(false);
  const reload = async () => {
    setReading(true);
    try {
      setAccount(keep(accountMemory(), await bridge.settings.read()));
    } catch (cause) {
      setError(cause.message);
    } finally {
      setReading(false);
    }
  };
  useEffect(() => {
    let live = true;
    const memory = accountMemory();
    setAccount(recalled(memory, null));
    setError(null);
    if (enabled) bridge.settings.read().then((next) => { if (live) setAccount(keep(memory, next)); }, (cause) => { if (live) setError(cause.message); });
    const stop = enabled ? bridge.onRefreshed(["settings"], () => bridge.settings.read().then((next) => { if (live) setAccount(keep(memory, next)); }, () => {})) : null;
    return () => { live = false; stop?.(); };
  }, [enabled]);
  const save = async (change) => {
    if (!enabled) return false;
    setSaving(true);
    setError(null);
    try {
      const next = await bridge.settings.save(change);
      setAccount(keep(accountMemory(), next));
      return true;
    } catch (cause) {
      setError(cause.message);
      return false;
    } finally {
      setSaving(false);
    }
  };
  return { account: enabled ? account : null, error: enabled ? error : null, saving, save };
}

/** Applies the shared local accent even while Settings is closed. */
export function useLocalAccent() {
  const accent = useLocalSetting("accent");
  useEffect(() => { applyAccent(accent); }, [accent]);
}

function AccentPicker() {
  const accentName = (entry) => {
    const translated = t(entry.pantoneName);
    return translated === entry.pantoneName ? entry.label : translated;
  };
  const accent = useLocalSetting("accent", document.documentElement.dataset.accent ?? DEFAULT_ACCENT) ?? DEFAULT_ACCENT;
  const choose = (value) => {
    void saveLocalSetting("accent", bridge.settings.setAccent, { accent: value }).catch(() => {});
  };
  return html`
    <div class="accent-picker" role="radiogroup" aria-label=${t("Accent color")}>
      ${ACCENTS.map((entry) => html`
        <button type="button" key=${entry.value} role="radio" aria-checked=${accent === entry.value} aria-label=${accentName(entry)} data-tooltip=${entry.year ? t("Pantone Color of the Year {year}", { year: entry.year }) : t(entry.pantoneName)}
          class=${`accent-swatch ${accent === entry.value ? "is-on" : ""}`} data-accent-option=${entry.value} onClick=${() => choose(entry.value)}>
          <span class="accent-dot" style=${`--swatch:${entry.pantone};background:${entry.pantone}`}></span>
          <span>${accentName(entry)}</span>
        </button>
      `)}
    </div>
  `;
}

// ── You ───────────────────────────────────────────────────────────────────────


function YouPage({ auth, settings }) {
  const [signingOut, setSigningOut] = useState(false);
  const { account, error, saving, reading, reload, save } = settings;
  const appearance = useLocalSetting("appearance", "system");
  return html`
    <div class="settings-stack">
      ${error ? html`<${StatePanel} kind="error" inline>${error}</${StatePanel}>` : null}
      <${SectionCard} data-profile>
        <div class="setting"><div class="setting-text"><strong data-tooltip=${t("Profile details come from your sign-in provider.")}>${t("Name")}</strong></div><span class="settings-value" data-profile-name>${account ? account.name ?? "—" : error ? "—" : html`<span class="skeleton-bar settings-value-skeleton" aria-hidden="true"></span>`}</span></div>
        <${SettingRow} title=${t("Email")}><span class="settings-value" data-profile-email>${account?.email ?? auth?.email ?? (account || error ? "—" : html`<span class="skeleton-bar settings-value-skeleton" aria-hidden="true"></span>`)}</span></${SettingRow}>
      </${SectionCard}>
      <${SignInMethods} />
      <h3 class="settings-heading">${t("Appearance")}</h3>
      <${SectionCard}>
        <div class="setting">
          <div class="setting-text"><strong data-tooltip=${t("System follows your Mac's setting.")}>${t("Appearance")}</strong></div>
          <${Select} aria-label=${t("Appearance")} value=${appearance} onChange=${(event) => saveLocalSetting("appearance", bridge.settings.setAppearance, { appearance: event.target.value }).catch(() => {})}>
            <option value="system">${t("System")}</option><option value="light">${t("Light")}</option><option value="dark">${t("Dark")}</option>
          </${Select}>
        </div>
        <${LanguageRow} />
        <${SettingRow} class="setting-column" title=${t("Accent color")}>
          <${AccentPicker} />
        </${SettingRow}>
      </${SectionCard}>
      <h3 class="settings-heading" data-tooltip=${t(TASK_EMAIL_COPY.note)}>${t(TASK_EMAIL_COPY.title)}</h3>
      <${SectionCard} data-task-emails>
        ${account && !account.emails ? html`
          <div class="setting" data-task-emails-failed>
            <${StatePanel} kind="error" inline>${t("Your email choices could not be loaded.")}</${StatePanel}>
            <button type="button" class="ui-button" data-variant="secondary" data-size="sm" disabled=${reading} onClick=${reload}>${reading ? html`<${Spinner} />` : null}${t("Try again")}</button>
          </div>
        ` : TASK_EMAIL_COPY.kinds.map(({ kind, title, detail }) => html`
          <div class="setting" key=${kind}>
            <div class="setting-text"><strong data-tooltip=${t(detail)}>${t(title)}</strong></div>
            <${Checkbox} class="switch" aria-label=${t(title)} data-email=${kind} checked=${account?.emails?.[kind] === true} disabled=${!account?.emails || saving}
              onChange=${(event) => save({ emails: { [kind]: event.target.checked } })} />
          </div>
        `)}
      </${SectionCard}>
      <h3 class="settings-heading">${t("Privacy")}</h3>
      <${SectionCard}>
        <div class="setting">
          <div class="setting-text"><strong data-tooltip=${t("Allow your chats to be used to improve AI models. Turning this off applies to new chats.")}>${t("Improve the model for everyone")}</strong><span><button type="button" class="link" onClick=${() => bridge.settings.openWeb({ page: "privacy" })}>${t("Learn more")}</button></span></div>
          <${Checkbox} class="switch" aria-label=${t("Improve the model for everyone")} checked=${account?.modelImprovement === true} disabled=${!account || saving} onChange=${(event) => save({ modelImprovement: event.target.checked })} />
        </div>
        <div class="setting"><div class="setting-text"><strong data-tooltip=${t("Restore archived chats here in AgentSky.")}>${t("Archived chats")}</strong></div><button type="button" class="ui-button" data-variant="secondary" data-size="sm" onClick=${() => openPage("archived-chats")}>${t("Manage")}</button></div>
      </${SectionCard}>
      <div><${Button} variant="ghost" size="sm" data-account-more onClick=${event => showMenu({ anchor: event.currentTarget.getBoundingClientRect(), label: t("More"), rows: [
        { label: t("Sign out"), glyph: html`<${Icon} name="lucide-log-out" size=${16} />`, attrs: { "data-sign-out": "" }, action: () => setSigningOut(true) },
        { label: t("Delete account"), glyph: html`<${Icon} name="lucide-trash-2" size=${16} />`, attrs: { "data-delete-account": "" }, danger: true, action: () => void bridge.settings.openWeb({ page: "delete-account" }).catch(() => {}) },
      ] })}>${t("More")}</${Button}></div>
      ${signingOut ? html`<${SignOutDialog} onClose=${() => setSigningOut(false)} />` : null}
    </div>
  `;
}

// ── This Mac ──────────────────────────────────────────────────────────────────

function LiveBrowsers() {
  const [state, setState] = useState(null);
  useEffect(() => {
    let current = true;
    bridge.thisMac.status().then((status) => { if (current) setState(status); }).catch(() => {});
    const stop = bridge.on("thisMac:changed", (status) => { if (current) setState(status); });
    return () => { current = false; stop(); };
  }, []);
  const browsers = (state?.browsers ?? []).filter((reach) => reach.state !== "ended");
  if (!state || browsers.length === 0) return null;
  return html`
      <h3 class="settings-heading" data-tooltip=${t("Windows a cloud agent is using, with your sign-ins. Opening another site asks you first.")}>${t("Browser windows")}</h3>
      <${SectionCard} data-browser-reaches>
        ${browsers.map((reach) => html`
          <div class="setting" key=${reach.id} data-browser-reach=${reach.id}>
            <div class="setting-text"><strong>${reach.label}</strong><span data-tooltip=${browserReachPage({ url: reach.url })}>${t(reach.state === "paused" ? "You took over" : browserReachPage(reach) || "In use")}</span></div>
            <${BrowserReachControls} reach=${reach} />
          </div>`)}
      </${SectionCard}>
  `;
}

function ComputerUseSection() {
  const [state, setState] = useState(null);
  const [screens, setScreens] = useState([]);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState(null);
  useEffect(() => {
    let current = true;
    const read = () => bridge.thisMac.screenState().then((next) => { if (current) setState(next); }, () => {});
    void read();
    bridge.thisMac.status().then((status) => { if (current) setScreens(status?.screens ?? []); }, () => {});
    const stop = bridge.on("thisMac:changed", (status) => { if (current) setScreens(status?.screens ?? []); });
    window.addEventListener("focus", read);
    return () => { current = false; stop(); window.removeEventListener("focus", read); };
  }, []);
  const removeDecision = async (work) => {
    setBusy(true);
    setFeedback(null);
    try {
      setState(await work());
      setFeedback({ text: t("Access removed. Agents will ask again.") });
    } catch {
      setFeedback({ error: true, text: t("Removal could not be saved. Try Remove again.") });
    } finally { setBusy(false); }
  };
  const forget = (bundleId) => removeDecision(() => bridge.thisMac.forgetScreenApp({ bundleId }));
  const forgetSite = (origin) => removeDecision(() => bridge.thisMac.forgetChromeSite({ origin }));
  const sites = state?.chromeSites ?? [];
  const live = screens.filter((reach) => reach.state !== "ended");
  const offer = pluginOffer(state?.plugin);
  const [installing, setInstalling] = useState(false);
  const act = async () => {
    setInstalling(true);
    setFeedback(null);
    try {
      if (offer.action === "install") await bridge.devicePlugins.install({ id: "computer-use" });
      else await bridge.devicePlugins.setEnabled({ id: "computer-use", enabled: true });
      setState(await bridge.thisMac.screenState());
    } catch {
      setFeedback({ error: true, text: t("It could not be installed.") });
    } finally { setInstalling(false); }
  };
  const apps = state?.allowed ? state.apps ?? [] : [];
  return html`
    <${SectionCard} data-screen-control>
      ${offer ? html`
        <${SettingRow} data-device-plugin="computer-use" data-plugin-status=${state.plugin.status} title=${t("Computer use")} description=${t(offer.status)}>
          ${offer.action ? html`<button type="button" class="ui-button" data-variant="secondary" data-size="sm" disabled=${installing} onClick=${act}>${installing ? t("Installing…") : t(offer.button)}</button>` : null}
        </${SettingRow}>` : null}
      <div class="setting">
        <div class="setting-text"><strong data-tooltip=${state?.allowed === false ? t("Off: the Computer use plugin is turned off in Plugins.") : t("On through the Computer use plugin in Plugins. The menu bar shows when an agent is active; Esc stops it.")}>${t("Let agents use this Mac")}</strong><span>${state?.allowed === false ? t("Off in Plugins") : t("Esc stops an agent")}</span></div>
        ${state?.allowed === false
          ? html`<button type="button" class="ui-button" data-variant="secondary" data-size="sm" onClick=${() => openPage("plugins", { id: "browser" })}>${t("Open Plugins")}</button>`
          : state?.allowed ? html`<span class="grant is-on"><${Icon} name="check" size=${12} /> ${t("On")}</span>` : null}
      </div>
      ${live.map((reach) => html`
        <${SettingRow} key=${reach.id} data-screen-reach=${reach.id} title=${t("An agent is using this Mac")} description=${html`${t(reach.screenshots === 1 ? "{count} screenshot" : "{count} screenshots", { count: reach.screenshots })}, ${t(reach.actions === 1 ? "{count} action" : "{count} actions", { count: reach.actions })}`}>
          <button type="button" class="ui-button" data-variant="secondary" data-size="sm" onClick=${() => bridge.thisMac.stopScreen({ id: reach.id }).catch(() => {})}>${t("Stop")}</button>
        </${SettingRow}>`)}
    </${SectionCard}>
    ${feedback ? html`<p class=${feedback.error ? "alert" : "quiet"} role=${feedback.error ? "alert" : "status"}>${t(feedback.text)}</p>` : null}
    ${apps.length + sites.length > 0 ? html`
      <${SectionCard} data-allowed-apps-sites>
        <div class="setting"><div class="setting-text"><strong data-tooltip=${t("Agents act in these apps, and on these sites in a Chrome tab you lend, without asking again.")}>${t("Allowed apps and sites")}</strong></div></div>
        ${apps.map((entry) => html`
          <${SettingRow} class="setting-nested" key=${entry.bundleId} data-screen-app=${entry.bundleId} title=${entry.name} description=${t("App")}>
            <button type="button" class="ui-button" data-variant="secondary" data-size="sm" disabled=${busy} onClick=${() => forget(entry.bundleId)}>${t("Remove")}</button>
          </${SettingRow}>`)}
        ${sites.map((origin) => html`
          <div class="setting setting-nested" key=${origin} data-chrome-site=${origin}>
            <div class="setting-text"><strong class="wrap">${origin}</strong><span>${t("Site in your Chrome")}</span></div>
            <button type="button" class="ui-button" data-variant="secondary" data-size="sm" disabled=${busy} onClick=${() => forgetSite(origin)}>${t("Remove")}</button>
          </div>`)}
      </${SectionCard}>
    ` : null}
    <${LiveBrowsers} />
  `;
}

function DictationLanguage() {
  const [state, setState] = useState(null);
  // "read" when the language could not be read (the select stays off), "save" when a choice did not stick.
  const [failed, setFailed] = useState(null);
  const read = () => {
    setFailed(null);
    bridge.dictation.language().then((answer) => { if (answer?.ok) setState(answer.value); else setFailed("read"); }, () => setFailed("read"));
  };
  useEffect(read, []);
  const choose = async (language) => {
    setFailed(null);
    const answer = await bridge.dictation.setLanguage({ language }).catch(() => null);
    if (answer?.ok) setState(answer.value);
    else setFailed("save");
  };
  const named = (locale) => state?.languages.find((entry) => entry.id === locale)?.label ?? locale;
  return html`
    <${SectionCard} data-dictation-language>
      <div class="setting">
        <div class="setting-text"><strong data-tooltip=${t("Auto uses Chinese when this Mac has Chinese among its languages, and keeps the English words in between. The 中/EN button switches it while dictating.")}>${t("Language")}</strong></div>
        <${Select} aria-label=${t("Dictation language")} value=${state?.setting ?? "auto"} disabled=${!state} onChange=${(event) => void choose(event.target.value)}>
          <option value="auto">${state ? t("Auto ({language})", { language: named(state.locale) }) : t("Auto")}</option>
          ${(state?.languages ?? []).map((entry) => html`<option key=${entry.id} value=${entry.id}>${entry.label}</option>`)}
        </${Select}>
      </div>
      ${failed ? html`<${StatePanel} kind="error" inline title=${failed === "read" ? t("The dictation language could not be read.") : t("The dictation language could not be changed.")}
        action=${failed === "read" ? html`<${Button} size="sm" variant="secondary" data-dictation-retry onClick=${read}>${t("Try again")}</${Button}>` : null} />` : null}
    </${SectionCard}>
  `;
}

const megabytes = (bytes) => `${Math.round(bytes / 1_000_000)} MB`;

function DictationVoice() {
  const [voice, setVoice] = useState(null);
  const [inputs, setInputs] = useState(null);
  const [progress, setProgress] = useState({});
  const [failed, setFailed] = useState(null);
  const [words, setWords] = useState(null);
  const load = () => bridge.dictation.voice().then((answer) => { if (answer?.ok) setVoice(answer.value); }, () => {});
  useEffect(() => {
    void load();
    bridge.dictation.inputs().then((answer) => setInputs(answer?.ok ? answer.value : []), () => setInputs([]));
    return bridge.on("dictation:model", (message) => {
      if (typeof message.progress === "number") setProgress((current) => ({ ...current, [message.id]: message.progress }));
      if (message.done || "error" in message) {
        setProgress((current) => ({ ...current, [message.id]: undefined }));
        if (message.error) setFailed({ id: message.id, message: message.error });
        void load();
      }
    });
  }, []);
  const save = async (patch) => {
    const answer = await bridge.dictation.setVoice(patch).catch(() => null);
    if (answer?.ok) setVoice(answer.value);
  };
  const download = (id) => {
    setFailed(null);
    setProgress((current) => ({ ...current, [id]: 0 }));
    void save({ engine: id });
    void bridge.dictation.downloadModel({ id }).catch(() => {});
  };
  const remove = async (id) => {
    const answer = await bridge.dictation.deleteModel({ id }).catch(() => null);
    if (answer?.ok) setVoice(answer.value);
  };
  const device = voice?.device ?? "";
  const missing = device && inputs && !inputs.some((entry) => entry.uid === device);
  const vocabulary = words ?? voice?.vocabulary ?? "";
  const engineRow = (id, title, detail, tip, extra) => html`
    <div class="setting" key=${id} data-dictation-engine=${id}>
      <label class="setting-text radio-row">
        <input type="radio" name="dictation-engine" value=${id} checked=${voice?.engine === id} disabled=${!voice || (id !== "apple" && !voice.models.find((model) => model.id === id)?.installed)} onChange=${() => void save({ engine: id })} />
        <div class="radio-text"><strong data-tooltip=${tip}>${title}</strong><span>${detail}</span></div>
      </label>
      ${extra}
    </div>`;
  const modelControl = (model) => {
    const share = progress[model.id] ?? model.downloading;
    if (typeof share === "number") {
      return html`<span class="model-progress"><${Progress} native max=${1} value=${share} /><span>${Math.round(share * 100)}%</span><button type="button" class="ui-button" data-variant="secondary" data-size="sm" onClick=${() => void bridge.dictation.cancelDownload({ id: model.id })}>${t("Cancel")}</button></span>`;
    }
    if (model.installed) return html`<button type="button" class="ui-button" data-variant="secondary" data-size="sm" onClick=${() => void remove(model.id)}>${t("Delete")}</button>`;
    return html`<button type="button" class="ui-button" data-variant="secondary" data-size="sm" onClick=${() => download(model.id)}>${t("Download {size}", { size: megabytes(model.size) })}</button>`;
  };
  const defaultInput = inputs?.find((entry) => entry.isDefault);
  return html`
    <${SectionCard} data-dictation-microphone>
      <div class="setting">
        <div class="setting-text"><strong>${t("Input device")}</strong>${missing ? html`<span class="is-alert">${t("Not connected; using the Mac default")}</span>` : null}</div>
        <${Select} aria-label=${t("Microphone")} value=${device} disabled=${!voice || !inputs} onChange=${(event) => void save({ device: event.target.value })}>
          <option value="">${defaultInput ? t("Mac default ({name})", { name: defaultInput.name }) : t("Mac default")}</option>
          ${(inputs ?? []).map((entry) => html`<option key=${entry.uid} value=${entry.uid}>${entry.name}</option>`)}
          ${missing ? html`<option value=${device}>${t("Not connected")}</option>` : null}
        </${Select}>
      </div>
    </${SectionCard}>
    <${SectionCard} data-dictation-engines>
      ${engineRow("apple", "Apple", t("Built into macOS"), t("The Mac's own recogniser, in the language above. On this Mac where the language allows."), null)}
      ${voice?.localAvailable ? (voice.models ?? []).map((model) => engineRow(model.id, html`${model.label}${model.recommended ? html` <span class="chip" data-tone="brand">${t("Recommended")}</span>` : null}`, failed?.id === model.id ? html`<span class="setting-error">${failed.message}</span>` : t("On this Mac · {size}", { size: megabytes(model.size) }), model.detail, modelControl(model))) : null}
    </${SectionCard}>
    <${SectionCard} data-dictation-vocabulary>
      <div class="setting setting-column">
        <div class="setting-text"><strong data-tooltip=${t("Names and terms you say to your agents, so they come out spelled your way")}>${t("Vocabulary")}</strong><span>${t("One name or term per line")}</span></div>
        <textarea aria-label=${t("Vocabulary")} rows="3" placeholder=${t("AgentSky\nXiaoyin\nTycoon")} value=${vocabulary} disabled=${!voice} onInput=${(event) => setWords(event.target.value)} onBlur=${() => { if (words !== null) void save({ vocabulary: words }).then(() => setWords(null)); }}></textarea>
      </div>
    </${SectionCard}>
  `;
}

function ImportPage({ context }) {
  return html`
    <div class="settings-stack" data-import-section>
      <${ImportHub} openStarted=${context.openStarted} />
    </div>
  `;
}

function AboutSection({ info }) {
  const readyVersion = useUpdateReady();
  return html`
    <${SectionCard} data-about-section>
      <${SettingRow} title=${html`AgentSky`}>
        <span class="grant version" data-version>${info?.version ?? html`<${Spinner} />`}</span>
      </${SettingRow}>
      ${readyVersion !== null ? html`
        <${SettingRow} title=${t("Update ready")}>
          <button type="button" class="ui-button" data-variant="secondary" data-size="sm" onClick=${() => bridge.app.restartToUpdate()}>${t("Restart")}</button>
        </${SettingRow}>
      ` : null}
      <div class="setting" data-shortcuts>
        <div class="setting-text"><strong data-mac-section="shortcuts" tabindex="-1">${t("Shortcuts")}</strong><span class="wrap">${info?.quickAskShortcut ? `${t("Quick Ask")} ${info.quickAskShortcut}` : t("Quick Ask: File › Quick Ask (⌥Space is taken by another app)")} · ${t("New Chat")} ⌘N · ${t("Show / hide")} ⌘⇧A</span></div>
      </div>
    </${SectionCard}>
  `;
}

function SettingsDisclosure({ id, title, detail, target, request, children }) {
  const [open, setOpen] = useState(target === id);
  useLayoutEffect(() => { if (target === id) setOpen(true); }, [target, request]);
  return html`
    <${SectionCard}>
      <div class="setting">
        <div class="setting-text"><strong data-mac-section=${id} tabindex="-1">${t(title)}</strong><span>${t(detail)}</span></div>
        <button type="button" class="ui-button" data-variant="secondary" data-size="sm" aria-expanded=${open} aria-controls=${`mac-details-${id}`} onClick=${() => setOpen(!open)}>${open ? t("Done") : t("Change…")}</button>
      </div>
    </${SectionCard}>
    <div id=${`mac-details-${id}`} hidden=${!open}>${children}</div>
  `;
}

function ThisMacPage({ auth, info, workspaceName, target, request }) {
  const stack = useRef(null);
  useLayoutEffect(() => {
    const heading = target ? stack.current?.querySelector(`[data-mac-section="${target}"]`) : null;
    if (!heading) return undefined;
    let following = true;
    const reveal = () => { if (following && document.activeElement === heading) heading.scrollIntoView({ block: "start" }); };
    const stop = () => { following = false; };
    heading.focus({ preventScroll: true });
    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(stack.current);
    const body = stack.current.closest(".settings-body");
    body.addEventListener("wheel", stop, { passive: true });
    body.addEventListener("touchstart", stop, { passive: true });
    body.addEventListener("keydown", stop);
    return () => { observer.disconnect(); body.removeEventListener("wheel", stop); body.removeEventListener("touchstart", stop); body.removeEventListener("keydown", stop); };
  }, [target, request]);
  return html`
    <div class="settings-stack" data-this-mac-page ref=${stack}>
      <h3 class="settings-heading">${t("Cloud")}</h3>
      <${CloudModeChoice} />
      <${ExecutionSettings} />
      <${LocalAccountsSection} />
      <h3 class="settings-heading">${t("Your Macs")}</h3>
      <${ConnectedMacs} />
      <h3 class="settings-heading" data-mac-section="phone-control" tabindex="-1">${t("Phone control")}</h3>
      <${RemoteControlSettings} />
      <h3 class="settings-heading" data-mac-section="notifications" tabindex="-1">${t("Notifications")}</h3>
      <div class="settings-section">
      <${NotificationGrantRow} renderPrefs=${(rows) => html`<${SettingsDisclosure} id="notification-prefs" title=${t("Alert timing")} detail=${t("When each alert appears")} target=${target} request=${request}>${rows}<//>`} />
      <${SettingsDisclosure} id="reminders" title=${t("Break reminders")} detail=${t("Reminders on this Mac")} target=${target} request=${request}>
        <${Reminders} />
      <//>
      </div>
      <h3 class="settings-heading" data-mac-section="computer-use" tabindex="-1">${t("Permissions")}</h3>
      <div class="settings-section">
      <div data-mac-section="automation" tabindex="-1"><${AutomationAccess} auth=${auth} /></div>
      <${ComputerUseSection} />
      <${SettingsDisclosure} id="permissions" title=${t("macOS permissions")} detail=${t("Microphone, screen and other system grants")} target=${target} request=${request}>
        <${PermissionsSection} notifications=${false} />
      <//>
      <${SettingsDisclosure} id="app-access" title=${t("App data and folders")} detail=${t("Read access, blocked apps and excluded folders")} target=${target} request=${request}>
        <${AppAccessSection} />
      <//>
      <div data-mac-section="teammates" tabindex="-1"><${TeammateAccess} auth=${auth} /></div>
      </div>
      <h3 class="settings-heading" data-mac-section="sync" tabindex="-1">${t("Sync & voice")}</h3>
      <${SessionSync} workspaceName=${workspaceName} render=${({ main, advanced }) => html`
        <div class="settings-section">
        ${main}
        <${TraceLibrarySwitch} workspaceName=${workspaceName} />
        <${DictationLanguage} />
        <${SettingsDisclosure} id="voice" title=${t("Advanced")} detail=${t(advanced ? "Terminal runs, cloud folders, microphone, vocabulary and speech engine" : "Microphone, vocabulary and speech engine")} target=${target} request=${request}>
          ${advanced}
          <${DictationVoice} />
        <//>
        </div>
      `} />
      <h3 class="settings-heading" data-mac-section="about" tabindex="-1">${t("About")}</h3>
      <${AboutSection} info=${info} />
      <${LegacyDraftRecovery} auth=${auth} />
    </div>
  `;
}

// ── Team › Billing ────────────────────────────────────────────────────────────

function Billing({ settings }) {
  const [details, setDetails] = useState(false);
  const opener = useRef(null);
  const returning = useRef(false);
  useLayoutEffect(() => { if (!details && returning.current) { opener.current?.focus(); returning.current = false; } }, [details]);
  if (details) return html`<div class="settings-stack"><button type="button" class="link billing-details-link" onClick=${() => { returning.current = true; setDetails(false); }}>${t("Back to Billing")}</button><${BillingDetails} settings=${settings} /></div>`;
  return html`<${WorkspaceBillingPage} /><button type="button" class="link billing-details-link" ref=${opener} onClick=${() => setDetails(true)}>${t("Usage and payment settings")}</button>`;
}

function BillingDetails({ settings }) {
  const { account, error, saving, reading, reload, save } = settings;
  const [budget, setBudget] = useState(null);
  const [saved, setSaved] = useState(false);
  const shown = budget ?? account?.defaultBudgetUsd ?? "";
  const changed = account !== null && budget !== null && budget.trim() !== (account.defaultBudgetUsd ?? "");
  const submit = async (event) => {
    event.preventDefault();
    setSaved(false);
    if (await save({ defaultBudgetUsd: budget.trim() || null })) { setBudget(null); setSaved(true); }
  };
  return html`
    <${BillingPage} budget=${html`
      <h3 class="settings-heading">${t("Budget")}</h3>
      <${SectionCard} as="form" onSubmit=${submit} data-budget>
        <div class="setting">
          <div class="setting-text"><strong data-tooltip=${t("Stops new calls after the budget is reached. Calls already running may exceed it. Leave blank for no limit.")}>${t("Budget for each new chat")}</strong><span class="wrap ${error ? "is-alert" : ""}">${error ?? (saved ? t("Saved.") : t("Blank means no limit"))}</span></div>
          <span class="grant">US$</span>
          <input class="settings-input is-short" type="text" inputmode="decimal" aria-label=${t("Default chat budget in US dollars")} placeholder=${t("No limit")} value=${shown} disabled=${!account || saving} onInput=${(event) => { setBudget(event.target.value); setSaved(false); }} />
          <button type="submit" class="ui-button" data-variant="secondary" data-size="sm" disabled=${!changed || saving}>${saving ? html`<${Spinner} />` : t("Save")}</button>
        </div>
      </${SectionCard}>
    `} />
  `;
}

// ── Team › API ────────────────────────────────────────────────────────────────

function ApiPage() {
  return html`
    <div class="settings-stack">
      <${ApiKeys} />
      <${WebRow} title=${t("Usage and developer console")} page="api-keys" />
    </div>
  `;
}

// ── Body ──────────────────────────────────────────────────────────────────────

function Body(props) {
  return html`<${Section} ...${props} />`;
}

function Section({ section, auth, info, settings, context, workspaceName, onSection, target, request }) {
  if (section === "you") return html`<${YouPage} auth=${auth} settings=${settings} />`;
  if (section === "mac") return html`<${ThisMacPage} auth=${auth} info=${info} workspaceName=${workspaceName} target=${target} request=${request} />`;
  if (section === "computer-history") return html`<${ComputerHistory} context=${context} />`;
  if (section === "members") return html`<${Members} email=${auth?.email} />`;
  if (section === "plans") return html`<${Plans} workspaceName=${workspaceName} />`;
  if (section === "billing") return html`<${CloudGate} feature="Billing"><${Billing} settings=${settings} /></${CloudGate}>`;
  if (section === "api") return html`<${ApiPage} />`;
  if (section === "advanced") return html`<${ChildSections} parent="advanced" onSection=${onSection} />`;
  if (section === "automations") return html`<${Automations} key=${context.payload?.routine ?? "all"} openChat=${context.openChat} initialId=${context.payload?.routine ?? null} />`;
  if (section === "vaults") return html`<${Vaults} />`;
  if (section === "rules") return html`<${CloudGate} feature="Rules"><${Rules} /><${AllRules} without=${["hook"]} /><details class="settings-stack settings-disclosure" data-advanced-rules><summary><${Icon} name="lucide-chevron-right" size=${14} />${t("Advanced")}</summary><${Policies} /></details></${CloudGate}>`;
  if (section === "memory") return html`<${CloudGate} feature="Memory"><div class="library" data-in-settings data-library-section="memory"><${MemorySection} /></div></${CloudGate}>`;
  if (section === "import") return html`<${ImportPage} context=${context} />`;
  return html`<${YouPage} auth=${auth} settings=${settings} />`;
}

/** A parent section's page, as the web's Settings › Advanced: one row per section it opens. */
function ChildSections({ parent, onSection }) {
  return html`
    <${SectionCard} data-settings-children=${parent}>
      ${childSections(parent).map((entry) => html`
        <button type="button" key=${entry.id} class="setting setting-link" data-section-row=${entry.id} onClick=${() => onSection(entry.id)}>
          <span class="setting-icon"><${Icon} name=${entry.icon} size=${16} /></span>
          <span class="setting-text"><strong>${t(entry.title)}</strong></span>
          <${Icon} name="lucide-chevron-right" size=${16} />
        </button>
      `)}
    </${SectionCard}>
  `;
}

/** Settings as a page: the section list on the left, the chosen section beside it. */
export function SettingsPage({ payload, context }) {
  const resolveSection = (s) => {
    if (SECTION_ALIASES[s]) return SECTION_ALIASES[s];
    if (ALL.some((entry) => entry.id === s)) return s;
    return null;
  };
  const [section, setSection] = useState(() => resolveSection(payload?.section) ?? "you");
  const [target, setTarget] = useState(() => SECTION_ALIASES[payload?.section] === "mac" ? payload.section : null);
  const chooseSection = (next) => {
    const chosen = SECTION_ALIASES[next] ?? next;
    setTarget(null);
    setSection(chosen);
    if (chosen !== section) context.openPage("settings", { section: chosen });
  };
  const [auth, setAuth] = useState(() => recalled("settings:auth", null));
  const [info, setInfo] = useState(() => recalled("settings:info", null));
  const [workspace, setWorkspace] = useState(currentWorkspace);
  const [workspaceName, setWorkspaceName] = useState(() => recalled(`settings:workspace-name:${workspace ?? ""}`, null));
  useEffect(() => onWorkspaceChanged(setWorkspace), []);
  const macOnly = useMacOnlyMode();
  const cloudAvailable = macOnly === false;
  const [workspaceRead, setWorkspaceRead] = useState(null);
  const settings = useAccount(cloudAvailable);
  useEffect(() => {
    bridge.auth.state().then((next) => setAuth(keep("settings:auth", next)), () => {});
    bridge.app.info().then((next) => setInfo(keep("settings:info", next)), () => {});
    return bridge.on("auth:changed", setAuth);
  }, []);
  useEffect(() => {
    let live = true;
    const memory = `settings:workspace-name:${workspace ?? ""}`;
    setWorkspaceName(recalled(memory, null));
    if (!cloudAvailable) return () => { live = false; };
    bridge.threads.workspaces().then((wsList) => {
      if (!live || currentWorkspace() !== workspace) return;
      const ws = workspace ? wsList?.workspaces?.find((entry) => entry.slug === workspace) : wsList?.own;
      setWorkspaceName(keep(memory, ws?.name ?? null));
    }).catch(() => {}).finally(() => { if (live) setWorkspaceRead(workspace); });
    return () => { live = false; };
  }, [workspace, cloudAvailable]);
  useEffect(() => {
    const resolved = payload ? resolveSection(payload.section) : "you";
    if (resolved) { setSection(resolved); setTarget(SECTION_ALIASES[payload?.section] === "mac" ? payload.section : null); }
    else if (Object.hasOwn(MOVED, payload?.section ?? "")) context.openPage(...MOVED[payload.section]);
  }, [payload]);
  const translated = (entry) => ({ ...entry, title: t(entry.title), detail: entry.detail ? t(entry.detail) : entry.detail });
  const found = ALL.find((entry) => entry.id === section);
  const current = found ? translated(found) : found;
  const groups = SECTIONS.map((group) => (group.workspaceSeparator
    ? { separator: true, label: workspaceName ?? (macOnly !== true && workspaceRead !== workspace ? html`<span class="skeleton-bar" aria-hidden="true"></span>` : null) }
    : { ...group, label: group.label ? t(group.label) : group.label, items: (group.items ?? []).map(translated) }));
  return html`
    <${SettingsFrame} title=${t("Settings")} name="settings" groups=${groups} section=${litSection(section)} current=${current} onSection=${chooseSection} onBack=${context.leaveSettings}>
      <${Body} key=${`${auth?.email ?? ""}:${workspace}:${section}`} section=${section} auth=${auth} info=${info} settings=${settings} context=${context} workspaceName=${workspaceName} onSection=${chooseSection} target=${target} request=${payload} />
    </${SettingsFrame}>
  `;
}

registerPage({ id: "settings", title: t("Settings"), icon: "settings", nav: false, render: (context) => html`<${SettingsPage} payload=${context.payload} context=${context} />` });

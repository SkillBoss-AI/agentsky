import { html, useEffect, useRef, useState } from "htm/preact/standalone";
import * as bridge from "./bridge.mjs";
import { Icon } from "./icons.mjs";
import { Button, Dialog, StatePanel, Section } from "./parts.mjs";
import { t } from "./i18n.mjs";
import { afterAsk, fullDiskState, grantStates, systemAudioState } from "./mac-permissions-model.mjs";

export { fullDiskState, grantStates, systemAudioState };

// The grants AgentSky asks macOS for, always shown in full. Microphone and
// Speech Recognition are separate macOS switches, so they are separate rows.
const ROWS = [
  { key: "notifications", icon: "bell", title: "Notifications", why: "Replies and alerts" },
  { key: "microphone", icon: "mic", title: "Microphone", why: "Dictation and your voice in calls" },
  { key: "speech", icon: "lucide-file-text", title: "Speech Recognition", why: "Turns speech into text" },
  { key: "accessibility", icon: "lucide-mouse-pointer-click", title: "Accessibility", why: "Agents control apps" },
  { key: "screen", icon: "lucide-monitor", title: "Screen Recording", why: "Agents see app windows" },
];

/** Where in System Settings each grant is switched on, for the grants macOS only lets the person switch on there. */
export const GUIDES = {
  accessibility: { pane: "Privacy & Security › Accessibility" },
  screen: { pane: "Privacy & Security › Screen & System Audio Recording", reopen: true },
  speech: { pane: "Privacy & Security › Speech Recognition" },
  microphone: { pane: "Privacy & Security › Microphone" },
  notifications: { pane: "Notifications" },
};

/** One line under a row while the person works in System Settings for it. */
function PermissionGuide({ grantKey, onOpen }) {
  const guide = GUIDES[grantKey];
  if (!guide) return null;
  return html`
    <p class="permission-guide" data-permission-guide=${grantKey} role="status">
      ${t("In System Settings › {pane}, turn on AgentSky.", { pane: t(guide.pane) })}
      <button type="button" class="permission-guide-link" onClick=${onOpen}>${t("Open again")}</button>
      ${guide.reopen ? html`<button type="button" class="permission-guide-link" onClick=${() => bridge.thisMac.relaunch().catch(() => {})}>${t("Reopen AgentSky")}</button>` : null}
    </p>
  `;
}

/** Whether the screen can be lent now: the setting is on and macOS gave both grants. */
export function screenReady(state) {
  return state?.allowed === true && state.accessibility === true && state.screen === true;
}

/** The grants' live state, refreshed every 1.5 s and on window focus (System Settings changes them under it). */
function usePermissions(focus = null, start = false) {
  const [permissions, setPermissions] = useState(null);
  const [screen, setScreen] = useState(null);
  // A read macOS could not answer says so with Retry, instead of rows that silently show nothing is allowed.
  const [readFailed, setReadFailed] = useState({ permissions: false, screen: false });
  const reread = useRef(() => {});
  const [asked, setAsked] = useState({});
  const [guide, setGuide] = useState(focus);
  const [opened, setOpened] = useState(false);
  const [wechat, setWechat] = useState(null);
  const [located, setLocated] = useState(null);
  useEffect(() => {
    const read = () => {
      void bridge.permissions.state().then((value) => { setPermissions(value); setReadFailed((failed) => failed.permissions ? { ...failed, permissions: false } : failed); },
        () => setReadFailed((failed) => failed.permissions ? failed : { ...failed, permissions: true }));
      void bridge.thisMac.screenState().then((value) => { setScreen(value); setReadFailed((failed) => failed.screen ? { ...failed, screen: false } : failed); },
        () => setReadFailed((failed) => failed.screen ? failed : { ...failed, screen: true }));
    };
    reread.current = read;
    // WeChat's look runs the helper, so it is read on open and on return from System Settings, not every tick.
    const look = () => {
      void bridge.wechat?.status?.().then((status) => {
        setWechat(status);
        if (status && status.enabled !== false) void bridge.wechat.locate().then(setLocated, () => {});
      }, () => {});
    };
    read();
    look();
    const timer = setInterval(read, 1500);
    window.addEventListener("focus", read);
    window.addEventListener("focus", look);
    return () => { clearInterval(timer); window.removeEventListener("focus", read); window.removeEventListener("focus", look); };
  }, []);
  const systemAudio = systemAudioState(permissions);
  const fullDisk = fullDiskState(wechat, located);
  const allow = async (key) => {
    setAsked((earlier) => ({ ...earlier, [key]: true }));
    if (key === "notifications" || key === "microphone" || key === "speech") {
      const answered = await (key === "notifications" ? bridge.permissions.enableNotifications() : bridge.permissions.enableSpeech()).catch(() => permissions);
      setPermissions(answered);
      const next = afterAsk(key, grantStates(answered, screen)[key]);
      if (next.guide) setGuide(key);
      if (next.openSettings) {
        setOpened(true);
        void bridge.permissions.openSettings({ pane: key }).catch(() => {});
      }
    } else {
      // Ensure the screen-control setting is on before asking for its grants.
      if (screen?.allowed !== true) await bridge.thisMac.allowScreen({ allowed: true }).catch(() => {});
      setGuide(key);
      setOpened(true);
      setScreen(await bridge.thisMac.grantScreen({ which: key }).catch(() => screen));
    }
  };
  const openSettings = (key) => {
    setGuide(key);
    setOpened(true);
    if (key === "accessibility" || key === "screen") return bridge.thisMac.grantScreen({ which: key }).then(setScreen, () => {});
    return bridge.permissions.openSettings({ pane: key }).catch(() => {});
  };
  useEffect(() => {
    if (!start || !focus) return;
    if (focus === "systemAudio") void openSettings(focus);
    else void allow(focus);
  }, []);
  const states = grantStates(permissions, screen);
  const guiding = guide && states[guide] !== "on" ? guide : null;
  return { states, systemAudio, fullDisk, screen, asked, allow, openSettings, guiding, opened, readFailed: readFailed.permissions || readFailed.screen, retry: () => reread.current() };
}

/** One settings row per grant with live macOS state. */
function PermissionRows({ grants, notifications = true }) {
  const { states, systemAudio, fullDisk, asked, allow, openSettings, guiding, opened, readFailed = false, retry = () => {} } = grants;
  const rows = notifications ? ROWS : ROWS.filter(({ key }) => key !== "notifications");
  const next = rows.find(({ key }) => states[key] !== "on" && states[key] !== "off" && !asked[key])?.key;
  return html`
    <${Section} class="mac-permissions-rows">
      ${readFailed ? html`<${StatePanel} kind="error" inline title=${t("This Mac's permissions could not be read.")}
        action=${html`<${Button} size="sm" variant="secondary" data-permissions-retry onClick=${retry}>${t("Try again")}</${Button}>`} />` : null}
      ${rows.map(({ key, icon, title, why }) => html`
        <div key=${key} class="setting" data-permission=${key} data-permission-state=${states[key]}>
          <span class=${`setting-icon ${states[key] === "on" ? "is-on" : ""}`}><${Icon} name=${icon} size=${16} /></span>
          <div class="setting-text"><strong>${t(title)}</strong>
            <span>${t(why)}</span>
          </div>
          ${guiding === key ? html`<span class="grant">${t("Waiting…")}</span>` : states[key] === "on"
            ? html`<span class="grant is-on" role="status"><${Icon} name="check" size=${12} /> ${t("Allowed")}</span>`
            : states[key] === "off"
              ? html`<${Button} size="sm" variant="secondary" onClick=${() => openSettings(key)}>${t("Open Settings")}</${Button}>`
              : html`<${Button} size="sm" variant=${key === next ? "default" : "secondary"} onClick=${() => (asked[key] ? openSettings(key) : allow(key))}>${t(asked[key] ? "Open Settings" : "Allow")}</${Button}>`}
        </div>
        ${guiding === key ? html`<${PermissionGuide} grantKey=${key} onOpen=${() => openSettings(key)} />` : null}
      `)}
      <div class="setting" data-permission="systemAudio" data-permission-state=${systemAudio}>
        <span class=${`setting-icon ${systemAudio === "on" ? "is-on" : ""}`}><${Icon} name="lucide-audio-lines" size=${16} /></span>
        <div class="setting-text"><strong data-tooltip=${systemAudio === "on" ? null : t("macOS asks the first time a call is recorded.")}>${t("System Audio")}</strong>
          <span>${t("The other side's voice in a call")}</span>
        </div>
        ${systemAudio === "on"
          ? html`<span class="grant is-on" role="status"><${Icon} name="check" size=${12} /> ${t("Allowed")}</span>`
          : html`<${Button} size="sm" variant="secondary" onClick=${() => openSettings("systemAudio")}>${t("Open Settings")}</${Button}>`}
      </div>
      ${fullDisk === null ? null : html`
        <div class="setting" data-permission="fullDiskAccess" data-permission-state=${fullDisk}>
          <span class=${`setting-icon ${fullDisk === "on" ? "is-on" : ""}`}><${Icon} name="lucide-lock" size=${16} /></span>
          <div class="setting-text"><strong data-tooltip=${fullDisk === "on" ? null : t("Turn on AgentSky in System Settings.")}>${t("Full Disk Access")}</strong>
            <span>${t("The WeChat chats you choose")}</span>
          </div>
          ${fullDisk === "on"
            ? html`<span class="grant is-on" role="status"><${Icon} name="check" size=${12} /> ${t("Allowed")}</span>`
            : html`<${Button} size="sm" variant="secondary" onClick=${() => openSettings("fullDiskAccess")}>${t("Open Settings")}</${Button}>`}
        </div>
      `}
    </${Section}>
  `;
}

/**
 * The macOS grants on one sheet, with live status. Asked for by an agent that needs one grant (`focus`), it shows just
 * that grant: what it is for, the steps and one button, with the full list a click away. From first run and Settings ›
 * Permissions it shows every grant.
 */
export function MacPermissions({ onClose, onDone, focus = null, start = false }) {
  const grants = usePermissions(focus, start);
  const all = Object.values(grants.states).every((state) => state === "on");
  const done = () => (onDone ?? onClose)?.(screenReady(grants.screen));
  const one = ROWS.find(({ key }) => key === focus);
  if (one) return html`<${FocusedPermission} row=${one} grants=${grants} onClose=${onClose} onDone=${done} />`;
  return html`
    <${Dialog} title=${t("Permissions")} description=${t("macOS asks once for each.")} onClose=${onClose} class="mac-permissions"
      footer=${all ? html`<${Button} onClick=${done}>${t("Done")}</${Button}>` : html`<${Button} variant="ghost" onClick=${done}>${t("Later")}</${Button}>`}>
      <${PermissionRows} grants=${grants} />
    <//>
  `;
}

/** One grant an agent is waiting for: what it is for, where to switch it on, and the button that goes there. */
function FocusedPermission({ row, grants, onClose, onDone }) {
  const { states, allow, openSettings, asked } = grants;
  const guide = GUIDES[row.key];
  const on = states[row.key] === "on";
  const waiting = !on && asked[row.key];
  useEffect(() => {
    if (!on) return;
    const timer = setTimeout(onDone, 900);
    return () => clearTimeout(timer);
  }, [on]);
  const act = () => (asked[row.key] || states[row.key] === "off" ? openSettings(row.key) : allow(row.key));
  return html`
    <${Dialog} title=${t("Turn on {name}", { name: t(row.title) })} onClose=${onClose} class="mac-permission-one"
      footer=${on ? null : html`
        <${Button} variant="ghost" onClick=${onClose}>${t("Not now")}</${Button}>
        <${Button} variant=${waiting ? "secondary" : "default"} data-permission-open onClick=${act}>${t(waiting ? "Open again" : "Open Settings")}</${Button}>`}>
      ${on
        ? html`<p class="mac-permission-one-status is-on" role="status"><${Icon} name="check" size=${14} /> ${t("{name} is on.", { name: t(row.title) })}</p>`
        : html`<p class="mac-permission-one-where" data-permission-guide=${row.key}>${t(guide?.pane ?? row.title)}</p>
          ${waiting ? html`<p class="mac-permission-one-status" role="status"><span class="mac-permission-one-dot"></span>${t("Waiting…")}</p>` : null}`}
    <//>
  `;
}

/** The permissions section shown inline inside Settings › Permissions. */
export function PermissionsSection({ notifications = true }) {
  return html`<${MacPermissionsInline} notifications=${notifications} />`;
}

function MacPermissionsInline({ notifications }) {
  const grants = usePermissions();
  return html`<${PermissionRows} grants=${grants} notifications=${notifications} />`;
}

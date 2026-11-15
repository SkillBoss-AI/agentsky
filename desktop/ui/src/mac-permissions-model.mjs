/**
 * What the Permissions list says about each macOS grant, as pure functions.
 *
 * Separated from the component (the `dictation-model.mjs` pattern) because the
 * rule these encode — which grants a sheet can wait for, and which it cannot —
 * is the part worth testing, and the component cannot be imported outside the
 * renderer.
 */

/** Every grant AgentSky asks macOS for, as on, off (macOS refused: only its settings pane can change it) or not asked yet. */
export function grantStates(permissions, screen) {
  const one = (value) => (value === "granted" ? "on" : value === "denied" || value === "restricted" ? "off" : "ask");
  return {
    notifications: one(permissions?.notifications),
    microphone: one(permissions?.microphone),
    speech: one(permissions?.speech),
    accessibility: screen?.accessibility === true ? "on" : "ask",
    screen: screen?.screen === true ? "on" : "ask",
  };
}

/**
 * What a row does once AgentSky has asked macOS for `key` and macOS answered
 * `state`. A row reads Allowed only when macOS reports the grant on; until
 * then the person is told what to do: the steps under the row, and System
 * Settings opened at the pane when macOS will not ask again by itself.
 * Notifications are the exception while still undecided: macOS answers
 * through a banner of its own, so the steps show but no pane opens over it.
 */
export function afterAsk(key, state) {
  if (state === "on") return { guide: false, openSettings: false };
  if (key === "notifications" && state === "ask") return { guide: true, openSettings: false };
  return { guide: true, openSettings: true };
}

/**
 * Whether macOS has let AgentSky hear the other side of a call.
 *
 * Deliberately not part of `grantStates`. macOS exposes no reader for
 * audio-capture consent — a process tap without it returns silence and reports
 * no error — and no API to request it: it is granted in macOS's own prompt the
 * first time a call is recorded. So the only honest "Allowed" is having once
 * heard real far-side audio, which the main process remembers.
 *
 * Were it inside `grantStates`, every surface that waits for all grants to be
 * on — the first-run sheet's Get Started, the permissions dialog's Done —
 * would wait forever for one no button of theirs can collect.
 */
export function systemAudioState(permissions) {
  return permissions?.systemAudio === "granted" ? "on" : "ask";
}

/**
 * Whether macOS lets AgentSky read WeChat's files (Full Disk Access), for the
 * WeChat plugin: null when the row does not apply (the plugin is off, or
 * WeChat is not on this Mac), "on" once the helper could look, "ask" otherwise.
 *
 * Like System Audio it stays out of `grantStates`: macOS has no prompt an app
 * can raise for it, only its settings pane, so a sheet must not wait on it.
 */
export function fullDiskState(wechat, located) {
  if (!wechat || wechat.enabled === false) return null;
  const access = located?.access ?? wechat.access ?? null;
  if (access === "missing") return null;
  return access === "ok" ? "on" : "ask";
}

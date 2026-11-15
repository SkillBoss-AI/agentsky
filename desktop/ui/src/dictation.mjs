import { html, useEffect, useRef, useState } from "htm/preact/standalone";
import * as bridge from "./bridge.mjs";
import { Icon } from "./icons.mjs";
import { Button } from "./parts.mjs";
import { StatusBar } from "./status-bar.mjs";
import { dictationBlocked, dictationFailure, dictationState, languageMark, takeClock } from "./dictation-model.mjs";
import { t } from "./i18n.mjs";

/** A bridge call's value, or null when it was refused. */
async function value(call, payload) {
  const answer = await call(payload).catch(() => null);
  return answer?.ok ? answer.value : null;
}

/**
 * Dictation into a text field. `toggle` starts or stops a take on this Mac;
 * `onText` gets the take's words as they firm up. While a take runs the hook
 * also carries the input's loudness for the level meter, when it started, the
 * language it listens for, and why the last take failed, if it did.
 */
export function useDictation(onText, { onRestart = () => {} } = {}) {
  const [take, setTake] = useState(null);
  const takeRef = useRef(null);
  const restart = useRef(false);
  const restarted = useRef(onRestart);
  restarted.current = onRestart;
  const [level, setLevel] = useState(0);
  const [startedAt, setStartedAt] = useState(null);
  const [locale, setLocale] = useState(null);
  const [error, setError] = useState(null);
  const [stopping, setStopping] = useState(false);
  const [grants, setGrants] = useState(null);
  const heard = useRef(false);
  const cancelled = useRef(false);
  const finishing = useRef(false);
  const latest = useRef(onText);
  latest.current = onText;
  useEffect(() => () => { if (takeRef.current) bridge.dictation.cancel({ id: takeRef.current }); }, []);
  useEffect(() => {
    return bridge.on("dictation:event", (message) => {
      if (message.id !== takeRef.current) return;
      if (message.type === "listening") {
        setStartedAt(Date.now());
        if (message.locale) setLocale(message.locale);
      }
      if (message.type === "level") setLevel(message.level ?? 0);
      if (!cancelled.current && (message.type === "partial" || message.type === "final")) {
        if (message.text) heard.current = true;
        latest.current(message.text ?? "");
      }
      if (message.type === "error") {
        setError(dictationFailure(message));
        void bridge.permissions.state().then(setGrants, () => {});
      }
      // A notice (the chosen microphone is gone, the chosen model isn't downloaded) does not stop the take; it shows quietly after it.
      if (message.type === "notice") setError((current) => current ?? { code: message.code, text: message.message, pane: null, quiet: true });
      if (message.type === "end") {
        takeRef.current = null;
        setTake(null);
        setLevel(0);
        setStartedAt(null);
        setStopping(false);
        if (!heard.current && !cancelled.current && !restart.current) setError((current) => current ?? dictationFailure({ code: "no_speech" }));
        if (restart.current && !cancelled.current && !finishing.current) {
          restart.current = false;
          restarted.current();
          begin();
        }
      }
    });
  }, []);
  useEffect(() => {
    void value(bridge.dictation.language).then((answer) => { if (answer) setLocale(answer.locale); });
    const read = () => bridge.permissions.state().then(setGrants, () => {});
    void read();
    window.addEventListener("focus", read);
    return () => window.removeEventListener("focus", read);
  }, []);
  const begin = () => {
    const id = crypto.randomUUID();
    heard.current = false;
    cancelled.current = false;
    finishing.current = false;
    setError(null);
    takeRef.current = id;
    setTake(id);
    bridge.dictation.start({ id });
  };
  const blocked = dictationBlocked(grants);
  const openSettings = (pane) => bridge.permissions.openSettings({ pane }).catch(() => {});
  return {
    state: startedAt ? "listening" : take ? "starting" : blocked ? "blocked" : "idle",
    blocked,
    openSettings,
    listening: take !== null,
    stopping,
    level,
    startedAt,
    locale,
    error,
    dismissError() {
      setError(null);
    },
    stop() {
      const id = takeRef.current;
      if (!id) return;
      finishing.current = true;
      restart.current = false;
      setStopping(true);
      bridge.dictation.stop({ id });
    },
    /** Ends the take and gives back nothing of it; the caller restores its draft. */
    cancel() {
      const id = takeRef.current;
      if (!id) return;
      cancelled.current = true;
      finishing.current = true;
      restart.current = false;
      bridge.dictation.cancel({ id });
    },
    toggle() {
      if (takeRef.current) {
        finishing.current = true;
        restart.current = false;
        setStopping(true);
        bridge.dictation.stop({ id: takeRef.current });
      } else if (blocked) void openSettings(blocked.pane);
      else begin();
    },
    /** Switches the language and, while a take runs, keeps what it heard and listens on in the new one. */
    async switchLanguage() {
      const id = takeRef.current;
      const answer = await value(bridge.dictation.language);
      const current = answer?.locale ?? locale ?? "en-US";
      const next = languageMark(current) === "中" ? "en-US" : "zh-CN";
      const saved = await value(bridge.dictation.setLanguage, { language: next });
      if (saved) setLocale(saved.locale);
      if (id && takeRef.current === id && !cancelled.current && !finishing.current) {
        restart.current = true;
        bridge.dictation.stop({ id: takeRef.current });
      }
      return next;
    },
  };
}

const WAVE_BARS = 140;

/**
 * A take in progress, in place of the composer's toolbar: the input's level as
 * a fine waveform moving right to left, how long it has run, the language with
 * a one-click switch, and two round buttons, discard and keep.
 */
export function DictationControls({ dictation, onCancel, onDone, onLanguage }) {
  const [now, setNow] = useState(Date.now());
  const wave = useRef(Array(WAVE_BARS).fill(0));
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, []);
  wave.current = [...wave.current.slice(1), dictation.level];
  return html`
    <div class="dictation-controls" role="status" aria-live="polite" aria-label=${t("Dictating")} data-dictation-controls>
      <span class="dictation-wave" aria-hidden="true">
        ${wave.current.map((level, index) => html`<i key=${index} style=${`--level:${level.toFixed(2)}`}></i>`)}
      </span>
      <span class=${`dictation-state ${dictationState(dictation) === "Too loud" ? "is-loud" : ""}`}>${dictationState(dictation)}</span>
      <span class="dictation-clock">${dictation.startedAt ? takeClock(now - dictation.startedAt) : "0:00"}</span>
      <button type="button" class="dictation-language" data-tooltip=${t("Switch language")} aria-label=${t("Listening in {value}. Switch language", { value: languageMark(dictation.locale) === "中" ? "Chinese" : "English" })} onClick=${onLanguage}>${languageMark(dictation.locale)}</button>
      <button type="button" class="composer-icon dictation-cancel" aria-label=${t("Discard dictation")} data-tooltip=${t("Discard (Esc)")} onClick=${onCancel}><${Icon} name="lucide-x" size=${16} /></button>
      <button type="button" class="ui-button dictation-done" data-variant="default" data-size="icon-sm" aria-label=${t("Keep dictation")} data-tooltip=${t("Done (Return)")} onClick=${onDone}><${Icon} name="lucide-check" size=${16} stroke=${2.5} /></button>
    </div>
  `;
}

/** Why the last take stopped, in one quiet line, with the System Settings pane that fixes it or Try Again. */
export function DictationNotice({ dictation, onRetry }) {
  if (dictation.listening || !dictation.error) return null;
  const { code, text, pane, retry, quiet } = dictation.error;
  return html`
    <${StatusBar} class="dictation-notice" placement="composer" tone=${quiet ? "warning" : "danger"} mark="lucide-mic" label=${text} role=${quiet ? "status" : "alert"} data-dictation-error=${code} onDismiss=${dictation.dismissError}>
      ${retry && onRetry ? html`<${Button} variant=${pane ? "ghost" : "default"} size="sm" onClick=${onRetry}>${t("Try again")}</${Button}>` : null}
      ${pane ? html`<${Button} size="sm" onClick=${() => void dictation.openSettings(pane)}>${t("Open Settings")}</${Button}>` : null}
    </${StatusBar}>
  `;
}

const shortcutTargets = [];

/**
 * ⌘E dictates into the composer last used (Orca's shortcut): a tap starts or
 * stops a take, and holding it past half a second makes it push-to-talk, the
 * take ending when the key comes up. `target` is the composer's
 * `{ toggle, stop, listening }`, read fresh on every key.
 */
export function useDictationShortcut(target, card) {
  const latest = useRef(target);
  latest.current = target;
  useEffect(() => {
    const entry = { get: () => latest.current };
    shortcutTargets.push(entry);
    const promote = () => {
      const at = shortcutTargets.indexOf(entry);
      if (at >= 0) shortcutTargets.splice(at, 1);
      shortcutTargets.push(entry);
    };
    const node = card?.current;
    node?.addEventListener("focusin", promote);
    let pressedAt = 0;
    let startedHere = false;
    const down = (event) => {
      if (shortcutTargets[shortcutTargets.length - 1] !== entry) return;
      if (!event.metaKey || event.altKey || event.ctrlKey || event.shiftKey || event.key.toLowerCase() !== "e") return;
      event.preventDefault();
      if (event.repeat) return;
      const current = latest.current;
      startedHere = !current.listening;
      pressedAt = Date.now();
      current.toggle();
    };
    const up = (event) => {
      if (!startedHere || event.key.toLowerCase() !== "e") return;
      startedHere = false;
      if (Date.now() - pressedAt > 500) latest.current.stop();
    };
    window.addEventListener("keydown", down, true);
    window.addEventListener("keyup", up, true);
    return () => {
      const at = shortcutTargets.indexOf(entry);
      if (at >= 0) shortcutTargets.splice(at, 1);
      node?.removeEventListener("focusin", promote);
      window.removeEventListener("keydown", down, true);
      window.removeEventListener("keyup", up, true);
    };
  }, []);
}

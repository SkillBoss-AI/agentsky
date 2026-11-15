// What dictation shows, apart from the hook so it can be tested without the page.

/** What each failure means and what fixes it, in a few words; `pane` opens that System Settings pane. */
const FAILURES = {
  mic_denied: { text: "Microphone access is off for AgentSky.", pane: "microphone" },
  speech_denied: { text: "Speech Recognition is off for AgentSky.", pane: "speech" },
  no_recognizer: { text: "This Mac can't dictate in this language.", pane: "dictation" },
  recognizer_unavailable: { text: "Dictation isn't available right now.", pane: "dictation" },
  no_input: { text: "No microphone found." },
  busy: { text: "Dictation is already running in another chat." },
  no_speech: { text: "No speech detected.", quiet: true },
};

/** The failure line for an error event: what happened and the one thing to do about it. */
export function dictationFailure(event) {
  const known = FAILURES[event?.code];
  if (known) return { code: event.code, ...known };
  const detail = typeof event?.message === "string" && event.message.trim() ? event.message.trim().replace(/\.$/, "") : "Dictation stopped";
  return { code: event?.code ?? "failed", text: `${detail}.`, retry: true };
}

/** Whether macOS has refused dictation outright (the button then opens System Settings), from the permissions report. */
export function dictationBlocked(grants) {
  if (!grants) return null;
  if (grants.microphone === "denied" || grants.microphone === "restricted") return dictationFailure({ code: "mic_denied" });
  if (grants.speech === "denied" || grants.speech === "restricted") return dictationFailure({ code: "speech_denied" });
  return null;
}

/** How long a take has run, as the controls show it: "0:07", "1:42". */
export function takeClock(ms) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/** The short name of a dictation language for the controls' toggle: 中 for every Chinese, else the language code. */
export function languageMark(locale) {
  const code = String(locale ?? "").split("-")[0].toLowerCase();
  if (code === "zh" || code === "yue") return "中";
  return code ? code.toUpperCase() : "EN";
}

/** What a take is doing, in one word or two, as Orca says it: starting, listening, hearing speech, too loud, or finishing. */
export function dictationState({ startedAt, stopping, level }) {
  if (stopping) return "Processing…";
  if (!startedAt) return "Starting…";
  if (level >= 0.97) return "Too loud";
  if (level > 0.35) return "Speaking";
  return "Listening";
}

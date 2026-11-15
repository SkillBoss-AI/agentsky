import { html, useEffect, useState } from "htm/preact/standalone";
import { meetingNotes as bridge, on } from "./bridge.mjs";
import { Icon } from "./icons.mjs";
import { openPage } from "./pages.mjs";
import { Button, ConfirmDialog } from "./parts.mjs";
import { StatusBar } from "./status-bar.mjs";
import { t } from "./i18n.mjs";
import { callsFromStatus, nextCalls, withoutEnded } from "./meeting-notes-model.mjs";

/**
 * Says a call is being noted while it is still going.
 *
 * It lives in the shell rather than in the conversation panel because a call
 * happens whether or not a chat is on screen — a panel tied to a conversation
 * would show nothing at the moment it matters. It is also how the person knows
 * recording is on, which they need before telling the other side. Once a call
 * hangs up it stops saying so and leads to the note instead. Without a call it
 * can show the one-time notice that call notes are on.
 */
const NOTE_READY_SHOWN_MS = 6000;

export function MeetingLive() {
  const [calls, setCalls] = useState({});
  const [notice, setNotice] = useState(false);
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    let current = true;
    const stop = on("meeting-notes:event", (event) => {
      if (!current || !event) return;
      setCalls((previous) => nextCalls(previous, event));
    });
    bridge.status().then((state) => {
      if (!current) return;
      setCalls((previous) => callsFromStatus(previous, state));
      if (state?.noticeDue) setNotice(true);
    }, () => {});
    const stopAuth = on("auth:changed", () => setCalls(withoutEnded));
    return () => { current = false; stop?.(); stopAuth?.(); };
  }, []);

  const dismiss = () => {
    setNotice(false);
    void bridge.set({ noticeSeen: true }).catch(() => {});
  };
  const allNotes = (variant) => html`<${Button} variant=${variant} size="sm" data-meeting-all-notes
    onClick=${() => openPage("library", { section: "meetings", resetQuery: true })}><${Icon} name="lucide-file-text" size=${16} />${t("See notes")}</${Button}>`;
  const live = Object.values(withoutEnded(calls));
  const ended = Object.values(calls).filter((call) => call.ended);
  // A note that is ready is news, not a state: it says so briefly and goes. The Mac's notification and Files keep it.
  const ready = live.length === 0 && ended.length > 0 && !ended.some((call) => call.ended === "finishing");
  useEffect(() => {
    if (!ready) return undefined;
    const timer = setTimeout(() => setCalls(withoutEnded), NOTE_READY_SHOWN_MS);
    return () => clearTimeout(timer);
  }, [ready]);
  const skip = (call) => void bridge.skip({ id: call.id }).catch(() => {});
  const unskip = (call) => void bridge.unskip({ id: call.id }).catch(() => {});
  // A recording the person started by hand is theirs to finish: stop keeps its note. A detected call's stop drops it.
  const stopCall = (call) => (call.manual ? void bridge.stopRecord().catch(() => {}) : skip(call));
  const turnOff = async () => {
    setConfirming(false);
    setNotice(false);
    await Promise.allSettled(live.filter((call) => !call.skipped).map((call) => bridge.skip({ id: call.id })));
    void bridge.set({ enabled: false, noticeSeen: true }).catch(() => {});
  };
  const confirmOff = confirming ? html`
    <${ConfirmDialog} title=${t("Turn off call notes?")} description=${t("Later calls won't be noted. You can turn them back on in Plugins › Meetings.")}
      confirmLabel=${t("Turn off")} onConfirm=${() => void turnOff()} onClose=${() => setConfirming(false)} data-meeting-turn-off />` : null;

  const bar = (props, actions) => html`<${StatusBar} class="meeting-live" placement="float" ...${props}>${actions}</${StatusBar}>`;

  if (live.length === 0 && ended.length > 0) {
    const finishing = ended.some((call) => call.ended === "finishing");
    const apps = [...new Set(ended.map((call) => call.app).filter(Boolean))].join(", ");
    const note = ended.length === 1 ? ended[0].note : null;
    const seeNote = () => {
      openPage("library", note ? { section: "meetings", file: note } : { section: "meetings", resetQuery: true });
      setCalls(withoutEnded);
    };
    return bar({
      busy: finishing, role: "status", tone: finishing ? "info" : "success",
      label: t(finishing ? "Finishing your {apps} note" : "Your {apps} note is ready", { apps }),
      onDismiss: () => setCalls(withoutEnded), dismissProps: { "data-meeting-dismiss": true },
      "data-meeting-live": true, "data-state": finishing ? "finishing" : "ready",
    }, html`<${Button} size="sm" data-meeting-see-note onClick=${seeNote}><${Icon} name="lucide-file-text" size=${16} />${t("See notes")}</${Button}>`);
  }

  if (live.length === 0) {
    if (!notice) return confirmOff;
    return html`
      ${bar({ tone: "info", mark: "lucide-mic", role: "status", label: t("Call notes are on"), detail: t("Stop any call from the bar."), "data-meeting-notice": true, "data-state": "recording" }, html`
        <${Button} variant="ghost" size="sm" onClick=${() => setConfirming(true)}>${t("Turn off")}</${Button}>
        <${Button} size="sm" onClick=${dismiss}>${t("OK")}</${Button}>`)}
      ${confirmOff}`;
  }

  if (live.every((call) => call.skipped)) {
    return bar({ tone: "info", mark: "dot", label: t("Not noting"), tooltip: t("The audio is deleted when the call ends."), "data-meeting-live": true, "data-state": "skipped" }, html`
      ${allNotes("ghost")}
      <${Button} size="sm" onClick=${() => live.forEach(unskip)}><${Icon} name="lucide-play" size=${16} />${t("Resume")}</${Button}>`);
  }

  const noting = live.filter((call) => !call.skipped);
  const recording = noting.some((call) => call.recording);
  const needsAccess = noting.some((call) => !call.recording);
  const problems = noting.map((call) => call.problem).filter(Boolean);
  const state = problems.length ? "problem" : needsAccess ? "access" : recording ? "recording" : "idle";
  const apps = noting.map((call) => call.app).filter(Boolean).join(", ");
  const statusLabel = { problem: t("Notes may be incomplete"), access: t("Audio access needed"), recording: t("Taking notes"), idle: t("In a call") }[state];
  const byHand = noting.length > 0 && noting.every((call) => call.manual);
  const label = byHand && state === "recording" ? t("Recording this meeting") : apps ? state === "recording" ? t("Taking notes in {apps}", { apps }) : `${statusLabel} — ${apps}` : statusLabel;
  const tone = { problem: "default", access: "default", recording: "info", idle: "info" }[state];
  const detail = [...new Set(problems.map((problem) => t(problem)))];
  if (needsAccess) detail.push(t("The other side is not being recorded — AgentSky needs permission to record system audio."));
  const note = noting.find((call) => call.note)?.note ?? null;
  const seeNotes = note ? html`<${Button} size="sm" data-meeting-see-note
    onClick=${() => openPage("library", { section: "meetings", file: note })}><${Icon} name="lucide-file-text" size=${16} />${t("See notes")}</${Button}>` : allNotes("default");
  return bar({ tone, mark: tone === "info" ? "dot" : undefined, pulse: state === "recording", label, detail, role: detail.length ? "status" : undefined, "data-meeting-live": true, "data-state": state }, html`
    ${seeNotes}
    ${byHand
      ? html`<${Button} variant="secondary" size="sm" data-meeting-stop-record onClick=${() => noting.forEach(stopCall)}><${Icon} name="stop" size=${14} filled />${t("Stop and save")}</${Button}>`
      : html`<${Button} variant="secondary" size="icon-sm" class="status-bar-stop" data-meeting-skip aria-label=${t("Stop recording")} data-tooltip=${t("Stop recording")} onClick=${() => noting.forEach(stopCall)}><${Icon} name="stop" size=${14} filled /></${Button}>`}`);
}

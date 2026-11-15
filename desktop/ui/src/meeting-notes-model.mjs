import { marked } from "marked";

/**
 * The calls under way after one call-notes event, keyed by call id so two
 * calls at once never share a state. Each call is
 * `{ id, app, startedAt, recording, problem }`.
 */
export function nextCalls(calls, event) {
  if (!event) return calls;
  if (event.type === "call-start" && event.id) {
    return { ...withoutReady(calls), [event.id]: { id: event.id, app: event.app, note: event.note, startedAt: event.startedAt, recording: !event.recordingFailed, problem: null, skipped: false, manual: event.manual === true } };
  }
  if ((event.type === "call-skipped" || event.type === "call-unskipped") && event.id && calls[event.id]) {
    return { ...calls, [event.id]: { ...calls[event.id], skipped: event.type === "call-skipped", note: event.type === "call-skipped" ? null : calls[event.id].note } };
  }
  if (event.type === "error" && event.callId && calls[event.callId]) {
    return { ...calls, [event.callId]: { ...calls[event.callId], problem: event.message } };
  }
  if (event.type === "call-finishing" && event.id) {
    return { ...calls, [event.id]: endedCall(calls[event.id], event, "finishing") };
  }
  if (event.type === "call-end" && event.id) {
    const { [event.id]: call, ...rest } = calls;
    return call && !call.skipped && !event.skipped && event.note ? { ...rest, [event.id]: endedCall(call, event, "ready") } : rest;
  }
  if (event.type === "stopped") return Object.fromEntries(Object.entries(calls).filter(([, call]) => call.ended));
  return calls;
}

function endedCall(call, { id, app, note, startedAt }, ended) {
  return { recording: true, problem: null, skipped: false, ...call, id, app: call?.app ?? app, startedAt: call?.startedAt ?? startedAt, note: note ?? call?.note ?? null, ended };
}

function withoutReady(calls) {
  return Object.fromEntries(Object.entries(calls).filter(([, call]) => call.ended !== "ready"));
}

/** The calls still under way, once every call that has hung up is left out. */
export function withoutEnded(calls) {
  return Object.fromEntries(Object.entries(calls).filter(([, call]) => !call.ended));
}

/** Whether a call is still writing this note, so it reads as it grows and nothing else may start on it yet. */
/** The part of a note its call writes; the person's own notes sit under it and are edited apart. */
export function generatedNote(markdown) {
  const text = String(markdown ?? "");
  const begin = "<!-- meeting-note:begin -->";
  const start = text.indexOf(begin);
  const end = text.indexOf("<!-- meeting-note:end -->", start);
  return start >= 0 && end > start ? text.slice(start + begin.length, end).trimStart() : text;
}

export function noteInProgress(status, file) {
  return [...(status?.calls ?? []), ...(status?.finishing ?? [])].some((call) => call.note === file);
}

/** The calls a status read reports, in the shape `nextCalls` keeps, keeping any problem already shown. */
export function callsFromStatus(calls, status) {
  const next = Object.fromEntries(Object.entries(calls).filter(([, call]) => call.ended === "ready"));
  for (const call of status?.calls ?? []) {
    next[call.id] = calls[call.id] ?? { id: call.id, app: call.app, note: call.note, startedAt: call.startedAt, recording: call.recording !== false, problem: null, skipped: call.skipped === true, manual: call.manual === true };
  }
  for (const call of status?.finishing ?? []) {
    next[call.id] = calls[call.id]?.ended ? calls[call.id] : endedCall(calls[call.id], call, "finishing");
  }
  return next;
}

/** Where the notes go, in one line, from the call-notes status. */
export function notesSubtitle(status) {
  if (!status?.enabled) return "Off. Turn on the Meetings plugin in Plugins to note calls here.";
  if (!status.signedIn) return "Calls this Mac noticed. Sign in and each new note is also shared with your workspace as a document.";
  return "Calls this Mac noticed. Each note is also shared with your workspace as a document, and reaches the workspace's CRM when someone from outside was on the call.";
}

/** Where a note went: its shared document (an artifact), an older copy in the workspace's files, or nowhere yet. */
export function driveLine(note) {
  if (note.shared?.artifactId) return note.shared.uploaded === false ? "Changed here and in the shared document" : "Shared with your workspace";
  if (note.shared?.uploaded === true) return "In the workspace's files";
  if (note.shared?.uploaded === false) return "Not shared with your workspace yet";
  return "On this Mac only";
}


/** The facts line as visible text in a Library row; parsing never renders HTML. */
export function factsPreview(facts) {
  const visible = (tokens) => tokens.map((token) => {
    if (token.tokens) return visible(token.tokens);
    if (token.type === "space" || token.type === "br") return " ";
    return token.text ?? token.raw ?? "";
  }).join("");
  return visible(marked.lexer(String(facts ?? ""))).replace(/\s+/g, " ").trim();
}


/** The compact sharing state used beside a meeting note's modification date. */
export function noteShareStatus(note) {
  if (note.shared?.uploaded === false) return (note.shared.artifactId || note.shared.id) ? "Unsynced changes" : "Not shared yet";
  if (note.shared?.artifactId || note.shared?.uploaded === true) return "Shared";
  return "On this Mac";
}

/** Whether a finished note still has no name for the far side, so the person is the only one who can say. */
export function needsCounterpart(sidecar) {
  if (!sidecar || sidecar.counterpart?.name || sidecar.farName || sidecar.meeting) return false;
  if (Array.isArray(sidecar.voices) && sidecar.voices.length > 0) return false;
  if (Array.isArray(sidecar.attendees) && sidecar.attendees.some((row) => row?.self !== true)) return false;
  return Array.isArray(sidecar.sides) && sidecar.sides.some((line) => line?.side === "far");
}

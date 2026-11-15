import { ResourceItem } from "./resource-item.mjs";
import { LOCALE, t } from "./i18n.mjs";
import { LIBRARY_LABELS } from "./web-app-copy.mjs";
import { html, useCallback, useEffect, useMemo, useRef, useState } from "htm/preact/standalone";
import { artifacts as artifactsBridge, auth as authBridge, meetingNotes as bridge, on } from "./bridge.mjs";
import { ArtifactEditor } from "./artifact-editor.mjs";
import { liveMeetingNoteSource, localMeetingNoteSource } from "./document-sources.mjs";
import { Button, Chip, IconButton, Notice, SkeletonRows, StatePanel, Checkbox, Select } from "./parts.mjs";
import { Icon, Spinner } from "./icons.mjs";
import { day, RowMenu, SectionHead, useLibraryQuery, useLibraryReturn } from "./library-parts.mjs";
import { openPage } from "./pages.mjs";
import { openDocument } from "./artifacts.mjs";
import { closeDockDocument, hideDockPanel, useShownDocument } from "./dock.mjs";
import { registerDocumentSource } from "./preview.mjs";
import { currentWorkspace, onWorkspaceChanged } from "./thread-actions.mjs";
import { driveLine, generatedNote, needsCounterpart, noteInProgress, notesSubtitle, noteShareStatus } from "./meeting-notes-model.mjs";

/**
 * A note as the reader shows it: the body under its heading, since the section
 * head already shows the title, with each transcript line its own paragraph.
 * Notes written before transcript lines were spaced apart would otherwise run
 * together into one block.
 */
export function readableNote(markdown) {
  return String(markdown ?? "")
    .replace(/^# [^\n]*\n+/, "")
    .replace(/^(\*\*[^\n]*)\n(?=\*\*)/gm, "$1\n\n");
}

/**
 * Voices with local enrollment audio, including recognised voices that may need correcting.
 */
function editableVoices(sidecar) {
  if (!Array.isArray(sidecar?.voices)) return [];
  return sidecar.voices.filter(
    (v) => typeof v.voice === "number" && Array.isArray(v.vector) && v.vector.length > 0);
}

/** The calendar's guests this voice could be, for naming it in one tap. */
export function voiceCandidates(voice) {
  return Array.isArray(voice?.candidates) ? voice.candidates.filter((name) => typeof name === "string" && name.trim()) : [];
}

/**
 * One row in the voice-naming panel. Submitting saves the name and enrolls
 * the voiceprint so future meetings can recognise this person automatically.
 */
function VoiceNameRow({ voice, speakers, noteFile, onNamed, onError }) {
  // A voice the calendar already named only needs confirming, which also teaches AgentSky the voice.
  const [name, setName] = useState(voice.fromCalendar || voice.identified ? voice.label : "");
  const [mergeProfiles, setMergeProfiles] = useState(false);
  const [personId, setPersonId] = useState(voice.speakerId ?? "");
  const [busy, setBusy] = useState(false);
  const inputRef = useRef(null);

  const submit = async (event) => {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    try {
      await bridge.enrollSpeaker({
        id: personId || `voice-${encodeURIComponent(noteFile)}-${voice.voice}`,
        name: trimmed,
        ...(mergeProfiles && personId && voice.speakerId && personId !== voice.speakerId ? { mergeFrom: voice.speakerId } : {}),
        // voice carries vector + kind from the sidecar for enrollment.
        voiceIndex: { vector: voice.vector, kind: voice.kind, voice: voice.voice },
        noteFile,
      });
      onNamed(voice.voice, trimmed);
    } catch (cause) {
      onError(cause.message ?? t("Could not save the name. Try again."));
    } finally {
      setBusy(false);
    }
  };

  return html`
    <form class="voice-name-row" onSubmit=${submit} data-voice-index=${voice.voice}>
      <span class="voice-name-label">${voice.label} — ${voice.seconds}s</span>
      <${Select} class="voice-name-input" aria-label=${t("Person for {label}", { label: voice.label })} value=${personId} disabled=${busy}
        onChange=${(event) => {
          const id = event.target.value;
          setPersonId(id);
          setMergeProfiles(false);
          if (id) setName(speakers.find((person) => person.id === id)?.name ?? "");
        }}>
        <option value="">${t("New person")}</option>
        ${speakers.map((person) => html`<option key=${person.id} value=${person.id}>${person.name ?? t("Unnamed person")}</option>`)}
      </${Select}>
      <input
        ref=${inputRef}
        type="text"
        class="voice-name-input"
        placeholder=${t("Name this person")}
        value=${name}
        onInput=${(e) => setName(e.target.value)}
        maxlength="120"
        disabled=${busy}
        aria-label=${t("Name for {label}", { label: voice.label })}
      />
      <button type="submit" class="ui-button" data-variant="secondary" data-size="sm" disabled=${busy || !name.trim()}>
        ${busy ? html`<${Spinner} />` : voice.fromCalendar && !voice.identified ? t("Confirm") : t("Save")}
      </button>
      ${personId && voice.speakerId && personId !== voice.speakerId ? html`
        <label class="voice-name-candidates"><${Checkbox} checked=${mergeProfiles} disabled=${busy}
          onChange=${(event) => setMergeProfiles(event.target.checked)} />${t("Merge the previous voice profile into this person")}</label>` : null}
      ${voiceCandidates(voice).length ? html`
        <span class="voice-name-candidates" aria-label=${t("Invited to this meeting")}>
          ${voiceCandidates(voice).map((candidate) => html`
            <${Chip} key=${candidate} disabled=${busy} onClick=${() => { setName(candidate); inputRef.current?.focus(); }}>${candidate}</${Chip}>`)}
        </span>` : null}
    </form>`;
}

/** Asks who a call was with when nothing on this Mac could say; saved people are one tap. */
function CounterpartForm({ speakers, noteFile, onNamed }) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const save = async (value) => {
    const trimmed = value.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    setError(null);
    try {
      await bridge.nameCounterpart({ noteFile, name: trimmed });
      onNamed();
    } catch (cause) {
      setError(cause.message ?? t("Could not save the name. Try again."));
    } finally {
      setBusy(false);
    }
  };
  const saved = speakers.map((person) => person.name).filter(Boolean).slice(0, 6);
  return html`
    <div class="voice-naming-panel" data-counterpart-form>
      <p class="voice-naming-title">${t("Who was this call with?")}</p>
      ${error ? html`<${Notice} tone="danger">${error}<//>` : null}
      <form class="voice-name-row" onSubmit=${(event) => { event.preventDefault(); save(name); }}>
        <input type="text" class="voice-name-input" aria-label=${t("Who was this call with?")} placeholder=${t("Name this person")}
          value=${name} disabled=${busy} onInput=${(event) => setName(event.target.value)} />
        <button type="submit" class="ui-button" data-variant="secondary" data-size="sm" disabled=${busy || !name.trim()}>
          ${busy ? html`<${Spinner} />` : t("Save")}
        </button>
        ${saved.length ? html`
          <span class="voice-name-candidates" aria-label=${t("Saved people")}>
            ${saved.map((person) => html`<${Chip} key=${person} disabled=${busy} onClick=${() => save(person)}>${person}</${Chip}>`)}
          </span>` : null}
      </form>
    </div>`;
}

/**
 * Confirms or corrects local voice profiles using the same enrollment owner.
 */
function VoiceNamingPanel({ open, onVoicesNamed }) {
  const [sidecar, setSidecar] = useState(null);
  const [speakers, setSpeakers] = useState([]);
  const [namedVoices, setNamedVoices] = useState({});
  const [error, setError] = useState(null);

  useEffect(() => {
    // open.structured is the path to the JSON sidecar (note.json alongside note.md).
    if (!open?.structured) { setSidecar(null); return; }
    let current = true;
    bridge.speakers().then((rows) => { if (current) setSpeakers(rows ?? []); }, () => { if (current) setSpeakers([]); });
    bridge.read({ file: open.structured }).then(
      (result) => {
        if (!current) return;
        try {
          const parsed = JSON.parse(result?.content ?? "null");
          setSidecar(parsed ?? null);
        } catch {
          setSidecar(null);
        }
      },
      () => { if (current) setSidecar(null); },
    );
    setNamedVoices({});
    setError(null);
    return () => { current = false; };
  }, [open?.file, open?.modified]);

  const voices = sidecar ? editableVoices(sidecar).filter((v) => !namedVoices[v.voice]) : [];
  const handleNamed = useCallback((voiceIndex, name) => {
    setNamedVoices((current) => ({ ...current, [voiceIndex]: name }));
    onVoicesNamed?.();
  }, [onVoicesNamed]);
  if (!voices.length) {
    return needsCounterpart(sidecar)
      ? html`<${CounterpartForm} speakers=${speakers} noteFile=${open.file} onNamed=${() => { setSidecar(null); onVoicesNamed?.(); }} />`
      : null;
  }

  return html`
    <div class="voice-naming-panel" data-voice-naming>
      <p class="voice-naming-title">${t("Confirm or correct the voices on this call. Choose a saved person to recognise them across calls.")}</p>
      ${error ? html`<${Notice} tone="danger">${error}<//>` : null}
      ${voices.map((voice) => html`
        <${VoiceNameRow}
          key=${voice.voice}
          voice=${voice}
          speakers=${speakers}
          noteFile=${open.file}
          onNamed=${handleNamed}
          onError=${setError}
        />`)}
    </div>`;
}

/**
 * Calls this Mac noticed, newest first. A note is markdown on disk; its row
 * says whether its upload reached the workspace's files (with a link to the
 * Workspace Drive), and can delete this Mac's copy with its recording.
 */
export function MeetingNotesSection({ file, opened }) {
  const returnTo = useLibraryReturn();
  const [notes, setNotes] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [reading, setReading] = useState(false);
  const [status, setStatus] = useState(null);
  const [query] = useLibraryQuery();
  const shown = useShownDocument();
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);

  const request = useRef(0);
  const mounted = useRef(true);
  const queryRef = useRef(query);
  queryRef.current = query;
  const read = () => {
    const id = ++request.current;
    const workspace = currentWorkspace();
    const value = queryRef.current.trim();
    const current = () => mounted.current && request.current === id && currentWorkspace() === workspace && queryRef.current.trim() === value;
    setReading(true);
    setNotes(null);
    setLoadError(null);
    bridge.list(value ? { q: value } : {}).then((rows) => {
      if (!current()) return;
      setNotes(rows ?? []);
      setLoadError(null);
    }, () => { if (current()) setLoadError(t("Meeting notes could not be loaded. Try again.")); }).finally(() => { if (current()) setReading(false); });
    bridge.status().then((next) => { if (current()) setStatus(next); }, () => {});
  };

  useEffect(() => {
    mounted.current = true;
    const boundary = () => { ++request.current; setStatus(null); setError(null); read(); };
    const stopWorkspace = onWorkspaceChanged(boundary);
    const stopAuth = on("auth:changed", boundary);
    const stop = on("meeting-notes:event", (event) => {
      if (event?.type !== "transcript") read();
    });
    return () => { mounted.current = false; ++request.current; stop?.(); stopWorkspace?.(); stopAuth?.(); };
  }, []);

  useEffect(() => { read(); }, [query]);

  useEffect(() => {
    if (!file) return;
    let current = true;
    bridge.list().then((rows) => {
      if (!current) return;
      const note = rows?.find((row) => row.file === file);
      if (note) openDocument(meetingNoteSource(note), { label: note.title, returnTo, replace: true });
      else setError(t("This meeting document could not be opened."));
    }, () => { if (current) setError(t("This meeting document could not be opened.")); });
    return () => { current = false; };
  }, [file, opened]);

  const act = async (note, work, failed) => {
    setBusy(note.file);
    setError(null);
    try {
      await work();
      read();
    } catch {
      setError(failed);
    } finally {
      setBusy(null);
    }
  };
  const live = status?.calls ?? [];
  const recordingByHand = live.some((call) => call.manual && !call.skipped);
  const [starting, setStarting] = useState(false);
  const record = async () => {
    setError(null);
    setStarting(true);
    try {
      const answer = await bridge.record();
      if (answer?.started === false) setError(t("Call notes are off, so nothing can be recorded. Turn on Meetings in Plugins first."));
    } catch {
      setError(t("Recording couldn't start. Try again."));
    } finally {
      setStarting(false);
      read();
    }
  };
  const stopRecord = () => void bridge.stopRecord().catch(() => setError(t("Recording couldn't stop. Try again."))).finally(read);
  const remove = (note) => act(note, async () => {
    const answer = await bridge.delete({ file: note.file });
    if (answer?.deleted) closeDockDocument({ noteFile: note.file });
  }, "This note couldn't be deleted. Try again.");

  const loadNotice = loadError ? html`<${Notice} tone="danger">
    ${loadError}
    <${Button} size="sm" disabled=${reading} onClick=${read}>${t("Try again")}</${Button}>
  <//>` : null;


  const rows = notes ?? [];
  const recording = live.filter((call) => !call.skipped);
  const liveRows = recording.length && !query.trim() ? html`<ul class="library-card" aria-label=${t("Recording now")} data-meeting-recording>
    ${recording.map((call) => html`<${LiveCallRow} key=${call.id} call=${call} />`)}
  </ul>` : null;
  return html`
    <div class="library-body meeting-notes" data-meeting-notes-section><div class="library-main"><div class="library-main-inner">
      <${SectionHead} title=${t(LIBRARY_LABELS.meetings)} explicitTitle>
        ${status ? html`<${IconButton} icon="lucide-circle-help" label=${t("About meeting notes")} tooltip=${notesSubtitle(status)} />` : null}
        ${recordingByHand
          ? html`<${Button} variant="secondary" size="sm" data-meeting-stop-record onClick=${stopRecord}><${Icon} name="stop" size=${14} filled />${t("Stop and save")}</${Button}>`
          : status?.enabled && live.length === 0
            ? html`<${Button} size="sm" data-meeting-record disabled=${starting || status.canRecord === false} data-tooltip=${t("Records your microphone and everything this Mac plays, for a meeting in person, on the phone or in any app.")} onClick=${() => void record()}><${Icon} name="lucide-mic" size=${16} />${t("Record meeting")}</${Button}>`
            : null}
      <//>
      ${status && !status.enabled ? html`<${Notice}>
        ${t("Call notes are off.")}<${Button} variant="link" size="sm" onClick=${() => openPage("plugins", { id: "meetings" })}>${t("Open Meetings")}</${Button}>
      <//>` : status && !status.signedIn ? html`<${Notice}>
        ${t("Sign in to share new notes.")}<${Button} variant="secondary" size="sm" onClick=${() => void authBridge.signIn().catch((cause) => setError(cause.message))}>${t("Sign in")}</${Button}>
      <//>` : null}
      ${loadNotice}
      ${error ? html`<${Notice} tone="danger">${error}<//>` : null}
      ${liveRows}
      ${notes === null ? loadNotice || liveRows ? null : html`<${SkeletonRows} rows=${3} label=${t("Loading…")} />` : rows.length === 0
        ? liveRows ? null : html`<${StatePanel} icon="lucide-file-text" title=${query.trim() ? t("Nothing matches that") : t("No meeting notes yet")}>
            ${query.trim()
              ? t("Try a different word.")
              : status?.enabled
                ? t("The next call on this Mac will be noted here.")
                : t("Notes start once Meetings is on in Plugins.")}
          <//>`
        : html`<ul class="library-card" aria-label=${t("Meeting notes")}>
            ${rows.map((note) => html`
              <${ResourceItem} key=${note.file} class=${`library-row ${shown?.source.noteFile === note.file ? "is-open" : ""}`} data-meeting-note=${note.name}>
                <button type="button" class="library-row-open" aria-label=${shown?.source.noteFile === note.file ? t("Close {title}", { title: note.title }) : t("Open {title}", { title: note.title })} aria-pressed=${shown?.source.noteFile === note.file}
                  onClick=${(event) => openDocument(meetingNoteSource(note), { label: note.title, returnTo, replace: !event.metaKey, toggle: !event.metaKey })}>
                  <span class="library-thumb"><${Icon} name="lucide-file-text" size=${18} /></span>
                  <span class="library-text">
                    <strong>${note.title}</strong>
                    <span data-tooltip=${driveLine(note)}>${Number.isFinite(note.modified) && note.modified > 0 ? `${day(note.modified)} · ` : ""}${t(noteShareStatus(note))}</span>
                  </span>
                </button>
                <span class="library-actions">
                  <${RowMenu} label=${t("More actions for {title}", { title: note.title })} source=${meetingNoteSource(note)} disabled=${busy !== null} items=${[
                    note.shared?.uploaded === true && !note.shared.artifactId
                      ? { id: "show-in-files", label: t("Show in files"), run: () => openPage("library", { section: "meetings", file: note.file }) } : null,
                    { id: "delete", label: t("Delete…"), run: () => remove(note) },
                  ]} />
                  ${busy === note.file ? html`<${Spinner} />` : null}
                </span>
              </${ResourceItem}>`)}
          </ul>`}
    </div></div></div>`;
}

function elapsedClock(ms) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  const two = (value) => String(value).padStart(2, "0");
  const hours = Math.floor(seconds / 3600);
  return hours ? `${hours}:${two(Math.floor(seconds / 60) % 60)}:${two(seconds % 60)}` : `${Math.floor(seconds / 60)}:${two(seconds % 60)}`;
}

function LiveCallRow({ call }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const started = Date.parse(call.startedAt ?? "");
  const known = Number.isFinite(started);
  const what = call.manual ? t("Your microphone and everything this Mac plays") : call.app ? t("The call in {app}", { app: call.app }) : t("The call on this Mac");
  return html`<li class="library-row meeting-recording-row" data-meeting-live-call=${call.id}>
    <span class="library-row-open">
      <span class="library-thumb"><span class="recording-dot" aria-hidden="true"></span></span>
      <span class="library-text">
        <strong>${call.recording === false ? t("Waiting for audio access") : t("Recording")}${known ? html` · <span class="meeting-elapsed" role="timer">${elapsedClock(now - started)}</span>` : null}</strong>
        <span>${what}${known ? ` · ${t("started {time}", { time: new Date(started).toLocaleTimeString(LOCALE, { hour: "numeric", minute: "2-digit" }) })}` : ""}</span>
      </span>
    </span>
  </li>`;
}

/** A note as the panel opens it: the file on this Mac, and its facts sidecar for naming voices. */
export function meetingNoteSource(note) {
  return { noteFile: note.file, shared: note.shared, workspace: note.workspace, structured: note.structured ?? null, name: note.title };
}

const STOPPED_FOLLOW_UPS = new Set(["failed", "interrupted", "stopped"]);

/**
 * A note's part of the reader contract. Its follow-up is the chat linked to it: Ask agent opens that chat, or starts the
 * follow-up when the Mac has an agent for it; a stopped one continues from the reader's one notice.
 */
export function meetingNoteActions(view, { source, run }) {
  const file = source.noteFile;
  const followUp = view.note?.followUp;
  const artifactId = view.artifactId ?? view.note?.shared?.artifactId ?? source.shared?.artifactId;
  const agent = followUp?.chatId ? {
    chatId: followUp.chatId,
    state: followUp.status === "running" ? "running" : STOPPED_FOLLOW_UPS.has(followUp.status) ? "failed" : "idle",
    open: () => run(() => bridge.openAgent({ file })),
    resume: () => run(() => bridge.followUp({ file, resume: true })),
  } : view.status?.agent && !noteInProgress(view.status, file) ? { start: () => run(() => bridge.followUp({ file })) } : null;
  const cloud = followUp?.cloud;
  const notice = agent && cloud?.result === "conflict" ? {
    label: t("Note changes need review"), tone: "warning", action: { label: t("Review"), run: agent.open },
  } : agent && cloud?.result === "unavailable" && cloud.turnStatus === "reviewed" ? {
    label: t("Updated note could not return"), tone: "warning", action: { label: t("Try again"), run: agent.resume },
  } : agent && cloud?.result === "unavailable" ? {
    label: t("Agent stopped"), tone: "warning", action: { label: t("Review"), run: agent.open },
  } : null;
  return {
    status: view.live ? t("In progress") : null,
    agent,
    notice,
    menu: artifactId ? [{ label: t("View to-dos"), run: async () => { if (await hideDockPanel()) openPage("library", { section: "todos", source: artifactId }); } }] : [],
  };
}

const keepEditing = () => {};

/** The one Markdown editor, over the person's own notes while the call writes the rest. */
function LiveNoteEditor({ file, title }) {
  const source = useMemo(() => liveMeetingNoteSource(bridge, { file }), [file]);
  const toolbar = ({ status }) => html`<div class="editor-bar"><strong>${t("My notes")}</strong><span class="toolbar-space"></span>${status}</div>`;
  return html`<section class="live-note-editor" aria-label=${t("My notes")}><${ArtifactEditor} source=${source} title=${title} onSaved=${keepEditing} onClose=${keepEditing} renderToolbar=${toolbar} /></section>`;
}

registerDocumentSource({
  match: (source) => Boolean(source.noteFile),
  // A finished note is a document like an artifact .md: its shared copy is an
  // artifact, opened in the one editor with autosave, conflicts and versions;
  // a note that stays on this Mac opens in the same editor over its file. A
  // note still being written by its call reads as it grows, under the editor
  // for the person's own notes, which its writer leaves alone.
  open: async (source) => {
    const [result, rows, status] = await Promise.all([bridge.read({ file: source.noteFile }), bridge.list().catch(() => []), bridge.status().catch(() => null)]);
    const note = rows?.find((row) => row.file === source.noteFile);
    const title = note?.title ?? source.name;
    if (noteInProgress(status, source.noteFile)) return { kind: "markdown", title, text: readableNote(generatedNote(result?.content)), note, status, live: true };
    const shared = await bridge.document({ file: source.noteFile }).catch(() => null);
    if (shared?.artifactId) return { ...await artifactsBridge.open({ source: { artifactId: shared.artifactId, name: title } }), ...(title ? { title } : {}), note, status };
    const documentSource = localMeetingNoteSource(bridge, { file: source.noteFile });
    const body = await documentSource.read();
    return { documentSource, kind: "markdown", title, text: body.text, note, status };
  },
  subscribe: (source, refresh) => on("meeting-notes:event", (event) => {
    if (["note-updated", "call-end"].includes(event?.type) && event.note === source.noteFile) refresh();
  }),
  lead: ({ source, view }) => view.live ? html`<${LiveNoteEditor} key=${source.noteFile} file=${source.noteFile} title=${view.title} />` : null,
  actions: meetingNoteActions,
  under: ({ source, view, reopen }) => html`<${VoiceNamingPanel} open=${{ file: source.noteFile, structured: source.structured, modified: view.note?.modified }} onVoicesNamed=${reopen} />`,
});

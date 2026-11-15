import { html, useEffect, useRef, useState } from "htm/preact/standalone";
import * as bridge from "./bridge.mjs";
import { Icon, Spinner } from "./icons.mjs";
import { Avatar, Button, ConfirmDialog, Select } from "./parts.mjs";
import { notify } from "./notices.mjs";
import { activeMention, insertMention, mentionHandle, mentionMatches } from "./web-mentions.mjs";
import { COMPOSER_PICK_COPY, COMPOSER_PICKS_SHOWN, FILE_SEARCH_DELAY_MS, activePick, composerPicks, insertPick, pickMatches } from "./web-plugins.mjs";
import { PluginMark } from "./plugin-list.mjs";
import { engineLine } from "./my-agents-model.mjs";
import { LANGUAGE, t } from "./i18n.mjs";
import { formatList } from "./web-list-format.mjs";

/** How often an open cloud chat says it is still open; the platform counts a view present for 30 seconds. */
export const PRESENCE_HEARTBEAT_MS = 15_000;
const SHOWN = 4;
const NOBODY = "";

/** The name a person goes by in a chat's header and pickers. */
export function personName(person) {
  return person.name?.trim() || person.email?.split("@")[0] || "A teammate";
}

/** A person's picture, or their initials when they have none. */
export function PersonFace({ person, size = 22 }) {
  const name = personName(person);
  if (person.avatarUrl) return html`<img class="person-face" src=${person.avatarUrl} alt="" width=${size} height=${size} referrerpolicy="no-referrer" />`;
  return html`<${Avatar} seed=${person.userId} name=${name} size=${size} />`;
}

/** "Bob is here", or "Bob, Ann, and Eve are here", in the page's language. */
export function presenceLabel(people) {
  const names = people.map(personName);
  return names.length === 1 ? t("{name} is here", { name: names[0] }) : t("{names} are here", { names: formatList(names, LANGUAGE) });
}

/** Who else has the cloud chat open: asked when it opens and every 15 seconds while the window is visible, which also
 *  keeps this viewer counted. Empty for someone who may not send the chat messages, or when it cannot be read. */
export function useSessionPresence(sessionId) {
  const [people, setPeople] = useState([]);
  useEffect(() => {
    setPeople([]);
    if (!sessionId) return undefined;
    let live = true;
    const beat = () => {
      if (document.visibilityState === "hidden") return;
      bridge.people.present({ sessionId }).then((list) => { if (live) setPeople(list ?? []); }, () => { if (live) setPeople([]); });
    };
    beat();
    const timer = setInterval(beat, PRESENCE_HEARTBEAT_MS);
    const visible = () => { if (document.visibilityState === "visible") beat(); };
    document.addEventListener("visibilitychange", visible);
    return () => { live = false; clearInterval(timer); document.removeEventListener("visibilitychange", visible); };
  }, [sessionId]);
  return people;
}

/** The teammates who have this cloud chat open right now, as overlapping faces in its header; nothing when the viewer
 *  is alone. */
export function PresenceAvatars({ sessionId }) {
  const people = useSessionPresence(sessionId);
  if (people.length === 0) return null;
  const label = presenceLabel(people);
  return html`
    <span class="thread-presence" role="img" aria-label=${label} data-tooltip=${label} data-thread-presence>
      ${people.slice(0, SHOWN).map((person) => html`<${PersonFace} key=${person.userId} person=${person} />`)}
      ${people.length > SHOWN ? html`<span class="thread-presence-more">+${people.length - SHOWN}</span>` : null}
    </span>
  `;
}

/** Assign a cloud chat to one of the people who may send it messages: they see it waiting on them and are notified.
 *  The platform decides who may be assigned and refuses anyone else. */
export function AssignSheet({ sessionId, onClose }) {
  const [loaded, setLoaded] = useState(null);
  const [choice, setChoice] = useState(NOBODY);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => {
    let live = true;
    setLoaded(null);
    setError(null);
    Promise.all([bridge.people.list({ sessionId }), bridge.people.assignee({ sessionId })]).then(
      ([people, assignee]) => {
        if (!live) return;
        setLoaded({ people, assignee: assignee?.userId ?? NOBODY });
        setChoice(assignee?.userId ?? NOBODY);
      },
      (cause) => { if (live) setError(cause?.message ?? t("People could not be loaded. Try again.")); },
    );
    return () => { live = false; };
  }, [sessionId, attempt]);
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const assigned = await bridge.people.assign({ sessionId, userId: choice === NOBODY ? null : choice });
      if (!mounted.current) return;
      notify(assigned ? `Assigned to ${personName(assigned)}` : "Assignment cleared");
      onClose();
    } catch (cause) {
      setError(cause?.message ?? t("The chat could not be assigned. Try again."));
      setBusy(false);
    }
  };
  return html`
    <${ConfirmDialog} title=${t("Assign chat")} description=${t("The person you choose sees this chat waiting on them and gets a notification.")}
      busy=${busy} disabled=${!loaded || choice === loaded.assignee} error=${error}
      actions=${!loaded && error ? html`<${Button} variant="secondary" onClick=${() => setAttempt((count) => count + 1)}>${t("Try again")}</${Button}>` : null}
      confirmLabel=${t("Assign")} busyLabel=${html`<${Spinner} /> ${t("Saving…")}`} confirmProps=${{ "data-assign-save": true }} onClose=${onClose} onConfirm=${() => void save()}>
      <div class="form" data-assign-thread>
        ${!loaded && !error ? html`<p class="quiet" role="status"><${Spinner} /> ${t("Loading…")}</p>` : null}
        ${loaded ? html`
          <label class="field"><span>${t("Assign to")}</span>
            <${Select} class="share-select" aria-label=${t("Assign to")} value=${choice} disabled=${busy} onChange=${(event) => setChoice(event.target.value)} data-assign-select>
              <option value=${NOBODY}>${t("Nobody")}</option>
              ${loaded.people.map((person) => html`<option key=${person.userId} value=${person.userId}>${personName(person)}${person.name?.trim() && person.email ? ` · ${person.email}` : ""}</option>`)}
            </${Select}>
          </label>
        ` : null}
      </div>
    </${ConfirmDialog}>
  `;
}

const loadedPeople = new Map();

function sessionPeople(sessionId) {
  let people = loadedPeople.get(sessionId);
  if (!people) {
    people = bridge.people.list({ sessionId }).then((list) => (Array.isArray(list) && list.length > 1 ? list : []), () => {
      loadedPeople.delete(sessionId);
      return [];
    });
    loadedPeople.set(sessionId, people);
  }
  return people;
}

async function pickSources() {
  const [agents, plugins] = await Promise.all([
    bridge.agents.list().then((list) => (list ?? []).map((agent) => ({ id: agent.id, name: agent.name, line: engineLine(agent) })), () => []),
    bridge.plugins.catalog({ view: "yours" }).then((answer) => answer?.data ?? [], () => []),
  ]);
  return { agents, plugins };
}

const NO_SOURCES = { agents: [], plugins: [] };

/** The files "@" offers for `source`: "cloud:<session id>" searches that chat's running computer, "local:<chat id>"
 *  the folder a chat on this Mac saved, "folder:<path>" the folder a new chat on this Mac starts in. Anything that
 *  fails offers no files. */
function searchFiles(source, query) {
  const at = source.indexOf(":");
  const [kind, id] = [source.slice(0, at), source.slice(at + 1)];
  const asked = kind === "cloud" ? bridge.workspace.search({ sessionId: id, q: query }) : bridge.local.folderSearch(kind === "folder" ? { folder: id, q: query } : { chatId: id, q: query });
  return asked.then((answer) => answer?.matches ?? [], () => []);
}

function latestPick(text, caret, skills) {
  const at = activePick(text, caret, "@");
  const slash = skills ? activePick(text, caret, "/") : null;
  return at && slash ? (slash.start > at.start ? slash : at) : at ?? slash;
}

function pickMark(pick) {
  if (pick.kind === "command") return pick.icon ?? "lucide-chevron-right";
  if (pick.kind === "file") return pick.folder ? "lucide-folder" : "lucide-file-text";
  return "lucide-bot";
}

function commandPick(command) {
  return { kind: "command", id: `command:${command.id}`, name: command.token, line: command.line ? `${command.name} · ${command.line}` : command.name, token: command.token, icon: command.icon, command };
}

function PickRow({ pick }) {
  return html`
    ${pick.plugin ? html`<${PluginMark} plugin=${pick.plugin} />` : html`<span class="plugin-mark" aria-hidden="true"><${Icon} name=${pickMark(pick)} size=${16} /></span>`}
    <span class="composer-pick-text"><strong>${pick.name}</strong>${pick.line ? html`<span>${pick.line}</span>` : null}</span>
  `;
}

/**
 * The @ and / pickers of a composer, as on the web: typing "@" lists the people who may send a cloud chat messages
 * (the ones the platform's mention parser can name) and, with `picks`, the person's agents and added plugins; typing
 * "/" with `picks` lists their skills. `commands` (`[{ id, token, name, line, icon, run }]`) are the composer's own
 * commands, listed before the skills when "/" starts the text; choosing one clears what was typed and calls `run`, or
 * inserts its `token` when it has none. When nothing matches, the list says so in one line. The list filters as the person types; arrow keys move, Return or Tab inserts (a
 * person's name as the parser expects it, an agent or a plugin as "@Name", a skill as "/command"), Escape closes.
 * People are read once per session and agents and plugins once per composer, on the first "@" or "/"; a chat only its
 * owner can use offers no people. With `files` ("cloud:<session id>" or "local:<chat id>"), "@" also lists that chat's
 * files after everything else, as "@path", searched a moment after the last key; a parked cloud chat offers none.
 * Answers `{ onKeyDown, onCaret, list, field, skillsOpen }`: `onKeyDown(event)` is true when it took the key,
 * `onCaret()` re-reads the caret, `list` is drawn above the text box, `field` is the combobox attributes for that text
 * box (the open list and its active option) and `skillsOpen` says the "/" list is showing.
 */
export function useMentions({ sessionId, picks = false, files = null, commands = null, text, setText, input }) {
  const [caret, setCaret] = useState(null);
  const [people, setPeople] = useState(null);
  const [sources, setSources] = useState(null);
  const [found, setFound] = useState({ query: null, matches: [] });
  const [active, setActive] = useState(0);
  const listId = useRef(`composer-picks-${Math.random().toString(36).slice(2)}`).current;
  const [dismissed, setDismissed] = useState(null);
  const placed = useRef(null);
  const typedPick = (picks || files || commands?.length) && caret !== null ? latestPick(text, caret, picks || Boolean(commands?.length)) : null;
  const typedMention = sessionId && caret !== null ? activeMention(text, caret) : null;
  const mention = typedMention && typedPick && typedPick.start > typedMention.start ? null : typedMention;
  const start = typedPick?.start ?? mention?.start ?? null;
  const wanted = start !== null && start !== dismissed;
  const wantsPeople = wanted && mention !== null;
  const wantsPicks = wanted && typedPick !== null;

  useEffect(() => { setPeople(null); }, [sessionId]);
  useEffect(() => {
    if (!wantsPeople || people !== null || !sessionId) return undefined;
    let live = true;
    void sessionPeople(sessionId).then((list) => { if (live) setPeople(list); });
    return () => { live = false; };
  }, [wantsPeople, people, sessionId]);
  useEffect(() => {
    if (!wantsPicks || !picks || sources !== null) return undefined;
    let live = true;
    void pickSources().then((list) => { if (live) setSources(list); });
    return () => { live = false; };
  }, [wantsPicks, picks, sources]);
  const fileQuery = wantsPicks && files && typedPick.trigger === "@" ? typedPick.query : null;
  useEffect(() => { setFound({ query: null, matches: [] }); }, [files]);
  useEffect(() => {
    if (fileQuery === null || !files) return undefined;
    let live = true;
    const timer = setTimeout(() => { void searchFiles(files, fileQuery).then((matches) => { if (live) setFound({ query: fileQuery, matches }); }); }, FILE_SEARCH_DELAY_MS);
    return () => { live = false; clearTimeout(timer); };
  }, [fileQuery, files]);

  const trigger = typedPick?.trigger ?? (mention ? "@" : null);
  const personRows = wantsPeople && trigger === "@" && people
    ? mentionMatches(people.map((person) => ({ ...person, user_id: person.userId })), mention.query).map((person) => ({ key: person.userId, person }))
    : [];
  const ready = picks ? sources : NO_SOURCES;
  const commandRows = wantsPicks && typedPick.trigger === "/" && typedPick.start === 0 && commands?.length
    ? pickMatches(commands.map(commandPick), typedPick.query, commands.length).map((pick) => ({ key: pick.id, pick }))
    : [];
  const pickRows = wantsPicks && ready && (picks || typedPick.trigger === "@") ? pickMatches(composerPicks(typedPick.trigger, { ...ready, files: fileQuery === null ? [] : found.matches }), typedPick.query).map((pick) => ({ key: pick.id, pick })) : [];
  const rows = [...personRows, ...commandRows, ...pickRows].slice(0, Math.max(COMPOSER_PICKS_SHOWN, commandRows.length));
  const open = rows.length > 0;
  const query = typedPick?.query ?? mention?.query;
  const settled = (!picks || sources !== null) && (!wantsPeople || people !== null) && (fileQuery === null || found.query === fileQuery);
  const nothing = !open && wanted && settled && (trigger === "@" || (trigger === "/" && typedPick?.start === 0 && Boolean(commands?.length)));
  useEffect(() => { setActive(0); }, [query, trigger]);
  const typing = start !== null;
  useEffect(() => { if (!typing) setDismissed(null); }, [typing]);
  useEffect(() => {
    const at = placed.current;
    const element = input.current;
    if (at === null || !element) return;
    placed.current = null;
    element.focus();
    element.setSelectionRange(at, at);
    setCaret(at);
  }, [text]);

  const onCaret = () => {
    const element = input.current;
    setCaret(element && element.selectionStart === element.selectionEnd ? element.selectionStart : null);
  };
  const choose = (row) => {
    if (row.pick?.command?.run) {
      setText(typedPick ? `${text.slice(0, typedPick.start)}${text.slice(typedPick.start + 1 + typedPick.query.length).replace(/^ /, "")}` : text);
      row.pick.command.run();
      return;
    }
    const next = row.person ? (mention ? insertMention(text, caret, mention, row.person) : null) : typedPick ? insertPick(text, caret, typedPick, row.pick.token) : null;
    if (!next) return;
    placed.current = next.caret;
    setText(next.text);
  };
  const onKeyDown = (event) => {
    if (nothing && event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      setDismissed(start);
      return true;
    }
    if (!open || event.isComposing) return false;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setActive((index) => (index + (event.key === "ArrowDown" ? 1 : rows.length - 1)) % rows.length);
      return true;
    }
    if ((event.key === "Enter" && !event.shiftKey) || event.key === "Tab") {
      event.preventDefault();
      choose(rows[Math.min(active, rows.length - 1)]);
      return true;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      setDismissed(start);
      return true;
    }
    return false;
  };
  const label = trigger === "/" ? t(commandRows.length || nothing ? COMPOSER_PICK_COPY.commands : COMPOSER_PICK_COPY.skill)
    : pickRows.some((row) => row.pick.kind !== "file") ? t(COMPOSER_PICK_COPY.mention)
    : pickRows.length ? t(COMPOSER_PICK_COPY.files) : nothing ? t(COMPOSER_PICK_COPY.mention) : "Mention someone";
  const list = open || nothing ? html`
    <div class="composer-mentions" id=${listId} role="listbox" aria-label=${label} data-mention-suggestions data-pick-trigger=${trigger}>
      ${rows.map((row, index) => html`
        <div key=${row.key} id=${`${listId}-${index}`} role="option" aria-selected=${index === active ? "true" : "false"} class=${`composer-mention ${row.pick ? "is-pick" : ""} ${index === active ? "is-active" : ""}`}
          data-mention-option=${row.person ? row.person.userId : undefined} data-pick-option=${row.pick ? row.pick.id : undefined} data-pick-kind=${row.pick?.kind}
          onMouseDown=${(event) => event.preventDefault()} onMouseEnter=${() => setActive(index)} onClick=${() => choose(row)}>
          ${row.person ? html`
            <${PersonFace} person=${row.person} size=${20} />
            <strong>${mentionHandle(row.person)}</strong>
            ${row.person.name?.trim() && row.person.email ? html`<span>${row.person.email}</span>` : null}
          ` : html`<${PickRow} pick=${row.pick} />`}
        </div>
      `)}
      ${nothing ? html`<p class="composer-mention-empty" role="status" data-mention-empty>${trigger === "/" ? t(COMPOSER_PICK_COPY.noCommand, { query }) : query ? t(COMPOSER_PICK_COPY.noMatch, { query }) : t(COMPOSER_PICK_COPY.empty)}</p>` : null}
    </div>
  ` : null;
  const field = {
    role: "combobox",
    "aria-autocomplete": "list",
    "aria-expanded": open ? "true" : "false",
    "aria-controls": open ? listId : undefined,
    "aria-activedescendant": open && rows.length ? `${listId}-${Math.min(active, rows.length - 1)}` : undefined,
  };
  return { onKeyDown, onCaret, list, field, skillsOpen: (open || nothing) && trigger === "/" };
}

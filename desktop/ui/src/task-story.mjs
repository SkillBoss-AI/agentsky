import { html, useEffect, useMemo, useRef, useState } from "htm/preact/standalone";
import * as bridge from "./bridge.mjs";
import { registerDockTab } from "./dock.mjs";
import { Icon, Spinner } from "./icons.mjs";
import { BackButton, StatePanel, Tabs, Select } from "./parts.mjs";
import { showMenu } from "./menu.mjs";
import { FileReader } from "./file-readers.mjs";
import { STORY_FILTERS, actorName, associationLabel, associationReasons, entryAction, entryIcon, entryLinks, entryText, harnessName, inFilter, readGraph, readStory, relatedBody, relatedEntry, storyDays, storySummary, withOlder, withRelatedPage } from "./task-story-model.mjs";
import { LOCALE, t } from "./i18n.mjs";

function time(at) {
  const date = new Date(at);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit" });
}

function State({ icon = "lucide-history", title, children, action }) {
  return html`
    <${StatePanel} icon=${icon} title=${title} action=${action}>${children}</${StatePanel}>
  `;
}

function Entry({ entry, people, sessionId }) {
  const action = entryAction(entry, people);
  const text = entryText(entry);
  const links = entryLinks(entry, sessionId);
  return html`
    <li class="story-entry">
      <${Icon} name=${entryIcon(entry)} size=${15} />
      <div class="story-body">
        <p class="story-line"><strong>${actorName(entry.actor)}</strong>${action ? html`<span class="story-action">${action}</span>` : null}<span class="file-meta story-time">${time(entry.at)}</span></p>
        ${text ? html`<p class=${entry.kind === "tool.call" ? "story-text story-command" : "story-text"}>${text}</p>` : null}
        ${links.length ? html`<p class="story-links">${links.map((link) => html`<button key=${link.url} type="button" class="link" onClick=${() => bridge.app.openExternal({ url: link.url })}>${link.label}</button>`)}</p>` : null}
      </div>
    </li>
  `;
}

function GraphBody({ sessionId, body, onBack }) {
  const [state, setState] = useState({ loading: true, value: null, error: null });
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState(null);
  useEffect(() => {
    let live = true;
    setState({ loading: true, value: null, error: null });
    bridge.workspace.graphBody({ sessionId, ...body }).then(
      (value) => { if (live) setState({ loading: false, value, error: null }); },
      (error) => { if (live) setState({ loading: false, value: null, error }); },
    );
    return () => { live = false; };
  }, [sessionId, body.eventId, body.part, attempt]);
  const save = async () => {
    setSaving(true);
    setNotice(null);
    try {
      const result = await bridge.workspace.saveGraphBody({ sessionId, ...body });
      if (result.saved) setNotice(t("Saved."));
    } catch (error) { setNotice(error.message || t("The result could not be downloaded.")); }
    finally { setSaving(false); }
  };
  return html`<div class="file-view">
    <div class="file-head"><${BackButton} label=${t("Back to Story")} onClick=${onBack} /><strong>${t("Recorded content")}</strong>
      <button type="button" class="ui-button" data-variant="secondary" data-size="sm" disabled=${saving || state.loading || Boolean(state.error)} onClick=${save}>${saving ? t("Saving…") : t("Download full content")}</button></div>
    ${notice ? html`<p class="story-note file-meta" role="status">${notice}</p>` : null}
    ${state.loading ? html`<${StatePanel} kind="loading">${t("Opening recorded content…")}</${StatePanel}>`
      : state.error ? html`<${State} title=${t("This content could not be read")} action=${html`<button type="button" class="ui-button" data-variant="secondary" data-size="sm" onClick=${() => setAttempt(attempt + 1)}>${t("Try again")}</button>`}>${state.error.status === 404 || state.error.code === "not_found" ? t("It is no longer available to this account.") : state.error.message}<//>`
      : state.value?.kind === "large" ? html`<${State} title=${t("Download to read the full content")}>${t("This result is larger than the inline preview. The download keeps every byte.")}<//>`
      : state.value ? html`<div class="file-reader"><${FileReader} view=${state.value} onSave=${save} /></div>` : null}
  </div>`;
}

function RelatedRow({ row, story, people, sessionId, onRefresh, onOpen }) {
  const [busy, setBusy] = useState(false);
  const [moving, setMoving] = useState(false);
  const [targets, setTargets] = useState(null);
  const [target, setTarget] = useState("");
  const [error, setError] = useState(null);
  const entry = relatedEntry(row, story);
  const reasons = associationReasons(row.link);
  const body = relatedBody(row);
  const change = async (action) => {
    if (busy) return;
    setBusy(true); setError(null);
    try {
      await bridge.workspace.correctLink({ sessionId, eventId: row.event.id, action, expectedVersion: row.link.version,
        ...(action === "move" ? { targetTaskId: target } : {}) });
      onRefresh(action === "remove" ? t("Removed from this task.") : action === "move" ? t("Moved to the selected task.") : t("Confirmed."));
    } catch (cause) {
      if (cause.code === "link_changed" || cause.status === 409) onRefresh(t("This association changed. Review the refreshed result before trying again."));
      else if (cause.status === 403 || cause.status === 404 || ["not_found", "forbidden", "unauthorized", "person_required"].includes(cause.code)) onRefresh(t("This activity is no longer available to this account."));
      else setError(cause.message || t("The association could not be changed."));
    } finally { setBusy(false); }
  };
  const move = async () => {
    setMoving(true); setTargets(null); setTarget(""); setError(null);
    try { setTargets(await bridge.workspace.graphTargets({ sessionId })); }
    catch (cause) { setError(cause.message || t("Tasks could not be loaded.")); }
  };
  const menu = async (event) => {
    const rows = [
    ...reasons.map((reason) => ({ label: reason, disabled: true })),
    ...(reasons.length ? [{ separator: true }] : []),
    ...(row.link.kind === "inferred" ? [{ label: t("Confirm belongs here"), action: () => change("confirm") }] : []),
    { label: t("Remove from this task"), action: () => change("remove") },
    { label: t("Move to another task…"), action: move },
    ];
    await showMenu({ anchor: event.currentTarget.getBoundingClientRect(), align: "end", label: t("Related work actions"), rows });
  };
  return html`<li class="story-entry" data-related-event=${row.event.id}>
    <${Icon} name=${entryIcon(entry)} size=${15} />
    <div class="story-body">
      <p class="story-line"><strong>${actorName(entry.actor)}</strong><span class="story-action">${entryAction(entry, people)}</span><span class="file-meta story-time">${time(entry.at)}</span></p>
      ${entry.text ? html`<p class="story-text">${entry.text}</p>` : null}
      <p class="file-meta">${associationLabel(row.link)}${reasons[0] ? ` · ${reasons[0]}` : ""}</p>
      ${body ? html`<p class="story-links"><button type="button" class="ui-button" data-variant="secondary" data-size="sm" onClick=${() => onOpen(body)}>${t("Read recorded content")}</button></p>` : null}
      ${moving ? html`<div class="story-email-search">
        <${Select} class="settings-input" aria-label=${t("Move related work to task")} value=${target} disabled=${busy || !targets} onChange=${(event) => setTarget(event.currentTarget.value)}>
          <option value="">${targets === null ? t("Loading tasks…") : targets.length ? t("Choose a task") : t("No other tasks")}</option>
          ${(targets ?? []).map((task) => html`<option key=${task.id} value=${task.id}>${task.title}</option>`)}
        </${Select}>
        <button type="button" class="ui-button" data-variant="secondary" data-size="sm" disabled=${busy || !target} onClick=${() => change("move")}>${t("Move")}</button>
        <button type="button" class="ui-button" data-variant="ghost" data-size="sm" disabled=${busy} onClick=${() => setMoving(false)}>${t("Cancel")}</button>
      </div>` : null}
      ${error ? html`<${StatePanel} kind="error" inline>${error}</${StatePanel}>` : null}
    </div>
    <button type="button" class="ui-button" data-variant="ghost" data-size="icon-sm" aria-label=${t("Related work actions")} aria-haspopup="menu" disabled=${busy} onClick=${menu}>${busy ? html`<${Spinner} />` : html`<${Icon} name="lucide-ellipsis" />`}</button>
  </li>`;
}

function RelatedWork({ sessionId, story, people, refresh, onOpen }) {
  const [state, setState] = useState({ loading: true, page: null, error: null });
  const [attempt, setAttempt] = useState(0);
  const [notice, setNotice] = useState(null);
  const [more, setMore] = useState(false);
  const key = useRef(""); key.current = `${sessionId}:${attempt}:${refresh}`;
  useEffect(() => {
    let live = true;
    setMore(false);
    setState({ loading: true, page: null, error: null });
    bridge.workspace.graph({ sessionId }).then(
      (answer) => { if (live) setState({ loading: false, page: readGraph(answer), error: null }); },
      (error) => { if (live) setState({ loading: false, page: null, error }); },
    );
    return () => { live = false; };
  }, [sessionId, attempt, refresh]);
  const reload = (message = null) => { setNotice(message); setState({ loading: true, page: null, error: null }); setAttempt((value) => value + 1); };
  const loadMore = async () => {
    if (!state.page?.next_cursor || more) return;
    const current = key.current;
    setMore(true);
    try {
      const page = readGraph(await bridge.workspace.graph({ sessionId, cursor: state.page.next_cursor }));
      if (key.current === current && page) setState((value) => ({ ...value, page: withRelatedPage(value.page, page) }));
    } catch (error) { if (key.current === current) setState({ loading: false, page: null, error }); }
    finally { if (key.current === current) setMore(false); }
  };
  const primaryEvents = new Set(story.entries.map((entry) => entry.detail?.event_id).filter(Boolean));
  const rows = state.page?.data.filter((row) => !primaryEvents.has(row.event.id)) ?? [];
  if (!state.loading && !state.page && !state.error) return null;
  return html`<section class="story-day" aria-label=${t("Related work")}>
    <p class="story-day-name">${t("Related work")}</p>
    ${notice ? html`<p class="file-meta" role="status">${notice}</p>` : null}
    ${state.loading ? html`<${StatePanel} kind="loading">${t("Finding related work…")}</${StatePanel}>`
      : state.error ? html`<p class="file-meta" role="alert">${t("Related work could not be loaded.")} <button type="button" class="ui-button" data-variant="secondary" data-size="sm" onClick=${() => reload()}>${t("Try again")}</button></p>`
      : rows.length ? html`<ol class="rows story-entries">${rows.map((row) => html`<${RelatedRow} key=${`${sessionId}:${row.event.id}:${row.link.version}`} row=${row} story=${story} people=${people} sessionId=${sessionId} onRefresh=${reload} onOpen=${onOpen} />`)}</ol>`
      : html`<p class="file-meta">${t("No related work found.")}</p>`}
    ${state.page?.next_cursor ? html`<p class="story-links"><button type="button" class="ui-button" data-variant="secondary" data-size="sm" disabled=${more} onClick=${loadMore}>${more ? t("Loading…") : t("Show more related work")}</button></p>` : null}
  </section>`;
}

/** Search the person's Gmail, or one shared with the workspace, and keep a thread in the chat's task files. Nothing is sent. */
export function AttachEmail({ sessionId, onAttached, onClose }) {
  const [query, setQuery] = useState("");
  const [found, setFound] = useState(null);
  const [busy, setBusy] = useState(null);
  const [failure, setFailure] = useState(null);
  const [attached, setAttached] = useState(null);
  const search = async (event, connectionId = found?.connection?.id ?? null) => {
    event?.preventDefault();
    setBusy("search");
    setFailure(null);
    setAttached(null);
    try {
      setFound(await bridge.workspace.emailThreads({ sessionId, q: query, connectionId }));
    } catch (error) {
      setFailure({ code: error?.code ?? "unavailable", message: error?.message || t("Gmail could not be read just now.") });
    } finally {
      setBusy(null);
    }
  };
  const attach = async (thread) => {
    setBusy(thread.id);
    setFailure(null);
    try {
      const answer = await bridge.workspace.attachEmail({ sessionId, thread: thread.id, connectionId: found?.connection?.id ?? null });
      setAttached({ subject: answer?.subject ?? thread.subject, changed: answer?.changed !== false });
      onAttached();
    } catch (error) {
      setFailure({ code: error?.code ?? "unavailable", message: error?.message || t("The thread could not be attached.") });
    } finally {
      setBusy(null);
    }
  };
  return html`
    <section class="story-email" aria-label=${t("Attach email thread")}>
      <div class="story-email-head"><${Icon} name="lucide-mail" size=${15} /><strong>${t("Attach email thread")}</strong><button type="button" class="ui-button" data-variant="secondary" data-size="sm" onClick=${onClose}>${t("Close")}</button></div>
      <p class="file-meta">${t("Find a Gmail thread and keep it in this task as text, so the agents can read it. Nothing is sent.")}</p>
      <form class="story-email-search" onSubmit=${search}>
        <input class="settings-input" type="search" aria-label=${t("Search Gmail")} placeholder=${t("Search Gmail, e.g. from:supplier invoice")} value=${query} onInput=${(event) => setQuery(event.currentTarget.value)} />
        <button type="submit" class="ui-button" data-variant="default" data-size="sm" disabled=${busy !== null}>${busy === "search" ? t("Searching…") : t("Search")}</button>
      </form>
      ${found?.connections?.length > 1 ? html`
        <${Select} class="settings-input" aria-label=${t("Gmail to read")} value=${found.connection.id} onChange=${(event) => search(null, event.currentTarget.value)}>
          ${found.connections.map((connection) => html`<option key=${connection.id} value=${connection.id}>${connection.label}</option>`)}
        </${Select}>` : null}
      ${failure ? html`<${StatePanel} kind="error" inline>${failure.message}${failure.code === "not_connected" ? html` <button type="button" class="link" onClick=${() => bridge.app.openExternal({ url: "https://agentsky.dev/plugins" })}>${t("Connect Gmail")}</button>` : null}</${StatePanel}>` : null}
      ${attached ? html`<p class="file-meta" role="status">${attached.changed ? t("Attached \"{subject}\".", { subject: attached.subject }) : t("\"{subject}\" is already attached and has not changed.", { subject: attached.subject })}</p>` : null}
      ${found ? (found.threads?.length ? html`
        <ul class="rows story-email-threads" aria-label=${t("Gmail threads")}>
          ${found.threads.map((thread) => html`
            <li key=${thread.id} class="story-entry">
              <div class="story-body">
                <p class="story-line"><strong>${thread.subject}</strong></p>
                <p class="file-meta">${[thread.from, thread.date ? new Date(thread.date).toLocaleDateString(LOCALE, { month: "short", day: "numeric" }) : null, `${thread.messages} message${thread.messages === 1 ? "" : "s"}`].filter(Boolean).join(" · ")}</p>
                ${thread.snippet ? html`<p class="story-text file-meta">${thread.snippet}</p>` : null}
              </div>
              <button type="button" class="ui-button" data-variant="secondary" data-size="sm" aria-label=${t("Attach {subject}", { subject: thread.subject })} disabled=${busy !== null} onClick=${() => attach(thread)}>${busy === thread.id ? t("Attaching…") : t("Attach")}</button>
            </li>`)}
        </ul>` : html`<p class="file-meta" role="status">${t("No threads found in {account}.", { account: found.connection?.label ?? "Gmail" })}</p>`) : null}
    </section>
  `;
}

/** What happened in the task, with separately reviewed and correctable related work. */
export function TaskStory({ sessionId }) {
  const [loaded, setLoaded] = useState({ sessionId: null, story: null, offered: true });
  const [state, setState] = useState({ loading: true, error: null });
  const [attempt, setAttempt] = useState(0);
  const readKey = useRef("");
  readKey.current = `${sessionId}:${attempt}`;
  const [filter, setFilter] = useState("all");
  const [attaching, setAttaching] = useState(false);
  const [body, setBody] = useState(null);
  useEffect(() => { setBody(null); }, [sessionId]);
  useEffect(() => {
    let live = true;
    setState({ loading: true, error: null });
    bridge.workspace.story({ sessionId }).then(
      (answer) => { if (live) { setLoaded({ sessionId, story: readStory(answer), offered: answer?.offered !== false }); setState({ loading: false, error: null }); } },
      (error) => { if (live) setState({ loading: false, error }); },
    );
    return () => { live = false; };
  }, [sessionId, attempt]);
  const story = loaded.sessionId === sessionId ? loaded.story : null;
  const people = useMemo(() => new Map((story?.people ?? []).map((person) => [person.user_id, person.name])), [story]);
  const days = useMemo(() => storyDays((story?.entries ?? []).filter((entry) => inFilter(entry, filter)), LOCALE), [story, filter]);
  const retry = () => setAttempt((count) => count + 1);
  const scroller = useRef(null);
  const lastTop = useRef(0);
  const [older, setOlder] = useState("idle");
  useEffect(() => setOlder("idle"), [sessionId, attempt]);
  const loadOlder = async () => {
    if (!story?.next_cursor || older === "loading") return;
    const key = readKey.current;
    setOlder("loading");
    const height = scroller.current?.scrollHeight ?? 0;
    try {
      const page = readStory(await bridge.workspace.story({ sessionId, cursor: story.next_cursor }));
      if (readKey.current !== key) return;
      if (!page) throw new Error("unavailable");
      setLoaded((current) => (current.sessionId === sessionId && current.story ? { ...current, story: withOlder(current.story, page) } : current));
      setOlder("idle");
      requestAnimationFrame(() => {
        if (readKey.current !== key) return;
        const element = scroller.current;
        if (element) element.scrollTop += element.scrollHeight - height;
      });
    } catch {
      if (readKey.current === key) setOlder("failed");
    }
  };
  const onScroll = (event) => {
    const top = event.currentTarget.scrollTop;
    const upward = top < lastTop.current;
    lastTop.current = top;
    if (upward && top < 48 && older === "idle") void loadOlder();
  };

  if (state.error && !story) return html`<${State} icon="warning" title=${t("The story could not be loaded")} action=${html`<button type="button" class="ui-button" data-variant="secondary" data-size="sm" onClick=${retry}>${t("Try again")}</button>`} />`;
  if (loaded.sessionId === sessionId && !loaded.offered) return html`<${State} title=${t("No story for this chat")}>${t("This chat has no task you can read.")}<//>`;
  if (!story) return html`<${StatePanel} kind="loading">${t("Loading the story…")}</${StatePanel}>`;
  if (body) return html`<${GraphBody} sessionId=${sessionId} body=${body} onBack=${() => setBody(null)} />`;
  return html`
    <div class="task-story" ref=${scroller} onScroll=${onScroll}>
      <div class="file-head">
        <span class="file-meta file-grow">${storySummary(story)}</span>
        ${attaching ? null : html`<button type="button" class="ui-button" data-variant="secondary" data-size="sm" onClick=${() => setAttaching(true)}>${t("Attach email thread")}</button>`}
        <button type="button" class="ui-button" data-variant="ghost" data-size="icon-sm" aria-label=${t("Refresh")} data-tooltip=${t("Refresh")} disabled=${state.loading} onClick=${retry}>${state.loading ? html`<${Spinner} />` : html`<${Icon} name="reload" />`}</button>
      </div>
      ${attaching ? html`<${AttachEmail} sessionId=${sessionId} onAttached=${retry} onClose=${() => setAttaching(false)} />` : null}
      ${story.sessions.length > 1 ? html`
        <ul class="story-sessions" aria-label=${t("Agents in this chat")}>
          ${story.sessions.map((session) => html`<li key=${session.id} class="file-meta">${[harnessName(session.agent_type), session.role === "primary" ? t("this chat") : t(session.role), session.title,
            session.consumed_cost ? `$${Number(session.consumed_cost.amount_usd).toFixed(2)}` : session.visibility === "messages" ? t("messages only") : null].filter(Boolean).join(" · ")}</li>`)}
        </ul>` : null}
      <div class="story-filters"><${Tabs} size="sm" label=${t("Show")} value=${filter} onChange=${setFilter} tabs=${STORY_FILTERS} /></div>
      <${RelatedWork} key=${sessionId} sessionId=${sessionId} story=${story} people=${people} refresh=${attempt} onOpen=${setBody} />
      ${story.next_cursor ? html`
        <div class="story-note story-older">
          <button type="button" class="ui-button" data-variant="secondary" data-size="sm" disabled=${older === "loading"} onClick=${loadOlder}>${older === "loading" ? t("Loading older events…") : t("Show older events")}</button>
          ${older === "failed" ? html`<span class="file-meta" role="alert">${t("Older events could not be loaded.")}</span>` : null}
        </div>` : null}
      ${days.length === 0
        ? html`<${State} title=${filter === "all" ? t("Nothing here yet") : t("Nothing of this kind yet")}>${filter === "all" ? t("What people and agents do in this task will appear here.") : t("Choose Everything to see the whole story.")}<//>`
        : days.map(({ day, entries }) => html`
          <section key=${day} class="story-day" aria-label=${day}>
            <p class="file-meta story-day-name">${day}</p>
            <ol class="rows story-entries">${entries.map((entry) => html`<${Entry} key=${entry.id} entry=${entry} people=${people} sessionId=${sessionId} />`)}</ol>
          </section>`)}
    </div>
  `;
}

const cloudSession = ({ chat }) => Boolean(chat?.sessionId) && !chat.local;

registerDockTab({ id: "task-story", order: 95, title: t("Story"), icon: "lucide-history", flush: true, available: cloudSession, relevant: ({ thread }) => thread.items.length > 0, render: (context) => html`<${TaskStory} key=${context.chat.sessionId} sessionId=${context.chat.sessionId} />` });

import { ResourceItem } from "./resource-item.mjs";
import { t } from "./i18n.mjs";
import { LIBRARY_LABELS, TODOS_COPY } from "./web-app-copy.mjs";
import { html, useCallback, useEffect, useMemo, useRef, useState } from "htm/preact/standalone";
import { library as bridge, meetingNotes, on } from "./bridge.mjs";
import { SectionHead, useLibraryQuery } from "./library-parts.mjs";
import { usePageShown } from "./pages.mjs";
import { openDocument, onArtifactChange } from "./artifacts.mjs";
import { useShownDocument } from "./dock.mjs";
import { meetingNoteSource } from "./library-meeting-notes.mjs";
import { Spinner } from "./icons.mjs";
import { Button, StatePanel, Checkbox, Select } from "./parts.mjs";
import { ActionItemsSection } from "./action-items-section.mjs";
import { goToActionItem } from "./action-items-go.mjs";

const SCOPES = [["mine", "Mine"], ["workspace", "Everyone's"]];
const STATUSES = [["open", "Open"], ["done", "Done"], ["all", "All"]];
const DUES = [["any", "Any date"], ["overdue", "Overdue"], ["today", "Today"], ["week", "Next 7 days"], ["none", "No date"]];
const LIBRARY_CHAT = { id: "library" };

/** The reader's date, YYYY-MM-DD, which decides what is overdue. */
export function localToday(now = new Date()) {
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
}

/** The item's words as a reader sees them: inline Markdown marks dropped. Mirrors the web's todoPlainText. */
export function todoPlainText(text) {
  return String(text).replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/<[^>]+>/g, "").replace(/(\*\*|__|~~|`)/g, "").replace(/(^|\s)[*_]([^*_]+)[*_](?=\s|$)/g, "$1$2").trim();
}

/** A due date as the row says it: Today, Tomorrow, or the date. Mirrors the web's dueLabel. */
export function dueLabel(due, today) {
  if (due === today) return "Today";
  const next = new Date(`${today}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  if (due === next.toISOString().slice(0, 10)) return "Tomorrow";
  return new Date(`${due}T00:00:00Z`).toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC", ...(due.slice(0, 4) !== today.slice(0, 4) ? { year: "numeric" } : {}) });
}

/** Library › todos: every checklist item in the Markdown documents and pages the person can open, as the web's page lists them. */
export function TodosSection({ source = "", onBack = null } = {}) {
  const [filters, setFilters] = useState(() => ({ scope: source ? "workspace" : "mine", status: source ? "all" : "open", due: "any", source }));
  const [page, setPage] = useState(null);
  const [error, setError] = useState(null);
  const [failure, setFailure] = useState(null);
  const [busy, setBusy] = useState(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [waiting, setWaiting] = useState(0);
  const [search] = useLibraryQuery();
  const shown = useShownDocument();
  const asked = useRef(0);

  const load = useCallback((cursor = null, today = localToday()) => {
    const turn = ++asked.current;
    setError(null);
    setLoadingMore(Boolean(cursor));
    return bridge.todos({ ...filters, today, ...(cursor ? { cursor } : {}) }).then((answer) => {
      if (turn !== asked.current) return;
      setPage(previous => {
        if (!cursor || !previous) return answer;
        const todos = new Map(previous.todos.map(todo => [todo.id, todo]));
        for (const todo of answer.todos) todos.set(todo.id, todo);
        const sources = new Map(previous.sources.map(source => [source.id, source]));
        for (const source of answer.sources) sources.set(source.id, source);
        const unavailable = new Map((previous.unavailable_sources ?? []).map(source => [source.id, source]));
        for (const source of answer.unavailable_sources ?? []) unavailable.set(source.id, source);
        const unavailableCount = (previous.unavailable_source_count ?? 0) + (answer.unavailable_source_count ?? 0);
        return { ...answer, todos: [...todos.values()], sources: [...sources.values()], unavailable_sources: [...unavailable.values()], unavailable_source_count: unavailableCount, sources_partial: Boolean(answer.next_cursor || unavailableCount) };
      });
    }, cause => { if (turn === asked.current) setError(cause.message); }).finally(() => { if (turn === asked.current) setLoadingMore(false); });
  }, [filters]);
  useEffect(() => { void load(); return () => { asked.current += 1; }; }, [load]);
  usePageShown(() => void load());
  useEffect(() => onArtifactChange(() => { void load(); }), [load]);
  useEffect(() => on("meeting-notes:event", (event) => {
    if (event?.type === "note-updated" || event?.type === "call-end") void load();
  }), [load]);
  const wasOpen = useRef(false);
  useEffect(() => {
    if (wasOpen.current && !shown) void load();
    wasOpen.current = Boolean(shown);
  }, [shown]);

  const todos = useMemo(() => {
    const needle = search.trim().toLowerCase();
    const all = page?.todos ?? [];
    return needle ? all.filter((todo) => `${todo.text} ${todo.source.name}`.toLowerCase().includes(needle)) : all;
  }, [page, search]);
  const today = page?.today ?? localToday();

  const replace = (id, next) => setPage((current) => current && { ...current, todos: current.todos.map((row) => (row.id === id ? next : row)) });
  const toggle = async (todo, done) => {
    setBusy(todo.id);
    setFailure(null);
    replace(todo.id, { ...todo, done });
    try {
      const answer = await bridge.setTodo({ id: todo.id, done });
      replace(todo.id, answer.todo);
      if (answer.warning) setFailure(answer.warning);
    } catch (cause) {
      replace(todo.id, todo);
      setFailure(cause.message || "The to-do could not be saved. Try again.");
      void load();
    } finally {
      setBusy(null);
    }
  };
  const open = async (event, todo) => {
    const replace = !event.metaKey;
    if (todo.source.published) {
      openDocument({ platformArtifactId: todo.source.id, entry: todo.source.entry, name: todo.source.name }, { label: todo.source.name, chat: LIBRARY_CHAT, replace, toggle: false });
      return;
    }
    const notes = await meetingNotes.list().catch(() => []);
    const note = notes?.find((entry) => entry.shared?.artifactId === todo.source.id);
    openDocument(note ? meetingNoteSource(note) : { artifactId: todo.source.id, name: todo.source.name }, { label: note?.title ?? todo.source.name, chat: LIBRARY_CHAT, replace, toggle: false });
  };

  const select = (key, label, options) => html`
    <${Select} aria-label=${t(label)} value=${filters[key]} onChange=${(event) => { asked.current += 1; setPage(null); setFilters((current) => ({ ...current, [key]: event.target.value })); }}>
      ${options.map(([value, text]) => html`<option key=${value} value=${value}>${t(text)}</option>`)}
    </${Select}>`;
  const row = (todo) => {
    const words = todoPlainText(todo.text);
    const facts = [todo.forAgent ? t("For an agent") : todo.assignee ? `@${todo.assignee}` : null, todo.due ? dueLabel(todo.due, today) : null, todo.source.name, todo.source.workspace?.name].filter(Boolean).join(" · ");
    const isOpen = (shown?.source.artifactId ?? shown?.source.shared?.artifactId) === todo.source.id;
    return html`
      <${ResourceItem} key=${todo.id} class=${`library-row todo-row ${isOpen ? "is-open" : ""} ${todo.done ? "is-done" : ""}`} data-todo-row=${todo.id}>
        <label class="todo-check"><${Checkbox} checked=${todo.done} disabled=${busy === todo.id} aria-label=${todo.done ? t("Reopen: {words}", { words }) : t("Done: {words}", { words })} onChange=${(event) => void toggle(todo, event.target.checked)} /></label>
        <button type="button" class="library-row-open" aria-label=${t("Open {name} at this to-do", { name: todo.source.name })} onClick=${(event) => open(event, todo)}>
          <span class="library-text"><strong>${words}</strong><span class=${todo.overdue ? "todo-overdue" : undefined}>${facts}</span></span>
        </button>
      </${ResourceItem}>`;
  };
  const filtered = filters.scope !== "mine" || filters.status !== "open" || filters.due !== "any" || filters.source !== "";
  return html`
    <div class="library-body">
      <div class="library-main">
        <div class="library-main-inner">
          ${onBack ? html`<nav class="breadcrumb library-back" aria-label=${t("Breadcrumb")}><button type="button" class="breadcrumb-link" data-todos-back onClick=${onBack}>${t("Files")}</button></nav>` : null}
          <${SectionHead} title=${t(LIBRARY_LABELS.todos)} subtitle=${t(TODOS_COPY.intro)} />
          <${ActionItemsSection} onGo=${goToActionItem} onCount=${setWaiting} />
          ${waiting ? html`<h3 class="library-subhead">${t(TODOS_COPY.checklist)}</h3>` : null}
          <div class="library-filters">
            ${select("scope", "Show", SCOPES)}
            ${select("status", "Status", STATUSES)}
            ${select("due", "Due", DUES)}
            ${page?.sources?.length > 1 ? select("source", "Document", [["", "All documents"], ...page.sources.map((source) => [source.id, source.name])]) : null}
            ${todos.length ? html`<span class="library-count">${t(todos.length === 1 ? "{count} to-do" : "{count} to-dos", { count: todos.length })}</span>` : null}
          </div>
          ${page?.workspacesUnavailable ? html`<p class="quiet">${t("To-dos in your workspaces could not be loaded. Only yours are shown.")}</p>` : null}
          ${failure ? html`<${StatePanel} kind="error" inline>${failure}</${StatePanel}>` : null}
          ${error ? html`<${StatePanel} kind="error" inline action=${html`<button type="button" class="ui-button" data-variant="secondary" data-size="sm" onClick=${() => load()}>${t("Try again")}</button>`}>${error}</${StatePanel}>` : null}
          ${page === null && !error ? html`<p class="quiet"><${Spinner} /> ${t("Loading to-dos…")}</p>` : null}
          ${page && todos.length === 0 ? html`<${StatePanel} icon="lucide-list-todo" inline=${waiting > 0} title=${page?.next_cursor ? t("No matches in loaded documents") : search ? t("No matching to-dos") : filtered ? t("Nothing here") : t(waiting ? TODOS_COPY.noChecklist : "No to-dos yet")}>${page?.next_cursor ? t("Load more to continue looking.") : search || filtered ? t("Change the filter to see more.") : html`${t("Add a checklist to any Markdown document in Files, for example")} <code class="todo-example">${t("- [ ] Send the deck @sam 2026-11-01")}</code>.`}<//>` : null}
          ${todos.length ? html`<ul class="library-card" aria-label=${t("To-dos")}>${todos.map(row)}</ul>` : null}
          ${page?.sources_partial ? html`<p class="quiet">${t("Showing items and counts from loaded documents.")}</p>` : null}
          ${page?.unavailable_source_count ? html`<p class="quiet">${t("Some documents could not be read. This list is incomplete.")}</p>` : null}
          ${page?.next_cursor ? html`<${Button} variant="secondary" size="sm" disabled=${loadingMore} onClick=${() => void load(page.next_cursor, page.today)}>${t(loadingMore ? "Loading…" : "Load more")}<//>` : null}
        </div>
      </div>
    </div>`;
}

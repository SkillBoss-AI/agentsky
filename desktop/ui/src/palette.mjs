import { currentWorkspace, onWorkspaceChanged } from "./thread-actions.mjs";
import { ORIGINAL_KINDS, openSearchHit } from "./library-search.mjs";
import { t } from "./i18n.mjs";
import { html, useEffect, useLayoutEffect, useMemo, useRef, useState } from "htm/preact/standalone";
import { Icon, Spinner } from "./icons.mjs";
import { Button, Tabs } from "./parts.mjs";
import { ContextReader } from "./context-reader.mjs";
import { EVERYTHING_GROUPS } from "./everything-model.mjs";
import { useEverythingSearch, useHistorySearch, useLocalHistorySearch } from "./search.mjs";
import { on as bridgeOn } from "./bridge.mjs";
import { historyQueryLongEnough, titleNeedle } from "./history-search-model.mjs";
import { actionsFor, actionsLead } from "./palette-model.mjs";
import { teamMessageHits } from "./rail-scope.mjs";

const RECENT_COUNT = 5;
const SEARCH_LABEL = "Search chats and commands";
const MODES = [{ id: "chats", label: t("Chats") }, { id: "everything", label: t("Everything") }];
const WORKSPACE_FALLBACK = "Your workspace";

const watchers = new Set();

/** Opens the search palette: the rail's search button. */
export function openPalette() {
  watchers.forEach((watch) => watch(true));
}

/** Opens the search palette, or closes it when it is open: ⌘K in the app's menu. */
export function togglePalette() {
  watchers.forEach((watch) => watch((was) => !was));
}

function nthShortcut(event) {
  if (!event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return null;
  return /^[1-9]$/.test(event.key) ? Number(event.key) - 1 : null;
}

function bold(text, needle) {
  if (!needle) return text;
  const at = text.toLowerCase().indexOf(needle.toLowerCase());
  if (at < 0) return text;
  return html`${text.slice(0, at)}<strong>${text.slice(at, at + needle.length)}</strong>${text.slice(at + needle.length)}`;
}

function snippetFrom(snippet, needle) {
  const at = snippet.toLowerCase().indexOf(needle.toLowerCase());
  return snippet.slice(Math.max(0, at - 16));
}

/**
 * The web's search palette (thread-search.tsx): ⌘K or the rail's search button opens it over the window; it starts on the
 * five most recent chats and the Actions, filters titles as the person types, searches inside conversations from three
 * characters (two in Chinese, Japanese or Korean), moves with the arrow keys, opens the highlighted row on Return, and ⌘1 to ⌘9 open the first nine chats. A chat row is its title alone, as Claude Code's search lists it.
 *
 * @param rows The chats the rail lists, newest first: cloud chats as `{ kind: "chat", chat }`, chats on this Mac as `{ kind: "local", lc }`, teammates' threads as `{ kind: "team", thread }`.
 * @param workspace The selected workspace's name: what an Everything search covers.
 */
export function SearchPalette({ rows, filter, selected, working, signedIn, authGeneration, ownerUserId, ownerCredentialId, workspace, onChat, onLocal, onHit, onTeam, onAction }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [mode, setMode] = useState("chats");
  const [reading, setReading] = useState(null);
  const input = useRef(null);
  const restoreFocus = useRef(true);
  const list = useRef(null);
  const scopeEpoch = useRef(0), renderedEpoch = scopeEpoch.current;
  const inScope = () => scopeEpoch.current === renderedEpoch;
  useEffect(() => {
    const clear = () => { scopeEpoch.current++; setQuery(""); setReading(null); setOpen(false); };
    const authChanged = (value) => { if (value.generation !== authGeneration) clear(); };
    const offAuth = bridgeOn("auth:changed", authChanged), offWorkspace = onWorkspaceChanged(clear);
    return () => { scopeEpoch.current++; offAuth(); offWorkspace(); };
  }, [authGeneration]);
  const needle = query.trim();
  const everythingMode = mode === "everything";
  const history = useHistorySearch(open && signedIn && !everythingMode ? query : "", filter);
  const localScope = JSON.stringify([authGeneration, ownerUserId, ownerCredentialId, currentWorkspace(), filter, needle]);
  const local = useLocalHistorySearch(open && !everythingMode && filter !== "archived" ? query : "", localScope);
  const scope = workspace || WORKSPACE_FALLBACK;
  const everything = useEverythingSearch(open && signedIn ? query : "", everythingMode, scope);
  const teamRows = useMemo(() => rows.filter((row) => row.kind === "team"), [rows]);
  const teamWords = useEverythingSearch(open && signedIn && historyQueryLongEnough(needle) ? query : "", !everythingMode && teamRows.length > 0, scope, "chats");

  useEffect(() => {
    watchers.add(setOpen);
    return () => { watchers.delete(setOpen); };
  }, []);
  useLayoutEffect(() => {
    if (!open) return;
    const previous = document.activeElement;
    restoreFocus.current = true;
    setQuery("");
    setActive(0);
    setMode("chats");
    const frame = requestAnimationFrame(() => input.current?.focus());
    return () => {
      cancelAnimationFrame(frame);
      if (restoreFocus.current && previous?.isConnected) previous.focus({ preventScroll: true });
    };
  }, [open]);

  const titleOf = (row) => (row.kind === "team" ? row.thread.title : row.kind === "chat" ? row.chat.title : row.lc.title ?? "Local chat");
  const idOf = (row) => (row.kind === "team" ? row.thread.id : row.kind === "chat" ? row.chat.id : row.lc.chatId);
  const results = useMemo(() => {
    if (everythingMode) return [];
    const visible = rows.filter(row => row.kind !== "local" || (row.lc.ownerUserId ? row.lc.ownerUserId === ownerUserId && (row.lc.workspace || "") === (currentWorkspace() || "") : row.lc.ownerCredentialId ? row.lc.ownerCredentialId === ownerCredentialId && (row.lc.workspace || "") === (currentWorkspace() || "") : true));
    if (!needle) return visible.filter((row) => row.kind !== "team").slice(0, RECENT_COUNT).map((row) => ({ row }));
    const lowered = titleNeedle(needle).toLowerCase();
    const titled = visible.filter((row) => titleOf(row).toLowerCase().includes(lowered)).map((row) => ({ row }));
    const hits = history.hits.map((hit) => ({ hit, row: rows.find((row) => row.kind === "chat" && row.chat.id === hit.id) ?? null }));
    const localHits = local.hits.map(hit => ({ hit: { ...hit, label: hit.title }, row: visible.find(row => row.kind === "local" && row.lc.chatId === hit.chatId) ?? null })).filter(entry => entry.row);
    const synced = new Set(localHits.map(entry => entry.hit.syncedThreadId).filter(Boolean));
    const allHits = [...localHits, ...hits.filter(entry => !synced.has(entry.hit.id)), ...teamMessageHits(teamWords.rows, teamRows)];
    const hitIds = new Set(allHits.map(entry => entry.hit.id));
    return [...titled.filter(entry => !hitIds.has(idOf(entry.row)) && !(entry.row.kind === "chat" && synced.has(entry.row.chat.id))), ...allHits];
  }, [rows, needle, history.hits, local.hits, teamWords.rows, teamRows, everythingMode, localScope]);
  const actions = everythingMode ? [] : actionsFor(needle, t);
  const actionsFirst = actionsLead(needle, actions, t);
  const chatOffset = actionsFirst ? actions.length : 0;
  const actionOffset = actionsFirst ? 0 : results.length;
  const found = everythingMode ? everything.rows : [];
  const total = found.length + results.length + actions.length;
  useEffect(() => { setActive(0); }, [query, mode]);
  useEffect(() => { list.current?.querySelector('[data-highlighted="true"]')?.scrollIntoView({ block: "nearest" }); }, [active, total]);

  const close = () => setOpen(false);
  const choose = (index) => {
    if (!inScope()) return;
    // The chosen chat or action owns its next focus target.
    restoreFocus.current = false;
    close();
    if (everythingMode) {
      const row = found[index];
      if (row?.open.kind === "thread") onHit({ id: row.open.id, label: row.title });
      else if (row && ORIGINAL_KINDS.has(row.ref?.kind)) openSearchHit(row);
      else if (row) setReading(row);
      return;
    }
    if (index >= chatOffset && index < chatOffset + results.length) {
      const { row, hit } = results[index - chatOffset];
      if (row?.kind === "team") onTeam(row.thread);
      else if (hit?.kind === "local") onLocal(hit.chatId);
      else if (hit) onHit(hit);
      else if (row.kind === "chat") onChat(row.chat);
      else onLocal(row.lc.chatId);
    } else {
      onAction(actions[index - actionOffset]);
    }
  };
  const keydown = (event) => {
    if (event.key === "Escape") { event.preventDefault(); close(); return; }
    if (total === 0) return;
    const nth = nthShortcut(event);
    if (nth !== null) {
      if (nth < results.length + found.length) { event.preventDefault(); choose(chatOffset + nth); }
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setActive((at) => (at + (event.key === "ArrowDown" ? 1 : -1) + total) % total);
    } else if (event.key === "Enter") {
      event.preventDefault();
      choose(Math.min(active, total - 1));
    }
  };

  const actionRows = actions.length > 0 ? html`
    <p class=${`palette-group ${actionsFirst ? "" : "palette-group-gap"}`} aria-hidden="true">${t("Actions")}</p>
    ${actions.map((action, position) => {
      const index = actionOffset + position;
      return html`
        <button type="button" key=${action.key} class=${`palette-row ${index === active ? "is-active" : ""}`} role="option" aria-selected=${index === active}
          data-action-result=${action.key} data-highlighted=${index === active} onMouseMove=${() => setActive(index)} onClick=${() => choose(index)}>
          <span class="palette-lead"><${Icon} name=${action.icon} size=${18} /></span>
          <span class="palette-text"><span class="palette-title">${bold(t(action.label), needle)}</span></span>
          ${action.within ? html`<span class="palette-trail"><span class="palette-agent">${t(action.within)}</span></span>` : null}
        </button>`;
    })}` : null;
  const reader = reading ? html`<${ContextReader} row=${reading} onClose=${() => setReading(null)} />` : null;
  if (!open) return reader;
  return html`
    ${reader}
    <div class="palette-backdrop" onMouseDown=${(event) => { if (event.target === event.currentTarget) { event.preventDefault(); close(); } }}>
      <div class="palette" role="dialog" aria-modal="true" aria-label=${t(SEARCH_LABEL)} data-thread-search-palette>
        <div class="palette-input">
          <input ref=${input} type="text" value=${query} maxlength="200" placeholder=${t(everythingMode ? "Search everything — \"exact\" or /regex/ too" : "Search chats or run a command")} aria-label=${t(SEARCH_LABEL)}
            role="combobox" aria-expanded="true" aria-autocomplete="list" aria-controls="palette-results"
            onInput=${(event) => setQuery(event.target.value)} onKeyDown=${keydown} />
        </div>
        ${signedIn ? html`
          <div class="palette-modes">
            <${Tabs} tabs=${MODES.map((entry) => ({ ...entry, label: t(entry.label) }))} value=${mode} label=${t("Search in")} onChange=${(next) => { setMode(next); input.current?.focus(); }} />
            ${everythingMode ? html`<span class="palette-scope" data-everything-scope>${scope}</span>` : null}
          </div>` : null}
        <div ref=${list} id="palette-results" class="palette-list" role="listbox" aria-label=${t("Search results")}>
          ${everythingMode ? html`<${EverythingRows} search=${everything} rows=${found} needle=${needle} active=${active} setActive=${setActive} choose=${choose} />` : null}
          ${actionsFirst ? actionRows : null}
          ${results.length > 0 ? html`<p class="palette-group" aria-hidden="true">${t("Chats")}</p>` : null}
          ${results.map(({ row, hit }, position) => {
            const index = chatOffset + position;
            const id = hit ? hit.id : idOf(row);
            const title = hit ? hit.label : titleOf(row);
            const busy = row?.kind === "chat" ? working.has(row.chat.id) : false;
            return html`
              <button type="button" key=${hit ? `${hit.kind === "local" ? hit.chatId : hit.sessionId}:${hit.messageId}` : id} class=${`palette-row ${index === active ? "is-active" : ""}`}
                role="option" aria-selected=${index === active} data-thread-result data-highlighted=${index === active} aria-current=${id === selected ? "page" : undefined}
                onMouseMove=${() => setActive(index)} onClick=${() => choose(index)}>
                <span class="palette-lead">${busy ? html`<${Spinner} />` : null}</span>
                <span class="palette-text">
                  <span class="palette-title">${bold(title, titleNeedle(needle))}</span>
                  ${hit?.snippet ? html`<span class="palette-sub">${bold(snippetFrom(hit.snippet, titleNeedle(needle)), titleNeedle(needle))}</span>` : null}
                </span>
                <span class="palette-trail">
                  ${position < 9 ? html`<kbd class="palette-kbd" aria-hidden="true">⌘${position + 1}</kbd>` : null}
                </span>
              </button>`;
          })}
          ${!everythingMode && needle && results.length === 0 ? html`
            <p class="palette-note" role="status">${!historyQueryLongEnough(needle) ? t("Type at least 3 characters (2 in Chinese, Japanese or Korean) to search message history.") : history.status === "searching" || local.status === "searching" ? t("Searching message history…") : history.status === "error" || local.status === "error" ? t("History search could not finish.") : t("No chat matches that.")}</p>` : null}
          ${actionsFirst ? null : actionRows}
        </div>
        ${(history.status === "searching" || local.status === "searching") && results.length > 0 ? html`<p class="palette-foot" role="status">${t("Searching message history…")}</p>` : null}
        ${local.partial ? html`<p class="palette-foot" role="status">${t("Some local messages could not be searched. Results may be incomplete.")}</p>` : null}
        ${history.status === "error" || local.status === "error" ? html`<p class="palette-foot" role="alert">${t("Couldn't search message history; results above may be incomplete.")}</p>` : null}
        ${everythingMode && (everything.hasMore || everything.notice || everything.error) ? html`
          <div class="palette-foot palette-more">
            ${everything.notice || everything.error ? html`
              <p role="alert" data-everything-notice>
                ${t(everything.error ?? everything.notice)}
                <button type="button" class="palette-retry" onClick=${everything.hasMore ? everything.showMore : everything.retry}>${t("Try again")}</button>
              </p>` : null}
            ${everything.hasMore && everything.status !== "error" ? html`
              <${Button} variant="ghost" size="sm" data-everything-more disabled=${everything.loadingMore} onClick=${everything.showMore}>
                ${everything.loadingMore ? html`<${Spinner} />` : null}${t("Show more")}
              </${Button}>` : null}
          </div>` : null}
      </div>
    </div>
  `;
}

function EverythingRows({ search, rows, needle, active, setActive, choose }) {
  if (rows.length === 0) {
    const note = needle.length < 1 ? "Search chats, files, skills, agents, memory and help. Use \"quotes\" for exact text or /pattern/ for a regex."
      : search.status === "searching" ? "Searching everything…"
        : search.status === "error" ? "Search could not finish."
          : search.notice ? "No matches in the sources that could be searched."
            : "Nothing matches that in this workspace.";
    return html`<p class="palette-note" role="status">${note}</p>`;
  }
  return EVERYTHING_GROUPS.map(({ group, label: heading }) => {
    const members = rows.filter((row) => row.group === group);
    if (!members.length) return null;
    return html`
      <div role="group" aria-label=${heading} data-everything-group=${group} key=${group}>
        <p class="palette-group palette-group-gap" aria-hidden="true">${heading}</p>
        ${members.map((row) => {
          const index = rows.indexOf(row);
          return html`
            <button type="button" key=${row.key} class=${`palette-row ${index === active ? "is-active" : ""}`} role="option" aria-selected=${index === active}
              data-everything-result=${row.group} data-highlighted=${index === active} onMouseMove=${() => setActive(index)} onClick=${() => choose(index)}>
              <span class="palette-lead"></span>
              <span class="palette-text">
                <span class="palette-title">${bold(row.title, needle)}</span>
                ${row.snippet ? html`<span class="palette-sub">${row.location ? html`<span class="palette-location" data-everything-location>${row.location} · </span>` : null}${bold(snippetFrom(row.snippet, needle), needle)}</span>` : null}
              </span>
              <span class="palette-trail"><span class="palette-agent">${row.workspace}</span>${index < 9 ? html`<kbd class="palette-kbd" aria-hidden="true">⌘${index + 1}</kbd>` : null}</span>
            </button>`;
        })}
      </div>`;
  });
}

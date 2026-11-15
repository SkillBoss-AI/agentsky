import { html, useEffect, useState } from "htm/preact/standalone";
import * as bridge from "./bridge.mjs";
import { t } from "./i18n.mjs";
import { Icon } from "./icons.mjs";
import { keep, recalled, unchanged } from "./page-memory.mjs";
import { registerPage } from "./pages.mjs";
import { Button, PageFrame, SkeletonRows, StatePanel, ageLabel } from "./parts.mjs";
import { railNeed, railTitle } from "./sidebar.mjs";
import { RowTrail } from "./parts.mjs";
import { currentWorkspace } from "./thread-actions.mjs";
import { CHATS_HOME_COPY } from "./web-app-copy.mjs";
import { chatGroups, chatState, rowHasNews } from "./web-chat-status.mjs";
import { newestFirst } from "./rail-scope.mjs";

const REFRESH_MS = 20_000;

/** The chats newest first, as the rail lists them, with the mark each one shows; archived chats are left out. */
export function chatsHomeRows(chats) {
  const rows = (chats ?? []).filter((chat) => !chat.archived).map((chat) => {
    const state = chat.working && chat.attention !== "needs_you" ? "running" : chatState(chat.attention, chat.failed === true);
    return {
      id: chat.id,
      title: railTitle(chat.title, 240),
      line: state === "needs_you" || state === "failed" ? railNeed(chat.statusLine, state === "failed") : null,
      updatedAt: chat.updatedAt,
      state,
    };
  });
  return newestFirst(rows);
}

/** The rows whose title or line holds every word typed, in their order. */
export function matchingRows(rows, query) {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return rows;
  return rows.filter((row) => {
    const text = `${row.title} ${row.line ?? ""}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
}

const markOf = (state) => (state === "running" ? "working" : state === "idle" ? null : state);

function ChatsHome({ openChat, newChat, listed }) {
  // The list this workspace showed last time, else the one the sidebar already holds, draws at once; the read below replaces it.
  const memory = `chats-home:${currentWorkspace() ?? ""}`;
  const [chats, setChats] = useState(() => recalled(memory, Array.isArray(listed) ? listed : undefined));
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState("");
  const read = () => bridge.chats.list({ workspace: currentWorkspace() }).then((list) => { setChats((current) => keep(memory, unchanged(current, list))); setFailed(false); }, () => setFailed(true));
  useEffect(() => {
    void read();
    const timer = setInterval(() => { if (document.visibilityState !== "hidden") void read(); }, REFRESH_MS);
    return () => clearInterval(timer);
  }, []);
  const rows = chats === undefined ? null : chatsHomeRows(chats);
  const shown = rows ? matchingRows(rows, query) : null;
  const search = rows?.length ? html`<label class="search chats-home-search"><${Icon} name="search" size=${13} /><input type="search" value=${query} placeholder=${t("Search chats")} aria-label=${t("Search chats")} onInput=${(event) => setQuery(event.target.value)} /></label>` : null;
  const body = failed && !rows
    ? html`<${StatePanel} kind="error" title=${t(CHATS_HOME_COPY.failed)} action=${html`<${Button} variant="outline" onClick=${() => { setFailed(false); void read(); }}>${t(CHATS_HOME_COPY.retry)}<//>`} />`
    : rows === null
      ? html`<${SkeletonRows} rows=${6} label=${t("Loading chats")} />`
      : rows.length === 0
        ? html`<${StatePanel} kind="empty" title=${t(CHATS_HOME_COPY.empty)} action=${html`<${Button} onClick=${() => newChat()}>${t(CHATS_HOME_COPY.newChat)}<//>`} />`
        : shown.length === 0
          ? html`<p class="chats-home-none" role="status">${t("No chat matches that.")}</p>`
          : html`<div class="chats-home" data-chats-home>${chatGroups(shown, (row) => row).map((group) => html`
            <section key=${group.id} class="chats-home-group" aria-label=${t(group.label)} data-chats-group=${group.id}>
              <h2 class="chats-home-heading">${t(group.label)}</h2>
              <ul>${group.rows.map((row) => html`
                <li key=${row.id} class=${`chats-home-row ${rowHasNews(row.state) ? "is-unread" : ""}`} data-chat-row=${row.id} data-state=${row.state ?? "unknown"}>
                  <button type="button" class="chats-home-open" data-tooltip=${row.updatedAt ? ageLabel(row.updatedAt) : undefined} onClick=${() => openChat(row.id)}>
                    <strong class="chats-home-title">${row.title}</strong>
                    ${row.line ? html`<span class="chats-home-line">${row.line}</span>` : null}
                    <${RowTrail} state=${markOf(row.state)} need=${row.state === "needs_you" ? row.line : null} />
                  </button>
                </li>`)}
              </ul>
            </section>`)}</div>`;
  return html`<${PageFrame} name="chats" title=${t(CHATS_HOME_COPY.title)} actions=${search}>${body}<//>`;
}

registerPage({ id: "chats", title: t("Chats"), icon: "lucide-messages-square", order: 20, render: (context) => html`<${ChatsHome} openChat=${context.openChat} newChat=${context.newChat} listed=${context.chats} />` });

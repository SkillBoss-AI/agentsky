import { html, useCallback, useEffect, useRef, useState } from "htm/preact/standalone";
import { transcript as bridge } from "./bridge.mjs";
import { openDockTab, registerDockTab } from "./dock.mjs";
import { Icon, Spinner } from "./icons.mjs";
import { StatePanel } from "./parts.mjs";
import { Markdown } from "./markdown.mjs";
import { Composer } from "./composer.mjs";
import { offersNotes, quoteOf, readSideThread, recordedNotes, sideChatTranscript, sideHistory, writeSideThread } from "./side-chat-model.mjs";
import { t } from "./i18n.mjs";

const REQUEST_EVENT = "side-chat:request";
let pending = null;

/**
 * Hands a request to Side chat in the conversation on screen and opens its
 * tab: a question to ask now, a passage to ask about, or both.
 */
export function openSideChat(request = {}) {
  pending = request;
  openDockTab("side-chat");
  window.dispatchEvent(new CustomEvent(REQUEST_EVENT));
}

function takeRequest() {
  const request = pending;
  pending = null;
  return request;
}

function QuoteBlock({ text, onRemove }) {
  return html`
    <div class="side-quote">
      <${Icon} name="lucide-quote" size=${12} />
      <p>${text}</p>
      ${onRemove ? html`<button type="button" class="ui-button" data-variant="ghost" data-size="icon-sm" aria-label=${t("Remove quoted passage")} data-tooltip=${t("Remove quoted passage")} onClick=${onRemove}><${Icon} name="close" size=${12} /></button>` : null}
    </div>
  `;
}

/** Side chat: ask about the session without touching it, as the web's (Codex `/side`). */
export function SideChatPanel({ chat, thread: session, active }) {
  const sessionId = chat.sessionId;
  const [thread, setThread] = useState(() => readSideThread(sessionStorage, sessionId));
  const [draft, setDraft] = useState("");
  const [quote, setQuote] = useState(null);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState(null);
  const [focusKey, setFocusKey] = useState(0);
  const end = useRef(null);
  const latest = useRef({ thread, asking, items: session.items });
  latest.current = { thread, asking, items: session.items };

  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [thread.length, asking]);
  useEffect(() => { if (active) setFocusKey((count) => count + 1); }, [active]);

  const ask = useCallback(async (question, quoted) => {
    if (!question || latest.current.asking) return;
    const before = latest.current.thread;
    const asked = [...before, { role: "user", content: question, ...(quoted ? { quote: quoted } : {}) }];
    setThread(asked);
    setDraft("");
    setQuote(null);
    setError(null);
    setAsking(true);
    try {
      const result = await bridge.sideChat({ sessionId, transcript: sideChatTranscript(latest.current.items), history: sideHistory(before), question, quote: quoted });
      const answered = [...asked, { role: "assistant", content: result.answer, ...(result.looked?.length ? { looked: result.looked } : {}) }];
      setThread(answered);
      writeSideThread(sessionStorage, sessionId, answered);
    } catch (cause) {
      setThread(before);
      setDraft(question);
      setQuote(quoted);
      setError(cause?.message || t("Side chat could not be reached. Try again."));
    } finally {
      setAsking(false);
    }
  }, [sessionId]);

  const receive = useCallback((request) => {
    if (!request) return;
    const quoted = quoteOf(request.quote);
    const question = String(request.question ?? "").trim();
    if (question) { void ask(question, quoted); return; }
    if (quoted) setQuote(quoted);
    setFocusKey((count) => count + 1);
  }, [ask]);

  useEffect(() => {
    receive(takeRequest());
    const onRequest = () => receive(takeRequest());
    window.addEventListener(REQUEST_EVENT, onRequest);
    return () => window.removeEventListener(REQUEST_EVENT, onRequest);
  }, [receive]);

  const clear = () => {
    setThread([]);
    setError(null);
    writeSideThread(sessionStorage, sessionId, []);
  };

  return html`
    <div class="side-chat">
      <div class="side-chat-log">
        ${thread.length === 0 && !asking ? html`
          <${StatePanel} title=${t("Ask about this chat")}>${t("Questions here don’t interrupt the agent or enter its context. Answers use the transcript and can read the workspace, but never change it.")}</${StatePanel}>
        ` : html`
          <ol aria-live="polite">
            ${thread.map((entry, index) => entry.role === "user" ? html`
              <li key=${index} class="side-chat-mine">
                ${entry.quote ? html`<${QuoteBlock} text=${entry.quote} />` : null}
                <div class="side-chat-bubble">${entry.content}</div>
              </li>
            ` : html`
              <li key=${index} class="side-chat-answer">
                ${entry.looked ? html`<ul class="side-chat-looked">${entry.looked.map((step, at) => html`<li key=${at}>${step}</li>`)}</ul>` : null}
                <${Markdown} text=${entry.content} />
              </li>
            `)}
            ${asking ? html`<li role="status" class="side-chat-thinking"><${Spinner} /> ${t("Thinking…")}</li>` : null}
          </ol>
        `}
        <div ref=${end}></div>
      </div>
      <div class="side-chat-form">
        ${error ? html`<${StatePanel} kind="error" inline>${error}</${StatePanel}>` : null}
        <${Composer} compact value=${draft} onChange=${setDraft} busy=${asking} focusKey=${focusKey}
          placeholder=${quote ? t("Ask about this passage") : t("Ask a side question")}
          onSend=${(question) => { void ask(question, quote); }}
          extra=${quote ? html`<${QuoteBlock} text=${quote} onRemove=${() => setQuote(null)} />` : null}
          start=${thread.length > 0 ? html`<button type="button" class="ui-button" data-variant="ghost" data-size="icon-sm" aria-label=${t("Clear side chat")} data-tooltip=${t("Clear side chat")} disabled=${asking} onClick=${clear}><${Icon} name="lucide-eraser" size=${15} /></button>` : null} />
      </div>
    </div>
  `;
}

/** Notes: what the agent recorded with `notes.record`, with a reply to the agent beneath. */
export function NotesPanel({ chat, thread, onSend, busy }) {
  const notes = recordedNotes(thread.items);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState(null);
  const send = async (text) => {
    if (!onSend || busy) return false;
    setError(null);
    if (await onSend(text)) { setDraft(""); return true; }
    setError(t("The reply could not be sent. Try again."));
    return false;
  };
  return html`
    <div class="notes-panel">
      <div class="notes-list">
        ${notes.length === 0 ? html`<${StatePanel}>${t("No notes recorded yet.")}</${StatePanel}>` : html`
          <ol aria-label=${t("Recorded notes")}>
            ${notes.map((record, index) => html`
              <li key=${record.key} class=${record.pending ? "is-pending" : ""}>
                <span class="notes-number">${index + 1}.</span>
                ${record.malformed ? html`<span class="notes-bad">${t("Not recorded — the agent sent no note text.")}</span>` : html`<span>${record.note}</span>`}
                ${record.at ? html`<time datetime=${record.at}>${new Date(record.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</time>` : null}
                ${record.pending ? html`<em>${t("(recording…)")}</em>` : null}
              </li>
            `)}
          </ol>
        `}
      </div>
      <div class="notes-reply" aria-label=${t("Send reply to agent")}>
        ${error ? html`<${StatePanel} kind="error" inline>${error}</${StatePanel}>` : null}
        <${Composer} compact value=${draft} onChange=${setDraft} onSend=${send} busy=${!onSend || busy} sessionId=${chat?.sessionId ?? null} placeholder=${t("Reply to the agent…")} />
      </div>
    </div>
  `;
}

function selectionWithin(container) {
  const selection = window.getSelection();
  if (!container || !selection || selection.isCollapsed || selection.rangeCount === 0) return null;
  const range = selection.getRangeAt(0);
  if (!container.contains(range.commonAncestorContainer)) return null;
  const text = selection.toString().trim();
  if (!text) return null;
  const rect = range.getBoundingClientRect();
  return rect.width || rect.height ? { text, rect } : null;
}

/** "Ask in side chat" above a passage selected in `container`, as on the web. */
export function SideChatSelectionAction({ container }) {
  const [anchor, setAnchor] = useState(null);
  useEffect(() => {
    const element = container.current;
    if (!element) return undefined;
    const show = () => {
      const found = selectionWithin(element);
      setAnchor(found ? { text: found.text, top: found.rect.top, left: found.rect.left + found.rect.width / 2 } : null);
    };
    const hideWhenCleared = () => { if (!selectionWithin(element)) setAnchor(null); };
    const hide = () => setAnchor(null);
    element.addEventListener("mouseup", show);
    element.addEventListener("keyup", show);
    element.addEventListener("scroll", hide, { passive: true });
    document.addEventListener("selectionchange", hideWhenCleared);
    return () => {
      element.removeEventListener("mouseup", show);
      element.removeEventListener("keyup", show);
      element.removeEventListener("scroll", hide);
      document.removeEventListener("selectionchange", hideWhenCleared);
    };
  }, [container]);
  if (!anchor) return null;
  return html`
    <div class="side-ask" style=${`top:${anchor.top}px;left:${anchor.left}px`}>
      <button type="button" class="ui-button" data-variant="secondary" data-size="sm" onMouseDown=${(event) => event.preventDefault()} onClick=${() => {
        openSideChat({ quote: anchor.text });
        window.getSelection()?.removeAllRanges();
        setAnchor(null);
      }}><${Icon} name="lucide-messages-square" size=${14} /> ${t("Ask in side chat")}</button>
    </div>
  `;
}

window.addEventListener("keydown", (event) => {
  if (event.defaultPrevented || event.repeat || !event.altKey || !event.metaKey || event.ctrlKey || event.shiftKey || event.code !== "KeyS") return;
  event.preventDefault();
  openSideChat({});
});

const cloudSession = ({ chat }) => Boolean(chat?.sessionId) && !chat.local && !chat.readOnly;

registerDockTab({ id: "notes", order: 90, title: t("Notes"), icon: "lucide-sticky-note", flush: true, available: ({ chat, thread }) => offersNotes(chat, thread.items), relevant: ({ thread }) => recordedNotes(thread.items).length > 0, badge: ({ thread }) => { const count = recordedNotes(thread.items).length; return count ? String(count) : null; }, render: (context) => html`<${NotesPanel} ...${context} />` });
registerDockTab({ id: "side-chat", order: 200, title: t("Side chat"), icon: "lucide-messages-square", optIn: true, flush: true, shortcut: "⌥⌘S", available: cloudSession, render: (context) => html`<${SideChatPanel} key=${context.chat.sessionId} ...${context} />` });

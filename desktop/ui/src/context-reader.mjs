import { html, useEffect, useLayoutEffect, useState } from "htm/preact/standalone";
import * as bridge from "./bridge.mjs";
import { Spinner } from "./icons.mjs";
import { Button, Dialog } from "./parts.mjs";
import { openTeamThread } from "./thread-actions.mjs";
import { t } from "./i18n.mjs";

const seqOf = (ref) => (Number.isSafeInteger(ref?.seq) ? ref.seq : 0);

function Adjacent({ message }) {
  if (!message.text) return null;
  return html`<div class="context-reader-adjacent">
    ${message.role ? html`<p class="context-reader-role">${message.role}</p>` : null}
    <p class="context-reader-text is-clamped">${message.text}${message.truncated ? "…" : ""}</p>
  </div>`;
}

/**
 * Shows the source behind an Everything hit that has no thread of its own in the app — a message from the trace
 * library, an imported chat, an artifact's text or saved memory — read through the consumer app's context read, with
 * the messages around it for context and "Show more" for text longer than one read.
 */
export function ContextReader({ row, onClose, returnToTask = false }) {
  const ref = row.open.ref;
  const [read, setRead] = useState(null);
  const [text, setText] = useState("");
  const [state, setState] = useState("loading");
  const [loadingMore, setLoadingMore] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useLayoutEffect(() => bridge.on("auth:changed", onClose), [onClose]);

  useEffect(() => {
    let current = true;
    setState("loading");
    bridge.threads.contextRead({ ref, offset: 0, ...(row.sessionId ? { sessionId: row.sessionId } : {}) })
      .then((answer) => { if (current) { setRead(answer); setText(answer.text ?? ""); setState("ready"); } })
      .catch(() => { if (current) setState("error"); });
    return () => { current = false; };
  }, [row.key, attempt]);

  const more = async () => {
    if (read?.nextOffset == null) return;
    setLoadingMore(true);
    try {
      const next = await bridge.threads.contextRead({ ref, offset: read.nextOffset, ...(row.sessionId ? { sessionId: row.sessionId } : {}) });
      setRead((previous) => ({ ...previous, nextOffset: next.nextOffset ?? null }));
      setText((previous) => previous + (next.text ?? ""));
    } catch {
      setState("error");
    } finally {
      setLoadingMore(false);
    }
  };

  const openTask = async () => {
    const linked = read?.linked_task;
    if (!linked?.session_id) return;
    onClose();
    if (returnToTask) return;
    await openTeamThread({ id: linked.session_id, title: row.title });
  };

  const here = seqOf(ref);
  const adjacent = read?.adjacent ?? [];
  const footer = state === "ready" && read?.nextOffset != null
    ? html`<${Button} variant="secondary" size="sm" disabled=${loadingMore} onClick=${() => void more()}>${loadingMore ? html`<${Spinner} />` : null}${t("Show more")}</${Button}>`
    : null;
  return html`<${Dialog} title=${row.title} description=${`${row.workspace}${read?.role ? ` · ${read.role}` : ""}`} size="wide" class="context-reader" onClose=${onClose} footer=${footer}>
    <div data-context-reader>
      ${state === "loading" ? html`<div class="context-reader-loading"><${Spinner} /></div>` : null}
      ${state === "error" ? html`<p class="context-reader-error" role="alert">${t("This source could not be read.")}<button type="button" class="palette-retry" onClick=${() => setAttempt((value) => value + 1)}>${t("Try again")}</button></p>` : null}
      ${state === "ready" ? html`
        ${read?.linked_task?.session_id ? html`<p class="context-reader-role"><button type="button" class="link" onClick=${() => void openTask()}>${returnToTask ? t("Back to chat") : t("Open chat")}</button></p>` : null}
        ${adjacent.filter((message) => seqOf(message.ref) < here).map((message) => html`<${Adjacent} key=${seqOf(message.ref)} message=${message} />`)}
        <div class="context-reader-hit" data-context-reader-hit>
          ${read?.text === null ? html`<p class="context-reader-text is-muted">${t("This source has no readable text.")}</p>` : html`<p class="context-reader-text">${text}</p>`}
        </div>
        ${adjacent.filter((message) => seqOf(message.ref) > here).map((message) => html`<${Adjacent} key=${seqOf(message.ref)} message=${message} />`)}` : null}
    </div>
  </${Dialog}>`;
}

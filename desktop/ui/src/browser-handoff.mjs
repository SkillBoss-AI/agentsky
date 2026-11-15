import { html, useCallback, useEffect, useRef, useState } from "htm/preact/standalone";
import * as bridges from "./bridge.mjs";
import { Spinner } from "./icons.mjs";
import { Button, Dialog, Input, Notice } from "./parts.mjs";
import { t } from "./i18n.mjs";

const REFRESH_MS = 1500;
const KEYS = [["Enter", "Enter"], ["Tab", "Tab"], ["Backspace", "Delete"], ["Escape", "Esc"]];

/** Where a point on the shown frame lands on the agent's page, in the page's own pixels; null off the frame. */
export function framePoint(box, frame, clientX, clientY) {
  if (!box || !frame?.open || !box.width || !box.height) return null;
  return { x: Math.round(((clientX - box.left) / box.width) * frame.width), y: Math.round(((clientY - box.top) / box.height) * frame.height) };
}

/**
 * The agent's own browser, held by the person a hand-off is addressed to, as the web's hand-off view: the page
 * refreshes while it is open, and a click, typed text, a key or a scroll is played into the same page. Its tabs are the
 * browser's own, the list the agent sees; switching one brings it to the front for the agent too. Handing back is the
 * request's answer, made by `onDone`.
 */
export function BrowserHandoff({ sessionId, requestId, done, onClose, onDone }) {
  const [frame, setFrame] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [text, setText] = useState("");
  const working = useRef(false);
  const requestSequence = useRef(0);
  const framePending = useRef(false);
  const image = useRef(null);
  const load = useCallback(async (action) => {
    if (action ? working.current : (working.current || framePending.current)) return;
    if (!action) framePending.current = true;
    const sequence = ++requestSequence.current;
    if (action) { working.current = true; setBusy(true); }
    try {
      const answer = action ? await bridges.transcript.handoffAct({ sessionId, requestId, action }) : await bridges.transcript.handoffFrame({ sessionId, requestId });
      if (sequence !== requestSequence.current) return;
      if (!answer?.browser) { setFrame(null); setError(t("The agent's browser could not be reached.")); return; }
      setError(null);
      setFrame(answer.browser);
    } catch (cause) {
      if (sequence !== requestSequence.current) return;
      setFrame(null);
      setError(cause?.message || t("The agent's browser could not be reached."));
    } finally {
      if (!action) framePending.current = false;
      if (action && sequence === requestSequence.current) { working.current = false; setBusy(false); }
    }
  }, [sessionId, requestId]);
  useEffect(() => {
    void load();
    const timer = setInterval(() => { if (!working.current && document.visibilityState === "visible") void load(); }, REFRESH_MS);
    return () => { clearInterval(timer); requestSequence.current++; };
  }, [load]);
  const at = (event) => framePoint(image.current?.getBoundingClientRect(), frame, event.clientX, event.clientY);
  const type = (event) => {
    event.preventDefault();
    if (!text) return;
    void load({ type: "text", text });
    setText("");
  };
  return html`
    <${Dialog} size="wide" title=${t("The agent's browser")} description=${frame?.open ? frame.url : t("Finish the step the agent asked for, then hand the browser back.")} onClose=${onClose} data-browser-handoff-view
      footer=${html`<${Button} variant="ghost" onClick=${onClose}>${t("Close")}<//><${Button} disabled=${done || !frame || busy || Boolean(error)} onClick=${onDone}>${t("Done, hand back")}<//>`}>
      ${frame?.open && frame.tabs ? html`
        <div class="handoff-tabs" role="tablist" aria-label=${t("Tabs")} data-handoff-tabs>
          ${frame.tabs.map((tab) => html`<span key=${tab.id} class="handoff-tab">
            <${Button} role="tab" size="sm" variant=${tab.id === frame.activeTab ? "secondary" : "ghost"} aria-selected=${String(tab.id === frame.activeTab)} data-tooltip=${tab.url} disabled=${busy}
              onClick=${() => { if (tab.id !== frame.activeTab) void load({ type: "tab_select", tab: tab.id }); }}>${tab.title || tab.url || t("Untitled tab")}<//>
            ${frame.tabs.length > 1 ? html`<${Button} size="sm" variant="ghost" aria-label=${t("Close tab")} disabled=${busy} onClick=${() => void load({ type: "tab_close", tab: tab.id })}>×<//>` : null}
          </span>`)}
          <${Button} size="sm" variant="ghost" disabled=${busy} onClick=${() => void load({ type: "tab_open" })}>${t("New tab")}<//>
        </div>
      ` : null}
      ${frame?.open ? html`
        <img ref=${image} class="handoff-frame" data-handoff-frame src=${`data:image/jpeg;base64,${frame.jpeg}`} alt=${frame.title || t("The agent's browser")} draggable=${false}
          onClick=${(event) => { const point = at(event); if (point && !busy) void load({ type: "click", ...point }); }}
          onWheel=${(event) => { const point = at(event); if (point && !busy) void load({ type: "scroll", ...point, deltaY: Math.max(-1200, Math.min(1200, event.deltaY * 3)) }); }} />
        <form class="handoff-keys" onSubmit=${type}>
          <${Input} value=${text} placeholder=${t("Type into the selected field…")} aria-label=${t("Text to type")} autocomplete="off" onInput=${(event) => setText(event.target.value)} />
          <${Button} type="submit" variant="secondary" disabled=${busy || !text}>${t("Type")}<//>
          ${KEYS.map(([key, label]) => html`<${Button} key=${key} variant="secondary" size="sm" disabled=${busy} onClick=${() => void load({ type: "key", key })}>${label}<//>`)}
          ${busy ? html`<${Spinner} />` : null}
        </form>
      ` : frame ? html`<p class="quiet" role="status">${t("The agent's browser is not open any more. Hand it back and the agent will open it again.")}</p>`
        : error ? null : html`<p class="quiet"><${Spinner} /> ${t("Opening the agent's browser…")}</p>`}
      ${error ? html`<${Notice} tone="danger" role="alert">${error}<//>` : null}
    <//>
  `;
}

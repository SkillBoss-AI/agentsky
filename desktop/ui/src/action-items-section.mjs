import { html, useCallback, useEffect, useRef, useState } from "htm/preact/standalone";
import { app as appBridge, library as bridge, meetingNotes, thisMac } from "./bridge.mjs";
import { Button, StatePanel } from "./parts.mjs";
import { LANGUAGE, t } from "./i18n.mjs";
import { AskCompact } from "./ask-compact.mjs";
import { usePageShown } from "./pages.mjs";
import { ACTION_ITEM_LIST_COPY, actionItemListIncomplete } from "./web-action-items.mjs";
import { macActionItems, withMacAsks } from "./action-items-model.mjs";
import { readyNotes } from "./action-items-live.mjs";
import { onPressureChange, pressureNotices } from "./notices.mjs";

const quiet = (read) => read().catch(() => null);

/** Files › to-dos, above the document to-dos: everything waiting on the person, each answered on its card. `onCount` hears how many there are. */
export function ActionItemsSection({ onGo, onCount = null }) {
  const [items, setItems] = useState(null);
  const [failed, setFailed] = useState(false);
  const [problem, setProblem] = useState(null);
  const [busy, setBusy] = useState(null);
  const asked = useRef(0);

  const load = useCallback(async () => {
    const turn = ++asked.current;
    const [page, meeting, reach, update] = await Promise.all([
      quiet(() => bridge.asks({ lang: LANGUAGE })), quiet(() => meetingNotes.status()), quiet(() => thisMac.status()), quiet(() => appBridge.updateState()),
    ]);
    if (turn !== asked.current) return;
    setFailed(page === null || actionItemListIncomplete(page.partial));
    setItems(withMacAsks(page?.data, macActionItems({ meeting, reach, updateReady: update?.ready === true, pressures: pressureNotices(), notes: readyNotes() }, new Date().toISOString()), (word, values) => t(word, values)));
  }, []);
  useEffect(() => { void load(); return () => { asked.current += 1; }; }, [load]);
  useEffect(() => { onCount?.(items?.length ?? 0); }, [items?.length]);
  useEffect(() => onPressureChange(() => void load()), [load]);
  usePageShown(() => void load());

  const answer = async (ask, optionId) => {
    setBusy(ask.id);
    setProblem(null);
    try {
      await bridge.answerAsk(optionId ? { id: ask.id, option_id: optionId } : { id: ask.id });
      await load();
    } catch {
      setProblem(t(ACTION_ITEM_LIST_COPY.actionFailed));
    } finally {
      setBusy(null);
    }
  };

  if (!items?.length && !failed) return null;
  return html`
    <section class="action-items" data-action-items aria-label=${t(ACTION_ITEM_LIST_COPY.title)}>
      ${failed ? html`<${StatePanel} kind="error" inline action=${html`<${Button} variant="secondary" size="sm" onClick=${() => void load()}>${t(ACTION_ITEM_LIST_COPY.retry)}</${Button}>`}>${t(ACTION_ITEM_LIST_COPY.failed)}</${StatePanel}>` : null}
      ${problem ? html`<${StatePanel} kind="error" inline>${problem}</${StatePanel}>` : null}
      ${items?.length ? html`<ul class="action-items-list">${items.map((ask) => html`<${AskCompact} key=${ask.id} ask=${ask} busy=${busy === ask.id} onAnswer=${(target, optionId) => void answer(target, optionId)} onOpen=${onGo} />`)}</ul>` : null}
    </section>`;
}

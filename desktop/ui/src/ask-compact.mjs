import { html } from "htm/preact/standalone";
import { Button } from "./parts.mjs";
import { ResourceItem } from "./resource-item.mjs";
import { t } from "./i18n.mjs";
import { askCompactActions } from "./web-ask.mjs";

/**
 * The compact Ask card, the web's own (Files › to-dos): who is waiting, what is needed, why, and the answer on the card.
 * No colour says it waits; being in this list does. `onAnswer(ask, optionId)` answers it here, `onOpen(ask)` goes to
 * where it is answered in full.
 */
export function AskCompact({ ask, busy = false, onAnswer, onOpen }) {
  return html`<${ResourceItem} class="ask-compact" data-ask=${ask.id} data-kind=${ask.kind}>
    <span class="ask-compact-text">
      <span class="ask-compact-who">${t(ask.who.name)}</span>
      <span class="ask-compact-need">${t(ask.need)}</span>
      ${ask.why ? html`<span class="ask-compact-why">${ask.why}</span>` : null}
    </span>
    <span class="ask-compact-actions">
      ${askCompactActions(ask, { person: true }).map((action) => html`<${Button} key=${action.kind === "option" ? action.id : action.kind} variant="secondary" size="sm" disabled=${busy}
        onClick=${() => (action.kind === "open" ? onOpen(ask) : onAnswer(ask, action.kind === "option" ? action.id : null))}>${t(action.label)}</${Button}>`)}
    </span>
  </${ResourceItem}>`;
}

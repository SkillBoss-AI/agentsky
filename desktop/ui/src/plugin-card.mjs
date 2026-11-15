import { ResourceItem } from "./resource-item.mjs";
import { html } from "htm/preact/standalone";
import { Icon, Spinner } from "./icons.mjs";
import { t } from "./i18n.mjs";

/**
 * One directory item for plugins, connectors and Skills in Files:
 * its mark, name, one line, the provider and price in small type, and one corner action. Off, the
 * corner adds it ("Connect" for an app, "Add" otherwise); on, it shows a
 * check. `action` replaces the corner (a chat's or an agent's switch); `null` leaves the corner empty.
 * `needsYou` adds the one status a card shows. A press anywhere on the card opens the details; for the keyboard
 * and screen readers the name is the button that opens them, a sibling of the corner action, never its parent.
 */
export function PluginCard({ mark, name, line, price = null, on, verb = "add", busy = false, disabled = false, needsYou = false, action = undefined, onAdd, onOpen, children = null, ...attrs }) {
  const word = on ? t("More actions") : (verb === "connect" ? t("Connect") : t("Add"));
  // The Plugins page corner, as Codex draws it: Finish setup while it needs the person, then More actions once added, else Add.
  const finishing = action === undefined && needsYou;
  const corner = action !== undefined
    ? (action ? html`<span class="plugin-corner-slot" onClick=${(event) => event.stopPropagation()} onKeyDown=${(event) => event.stopPropagation()}>${action}</span>` : null)
    : finishing
    ? html`<button type="button" class="plugin-finish" data-plugin-action="finish" disabled=${disabled || busy} onClick=${(event) => { event.stopPropagation(); onOpen(); }}>
        ${busy ? html`<${Spinner} />` : t("Finish setup")}
      </button>`
    : html`<button type="button" class=${`plugin-corner ${on ? "is-on" : ""}`} data-plugin-action=${on ? "added" : verb} aria-label=${`${word} ${name}`} data-tooltip=${word}
        disabled=${disabled || busy} onClick=${(event) => { event.stopPropagation(); (on ? onOpen : onAdd)(); }}>
        ${busy ? html`<${Spinner} />` : html`<${Icon} name=${on ? "lucide-ellipsis" : "lucide-plus"} size=${on ? 18 : 20} />`}
      </button>`;
  const flagged = needsYou && !finishing;
  return html`
    <${ResourceItem} class="agents-card market-card plugin-card" data-tooltip-overflow=${line || name} data-plugin-on=${on ? "true" : "false"} data-plugin-needs-you=${needsYou ? "true" : null} onClick=${onOpen} ...${attrs}>
      <span class="plugin-mark" aria-hidden="true">${mark}</span>
      <div class="market-card-body">
        <button type="button" class="market-name plugin-open" data-plugin-open onClick=${(event) => { event.stopPropagation(); onOpen(); }}>${name}</button>
        ${line ? html`<p class="plugin-line">${line}</p>` : null}
        ${price || flagged ? html`<p class="plugin-meta">${flagged ? html`<span class="plugin-needs-you">${t("Needs you")}</span>` : null}${flagged && price ? " · " : null}${price}</p>` : null}
      </div>
      ${corner}
      ${children ? html`<div class="plugin-card-layer" onClick=${(event) => event.stopPropagation()} onKeyDown=${(event) => event.stopPropagation()}>${children}</div>` : null}
    </${ResourceItem}>
  `;
}

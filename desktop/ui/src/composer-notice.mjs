import { html, useState } from "htm/preact/standalone";
import { Icon } from "./icons.mjs";
import { Button, Popover } from "./parts.mjs";
import { StatusBar } from "./status-bar.mjs";

/**
 * Every note that changes what happens if the person sends now — out of credit, a subscription limit, a plan to
 * reconnect, this Mac running short — drawn from data in one shape, the web's ComposerNotice: a mark, a title over a
 * few words, one action, and at most a quiet link. Above the composer it is the composer StatusBar.
 *
 * `title` is the bar's label (the first line of `words` stands in when there is none); `words` is a line or an array
 * of lines. `action` is `{ label, run, disabled, secondary }`: solid, unless the notice is `quiet` or the action is
 * `secondary`. `dismiss` is `{ run, label }`: with a label it is a ghost button before the action ("Not now"), else the
 * bar's ✕. `more` is `{ label, run }`, a link on a line of its own. `placement="below"` is the short line under the
 * composer: `words` in muted text, a `mark` icon before them, `action` as a link and `tooltip` on the whole; `class`
 * places it (the line under the card by default, `composer-payer` for an item in the row under it). `placement="mark"`
 * is only the `mark` icon in the row under the card, `tooltip` on hover; pressing it opens a small panel above it
 * with `title`, `words` and `action`. Everything else (`data-*`, `role`) goes on the root. Callers own the facts and
 * the behaviour; this only draws.
 */
export function ComposerNotice({ tone = "default", quiet = false, mark, title = null, words = null, action = null, dismiss = null, more = null, placement = "above", tooltip, role, class: extra, ...hooks }) {
  if (placement === "mark") return html`<${ComposerMark} mark=${mark} title=${title} words=${words} action=${action} tooltip=${tooltip} hooks=${hooks} />`;
  if (placement === "below") {
    return html`<span class=${extra ?? "composer-below composer-below-note"} role=${role ?? "status"} data-tooltip=${tooltip} ...${hooks}>
      ${mark ? html`<${Icon} name=${mark} size=${14} />` : null}<span>${words ?? title}</span>
      ${action ? html`<${Button} variant="link" size="sm" disabled=${action.disabled} onClick=${action.run}>${action.label}</${Button}>` : null}
    </span>`;
  }
  const lines = [words].flat().filter(Boolean);
  const label = title ?? lines.shift();
  const detail = more ? [...lines, html`<button type="button" class="link" onClick=${more.run}>${more.label}</button>`] : lines;
  return html`
    <${StatusBar} placement="composer" tone=${tone} quiet=${quiet} mark=${mark} label=${label} detail=${detail} role=${role ?? (tone === "danger" ? "alert" : "status")} class=${extra}
      onDismiss=${dismiss && !dismiss.label ? dismiss.run : null} ...${hooks}>
      ${dismiss?.label ? html`<${Button} variant="ghost" size="sm" onClick=${dismiss.run}>${dismiss.label}</${Button}>` : null}
      ${action ? html`<${Button} variant=${quiet || action.secondary ? "secondary" : "default"} size="sm" disabled=${action.disabled} onClick=${action.run}>${action.label}</${Button}>` : null}
    </${StatusBar}>
  `;
}

function ComposerMark({ mark, title, words, action, tooltip, hooks }) {
  const [open, setOpen] = useState(false);
  const lines = [words].flat().filter(Boolean);
  return html`<span class="composer-anchor composer-mark" ...${hooks}>
    <button type="button" class="composer-icon" aria-label=${title} aria-haspopup="dialog" aria-expanded=${open} data-tooltip=${open ? undefined : tooltip ?? title} onClick=${() => setOpen(!open)}>
      <${Icon} name=${mark} size=${14} />
    </button>
    ${open ? html`
      <${Popover} label=${title} onClose=${() => setOpen(false)}>
        <div class="popover-head"><strong>${title}</strong></div>
        ${lines.map((line) => html`<p class="quiet pad">${line}</p>`)}
        ${action ? html`<p class="popover-foot"><${Button} variant="secondary" size="sm" disabled=${action.disabled} onClick=${() => { setOpen(false); action.run(); }}>${action.label}</${Button}></p>` : null}
      <//>
    ` : null}
  </span>`;
}

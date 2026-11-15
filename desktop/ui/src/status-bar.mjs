import { html } from "htm/preact/standalone";
import { Icon, Spinner } from "./icons.mjs";
import { t } from "./i18n.mjs";
import { IconButton } from "./parts.mjs";

const TONE_MARKS = { success: "lucide-check", warning: "lucide-triangle-alert", danger: "lucide-circle-alert" };
const PILL_LABEL = { float: 48, composer: 64, rail: 32 };

/** A named slot of the one floating layer, in the order first asked for. What renders there takes no space from the window. */
export function statusLayer(name) {
  const layer = document.querySelector(".status-layer") ?? document.body.appendChild(Object.assign(document.createElement("div"), { className: "status-layer" }));
  const found = layer.querySelector(`:scope > [data-slot="${name}"]`);
  if (found) return found;
  const slot = layer.appendChild(document.createElement("div"));
  slot.dataset.slot = name;
  return slot;
}

/**
 * The app's one small status surface: toasts, composer nudges, approval prompts and the live call bar all draw it, so
 * they read the same everywhere. Left to right it is a mark, the label with an optional detail line, the actions
 * (`children`) and a dismiss. A bar has at most one solid `default` Button, its main action, and it comes last;
 * every other action is `ghost`.
 *
 * `tone` is default, info, success, warning or danger. It colours the whole bar in the flow of a page; a floating bar
 * stays neutral and only its mark takes the colour. default is neutral throughout. `quiet` draws a bar in the flow the
 * way a floating one is drawn, for something at risk that has not stopped anything yet.
 * `mark` is "dot" or an icon name, and otherwise follows the tone; `pulse` makes the dot breathe and `busy` shows a
 * spinner. `detail` is one line or an array of lines. `onDismiss` adds the ✕, and `dismissProps` goes on that button.
 * `onPress` makes the mark and label one button named `pressLabel`; `tooltip` goes on them. `placement` is "float" (in
 * `statusLayer`, over the window), "composer" (flat, in the flow of a chat) or "rail" (in the left rail). `role` and every other prop, `class` and `data-*` included, go on the root.
 */
export function StatusBar({ tone = "default", quiet = false, mark = TONE_MARKS[tone] ?? null, pulse = false, busy = false, label, detail = null, children = null, onDismiss = null, dismissProps = null, onPress = null, pressLabel, tooltip, placement = "float", role, class: extra, ...props }) {
  const lines = [detail].flat().filter(Boolean);
  const hasActions = [children].flat(Infinity).some(Boolean);
  const pill = lines.length === 0 && String(label).length <= PILL_LABEL[placement];
  const head = html`
    ${busy ? html`<span class="status-bar-mark" aria-hidden="true"><${Spinner} label="" /></span>`
      : mark === "dot" ? html`<span class=${pulse ? "status-bar-dot is-pulsing" : "status-bar-dot"} aria-hidden="true"></span>`
      : mark ? html`<span class="status-bar-mark" aria-hidden="true"><${Icon} name=${mark} size=${14} /></span>` : null}
    <span class="status-bar-text">
      <strong class="status-bar-label">${label}</strong>
      ${lines.map((line) => html`<span class="status-bar-detail">${line}</span>`)}
    </span>`;
  return html`
    <div class=${["status-bar", extra].filter(Boolean).join(" ")} data-tone=${tone} data-quiet=${quiet ? "" : undefined} data-placement=${placement} data-shape=${pill ? "pill" : "card"} role=${role} ...${props}>
      <div class="status-bar-bar">
        ${onPress
          ? html`<button type="button" class="status-bar-head is-pressable" aria-label=${pressLabel} data-tooltip=${tooltip ?? pressLabel} onClick=${onPress}>${head}</button>`
          : html`<div class="status-bar-head" data-tooltip=${tooltip}>${head}</div>`}
        ${hasActions || onDismiss ? html`
          <span class="status-bar-actions">
            ${children}
            ${onDismiss ? html`<${IconButton} icon="lucide-x" label=${t("Dismiss")} class="status-bar-dismiss" onClick=${onDismiss} ...${dismissProps} />` : null}
          </span>` : null}
      </div>
    </div>`;
}

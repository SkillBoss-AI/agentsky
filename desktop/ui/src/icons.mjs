import { html } from "htm/preact/standalone";
import { AGENTSKY_MARK } from "./web-logos.mjs";
import { WEB_ICONS } from "./web-icons.mjs";
import { t } from "./i18n.mjs";

/** An outline glyph from the web's icon set (web-icons.mjs, lucide): an app short name such as "send", or "lucide-<name>" for any other lucide icon after `npm run sync:icons`. `stroke` overrides the line weight and `filled` paints it solid. */
export function Icon({ name, size = 16, stroke = 2, filled = false }) {
  return html`<svg class="icon" width=${size} height=${size} viewBox="0 0 24 24" fill=${filled ? "currentColor" : "none"} stroke="currentColor" stroke-width=${stroke} stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${(WEB_ICONS[name] ?? []).map(([tag, attrs]) => html`<${tag} ...${attrs} />`)}</svg>`;
}

/** AgentSky's mark: the web's canonical file, the one its header draws. */
export function Mark({ size = 22 }) {
  return html`<img class="mark" src=${AGENTSKY_MARK} width=${size} height=${size} alt="" />`;
}

/** The busy indicator, the web's Spinner: size xs | sm | md | lg | xl. A null label makes it decorative, for a spinner beside its own words. */
export function Spinner({ size = "xs", label = t("Loading") } = {}) {
  return html`<span class="ui-spinner" data-size=${size} ...${label ? { role: "status", "aria-label": label } : { "aria-hidden": "true" }}></span>`;
}

import { html } from "htm/preact/standalone";
import { Button, IconButton } from "./parts.mjs";
import { Icon } from "./icons.mjs";
import { t } from "./i18n.mjs";
import * as bridge from "./bridge.mjs";

/** A browser's page label, omitting its empty-window address. */
export function browserReachPage(reach) {
  return [reach.title, reach.url].find(value => value && value !== "about:blank") ?? "";
}

/** The shared Show and Stop controls for a browser on this Mac. */
export function BrowserReachControls({ reach, children }) {
  return html`<div class=${`browser-reach-controls${children ? " browser-reach-context" : ""}`}>
    <${Button} variant="ghost" size="sm" class="browser-reach-show" aria-label=${t("Show browser")} data-tooltip=${[t("Show browser"), browserReachPage({ url: reach.url })].filter(Boolean).join(" · ")} onClick=${() => bridge.thisMac.showBrowser({ id: reach.id }).catch(() => {})}>
      ${children ?? t("Show")}
      <${Icon} name="lucide-arrow-up-right" size=${12} />
    </${Button}>
    <${IconButton} icon="lucide-square" label=${t("Stop browser")} class="browser-reach-stop" onClick=${() => bridge.thisMac.stopBrowser({ id: reach.id }).catch(() => {})} />
  </div>`;
}

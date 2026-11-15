import { html } from "htm/preact/standalone";
import * as bridge from "./bridge.mjs";
import { publishLocalSetting, saveLocalSetting, useLocalSetting } from "./local-settings.mjs";
import { Icon } from "./icons.mjs";
import { openPage } from "./pages.mjs";
import { Button, StatePanel } from "./parts.mjs";
import { t } from "./i18n.mjs";

/** Records the confirmed local setting for mounted pages and the composer. */
export function publishMacOnlyMode(on) {
  publishLocalSetting("macOnlyMode", on);
}

/** Whether this Mac's cloud is off, or null while the first read is in flight. */
export function useMacOnlyMode() {
  return useLocalSetting("macOnlyMode", null, false);
}

/** Turns the cloud back on from wherever the person met the cloud-off state, so every open page follows at once. */
async function turnCloudOn() {
  try { await saveLocalSetting("macOnlyMode", bridge.settings.setMacOnlyMode, { on: false }); } catch { openPage("settings", { section: "mac" }); }
}

/**
 * The one calm state every cloud-only surface shows while the cloud is off.
 * On a page it is the page, centred: what is off, why this needs it, and one button that turns it back on.
 * `inline` is the compact form for a spot inside another surface, such as the composer.
 */
export function CloudOffCard({ feature = "this", title: heading = "The cloud is off", body = null, inline = false }) {
  const action = html`<${Button} variant=${inline ? "secondary" : "default"} size="sm" onClick=${turnCloudOn}>${t("Turn on cloud")}</${Button}>`;
  const title = t(heading);
  const text = body ? t(body) : t("Turn it on to use {feature} again.", { feature: t(feature) });
  if (inline) {
    return html`
      <div class="cloud-off is-inline" data-cloud-off=${feature}>
        <${Icon} name="lucide-cloud-off" size=${16} />
        <div class="cloud-off-text"><strong>${title}</strong><span>${text}</span></div>
        ${action}
      </div>
    `;
  }
  return html`<${StatePanel} class="cloud-off" icon="lucide-cloud-off" title=${title} action=${action}><span data-cloud-off=${feature}>${text}</span></${StatePanel}>`;
}

/** Renders `children` only while the cloud is on; otherwise the calm state. Nothing renders during the first read, so a cloud page never fires its requests with the cloud off. */
export function CloudGate({ feature, children }) {
  const off = useMacOnlyMode();
  if (off === null) return null;
  return off ? html`<${CloudOffCard} feature=${feature} />` : children;
}

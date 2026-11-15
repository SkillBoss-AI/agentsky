import { html, useState } from "htm/preact/standalone";
import * as bridge from "./bridge.mjs";
import { t } from "./i18n.mjs";
import { Button } from "./parts.mjs";
import { StatusBar } from "./status-bar.mjs";

let hiddenThisRun = false;

const FAILURE_WORDS = { disk: "Your disk is full. Free up space, then retry.", install: "It could not be installed.", none: "No update is ready." };

/** The rail's row for an update: a neutral "Update ready" with Restart, as Claude Code's sidebar shows it (the version is in its tooltip), and ✕ hides it until the next launch. A download or install that failed says why with a Retry, and cannot be hidden. When the platform no longer serves this version (`required` is the oldest it serves), the row says so and cannot be hidden either. */
export function RailUpdate({ version, restarting = false, failure = null, required = null }) {
  const [hidden, setHidden] = useState(hiddenThisRun);
  if (required && !failure) {
    return html`<${StatusBar} placement="rail" tone="warning" role="alert" label=${t("Update required")} detail=${t("Version {version} or later is needed to keep working.", { version: required })} data-update-required>
      <${Button} variant="secondary" size="sm" disabled=${restarting} onClick=${() => void bridge.app.restartToUpdate()}>${version ? t("Restart to update") : t("Check for updates")}<//>
    <//>`;
  }
  if (failure) {
    return html`<${StatusBar} placement="rail" tone="danger" role="alert" label=${t("Update failed")} detail=${t(FAILURE_WORDS[failure.reason] ?? FAILURE_WORDS.install)} data-update-failed>
      <${Button} variant="secondary" size="sm" onClick=${() => void bridge.app.restartToUpdate()}>${t("Try again")}<//>
    <//>`;
  }
  if (hidden) return null;
  const hide = () => {
    hiddenThisRun = true;
    setHidden(true);
  };
  return html`<${StatusBar} placement="rail" mark="lucide-download" busy=${restarting} label=${t("Update ready")} tooltip=${version ? t("Version {version}", { version }) : undefined} onDismiss=${hide} data-update-ready>
    <${Button} variant="secondary" size="sm" disabled=${restarting} aria-label=${version ? t("Restart to update to {version}", { version }) : t("Restart to update")} data-update-restart onClick=${() => void bridge.app.restartToUpdate()}>${t("Restart")}<//>
  <//>`;
}

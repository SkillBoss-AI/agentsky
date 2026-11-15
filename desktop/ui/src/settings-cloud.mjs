import { html, useState } from "htm/preact/standalone";
import * as bridge from "./bridge.mjs";
import { useMacOnlyMode } from "./cloud-state.mjs";
import { t } from "./i18n.mjs";
import { saveLocalSetting, useLocalSetting } from "./local-settings.mjs";
import { Section, Select } from "./parts.mjs";

/** The three ways this Mac can use the cloud, as one choice over the `macOnlyMode` and `cloudWhenNeeded` settings. */
export const CLOUD_MODES = [
  { value: "needed", label: t("Cloud when needed"), detail: t("Chats continue in the cloud when this Mac can't, using an eligible plan or credits.") },
  { value: "cloud", label: t("Cloud, no automatic moves"), detail: t("When this Mac can't continue a chat, you are told and the chat stays here.") },
  { value: "mac", label: t("Only on this Mac"), detail: t("Chats run here and nothing is uploaded or synced. Team chats, automations and cloud agents ask to turn the cloud back on.") },
];

/** The choice the two stored settings describe, or null until the ones it depends on are read. */
export function cloudMode(macOnly, cloudWhenNeeded) {
  if (typeof macOnly !== "boolean") return null;
  if (macOnly) return "mac";
  if (typeof cloudWhenNeeded !== "boolean") return null;
  return cloudWhenNeeded ? "needed" : "cloud";
}

/** The setting writes that make `mode` true, in order, leaving untouched what already matches. */
export function cloudModeWrites(mode, macOnly, cloudWhenNeeded) {
  if (mode === "mac") return macOnly ? [] : [["macOnlyMode", true]];
  const writes = [];
  if ((cloudWhenNeeded !== false) !== (mode === "needed")) writes.push(["cloudWhenNeeded", mode === "needed"]);
  if (macOnly) writes.push(["macOnlyMode", false]);
  return writes;
}

const writer = (key) => (key === "macOnlyMode" ? bridge.settings.setMacOnlyMode : bridge.settings.setCloudWhenNeeded);

/** Settings › This Mac › Cloud: where chats run, as one choice. */
export function CloudModeChoice() {
  const macOnly = useMacOnlyMode();
  const whenNeeded = useLocalSetting("cloudWhenNeeded", null, true);
  const [busy, setBusy] = useState(false);
  const mode = cloudMode(macOnly, whenNeeded);
  const choose = async (next) => {
    setBusy(true);
    try {
      for (const [key, on] of cloudModeWrites(next, macOnly, whenNeeded)) await saveLocalSetting(key, writer(key), { on });
    } catch {} finally { setBusy(false); }
  };
  const chosen = CLOUD_MODES.find((entry) => entry.value === mode);
  return html`
    <${Section} data-cloud-mode=${mode ?? ""}>
      <div class="setting">
        <div class="setting-text"><strong>${t("Use the cloud")}</strong><span class="wrap">${chosen ? t(chosen.detail) : ""}</span></div>
        <${Select} aria-label=${t("Use the cloud")} value=${mode ?? ""} disabled=${mode === null || busy} onChange=${(event) => choose(event.target.value)}>
          ${CLOUD_MODES.map((entry) => html`<option key=${entry.value} value=${entry.value}>${t(entry.label)}</option>`)}
        </${Select}>
      </div>
    </${Section}>
  `;
}

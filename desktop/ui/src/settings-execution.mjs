import { html } from "htm/preact/standalone";
import * as bridge from "./bridge.mjs";
import { t } from "./i18n.mjs";
import { saveLocalSetting, useLocalSetting } from "./local-settings.mjs";
import { Section, Select, SettingRow } from "./parts.mjs";

const MODES = [
  { value: "shared", label: "Shared VM", detail: "Teammates share one persistent VM. Each chat can give that teammate a VM of their own." },
  { value: "sandbox", label: "Sandbox", detail: "Each turn runs in the ephemeral sandbox." },
];

/** Settings › This Mac: which computer agents run on, and which harness loops them. The two choices are independent. */
export function ExecutionSettings() {
  const mode = useLocalSetting("executionMode", "shared", "shared");
  const harness = useLocalSetting("agentHarness", "echo", "echo");
  const setMode = (value) => saveLocalSetting("executionMode", (payload) => bridge.settings.setExecutionMode(payload), { mode: value });
  const setHarness = (value) => saveLocalSetting("agentHarness", (payload) => bridge.settings.setAgentHarness(payload), { id: value });
  const chosen = MODES.find((entry) => entry.value === mode) ?? MODES[0];
  return html`
    <${Section} data-execution-mode=${mode ?? "shared"}>
      <${SettingRow} title=${t("Agent computer")} description=${t(chosen.detail)}>
        <${Select} aria-label=${t("Agent computer")} value=${mode ?? "shared"} onChange=${(event) => setMode(event.target.value)}>
          ${MODES.map((entry) => html`<option key=${entry.value} value=${entry.value}>${t(entry.label)}</option>`)}
        </${Select}>
      </${SettingRow}>
      <${SettingRow} title=${t("Agent harness")} description=${t("The agent loop for every bot. It changes without moving the sandbox or the dedicated VM.")}>
        <${Select} aria-label=${t("Agent harness")} value=${harness ?? "echo"} onChange=${(event) => setHarness(event.target.value)}>
          <option value="echo">${t("Echo")}</option>
          <option value="shell">${t("Shell")}</option>
        </${Select}>
      </${SettingRow}>
    </${Section}>
  `;
}

import { formatUsd } from "./cost-readout.mjs";
const LIVE = new Set(["preparing", "running", "reconnecting"]);

/** Whether a browser is still at work. */
export const browserLive = (browser) => Boolean(browser) && LIVE.has(browser.status);

/** How soon to read a browser again, as the web's pane polls it: every five seconds while it works or its costs settle, else every fifteen. */
export function nextPollMs(browser) {
  return browser && browser.costs.accountingState !== "pending" && !LIVE.has(browser.status) ? 15000 : 5000;
}

/** A browser pane's status word, in the web's comparison wording. */
export function browserStatusLabel(browser, { error = false, ready = false } = {}) {
  if (error) return "Reconnecting";
  if (!browser) return ready ? "Preparing" : "Connecting";
  if (browser.status === "completed") {
    const verified = browser.verification?.status;
    return verified === "passed" ? "Verified complete" : verified === "failed" ? "Task incomplete" : "Unverified outcome";
  }
  return browser.status[0].toUpperCase() + browser.status.slice(1);
}

/** What a browser cost, as the pane's facts line says it. */
export function costLine(browser) {
  if (!browser) return "Cost pending";
  const { chargedUsd, totalUsd, pricingComplete, accountingState } = browser.costs;
  return `${formatUsd(Math.max(chargedUsd, totalUsd))}${accountingState === "pending" ? "+" : ""}${pricingComplete === false ? " · cost incomplete" : ""}`;
}

/** What an empty screen says while there is no screenshot. */
export function waitingText(browser) {
  if (browser?.status === "blocked") return "This browser task is blocked. Review the status and transcript below.";
  if (browser?.status === "failed") return "The browser task failed. Review its actions and transcript below.";
  if (browser && ["completed", "stopped", "expired"].includes(browser.status)) return "The browser has ended. Review its actions and transcript below.";
  return "Waiting for the live browser…";
}

/** The models that wrote Jev's text entries, as the web names them. */
export function helperLabel(models = []) {
  const names = [...new Set(models.map((model) => (/^inception\/mercury-2\.5(-\d{8})?$/.test(model) ? "Mercury 2.5" : model)))];
  return names.length ? `${names.join(" + ")} text-entry helper${names.length > 1 ? "s" : ""}` : "Text-entry helper";
}

/** The comparison's agents that drive a browser: every visible one of a browser comparison, else the Jev ones; a blind agent shows none. */
export function browserColumns(columns, comparison) {
  return (columns ?? []).filter((column) => !column.blind && (comparison?.browser === true || String(column.agentType).toLowerCase() === "jev"));
}

import { html, useEffect, useState } from "htm/preact/standalone";
import * as bridge from "./bridge.mjs";
import { browserLive, browserStatusLabel, costLine, helperLabel, nextPollMs, waitingText } from "./browser-model.mjs";
import { Icon } from "./icons.mjs";
import { formatUsd } from "./cost-readout.mjs";
import { t } from "./i18n.mjs";
import { Notice, StatePanel } from "./parts.mjs";

function useBrowser(sessionId, retry) {
  const [state, setState] = useState({ browser: null, error: null, ready: false });
  useEffect(() => {
    let live = true;
    let timer = null;
    const poll = async () => {
      let wait = 5000;
      try {
        const browser = await bridge.threads.browser({ sessionId });
        if (!live) return;
        wait = nextPollMs(browser);
        setState({ browser, error: null, ready: true });
      } catch (cause) {
        if (!live) return;
        setState((current) => ({ ...current, error: cause.message || "Could not load the browser." }));
      }
      if (live) timer = setTimeout(poll, wait);
    };
    void poll();
    return () => { live = false; clearTimeout(timer); };
  }, [sessionId, retry]);
  return state;
}

function BrowserPane({ chat, column, expanded, onExpand, onOpenTranscript }) {
  const [retry, setRetry] = useState(0);
  const [stopping, setStopping] = useState(false);
  const [stopError, setStopError] = useState(null);
  const { browser, error, ready } = useBrowser(column.sessionId, retry);
  const jev = String(column.agentType).toLowerCase() === "jev";
  const helper = helperLabel(browser?.helperModels ?? []);
  const label = column.name;
  const resolved = browser?.resolvedModels?.length ? browser.resolvedModels : browser?.resolvedModel ? [browser.resolvedModel] : [];
  const pending = browser?.costs.accountingState === "pending";
  const unpriced = (models) => browser?.costs.unpricedModels?.some((model) => models.includes(model)) ?? false;
  const modelCost = (amount, models) => (unpriced(models) ? t("{amount} so far", { amount: formatUsd(amount) }) : formatUsd(amount));
  const stop = async () => {
    setStopping(true);
    setStopError(null);
    try {
      await bridge.threads.stopBrowser({ id: chat.id, columnId: column.id, sessionId: column.sessionId });
      setRetry((value) => value + 1);
    } catch {
      setStopError("Could not confirm the stop. Retry to stop this browser.");
    } finally {
      setStopping(false);
    }
  };
  return html`
    <section class="browser-pane" aria-label=${t("{label} browser", { label })} data-browser-pane=${column.id}>
      <div class="browser-pane-head">
        <div class="browser-pane-title"><h2>${label}</h2>${jev ? html`<p>${t("{helper} · included in costs", { helper })}</p>` : null}</div>
        <button type="button" class="ui-button" data-variant="ghost" data-size="icon-sm" aria-label=${t("Reconnect {label} browser", { label })} data-tooltip=${t("Reconnect browser")} onClick=${() => setRetry((value) => value + 1)}><${Icon} name="lucide-refresh-cw" size=${15} /></button>
        <button type="button" class="ui-button" data-variant="ghost" data-size="icon-sm" aria-label=${t(expanded ? "Collapse {label} browser" : "Expand {label} browser", { label })} data-tooltip=${expanded ? t("Collapse browser") : t("Expand browser")} onClick=${onExpand}><${Icon} name=${expanded ? "lucide-minimize-2" : "lucide-maximize-2"} size=${15} /></button>
      </div>
      <p class="browser-pane-facts" aria-live="polite">
        <span>${browserStatusLabel(browser, { error: Boolean(error), ready })}</span>
        <span>${t("{value}s elapsed", { value: Math.floor((browser?.elapsedMs ?? 0) / 1000) })}</span>
        <span>${browser?.actionCount ?? browser?.actions.length ?? 0} ${t("actions")}</span>
        <span>${costLine(browser)}</span>
      </p>
      <p class="browser-pane-url" title=${browser?.url}>${browser?.url ?? t("Preparing an isolated browser…")}</p>
      <div class="browser-pane-screen">
        ${browser?.lastScreenshot
          ? html`<img src=${browser.lastScreenshot} alt=${t("{label} {value} browser screenshot", { label, value: browserLive(browser) ? "live" : "final" })} />`
          : html`<p>${error ?? browser?.error ?? waitingText(browser)}</p>`}
      </div>
      ${stopError ? html`<${StatePanel} kind="error" inline>${stopError}</${StatePanel}>` : null}
      ${browser?.error ? html`<${StatePanel} kind="error" inline>${browser.error}</${StatePanel}>` : null}
      ${error ? html`<${Notice} tone="warning">${t("{error} Retrying automatically.", { error })}</${Notice}>` : null}
      <div class="browser-pane-body">
        ${browser?.lastScreenshot && browserLive(browser) ? html`<p>${t("Live snapshots update as the agent works.")}${browser.lastScreenshotAt ? t(" Updated {value}.", { value: new Date(browser.lastScreenshotAt).toLocaleTimeString() }) : ""}</p>` : null}
        ${browser?.progress && (browserLive(browser) || browser.status === "blocked") ? html`<p>${browser.progress}</p>` : null}
        <p class="browser-pane-claim"><span>${t("Task verification:")} <strong>${browser?.verification?.status ?? "unverified"}</strong></span></p>
        ${browser?.verification ? html`<ul class="browser-pane-checks">${browser.verification.checks.map((check) => html`<li key=${check.label} title=${check.detail}>${check.status === "passed" ? "✓" : "—"} ${check.label}: ${check.status}${check.detail ? html`<span>${check.detail}</span>` : null}</li>`)}</ul>` : null}
        <details><summary>${t("Action history ({count})", { count: browser?.actions.length ?? 0 })}</summary>
          <ol class="browser-pane-actions">${(browser?.actions ?? []).map((action) => html`<li key=${action.id}><strong>${action.verb}</strong> ${action.detail}</li>`)}</ol>
        </details>
        <details><summary>${t("Cost breakdown")}</summary>
          ${browser ? html`
            ${pending ? html`<p>${t("Costs are still settling.")}</p>` : null}
            ${browser.costs.pricingComplete === false ? html`<p>${t("Some prices are missing, so this total is incomplete.")}</p>` : null}
            <ul>
              <li>${jev ? t("Jev decisions") : t("Model calls")}: ${modelCost(browser.costs.decisionUsd, resolved)}</li>
              ${jev ? html`<li>${helper}: ${modelCost(browser.costs.helperUsd, browser.helperModels ?? [])}</li>` : null}
              <li>${t("Browser: {value}", { value: formatUsd(browser.costs.browserUsd) })}</li>
              <li>${t("Computer time: {value}", { value: formatUsd(browser.costs.runtimeUsd) })}</li>
              ${(browser.costs.otherUsd ?? 0) > 0 ? html`<li>${t("Other services: {value}", { value: formatUsd(browser.costs.otherUsd) })}</li>` : null}
            </ul>
          ` : html`<p>${t("Model receipts appear as usage is recorded.")}</p>`}
        </details>
        <div class="browser-pane-buttons">
          <button type="button" class="ui-button" data-variant="secondary" data-size="sm" onClick=${onOpenTranscript}>${t("Open transcript")}</button>
          ${browserLive(browser) ? html`<button type="button" class="ui-button" data-variant="secondary" data-size="sm" disabled=${stopping} onClick=${stop}>${stopping ? t("Stopping…") : t("Stop browser")}</button>` : null}
        </div>
      </div>
    </section>
  `;
}

/** The browsers of a comparison's agents side by side, as the web's live browser comparison draws them; a pane can take the whole width, and Open transcript shows that agent's conversation. */
export function BrowserComparison({ chat, columns, onOpenTranscript }) {
  const [expanded, setExpanded] = useState(null);
  const shown = columns.filter((column) => !expanded || expanded === column.id);
  return html`
    <div class=${`browser-comparison ${!expanded && shown.length > 1 ? "is-pair" : ""}`} data-browser-comparison>
      ${shown.map((column) => html`<${BrowserPane} key=${column.id} chat=${chat} column=${column} expanded=${expanded === column.id}
        onExpand=${() => setExpanded((value) => (value === column.id ? null : column.id))} onOpenTranscript=${() => onOpenTranscript(column)} />`)}
    </div>
  `;
}

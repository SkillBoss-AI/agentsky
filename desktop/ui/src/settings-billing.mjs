import { html, useCallback, useEffect, useState } from "htm/preact/standalone";
import * as bridge from "./bridge.mjs";
import { Icon, Spinner } from "./icons.mjs";
import { ConfirmDialog, Notice, Switch, Section, Select, SettingRow } from "./parts.mjs";
import { Usage } from "./settings-surfaces.mjs";
import { CloudGate } from "./cloud-state.mjs";
import { t } from "./i18n.mjs";
import { cacheHitText } from "./cost-readout.mjs";
import { priceChangeAhead, workspaceBillingCopy } from "./web-workspace-billing-copy.mjs";

const AMOUNTS = [10, 20, 50, 100];
const THRESHOLDS = [5, 10, 20];
const STRIPE_RATE = 0.029;
const STRIPE_FLAT_USD = 0.3;
const GROUPS = [["day", t("By day")], ["kind", t("By kind")], ["session", t("By chat")], ["api_key", t("By API key")]];
const SOURCES = [["", t("All sources")], ["session", t("Chats")], ["api_key", t("API keys")]];
const USD = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

/** Money as the web's Billing writes it, with thousands separators. */
export const usd = (value) => USD.format(Number(value) || 0);

/** What a card is charged for `creditUsd` of credit: Stripe's 2.9% + $0.30 grossed up and rounded up to the cent, as the web charges it. */
export function chargeFor(creditUsd) {
  const cents = ((creditUsd + STRIPE_FLAT_USD) / (1 - STRIPE_RATE)) * 100;
  return Math.ceil(cents - 1e-7) / 100;
}

/** The card processing fee within {@link chargeFor}. */
export const feeFor = (creditUsd) => Math.round((chargeFor(creditUsd) - creditUsd) * 100) / 100;

/** What became of a payment, in the web's words. */
export function topupNotice(result) {
  if (result.state === "success") return { text: result.amountUsd ? t("{amount} in credits was added.", { amount: usd(result.amountUsd) }) : t("Credits were added."), alert: false };
  if (result.state === "pending") return { text: t("Payment still confirming. Credits appear here soon."), alert: false };
  if (result.state === "canceled") return { text: t("No payment was made."), alert: false };
  return { text: t("Payment not confirmed. If you were charged, the credits will still arrive."), alert: true };
}

const CARD_NOTICE = {
  added: { text: t("Card saved. Nothing was charged."), alert: false },
  canceled: { text: t("No card was saved."), alert: false },
  error: { text: t("The card could not be saved. Try again."), alert: true },
};

const day = (date) => date.toISOString().slice(0, 10);

/** The web's default usage range: the last 30 UTC days up to today. */
export function defaultRange(now = new Date()) {
  const to = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const from = new Date(to);
  from.setUTCDate(from.getUTCDate() - 29);
  return { from: day(from), to: day(to) };
}

/** The platform's range for the days shown, its end exclusive; null when the dates are not a range of 1 to 366 days. */
export function usageRange(from, to) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) return null;
  const start = new Date(`${from}T00:00:00Z`);
  const end = new Date(`${to}T00:00:00Z`);
  const span = (end - start) / 86_400_000 + 1;
  if (!Number.isFinite(span) || span < 1 || span > 366) return null;
  end.setUTCDate(end.getUTCDate() + 1);
  return { from, to: day(end) };
}

const when = (iso) => new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
const brand = (name) => (name ? name.charAt(0).toUpperCase() + name.slice(1) : t("Card"));

function AddCredits({ account, onDone }) {
  const [busy, setBusy] = useState(null);
  const [confirming, setConfirming] = useState(null);
  const [error, setError] = useState(null);
  const card = account?.card ?? null;
  const buy = async (amountUsd) => {
    setBusy(amountUsd);
    setError(null);
    try {
      onDone({ topup: await bridge.billing.topUp({ amountUsd }) });
    } catch (cause) {
      setError(cause.message || t("The payment page could not be opened. Try again."));
    } finally {
      setBusy(null);
      setConfirming(null);
    }
  };
  const saveCard = async () => {
    setBusy("card");
    setError(null);
    try {
      onDone({ card: (await bridge.billing.addCard()).outcome });
    } catch (cause) {
      setError(cause.message || t("The card form could not be opened. Try again."));
    } finally {
      setBusy(null);
    }
  };
  return html`
    <h3 class="settings-heading">${t("Add credits")}</h3>
    <${Section} data-add-credits>
      <div class="setting">
        <div class="setting-text">
          <strong>${t("Amount")}</strong>
          <span class=${error ? "wrap is-alert" : ""} role=${error ? "alert" : undefined}>${error ?? (card ? t("Saved card, plus a fee") : t("Card via Stripe, plus a fee"))}</span>
        </div>
        <span class="settings-inline">
          ${AMOUNTS.map((amount) => html`
            <button type="button" key=${amount} class="ui-button" data-variant="secondary" data-size="sm" data-add-amount=${amount} disabled=${busy !== null || !account}
              onClick=${() => (card ? setConfirming(amount) : buy(amount))}>${busy === amount ? html`<${Spinner} /> ` : null}${t("Add {amount}", { amount: `$${amount}` })}</button>
          `)}
        </span>
      </div>
      <${SettingRow} title=${t("Payment method")} description=${card ? `${brand(card.brand)} •••• ${card.last4}` : t("No card saved")}>
        <button type="button" class="ui-button" data-variant="secondary" data-size="sm" data-save-card disabled=${busy !== null || !account} onClick=${saveCard}>${busy === "card" ? html`<${Spinner} /> ` : null}${card ? t("Replace Card") : t("Save a Card")}</button>
      </${SettingRow}>
    </${Section}>
    ${confirming !== null ? html`
      <${ConfirmDialog} title=${t("Add {amount} in credits?", { amount: usd(confirming) })} busy=${busy !== null} data-confirm-charge
        confirmLabel=${t("Charge {amount}", { amount: usd(chargeFor(confirming)) })} busyLabel=${t("Charging…")} confirmProps=${{ "data-confirm-charge-button": true }}
        onClose=${() => setConfirming(null)} onConfirm=${() => buy(confirming)}>
        <p class="wrap">${t("{credits} in credits plus a {fee} fee, charged to your saved card.", { credits: usd(confirming), fee: usd(feeFor(confirming)) })}</p>
      <//>
    ` : null}
  `;
}

function AutoTopup({ account, onChanged }) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const auto = account.autoTopup;
  const save = async (change) => {
    setSaving(true);
    setError(null);
    try {
      await bridge.billing.autoTopup(change);
      await onChanged();
    } catch (cause) {
      setError(cause.message);
    } finally {
      setSaving(false);
    }
  };
  const status = saving ? t("Saving…")
    : auto.enabled ? (account.card ? t("Charges {card}", { card: `${brand(account.card.brand)} ···${account.card.last4}` }) : null)
    : auto.optedOut ? null
    : t("Turns on with your first card top-up");
  const line = error ?? status;
  return html`
    <${Section} data-auto-topup>
      <div class="setting">
        <div class="setting-text"><strong>${t("Auto top-up")}</strong>${line ? html`<span class=${error ? "wrap is-alert" : ""} aria-live="polite">${line}</span>` : null}</div>
        <${Switch} label=${t("Auto top-up")} checked=${auto.enabled} disabled=${saving} onChange=${(enabled) => save({ enabled })} />
      </div>
      ${auto.enabled && auto.failure ? html`
        <div class="setting" role="alert" data-auto-topup-failure>
          <div class="setting-text"><strong>${auto.failure.paused ? t("Auto top-up is paused") : t("The last auto top-up didn't go through")}</strong><span class="wrap is-alert">${auto.failure.reason}</span></div>
        </div>
      ` : null}
      <${SettingRow} title=${t("When balance is below")} description=${t("{amount} per top-up with fees", { amount: usd(chargeFor(auto.amountUsd)) })}>
        <${Select} aria-label=${t("Auto top-up threshold")} value=${String(Math.round(auto.thresholdUsd))} disabled=${saving} onChange=${(event) => save({ thresholdUsd: Number(event.target.value) })}>
          ${THRESHOLDS.map((value) => html`<option key=${value} value=${String(value)}>$${value}</option>`)}
        </${Select}>
        <span class="grant">${t("add")}</span>
        <${Select} aria-label=${t("Auto top-up amount")} value=${String(Math.round(auto.amountUsd))} disabled=${saving} onChange=${(event) => save({ amountUsd: Number(event.target.value) })}>
          ${AMOUNTS.map((value) => html`<option key=${value} value=${String(value)}>$${value}</option>`)}
        </${Select}>
      </${SettingRow}>
    </${Section}>
  `;
}

function AccountUsage() {
  const [range, setRange] = useState(defaultRange);
  const [groupBy, setGroupBy] = useState("day");
  const [source, setSource] = useState("");
  const [summary, setSummary] = useState(null);
  const [error, setError] = useState(null);
  const [retry, setRetry] = useState(0);
  const [exported, setExported] = useState(null);
  const query = usageRange(range.from, range.to);
  const exportCsv = async () => {
    setExported({ busy: true });
    try {
      const { saved } = await bridge.billing.exportUsage({ ...query, source });
      setExported(saved ? { saved } : null);
    } catch (cause) {
      setExported({ error: cause.message });
    }
  };
  useEffect(() => {
    if (!query) return undefined;
    let live = true;
    setSummary(null);
    setError(null);
    setExported(null);
    bridge.billing.usage({ ...query, groupBy, source }).then((next) => { if (live) setSummary(next); }, () => { if (live) setError(t("Check the filters and try again.")); });
    return () => { live = false; };
  }, [query?.from, query?.to, groupBy, source, retry]);
  const totals = summary?.totals;
  return html`
    <h3 class="settings-heading">${t("Usage")}</h3>
    <${Section} data-account-usage>
      ${totals ? html`
        <${SettingRow} data-usage-totals=${totals.billedCostUsd} title=${t("Total spend")} description=${t("{calls} calls · {amount} on API keys", { calls: totals.calls.toLocaleString(), amount: usd(totals.bySource.api_key.billedCostUsd) })}>
          <span class="settings-value settings-balance">${usd(totals.billedCostUsd)}</span>
        </${SettingRow}>
      ` : null}
      <${SettingRow} title=${t("Range")} description=${t("UTC dates")}>
        <input class="settings-input" type="date" aria-label=${t("From date")} value=${range.from} onInput=${(event) => setRange((current) => ({ ...current, from: event.target.value }))} />
        <input class="settings-input" type="date" aria-label=${t("To date")} value=${range.to} onInput=${(event) => setRange((current) => ({ ...current, to: event.target.value }))} />
      </${SettingRow}>
      <${SettingRow} title=${t("Show")}>
        <${Select} aria-label=${t("Usage source")} value=${source} onChange=${(event) => setSource(event.target.value)}>${SOURCES.map(([value, label]) => html`<option key=${value} value=${value}>${label}</option>`)}</${Select}>
        <${Select} aria-label=${t("Usage grouping")} value=${groupBy} onChange=${(event) => setGroupBy(event.target.value)}>${GROUPS.map(([value, label]) => html`<option key=${value} value=${value}>${label}</option>`)}</${Select}>
        ${query ? html`<button type="button" class="ui-button" data-variant="secondary" data-size="sm" data-usage-export disabled=${exported?.busy === true} onClick=${exportCsv}><${Icon} name="lucide-download" size=${13} /> ${exported?.busy ? t("Exporting…") : t("Export CSV")}</button>` : null}
      </${SettingRow}>
      ${exported?.saved ? html`<div class="setting" role="status" data-usage-exported><div class="setting-text"><span class="wrap">${t("Saved to {path}", { path: exported.saved })}</span></div></div>` : null}
      ${exported?.error ? html`<div class="setting" role="alert"><div class="setting-text"><strong>${t("Could not export usage")}</strong><span class="wrap is-alert">${exported.error}</span></div></div>` : null}
      ${!query ? html`<div class="setting"><div class="setting-text"><strong>${t("Choose a valid date range")}</strong><span class="is-alert">${t("At most 366 days.")}</span></div></div>` : null}
      ${error ? html`<div class="setting" role="alert"><div class="setting-text"><strong>${t("Could not load usage")}</strong><span class="wrap is-alert">${error}</span></div><button type="button" class="ui-button" data-variant="secondary" data-size="sm" onClick=${() => setRetry((value) => value + 1)}>${t("Try again")}</button></div>` : null}
      ${query && !error && !summary ? html`<div class="setting"><div class="setting-text"><span><${Spinner} /> ${t("Loading usage…")}</span></div></div>` : null}
      ${totals ? html`
        <${SettingRow} title=${t("Tokens")} description=${html`${t("{input} input · {output} output · {cached} cached input", { input: totals.inputTokens.toLocaleString(), output: totals.outputTokens.toLocaleString(), cached: totals.cachedInputTokens.toLocaleString() })}${cacheHitLine(totals)}`} />
      ` : null}
    </${Section}>
    ${summary ? html`
      <${Section} data-usage-breakdown>
        ${summary.groups.length === 0 ? html`<div class="setting"><div class="setting-text"><span>${t("No usage in this range.")}</span></div></div>` : null}
        ${summary.groups.map((group) => html`
          <${SettingRow} key=${`${group.source}:${group.key ?? "other"}`} title=${group.label} description=${html`${t(group.source === "api_key" ? "API key · {calls} calls" : "Session · {calls} calls", { calls: group.calls.toLocaleString() })}${cacheHitLine(group)}`}>
            <span class="settings-value">${usd(group.billedCostUsd)}</span>
          </${SettingRow}>
        `)}
      </${Section}>
    ` : null}
  `;
}

/** " · Cache hit 9,000 / 10,000 input (90%)" for a usage row, or nothing when it recorded no input. */
export function cacheHitLine(measure) {
  const text = cacheHitText({ input: measure.inputTokens, cachedInput: measure.cachedInputTokens });
  return text ? ` · ${t("Cache hit")} ${text}` : "";
}

function Activity({ activity }) {
  return html`
    <h3 class="settings-heading">${t("Payments & credits")}</h3>
    <${Section} data-credit-activity>
      ${activity.length === 0 ? html`<${SettingRow} title=${t("No payments or credits yet")} />` : null}
      ${activity.map((row) => html`
        <${SettingRow} key=${row.id} data-activity-row title=${row.description} description=${when(row.at)}>
          <span class=${`settings-value ${row.amountUsd >= 0 ? "is-credit" : ""}`}>${row.amountUsd >= 0 ? "+" : "−"}${usd(Math.abs(row.amountUsd))}</span>
        </${SettingRow}>
      `)}
    </${Section}>
  `;
}

/**
 * Settings → Billing as the web has it, inside the app: the balance, adding
 * credits on Stripe's page in a window of its own (or charging a saved card
 * after the person confirms the total), the card, auto top-up, the default
 * session budget (`budget`), account-wide usage, usage by chat, and the
 * latest payments and credits.
 */
export function Billing(props) {
  return html`<${CloudGate} feature="Billing"><${BillingContent} ...${props} /></${CloudGate}>`;
}

function BillingContent({ budget }) {
  const [account, setAccount] = useState(null);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const read = useCallback(() => bridge.billing.account().then((next) => { setAccount(next); setError(null); }, (cause) => setError(cause.message)), []);
  useEffect(() => {
    void read();
    window.addEventListener("focus", read);
    return () => window.removeEventListener("focus", read);
  }, [read]);
  const done = async ({ topup, card }) => {
    setNotice(topup ? topupNotice(topup) : CARD_NOTICE[card] ?? CARD_NOTICE.error);
    await read();
  };
  return html`
    <div class="settings-stack" data-billing>
      ${error ? html`<${Notice} tone="danger">${t("Your balance could not be read.")} ${error} <button type="button" class="ui-button" data-variant="secondary" data-size="sm" onClick=${read}>${t("Try again")}</button><//>` : null}
      <${Section}>
        <div class="setting" data-tooltip=${t("Bonus credit is non-refundable.")}>
          <div class="setting-text">
            <strong>${t("Balance")}</strong>
            <span class=${notice?.alert ? "wrap is-alert" : notice ? "wrap" : ""} role=${notice ? (notice.alert ? "alert" : "status") : undefined} data-billing-notice>${notice?.text ?? (account ? t("{purchased} purchased · {bonus} bonus", { purchased: usd(account.purchasedBalanceUsd), bonus: usd(account.bonusBalanceUsd) }) : "")}</span>
          </div>
          <span class="settings-value settings-balance" data-balance>${account ? usd(account.balanceUsd) : error ? "—" : html`<${Spinner} />`}</span>
        </div>
      </${Section}>
      ${priceChangeAhead() ? html`<${Notice} title=${t(workspaceBillingCopy.priceChangeTitle)} data-price-change-notice>${t(workspaceBillingCopy.priceChangeNotice)}<//>` : null}
      <${AddCredits} account=${account} onDone=${done} />
      ${account ? html`<${AutoTopup} account=${account} onChanged=${read} />` : null}
      ${budget}
      <${AccountUsage} />
      <${Usage} />
      ${account ? html`<${Activity} activity=${account.activity} />` : null}
    </div>
  `;
}

import { html, useEffect, useState } from "htm/preact/standalone";
import * as bridge from "./bridge.mjs";
import { Spinner } from "./icons.mjs";
import { PageFrame, StatePanel, Section } from "./parts.mjs";
import { registerPage } from "./pages.mjs";
import { t } from "./i18n.mjs";

const cents = (amount) => `$${(Number(amount) / 100).toFixed(2)}`;
const when = (iso) => new Date(iso).toLocaleString(undefined, { year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/** Where an agent's price on a task stands, and whether it may still be disputed — the web's words for each state. */
export function feeState(fee, now = new Date()) {
  const price = cents(fee.fee.amount);
  if (fee.dispute?.ruling === "refunded" || fee.status === "refunded") return { text: `Refunded. A reviewer agreed the task was not completed and ${price} went back to your credit.`, disputable: false };
  if (fee.dispute?.ruling === "upheld") return { text: `The charge of ${price} stands. A reviewer looked at what you wrote and at the task, and found it was completed.`, disputable: false };
  if (fee.status === "disputed") return { text: `Waiting for a ruling. A reviewer is looking at what you wrote; ${price} stays charged until they decide.`, disputable: false };
  if (fee.status === "released") return { text: `Given back. The task ended without a result, so ${price} went back to your credit.`, disputable: false };
  if (fee.status === "held") return { text: `${price} is set aside from your credit. It is taken when the task gives its first result, and given back if you archive or delete the task before that.`, disputable: false };
  if (fee.status === "awaiting_confirmation") return { text: `Nothing has been charged. The task is waiting for you to confirm ${price}.`, disputable: false };
  if (fee.status === "declined") return { text: t("Nothing was charged. You did not confirm the price."), disputable: false };
  const open = fee.dispute_until !== null && new Date(fee.dispute_until) > now;
  return open
    ? { text: `${price} was charged when the task gave its first result.`, disputable: true }
    : { text: `${price} was charged. The 72 hours to say the task was not completed have passed.`, disputable: false };
}

function Fee({ sessionId, initial }) {
  const [fee, setFee] = useState(initial);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const state = feeState(fee);
  const send = async () => {
    setBusy(true);
    setError(null);
    try {
      const { fees } = await bridge.fees.dispute({ sessionId, feeSessionId: fee.session_id, reason });
      const updated = fees.find((item) => item.session_id === fee.session_id);
      if (updated) setFee(updated);
      else setError(t("This could not be sent. Try again."));
    } catch (cause) { setError(cause.message || t("This could not be sent. Try again.")); } finally { setBusy(false); }
  };
  return html`
    <${Section} aria-label=${t("Agent price")} data-fee-state=${fee.dispute?.ruling ?? fee.status}>
      <div class="setting">
        <div class="setting-text"><strong>@${fee.handle}</strong><span class="wrap" role="status" data-fee-status>${state.text}</span></div>
      </div>
      ${fee.dispute ? html`
        <div class="setting" data-fee-dispute-sent>
          <div class="setting-text"><strong>${t("What you wrote")}</strong><span class="wrap">${when(fee.dispute.disputed_at)}: ${fee.dispute.reason}${fee.dispute.ruled_at ? t(" Decided on {value}.", { value: when(fee.dispute.ruled_at) }) : ""}</span></div>
        </div>
      ` : null}
      ${state.disputable ? html`
        <div class="setting setting-column" data-fee-dispute-form>
          <label class="setting-text"><strong>${t("Was the task not completed?")}</strong><span class="wrap">${t("Say what went wrong. You can send this once, until {value}.", { value: when(fee.dispute_until) })}</span>
            <textarea class="settings-input" rows="4" maxlength="1000" aria-label=${t("What went wrong")} value=${reason} onInput=${(event) => setReason(event.target.value)}></textarea>
            <span class="wrap">${t("A reviewer reads this and the task, then either gives the price back to your credit or lets the charge stand. Usage is not refunded.")}</span>
          </label>
          <button type="button" class="ui-button" data-variant="default" data-size="sm" disabled=${busy || !reason.trim()} onClick=${send}>${busy ? t("Sending…") : t("Send to a reviewer")}</button>
        </div>
      ` : null}
      ${error ? html`<div class="setting" role="alert"><div class="setting-text"><span class="wrap is-alert">${error}</span></div></div>` : null}
    </${Section}>
  `;
}

/** A Market agent's price on one of the person's tasks, as the web's fee page shows it: where it stands, and disputing it while that is open. */
function FeeDisputePage({ payload, openChat }) {
  const [task, setTask] = useState(null);
  const [error, setError] = useState(null);
  const sessionId = payload?.sessionId;
  const load = () => bridge.fees.read({ sessionId, handle: payload?.handle }).then((next) => { setTask(next); setError(null); }, (cause) => setError(cause.message));
  useEffect(() => { if (sessionId) void load(); }, [sessionId, payload?.handle]);
  return html`
    <${PageFrame} name="fee" title=${t("Agent price")} back=${payload?.chatId ? { label: t("Back to the chat"), onClick: () => openChat(payload.chatId) } : null}>
      <div class="settings-stack" data-fee-page>
        ${error ? html`<${StatePanel} kind="error" inline action=${html`<button type="button" class="ui-button" data-variant="secondary" data-size="sm" onClick=${load}>${t("Try again")}</button>`}>${error}</${StatePanel}>` : null}
        ${!task && !error ? html`<p class="quiet"><${Spinner} /> ${t("Loading…")}</p>` : null}
        ${task && task.fees.length === 0 ? html`<p class="quiet">${t("This chat has no agent's price of yours.")}</p>` : null}
        ${task?.fees.map((fee) => html`<${Fee} key=${fee.session_id} sessionId=${sessionId} initial=${fee} />`)}
      </div>
    </${PageFrame}>
  `;
}

registerPage({ id: "fee-dispute", title: t("Agent price"), nav: false, render: (context) => html`<${FeeDisputePage} payload=${context.payload} openChat=${context.openChat} />` });

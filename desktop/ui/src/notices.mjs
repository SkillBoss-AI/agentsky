import { html, render, useEffect, useState } from "htm/preact/standalone";
import * as bridge from "./bridge.mjs";
import { pressureLine, pressurePlacement } from "./pressure-line.mjs";
import { creditNotice } from "./rich-text.mjs";
import { t } from "./i18n.mjs";
import { ComposerNotice } from "./composer-notice.mjs";
import { Button } from "./parts.mjs";
import { StatusBar, statusLayer } from "./status-bar.mjs";
import { PLAN_RECONNECT_COPY } from "./web-app-copy.mjs";
import { RESULT_HOLD_MS } from "./web-notifications.mjs";

// The app's one transient confirmation, the web's sonner toast: a short line in the window’s notification footer that says
// an action worked ("Copied", "Connected") and goes away by itself. Errors that need reading stay inline (parts.mjs
// Notice); a toast is only for news the person can miss.
let toastHost = null;
let toasts = [];
let nextToast = 1;

function drawToasts() {
  toastHost ??= statusLayer("toasts");
  render(html`
    <div class="toast-stack" role="region" aria-label=${t("Notifications")}>
      ${toasts.map((toast) => html`
        <${StatusBar} key=${toast.id} placement="float" tone=${toast.tone} mark=${toast.mark} label=${toast.text} detail=${toast.detail} role=${toast.tone === "danger" ? "alert" : "status"} aria-live=${toast.tone === "danger" ? "assertive" : "polite"} data-toast
          onKeyDown=${(event) => { if (event.key === "Escape") { event.stopPropagation(); dismiss(toast.id); } }} onDismiss=${() => dismiss(toast.id)}>
          ${toast.action ? html`<${Button} variant=${toast.action.primary ? "secondary" : "ghost"} size="sm" disabled=${toast.pending} onClick=${async () => {
            if (toast.pending) return;
            toast.pending = true; drawToasts();
            try { await toast.action.onClick(); dismiss(toast.id); }
            catch (cause) { toast.pending = false; drawToasts(); notify("Could not open the chat. Try again.", { tone: "danger" }); }
          }}>${toast.pending ? t("Opening…") : toast.action.label}</${Button}>` : null}
        </${StatusBar}>`)}
    </div>
  `, toastHost);
}

function dismiss(id) {
  const toast = toasts.find((entry) => entry.id === id);
  if (!toast) return;
  clearTimeout(toast.timer);
  toasts = toasts.filter((entry) => entry.id !== id);
  drawToasts();
}

/**
 * Shows a short-lived confirmation in its own footer space, clear of the composer and document controls, and returns a function that
 * takes it away early. `tone: "danger"` is for a failure the person should hear about but need not act on here. The
 * same text shown again while it is still up replaces it rather than stacking. A notice about work is neutral and has no
 * mark: where it sits and what it says tell the person it needs them. It passes words already written for the person
 * (`translated`); its `action.primary` draws the one action as a button rather than a link. A toast with an action stays
 * until it is used or dismissed, so a person who reads slowly can still reach it. A notice about work (`about`) keeps
 * its kind's own hold instead: Done and Shared go after theirs, a Needs you (hold 0) stays; the rail keeps it either way.
 */
export function notify(text, { tone = "default", translated = false, duration = RESULT_HOLD_MS, action = null, detail = null, key = null, about = null } = {}) {
  const words = translated ? String(text ?? "").trim() : t(String(text ?? "").trim());
  if (!words) return () => {};
  for (const same of toasts.filter((entry) => entry.text === words || (key && entry.key === key))) dismiss(same.id);
  const id = nextToast++;
  const toast = { id, text: words, detail, key, about, tone, mark: about ? null : undefined, action, pending: false, timer: duration > 0 && (!action || about) ? setTimeout(() => dismiss(id), duration) : null };
  toasts = [...toasts.slice(-2), toast];
  drawToasts();
  return () => dismiss(id);
}

/** Takes away every pop-up `over` says is done with; each is judged by the `about` it was shown with. */
export function retireNotices(over) {
  for (const toast of toasts.filter((entry) => entry.about && over(entry.about))) dismiss(toast.id);
}

/**
 * Copies `text` through the main process, which can write the clipboard even when the window is not focused, and
 * says "Copied" (or `done`) in a toast. Resolves to whether it was copied; a failure is said in a toast too.
 */
export async function copyText(text, { done = "Copied" } = {}) {
  try {
    await bridge.artifacts.copy({ text: String(text ?? "") });
    notify(done);
    return true;
  } catch {
    notify("Could not copy. Try again.", { tone: "danger" });
    return false;
  }
}

const refusals = new Map();
const watchers = new Set();

/** Records why a chat's last send was refused, so its composer can show the matching notice. */
export function noteRefusal(chatId, cause) {
  refusals.set(chatId, { code: cause?.code ?? null, message: cause?.message ?? "" });
  for (const watcher of watchers) watcher();
}

/** Forgets a chat's recorded refusal. */
export function clearRefusal(chatId) {
  if (!refusals.delete(chatId)) return;
  for (const watcher of watchers) watcher();
}

/** The refusal recorded for a chat's last send, or null. */
export function useRefusal(chatId) {
  const [, redraw] = useState(0);
  useEffect(() => {
    const watcher = () => redraw((count) => count + 1);
    watchers.add(watcher);
    return () => watchers.delete(watcher);
  }, []);
  return refusals.get(chatId) ?? null;
}

const pressures = new Map();
const pressureWatchers = new Set();
const PRESSURE_DISMISSED_MS = 24 * 60 * 60 * 1000;
const dismissedPressures = new Map();
let liftHandler = () => {};

/** Records what is pressing on a chat that runs on this Mac (disk, memory, battery, its plan's limit), so its composer can say it. */
export function notePressure(chatId, notice) {
  if (Date.now() - (dismissedPressures.get(notice?.title) ?? -Infinity) < PRESSURE_DISMISSED_MS) return;
  pressures.set(chatId, notice);
  for (const watcher of pressureWatchers) watcher();
}

/** Every chat's pressure notice, with the chat it is on. */
export function pressureNotices() {
  return [...pressures].map(([chatId, notice]) => ({ chatId, ...notice }));
}

/** Calls `watcher` when a pressure notice comes or goes, until the answer is called. */
export function onPressureChange(watcher) {
  pressureWatchers.add(watcher);
  return () => pressureWatchers.delete(watcher);
}

/** Forgets a chat's pressure notice. */
export function clearPressure(chatId) {
  if (!pressures.delete(chatId)) return;
  for (const watcher of pressureWatchers) watcher();
}

/** "Not now": takes this notice off every chat, and it stays off for a day unless the words change, which is news. */
export function dismissPressure(chatId) {
  const title = pressures.get(chatId)?.title;
  if (title) dismissedPressures.set(title, Date.now());
  for (const [id, notice] of [...pressures]) if (notice.title === title) clearPressure(id);
}

/** Forgets what pressed on a chat's run once that run has ended; a plan limit stays, since it still holds for the next message. */
export function clearRunPressure(chatId) {
  if (pressures.get(chatId)?.kind === "plan") return;
  clearPressure(chatId);
}

/** How "Continue in the cloud" moves a chat: the app's own lift, registered once by the app. `handler(chatId, agentType, place)` gets the agent to continue on (null for the chat's own) and "cloud" or "mac". */
export function onPressureLift(handler) {
  liftHandler = handler;
}

/**
 * Hands a chat on this Mac to `agentType` (Claude Code or Codex): `place` "cloud" moves it to the cloud through the
 * app's lift, its own agent or the other; "mac" starts the other agent on this Mac in the same folder with the
 * conversation so far.
 */
export function liftChat(chatId, agentType = null, place = "cloud") {
  liftHandler(chatId, agentType, place);
}

function usePressure(chatId) {
  const [, redraw] = useState(0);
  useEffect(() => {
    const watcher = () => redraw((count) => count + 1);
    pressureWatchers.add(watcher);
    return () => pressureWatchers.delete(watcher);
  }, []);
  const notice = pressures.get(chatId);
  useEffect(() => {
    if (notice) retireNotices((about) => about.covers === notice.kind);
  }, [notice?.kind]);
  if (!notice) return { notice: null, action: null };
  const act = () => {
    clearPressure(chatId);
    if (notice.action === "lift") liftHandler(chatId);
    else bridge.local.pressureAction({ chatId, action: notice.action }).catch(() => {});
  };
  return { notice, action: notice.action && notice.actionLabel ? { label: notice.actionLabel, run: act } : null };
}

/**
 * Said above a Mac chat's composer only when this Mac or its plan stops the chat now (`pressurePlacement` "card"):
 * the problem with its number, what it does to the chat here, and at most one action — "Continue in the cloud" when
 * this chat can continue there. It never asks for credits: if the cloud refuses the move for credit, the chat's
 * credit notice says so then.
 */
export function PressureNotice({ chatId }) {
  const { notice, action } = usePressure(chatId);
  if (pressurePlacement(notice) !== "card") return null;
  return html`<${ComposerNotice} tone="danger" title=${notice.title} words=${[notice.body, notice.note]} data-pressure=${notice.kind}
    dismiss=${{ label: t("Not now"), run: () => dismissPressure(chatId) }} action=${action} />`;
}

/**
 * A pressure that does not need the person yet (low memory, a low battery, a plan near its limit, a filling disk):
 * one quiet icon in the row under the composer, its line in the tooltip and, when pressed, the words and the one
 * action ("Continue in the cloud", "Free up space") in a small panel. A run is never interrupted by it.
 */
export function PressureMark({ chatId }) {
  const { notice, action } = usePressure(chatId);
  if (pressurePlacement(notice) !== "mark") return null;
  return html`<${ComposerNotice} placement="mark" mark="lucide-gauge" title=${notice.title}
    words=${[notice.body, notice.note]} tooltip=${pressureLine(notice)} data-pressure=${notice.kind} action=${action} />`;
}

/**
 * Who pays, in the row under the new-chat composer, when a chat that would run in the cloud runs on this Mac instead
 * because the account has no credit: the person's own plan, with the full sentence in the tooltip, and Add credit,
 * which brings the cloud back. A new account sees it first, so it never says credit ran out.
 */
export function LocalPayerNote({ name }) {
  const plan = name === "Codex" ? "ChatGPT" : "Claude";
  return html`<${ComposerNotice} placement="below" class="composer-payer" data-local-fallback=${true} mark="lucide-laptop" tooltip=${t("Running on this Mac on your {plan} plan. Cloud agents use credit.", { plan })}
    words=${t("{plan} plan", { plan })} action=${{ label: t("Add credit"), run: () => bridge.transcript.buyCredits().catch(() => {}) }} />`;
}

/** The Terminal command that signs an agent's own CLI in on this Mac. */
export const localSignInCommand = (agent) => (agent === "codex" ? "codex login" : "claude login");

/** The waiting plan that would run `model`; a plan is only waiting while no account of it still works. */
export function planToReconnect(model, waiting) {
  return model?.plan ? waiting.find((plan) => plan.provider === model.plan) ?? null : null;
}

/** Says before sending that the plan behind this chat needs signing in again, and that the chat uses credits until it is. */
export function PlanReconnectNotice({ plan }) {
  return html`<${ComposerNotice} tone="warning" mark="lucide-refresh-cw" title=${t(PLAN_RECONNECT_COPY.title, { name: plan.name })} words=${t(PLAN_RECONNECT_COPY.body)} data-plan-reconnect=${plan.provider}
    action=${{ label: t(PLAN_RECONNECT_COPY.action), run: () => void bridge.transcript.connectAccount().catch(() => {}) }} />`;
}

/**
 * Shown under the composer when the agent picked on this Mac is installed but its CLI is signed out: the picker
 * keeps it pickable, this says how to sign in (`command`, the found CLI's own, else the usual one), and the list refreshes on its own once the window regains focus.
 */
export function LocalSignInNotice({ agent, name, command = localSignInCommand(agent) }) {
  const [before, after] = t("Run {command} in Terminal to continue.").split("{command}");
  return html`<${ComposerNotice} mark="lucide-terminal" title=${t("Sign in to {name} on this Mac first", { name })} words=${html`<span>${before}<code>${command}</code>${after}</span>`} data-local-sign-in=${agent}
    action=${{ label: t("Copy command"), run: () => copyText(command, { done: t("Command copied") }) }} />`;
}

/**
 * The out-of-credits notice, as the web shows it beside a blocked message:
 * connect an app for credit while that offer is open, buy credits, and, once
 * the balance is back, Resend. The balance is read again whenever the window
 * regains focus. With `draft` the notice goes away once credit is back,
 * because the words are still in the composer.
 */
export function CreditsNotice({ onResend = null, draft = false, refused = false, note = null }) {
  const [credits, setCredits] = useState({ balanceUsd: 0 });
  useEffect(() => {
    let live = true;
    const read = () => bridge.transcript.credits().then((next) => { if (live) setCredits(next); }, () => {});
    read();
    window.addEventListener("focus", read);
    return () => {
      live = false;
      window.removeEventListener("focus", read);
    };
  }, []);
  const notice = creditNotice(credits, { draft, refused });
  if (!notice) return null;
  const recovered = notice.state === "recovered";
  const action = notice.actions.includes("resend") && onResend ? { label: t("Resend"), run: onResend }
    : notice.actions.includes("buy") ? { label: t("Add credit"), run: () => bridge.transcript.buyCredits().catch(() => {}) } : null;
  return html`<${ComposerNotice} tone=${recovered ? "success" : "warning"} mark=${recovered ? undefined : "lucide-credit-card"} title=${t(notice.title)} words=${[t(notice.text), !recovered && note]}
    role=${recovered ? "status" : "alert"} data-execution-block=${notice.state} action=${action} />`;
}

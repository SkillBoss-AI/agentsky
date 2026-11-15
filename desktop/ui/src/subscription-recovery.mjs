import { html, useEffect, useLayoutEffect, useRef, useState } from "htm/preact/standalone";
import * as bridge from "./bridge.mjs";
import { t } from "./i18n.mjs";
import { ComposerNotice } from "./composer-notice.mjs";
import { currentWorkspace, onWorkspaceChanged } from "./thread-actions.mjs";
import { LOCAL_HARNESSES, harnessName, isLocalHarness } from "../../src/shared/local-run.cjs";

const MOVING = new Set(["pending", "switching", "paid", "wallet_blocked", "budget_blocked"]);
export const subscriptionReason = (code) => code === "subscription_exhausted" || code === "subscription_auth_required";

/** The same reset-time presentation as the web's execution-blocked notice. */
export function resumeTime(iso, now = new Date()) {
  const at = new Date(iso);
  if (!Number.isFinite(at.getTime())) return "your plan's next reset";
  const time = at.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  if (at.toDateString() === now.toDateString()) return time;
  const tomorrow = new Date(now); tomorrow.setDate(now.getDate() + 1);
  if (at.toDateString() === tomorrow.toDateString()) return `${time} tomorrow`;
  if (at.getTime() - now.getTime() < 6 * 86_400_000) return `${time} on ${at.toLocaleDateString([], { weekday: "long" })}`;
  return `${time} on ${at.toLocaleDateString([], { month: "short", day: "numeric" })}`;
}

const asksReconnect = (reason, recovery) => reason === "subscription_auth_required" && (!recovery || recovery.status === "exhausted" || recovery.status === "stopped");

function useScope() {
  const [workspace] = useState(currentWorkspace);
  const [allowed, setAllowed] = useState(true);
  const epoch = useRef(0);
  useLayoutEffect(() => {
    const invalidate = () => { epoch.current += 1; setAllowed(false); };
    const stopWorkspace = onWorkspaceChanged(invalidate);
    const stopAuth = bridge.on("auth:changed", invalidate);
    return () => { epoch.current += 1; stopWorkspace(); stopAuth(); };
  }, []);
  return { workspace, allowed, epoch };
}

/** Reads the platform's recovery fact; it never selects accounts or retries a turn itself. */
function useRecovery(sessionId, { reason = null, failureKey = null, active = false, onResolved = null } = {}) {
  const scope = useScope();
  const [snapshot, setSnapshot] = useState(null);
  const [credits, setCredits] = useState(null);
  const [error, setError] = useState(null);
  const [retry, setRetry] = useState(0);
  const [busy, setBusy] = useState(false);
  const [resolved, setResolved] = useState(false);
  const busyRef = useRef(false);
  const turnSuperseded = useRef(false);
  const seen = useRef(null);
  const snapshotEpoch = useRef(null);
  const callback = useRef(onResolved); callback.current = onResolved;
  useLayoutEffect(() => {
    if (!reason) return undefined;
    return bridge.on("session:event", ({ sessionId: changed, event }) => {
      if (changed === sessionId && event.type === "session.error" && `error:${event.id}` !== failureKey && event.error?.retry_status !== "retrying" && subscriptionReason(event.error?.code ?? event.error?.type)) {
        // A newer failure owns the next gesture before its row can render.
        turnSuperseded.current = true;
      }
    });
  }, [sessionId, reason, failureKey]);
  useEffect(() => {
    if (!scope.allowed || resolved) return undefined;
    let cancelled = false, timer = null, reads = 0, generation = 0;
    const epoch = scope.epoch.current;
    const current = (read) => !cancelled && epoch === scope.epoch.current && read === generation;
    const refresh = async () => {
      const read = ++generation;
      const balance = reason
        ? bridge.transcript.credits().then((answer) => Number.isFinite(answer?.balanceUsd) ? answer.balanceUsd > 0 : null, () => null)
        : Promise.resolve(null);
      let next;
      try {
        next = await bridge.sessions.subscriptionRecovery({ sessionId, workspace: scope.workspace });
        if (!next || typeof next.agentType !== "string" || !Object.hasOwn(next, "subscriptionRecovery")) throw new Error("Invalid recovery response");
      }
      catch { if (current(read)) { setCredits(null); setError(t("Could not check available subscriptions. Try again.")); } return; }
      if (!current(read)) return;
      const recovery = next.subscriptionRecovery;
      if (reason && (recovery?.status === "continued" || (seen.current && !recovery))) {
        setResolved(true); callback.current?.(); return;
      }
      if (recovery?.revision) seen.current = recovery.revision;
      snapshotEpoch.current = epoch;
      setSnapshot(next);
      // Schedule the next recovery read before waiting for an independent wallet lookup.
      // The wallet gates only a paid choice, never observation of account rotation.
      const moving = MOVING.has(recovery?.status) || (reason && !recovery && !seen.current);
      if ((active || moving || (!reason && reads < 2)) && ++reads < 60) timer = setTimeout(refresh, active || !reason ? 5000 : 2000);
      else if (recovery?.status === "waiting" && recovery.resumeAt) {
        const at = new Date(recovery.resumeAt).getTime();
        if (Number.isFinite(at)) timer = setTimeout(refresh, Math.min(2_147_000_000, Math.max(5000, at - Date.now() + 75_000)));
      }
      const available = await balance;
      if (!current(read)) return;
      setCredits(available);
      setError(reason && !asksReconnect(reason, recovery) && available === null ? t("Could not check your credits. Try again.") : null);
    };
    const focus = () => { clearTimeout(timer); reads = 0; void refresh(); };
    void refresh(); window.addEventListener("focus", focus);
    const stop = bridge.on("session:event", ({ sessionId: changed, event }) => {
      if (!reason && changed === sessionId && ["session.status_running", "session.status_idle"].includes(event.type)) focus();
    });
    return () => { cancelled = true; clearTimeout(timer); window.removeEventListener("focus", focus); stop(); };
  }, [sessionId, reason, active, retry, resolved, scope.allowed, scope.workspace]);
  const execute = async () => {
    const revision = snapshot?.subscriptionRecovery?.revision;
    if (busyRef.current || turnSuperseded.current || !scope.allowed || scope.epoch.current !== snapshotEpoch.current || resolved || !revision || credits !== true) return;
    const epoch = scope.epoch.current;
    busyRef.current = true; setBusy(true); setError(null);
    try {
      await bridge.sessions.continueSubscription({ sessionId, workspace: scope.workspace, revision });
      if (epoch === scope.epoch.current) { setCredits(null); setRetry((value) => value + 1); }
    } catch (cause) {
      if (epoch !== scope.epoch.current) return;
      setError(cause.message || t("This chat could not switch plans. Try again."));
      if (["recovery_changed", "continuation_pending", "insufficient_credits"].includes(cause.code)) { setCredits(null); setRetry((value) => value + 1); }
    } finally { busyRef.current = false; if (epoch === scope.epoch.current) setBusy(false); }
  };
  return { snapshot, credits, error, busy, resolved, allowed: scope.allowed, workspace: scope.workspace, execute, retry: () => setRetry((value) => value + 1) };
}

const manage = () => bridge.transcript.connectAccount();
const billing = () => bridge.transcript.buyCredits();

function exhaustedLine(recovery, snapshot) {
  if (!recovery?.accountLabel) return null;
  const plan = LOCAL_HARNESSES[snapshot?.agentType]?.plan;
  const reached = plan ? t("Your “{account}” {plan} account reached its limit.", { account: recovery.accountLabel, plan }) : t("Your “{account}” account reached its limit.", { account: recovery.accountLabel });
  const switched = snapshot?.lastSubscriptionSwitch;
  return switched?.fromLabel && switched.accountLabel === recovery.accountLabel ? `${reached} ${t("It had already switched from “{account}”.", { account: switched.fromLabel })}` : reached;
}

/** A retained subscription failure, backed by the same recovery resource as the web. */
export function SubscriptionRecoveryNotice({ sessionId, reason, failureKey, onResolved, running = false }) {
  const state = useRecovery(sessionId, { reason, failureKey, onResolved, active: running });
  if (!state.allowed) return html`<${ComposerNotice} words=${t("Your account or workspace changed. Reopen this conversation.")} />`;
  if (state.resolved) return null;
  const recovery = state.snapshot?.subscriptionRecovery;
  const status = recovery?.status;
  const name = (isLocalHarness(state.snapshot?.agentType) ? harnessName(state.snapshot?.agentType) : t("Your agent"));
  let title = null, text = null, action = null;
  const paid = (label = t("Continue with AgentSky credits")) => ({ label: state.busy ? t("Continuing…") : label, run: state.execute, disabled: state.busy || running || state.credits !== true || !recovery?.revision });
  if (!state.snapshot) text = t("Checking your subscription…");
  else if (asksReconnect(reason, recovery)) {
    title = t("Reconnect your {name} subscription", { name }); text = t("Your sign-in is no longer valid. Reconnect to continue this chat.");
    action = { label: t("Reconnect"), run: manage };
  } else if (status === "budget_blocked") { title = t("Chat budget reached"); text = t("Raise or remove this chat's budget to continue."); }
  else if (status === "switching") text = recovery.accountLabel ? t("Continuing with {account}…", { account: recovery.accountLabel }) : t("Checking other {name} subscriptions…", { name });
  else if (status === "waiting" && recovery.resumeAt) {
    title = t("{name} subscription limit reached", { name });
    text = t("This task continues automatically at {time}, when your plan's usage resets.", { time: resumeTime(recovery.resumeAt) });
    if (state.credits !== false) action = paid(t("Continue now with AgentSky credits"));
  } else if (status === "wallet_blocked" || (state.credits === false && (status === "pending" || status === "exhausted" || status === "stopped" || status === "paid"))) {
    title = t("Not enough AgentSky credits"); text = t("Add credits to continue your task.");
    action = { label: t("Add credits"), run: billing };
  } else if (status === "paid" || status === "exhausted" || status === "stopped") {
    title = t("{name} subscription limit reached", { name });
    text = status === "paid" ? t("Your paid continuation is saved. Continue to finish this chat.")
      : [exhaustedLine(recovery, state.snapshot), t("Continue this chat with AgentSky credits, billed by usage.")].filter(Boolean).join(" ");
    action = paid();
  } else if (state.snapshot.modelBilling === "platform") text = t("Using AgentSky credits. Send a message to continue.");
  else text = t("Checking other {name} subscriptions…", { name });
  const words = [text, status === "waiting" && state.credits === true && t("Continuing now uses AgentSky credits, billed by usage.")];
  const more = status !== "switching" && reason !== "subscription_auth_required" ? { label: t("Manage subscriptions"), run: manage } : null;
  return html`<div data-subscription-recovery=${reason}>
    <${ComposerNotice} title=${title} words=${words} action=${action} more=${more} data-recovery-state=${status ?? "loading"} />
    ${state.error ? html`<${ComposerNotice} tone="danger" words=${state.error} action=${{ label: t("Try again"), run: state.retry, secondary: true }} />` : null}
  </div>`;
}

/**
 * Observes session billing and says an automatic account change in one quiet line under the composer: no card, no
 * Dismiss. The line goes once the person sends the next message after reading it, and says nothing while the chat's
 * subscription recovery is open: that notice tells the whole story.
 */
export function SubscriptionSwitchNotice({ sessionId, active, onBilling }) {
  const state = useRecovery(sessionId, { active });
  const key = `subscription-switch:${state.workspace}:${sessionId}`;
  const [dismissed, setDismissed] = useState(() => { try { return localStorage.getItem(key); } catch { return null; } });
  const seenIdle = useRef(null);
  const change = state.snapshot?.lastSubscriptionSwitch;
  const billing = state.allowed && !state.error && ["platform", "account"].includes(state.snapshot?.modelBilling) ? state.snapshot.modelBilling : null;
  useLayoutEffect(() => { onBilling?.(billing); }, [billing, onBilling]);
  useEffect(() => {
    if (!state.error) return undefined;
    window.addEventListener("focus", state.retry);
    return () => window.removeEventListener("focus", state.retry);
  }, [state.error, state.retry]);
  const revision = change?.revision ?? null;
  useEffect(() => {
    if (!revision || revision === dismissed) return;
    if (!active) { seenIdle.current = revision; return; }
    if (seenIdle.current !== revision) return;
    setDismissed(revision);
    try { localStorage.setItem(key, revision); } catch {}
  }, [active, revision, dismissed, key]);
  const recovering = Boolean(state.snapshot?.subscriptionRecovery?.status) && state.snapshot.subscriptionRecovery.status !== "continued";
  if (!state.allowed || state.error || !change || change.revision === dismissed || recovering) return null;
  return html`<${ComposerNotice} placement="below" data-subscription-switch words=${t("{fromLabel} stopped working. Automatically switched to {accountLabel}.", { fromLabel: change.fromLabel, accountLabel: change.accountLabel })} />`;
}

"use client";

import { AGENT_TYPE_META, type AgentType } from "@agent/spec";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "./button";
import { ComposerNotice, type ComposerNoticeAction, type ComposerNoticeData } from "./composer-notice";

/** Looks up the translation of an English string and fills its `{name}` placeholders; the app supplies its own. */
export type NoticeTranslate = (english: string, values?: Readonly<Record<string, string | number>>) => string;

const english: NoticeTranslate = (text, values) => values ? text.replace(/\{(\w+)\}/g, (match, name: string) => (name in values ? String(values[name]) : match)) : text;

export type ExecutionBlockedNoticeProps = {
  t?: NoticeTranslate;
  creditLabel: string;
  continueCaption: string;
  billingHref: string;
  busy?: boolean;
} & (
  | { kind: "credits"; subscriptionsHref?: string }
  | { kind: "subscription"; agentName: string; onContinue?: () => void; resumeAt?: string | null; subscriptionsHref?: string }
  | { kind: "switching"; agentName: string; accountLabel?: string | null }
  | { kind: "reconnect"; agentName: string; subscriptionsHref: string }
);

function asksReconnect(reason: string | undefined, recovery: { status: string } | null | undefined): boolean {
  return reason === "subscription_auth_required" && (!recovery || recovery.status === "exhausted" || recovery.status === "stopped");
}

/** The words and the one action of each blocked state, as data for `ComposerNotice`. */
export function executionBlockedNotice(props: ExecutionBlockedNoticeProps): ComposerNoticeData & { "data-execution-block": string } {
  const t = props.t ?? english;
  if (props.kind === "reconnect") return {
    "data-execution-block": "reconnect",
    title: t("Reconnect your {name} subscription", { name: props.agentName }),
    words: t("Your sign-in is no longer valid. Reconnect to continue this task."),
    action: { label: t("Reconnect"), link: { href: props.subscriptionsHref } },
  };
  if (props.kind === "switching") return {
    "data-execution-block": "switching",
    words: props.accountLabel ? t("Continuing with {name}…", { name: props.accountLabel }) : t("Checking other {name} subscriptions…", { name: props.agentName }),
  };
  const subscription = props.kind === "subscription";
  const resumeAt = subscription ? props.resumeAt : null;
  const title = subscription ? t("{name} subscription limit reached", { name: props.agentName }) : t("Not enough {credits}", { credits: props.creditLabel });
  const words = resumeAt ? t("This task continues by itself at {time}, when your plan’s usage resets. To continue now, use {credits}. Billed by usage.", { time: resumeTime(resumeAt, new Date(), t), credits: props.creditLabel })
    : subscription ? t("Continue your task with {credits}. Billed by usage.", { credits: props.creditLabel }) : t("Add credits to continue your task.");
  const label = resumeAt ? t("Continue now") : subscription ? t("Continue") : t("Add credits");
  const caption = subscription ? props.continueCaption : undefined;
  const action: ComposerNoticeAction | undefined = resumeAt && !(subscription && props.onContinue) ? undefined
    : subscription && props.onContinue ? { label, caption, run: props.onContinue, disabled: props.busy }
    : { label, caption, link: { href: props.billingHref, target: "_blank", rel: "noreferrer" } };
  return {
    "data-execution-block": props.kind,
    title,
    words,
    action,
    more: props.subscriptionsHref ? { label: t("Manage subscriptions"), href: props.subscriptionsHref } : undefined,
  };
}

/** Presentation only; callers retain ownership of billing and continuation. */
export function ExecutionBlockedNotice(props: ExecutionBlockedNoticeProps) {
  return <ComposerNotice {...executionBlockedNotice(props)} />;
}

/** A reset time as the person reads it: the time today, the weekday within a
 *  week, else the date. */
export function resumeTime(iso: string, now: Date = new Date(), t: NoticeTranslate = english): string {
  const at = new Date(iso);
  const time = at.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  if (at.toDateString() === now.toDateString()) return time;
  const tomorrow = new Date(now); tomorrow.setDate(now.getDate() + 1);
  if (at.toDateString() === tomorrow.toDateString()) return t("{time} tomorrow", { time });
  if (at.getTime() - now.getTime() < 6 * 86_400_000) return t("{time} on {day}", { time, day: at.toLocaleDateString([], { weekday: "long" }) });
  return t("{time} on {day}", { time, day: at.toLocaleDateString([], { month: "short", day: "numeric" }) });
}

export type SubscriptionRecoverySnapshot = {
  lastSubscriptionSwitch?: { revision: string; fromLabel: string; accountLabel: string } | null;
  agentType: string;
  status: string;
  modelBilling: string;
  subscriptionRecovery: { status: "pending" | "switching" | "continued" | "exhausted" | "waiting" | "stopped" | "paid" | "budget_blocked" | "wallet_blocked"; accountLabel: string | null; revision: string | null; resumeAt?: string | null } | null;
};

/** How long the notice keeps polling a switching session before it waits for a focus instead. */
const SWITCHING_POLLS = 60;

/** Shared presentation and refresh lifecycle; each host supplies its authenticated session operations. */
export function SubscriptionRecoveryNotice(props: {
  t?: NoticeTranslate;
  sessionId: string;
  load: (id: string) => Promise<SubscriptionRecoverySnapshot>;
  onContinue: (revision: string) => Promise<void>;
  /** Clears the host's retained turn error once the continuation this notice
   *  covers is under way, so the notice leaves with the state it described. */
  onResolved?: () => void;
  creditLabel: string;
  billingHref: string;
  balanceHref: string;
  subscriptionsHref: string;
  reason?: "subscription_exhausted" | "subscription_auth_required";
}) {
  const [snapshot, setSnapshot] = useState<SubscriptionRecoverySnapshot | null>(null);
  const [hasCredits, setHasCredits] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [continued, setContinued] = useState(false);
  const [retry, setRetry] = useState(0);
  const seen = useRef<string | null>(null);
  const t = props.t ?? english;
  const { sessionId, load, balanceHref, reason, onResolved } = props;
  const resolvedCallback = useRef(onResolved);
  resolvedCallback.current = onResolved;
  useEffect(() => {
    if (continued) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let polls = 0;
    // The recovery snapshot and the wallet are read independently: what the
    // session is doing is knowable whether or not the wallet answers, and a
    // balance the notice could not fetch must not erase a rotation in progress.
    const readBalance = async () => {
      try {
        const response = await fetch(balanceHref);
        if (!response.ok) throw new Error("balance");
        const balance = await response.json() as { balanceUsd?: number; spendableUsd?: number };
        const spendable = balance.spendableUsd ?? balance.balanceUsd;
        if (typeof spendable !== "number" || !Number.isFinite(spendable)) throw new Error("balance");
        return spendable > 0;
      } catch {
        return null;
      }
    };
    const refresh = async () => {
      let next: SubscriptionRecoverySnapshot;
      try {
        next = await load(sessionId);
      } catch {
        if (!cancelled) { setHasCredits(null); setError("Could not check available subscriptions and credits. Try again."); }
        return;
      }
      if (cancelled) return;
      // Bound to this generation, never to generic session status: the
      // platform reports `continued` once this recovery's own continuation
      // reached intake, and a recovery that disappears was superseded by a
      // newer turn. Either way the failure this notice reports is over.
      const generation = next.subscriptionRecovery;
      if (generation?.status === "continued" || (seen.current && !generation)) {
        setContinued(true); resolvedCallback.current?.(); return;
      }
      if (generation?.revision) seen.current = generation.revision;
      setSnapshot(next);
      if (asksReconnect(reason, generation)) {
        setError(null);
      } else {
        const credits = await readBalance();
        if (cancelled) return;
        setHasCredits(credits);
        setError(credits === null ? "Could not check your credits. Try again." : null);
      }
      // A rotation keeps being watched even when the wallet lookup failed: the
      // wallet only ever gates the paid choice, never the rotation's progress.
      // `!generation && !seen.current` is the gap before the failure has been
      // recorded — the browser can see the turn error first. Treat it as part
      // of the flow and keep looking, rather than settling on a status line
      // that never updates until the window happens to regain focus.
      const unresolved = generation?.status === "switching" || generation?.status === "pending" || generation?.status === "paid" || generation?.status === "wallet_blocked" || generation?.status === "budget_blocked"
        || (!generation && !seen.current);
      if (unresolved && ++polls < SWITCHING_POLLS) timer = setTimeout(refresh, 2000);
      // A waiting task continues on the platform's minute sweep after its
      // reset; look again just after that so the notice leaves with it.
      else if (generation?.status === "waiting" && generation.resumeAt) {
        timer = setTimeout(refresh, Math.min(2_147_000_000, Math.max(5_000, new Date(generation.resumeAt).getTime() - Date.now() + 75_000)));
      }
    };
    void refresh();
    const focus = () => { if (timer) clearTimeout(timer); polls = 0; void refresh(); };
    window.addEventListener("focus", focus);
    return () => { cancelled = true; if (timer) clearTimeout(timer); window.removeEventListener("focus", focus); };
  }, [sessionId, load, balanceHref, reason, retry, continued]);
  const common = { t, creditLabel: props.creditLabel, continueCaption: t("with {credits}", { credits: props.creditLabel }), billingHref: props.billingHref, subscriptionsHref: props.subscriptionsHref };
  const agentName = AGENT_TYPE_META[snapshot?.agentType as AgentType]?.label ?? "Codex";
  const revision = snapshot?.subscriptionRecovery?.revision ?? null;

  const execute = async () => {
    if (busy || continued || !revision || hasCredits !== true) return;
    setBusy(true); setError(null);
    try {
      await props.onContinue(revision);
      setRetry(value => value + 1);
    }
    catch { setError("Could not continue. Try again."); }
    finally { setBusy(false); }
  };
  if (continued) return <p role="status" className="text-ui text-muted-ink">{t("Continuing your task.")}</p>;
  return <div className="space-y-2">
    {!snapshot && !error ? <p role="status" className="text-ui text-muted-ink">{t("Checking your subscription…")}</p>
      : snapshot?.subscriptionRecovery?.status === "budget_blocked" ? <ComposerNotice data-execution-block="budget" title={t("Task budget reached")} words={t("Raise or remove this task’s budget to continue.")} />
      : snapshot?.subscriptionRecovery?.status === "wallet_blocked" ? <ExecutionBlockedNotice {...common} kind="credits" />
      : snapshot && asksReconnect(reason, snapshot.subscriptionRecovery)
      ? <ExecutionBlockedNotice {...common} kind="reconnect" agentName={agentName} subscriptionsHref={props.subscriptionsHref} />
      // Already paid for, but the turn never reached the pod. Offering the same
      // action again finishes it: the revision survived, and replaying it is
      // what the platform is built to accept.
      : snapshot?.subscriptionRecovery?.status === "paid"
        ? hasCredits === false
          ? <ExecutionBlockedNotice {...common} kind="credits" />
          : <ExecutionBlockedNotice {...common} kind="subscription" agentName={agentName} busy={busy || hasCredits !== true || !revision} onContinue={() => void execute()} />
      : snapshot?.modelBilling === "platform" ? <p role="status" className="text-ui text-muted-ink">{t("Using {credits}. Send a message to continue.", { credits: props.creditLabel })}</p>
      // Recovery state outranks the wallet: while a same-provider account is
      // still being selected there is nothing to pay for, so an empty wallet
      // must not replace the rotation with Add credits. Credits only decide
      // between the two exits once the rotation has run out of accounts.
      : snapshot?.subscriptionRecovery?.status === "switching"
        ? <ExecutionBlockedNotice {...common} kind="switching" agentName={agentName} accountLabel={snapshot.subscriptionRecovery.accountLabel} />
      // Nothing selected yet, and recovery pauses on an empty wallet before it
      // ever selects — so an empty wallet here is the reason there is no
      // progress, and Add credits is the action that unblocks it.
      : snapshot?.subscriptionRecovery?.status === "pending" && hasCredits === false
        ? <ExecutionBlockedNotice {...common} kind="credits" />
      // Waiting for the plan's reset needs nothing from the person; credits
      // are only the faster exit, so an empty wallet hides that exit instead
      // of replacing the notice with Add credits.
      : snapshot?.subscriptionRecovery?.status === "waiting" && snapshot.subscriptionRecovery.resumeAt
        ? <ExecutionBlockedNotice {...common} kind="subscription" agentName={agentName} resumeAt={snapshot.subscriptionRecovery.resumeAt}
            busy={busy || hasCredits !== true || !revision} onContinue={hasCredits === false ? undefined : () => void execute()} />
      : snapshot?.subscriptionRecovery?.status === "exhausted" || snapshot?.subscriptionRecovery?.status === "stopped"
        ? hasCredits === false
          ? <ExecutionBlockedNotice {...common} kind="credits" />
          : <ExecutionBlockedNotice {...common} kind="subscription" agentName={agentName} busy={busy || hasCredits !== true || !revision} onContinue={() => void execute()} />
      : hasCredits === false ? <ExecutionBlockedNotice {...common} kind="credits" />
        : !error && <ExecutionBlockedNotice {...common} kind="switching" agentName={agentName} accountLabel={snapshot?.subscriptionRecovery?.accountLabel} />}
    {error && <div role="alert" className="text-ui text-destructive"><p>{t(error)}</p><Button size="sm" variant="ghost" onClick={() => setRetry(value => value + 1)}>{t("Try again")}</Button></div>}
  </div>;
}

/** Says once, per account change, which account a chat moved to. It has nothing to do, so it never stays on screen, and
 *  says nothing while the chat's subscription recovery is open: that notice tells the whole story. */
export function SubscriptionSwitchNotice({ t = english, sessionId, active, load }: {
  t?: NoticeTranslate;
  sessionId: string;
  active: boolean;
  load: (id: string) => Promise<SubscriptionRecoverySnapshot>;
}) {
  const [change, setChange] = useState<SubscriptionRecoverySnapshot["lastSubscriptionSwitch"]>(null);
  const storageKey = `subscription-switch:${sessionId}`;
  useEffect(() => { setChange(null); }, [storageKey]);
  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let reads = 0;
    const refresh = async () => {
      let pending = false;
      try {
        const snapshot = await load(sessionId);
        if (cancelled) return;
        const recovering = Boolean(snapshot.subscriptionRecovery?.status) && snapshot.subscriptionRecovery?.status !== "continued";
        setChange(recovering ? null : snapshot.lastSubscriptionSwitch ?? null);
        pending = ["pending", "switching", "paid"].includes(snapshot.subscriptionRecovery?.status ?? "");
      } catch {}
      if (!cancelled && (active || pending || ++reads < 3)) timer = setTimeout(refresh, active || pending ? 5000 : 2000);
    };
    const focus = () => { if (timer) clearTimeout(timer); reads = 0; void refresh(); };
    void refresh();
    window.addEventListener("focus", focus);
    return () => { cancelled = true; if (timer) clearTimeout(timer); window.removeEventListener("focus", focus); };
  }, [sessionId, active, load]);
  useEffect(() => {
    if (!change) return;
    try {
      if (localStorage.getItem(storageKey) === change.revision) return;
      localStorage.setItem(storageKey, change.revision);
    } catch {}
    toast(t("Switched to {to}", { to: change.accountLabel }), { id: storageKey });
  }, [change, storageKey, t]);
  return null;
}

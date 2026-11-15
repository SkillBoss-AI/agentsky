import { t } from "./i18n.mjs";
import { PLAN_USAGE_FRESH_MS, accountReading, accountReadingLabels, planUsageSettled, tightestWindow } from "./web-subscription-reading.mjs";
import { html, useCallback, useEffect, useRef, useState } from "htm/preact/standalone";
import * as bridge from "./bridge.mjs";
import { Icon, Spinner } from "./icons.mjs";
import { OFFLINE } from "./web-failure-copy.mjs";
import { AGENT_LOGOS } from "./web-logos.mjs";
import { Button, ConfirmDialog, Notice, Tooltip, SkeletonRows } from "./parts.mjs";
import { currentWorkspace, onWorkspaceChanged } from "./thread-actions.mjs";
import { VendorAccounts } from "./settings-vendor-accounts.mjs";
import { CloudGate } from "./cloud-state.mjs";
import { copyText } from "./notices.mjs";
import { showMenu } from "./menu.mjs";
import { PLAN_ORG_DISABLED, PLAN_REMOVE_COPY, PLAN_ROW_COPY, allowanceLabel, planBrokenLine, planCanMoveAgents, planName, planRemoveLine } from "./web-app-copy.mjs";

/** The plans people bring, in the web's order, with what each pastes and the site its sign-in page is on; a `manual` plan is never picked for new agents, so it has no default. */
export const PROVIDERS = [
  { id: "anthropic", title: t("Claude"), site: "Claude", paste: "Paste setup token", multiline: false },
  { id: "openai", title: "ChatGPT", site: "OpenAI", paste: "Paste auth.json", multiline: true },
  { id: "cursor", title: t("Cursor"), site: "Cursor", paste: "Paste API key", multiline: false, manual: true },
  { id: "xai", title: t("Grok"), site: "xAI", paste: "Paste auth.json", multiline: true },
  { id: "meta", title: t("Muse"), site: "Meta", paste: "Paste auth.json", multiline: true },
];
const POLL_MS = 2000;
// Each plan's official mark, as the web's ProviderIcon draws it.
const MARKS = { anthropic: "claude_code", cursor: "cursor", xai: "grok_build", meta: "muse_code" };

// The web's OpenAILogo (components/brand/brand-logos.tsx), drawn in the text colour.
const OPENAI_MARK = html`<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true"><path d="M22.2819 9.8211a5.9847 5.9847 0 0 0-.5157-4.9108 6.0462 6.0462 0 0 0-6.5098-2.9A6.0651 6.0651 0 0 0 4.9807 4.1818a5.9847 5.9847 0 0 0-3.9977 2.9 6.0462 6.0462 0 0 0 .7427 7.0966 5.98 5.98 0 0 0 .511 4.9107 6.051 6.051 0 0 0 6.5146 2.9001A5.9847 5.9847 0 0 0 13.2599 24a6.0557 6.0557 0 0 0 5.7718-4.2058 5.9894 5.9894 0 0 0 3.9977-2.9001 6.0557 6.0557 0 0 0-.7475-7.0729zm-9.022 12.6081a4.4755 4.4755 0 0 1-2.8764-1.0408l.1419-.0804 4.7783-2.7582a.7948.7948 0 0 0 .3927-.6813v-6.7369l2.02 1.1686a.071.071 0 0 1 .038.052v5.5826a4.504 4.504 0 0 1-4.4945 4.4944zm-9.6607-4.1254a4.4708 4.4708 0 0 1-.5346-3.0137l.1419.0852 4.783 2.7582a.7712.7712 0 0 0 .7806 0l5.8428-3.3685v2.3324a.0804.0804 0 0 1-.0332.0615L9.74 19.9502a4.4992 4.4992 0 0 1-6.1408-1.6464zM2.3408 7.8956a4.485 4.485 0 0 1 2.3655-1.9728V11.6a.7664.7664 0 0 0 .3879.6765l5.8144 3.3543-2.0201 1.1685a.0757.0757 0 0 1-.071 0l-4.8303-2.7865A4.504 4.504 0 0 1 2.3408 7.872zm16.5963 3.8558L13.1038 8.364 15.1192 7.2a.0757.0757 0 0 1 .071 0l4.8303 2.7913a4.4944 4.4944 0 0 1-.6765 8.1042v-5.6772a.79.79 0 0 0-.407-.667zm2.0107-3.0231l-.142-.0852-4.7735-2.7818a.7759.7759 0 0 0-.7854 0L9.409 9.2297V6.8974a.0662.0662 0 0 1 .0284-.0615l4.8303-2.7866a4.4992 4.4992 0 0 1 6.6802 4.66zM8.3065 12.863l-2.02-1.1638a.0804.0804 0 0 1-.038-.0567V6.0742a4.4992 4.4992 0 0 1 7.3757-3.4537l-.142.0805L8.704 5.459a.7948.7948 0 0 0-.3927.6813zm1.0976-2.3654l2.602-1.4998 2.6069 1.4998v2.9994l-2.5974 1.4997-2.6067-1.4997Z" /></svg>`;

function ProviderMark({ provider }) {
  if (provider === "openai") return html`<span class="plan-mark is-openai" aria-hidden="true">${OPENAI_MARK}</span>`;
  const logo = AGENT_LOGOS[MARKS[provider]];
  return html`<span class="plan-mark" aria-hidden="true">${logo ? html`<img src=${logo.src} alt="" class=${logo.invert ? "is-mono" : ""} />` : null}</span>`;
}

/** A quiet icon button, its name as its tooltip, as the web's IconAction. */
function IconAction({ icon, label, onClick, disabled, tone, expanded }) {
  return html`<button type="button" class=${`ui-button plan-action ${tone ?? ""}`} data-variant="ghost" data-size="icon-sm" aria-label=${label} data-tooltip=${label} disabled=${disabled} onClick=${onClick}
    aria-haspopup=${expanded === undefined ? undefined : "menu"} aria-expanded=${expanded === undefined ? undefined : String(expanded)}><${Icon} name=${icon} size=${15} /></button>`;
}

/** The name a new account gets: the plan's title, then "Title 2", "Title 3"… */
export function nextLabel(title, accounts) {
  if (accounts.length === 0) return title;
  const taken = new Set(accounts.map((account) => account.label));
  for (let n = accounts.length + 1; ; n += 1) if (!taken.has(`${title} ${n}`)) return `${title} ${n}`;
}

/** Whether the provider keeps this account's usage to itself: Claude shares none for a setup token. */
export const usageUnshared = (usage, provider) => provider === "anthropic" && usage?.status !== "known" && usage?.reason === "permission";

/** Why an account has no allowance meter. Temporary reads offer retry; unsupported or withheld data is named without implying available quota. */
export function usageLine(usage) {
  if (!usage) return null;
  if (usage.failed || usage.reason === "temporarily_unavailable") return PLAN_ROW_COPY.usageFailed;
  if (usage.reason === "unsupported") return t("Usage not reported");
  if (usage.reason === "permission") return t("Usage not shared");
  return usage.status === "unavailable" ? t("Usage unavailable") : null;
}

/** What a broken account says beside its Reconnect button. */
export const brokenLine = (status, usage) => planBrokenLine(usage?.reason === "token_expired" ? "credential_expired" : String(status ?? ""), usage?.reason === "sign_in");

const SLOW_START_MS = 3000;

function SignIn({ pending, provider, onDone, onCancel }) {
  const [view, setView] = useState({ state: "starting" });
  const [code, setCode] = useState("");
  const [copied, setCopied] = useState(false);
  const [sending, setSending] = useState(false);
  const [slow, setSlow] = useState(false);
  const [browserFailed, setBrowserFailed] = useState(false);
  const [opening, setOpening] = useState(false);
  const browserFlight = useRef(false);
  const openSignInPage = async (url, current = () => true) => {
    if (browserFlight.current) return;
    browserFlight.current = true; setOpening(true); setBrowserFailed(false);
    try { await bridge.plans.openPage({ url }); }
    catch { if (current()) setBrowserFailed(true); }
    finally { browserFlight.current = false; if (current()) setOpening(false); }
  };
  const opened = useRef(false);
  const cancelAttempt = useRef(null);
  useEffect(() => {
    setSlow(false);
    const timer = setTimeout(() => setSlow(true), SLOW_START_MS);
    return () => clearTimeout(timer);
  }, [pending]);
  useEffect(() => {
    let live = true;
    let timer = null;
    let loginId = null;
    let finished = false;
    let abandoned = false;
    const abandon = () => {
      if (!loginId || finished || abandoned) return;
      abandoned = true;
      void bridge.plans.abandon({ loginId, workspace: pending.workspace }).catch(() => {});
    };
    const cancel = () => {
      live = false;
      clearTimeout(timer);
      abandon();
    };
    cancelAttempt.current = cancel;
    const show = (login) => {
      if (login.loginId) loginId = login.loginId;
      if (login.state === "connected") finished = true;
      if (!live) { abandon(); return; }
      setView(login);
      if (login.state === "waiting" && !opened.current) {
        opened.current = true;
        void openSignInPage(login.url, () => live);
        if (login.userCode) void copyText(login.userCode, { done: t("Code copied") }).then((ok) => live && ok && setCopied(true));
      }
      if (login.state === "connected") { live = false; onDone(login.subscription); }
      else if (login.state !== "failed") timer = setTimeout(() => bridge.plans.poll({ loginId: login.loginId, workspace: pending.workspace }).then(show, (cause) => show({ state: "failed", reason: cause.message })), POLL_MS);
    };
    bridge.plans.begin({ provider: provider.id, accountId: pending.accountId, label: pending.label, workspace: pending.workspace })
      .then(show, (cause) => show({ state: "failed", reason: cause.message || t(OFFLINE) }));
    return cancel;
  }, [pending]);
  const cancel = () => {
    cancelAttempt.current?.();
    onCancel();
  };
  const submit = async (event) => {
    event?.preventDefault();
    if (!code.trim() || !view.loginId) return;
    setSending(true);
    try { await bridge.plans.code({ loginId: view.loginId, code: code.trim(), workspace: pending.workspace }); setCode(""); }
    catch (cause) { setView({ state: "failed", reason: cause.message, loginId: view.loginId }); }
    finally { setSending(false); }
  };
  const waiting = view.state === "waiting" ? view : null;
  const failed = view.state === "failed";
  const userCode = waiting?.userCode ?? null;
  const handoffFailed = Boolean(waiting && browserFailed);
  const line = failed ? view.reason
    : handoffFailed ? t("Couldn't open the browser. Try again.")
    : view.state === "connected" ? t("Connected. Updating…")
    : view.state === "cleanup_pending" ? t("Connected. Finishing up…")
    : !waiting ? (slow ? t("Starting a secure {site} sign-in. This takes a few seconds…", { site: provider.site }) : t("Opening {site}…", { site: provider.site }))
    : userCode ? null
    : waiting.acceptsCode ? t("Paste the code from {site} here.", { site: provider.site })
    : t("Finish signing in on the {site} page. This updates on its own.", { site: provider.site });
  const copyCode = () => copyText(userCode, { done: t("Code copied") }).then((ok) => ok && setCopied(true));
  const openPage = () => openSignInPage(waiting.url);
  return html`
    <div class="plan-row plan-signing" aria-label=${t("Connecting {name}", { name: pending.label })} aria-busy=${!failed} data-plan-sign-in=${view.state} data-plan-account=${pending.accountId ?? ""}>
      <span class="plan-dot" data-state=${failed ? "broken" : "busy"} aria-hidden=${failed}>${failed ? null : html`<${Spinner} label="" />`}</span>
      <span class="plan-name plan-signing-text">
        <span>${pending.label}</span>
        ${line ? html`<small class=${failed || handoffFailed ? "is-alert" : ""} role=${failed || handoffFailed ? "alert" : "status"}>${line}</small>` : null}
      </span>
      ${waiting?.acceptsCode ? html`
        <form class="settings-inline" onSubmit=${submit}>
          <input class="settings-input" type="text" autofocus aria-label=${t("{plan} code", { plan: provider.title })} placeholder=${t("Code from {site}", { site: provider.site })} value=${code} onInput=${(event) => setCode(event.target.value)} />
          <button type="submit" class="ui-button" data-variant="secondary" data-size="sm" disabled=${sending || !code.trim()}>${sending ? html`<${Spinner} />` : t("Continue")}</button>
        </form>
      ` : null}
      ${waiting && !userCode ? html`<button type="button" class="ui-button" data-variant="secondary" data-size="sm" disabled=${opening} onClick=${openPage}>${opening ? html`<${Spinner} label="" />` : null}${t("Open {site}", { site: provider.site })}</button>` : null}
      ${failed ? html`<button type="button" class="ui-button" data-variant="secondary" data-size="sm" onClick=${() => { opened.current = false; onCancel(pending); }}>${t("Try again")}</button>` : null}
      ${view.state === "connected" ? null : html`<button type="button" class="ui-button" data-variant="ghost" data-size="sm" onClick=${cancel}>${failed ? t("Dismiss") : t("Cancel")}</button>`}
      ${userCode ? html`
        <div class="plan-code-panel" data-plan-code>
          <div class="plan-code-line">
            <button type="button" class="plan-code" aria-label=${`${t(PLAN_ROW_COPY.copyCode)} ${userCode}`} data-tooltip=${t(copied ? PLAN_ROW_COPY.copied : PLAN_ROW_COPY.copyCode)} onClick=${copyCode}>
              <span>${userCode}</span><${Icon} name=${copied ? "lucide-check" : "lucide-copy"} size=${15} />
            </button>
            <button type="button" class="ui-button plan-open" data-variant="default" data-size="sm" disabled=${opening} onClick=${openPage}>${opening ? html`<${Spinner} label="" />` : null}${t("Open {site}", { site: provider.site })} <${Icon} name="lucide-external-link" size=${13} /></button>
          </div>
          ${provider.id === "openai" ? html`<span class="plan-code-hint">${t(PLAN_ROW_COPY.deviceCodeHint)} <${DeviceCodeSettings} /></span>` : null}
        </div>
      ` : failed && provider.id === "openai" ? html`<div class="plan-code-panel"><span class="plan-code-hint"><${DeviceCodeSettings} /> ${t(PLAN_ROW_COPY.deviceCodeFirst)}</span></div>` : null}
    </div>
  `;
}

/** The link to the ChatGPT setting a device-code sign-in needs. */
function DeviceCodeSettings() {
  return html`<button type="button" class="link" onClick=${() => bridge.app.openExternal({ url: "https://chatgpt.com/settings/security" })}>${t(PLAN_ROW_COPY.deviceCodeSettings)}</button>`;
}

function PasteRow({ provider, accountId, onDone }) {
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const save = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { label } = await bridge.plans.paste({ provider: provider.id, credential: value.trim(), accountId });
      onDone(t("{name} connected", { name: label || provider.title }));
    } catch (cause) { setError(cause.message); } finally { setBusy(false); }
  };
  return html`
    <form class="plan-row plan-paste" onSubmit=${save} data-plan-paste=${provider.id}>
      <input class="settings-input" type="password" autofocus aria-label=${t("{plan} credential", { plan: provider.title })} placeholder=${t(provider.paste)} value=${value} onInput=${(event) => setValue(event.target.value)} />
      <button type="submit" class="ui-button" data-variant="secondary" data-size="sm" disabled=${busy || !value.trim()}>${busy ? html`<${Spinner} />` : t("Save")}</button>
      <button type="button" class="ui-button" data-variant="ghost" data-size="sm" onClick=${() => onDone(null)}>${t("Cancel")}</button>
      ${error ? html`<span class="plan-error" role="alert">${error}</span>` : null}
    </form>
  `;
}

const usageCache = new Map();
const usageReadAt = new Map();
const usageKey = (plan) => `${plan.provider}:${plan.accountId ?? "default"}:${plan.credentialRevision}`;

function AccountRow({ plan, provider, busy, run, onReconnect, onRemove, onUnshared }) {
  const [usage, setUsage] = useState(() => usageCache.get(usageKey(plan)) ?? null);
  const [renaming, setRenaming] = useState(null);
  const [refreshing, setRefreshing] = useState(false);
  const usageAttempt = useRef(0);
  const renameInput = useRef(null);
  const renameSaving = useRef(false);
  const read = () => {
    if (plan.status !== "connected") { setRefreshing(false); return; }
    const key = usageKey(plan);
    const attempt = ++usageAttempt.current;
    usageReadAt.set(key, Date.now());
    setRefreshing(true);
    bridge.plans.usage({ provider: plan.provider, accountId: plan.accountId, revision: plan.credentialRevision }).then((next) => {
      if (usageAttempt.current !== attempt) return;
      if (planUsageSettled(next, plan.provider)) usageCache.set(key, next);
      setUsage(usageCache.get(key) ?? next);
    }, () => { if (usageAttempt.current === attempt) setUsage(usageCache.get(key) ?? { failed: true }); }).finally(() => {
      if (usageAttempt.current === attempt) setRefreshing(false);
    });
  };
  useEffect(() => {
    read();
    const refresh = () => { if (Date.now() - (usageReadAt.get(usageKey(plan)) ?? 0) >= PLAN_USAGE_FRESH_MS) read(); };
    window.addEventListener("focus", refresh);
    return () => { usageAttempt.current++; window.removeEventListener("focus", refresh); };
  }, [plan.provider, plan.accountId, plan.credentialRevision, plan.status]);
  const rename = async (event) => {
    event.preventDefault();
    if (renameSaving.current) return;
    const label = renaming.trim();
    if (!label || label === plan.label) { setRenaming(null); return; }
    renameSaving.current = true;
    const saved = await run(() => bridge.plans.rename({ provider: plan.provider, accountId: plan.accountId, label }));
    renameSaving.current = false;
    if (saved) setRenaming(null);
    else requestAnimationFrame(() => renameInput.current?.focus());
  };
  const broken = plan.status !== "connected" || ["sign_in", "token_expired"].includes(usage?.reason);
  const orgDisabled = plan.status === "org_disabled";
  const allowance = broken ? null : accountReading(usage, plan.observedLimits);
  const tightest = tightestWindow(allowance);
  const remaining = tightest ? Math.round(tightest.remainingPercent) : null;
  const readingLabels = accountReadingLabels(allowance, Date.now(), t);
  const reading = !broken && !allowance && (refreshing || usage === null);
  const unshared = !broken && remaining === null && usageUnshared(usage, plan.provider);
  useEffect(() => onUnshared(unshared), [unshared]);
  const line = broken || remaining !== null || unshared ? null : usageLine(usage);
  const isDefault = !broken && !provider.manual && plan.useForNewAgents;
  const label = plan.label || provider.title;
  const moreLabel = t("{actions} for {name}", { actions: t(PLAN_ROW_COPY.moreActions), name: label });
  const [menuOpen, setMenuOpen] = useState(false);
  const more = async (event) => {
    setMenuOpen(true);
    await showMenu({
      anchor: event.currentTarget.getBoundingClientRect(),
      align: "end",
      label: moreLabel,
      rows: [
        !broken && !provider.manual && !plan.useForNewAgents ? { label: t("Make default"), detail: t("New chats only"), glyph: html`<${Icon} name="lucide-star" size=${15} />`, action: () => run(() => bridge.settings.planDefault({ provider: plan.provider, accountId: plan.accountId, on: true })) } : null,
        { label: t("Rename"), glyph: html`<${Icon} name="lucide-pencil" size=${15} />`, action: () => setRenaming(label) },
        broken ? null : { label: t("Reconnect"), glyph: html`<${Icon} name="lucide-rotate-cw" size=${15} />`, action: onReconnect },
        { label: t("Remove"), glyph: html`<${Icon} name="lucide-trash-2" size=${15} />`, danger: true, action: onRemove },
      ].filter(Boolean),
    });
    setMenuOpen(false);
  };
  return html`
    <div class=${`plan-row ${broken ? "is-broken" : ""} ${orgDisabled ? "is-explained" : ""} ${menuOpen ? "is-menu-open" : ""}`} data-plan=${plan.provider} data-plan-account=${plan.accountId ?? ""} data-plan-status=${plan.status} aria-busy=${refreshing}>
      <span class="plan-dot" data-state=${broken ? "broken" : reading ? "busy" : allowance || usage && !usage.failed ? "on" : "idle"} aria-hidden="true">${reading ? html`<${Spinner} label="" />` : null}</span>
      ${renaming !== null ? html`
        <form class="plan-rename" onSubmit=${rename}>
          <input ref=${renameInput} class="settings-input" type="text" autofocus maxlength="60" aria-label=${t("Account name")} disabled=${busy} value=${renaming} onInput=${(event) => setRenaming(event.target.value)} onBlur=${(event) => event.currentTarget.form?.requestSubmit()} />
        </form>
      ` : html`<span class="plan-name">
        <span>${label}</span>
        ${broken ? html`<small class="is-warning">${t(brokenLine(plan.status, usage))}</small>` : usage?.plan ? html`<small>${planName(usage.plan)}</small>` : null}
        ${isDefault ? html`<${Tooltip} text=${t("Used for new tasks. Existing tasks keep their account.")}><small class="plan-default" tabindex="0" aria-label=${t("Default for new chats; existing chats keep their account")}>${t("Default for new chats")}</small><//>` : null}
      </span>`}
      <span class="plan-status">
        ${broken ? null
          : remaining !== null ? html`
            <${Tooltip} text=${html`<span class="plan-usage-tip">${refreshing ? t("Updating usage…") : readingLabels.title}</span>`}>
            <button type="button" class="plan-usage" aria-label=${readingLabels.ariaLabel} disabled=${refreshing} onClick=${read}>
              <span class="plan-meter" aria-hidden="true"><span style=${`width:${remaining}%`}></span></span>
              <span>${refreshing ? t("Updating usage…") : allowanceLabel(remaining, tightest?.resetsAt ?? null, Date.now(), t)}</span>
            </button><//>`
          : line ? html`<span class="plan-line">${t(line)}${!["unsupported", "permission"].includes(usage?.reason) ? html` · <button type="button" class="ui-button" data-variant="secondary" data-size="sm" onClick=${read}>${t(PLAN_ROW_COPY.retry)}</button>` : null}</span>` : null}
      </span>
      <span class="plan-actions">
        <${IconAction} icon="lucide-ellipsis" label=${moreLabel} disabled=${busy} onClick=${more} expanded=${menuOpen} />
      </span>
      ${broken ? html`<button type="button" class="ui-button plan-reconnect" data-variant="secondary" data-size="sm" data-plan-reconnect=${plan.accountId ?? ""} disabled=${busy} onClick=${onReconnect}><${Icon} name="lucide-rotate-cw" size=${13} /> ${t("Reconnect")}</button>` : null}
      ${orgDisabled ? html`<p class="plan-detail" data-plan-org-disabled>${t(PLAN_ORG_DISABLED.detail)}</p>` : null}
    </div>
  `;
}

/** What hovering the banner's Auto badge explains: the three things a person does and sees when they bring more than one account of a plan. */
const AUTO_TIP = html`<span class="plans-auto-tip">
  <strong>${t("How automatic switching works")}</strong>
  <span>${t("1. Connect a plan, then choose Add account to connect another account on it.")}</span>
  <span>${t("2. When an account runs out of credit or hits a usage limit, such as Claude's 5-hour window, AgentSky can continue the task on another available account.")}</span>
  <span>${t("3. If an account has a known reset time, AgentSky can wait and resume automatically. Nothing to switch on.")}</span>
</span>`;

/** The strip at the top of the plans card: one line on why to connect a second account, and How it works on hover. */
function AutoBanner() {
  return html`<div class="plans-auto" data-plans-auto>
    <span>${t("Another account on the same plan can take over at usage limits.")}</span>
    <${Tooltip} text=${AUTO_TIP} side="bottom"><button type="button" class="link plans-auto-badge" aria-label=${t("How automatic switching works")}>${t("How it works")}</button><//>
  </div>`;
}

/** Bring your own subscriptions as the web has it: one card, a section per plan with its mark and Connect (or +, and a key to paste a credential on hover), each account one row with its usage and its actions on hover; then the accounts connected at agent vendors. */
export function Plans(props = {}) {
  return html`<${CloudGate} feature="Plans"><${PlansContent} ...${props} /></${CloudGate}>`;
}

function PlansContent({ workspaceName }) {
  const [plans, setPlans] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null);
  const [signing, setSigning] = useState({});
  const [pasting, setPasting] = useState(null);
  const [removing, setRemoving] = useState(null);
  const transferFailures = useRef(new Map());
  const removalSelection = useRef(null);
  const lifecycle = useRef({ live: true, generation: 0, read: 0 });
  const chooseRemoval = (plan) => { removalSelection.current = plan; setRemoving(plan); };
  const removalKey = (plan) => JSON.stringify([plan.removalWorkspace, plan.provider, plan.accountId ?? null]);
  const [unshared, setUnshared] = useState(() => new Set());
  const markUnshared = (key, on) => setUnshared((current) => {
    if (current.has(key) === on) return current;
    const next = new Set(current);
    if (on) next.add(key); else next.delete(key);
    return next;
  });
  const refresh = useCallback(() => {
    const workspace = currentWorkspace(), generation = lifecycle.current.generation, read = ++lifecycle.current.read;
    const isCurrent = () => lifecycle.current.live && generation === lifecycle.current.generation && read === lifecycle.current.read && workspace === currentWorkspace();
    return bridge.settings.plans().then((next) => {
      if (isCurrent()) { setPlans(next); setError(null); }
    }, (cause) => { if (isCurrent()) setError(cause.message); });
  }, []);
  useEffect(() => {
    lifecycle.current.live = true;
    void refresh();
    const stop = onWorkspaceChanged(() => { lifecycle.current.generation++; usageCache.clear(); chooseRemoval(null); setBusy(false); setNotice(null); setPlans(null); void refresh(); });
    return () => { lifecycle.current.live = false; lifecycle.current.generation++; removalSelection.current = null; stop(); };
  }, [refresh]);
  const run = async (work, selected = () => true) => {
    const generation = lifecycle.current.generation;
    const isCurrent = () => lifecycle.current.live && generation === lifecycle.current.generation && selected();
    if (!isCurrent()) return false;
    setBusy(true);
    setNotice(null);
    try { await work(); if (!isCurrent()) return false; await refresh(); return isCurrent(); }
    catch (cause) { if (isCurrent()) setNotice({ text: cause.message, alert: true }); return false; }
    finally { if (isCurrent()) setBusy(false); }
  };
  const start = (provider, accountId, label, reconnecting = false) => setSigning((current) => ({ ...current, [provider]: { accountId, label, reconnecting, workspace: currentWorkspace(), key: Date.now() } }));
  const stopSigning = (provider) => setSigning((current) => { const next = { ...current }; delete next[provider]; return next; });
  const signIn = (provider, pending) => html`<${SignIn} key=${pending.key} pending=${pending} provider=${provider}
    onDone=${async (subscription) => { setNotice(null); await refresh(); stopSigning(provider.id); setNotice({ text: t("{name} connected", { name: subscription?.label ?? pending.label }), alert: false }); }}
    onCancel=${(retry) => (retry ? start(provider.id, retry.accountId, retry.label, retry.reconnecting) : stopSigning(provider.id))} />`;
  const remove = async (moveFirst) => {
    const plan = removing;
    const isCurrent = () => lifecycle.current.live && plan && removalSelection.current === plan && plan.removalWorkspace === currentWorkspace();
    if (!isCurrent()) return;
    const key = removalKey(plan);
    let paused = 0;
    const removed = await run(async () => {
      if (moveFirst) {
        if (transferFailures.current.has(key)) throw new Error(transferFailures.current.get(key));
        let result;
        try {
          result = await bridge.plans.toCredits({ provider: plan.provider, accountId: plan.accountId });
        } catch (cause) {
          const message = typeof cause?.message === "string" && cause.message.trim() ? cause.message : t("Transfer could not be confirmed. This account is still connected.");
          transferFailures.current.set(key, message);
          if (isCurrent()) await refresh();
          throw new Error(message);
        }
        const { switched, restartFailures } = result;
        if (restartFailures?.length) {
          const message = t("Some agents could not restart on credits. This account is still connected.");
          transferFailures.current.set(key, message);
          if (isCurrent()) await refresh();
          throw new Error(message);
        }
        if (!isCurrent()) return;
        setNotice({ text: t(switched === 1 ? "{count} agent moved to credits" : "{count} agents moved to credits", { count: switched }), alert: false });
      }
      if (isCurrent()) paused = (await bridge.plans.remove({ provider: plan.provider, accountId: plan.accountId })).affectedAgents ?? 0;
    }, isCurrent);
    if (removed && isCurrent()) {
      transferFailures.current.delete(key);
      chooseRemoval(null);
      if (paused > 0) setNotice({ text: t(paused === 1 ? PLAN_REMOVE_COPY.pausedOne : PLAN_REMOVE_COPY.pausedMany, { count: paused }), alert: false });
    }
  };
  return html`
    <div class="settings-stack" data-plans>
      ${error ? html`<${Notice} tone="danger">${t("Your subscriptions could not be loaded.")} ${error} <button type="button" class="ui-button" data-variant="secondary" data-size="sm" onClick=${refresh}>${t("Try again")}</button><//>` : null}
      ${notice ? html`<p class=${notice.alert ? "alert" : "quiet"} role=${notice.alert ? "alert" : "status"}>${notice.text}</p>` : null}
      ${plans === null && !error ? html`<${SkeletonRows} rows=${3} label=${t("Loading")} />` : null}
      ${plans ? html`
        <p class="quiet" data-plan-scope>${workspaceName ? t("Members of {workspace} can use and manage these cloud accounts.", { workspace: workspaceName }) : t("Members of this workspace can use and manage these cloud accounts.")}</p>
        <div class="plans-card">
          <${AutoBanner} />
          ${PROVIDERS.map((provider) => {
            const accounts = plans.filter((plan) => plan.provider === provider.id);
            const label = nextLabel(provider.title, accounts);
            const pending = signing[provider.id];
            const empty = accounts.length === 0;
            return html`
              <section class="plan-section" key=${provider.id} aria-label=${provider.title} data-plan-provider=${provider.id}>
                <div class="plan-head">
                  <${ProviderMark} provider=${provider.id} />
                  <h3>${provider.title}</h3>
                  <small class="plan-head-note">${accounts.some((plan) => unshared.has(usageKey(plan))) ? t(PLAN_ROW_COPY.usageUnshared) : null}</small>
                  ${empty && pending ? null : html`
                    <span class="plan-paste-key"><${IconAction} icon="lucide-key-round" label=${t(provider.paste)} onClick=${() => setPasting(pasting === provider.id ? null : provider.id)} /></span>
                    ${empty
                      ? html`<button type="button" class="ui-button" data-variant="secondary" data-size="sm" data-plan-connect=${provider.id} disabled=${Boolean(pending)} onClick=${() => start(provider.id, undefined, label)}>${t("Connect")}</button>`
                      : html`<button type="button" class="ui-button" data-variant="secondary" data-size="sm" data-plan-add=${provider.id} disabled=${Boolean(pending)} onClick=${() => start(provider.id, "new", label)}>${t("Add account")}</button>`}
                  `}
                </div>
                ${provider.id === "openai" && empty && !pending ? html`<p class="plan-hint"><${DeviceCodeSettings} /> ${t(PLAN_ROW_COPY.deviceCodeFirst)}</p>` : null}
                ${accounts.map((plan) => pending?.reconnecting && pending.accountId === plan.accountId ? signIn(provider, pending)
                  : html`<${AccountRow} key=${`${plan.accountId ?? "default"}:${plan.credentialRevision}`} plan=${plan} provider=${provider} busy=${busy || Boolean(pending)} run=${run}
                  onReconnect=${() => start(provider.id, plan.accountId, plan.label, true)} onRemove=${() => { setNotice(null); chooseRemoval({ ...plan, removalWorkspace: currentWorkspace() }); }}
                  onUnshared=${(on) => markUnshared(usageKey(plan), on)} />`)}
                ${pending && !(pending.reconnecting && accounts.some((plan) => plan.accountId === pending.accountId)) ? signIn(provider, pending) : null}
                ${pasting === provider.id ? html`<${PasteRow} provider=${provider} accountId=${empty ? undefined : "new"}
                  onDone=${(text) => { setPasting(null); if (text) { setNotice({ text, alert: false }); void refresh(); } }} />` : null}
              </section>
            `;
          })}
          <${VendorAccounts} embedded />
        </div>
      ` : null}
      ${removing ? html`
        <${ConfirmDialog} title=${t("Remove {name}?", { name: removing.label })} tone="danger" busy=${busy} confirmLabel=${t("Remove")} confirmProps=${{ "data-plan-remove": true }}
          error=${notice?.alert ? notice.text : transferFailures.current.get(removalKey(removing))}
          actions=${removing.agents && !transferFailures.current.has(removalKey(removing)) ? html`<${Button} variant="secondary" disabled=${busy} onClick=${() => remove(true)}>${t("Move Agents to Credits")}</${Button}>` : null}
          onClose=${() => { if (removalSelection.current === removing) { chooseRemoval(null); setBusy(false); } }} onConfirm=${() => remove(false)}>
          <p class="wrap">${removing.agents ? t(planRemoveLine(removing.agents, planCanMoveAgents(plans ?? [], removing)), { count: removing.agents }) : t("You can connect it again any time.")}</p>
        <//>
      ` : null}
    </div>
  `;
}

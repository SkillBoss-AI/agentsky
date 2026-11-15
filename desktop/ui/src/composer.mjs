import { StatusBar } from "./status-bar.mjs";
import { CLOUD_PERMISSION_MODES, composerAttachments, composerCanSend, composerPlan, composerShowsStop, controlState } from "./web-composer-plan.mjs";
import { useAttachments, AttachmentTile as Tile } from "./attachment-queue.mjs";
export { retireDraftAttachments } from "./attachment-queue.mjs";
import { BrowserReachControls, browserReachPage } from "./browser-reach-controls.mjs";
import { SubscriptionSwitchNotice } from "./subscription-recovery.mjs";
import { ComposerNotice } from "./composer-notice.mjs";
import { accountReading, tightestWindow } from "./web-subscription-reading.mjs";
import { isBlindChat } from "./comparison-result-model.mjs";
import { takeDockFiles } from "./native-intents.mjs";
import { t } from "./i18n.mjs";
import { html, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "htm/preact/standalone";
import { AGENT_LOGOS, AGENTSKY_MARK } from "./web-logos.mjs";
import { CompareControl, ComparedChips, clearForkState, forkFromMessage, useForkState, useCompared } from "./thread-actions.mjs";
import { CloudOffCard, useMacOnlyMode } from "./cloud-state.mjs";
import { Icon, Spinner } from "./icons.mjs";
import { Button, Chip, ConfirmDialog, Dialog, Field, IconButton, Popover, StatePanel, Textarea } from "./parts.mjs";
import { showMenu } from "./menu.mjs";
import { COMPOSER_ADD_MENU } from "./web-app-copy.mjs";
import { TRY_AGAIN, besideRetry, failureCopy, failureKind } from "./web-failure-copy.mjs";
import { ChatPlugins } from "./chat-plugins.mjs";
import { AgentFace, Choice, EngineChoice, agentLogo } from "./engine-choice.mjs";
import { EngineMark } from "./engine-mark.mjs";
import { PERMISSION_MODES } from "./settings-automation-access.mjs";
import { isSkyThread } from "./sky-thread.mjs";
import { openDocument } from "./artifacts.mjs";
import { hypitCuts } from "./thread.mjs";
import { DictationControls, DictationNotice, useDictation, useDictationShortcut } from "./dictation.mjs";
import * as bridge from "./bridge.mjs";
import { screenReady } from "./mac-permissions.mjs";
import { setComposerTarget, useComposerTarget } from "./composer-target.mjs";
import { CreditsNotice, LocalPayerNote, LocalSignInNotice, PlanReconnectNotice, PressureMark, PressureNotice, clearRefusal, liftChat, notify, planToReconnect, useRefusal } from "./notices.mjs";
import { isOutOfCredits } from "./rich-text.mjs";
import { SecretChips, useSecretGuard } from "./secret-guard.mjs";
import { useMentions } from "./thread-people.mjs";
import { openSideChat } from "./side-chat.mjs";
import { parseSideCommand } from "./side-chat-model.mjs";
import { localEnginePreference, localEnginePreferencePatch, harnessName, otherLocalHarness } from "../../src/shared/local-run.cjs";
import {
  GOAL_OBJECTIVE_MAX_LENGTH,
  GOAL_PLACEHOLDER,
  copyProgressNote,
  agentEntries,
  engineChoices,
  effectiveLocalEngine,
  filesFromTransfer,
  goalDuration,
  goalHoldReleased,
  goalIsLive,
  goalLabel,
  goalView,
  liveFolderGone,
  localFallback, macOnlyAgent, defaultPlace, localEngineAgent, localEngineSelection, localModelSignInAgent, localAgentOption, agentPickerEntries, shortAgentPicker, storedRecentAgents, storeRecentAgent, SHOW_ALL_AGENTS, PLACE_GROUPS, noLocalAgentHelp, screenReachNote, planChoice, cloudFollowsLocalPick, AGENT_COMMANDS } from "./composer-state.mjs";

const GOAL_HOLD_MS = 30000;

const GLYPHS = {
  clip: "M21 11.5l-8.6 8.6a5.5 5.5 0 0 1-7.8-7.8l8.9-8.9a3.7 3.7 0 0 1 5.2 5.2l-8.9 8.9a1.8 1.8 0 0 1-2.6-2.6l8.2-8.2",
  wrench: "M14.7 6.3a4 4 0 0 0-5.2 5.2L3 18l3 3 6.5-6.5a4 4 0 0 0 5.2-5.2l-2.6 2.6-2.4-.6-.6-2.4z",
  target: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM12 12h.01",
  pause: "M8 5v14M16 5v14",
  play: "M7 5l12 7-12 7z",
  close: "M6 6l12 12M18 6L6 18",
  folder: "M3 7a1 1 0 0 1 1-1h5l2 2h8a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z",
  file: "M7 3h7l5 5v13H7zM14 3v5h5",
  lock: "M6 11h12v9H6zM9 11V8a3 3 0 0 1 6 0v3",
  expand: "M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7",
};

function Glyph({ name, size = 14 }) {
  return html`<svg class="icon" width=${size} height=${size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d=${GLYPHS[name]} /></svg>`;
}

let plansRead = null;
let projectsRead = null;
let stagedProject;

bridge.on("auth:changed", () => {
  plansRead = null;
  projectsRead = null;
  stagedProject = undefined;
});

const readPlans = () => (plansRead ??= bridge.composer.plans().catch(() => {
  plansRead = null;
  return [];
}));
const readProjects = (fresh = false) => {
  if (fresh) projectsRead = null;
  return (projectsRead ??= bridge.composer.projects().catch((cause) => {
    projectsRead = null;
    throw cause;
  }));
};

/** The connected plans and which of them have nothing left, read once per sign-in. `ready` turns true when the reads have answered; an unknown reading counts as allowance left. */
export function usePlanAllowance(signedIn) {
  const [state, setState] = useState({ plans: [], spent: [], ready: false });
  useEffect(() => {
    if (!signedIn) { setState({ plans: [], spent: [], ready: false }); return undefined; }
    let current = true;
    readPlans().then(async (plans) => {
      const readings = await Promise.all(plans.map((plan) => bridge.plans.usage({ provider: plan.provider }).catch(() => null)));
      const spent = plans.filter((_, index) => (tightestWindow(accountReading(readings[index], null))?.remainingPercent ?? 1) <= 0).map((plan) => plan.provider);
      if (current) setState({ plans, spent, ready: true });
    }, () => { if (current) setState({ plans: [], spent: [], ready: true }); });
    return () => { current = false; };
  }, [signedIn]);
  return state;
}

function useRead(read, initial, ready = true) {
  const [value, setValue] = useState(initial);
  useEffect(() => {
    if (!ready) return undefined;
    let current = true;
    read().then((next) => { if (current) setValue(next); }, () => {});
    return () => { current = false; };
  }, [ready]);
  return value;
}

function usePlansToReconnect(ready) {
  const [waiting, setWaiting] = useState([]);
  useEffect(() => {
    if (!ready) return undefined;
    let current = true;
    const read = () => bridge.composer.plansToReconnect().then((plans) => {
      if (!current) return;
      if (plans.length) plansRead = null;
      setWaiting(plans);
    }, () => {});
    void read();
    window.addEventListener("focus", read);
    return () => { current = false; window.removeEventListener("focus", read); };
  }, [ready]);
  return waiting;
}

const chosenModes = new Map();

/**
 * The composer's Plan mode for one chat (`key`): "plan" or "build", starting
 * from the mode the chat's last turn was sent in. `chosen` is true once the
 * person picked one, and only then does a send name it, as on the web. The
 * pick is kept while the app runs, so it survives switching chats; `reset`
 * forgets it, as a new chat that has started does.
 */
export function useInteractionMode(key, initial = null) {
  const read = () => chosenModes.get(key) ?? { value: initial === "plan" ? "plan" : "build", chosen: initial === "plan" };
  const [state, setState] = useState(read);
  useEffect(() => setState(read()), [key, initial]);
  return {
    ...state,
    choose: (value) => {
      const next = { value, chosen: true };
      chosenModes.set(key, next);
      setState(next);
    },
    reset: () => {
      chosenModes.delete(key);
      setState({ value: initial === "plan" ? "plan" : "build", chosen: initial === "plan" });
    },
  };
}


/**
 * The prompt input with its controls: the text box, the files held for the
 * next send, the add menu, Plan mode, goal mode, and the one round
 * button that dictates, sends or stops. `onSend(text, files, interactionMode)`
 * answers false when the send was refused, so the files stay held for the
 * retry; `interactionMode` is set once the person has chosen a mode, as the
 * web sends it. `mode` is a `useInteractionMode` value, or null where Plan
 * mode is not offered. `compact` is the small card for side panels (side
 * chat, Notes, the Arena's reply): the same box, Return, dictation and
 * pasted-secret guard, at a panel's size. `mentions` is the cloud session whose
 * people "@" suggests while typing, as the web composer does; null offers none.
 * `picks` also offers the person's agents and added plugins on "@" and their
 * skills on "/", inserted as readable words.
 */
const OPEN_CAPABILITIES = { attach: true, paste: true, drop: true, dictate: true };

/** The elements and menu rows a plan names, by slot: each id's part is drawn where the plan puts it, and an id the composer has no part for is left out. */
function drawControls(plan, parts) {
  const drawn = { menu: [], extra: [], start: [], end: [] };
  for (const { id, slot } of plan?.controls ?? []) {
    const part = parts[id];
    const value = typeof part === "function" ? part() : part;
    if (value) drawn[slot].push(value);
  }
  return drawn;
}

/**
 * The composer card: the words, the files, the dictation and Send, with the controls `plan` names drawn from `parts`
 * (control id → element, or a + menu row for a `menu` control). Without a plan it is the bare card (a side chat's).
 * `payer` is who pays for a chat on this Mac, drawn in the row under the card after where the agent works; `mark` is
 * a quiet notice icon drawn after it (this Mac running short, `PressureMark`).
 * `target` makes the message a comment: `{ label, excerpt, onRemove }` names what it is about (a passage, a diff line,
 * a page element) in one line above the words, and Escape or its ✕ calls `onRemove`. `verbs` puts the host's own sends
 * in Send's place, `[{ id, label, empty }]`, the first being what Return sends, `empty` when it may go without words
 * (a review's Approve), and ⌘ Return sends the second; `onSend` then receives the verb's id last. `disabled` holds the words (a read-only discussion)
 * and `ariaLabel` names the box when its placeholder does not. `held` keeps Send off while what the chat runs is still
 * being read, with no spinner: a spinner in Send means a send is on its way.
 */
export function Composer({ value, onChange, onSend, onStop = null, running = false, busy = false, held = false, sendDisabled = false, placeholder, focusKey, attachments = null, goal = null, mode = null, plan = null, parts = {}, thread = false, compact = false, sessionId = null, vault = false, mentions = null, picks = false, files = null, hints = null, tab = null, payer = null, mark = null, target = null, verbs = null, disabled = false, ariaLabel = null, agentCommands = null }) {
  const input = useRef(null);
  const drawn = drawControls(plan, parts);
  const can = plan?.capabilities ?? OPEN_CAPABILITIES;
  const [refusedFile, setRefusedFile] = useState(null);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const [hintAt, setHintAt] = useState(0);
  const [focused, setFocused] = useState(false);
  const picker = useRef(null);
  const base = useRef("");
  const guard = useRef(false);
  const [working, setWorking] = useState(false);
  const [replacement, setReplacement] = useState(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [secretError, setSecretError] = useState(null);
  const text = value;
  const setText = onChange;
  const before = useRef("");
  const textNow = useRef("");
  const dictationScroll = useRef({ listening: false, following: true });
  textNow.current = value;
  const [micRefused, setMicRefused] = useState(false);
  const dictation = useDictation((spoken) => setText(`${base.current}${base.current && spoken ? " " : ""}${spoken}`), { onRestart: () => { base.current = textNow.current.trim(); } });

  const goalMode = Boolean(goal?.mode);
  const planning = Boolean(mode);
  const planOn = planning && mode.value === "plan";
  const sentMode = planning && mode.chosen ? mode.value : undefined;
  const staged = attachments?.staged ?? [];
  const hasFiles = staged.length > 0;
  const uploading = staged.some((file) => file.uploading);
  const hasText = text.trim().length > 0;
  const secrets = useSecretGuard({ sessionId, vault, read: () => input.current?.value ?? "", write: (next) => setText(next) });
  const hasContent = hasText || hasFiles || secrets.chips.some(secrets.saved);
  const holding = Boolean(goal?.continuing) && !planOn;
  const blockedByFiles = goalMode && hasFiles;
  const sending = busy || working;
  const commandsRef = useRef([]);
  const mention = useMentions({ sessionId: goalMode ? null : mentions, picks: picks && !goalMode, files: goalMode ? null : files, commands: goalMode || verbs?.length ? null : commandsRef.current, text, setText, input });
  const canSend = composerCanSend({ hasContent, hasText, sendDisabled: sendDisabled || held || uploading, sending, holding, goalMode, goalBusy: goal?.busy, blockedByFiles });
  const idleHints = Boolean(hints?.length) && !hasText && !focused && !sending && !running;
  useEffect(() => {
    if (!idleHints) return undefined;
    const timer = setInterval(() => setHintAt((index) => (index + 1) % hints.length), 3500);
    return () => clearInterval(timer);
  }, [idleHints, hints?.length]);
  const sendLabel = t(goalMode && goal.loading ? "Loading goal…"
    : blockedByFiles ? "Remove the attachments to set a goal"
    : holding ? "Continuing goal…"
    : sending ? "Sending"
    : uploading ? "Send when the upload finishes" : "Send");
  const label = goalMode ? t(GOAL_PLACEHOLDER) : ariaLabel ?? placeholder;
  const shownPlaceholder = !goalMode && hints?.length ? hints[hintAt % hints.length] : label;

  const resizeInput = useCallback(() => {
    const element = input.current;
    if (!element) return;
    const scroll = dictationScroll.current;
    if (dictation.listening && !scroll.listening) scroll.following = true;
    scroll.listening = dictation.listening;
    const top = element.scrollTop;
    element.style.height = "auto";
    const cap = Number.parseFloat(getComputedStyle(element).maxHeight);
    element.style.height = `${Number.isFinite(cap) ? Math.min(element.scrollHeight, cap) : element.scrollHeight}px`;
    // Keep new words in view until the person scrolls back to review the take.
    if (dictation.listening) element.scrollTop = scroll.following ? element.scrollHeight : top;
  }, [dictation.listening]);
  useLayoutEffect(resizeInput, [text, resizeInput]);
  useEffect(() => {
    const element = input.current;
    if (!element) return;
    let width = element.getBoundingClientRect().width;
    let frame = null;
    const observer = new ResizeObserver(() => {
      const next = element.getBoundingClientRect().width;
      if (next === width) return;
      width = next;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(resizeInput);
    });
    observer.observe(element);
    return () => { observer.disconnect(); cancelAnimationFrame(frame); };
  }, [resizeInput]);
  useEffect(() => {
    input.current?.focus();
  }, [focusKey]);

  const guarded = async (work) => {
    if (guard.current) return;
    guard.current = true;
    setWorking(true);
    try {
      await work();
    } catch {
    } finally {
      guard.current = false;
      setWorking(false);
      input.current?.focus();
    }
  };

  const enterGoalMode = () => {
    dictation.stop();
    onChange("");
    goal.setMode(true);
    input.current?.focus();
  };
  const sendGoal = (objective) => guarded(async () => {
    onChange("");
    goal.setMode(false);
    if (await goal.set(objective)) return;
    onChange(objective);
    goal.setMode(true);
  });

  const submit = (verb = verbs?.[0]?.id) => {
    const words = text.trim();
    if (goal && !goalMode && words === "/goal") {
      enterGoalMode();
      return;
    }
    if (goalMode) {
      if (!hasText || goal.busy || holding || blockedByFiles) return;
      if (goal.live) setReplacement(words);
      else void sendGoal(words);
      return;
    }
    const side = sessionId ? parseSideCommand(words) : null;
    if (side !== null) {
      openSideChat({ question: side });
      onChange("");
      return;
    }
    const bare = Boolean(verbs?.find((entry) => entry.id === verb)?.empty) && !hasContent && !sending;
    if (!canSend && !bare) return;
    dictation.stop();
    void guarded(async () => {
      setSecretError(null);
      const sealed = await secrets.seal(words).catch((cause) => {
        setSecretError(cause ?? new Error());
        return null;
      });
      if (!sealed || !mounted.current) return;
      // Stored ones now live in the text as references, so a failed send keeps them.
      if (!sealed.secrets.length) {
        secrets.reset();
        if (sealed.text !== words) setText(sealed.text);
      }
      const delivered = attachments ? await attachments.deliver() : { ok: true, files: [] };
      if (!delivered.ok || !mounted.current) return;
      if ((await onSend(sealed.text, delivered.files, sentMode, sealed.secrets, verb)) === false) return;
      if (sealed.secrets.length) secrets.reset();
      attachments?.commit(delivered.files);
    });
  };

  const onKeyDown = (event) => {
    if (!dictation.listening && mention.onKeyDown(event)) return;
    // While a take runs, Return keeps what was said and Escape throws it away; neither sends.
    if (dictation.listening && (event.key === "Escape" || (event.key === "Enter" && !event.isComposing))) {
      event.preventDefault();
      if (event.key === "Escape") {
        dictation.cancel();
        setText(before.current);
      } else dictation.stop();
      return;
    }
    if (event.key === "Escape") {
      if (goalMode) goal.setMode(false);
      else target?.onRemove?.();
      return;
    }
    if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
    event.preventDefault();
    const verb = (event.metaKey || event.ctrlKey) && verbs?.[1] ? verbs[1].id : verbs?.[0]?.id;
    if (hasContent || verbs?.find((entry) => entry.id === verb)?.empty) submit(verb);
    else if (running && onStop) onStop();
  };

  const chooseMode = (next) => {
    if (goalMode) goal.setMode(false);
    mode.choose(next);
    input.current?.focus();
  };
  const accepting = Boolean(attachments) && attachments.canAdd !== false && !goalMode && can.attach;
  const items = [
    ...(attachments && attachments.canAdd !== false && can.attach ? [{ ...COMPOSER_ADD_MENU.attachFile, command: "attach", disabled: goalMode, run: () => picker.current?.click() }]
      : plan?.fileNote ? [{ ...COMPOSER_ADD_MENU.attachFile, detail: plan.fileNote, disabled: true, run: () => {} }] : []),
    ...(goal && !goalMode ? [{ label: t("Goal"), command: "goal", icon: "lucide-target", detail: t("Set a goal to keep pursuing"), disabled: goal.busy, run: () => { dictation.stop(); goal.setMode(true); input.current?.focus(); } }] : []),
    ...(planning ? [{ ...(planOn ? COMPOSER_ADD_MENU.planModeOff : COMPOSER_ADD_MENU.planMode), ...(planOn ? {} : { detail: t("Turn plan mode on") }), command: "plan", disabled: running, run: () => chooseMode(planOn ? "build" : "plan") }] : []),
    ...drawn.menu,
  ];
  commandsRef.current = [
    ...items.filter((item) => !item.disabled && item.command).map((item) => ({ id: item.command, token: `/${item.command}`, name: t(item.label), line: (item.detail ?? item.description) && t(item.detail ?? item.description), icon: item.icon, run: item.run })),
    ...(sessionId ? [{ id: "side", token: "/side", name: t("Side chat"), line: t("Ask something without interrupting the agent"), icon: "lucide-messages-square", run: () => openSideChat({ question: "" }) }] : []),
    ...(agentCommands ?? []).map((command) => ({ id: command.name, token: `/${command.name}`, name: t(command.label), line: t(command.line), icon: "lucide-terminal" })),
  ];
  const menuClosed = useRef(0);
  const openMenu = async (event) => {
    if (menuOpen || Date.now() - menuClosed.current < 250) return;
    setMenuOpen(true);
    const index = await showMenu({ anchor: event.currentTarget.getBoundingClientRect(), inlineDetail: true, rows: [{ heading: true, label: t("Add") }, ...items.map((item) => ({ label: t(item.label), detail: item.detail && t(item.detail), glyph: html`<${Icon} name=${item.icon} size=${16} />`, disabled: item.disabled }))] });
    menuClosed.current = Date.now();
    setMenuOpen(false);
    if (index) items[index - 1].run();
  };
  const card = useRef(null);
  useDictationShortcut({
    listening: dictation.listening,
    stop: () => dictation.stop(),
    toggle: () => {
      if (!dictation.listening) {
        before.current = textNow.current;
        base.current = textNow.current.trim();
      }
      dictation.toggle();
    },
  }, card);
  const dropHandlers = attachments?.drop;
  useEffect(() => {
    const target = thread ? card.current?.closest(".messages-column") ?? card.current : card.current;
    if (!target || !dropHandlers) return undefined;
    const refuse = (event) => event.preventDefault();
    const bound = accepting && can.drop
      ? [["dragenter", dropHandlers.enter], ["dragover", dropHandlers.over], ["dragleave", dropHandlers.leave], ["drop", dropHandlers.drop]]
      : [["dragover", refuse], ["drop", refuse]];
    for (const [name, handler] of bound) target.addEventListener(name, handler);
    return () => {
      for (const [name, handler] of bound) target.removeEventListener(name, handler);
    };
  }, [thread, accepting, can.drop, dropHandlers]);
  const pasted = (event) => {
    if (secrets.acceptPaste(event) || !accepting) return;
    if (can.paste) { attachments.acceptPaste(event); return; }
    if (filesFromTransfer(event.clipboardData).length === 0) return;
    event.preventDefault();
    setRefusedFile(plan?.fileNote ? t(plan.fileNote) : null);
  };

  const showStop = composerShowsStop({ stoppable: Boolean(onStop), running, hasContent, holding: goalMode || holding });
  return html`
    ${tab ? html`<div class="composer-tab" data-composer-tab>${tab}</div>` : null}
    <div ref=${card} class=${`composer-card ${thread || compact ? "is-thread" : "is-landing"} ${compact ? "is-compact" : ""} ${tab ? "has-tab" : ""} ${accepting && attachments.dropActive ? "is-drop" : ""}`}>
      ${target ? html`
        <div class="composer-target" data-composer-target>
          <span class="composer-target-label">${target.label}</span>
          ${target.excerpt ? html`<code class="composer-target-excerpt">${target.excerpt}</code>` : null}
          ${target.onRemove ? html`<${IconButton} icon="lucide-x" size="icon-xs" label=${t("Remove")} onClick=${target.onRemove} />` : null}
        </div>
      ` : null}
      ${hasFiles ? html`
        <div class="attachments" aria-label=${t("Attachments")}>
          ${staged.map((file) => html`<${Tile} key=${file.id} file=${file} onRetry=${sending ? null : () => attachments.retry(file.id)} onRemove=${sending ? null : () => attachments.remove(file.id)} />`)}
        </div>
      ` : null}
      ${mention.list}
      <${SecretChips} guard=${secrets} disabled=${sending} />
      ${secretError ? html`<${ComposerFailure} blocking error=${secretError} context="secret" actionLabel=${t("Dismiss")} onAction=${() => setSecretError(null)} />` : null}
      <${DictationNotice} dictation=${dictation} onRetry=${() => { before.current = text; base.current = text.trim(); dictation.toggle(); }} />
      <div class="composer">
        <textarea
          ref=${input}
          rows="1"
          value=${text}
          placeholder=${shownPlaceholder}
          disabled=${disabled}
          aria-label=${label}
          ...${mention.field}
          onFocus=${() => setFocused(true)}
          onBlur=${() => setFocused(false)}
          onInput=${(event) => { setText(goalMode ? event.target.value.slice(0, GOAL_OBJECTIVE_MAX_LENGTH) : event.target.value); mention.onCaret(); }}
          onScroll=${(event) => {
            if (!dictation.listening) return;
            const field = event.currentTarget;
            dictationScroll.current.following = field.scrollHeight - field.clientHeight - field.scrollTop <= 2;
          }}
          onSelect=${mention.onCaret}
          onClick=${mention.onCaret}
          onPaste=${pasted}
          onKeyDown=${onKeyDown}
        />
      ${attachments?.error || refusedFile ? html`
        <${ComposerFailure} blocking label=${attachments?.error ?? refusedFile} actionLabel=${t("Dismiss")} actionName=${t("Dismiss attachment error")} onAction=${() => { attachments?.dismissError(); setRefusedFile(null); }} />
      ` : null}
      ${drawn.extra}
      ${dictation.listening ? html`
      <div class="composer-choices composer-controls is-dictating" data-composer-toolbar>
        <${DictationControls}
          dictation=${dictation}
          onDone=${() => { dictation.stop(); input.current?.focus(); }}
          onCancel=${() => { dictation.cancel(); setText(before.current); input.current?.focus(); }}
          onLanguage=${() => void dictation.switchLanguage()} />
      </div>
      ` : html`
      <div class="composer-choices composer-controls" data-composer-toolbar>
        ${items.length > 0 ? html`
          <button type="button" class="composer-icon composer-add" aria-label=${t("Add")} data-tooltip=${t("Add attachment or context")} aria-haspopup="menu" aria-expanded=${menuOpen} onClick=${openMenu}><${Icon} name="plus" size=${16} /></button>
          <input ref=${picker} class="visually-hidden" type="file" multiple tabIndex="-1" aria-hidden="true"
            onChange=${(event) => {
              const picked = Array.from(event.target.files ?? []);
              event.target.value = "";
              if (!goalMode) attachments?.acceptFiles(picked);
            }} />
        ` : null}
        ${planOn || goalMode ? html`<span class="composer-modes">` : null}
        ${planOn ? html`
          <button type="button" class="ui-button composer-plan" data-variant="ghost" data-size="sm" data-plan-mode aria-label=${t("Turn off Plan mode")} data-tooltip=${t("Turn off Plan mode")} disabled=${running} onClick=${() => chooseMode("build")}>
            <${Icon} name="lucide-list-todo" size=${14} />${t("Plan")}<${Icon} name="lucide-x" size=${14} />
          </button>
        ` : null}
        ${goalMode ? html`
          <span class="composer-rule" aria-hidden="true"></span>
          <button type="button" class="ui-button composer-goal" data-variant="ghost" data-size="sm" data-goal-mode aria-label=${t("Leave goal mode")} data-tooltip=${t("Clear goal")} onClick=${() => { goal.setMode(false); input.current?.focus(); }}>
            <span class="composer-goal-icon"><${Icon} name="lucide-target" size=${16} /></span><span class="composer-goal-close"><${Icon} name="close" size=${16} /></span>${t("Goal")}
          </button>
        ` : null}
        ${planOn || goalMode ? html`</span>` : null}
        <span class="composer-space"></span>
        <span class="composer-right">
          ${can.dictate && (dictation.listening || (!hasContent && !showStop)) ? html`<button
            type="button"
            class=${`composer-icon composer-mic is-${dictation.state}`}
            data-dictation=${dictation.state}
            aria-label=${t(MIC_LABELS[dictation.state])}
            data-tooltip=${dictation.state === "blocked" ? `${dictation.blocked.text} ${t("Click to open System Settings.")}` : t(MIC_LABELS[dictation.state])}
            aria-pressed=${dictation.listening}
            aria-busy=${dictation.state === "starting"}
            onClick=${() => {
              if (dictation.state === "blocked") setMicRefused(true);
              if (!dictation.listening) before.current = text;
              base.current = text.trim();
              dictation.toggle();
            }}
          >${dictation.state === "starting" ? html`<${Spinner} />` : html`<${Icon} name=${micRefused && dictation.state === "blocked" ? "lucide-mic-off" : "lucide-mic"} size=${16} />`}</button>` : null}
          ${verbs?.length && !showStop
            ? verbs.map((verb, index) => html`<${Button} key=${verb.id} variant=${index === 0 ? "default" : "secondary"} size="sm" data-composer-verb=${verb.id} disabled=${!canSend && !(verb.empty && !hasContent && !sending)} onClick=${() => submit(verb.id)}>${sending && index === 0 ? html`<${Spinner} label="" />` : null}${verb.label}</${Button}>`)
            : showStop
            ? html`<button type="button" class="ui-button composer-send" data-variant="default" data-size="icon-sm" aria-label=${t("Stop")} data-tooltip=${t("Stop generating")} onClick=${onStop}><${Icon} name="lucide-square" size=${12} /></button>`
            : !can.dictate || hasContent || sending || (goalMode && goal.loading) ? html`<button type="button" class="ui-button composer-send" data-variant="default" data-size="icon-sm" aria-label=${sendLabel} data-tooltip=${sendLabel} disabled=${!canSend} tabIndex=${hasContent ? 0 : -1} onClick=${() => submit()}>${sending || (goalMode && goal.loading) ? html`<${Spinner} />` : html`<${Icon} name="lucide-arrow-up" size=${16} />`}</button>` : null}
        </span>
      </div>
      `}
      </div>
    </div>
    ${replacement !== null ? html`
      <${ConfirmDialog} title=${t("Replace current goal?")} description=${t("The agent stops pursuing its current goal and starts on this one.")} confirmLabel=${t("Replace goal")}
        onClose=${() => setReplacement(null)} onConfirm=${() => { const objective = replacement; setReplacement(null); void sendGoal(objective); }}>
        <p class="goal-quote">${replacement}</p>
      </${ConfirmDialog}>
    ` : null}
    ${drawn.start.length + drawn.end.length > 0 || payer || mark ? html`<div class="composer-below" data-composer-below>${drawn.start}${payer}${mark}<span class="composer-space"></span>${drawn.end}</div>` : null}
  `;
}

/** The + menu's Plugins row: it opens this chat's plugins (`run`). */
const pluginsRow = (run) => ({ command: "plugins", label: t("Plugins"), icon: "lucide-package-open", detail: t("What this chat can use"), run });
/** The dedicated browser window. Without it a cloud agent reaches a page by driving the person's own browser through the screen, which takes minutes. */
const browserRow = ({ on = false, disabled, run }) => ({ command: "browser", label: on ? t("Don't use a browser on this Mac") : t("Use a browser on this Mac"), icon: "lucide-globe", detail: t("A window just for the agent"), disabled, run });

const FOLDERS_KEY = "agentsky:repo-folders";
const PULL_REQUESTS_KEY = "agentsky:chat-pull-requests";
try { localStorage.removeItem(PULL_REQUESTS_KEY); } catch {}
const homeShort = (folder) => String(folder).replace(/^\/Users\/[^/]+/, "~");

function readMap(key) {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? "{}");
    return value && typeof value === "object" ? value : {};
  } catch {
    return {};
  }
}

function writeEntry(key, name, value) {
  try {
    localStorage.setItem(key, JSON.stringify({ ...readMap(key), [name]: value }));
  } catch {}
}

/** What stays on this Mac when a chat starts from a local folder: the agent's clone comes from GitHub. */
export function localWorkNote(found) {
  const left = [found.unpushed ? t(found.unpushed === 1 ? "{count} local commit not on GitHub" : "{count} local commits not on GitHub", { count: found.unpushed }) : null, found.dirty ? t("uncommitted edits") : null].filter(Boolean);
  const base = found.baseBranch ?? found.branch ?? t("the default branch");
  return left.length
    ? t("The agent starts from {base} on GitHub. Your {left} stay on this Mac.", { base, left: left.length === 2 ? t("{first} and {second}", { first: left[0], second: left[1] }) : left[0] })
    : t("The agent starts from {base} on GitHub.", { base });
}

function ProjectControl({ project, onChange, disabled, showEntry = true, openRequest = 0 }) {
  const [open, setOpen] = useState(false);
  useEffect(() => { if (openRequest) setOpen(true); }, [openRequest]);
  const [state, setState] = useState("idle");
  const [query, setQuery] = useState("");
  const [folderError, setFolderError] = useState(null);
  const [note, setNote] = useState(null);
  const [progressLine, setProgressLine] = useState(null);
  const folder = project?.local || project?.live ? project.folder : project ? readMap(FOLDERS_KEY)[project.repoFullName] ?? null : null;
  const label = project?.live ? `${project.name} · live on this Mac` : project?.local ? `${project.name} · this Mac` : project?.repoFullName;
  const load = useCallback((fresh = false) => {
    setState("loading");
    readProjects(fresh).then(setState, (cause) => setState({ repos: [], unavailable: { code: "unavailable", message: cause.message } }));
  }, []);
  useEffect(() => {
    if (open) load();
  }, [open, load]);
  useEffect(() => {
    if (!project?.local) return undefined;
    return bridge.on("repos:progress", (progress) => {
      if (progress?.folder !== project.folder) return;
      const line = copyProgressNote(progress);
      if (line) setProgressLine(line);
    });
  }, [project?.local, project?.folder]);
  useEffect(() => {
    if (!disabled) setProgressLine(null);
  }, [disabled]);
  const shownNote = (disabled && progressLine) || note;
  const choose = (next) => {
    onChange(next);
    setOpen(false);
    setNote(null);
    if (next?.local || next?.live) return;
    bridge.composer.rememberProject({ project: next }).then(() => { projectsRead = null; }, () => {});
  };
  const chooseLive = async () => {
    setFolderError(null);
    try {
      const mount = await bridge.thisMac.pick();
      if (!mount) return;
      choose({ live: true, mount, folder: mount.root, name: mount.label });
      setNote(t("The agent works in this folder on your Mac, live. Remove the folder in Settings › This Mac."));
    } catch (cause) {
      setFolderError(cause.message);
    }
  };
  const chooseFolder = async () => {
    setFolderError(null);
    try {
      const found = await bridge.repos.choose();
      if (!found) return;
      if (!found.repoFullName) {
        choose({ local: true, folder: found.folder, name: found.name });
        setNote(t("The agent works on a copy of this folder in the cloud. Its changes come back here when you choose Apply to Folder."));
        return;
      }
      writeEntry(FOLDERS_KEY, found.repoFullName, found.folder);
      choose({ repoFullName: found.repoFullName, branch: found.baseBranch ?? found.branch ?? "main" });
      setNote(localWorkNote(found));
    } catch (cause) {
      setFolderError(cause.message);
    }
  };
  const listed = typeof state === "object" ? state : null;
  const needle = query.trim().toLowerCase();
  const repos = (listed?.repos ?? []).filter((repo) => !needle || repo.fullName.toLowerCase().includes(needle));
  const reason = listed?.unavailable ?? null;
  const connectable = reason && reason.code !== "unavailable";
  return html`
    <span class="composer-anchor">
      ${showEntry ? html`<button type="button" class="composer-tab-button" data-project-entry data-project=${project?.repoFullName ?? project?.name ?? ""} data-project-local=${project?.local ? "true" : undefined} data-project-live=${project?.live ? "true" : undefined} aria-label=${project ? t("Project, {label}", { label }) : t("Project, none chosen")}
        data-tooltip=${project ? [project.live ? t("Live on this Mac: {folder}", { folder: homeShort(project.folder) }) : project.local ? t("A copy of {folder}", { folder: homeShort(project.folder) }) : `${project.repoFullName} @ ${project.branch}`, !project.local && !project.live && folder ? t("On this Mac: {folder}", { folder: homeShort(folder) }) : null, note].filter(Boolean).join("\n") : t("Work in a GitHub repository or a folder on this Mac")} aria-expanded=${open} disabled=${disabled} onClick=${() => setOpen(!open)}>
        <${Icon} name="lucide-folder" size=${14} /><span class="composer-chip-text">${project ? label : t("Add folder")}</span><${Icon} name="lucide-chevron-down" size=${14} />
      </button>` : null}
      ${shownNote && !open ? html`<span class="composer-local-note" data-project-note role="status">${shownNote}</span>` : null}
      ${open ? html`
        <${Popover} label=${t("Add folder")} align="below" onClose=${() => setOpen(false)}>
          <div class="popover-head"><strong>${t("Add folder")}</strong></div>
          ${listed && !reason && listed.repos.length > 0 ? html`
            <label class="popover-search"><${Icon} name="search" size=${13} /><input type="search" value=${query} placeholder=${t("Search repositories")} aria-label=${t("Search repositories")} onInput=${(event) => setQuery(event.target.value)} /></label>
          ` : null}
          <div class="popover-body">
            <button type="button" class="repo-row" data-project-folder onClick=${chooseFolder}><span>${t("Copy a folder on this Mac to the cloud…")}</span><${Glyph} name="folder" size=${12} /></button>
            <button type="button" class="repo-row" data-project-live onClick=${chooseLive}><span>${t("Hand over a folder live on this Mac…")}</span><${Glyph} name="folder" size=${12} /></button>
            ${folderError ? html`<p class="popover-status alert" role="alert">${t(failureCopy(folderError, "Couldn't open the folder. Try again."))}</p>` : null}
            ${state === "loading" || state === "idle" ? html`<p class="quiet pad" role="status"><${Spinner} /> ${t("Loading repositories…")}</p>` : null}
            ${reason ? html`
              <div class="pad">
                <p class="quiet" role="status">${connectable ? t(reason.code === "github_not_connected" ? "Connect GitHub to access your repositories." : "Reconnect GitHub to access your repositories.") : t(failureCopy(reason.message, "Couldn't load repositories. Try again."))}</p>
                <div class="popover-actions">
                  ${connectable ? html`<button type="button" class="ui-button" data-variant="secondary" data-size="sm" data-project-connect onClick=${() => bridge.composer.connectGithub()}>${t(reason.code === "github_not_connected" ? "Connect GitHub" : "Reconnect GitHub")}</button>` : null}
                  <button type="button" class="ui-button" data-variant="secondary" data-size="sm" onClick=${() => load(true)}>${t("Try again")}</button>
                </div>
                ${connectable ? html`<p class="quiet popover-hint">${t("GitHub connects in your browser. Come back and try again.")}</p>` : null}
              </div>
            ` : null}
            ${listed && !reason ? html`
              <div role="listbox" aria-label=${t("Repositories")}>
                <button type="button" role="option" class="repo-row" aria-selected=${project === null} onClick=${() => choose(null)}><span>${t("No folder")}</span>${project === null ? html`<${Icon} name="check" size=${13} />` : null}</button>
                ${repos.map((repo) => html`
                  <button type="button" role="option" class="repo-row" key=${repo.fullName} aria-selected=${project?.repoFullName === repo.fullName} data-tooltip=${`${repo.fullName} @ ${repo.defaultBranch}`} onClick=${() => choose({ repoFullName: repo.fullName, branch: repo.defaultBranch })}>
                    <span>${repo.fullName}</span>
                    ${repo.isPrivate ? html`<${Glyph} name="lock" size=${11} />` : null}
                    ${project?.repoFullName === repo.fullName ? html`<${Icon} name="check" size=${13} />` : null}
                  </button>
                `)}
                ${listed.repos.length === 0 ? html`<p class="quiet pad" role="status">${t("Your GitHub has no repositories to choose from.")}</p>` : null}
                ${listed.repos.length > 0 && repos.length === 0 ? html`<p class="quiet pad" role="status">${t("No repository matches.")}</p>` : null}
              </div>
            ` : null}
          </div>
          ${listed && !reason ? html`<p class="popover-foot"><button type="button" class="ui-button" data-variant="ghost" data-size="sm" onClick=${() => bridge.composer.connectGithub()}>${t("Missing a repository? Reconnect GitHub")}</button></p>` : null}
        <//>
      ` : null}
    </span>
  `;
}

/** Something of this Mac's in use by the chat: one small button in the composer toolbar, whose popover says what and offers Stop. */
function ToolbarReach({ icon, label, title, note, onStop, ...attrs }) {
  const [open, setOpen] = useState(false);
  return html`
    <span class="composer-anchor">
      <button type="button" class="composer-tab-button" ...${attrs} aria-label=${title} aria-haspopup="dialog" aria-expanded=${open} data-tooltip=${title} onClick=${() => setOpen(!open)}>
        <${Icon} name=${icon} size=${14} />${label ? html`<span class="composer-chip-text">${label}</span>` : null}
      </button>
      ${open ? html`
        <${Popover} label=${title} align="below" onClose=${() => setOpen(false)}>
          <div class="popover-head"><strong>${title}</strong></div>
          <p class="quiet pad">${note.charAt(0).toUpperCase()}${note.slice(1)}</p>
          <p class="popover-foot"><button type="button" class="ui-button" data-variant="secondary" data-size="sm" onClick=${() => { setOpen(false); onStop(); }}>${t("Stop")}</button></p>
        <//>
      ` : null}
    </span>
  `;
}

function LiveFolderButton({ chatId }) {
  const status = useThisMacStatus();
  const mount = status?.mounts?.find((entry) => entry.chatId === chatId);
  if (!mount) return null;
  return html`<${ToolbarReach} data-live-folder-pill=${mount.id} icon="lucide-folder" label=${mount.label} title=${mount.root}
    note=${t(status.status === "online" ? "live on this Mac" : "Mac offline")} onStop=${() => bridge.thisMac.revoke({ id: mount.id }).catch(() => {})} />`;
}

function BrowserReachPill({ chatId, sessionId }) {
  const [browsers, setBrowsers] = useState([]);
  useEffect(() => {
    let current = true;
    const take = (status) => { if (current) setBrowsers(status?.browsers ?? []); };
    bridge.thisMac.status().then(take, () => {});
    const stop = bridge.on("thisMac:changed", take);
    return () => { current = false; stop(); };
  }, []);
  const reaches = browsers.filter((entry) => entry.state !== "ended" && (entry.sessionId ? entry.sessionId === sessionId : entry.chatId && entry.chatId === chatId));
  if (reaches.length === 0) return null;
  return reaches.map((reach) => html`
    <div class="composer-strip browser-reach-row" key=${reach.id} data-browser-pill=${reach.id} data-browser-kind=${reach.kind}>
      <${BrowserReachControls} reach=${reach}>
        <${Icon} name=${reach.kind === "chrome" ? "lucide-app-window" : "lucide-globe"} size=${14} />
        <span class="browser-reach-name">${t(reach.kind === "chrome" ? "Your Chrome tab" : "Browser on this Mac")}</span>
        <span class="browser-reach-page">${browserReachPage(reach)}</span>
        <small class="browser-reach-state">${t(reach.state === "paused" ? "You took over" : "In use")}</small>
      </${BrowserReachControls}>
    </div>
  `);
}

function useThisMacStatus() {
  const [status, setStatus] = useState(null);
  useEffect(() => {
    let current = true;
    const take = (next) => { if (current) setStatus(next ?? null); };
    bridge.thisMac.status().then(take, () => {});
    const stop = bridge.on("thisMac:changed", take);
    return () => { current = false; stop(); };
  }, []);
  return status;
}

/** This chat's lent screen, while the lending lasts. */
function useScreenReach(chatId) {
  const status = useThisMacStatus();
  return (status?.screens ?? []).find((entry) => entry.chatId === chatId && entry.state !== "ended") ?? null;
}

const stopScreen = (reach) => bridge.thisMac.stopScreen({ id: reach.id }).catch(() => {});

/** Nothing while the screen is only lent: the toolbar shows it while an agent is actually using it. */
function ScreenReachButton({ chatId }) {
  const reach = useScreenReach(chatId);
  if (!reach?.active) return null;
  return html`<${ToolbarReach} data-screen-pill=${reach.id} icon="lucide-monitor" title=${t("This Mac's screen")} note=${screenReachNote(reach)} onStop=${() => stopScreen(reach)} />`;
}

/** The way to take back a lent screen, which shows nothing until it is used. */
const stopScreenRow = (reach) => ({ label: t("Stop sharing this Mac's screen"), icon: "lucide-monitor", run: () => stopScreen(reach) });

const MIC_LABELS = { idle: "Dictate", starting: "Starting dictation… (click to cancel)", listening: "Stop dictation", blocked: "Dictation is off" };

const LOCAL_PROJECTS_KEY = "agentsky:chat-local-projects";

/** Remembers, on this Mac, which folder a chat's agent works on a copy of. */
export function rememberLocalProject(chatId, localProject) {
  if (localProject?.folder) writeEntry(LOCAL_PROJECTS_KEY, chatId, { folder: localProject.folder, name: localProject.name });
}

function ApplyControl({ chat, local, disabled }) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  if (!chat.sessionId || chat.readOnly) return null;
  const apply = async () => {
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const applied = await bridge.repos.apply({ folder: local.folder, sessionId: chat.sessionId, name: local.name });
      const skipped = applied.skipped?.length ?? 0;
      const result = t(applied.files === 1 ? "Applied {count} file to {name}" : "Applied {count} files to {name}", { count: applied.files, name: local.name });
      const notice = skipped ? t(skipped === 1 ? "Skipped {count} agent settings file" : "Skipped {count} agent settings files", { count: skipped }) : "";
      setResult(notice ? `${result} · ${notice}` : result);
    } catch (cause) {
      setError(cause.message);
    } finally {
      setBusy(false);
    }
  };
  return html`
    <span class="composer-anchor pr-anchor">
      ${result ? html`<span class="quiet" role="status" data-apply-result>${result}</span>` : null}
      ${error ? html`<${StatePanel} kind="error" inline data-apply-error title=${error}>${error.length > 80 ? `${error.slice(0, 79)}…` : error}</${StatePanel}>` : null}
      <button type="button" class="ui-button" data-variant="secondary" data-size="sm" data-apply-folder disabled=${busy || disabled} data-tooltip=${t("Apply the agent's changes to {folder}", { folder: homeShort(local.folder) })} onClick=${apply}>${busy ? html`<${Spinner} /> ${t("Applying…")}` : t("Apply to Folder")}</button>
    </span>
  `;
}

function PullRequestLink({ chat }) {
  const [opened, setOpened] = useState(null);
  const accountEpoch = useRef(0);
  const recordUpdates = useRef(0);
  useEffect(() => {
    let active = true;
    const receive = (state) => {
      if (!active || state.sessionId !== chat.sessionId) return;
      setOpened((current) => {
        if (current && current.url !== state.url) return current;
        return { url: state.url, recording: { status: state.status, reason: state.reason } };
      });
    };
    const load = () => {
      if (typeof bridge.repos.recordings !== "function") return;
      const epoch = accountEpoch.current;
      const update = ++recordUpdates.current;
      bridge.repos.recordings().then((states) => { if (active && epoch === accountEpoch.current && update === recordUpdates.current) states.forEach(receive); }, () => {});
    };
    const offAuth = bridge.on("auth:changed", (auth) => {
      accountEpoch.current += 1;
      setOpened(null);
      if (auth.signedIn) load();
    });
    const off = typeof bridge.repos.recordings === "function" ? bridge.on("repos:recording", (state) => { if (state.sessionId === chat.sessionId) { recordUpdates.current += 1; receive(state); } }) : null;
    load();
    return () => { active = false; off?.(); offAuth?.(); };
  }, [chat.id, chat.sessionId]);
  if (!chat.sessionId || chat.readOnly || !opened) return null;
  const number = /^https:\/\/github\.com\/[^/]+\/[^/]+\/pull\/(\d+)$/.exec(opened.url ?? "")?.[1] ?? null;
  const status = opened.recording.status;
  return html`
    <span class="composer-anchor pr-anchor">
      <button type="button" class="link" data-pr-link data-tooltip=${opened.url} onClick=${() => bridge.app.openExternal({ url: opened.url })}>${number ? `PR #${number}` : t("Pull request")} <${Icon} name="chevron" size=${11} /></button>
      ${status === "needs_connection" ? html`<button type="button" class="ui-button" data-variant="secondary" data-size="sm" data-pr-record-status onClick=${() => bridge.composer.connectGithub()}>${t("Connect GitHub to save result")}</button>` : html`<span class="quiet" role="status" data-pr-record-status title=${t(status === "unknown" ? "Your PR was created successfully. Chat activity may already be saved, but its acknowledgement could not be confirmed." : status === "failed" ? (opened.recording.reason === "expired" ? "Your PR was created successfully. The recording window expired, so its chat activity was not synced." : "Your PR was created successfully, but its chat activity was not synced.") : "Your PR is ready.")}>${t(status === "pending" ? "Saving result…" : status === "recorded" ? "Result saved" : status === "unknown" ? "PR created · sync unconfirmed" : "PR created · activity not synced")}</span>`}
    </span>
  `;
}

const PLACE_KEY = "agentsky:new-chat-place";

function storedPlace() {
  try { return localStorage.getItem(PLACE_KEY); } catch { return null; }
}

function storePlace(place) {
  try { localStorage.setItem(PLACE_KEY, place); } catch {}
}

const LOCAL_ENGINE_KEY = "agentsky:local-engine";

function storedLocalEngine(agent, billing) {
  try { return localEnginePreference(JSON.parse(localStorage.getItem(LOCAL_ENGINE_KEY) ?? "{}")[agent], billing); } catch { return { model: null, effort: null }; }
}

function storeLocalEngine(agent, engine, billing) {
  try {
    const all = JSON.parse(localStorage.getItem(LOCAL_ENGINE_KEY) ?? "{}");
    localStorage.setItem(LOCAL_ENGINE_KEY, JSON.stringify({ ...all, [agent]: { ...all[agent], ...localEnginePreferencePatch(engine, billing) } }));
  } catch {}
}

/**
 * The models an agent on this Mac lists and the model and thinking level a chat runs with, always named
 * (`localEngineSelection`); `keepUnlisted` keeps a started chat's pin the list no longer has. Local model choices stay
 * present while the CLI is read; a failed read can be retried in place.
 */
function useLocalEngine(agent, name, selectedModel = "", billing, selectedEffort = "", keepUnlisted = false) {
  const [record, setRecord] = useState(null);
  const [read, setRead] = useState(0);
  const retry = useCallback(() => setRead((current) => current + 1), []);
  useEffect(() => {
    setRecord(null);
    if (!agent || !["subscription", "agentsky"].includes(billing)) return undefined;
    let live = true;
    const native = Promise.resolve(bridge.local.nativeDefault?.({ agent })).catch(() => null);
    Promise.all([bridge.local.models({ agent }), native]).then(
      ([list, nativeDefault]) => { if (live) setRecord({ agent, billing, models: Array.isArray(list) ? list : [], native: nativeDefault ?? null, error: null }); },
      (cause) => { if (live) setRecord({ agent, billing, models: [], native: null, error: cause ?? new Error() }); },
    );
    return () => { live = false; };
  }, [agent, billing, read]);
  const current = record?.agent === agent && record.billing === billing ? record : null;
  const chosen = effectiveLocalEngine({ model: selectedModel, effort: selectedEffort }, billing === "agentsky" && !current ? undefined : billing);
  const listed = current?.models ?? [];
  const selection = ["subscription", "agentsky"].includes(billing) ? localEngineSelection({ agentType: agent, chosen, models: listed, native: current?.native, keepUnlisted }) : chosen;
  const models = [...listed];
  if (selection.model && listed.length && !models.some((model) => model.id === selection.model)) models.push({ id: selection.model, name: selection.model, efforts: selection.effort ? [selection.effort] : [] });
  return { agent: agent ? localEngineAgent(agent, name, models) : null, selection, resolved: Boolean(current && listed.length), error: current?.error, loading: Boolean(agent && ["subscription", "agentsky"].includes(billing) && !current), retry };
}

/**
 * Every failure in or under a composer, drawn one way. `blocking` is for what stops the message from going (a red
 * bar); a failure that leaves the chat working is a quiet bar whose mark alone is red. At most one action, named by
 * what it does: "Try again" for a retry, "Dismiss" for a bar that can only be closed.
 *
 * `label` is the composer's own sentence. Anything caught goes in `error` and is worded by `failureCopy` for its
 * `context`, so a person never reads an exception's message.
 */
function ComposerFailure({ label = null, error = null, context = "general", blocking = false, actionLabel = null, actionName = null, onAction = null, ...props }) {
  const retrying = Boolean(onAction) && actionLabel === t(TRY_AGAIN);
  return html`<${StatusBar} placement="composer" tone="danger" quiet=${!blocking || failureKind(error) === "network"} role="alert" label=${t(retrying ? besideRetry(label || failureCopy(error, context)) : label || failureCopy(error, context))} ...${props}>
    ${actionLabel && onAction ? html`<button type="button" class="ui-button" data-variant="secondary" data-size="sm" aria-label=${actionName ?? actionLabel} onClick=${onAction}>${actionLabel}</button>` : null}
  </${StatusBar}>`;
}

function LocalModelNotice({ state }) {
  return state.error ? html`<${ComposerFailure} error=${state.error} context="models" actionLabel=${t(TRY_AGAIN)} onAction=${state.retry} />` : null;
}

/** One chat's permission mode: `chatId`'s, or this Mac's for a chat not started yet. `pick` saves it when the chat exists. */
function usePermissionMode(chatId) {
  const [mode, setMode] = useState(null);
  const [picked, setPicked] = useState(null);
  const [error, setError] = useState(null);
  const revision = useRef(0);
  useEffect(() => {
    let live = true;
    const readRevision = ++revision.current;
    setPicked(null);
    setError(null);
    if (typeof bridge.local.permissionMode !== "function") { setMode(null); return; }
    bridge.local.permissionMode({ chatId }).then((read) => { if (live && revision.current === readRevision) setMode(read?.mode ?? null); }, () => { if (live && revision.current === readRevision) setMode(null); });
    return () => { live = false; revision.current += 1; };
  }, [chatId]);
  const pick = (next) => {
    const previous = mode;
    const pickedRevision = ++revision.current;
    setMode(next);
    setPicked(next);
    setError(null);
    if (chatId) bridge.local.permissionMode({ chatId, mode: next }).catch((cause) => { if (revision.current !== pickedRevision) return; setMode(previous); setPicked(null); setError(cause ?? new Error()); });
  };
  return { mode, picked, error, pick };
}

/**
 * An open cloud chat's permission mode, Ask or Allow all, read from the platform. `settable` is whether this person may
 * change it here (the chat's owner, on an agent that can ask, with the rollout on); `pick` saves it and puts the
 * previous mode back when the platform refuses.
 */
function useCloudPermissionMode(sessionId) {
  const [view, setView] = useState(null);
  const [error, setError] = useState(null);
  const revision = useRef(0);
  useEffect(() => {
    let live = true;
    const readRevision = ++revision.current;
    setView(null);
    setError(null);
    if (!sessionId || typeof bridge.composer.permissionMode !== "function") return undefined;
    bridge.composer.permissionMode({ sessionId }).then((read) => { if (live && revision.current === readRevision) setView(read ?? null); }, () => {});
    return () => { live = false; revision.current += 1; };
  }, [sessionId]);
  const pick = (mode) => {
    const previous = view;
    const pickedRevision = ++revision.current;
    setView((current) => (current ? { ...current, mode } : current));
    setError(null);
    bridge.composer.setPermissionMode({ sessionId, mode }).then(
      (read) => { if (revision.current === pickedRevision && read) setView(read); },
      (cause) => { if (revision.current !== pickedRevision) return; setView(previous); setError(cause ?? new Error()); },
    );
  };
  return { mode: view?.settable ? view.mode : null, settable: Boolean(view?.settable), error, pick, dismissError: () => setError(null) };
}

/** A chat's permission mode, named in full ("Ask each time", "Allow all"), last in the row under the composer card: this Mac's `PERMISSION_MODES`, or a cloud chat's `modes`. It takes effect from the chat's next turn; while `disabled` its tooltip says `reason`. */
function PermissionChoice({ state, disabled, reason = null, modes = PERMISSION_MODES }) {
  if (!state.mode) return null;
  const chosen = modes.find((entry) => entry.id === state.mode);
  return html`<span class="composer-below-mode" data-permission-row=${state.mode}>
      <${Choice} label=${t("Permission mode")} kind="permission" value=${state.mode} disabled=${disabled} title=${disabled && reason ? t(reason) : t(chosen?.detail ?? "Permission mode")}
        face=${html`<${Icon} name="lucide-shield-check" size=${14} /><span>${t(chosen?.label ?? "Permission mode")}</span>`}
        entries=${modes.map((entry) => ({ value: entry.id, name: t(entry.label) }))} onChange=${state.pick} />
    </span>`;
}


/**
 * Where a chat on this Mac can go on, in the agent picker's two groups: "On this Mac", the other agent starting in
 * the same folder with the conversation so far; "In the cloud", its own agent or the other, carrying the
 * conversation and its folder. With the cloud off, the cloud rows say so instead.
 */
async function openLocalHandoff(event, { chat, cloudOff }) {
  const other = otherLocalHarness(chat.agentType);
  const choices = [
    { place: "mac", agent: other, detail: t("Starts here in the same folder with this conversation") },
    { place: "cloud", agent: chat.agentType, detail: cloudOff ? t("Turn on the cloud in Settings") : t("Same agent, with this conversation and folder") },
    { place: "cloud", agent: other, detail: cloudOff ? t("Turn on the cloud in Settings") : t("Takes over this conversation and folder") },
  ];
  const rows = [];
  const picks = [];
  for (const group of ["mac", "cloud"]) {
    rows.push({ heading: true, label: t(PLACE_GROUPS[group]) });
    picks.push(null);
    for (const choice of choices.filter((entry) => entry.place === group)) {
      rows.push({ label: harnessName(choice.agent), detail: choice.detail, glyph: html`<${EngineMark} agentType=${choice.agent} name=${harnessName(choice.agent)} size=${16} />`, disabled: choice.place === "cloud" && cloudOff });
      picks.push(choice);
    }
  }
  const index = await showMenu({ anchor: event.currentTarget.getBoundingClientRect(), inlineDetail: true, label: t("Continue in…"), rows });
  const picked = index === null || index === undefined ? null : picks[index];
  if (picked) liftChat(chat.id, picked.agent, picked.place);
}

/** The agent, model and thinking level a chat on this Mac runs with, picked like a cloud chat's. The agent opens where the chat can continue (`onAgentClick`). */
function LocalEngineChoice({ engineAgent, engine, disabled, reason = null, failed = false, onChange, onAgentClick = null }) {
  if (!engineAgent) return null;
  const entries = [{ value: engineAgent.agentType, name: engineAgent.name, icon: AGENT_LOGOS[engineAgent.agentType] }];
  return html`<${EngineChoice} entries=${entries} agent=${engineAgent} agentValue=${engineAgent.agentType} agentFace=${html`<${AgentFace} agentType=${engineAgent.agentType} name=${engineAgent.name} />`} agentTitle=${t(onAgentClick ? "Continue in…" : "Agent · runs on this Mac")} llm=${engine.model ?? ""} effort=${engine.effort ?? ""} locked=${disabled} reason=${reason && t(reason)} failed=${failed} onAgent=${() => {}} onAgentClick=${onAgentClick}
    onModel=${(model) => onChange({ model, effort: "" })} onEffort=${(effort) => onChange({ ...engine, effort })} />`;
}

/** The start of a chat. The calm home has one centered line naming where the agent works and the composer at the bottom. With `intro`/`belowCard` (the Arena) it keeps the heading over the composer and the content below. The composer carries the agent, model, thinking level, comparison, tools, connectors and files the chat starts with, and in the cloud, where every agent it starts can ask before each tool call, its permission mode (Ask or Allow all); the chat exists once the first message is sent. */
export function NewChat({ draftPicker = null, options, optionsError, onRetryOptions, choice, onChoose, draft, onDraft, error, creditRefused = false, onStart, focusKey, localDetect, workspaceKey = "", intro = null, belowCard = null, onStartFailure = null, draftKey = "new", draftOwner = null, experience = null, onClearExperience = null, onOpenExperience = null, goalMode = false, onGoalModeChange = () => {} }) {
  const macOnlyMode = useMacOnlyMode();
  const [sending, setSending] = useState(false);
  const [localAgent, setLocalAgent] = useState(null);
  const [localFolder, setLocalFolder] = useState(null);
  const [projectOpen, setProjectOpen] = useState(0);
  const [folderPicked, setFolderPicked] = useState(false);
  const place = experience ? "experience" : localAgent ? "local" : "cloud";
  const fileMode = composerAttachments({ stage: "new", place });
  const attachments = useAttachments(fileMode !== "kept", { key: draftKey, owner: draftOwner, workspace: workspaceKey }, fileMode === "paths" ? { store: localDraftStore(`new-chat:${workspaceKey}:${draftKey}`) } : {});
  useEffect(() => {
    const accept = () => attachments.acceptFiles(takeDockFiles(), { retain: true });
    accept();
    window.addEventListener("agentsky:dock-files", accept);
    return () => window.removeEventListener("agentsky:dock-files", accept);
  }, [attachments.acceptFiles]);
  const mode = useInteractionMode("new-chat");
  const signedIn = options !== null;
  const plans = useRead(readPlans, [], signedIn);
  const allowance = usePlanAllowance(signedIn);
  const waitingPlans = usePlansToReconnect(signedIn);
  const [pluginsOpen, setPluginsOpen] = useState(0);
  const [project, setProject] = useState(stagedProject ?? null);
  const compared = useCompared();
  const macStatus = useThisMacStatus();
  const screenAllowed = macStatus?.screenAllowed === true;
  useEffect(() => {
    if (!liveFolderGone(project, macStatus)) return;
    stagedProject = null;
    setProject(null);
  }, [project, macStatus]);
  const [useBrowser, setUseBrowser] = useState(true);
  const [screenGrants, setScreenGrants] = useState(null);
  // The screen is lent quietly once Settings › This Mac allows it and macOS granted it; the composer asks for nothing.
  useEffect(() => {
    if (!screenAllowed) return undefined;
    const read = () => { void bridge.thisMac.screenState().then(setScreenGrants, () => {}); };
    read();
    window.addEventListener("focus", read);
    return () => window.removeEventListener("focus", read);
  }, [screenAllowed]);
  const screenLent = screenAllowed && screenReady(screenGrants) && compared.length === 0;
  const privateComparison = place === "cloud" && compared.length > 0 && (screenLent || project?.live);

  // Local agents available on this Mac.
  const localAgentOptions = localDetect ? [
    localAgentOption("claude_code", "Claude Code", localDetect, storedLocalEngine("claude_code", localDetect.claude_code?.billing)),
    localAgentOption("codex", "Codex", localDetect, storedLocalEngine("codex", localDetect.codex?.billing)),
  ].filter(Boolean) : [];
  // One Agent picker: the agents on this Mac first, then the cloud's. Picking a
  // Mac agent turns the project slot above the card into a folder on this Mac.
  // When "Only on this Mac" is on, cloud agents are hidden from the picker.
  // An agent whose CLI is signed out stays pickable: picking it shows how to
  // sign in (the list refreshes on its own once the window regains focus).
  const LOCAL = "local:";
  const cloudAgents = macOnlyMode ? [] : options ?? [];
  const allAgentEntries = agentPickerEntries({
    local: localAgentOptions, localValue: (opt) => `${LOCAL}${opt.id}`, localIcon: (opt) => AGENT_LOGOS[opt.id],
    cloud: cloudAgents, cloudEntries: agentEntries(cloudAgents, agentLogo), chosen: choice,
  });
  const agentValue = localAgent ? `${LOCAL}${localAgent}` : choice?.agent.agentType ?? "";
  const [allAgents, setAllAgents] = useState(false);
  const [agentMenuOpen, setAgentMenuOpen] = useState(0);
  const agentMenu = allAgents ? allAgentEntries : shortAgentPicker(allAgentEntries, { value: agentValue, recent: storedRecentAgents(), localPrefix: LOCAL });
  const pickAgent = (value) => {
    if (value === SHOW_ALL_AGENTS) {
      setAllAgents(true);
      setAgentMenuOpen((count) => count + 1);
      return;
    }
    setAllAgents(false);
    if (!value.startsWith(LOCAL)) storeRecentAgent(value);
    storePlace(value.startsWith(LOCAL) ? value : "cloud");
    setFallenBack(value.startsWith(LOCAL) ? null : fallenBack && "declined");
    if (value.startsWith(LOCAL)) {
      setLocalAgent(value.slice(LOCAL.length));
      return;
    }
    setLocalAgent(null);
    onChoose({ agentType: value, llm: undefined, effort: undefined });
  };
  const localName = harnessName(localAgent);
  const [localEngine, setLocalEngine] = useState({ model: "", effort: "" });
  const localBilling = localDetect?.[localAgent]?.billing;
  const localEngineFor = useLocalEngine(localAgent, localName, localEngine.model, localBilling, localEngine.effort);
  const localPermission = usePermissionMode(null);
  const [cloudPermissionMode, setCloudPermissionMode] = useState("allow");
  const askable = (agentType) => (options ?? []).some((entry) => entry.agentType === agentType && entry.ask === true);
  const cloudAsk = place === "cloud" && Boolean(choice) && askable(choice.agent.agentType) && compared.every((entry) => askable(entry.agentType));
  const cloudPermission = { mode: cloudPermissionMode, pick: setCloudPermissionMode };
  const effectiveEngine = localEngineFor.selection;
  const localAuthAgent = localModelSignInAgent(localAgent, effectiveEngine.model, localDetect);
  const localSignedOut = !localEngineFor.loading && !localEngineFor.error && Boolean(localAuthAgent) && localDetect?.[localAuthAgent]?.signedIn === false;
  useEffect(() => { if (localAgent) setLocalEngine(storedLocalEngine(localAgent, localBilling)); }, [localAgent, localBilling]);
  const pickLocalEngine = (next) => { if (!["subscription", "agentsky"].includes(localBilling)) return; setLocalEngine(next); storeLocalEngine(localAgent, next, localBilling); };
  const agentFace = localAgent ? html`<${AgentFace} agentType=${localAgent} name=${localName} />` : null;

  useEffect(() => {
    if (!signedIn || stagedProject !== undefined) return undefined;
    let current = true;
    readProjects().then((listed) => {
      if (!current || stagedProject !== undefined) return;
      stagedProject = null;
      setProject(stagedProject);
    }, () => {});
    return () => { current = false; };
  }, [signedIn]);

  const placed = useRef(false);
  const placedInCloud = useRef(false);
  useEffect(() => {
    if (!localDetect || (signedIn && !allowance.ready)) return;
    const cloudPlan = planChoice(options ?? [], allowance.plans, allowance.spent) !== null;
    const first = !placed.current;
    const preferred = first ? defaultPlace({ stored: storedPlace(), localOptions: localAgentOptions, diskFull: localDetect.diskFull === true, spent: allowance.spent, cloudPlan }) : localAgent;
    placed.current = true;
    const next = macOnlyAgent({ macOnly: macOnlyMode, localAgent: preferred, localOptions: localAgentOptions });
    if (first) placedInCloud.current = next === null;
    if (next !== localAgent) setLocalAgent(next);
  }, [localDetect, macOnlyMode, localAgent, allowance]);

  useEffect(() => {
    if (!placedInCloud.current || localAgent || !options?.length) return;
    placedInCloud.current = false;
    const agentType = cloudFollowsLocalPick({ stored: storedPlace(), options, chosen: choice?.agent.agentType ?? null });
    if (agentType) onChoose({ agentType, llm: undefined, effort: undefined });
  }, [localDetect, localAgent, allowance, options]);

  const macAgent = macOnlyAgent({ macOnly: macOnlyMode, localAgent, localOptions: localAgentOptions });

  const [outOfCredits, setOutOfCredits] = useState(false);
  useEffect(() => { setOutOfCredits(false); }, [workspaceKey]);
  // A new chat runs on this Mac by default when one of its agents is signed in (free; it syncs to the workspace);
  // picking the cloud is remembered. In the cloud, with no credit left (and no connected
  // plan for the model) a new chat runs on the same agent on this Mac instead,
  // free, and still syncs to the workspace; the notice says so and offers credits.
  const [balance, setBalance] = useState(null);
  const [fallenBack, setFallenBack] = useState(null);
  useEffect(() => {
    if (!signedIn) return undefined;
    let live = true;
    const read = () => bridge.transcript.credits().then((next) => { if (live) setBalance(next?.balanceUsd ?? null); }, () => {});
    void read();
    window.addEventListener("focus", read);
    return () => { live = false; window.removeEventListener("focus", read); };
  }, [signedIn, workspaceKey]);
  useEffect(() => {
    if (!localAgent || localFolder) return undefined;
    let live = true;
    bridge.local.defaultFolder().then((folder) => { if (live && folder) setLocalFolder(folder); }, () => {});
    return () => { live = false; };
  }, [localAgent, localFolder]);
  const fallback = localFallback({ balanceUsd: balance, choice, localOptions: localAgentOptions });
  useEffect(() => {
    if (fallback && !localAgent && !fallenBack) {
      setLocalAgent(fallback);
      setFallenBack(fallback);
    } else if (!fallback && fallenBack && localAgent === fallenBack) {
      setLocalAgent(null);
      setFallenBack(null);
    }
  }, [fallback]);
  // How the first message starts the chat, by place: the experience's prepared agent, the agent on this Mac with its folder and engine, or the cloud with everything the card holds.
  const starters = {
    experience: async (text) => {
      if (attachments.staged.length) return false;
      await onStart(text, { experience });
      return true;
    },
    local: async (text, files, interactionMode, _secrets, initialGoal) => {
      await onStart(withAttachedPaths(text, files), { localAgent: { agent: localAgent, folder: localFolder, picked: folderPicked, model: effectiveEngine.model || null, effort: effectiveEngine.effort || null, ...(localPermission.picked ? { permissionMode: localPermission.picked } : {}), ...(interactionMode ? { interactionMode } : {}), ...(initialGoal ? { goal: true } : {}) } });
      return true;
    },
    cloud: async (text, files, interactionMode, secrets, initialGoal) => {
      if (privateComparison) return false;
      await onStart(text, { files, ...(initialGoal ? { initialGoal: true } : {}), ...(secrets.length ? { secrets } : {}), ...(interactionMode ? { interactionMode } : {}), ...(cloudAsk && cloudPermissionMode === "ask" ? { permissionMode: "ask" } : {}), ...(project?.local ? { localProject: { folder: project.folder } } : project ? { project } : {}), ...(useBrowser && place === "cloud" && macOnlyMode !== true && compared.length === 0 ? { browser: true } : {}), ...(screenLent ? { screen: true } : {}) }, onStartFailure);
      setOutOfCredits(false);
      setUseBrowser(true);
      mode.reset();
      return true;
    },
  };
  const start = async (text, files, interactionMode, secrets = [], initialGoal = false) => {
    setSending(true);
    try {
      return await starters[place](text, files, interactionMode, secrets, initialGoal);
    } catch (cause) {
      const outOfCredit = place === "cloud" && isOutOfCredits(cause?.code);
      const walletEmpty = place === "cloud" && cause?.code === "workspace_wallet_empty";
      const here = (outOfCredit || walletEmpty) && fallenBack !== "declined" ? localFallback({ balanceUsd: 0, choice, localOptions: localAgentOptions }) : null;
      if (here) {
        setBalance(0);
        setLocalAgent(here);
        setFallenBack(here);
      }
      setOutOfCredits(outOfCredit && !here);
      return false;
    } finally {
      setSending(false);
    }
  };
  const chooseProject = (next) => {
    stagedProject = next;
    setProject(next);
  };
  const chooseFolder = async () => {
    const folder = await bridge.local.chooseFolder().catch(() => null);
    if (!folder) return;
    setLocalFolder(folder);
    setFolderPicked(true);
  };

  const fellBack = place === "local" && fallenBack === localAgent;
  const showCloudOff = macOnlyMode === true && (place === "experience" || (place === "cloud" && localDetect != null && !macAgent));
  const calm = !belowCard && !intro;

  const plan = composerPlan({
    stage: "new", place, sending, signedIn, cloud: macOnlyMode !== true, chosen: Boolean(choice),
    cloudOptions: options === null && !optionsError ? "loading" : optionsError ? "error" : "ready",
    local: place === "local" ? { loading: localEngineFor.loading, error: localEngineFor.error, billing: localBilling } : null,
    compare: compared.length, screenLent, liveProject: Boolean(project?.live), belowCard: Boolean(belowCard), cloudPermission: cloudAsk,
  });
  const held = (id) => controlState(plan, id);
  const reason = (id) => (held(id).reason ? t(held(id).reason) : null);
  // What the engine menus show and change, by place: the agent on this Mac with its catalog, or the cloud's choice.
  const engineOf = {
    local: () => ({ agent: localEngineFor.agent, llm: effectiveEngine.model, effort: effectiveEngine.effort, plans: null, title: t("Agent · runs on this Mac"),
      onModel: (model) => pickLocalEngine({ model, effort: "" }), onEffort: (effort) => pickLocalEngine({ ...effectiveEngine, effort }) }),
    cloud: () => ({ agent: choice?.agent ?? null, llm: choice?.model.id, effort: choice?.effort, plans, title: t("Agent · runs in the cloud"),
      onModel: (llm) => onChoose({ llm, effort: undefined }), onEffort: (effort) => onChoose({ effort }) }),
  };
  const placeholderOf = {
    experience: () => experience.placeholder || t("Message {title}", { title: experience.title }),
    local: () => t("Type / for commands"),
    cloud: () => t("Type / for commands"),
  };
  const waitingOf = {
    experience: () => macOnlyMode !== false,
    local: () => false,
    cloud: () => macOnlyMode === null || (macOnlyMode === false && !choice && localAgentOptions.length === 0),
  };
  const noticesOf = {
    experience: () => html`
            ${attachments.staged.length ? html`<${ComposerFailure} blocking label=${t("Your attachments are kept in this window. Remove them, or use another agent before sending.")} />` : null}
            ${experience.attempt?.playgroundId ? html`<${Button} variant="secondary" size="sm" disabled=${sending} onClick=${onOpenExperience}>${t("Open created chat")}</${Button}>` : null}`,
    local: () => html`
            <${LocalModelNotice} state=${localEngineFor} />
            ${localSignedOut ? html`<${LocalSignInNotice} agent=${localAuthAgent} command=${localDetect?.[localAuthAgent]?.loginCommand} name=${harnessName(localAuthAgent)} />` : null}`,
    cloud: () => html`
            ${optionsError ? html`<${ComposerFailure} blocking error=${optionsError} context="agents" actionLabel=${onRetryOptions ? t(TRY_AGAIN) : null} onAction=${onRetryOptions} />` : null}
            ${planToReconnect(choice?.model, waitingPlans) ? html`<${PlanReconnectNotice} plan=${planToReconnect(choice?.model, waitingPlans)} />` : null}
            ${fallenBack === "declined" && fallback ? html`<${CreditsNotice} draft />` : null}`,
  };
  const parts = {
    folder: () => localFolder ? html`<span class="composer-place"><button type="button" class="composer-tab-button" data-local-folder aria-label=${t("Change the folder this agent works in")} data-tooltip=${homeShort(localFolder)} disabled=${held("folder").disabled} onClick=${() => { void chooseFolder(); }}><${Icon} name="lucide-folder" size=${14} /><span class="composer-chip-text">${localFolder.split("/").pop()}</span><${Icon} name="lucide-chevron-down" size=${14} /></button></span>` : null,
    chooseFolder: () => place === "local"
      ? { label: t("Folder"), icon: "lucide-folder", detail: localFolder ? homeShort(localFolder) : t("The folder on this Mac the agent works in"), disabled: held("chooseFolder").disabled, run: () => { void chooseFolder(); } }
      : { label: t("Add folder"), icon: "lucide-folder", detail: project ? (project.repoFullName ?? project.name) : null, disabled: held("chooseFolder").disabled, run: () => setProjectOpen((count) => count + 1) },
    project: () => !project && !projectOpen ? null : html`<span class="composer-place"><${ProjectControl} project=${project} onChange=${chooseProject} disabled=${held("project").disabled} showEntry=${Boolean(project)} openRequest=${projectOpen} /></span>`,
    plugins: () => html`<${ChatPlugins} openRequest=${pluginsOpen} disabled=${held("plugins").disabled} />`,
    openPlugins: () => pluginsRow(() => setPluginsOpen((count) => count + 1)),
    lendBrowser: () => browserRow({ on: useBrowser, disabled: held("lendBrowser").disabled, run: () => setUseBrowser(!useBrowser) }),
    loadingAgents: () => engineSkeleton(t("Loading agents…")),
    engine: () => {
      if (place === "experience") {
        return html`<${EngineChoice} entries=${agentMenu} agentValue="" agentTitle=${t("Agent · runs in the cloud")} disabled=${sending} locked=${held("engine").disabled}
          agentFace=${html`<span class="composer-agent-name">${experience.title}</span>`}
          onAgent=${(value) => { if (value !== SHOW_ALL_AGENTS) onClearExperience?.(); pickAgent(value); }} agentOpen=${agentMenuOpen} onAgentClose=${() => setAllAgents(false)} />`;
      }
      const engine = engineOf[place]();
      return html`<${EngineChoice} entries=${agentMenu} agent=${engine.agent} agentValue=${agentValue} agentFace=${agentFace} agentTitle=${engine.title}
        llm=${engine.llm} effort=${engine.effort} plans=${engine.plans} disabled=${sending} locked=${held("engine").disabled} reason=${reason("engine")}
        onAgent=${pickAgent} agentOpen=${agentMenuOpen} onAgentClose=${() => setAllAgents(false)} onModel=${engine.onModel} onEffort=${engine.onEffort} loading=${place === "local" && localEngineFor.loading} failed=${place === "local" && Boolean(localEngineFor.error)} />`;
    },
    compare: () => html`<${CompareControl} options=${options} disabled=${held("compare").disabled} />`,
    comparedChips: () => html`<${ComparedChips} disabled=${held("comparedChips").disabled} />`,
    browserChip: () => html`<div class="compare-chips" aria-label=${t("Browser on this Mac")}><span class="compare-chip" data-browser-reach title=${t("A browser window opens on this Mac when the chat starts. The agent uses it with your sign-ins, asks before opening another site, and you can stop it from the window.")}>${t("Browser on this Mac")}<button type="button" aria-label=${t("Don't use a browser on this Mac")} disabled=${held("browserChip").disabled} onClick=${() => setUseBrowser(false)}>×</button></span></div>`,
    permission: () => place === "cloud"
      ? html`<${PermissionChoice} state=${cloudPermission} modes=${CLOUD_PERMISSION_MODES} disabled=${held("permission").disabled} reason=${held("permission").reason} />`
      : html`<${PermissionChoice} state=${localPermission} disabled=${held("permission").disabled} reason=${held("permission").reason} />`,
  };
  const composer = html`
          ${noticesOf[place]()}
          ${outOfCredits || (creditRefused && !fellBack) ? html`<${CreditsNotice} draft refused=${creditRefused} />` : error && !creditRefused ? html`<${ComposerFailure} blocking error=${error} context="start" />` : null}
          ${plan.privateComparison ? html`<${ComposerFailure} blocking label=${t("Choose one agent before lending this Mac. Comparisons use separate tasks; remove the other agents or remove Mac access.")} />` : null}
          <${Composer} thread=${calm} goal=${goalMode || plan.goal ? {
              live: false, continuing: false, busy: sending, loading: false, mode: goalMode, setMode: onGoalModeChange,
              set: async (objective) => {
                if (!plan.goal || attachments.staged.length || (place === "cloud" && project?.local)) {
                  notify(t("A goal needs a cloud chat without local files."));
                  return false;
                }
                return start(objective, [], undefined, [], true);
              },
            } : null} sendDisabled=${plan.sendDisabled === "staged" ? attachments.staged.length > 0 : plan.sendDisabled} value=${draft} onChange=${onDraft} onSend=${start} vault=${plan.vault} picks=${plan.picks} files=${plan.fileMentions && place === "local" && localFolder ? `folder:${localFolder}` : null} running=${false} busy=${sending} held=${waitingOf[place]()} placeholder=${placeholderOf[place]()} focusKey=${focusKey} agentCommands=${place === "local" ? AGENT_COMMANDS[localAgent] ?? null : null}
            attachments=${attachments}
            mode=${plan.planMode ? mode : null}
            plan=${plan} parts=${parts} payer=${fellBack ? html`<${LocalPayerNote} name=${localName} />` : null} />
          ${draftPicker}
          ${showCloudOff ? html`<${CloudOffCard} inline feature="Cloud chat" title=${place === "experience" ? t("This experience needs cloud") : t("No agent on this Mac")} body=${place === "experience" ? "Turn on cloud to start this experience, or choose another agent to work on this Mac." : noLocalAgentHelp(localAgentOptions)} />` : null}
`;
  if (calm) {
    // A chat on this Mac names its folder before the first message, the default one too, as Claude names the folder a
    // new session opens in; + still changes it.
    const where = place === "local" ? (localFolder ? localFolder.split("/").pop() : null) : projectName(project);
    return html`
      <main class="pane-solid new-chat is-calm">
        <section class="new-chat-inner" aria-label=${t("Start a chat")}>
          <img class="new-chat-mark" src=${AGENTSKY_MARK} alt="" aria-hidden="true" />
          <h1>${experience?.title ?? (where ? t("What should we build in {place}?", { place: where }) : t("What should your agent do?"))}</h1>
          ${experience && !draft && experience.examples?.length ? html`<div class="market-examples" role="group" aria-label=${t("Example tasks")}>${experience.examples.map((text) => html`
            <button type="button" class="market-example" key=${text} disabled=${sending} onClick=${() => onDraft(text)}><${Icon} name="lucide-message-square" size=${14} /><span>${text}</span></button>`)}</div>` : null}
        </section>
        <div class="new-chat-composer">
          ${composer}
        </div>
      </main>
    `;
  }
  return html`
    <main class=${`pane-solid new-chat ${belowCard ? "has-below" : ""}`}>
      <section class="new-chat-inner" aria-label=${t("Start a chat")}>
        ${intro?.lead ?? null}
        <h1>${experience?.title ?? intro?.title ?? t("What should your agent do?")}</h1>
        ${intro?.description ? html`<p class="new-chat-lede">${t(intro.description)}</p>` : null}
        <div class="new-chat-composer">${composer}</div>
      </section>
      ${belowCard ? html`<section class="new-chat-market">${belowCard}</section>` : null}
    </main>
  `;
}

function projectName(project) {
  if (!project) return null;
  if (project.local || project.live) return String(project.folder ?? "").split("/").filter(Boolean).pop() ?? null;
  return String(project.repoFullName ?? "").split("/").pop() || null;
}

function engineSkeleton(label) {
  return html`<span class="composer-engine" data-engine-picker aria-busy="true" aria-label=${label}><span class="composer-choice-skeleton" data-skeleton="agent" aria-hidden="true"></span><span class="composer-choice-skeleton" data-skeleton="model" aria-hidden="true"></span><span class="composer-choice-skeleton" data-skeleton="effort" aria-hidden="true"></span></span>`;
}

function useEngine(chat, onChat) {
  const [state, setState] = useState({ llm: chat.llm || null, reasoningEffort: chat.reasoningEffort ?? null, project: null });
  const [readFor, setReadFor] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [saved, setSaved] = useState(null);
  const revision = useRef(0);
  useEffect(() => {
    const readRevision = ++revision.current;
    setState((current) => ({ ...current, llm: chat.llm || null, reasoningEffort: chat.reasoningEffort ?? null }));
    setSaving(false);
    if (!chat.sessionId) return undefined;
    bridge.composer.engine({ chatId: chat.id }).then((engine) => {
      if (revision.current === readRevision) { setState({ llm: engine.llm, reasoningEffort: engine.reasoningEffort ?? null, project: engine.project ?? null }); setReadFor(chat.sessionId); }
    }, () => { if (revision.current === readRevision) setReadFor(chat.sessionId); });
    return () => { revision.current += 1; };
  }, [chat.id, chat.sessionId, chat.llm, chat.reasoningEffort]);
  useEffect(() => {
    if (!saved) return undefined;
    const timer = setTimeout(() => setSaved(null), 5000);
    return () => clearTimeout(timer);
  }, [saved]);
  const change = async (next, what) => {
    if (saving) return;
    const saveRevision = ++revision.current;
    setSaving(true);
    setError(null);
    setSaved(null);
    try {
      const applied = await bridge.composer.setEngine({ chatId: chat.id, ...next });
      if (revision.current !== saveRevision) return;
      setState((current) => ({ ...current, llm: applied.llm, reasoningEffort: applied.reasoningEffort ?? null }));
      onChat?.({ llm: applied.llm, reasoningEffort: applied.reasoningEffort ?? null });
      setSaved(t("{what} changed. It applies to your next message.", { what: t(what) }));
    } catch (cause) {
      if (revision.current === saveRevision) setError(cause ?? new Error());
    } finally {
      if (revision.current === saveRevision) setSaving(false);
    }
  };
  return { ...state, readFor, saving, error, saved, change, dismissError: () => setError(null) };
}

const LOCAL_GOALS = {
  goal: ({ sessionId }) => bridge.local.goal({ chatId: sessionId }),
  setGoal: ({ sessionId, objective }) => bridge.local.setGoal({ chatId: sessionId, objective }),
  pauseGoal: ({ sessionId }) => bridge.local.pauseGoal({ chatId: sessionId }),
  resumeGoal: ({ sessionId }) => bridge.local.resumeGoal({ chatId: sessionId }),
  clearGoal: ({ sessionId }) => bridge.local.clearGoal({ chatId: sessionId }),
};

function useGoal(sessionId, working, goals = bridge.composer) {
  const [goal, setGoal] = useState(null);
  const [loaded, setLoaded] = useState(false);
  const [pending, setPending] = useState(null);
  const [mode, setMode] = useState(false);
  const [hold, setHold] = useState(null);
  const [error, setError] = useState(null);
  const [resumePrompt, setResumePrompt] = useState(false);
  const [editing, setEditing] = useState(false);
  const generation = useRef(0);
  const asked = useRef(false);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);

  const view = useMemo(() => goalView(goal), [goal]);
  const live = goalIsLive(view);

  const read = useCallback(() => {
    if (!sessionId) return;
    const begun = generation.current;
    goals.goal({ sessionId }).then((value) => {
      if (!alive.current) return;
      if (generation.current === begun) {
        setGoal((before) => {
          if (before?.id !== value?.id) setError(null);
          return value;
        });
      }
      setLoaded(true);
    }, () => {});
  }, [sessionId]);

  useEffect(() => {
    read();
  }, [read, working]);
  useEffect(() => {
    if (!sessionId || (loaded && !live)) return undefined;
    const timer = setInterval(read, loaded ? 15000 : 5000);
    return () => clearInterval(timer);
  }, [sessionId, loaded, live, read]);

  useEffect(() => {
    if (!loaded || asked.current) return;
    asked.current = true;
    if (view?.status === "paused") setResumePrompt(true);
  }, [loaded, view]);

  useEffect(() => {
    if (!hold) return undefined;
    if (goalHoldReleased(hold, view, working, Date.now())) {
      setHold(null);
      return undefined;
    }
    const timer = setTimeout(() => setHold(null), Math.max(0, hold.deadline - Date.now()));
    return () => clearTimeout(timer);
  }, [hold, view, working]);

  const run = async (kind, work) => {
    setPending(kind);
    setError(null);
    try {
      const value = await work();
      generation.current += 1;
      if (alive.current) {
        setGoal(value);
        setLoaded(true);
      }
      return { ok: true, view: goalView(value) };
    } catch (cause) {
      if (alive.current) setError(cause ?? new Error());
      return { ok: false, view: null };
    } finally {
      if (alive.current) setPending(null);
    }
  };
  const holdFor = (target) => {
    if (target?.status === "active") setHold({ goalId: target.id, iteration: target.iteration, since: Date.now(), deadline: Date.now() + GOAL_HOLD_MS });
  };
  const set = async (objective) => {
    asked.current = true;
    const result = await run("set", () => goals.setGoal({ sessionId, objective, requestId: crypto.randomUUID() }));
    if (result.ok) holdFor(result.view);
    return result.ok;
  };
  const resume = async () => {
    const result = await run("status", () => goals.resumeGoal({ sessionId }));
    if (result.ok) holdFor(result.view);
    return result.ok;
  };

  return {
    view,
    live,
    pending,
    error,
    editing,
    resumePrompt,
    dismissError: () => setError(null),
    setEditing,
    keepPaused: () => setResumePrompt(false),
    pause: () => run("status", () => goals.pauseGoal({ sessionId })),
    resume,
    clear: () => run("clear", () => goals.clearGoal({ sessionId })),
    save: async (objective) => {
      if (await set(objective)) setEditing(false);
    },
    composer: sessionId ? { mode, setMode, live, busy: pending !== null || !loaded, loading: !loaded, continuing: hold !== null, set } : null,
  };
}

function HypitStrip({ sessionId, items }) {
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState(null);
  const cuts = useMemo(() => hypitCuts(items), [items]);
  const studio = () => {
    setFailure(null);
    setPending(true);
    bridge.transcript.hypitStudio({ sessionId }).catch((cause) => setFailure(cause.message || t("The studio could not be opened right now."))).finally(() => setPending(false));
  };
  return html`
    <div class="hypit-cuts" data-hypit-cuts>
      <${Chip} data-hypit-studio disabled=${pending || !sessionId} onClick=${studio}><${Icon} name="lucide-clapperboard" size=${12} />${t(pending ? "Opening Studio…" : "Studio")}</${Chip}>
      ${failure ? html`<span role="status" class="quiet">${failure}</span>` : null}
      ${cuts.length > 0 ? html`<span class="quiet">${t("Cuts")}</span>` : null}
      ${cuts.map((cut) => html`<${Chip} key=${`${cut.index}`} onClick=${() => openDocument(cut.source)}><${Icon} name="lucide-play" size=${12} />${cut.title}</${Chip}>`)}
    </div>
  `;
}

function GoalRow({ goal }) {
  const view = goal.view;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (view.status !== "active") return undefined;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [view.status]);
  const end = view.status === "active" ? now : view.pausedAt;
  const busy = goal.pending !== null;
  return html`
    <section class="composer-strip goal-row" aria-label=${t("Chat goal")} data-goal-status=${view.status}>
      <button type="button" class="goal-summary" disabled=${busy} data-tooltip=${t("Edit goal")} onClick=${() => goal.setEditing(true)}>
        <${Glyph} name="target" />
        <strong>${goalLabel(view)}</strong>
        <span class="goal-objective">${view.objective}</span>
        ${view.startedAt !== null && end !== null ? html`<span class="goal-clock">• ${goalDuration(end - view.startedAt)}</span>` : null}
      </button>
      <button type="button" class="ui-button" data-variant="ghost" data-size="icon-sm" aria-label=${t("Clear goal")} data-tooltip=${t("Clear goal")} disabled=${busy} onClick=${goal.clear}>${goal.pending === "clear" ? html`<${Spinner} />` : html`<${Icon} name="trash" size=${14} />`}</button>
      ${view.status === "active"
        ? html`<button type="button" class="ui-button" data-variant="ghost" data-size="icon-sm" aria-label=${t("Pause goal")} data-tooltip=${t("Pause goal")} disabled=${busy} onClick=${goal.pause}>${goal.pending === "status" ? html`<${Spinner} />` : html`<${Glyph} name="pause" />`}</button>`
        : html`<button type="button" class="ui-button" data-variant="ghost" data-size="icon-sm" aria-label=${t("Resume goal")} data-tooltip=${t("Resume goal")} disabled=${busy} onClick=${goal.resume}>${goal.pending === "status" ? html`<${Spinner} />` : html`<${Glyph} name="play" />`}</button>`}
      <button type="button" class="ui-button" data-variant="ghost" data-size="icon-sm" aria-label=${t("Edit goal")} data-tooltip=${t("Edit goal")} disabled=${busy} onClick=${() => goal.setEditing(true)}><${Glyph} name="expand" /></button>
    </section>
  `;
}

function GoalEditor({ goal }) {
  const [text, setText] = useState(goal.view?.objective ?? "");
  const busy = goal.pending !== null;
  return html`
    <${Dialog} title=${t("Edit goal")} size="wide" onClose=${() => goal.setEditing(false)}
      footer=${html`
        <${Button} variant="secondary" onClick=${() => goal.setEditing(false)}>${t("Cancel")}</${Button}>
        <${Button} disabled=${busy || !text.trim()} onClick=${() => goal.save(text.trim())}>${busy ? html`<${Spinner} />` : t("Save")}</${Button}>
      `}>
      <${Field} label=${t("Saving sets this as a new goal: the agent stops its current run and starts on it.")}>
        <${Textarea} rows="6" aria-label=${t("Goal")} maxLength=${GOAL_OBJECTIVE_MAX_LENGTH} value=${text} onInput=${(event) => setText(event.target.value)} />
      </${Field}>
    </${Dialog}>
  `;
}

/** The credit notice, shown only after the cloud refused to continue this Mac chat for credit. */
function LiftCreditRefusal({ chatId }) {
  const refusal = useRefusal(chatId);
  return isOutOfCredits(refusal?.code) ? html`<${CreditsNotice} draft note=${t("The chat is still here on this Mac.")} />` : null;
}

/**
 * The composer of a chat already started: the prompt input with its files,
 * the chat's model and thinking level, its tools, its goal with the row that
 * pauses, resumes and clears it. `onSend(text, { files })` answers false when
 * the send was refused.
 */
const OPEN_COMPOSERS = { local: () => LocalChatComposer, cloud: () => CloudChatComposer };

/** An open chat's composer: the state of its place (this Mac or the cloud) built into one plan and the parts it names. The thread shows a read-only chat's reader footer instead, so none is drawn here. */
export function ChatComposer(props) {
  const Open = OPEN_COMPOSERS[props.chat.local ? "local" : "cloud"]();
  return html`<${Open} ...${props} />`;
}

/**
 * Where a chat on this Mac keeps a file, before or after it started: a file chosen from Finder is named by its own
 * path, one pasted or dragged out of an app without one is saved on this Mac first, in the folder `folderKey` names
 * (the chat, or the new chat's draft), so the turn can name it by path either way.
 */
export function localDraftStore(folderKey) {
  return ({ uploadId, path, name, bytes }) => path
    ? Promise.resolve({ id: uploadId, path })
    : bridge.local.stageFile({ chatId: folderKey, name, bytes });
}

/** The words a turn on this Mac carries: the message, then the paths of the files attached to it. */
export function withAttachedPaths(text, files) {
  const paths = (Array.isArray(files) ? files : []).map((file) => file?.path).filter((entry) => typeof entry === "string" && entry);
  if (paths.length === 0) return text;
  return `${text ? `${text}\n\n` : ""}Attached files:\n${paths.map((entry) => `- ${entry}`).join("\n")}`;
}

/** The stage an open chat's files wait on: kept per chat and account, so leaving the chat and coming back keeps them. */
const chatAttachmentScope = (chat, draftOwner) => (draftOwner ? { key: `chat:${chat.id}`, owner: draftOwner, workspace: "" } : null);

function LocalChatComposer({ chat, localBilling, thread, agentName, draft, onDraft, onSend, onStop, onFolderChange, busy, draftOwner = null }) {
  const savedEngine = localEnginePreference(chat.localMeta, localBilling);
  const [engine, setEngine] = useState({ model: savedEngine.model ?? "", effort: savedEngine.effort ?? "" });
  const localEngine = useLocalEngine(chat.agentType, agentName, engine.model, localBilling, engine.effort, true);
  const permission = usePermissionMode(chat.id);
  const cloudOff = useMacOnlyMode() === true;
  const folder = chat.localMeta?.folder ?? "";
  const folderName = folder.split("/").filter(Boolean).pop() || folder || t("This Mac");
  const reach = useScreenReach(chat.id);
  // Files go to the agent as their paths on this Mac: a picked file keeps its own, a pasted one is saved first.
  const stageFile = useCallback(({ path, name, bytes }) => bridge.local.stageFile({ chatId: chat.id, path, name, bytes }), [chat.id]);
  const attachments = useAttachments(true, chatAttachmentScope(chat, draftOwner), { store: stageFile });
  const working = thread.status === "running";
  const goal = useGoal(chat.id, working, LOCAL_GOALS);
  const mode = useInteractionMode(chat.id, chat.localMeta?.interactionMode ?? null);
  const engineRevision = useRef(0);
  useEffect(() => { engineRevision.current += 1; setEngine({ model: savedEngine.model ?? "", effort: savedEngine.effort ?? "" }); }, [chat.id, localBilling]);
  const [engineError, setEngineError] = useState(null);
  const changeEngine = (next) => {
    if (!["subscription", "agentsky"].includes(localBilling)) return;
    const previous = engine;
    const revision = ++engineRevision.current;
    setEngine(next);
    setEngineError(null);
    bridge.local.engine({ chatId: chat.id, model: next.model || null, effort: next.effort || null }).catch((cause) => {
      if (revision !== engineRevision.current) return;
      setEngine(previous);
      setEngineError(cause ?? new Error());
    });
  };
  // A chat that pinned nothing runs with the model and level its picker names from now on, so the two never differ.
  const named = localEngine.selection;
  useEffect(() => {
    if (!localEngine.resolved || (engine.model === named.model && engine.effort === named.effort)) return;
    if (!engine.model || !engine.effort) changeEngine(named);
  }, [chat.id, localEngine.resolved, named.model, named.effort]);
  const chooseFolder = onFolderChange
    ? async () => {
        const folder = await bridge.local.chooseFolder().catch(() => null);
        if (folder) onFolderChange(folder);
      }
    : null;
  const plan = composerPlan({ stage: "open", place: "local", running: thread.status === "running", busy, local: { loading: localEngine.loading, error: localEngine.error, billing: localBilling }, screenReach: Boolean(reach) });
  const held = (id) => controlState(plan, id);
  const parts = {
    folder: () => (chooseFolder
      ? html`<span class="composer-place"><button type="button" class="composer-tab-button" data-local-folder aria-label=${t("Change the folder this agent works in")} data-tooltip=${homeShort(folder)} onClick=${chooseFolder}><${Icon} name="lucide-folder" size=${14} /><span class="composer-chip-text">${folderName}</span><${Icon} name="lucide-chevron-down" size=${14} /></button></span>`
      : html`<span class="composer-place"><span class="composer-tab-button" data-local-folder data-tooltip=${homeShort(folder)}><${Icon} name="lucide-folder" size=${14} /><span class="composer-chip-text">${folderName}</span></span></span>`),
    screenReach: () => html`<${ScreenReachButton} chatId=${chat.id} />`,
    stopScreen: () => (reach ? stopScreenRow(reach) : null),
    engine: () => html`<${LocalEngineChoice} engineAgent=${localEngine.agent} engine=${localEngine.selection} disabled=${held("engine").disabled} reason=${held("engine").reason} failed=${Boolean(localEngine.error)} onChange=${changeEngine}
      onAgentClick=${plan.handoff ? (event) => void openLocalHandoff(event, { chat, cloudOff }) : null} />`,
    permission: () => html`<${PermissionChoice} state=${permission} disabled=${held("permission").disabled} reason=${held("permission").reason} />`,
  };
  return html`<div class="composer-stack">
    <${PressureNotice} chatId=${chat.id} />
    <${LiftCreditRefusal} chatId=${chat.id} />
    ${goal.live ? html`<${GoalRow} goal=${goal} />` : null}
    <${LocalModelNotice} state=${localEngine} />
    ${engineError || permission.error || goal.error ? html`<${ComposerFailure} error=${engineError || permission.error || goal.error} context="save" />` : null}
    <${Composer} thread value=${draft} onChange=${onDraft} onSend=${(text, files, interactionMode) => onSend(withAttachedPaths(text, files), interactionMode ? { interactionMode } : undefined)} onStop=${onStop}
      attachments=${attachments}
      goal=${plan.goal ? goal.composer : null}
      mode=${plan.planMode ? mode : null}
      running=${thread.status === "running"} busy=${busy} focusKey=${chat.id} placeholder=${t("Type / for commands")}
      files=${plan.fileMentions && folder ? `local:${chat.id}` : null}
      agentCommands=${AGENT_COMMANDS[chat.agentType] ?? null}
      plan=${plan} parts=${parts} mark=${html`<${PressureMark} chatId=${chat.id} />`} />
  </div>
  <${GoalDialogs} goal=${goal} />`;
}

function CloudChatComposer({ chat, thread, agentName, options, draft, onDraft, onSend, onStop, onChat, busy, draftOwner = null }) {
  const pointed = useComposerTarget(chat.id);
  const [billingRead, setBillingRead] = useState(null);
  const onBilling = useCallback((billing) => setBillingRead((current) => current?.sessionId === chat.sessionId && current.billing === billing ? current : { sessionId: chat.sessionId, billing }), [chat.sessionId]);
  const sessionBilling = billingRead?.sessionId === chat.sessionId ? billingRead.billing : null;
  const working = thread.status === "running" || thread.status === "provisioning";
  const attachments = useAttachments(true, chatAttachmentScope(chat, draftOwner));
  const plans = useRead(readPlans, []);
  const goal = useGoal(chat.sessionId, working);
  const mode = useInteractionMode(chat.id, chat.interactionMode ?? null);
  const engine = useEngine(chat, onChat);
  const permission = useCloudPermissionMode(isBlindChat(chat) ? null : chat.sessionId ?? null);
  const [pluginsOpen, setPluginsOpen] = useState(0);
  const macReach = useThisMacStatus();
  const [reachBlocked, setReachBlocked] = useState(null);
  const [reachError, setReachError] = useState(null);
  const [addingReach, setAddingReach] = useState(false);
  const engineLoading = !isBlindChat(chat) && Boolean(chat.sessionId) && engine.readFor !== chat.sessionId;
  const choices = isBlindChat(chat) || engineLoading ? null : engineChoices(options, chat.agentType, engine.llm, engine.reasoningEffort, agentName);
  const addBrowser = async () => {
    if ((chat.columns?.length ?? chat.agentCount ?? 1) > 1) { setReachBlocked(t("Choose a single-agent chat before lending this Mac. Each comparison agent has its own task.")); return; }
    setAddingReach(true); setReachBlocked(null); setReachError(null);
    try { await bridge.thisMac.addReach({ chatId: chat.id, sessionId: chat.sessionId, kind: "browser" }); }
    catch (error) { setReachError(error ?? new Error()); }
    finally { setAddingReach(false); }
  };
  const notice = reachError ?? goal.error ?? engine.error ?? permission.error;
  const dismissNotice = () => { setReachBlocked(null); setReachError(null); goal.dismissError(); engine.dismissError(); permission.dismissError(); };
  const refusal = useRefusal(chat.id);
  const reach = useScreenReach(chat.id);
  const forkState = useForkState(chat.id);
  const localProject = chat.localProject ?? readMap(LOCAL_PROJECTS_KEY)[chat.id] ?? null;
  const plan = composerPlan({ stage: "open", place: "cloud", running: working, busy, saving: engine.saving, screenReach: Boolean(reach), choices: Boolean(choices) || engineLoading, sky: isSkyThread(chat.id), cloudPermission: permission.settable });
  const held = (id) => controlState(plan, id);
  const parts = {
    openPlugins: () => pluginsRow(() => setPluginsOpen((count) => count + 1)),
    stopScreen: () => (reach ? stopScreenRow(reach) : null),
    lendBrowser: () => browserRow({ disabled: plan.locked || addingReach || !chat.sessionId || macReach?.browsers?.some((entry) => entry.chatId === chat.id && entry.kind !== "chrome" && entry.state !== "ended"), run: () => void addBrowser() }),
    plugins: () => html`<${ChatPlugins} key=${chat.id} sessionId=${chat.sessionId ?? null} openRequest=${pluginsOpen} />`,
    liveFolder: () => html`<${LiveFolderButton} chatId=${chat.id} />`,
    screenReach: () => html`<${ScreenReachButton} chatId=${chat.id} />`,
    engine: () => (engineLoading ? engineSkeleton(t("Loading models")) : html`<${EngineChoice} agent=${choices.agent} agentTitle=${t("Continue in…")} llm=${choices.model.id} effort=${choices.effort} plans=${plans} billing=${sessionBilling} locked=${held("engine").disabled} reason=${held("engine").reason && t(held("engine").reason)}
      onAgentClick=${plan.handoff ? () => forkFromMessage(chat) : null} onModel=${(llm) => engine.change({ llm }, "Model")} onEffort=${(reasoningEffort) => engine.change({ reasoningEffort }, "Thinking level")} />`),
    permission: () => html`<${PermissionChoice} state=${permission} modes=${CLOUD_PERMISSION_MODES} disabled=${held("permission").disabled} reason=${held("permission").reason} />`,
  };

  return html`
    <div class="composer-stack">
      ${chat.experience === "hypit" ? html`<${HypitStrip} sessionId=${chat.sessionId ?? null} items=${thread.items} />` : null}
      ${!engine.project && localProject ? html`<div class="composer-strip project-pill" data-project-pill=${localProject.name} title=${t("A copy of {folder}", { folder: homeShort(localProject.folder) })}><${Glyph} name="folder" /><span>${localProject.name}</span><small>${t("a copy of {folder}", { folder: homeShort(localProject.folder) })}</small><${ApplyControl} key=${chat.id} chat=${chat} local=${localProject} disabled=${working} /></div>` : null}
      <${BrowserReachPill} chatId=${chat.id} sessionId=${chat.sessionId} />
      ${engine.project ? html`<div class="composer-strip project-pill" data-project-pill=${engine.project.repoFullName} title=${`${engine.project.repoFullName} @ ${engine.project.branch}`}><${Glyph} name="folder" /><span>${engine.project.repoFullName}</span><small>${t("on {branch}", { branch: engine.project.branch })}</small><${PullRequestLink} key=${chat.id} chat=${chat} /></div>` : null}
      ${goal.live ? html`<${GoalRow} goal=${goal} />` : null}
      ${forkState?.pending ? html`<${StatusBar} placement="composer" data-fork-pending label=${t("Making a copy of this chat. It opens when ready.")} />` : null}
      ${forkState?.failed ? html`<${ComposerFailure} data-fork-failed label=${t("This chat could not be copied. Try again.")} actionLabel=${t(TRY_AGAIN)} onAction=${() => { clearForkState(chat.id); forkFromMessage(chat); }} />` : null}
      ${reachBlocked || notice ? html`<${ComposerFailure} label=${reachBlocked} error=${notice} context=${reachError ? "reach" : "save"} actionLabel=${t("Dismiss")} onAction=${dismissNotice} />` : null}
      ${engine.saved && !notice ? html`<${StatusBar} placement="composer" role="status" label=${engine.saved} />` : null}
      <${Composer} thread value=${draft} onChange=${onDraft} running=${working} busy=${busy || engine.saving} placeholder=${pointed?.placeholder ?? t("Type / for commands")} focusKey=${chat.id}
        sessionId=${chat.sessionId ?? null}
        mentions=${plan.mentions ? chat.sessionId ?? null : null}
        picks=${plan.picks}
        files=${plan.fileMentions && chat.sessionId ? `cloud:${chat.sessionId}` : null}
        target=${pointed ? { label: pointed.label, onRemove: () => setComposerTarget(chat.id, null) } : null}
        verbs=${pointed?.verbs ?? null}
        onSend=${(text, files, interactionMode, secrets, verb) => { if (pointed) return pointed.send(text, verb); clearRefusal(chat.id); return onSend(text, { files, ...(interactionMode ? { interactionMode } : {}) }); }}
        onStop=${onStop}
        attachments=${attachments}
        goal=${plan.goal ? goal.composer : null}
        mode=${plan.planMode ? mode : null}
        plan=${plan} parts=${parts} />
      ${!isBlindChat(chat) ? html`<${SubscriptionSwitchNotice} key=${chat.sessionId} sessionId=${chat.sessionId} active=${working} onBilling=${onBilling} />` : null}
      ${isOutOfCredits(refusal?.code) ? html`<${CreditsNotice} draft />` : null}
    </div>
    <${GoalDialogs} goal=${goal} />
  `;
}

function GoalDialogs({ goal }) {
  return html`
    ${goal.editing ? html`<${GoalEditor} goal=${goal} />` : null}
    ${goal.resumePrompt && goal.view?.status === "paused" ? html`
      <${Dialog} title=${t("Resume paused goal?")} onClose=${goal.keepPaused}
        footer=${html`
          <${Button} variant="secondary" disabled=${goal.pending !== null} onClick=${goal.keepPaused}>${t("Keep paused")}</${Button}>
          <${Button} disabled=${goal.pending !== null} onClick=${() => goal.resume().then((ok) => { if (ok) goal.keepPaused(); })}>${t("Resume")}</${Button}>
        `}>
        <p class="goal-quote">${goal.view.objective}</p>
      </${Dialog}>
    ` : null}
  `;
}

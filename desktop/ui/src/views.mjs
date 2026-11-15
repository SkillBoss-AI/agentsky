import { html, useEffect, useLayoutEffect, useMemo, useRef, useState } from "htm/preact/standalone";
import { AGENT_LOGOS } from "./web-logos.mjs";
import { Icon, Mark, Spinner } from "./icons.mjs";
import * as bridge from "./bridge.mjs";
import { t } from "./i18n.mjs";
import { TRY_AGAIN, besideRetry, failureCopy } from "./web-failure-copy.mjs";
import { ComposerNotice } from "./composer-notice.mjs";
import { RunStreams, SessionRunsContext, runName, useSessionRuns } from "./run-streams.mjs";
import { Button, ConfirmDialog, Field, Notice, Switch, Tabs, Textarea, Checkbox, Section, Select, SettingRow, SkeletonRows } from "./parts.mjs";
import { CONTINUED_ON_MAC_COPY as MAC_COPY, SKY_RAIL_ROW, THREAD_SHARE_COPY, bringBackDescription, continuedOnMacPlace } from "./web-app-copy.mjs";
import { ChatComposer } from "./composer.mjs";
import { isSkyThread } from "./sky-thread.mjs";
import { copyText, notify } from "./notices.mjs";
import { MacUnavailableAsk } from "./mac-unavailable-ask.mjs";
import { Dock, DockToggle, useDock } from "./dock.mjs";
import { usePluginViewTabs } from "./plugin-view-tabs.mjs";
import { useViewsOff } from "./view-plugins.mjs";
import { useAgentBrowser } from "./agent-browser.mjs";
import { LocalRenameField } from "./sidebar.mjs";
import { PinnedPlan, SessionCost, Transcript, useEarlierRows, useTurnReceipts, WorkingLine } from "./transcript.mjs";
import { workCarriesStatus } from "./work-summary.mjs";
import { useAppBase, useChatArtifacts } from "./artifacts.mjs";
import { useLiveDocuments } from "./live-documents.mjs";
import { activeDuration, layout, questionRowForRequest, threadPinnedPlan, turnSince, withTurnDurations } from "./thread.mjs";
import { AgentSwitcher, focusAgent, RenameField, requestContinueHere, ThreadMenuButton } from "./thread-actions.mjs";
import { ChoiceBanner, ComparisonResult, SeatRail, useDecidedMatch, useSeatFacts, useSeatStatuses } from "./comparison-result.mjs";
import { choiceLabel, initialSeat, resultEntries } from "./comparison-result-model.mjs";
import { BrowserComparison } from "./browser-comparison.mjs";
import { browserColumns } from "./browser-model.mjs";
import { LocalThreadShareButton, ThreadShareButton } from "./thread-share.mjs";
import { PresenceAvatars } from "./thread-people.mjs";
import { ComparisonReplay } from "./comparison-replay.mjs";
import { replayable } from "./replay-model.mjs";
import { bootLabel } from "./boot-stage-model.mjs";
import "./preview.mjs";
import { SideChatSelectionAction } from "./side-chat.mjs";
import { useTaskHelpers } from "./panel-tools.mjs";
import "./panel-review.mjs";
import "./task-story.mjs";
import "./session-overview.mjs";
import "./terminal-panel.mjs";
import { LOCAL_HARNESSES, LOCAL_HARNESS_IDS, DEFAULT_LOCAL_HARNESS, harnessForProvider } from "../../src/shared/local-run.cjs";

export { NewChat } from "./composer.mjs";
export { Avatar, timeLabel } from "./parts.mjs";

function ConversationHeader({ chat, thread, dock, setDock, context, onChat, showCost = true }) {
  const [renaming, setRenaming] = useState(false);
  return html`
    <header class="toolbar">
      <div class="toolbar-row">
        <span class="crumb">
          ${renaming
            ? (chat.local
              ? html`<${LocalRenameField} lc=${chat.localMeta} onSaved=${(title) => onChat({ title })} onDone=${() => setRenaming(false)} />`
              : html`<${RenameField} chat=${chat} onDone=${() => setRenaming(false)} />`)
            : html`<h1 class="crumb-title">${chat.readOnly ? chat.title : html`<button type="button" data-tooltip=${t("Rename chat")} onClick=${() => setRenaming(true)}>${chat.title}</button>`}</h1>`}
          ${chat.local ? null : html`<${ThreadMenuButton} chat=${chat} />`}
          ${!chat.local && chat.mac ? html`<span class="thread-place" data-thread-mac data-tooltip=${t("On {mac}", { mac: chat.mac })}><span class="thread-place-dot" aria-hidden="true"></span><span aria-hidden="true">${t("Mac")}</span><span class="sr-only">${t("On {mac}", { mac: chat.mac })}</span></span>` : null}
        </span>
        <span class="toolbar-space"></span>
        <span class="toolbar-actions">
          ${chat.local || chat.readOnly || !chat.sessionId ? null : html`<${PresenceAvatars} key=${`presence:${chat.sessionId}`} sessionId=${chat.sessionId} />`}
          ${chat.local ? (chat.readOnly ? null : html`<${LocalThreadShareButton} chat=${chat} />`) : html`<${ThreadShareButton} chat=${chat} />`}
          ${chat.local || !showCost ? null : html`<${SessionCost} sessionId=${chat.sessionId ?? null} working=${thread.status === "running" || thread.status === "provisioning"} activeMs=${activeDuration(thread)} hidden=${Boolean(chat.comparison?.pending && chat.columns?.some((column) => column.blind))} />`}
          <${DockToggle} state=${dock} setState=${setDock} context=${context} />
        </span>
      </div>
    </header>
  `;
}

const BOOT_POLL_MS = 2500;
const EARLIER_SCROLL_EDGE = 1600;
const KEPT_PLACES = 100;
const PLACE_SETTLE_FRAMES = 30;
const PLACE_NOTE_MS = 120;
const readingPlaces = new Map();

function keepPlace(chatId, place) {
  readingPlaces.delete(chatId);
  if (place) readingPlaces.set(chatId, place);
  if (readingPlaces.size > KEPT_PLACES) readingPlaces.delete(readingPlaces.keys().next().value);
}

function readingPosition(element) {
  const top = element.getBoundingClientRect().top;
  const rows = element.querySelector(".messages-inner")?.children ?? [];
  let low = 0;
  let high = rows.length - 1;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (rows[middle].getBoundingClientRect().bottom > top) high = middle;
    else low = middle + 1;
  }
  return { index: low, offset: rows[low] ? rows[low].getBoundingClientRect().top - top : 0 };
}

function returnToPosition(element, { index, offset }) {
  const row = element.querySelector(".messages-inner")?.children[index];
  if (row) element.scrollTop += row.getBoundingClientRect().top - element.getBoundingClientRect().top - offset;
}

/** The part of its boot a cloud chat's computer is in, read from the platform every few seconds while it boots; null otherwise. */
function useBootStage(sessionId, booting) {
  const [stage, setStage] = useState(null);
  useEffect(() => {
    setStage(null);
    if (!sessionId || !booting) return undefined;
    let live = true;
    let timer = null;
    const read = () => bridge.sessions.bootStage({ id: sessionId })
      .then((answer) => { if (live) setStage(answer?.stage ?? null); }, () => {})
      .finally(() => { if (live) timer = setTimeout(read, BOOT_POLL_MS); });
    read();
    return () => { live = false; clearTimeout(timer); };
  }, [sessionId, booting]);
  return stage;
}

/** Asks once, when a message would take a chat back from the computer holding it. `ask()` answers whether to send. */
function useBringBackOnSend({ sessionId, machine, onReturned }) {
  const [asking, setAsking] = useState(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState(null);
  const answer = (sent) => { asking?.(sent); setAsking(null); setFailure(null); };
  const bringBack = async () => {
    setBusy(true);
    setFailure(null);
    try {
      await bridge.local.returnToCloud({ sessionId });
      onReturned?.();
      answer(true);
    } catch (cause) {
      setFailure(cause?.message ?? MAC_COPY.returnFailed);
    } finally {
      setBusy(false);
    }
  };
  const dialog = asking ? html`<${ConfirmDialog} title=${MAC_COPY.confirmTitle} description=${bringBackDescription(machine)} confirmLabel=${MAC_COPY.confirmLabel} busy=${busy} error=${failure} onClose=${() => answer(false)} onConfirm=${bringBack} />` : null;
  return { ask: () => new Promise((resolve) => setAsking(() => resolve)), dialog };
}

function ContinuedOnMacNotice({ chat }) {
  return html`<p class="system" data-continued-on-mac="waiting">${MAC_COPY.ready} <button type="button" class="ui-button" data-variant="secondary" data-size="sm" data-continue-here onClick=${() => requestContinueHere(chat)}>${MAC_COPY.continueHere}</button>. ${MAC_COPY.keepInCloud}</p>`;
}

/** What a reader has where a composer would be: what they may do here, and the way to carry on in a chat of their own. */
function ReaderFooter({ chat, onStart }) {
  const [busy, setBusy] = useState(false);
  const start = () => {
    setBusy(true);
    bridge.threads.sharedSeed({ sessionId: chat.sessionId }).then(({ seed }) => onStart(seed), () => notify(t("This chat could not start. Try again."), { tone: "danger" })).finally(() => setBusy(false));
  };
  return html`<div class="reader-footer" data-shared-reader-footer>
    <${Icon} name="lucide-eye" size=${16} />
    <span>${t(THREAD_SHARE_COPY.reader.line)}</span>
    <${Button} size="sm" disabled=${busy || !onStart} onClick=${start}>${t(THREAD_SHARE_COPY.reader.start)}</${Button}>
  </div>`;
}

/** The window before the account is known: the rail's shape with its rows loading, and an empty place beside it. */
export function ShellSkeleton() {
  return html`
    <div class="titlebar"></div>
    <div class="shell" aria-busy="true" data-shell-skeleton>
      <nav class="sidebar" aria-label=${t("Chats")}>
        <div class="sidebar-top"></div>
        <div class="rail-scroll">
          <${SkeletonRows} class="rail-skeleton" rows=${4} label=${t("Loading")} />
          <${SkeletonRows} class="rail-skeleton" rows=${3} />
        </div>
        <div class="rail-footer"><span class="skeleton-bar" data-short aria-hidden="true"></span></div>
      </nav>
      <${PlaceSkeleton} />
    </div>
  `;
}

/** The place while what it will show is not yet known: an empty pane, so neither a chat nor a page is drawn in the wrong shape. */
export function PlaceSkeleton() {
  return html`<main class="pane-solid" aria-busy="true" data-place-skeleton></main>`;
}

/**
 * A chat while the app is still learning which one to show (a launch, a new window, a notice that opens a chat): the
 * header, the transcript and the composer drawn as skeletons in the places a chat's own take, so nothing jumps and no
 * New chat flashes before the chat arrives.
 */
export function ConversationSkeleton() {
  return html`
    <main class="pane-solid conversation" aria-busy="true" data-conversation-skeleton>
      <div class="conversation-body">
        <div class="messages-column">
          <header class="toolbar"><div class="toolbar-row"><span class="crumb"><span class="skeleton-bar" data-short aria-hidden="true"></span></span></div></header>
          <div class="messages-frame"><div class="messages"><div class="messages-inner">
            <${SkeletonRows} class="messages-skeleton" rows=${3} label=${t("Loading messages")} />
          </div></div></div>
          <div class="composer-dock"><div class="composer-stack">
            <div class="composer-card is-thread" aria-hidden="true"><div class="composer">
              <span class="composer-placeholder">${t("Type / for commands")}</span>
              <div class="composer-choices composer-controls"><span class="composer-icon composer-add"><${Icon} name="plus" size=${16} /></span><span class="composer-right"><span class="composer-icon composer-mic"><${Icon} name="lucide-mic" size=${16} /></span></span></div>
            </div></div>
            <div class="composer-below" aria-hidden="true"><span class="composer-space"></span><span class="composer-engine" aria-busy="true"><span class="composer-choice-skeleton" data-skeleton="agent"></span><span class="composer-choice-skeleton" data-skeleton="model"></span></span></div>
          </div></div>
        </div>
      </div>
    </main>
  `;
}

export function Conversation({ draftOwner = null, chat, localBilling, agentName, modelName, thread, error, errorInThread = false, errorUnsent = false, errorAtComposer = false, draft, onDraft, onSend, onStop, onRetry, retryLabel = TRY_AGAIN, macAsk = null, onAnswerMacAsk = null, options, onChat, onFolderChange, onStartFromShared = null, onOpenLifted = null, onOpenLanded = null, landedHere = null, openChat = null, onEarlier = null }) {
  const [sending, setSending] = useState(false);
  const scroller = useRef(null);
  const place = useRef(readingPlaces.get(chat.id) ?? null);
  const noting = useRef(null);
  const pinned = useRef(place.current === null);
  const column = useRef(null);
  const compared = !chat.local && !isSkyThread(chat.id) && (chat.columns?.length ?? 0) > 1;
  const statuses = useSeatStatuses(compared ? chat.columns : null);
  const { facts, retry: retryFacts } = useSeatFacts(compared ? chat.columns : null, statuses);
  const match = useDecidedMatch(chat);
  const entries = compared ? resultEntries(chat.columns, facts, options ?? [], statuses) : [];
  const resultLocked = Boolean(chat.comparison?.pending && chat.comparison?.hidden);
  const [seat, setSeat] = useState(undefined);
  const chosen = seat === undefined && compared ? (bridge.bootstrap?.resultCapture?.threadId === chat.id ? null : initialSeat(chat.columns, chat.comparison, statuses)) : seat;
  const showResult = compared && chosen === null && !resultLocked && !chat.requestTarget;
  const shownColumn = compared ? chat.columns.find((entry) => entry.id === chat.columnId) ?? chat.columns[0] : null;
  const pickSeat = (columnId) => {
    setSeat(columnId);
    const next = columnId === null ? null : chat.columns.find((entry) => entry.id === columnId);
    if (next) focusAgent(chat, next, onChat).catch(() => {});
  };
  const browsers = chat.readOnly ? [] : browserColumns(chat.columns, chat.comparison);
  const macMark = !chat.local && !compared ? chat.continuedOnMac ?? null : null;
  const bringBackOnSend = useBringBackOnSend({ sessionId: chat.sessionId, machine: macMark?.machine, onReturned: () => onChat?.({ continuedOnMac: null }) });
  useEffect(() => {
    if (macMark?.claimedAt && landedHere) openChat?.(landedHere.chatId);
  }, [macMark?.claimedAt, landedHere?.chatId]);
  const [watching, setWatching] = useState(() => bridge.bootstrap?.resultCapture?.threadId === chat.id ? false : null);
  const showBrowsers = browsers.length > 0 && (watching ?? true) && !chat.requestTarget;
  const canReplay = replayable(chat.columns);
  const [replaying, setReplaying] = useState(false);
  useEffect(() => { setWatching(bridge.bootstrap?.resultCapture?.threadId === chat.id ? false : null); setReplaying(false); setSeat(undefined); }, [chat.id]);
  const saved = useChatArtifacts(chat, thread);
  useLiveDocuments(chat, thread);
  // F08/F20: several people's runs can share this Session. The chat reads running while any run is active, Stop is
  // attached to the reader's own run (else the only one), and each run's line has its own Stop.
  const sessionRuns = useSessionRuns(chat.local || chat.readOnly ? null : chat.sessionId ?? null, thread.streams);
  const working = thread.status === "running" || thread.status === "provisioning" || sessionRuns.running;
  const shownThread = sessionRuns.running && thread.status === "idle" ? { ...thread, status: "running" } : thread;
  const stopChat = !sessionRuns.mayStop ? null : sessionRuns.stopTarget && chat.sessionId ? () => sessionRuns.stop(sessionRuns.stopTarget) : onStop;
  const runLabel = useMemo(() => (sessionRuns.runs.length < 2 || !sessionRuns.known ? null : (runId) => {
    const run = sessionRuns.runs.find((entry) => entry.runId === runId);
    return run ? runName(run, sessionRuns.names, sessionRuns.viewer.userId) : null;
  }), [sessionRuns.runs, sessionRuns.names, sessionRuns.viewer.userId, sessionRuns.known]);
  const bootStage = useBootStage(chat.local ? null : chat.sessionId ?? null, thread.status === "provisioning");
  const receipts = useTurnReceipts(chat.local ? null : chat.sessionId ?? null, working);
  const appBase = useAppBase();
  const rows = useMemo(() => layout(withTurnDurations(thread.items, receipts), { artifacts: saved, running: working, imported: thread.imported, runLabel, appBase }), [thread.items, receipts, saved, working, thread.imported, runLabel, appBase]);
  const plan = useMemo(() => threadPinnedPlan(thread.items, working), [thread.items, working]);
  const earlier = useEarlierRows(rows, thread.loaded ? chat.id : null, { topKey: place.current?.topKey ?? null, atLatest: pinned.current });
  const currentTurnStart = thread.items.findLastIndex((item) => item.kind === "user");
  const errorAlreadyShown = errorInThread && error && currentTurnStart >= 0 && thread.items.slice(currentTurnStart + 1).some((item) =>
    item.kind === "error" && item.text === error && earlier.shown.some((row) => row.kind === "error" && row.key === item.key));
  const keptFromBottom = useRef(null);
  if (keptFromBottom.current !== null && scroller.current) keptFromBottom.current = scroller.current.scrollHeight - scroller.current.scrollTop;
  const [readingEarlier, setReadingEarlier] = useState(false);
  const showEarlier = () => {
    const element = scroller.current;
    keptFromBottom.current = element ? element.scrollHeight - element.scrollTop : null;
    if (earlier.hidden || !onEarlier) return earlier.showEarlier();
    earlier.showEarlier();
    setReadingEarlier(true);
    Promise.resolve(onEarlier()).finally(() => setReadingEarlier(false));
  };
  const moreEarlier = Boolean(earlier.hidden || onEarlier) && !readingEarlier;
  const lastScrollTop = useRef(0);
  useEffect(() => {
    const element = scroller.current;
    if (element?.clientHeight > 0 && element.scrollHeight <= element.clientHeight && thread.loaded && moreEarlier) showEarlier();
  }, [rows, thread.loaded, moreEarlier]);
  const [requestProblem, setRequestProblem] = useState(null);
  const requestRead = useRef(null);
  useEffect(() => {
    const target = chat.requestTarget;
    if (!target || target.sessionId !== chat.sessionId || !thread.loaded) return;
    if (requestRead.current?.target !== target) {
      requestRead.current = { target, before: null };
      setRequestProblem(null);
      setWatching(false);
      setReplaying(false);
      if (chat.columnId) setSeat(chat.columnId);
    }
    const row = questionRowForRequest(rows, target);
    if (!row) {
      if (thread.earlier && onEarlier && !readingEarlier && requestRead.current.before !== thread.earlier) {
        requestRead.current.before = thread.earlier;
        showEarlier();
      } else if (!thread.earlier && !readingEarlier) {
        setRequestProblem({ sessionId: chat.sessionId });
        onChat({ requestTarget: null });
      }
      return;
    }
    if (!earlier.shown.some((item) => item.key === row.key)) { earlier.reveal(row.key); return; }
    const element = [...(scroller.current?.querySelectorAll("[data-question-message]") ?? [])].find((node) => node.dataset.questionMessage === target.messageId);
    if (!element) return;
    pinned.current = false;
    element.tabIndex = -1;
    element.focus({ preventScroll: true });
    element.scrollIntoView({ block: "center" });
    onChat({ requestTarget: null });
  }, [chat.requestTarget, chat.sessionId, thread.loaded, thread.earlier, rows, earlier.hidden, readingEarlier]);
  const newest = saved.length ? saved.reduce((latest, artifact) => (artifact.publishedAt > latest.publishedAt ? artifact : latest)) : null;
  const helpers = useTaskHelpers(chat, working);
  const agentNames = (agentType) => options?.find((entry) => entry.agentType === agentType)?.name ?? agentType;
  const pluginViews = usePluginViewTabs(chat);
  const viewsOff = useViewsOff();
  const agentBrowsing = useAgentBrowser(chat.id)?.state === "live";
  const dockContext = { chat, agentName, agentBrowsing, modelName, thread, helpers, agentNames, openChat, pluginViews, viewsOff, onSend: (text, extra) => send(text, extra), busy: sending || (!chat.local && !chat.sessionId), latestArtifact: newest ? { source: { artifactId: newest.artifactId, version: newest.version }, label: newest.name } : null };
  const [dock, setDock] = useDock(`chat:${chat.id}`, chat, dockContext);

  const [behind, setBehind] = useState(false);
  const said = thread.items[currentTurnStart]?.key ?? null;
  const saidBefore = useRef(said);
  useLayoutEffect(() => {
    const element = scroller.current;
    if (said !== saidBefore.current && saidBefore.current !== null) pinned.current = true;
    saidBefore.current = said;
    if (element && pinned.current) element.scrollTop = element.scrollHeight;
    setBehind(Boolean(element) && !pinned.current);
  }, [rows, thread.activity, thread.status, said]);
  useLayoutEffect(() => {
    const element = scroller.current;
    if (keptFromBottom.current === null || !element) return;
    element.scrollTop = element.scrollHeight - keptFromBottom.current;
    keptFromBottom.current = null;
  }, [earlier.hidden, rows]);
  useEffect(() => { saidBefore.current = said; }, [chat.id]);
  useEffect(() => {
    const element = scroller.current;
    const rowsBox = element?.querySelector(".messages-inner");
    if (!rowsBox || typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(() => { if (pinned.current) element.scrollTop = element.scrollHeight; });
    observer.observe(rowsBox);
    return () => observer.disconnect();
  }, [showResult, showBrowsers, replaying]);
  const shownTop = useRef(null);
  shownTop.current = earlier.shown[0]?.key ?? null;
  const notePlace = (element) => {
    if (place.current) return;
    clearTimeout(noting.current);
    noting.current = setTimeout(() => {
      if (element.isConnected) keepPlace(chat.id, pinned.current ? null : { topKey: shownTop.current, ...readingPosition(element) });
    }, PLACE_NOTE_MS);
  };
  useLayoutEffect(() => {
    const element = scroller.current;
    if (!place.current || !element || !thread.loaded) return;
    const target = place.current;
    if (earlier.shown[0]?.key !== target.topKey) {
      pinned.current = true;
      place.current = null;
      return;
    }
    let left = PLACE_SETTLE_FRAMES;
    const stop = () => { left = 0; };
    element.addEventListener("wheel", stop, { once: true, passive: true });
    element.addEventListener("pointerdown", stop, { once: true });
    const settle = () => {
      if (left > 0 && element.isConnected) returnToPosition(element, target);
      left -= 1;
      if (left > 0) return requestAnimationFrame(settle);
      element.removeEventListener("wheel", stop);
      element.removeEventListener("pointerdown", stop);
      place.current = null;
      return undefined;
    };
    settle();
  }, [thread.loaded]);
  const jumpToLatest = () => {
    const element = scroller.current;
    if (!element) return;
    pinned.current = true;
    element.scrollTop = element.scrollHeight;
    setBehind(false);
  };

  const send = async (text, extra) => {
    if (macMark?.claimedAt && !await bringBackOnSend.ask()) return false;
    setSending(true);
    pinned.current = true;
    try {
      await onSend(text, extra);
      return true;
    } catch {
      return false;
    } finally {
      setSending(false);
    }
  };

  return html`
    <main class="pane-solid conversation">
      <div class="conversation-body">
        ${compared ? html`<${SeatRail} entries=${entries} selected=${showResult ? null : shownColumn?.id ?? null} resultLocked=${resultLocked} winnerSessionId=${match?.vote?.outcome === "win" ? match.vote.winnerSessionId : null} onSelect=${pickSeat} />` : null}
        <div class="messages-column" ref=${column}>
          <${ConversationHeader} chat=${chat} thread=${thread} dock=${dock} setDock=${setDock} context=${dockContext} onChat=${onChat} showCost=${!showResult} />
          ${showResult ? null : html`<${AgentSwitcher} chat=${chat} onChat=${onChat} options=${options} railed=${compared} />`}
          ${compared && !showResult && match?.vote ? html`<${ChoiceBanner} label=${choiceLabel(match.vote, entries)} why=${match.vote.why} onOpenResult=${() => pickSeat(null)} />` : null}
          ${browsers.length || canReplay ? html`<div class="browser-toggle"><${Tabs} size="sm" label=${t("Conversation view")} value=${replaying ? "replay" : showBrowsers ? "browser" : "chat"} tabs=${[
            { id: "chat", label: t("Chat") },
            ...(canReplay ? [{ id: "replay", label: t("Replay") }] : []),
            ...(browsers.length ? [{ id: "browser", label: browsers.length === 1 ? t("Browser") : t("Browsers") }] : []),
          ]} onChange=${(view) => { setReplaying(view === "replay"); setWatching(view === "browser"); }} /></div>` : null}
          ${replaying && canReplay && !chat.requestTarget ? html`<${ComparisonReplay} chat=${chat} columns=${chat.columns} />` : showBrowsers ? html`<${BrowserComparison} chat=${chat} columns=${browsers} onOpenTranscript=${(seat) => { setWatching(false); focusAgent(chat, seat, onChat).catch(() => {}); }} />` : showResult ? html`<${ComparisonResult} chat=${chat} entries=${entries} match=${match} onSelect=${pickSeat} onRetryFacts=${retryFacts} />` : html`<div class="messages-frame"><div
            class="messages"
            ref=${scroller}
            onScroll=${(event) => {
              const element = event.currentTarget;
              const upward = element.scrollTop < lastScrollTop.current;
              const nearLatest = element.scrollHeight - element.scrollTop - element.clientHeight < 80;
              if (nearLatest) pinned.current = true;
              else if (upward) pinned.current = false;
              notePlace(element);
              setBehind(!pinned.current);
              lastScrollTop.current = element.scrollTop;
              if (upward && element.scrollTop < EARLIER_SCROLL_EDGE && moreEarlier) showEarlier();
            }}
          >
            ${chat.local || chat.readOnly ? null : html`<${SideChatSelectionAction} container=${scroller} />`}
            <div class="messages-inner" role="log" aria-label=${t("Conversation")} aria-live="polite" aria-relevant="additions">
              ${!thread.loaded && rows.length === 0 && !error ? html`<${SkeletonRows} class="messages-skeleton" rows=${3} label=${t("Loading messages")} />` : null}
              ${requestProblem && requestProblem.sessionId === chat.sessionId ? html`<p class="system" role="status">${t("The original question could not be found in this chat. You can continue browsing its history.")}</p>` : null}
              ${thread.loaded && rows.length === 0 && !error && (isSkyThread(chat.id) || !chat.title?.trim()) ? html`<p class="system">${t("Nothing here yet. Give {agentName} something to do.", { agentName: isSkyThread(chat.id) ? SKY_RAIL_ROW.label : agentName })}</p>` : null}
              ${readingEarlier ? html`<p class="system earlier-rows" role="status" data-loading-earlier>${t("Loading earlier messages…")}</p>` : null}
              ${onOpenLanded ? html`<p class="system" data-landed>${t("Continued on this Mac from the cloud.")} <button type="button" class="link" onClick=${onOpenLanded}>${t("Open the cloud chat")}</button></p>` : null}
              <${SessionRunsContext.Provider} value=${sessionRuns}><${Transcript} rows=${earlier.shown} agentName=${agentName} chat=${chat} onSend=${send} busy=${sending || (!chat.local && !chat.sessionId)} running=${working} onNewChat=${onStartFromShared} /></${SessionRunsContext.Provider}>
              ${sessionRuns.runs.length > 0 ? html`<${RunStreams} runs=${sessionRuns.runs} viewer=${sessionRuns.viewer} names=${sessionRuns.names} known=${sessionRuns.known} refusal=${sessionRuns.refusal}
                onStop=${sessionRuns.stop} onStopAll=${sessionRuns.stopAll} onRetry=${sessionRuns.retry} />` : null}
              ${working && !workCarriesStatus(earlier.shown) ? html`<${WorkingLine} label=${thread.status === "provisioning" ? bootLabel(bootStage) : thread.activity || (thread.items.at(-1)?.kind === "user" ? t("Thinking") : t("Working"))} since=${thread.status === "provisioning" ? null : turnSince(thread.items)} />` : null}
              ${thread.connection === "retrying" ? html`<p class="system" role="status">${t("Reconnecting…")}</p>` : null}
              ${error && !errorUnsent && !errorAtComposer ? html`<p class="system alert" role="alert">${errorAlreadyShown ? null : t(failureCopy(error))} <button type="button" class="ui-button" data-variant="secondary" data-size="sm" onClick=${onRetry}>${t(retryLabel)}</button></p>` : null}
              ${macAsk ? html`<${MacUnavailableAsk} ask=${macAsk} onAnswer=${onAnswerMacAsk} />` : null}
              ${onOpenLifted ? html`<p class="system">${t("This chat continues in the cloud.")} <button type="button" class="link" onClick=${onOpenLifted}>${t("Open the cloud chat")}</button></p>` : null}
            </div>
          </div>${behind ? html`<div class="jump-latest-band"><button type="button" class="jump-latest" data-jump-latest onClick=${jumpToLatest}><${Icon} name="lucide-arrow-down" size=${14} />${t("Jump to latest")}</button></div>` : null}</div>`}
          ${macMark && !macMark.claimedAt ? html`<${ContinuedOnMacNotice} chat=${chat} />` : null}
          ${bringBackOnSend.dialog}
          ${chat.readOnly && !chat.local ? html`<div class="composer-dock"><${ReaderFooter} chat=${chat} onStart=${onStartFromShared} /></div>` : null}
          ${chat.readOnly || showResult ? null : html`<div class="composer-dock">
            ${plan ? html`<${PinnedPlan} plan=${plan} />` : null}
            ${error && errorUnsent ? html`<${ComposerNotice} tone="danger" quiet mark="lucide-circle-alert" role="alert" title=${t(draft?.trim() && !sending ? besideRetry(failureCopy(error)) : failureCopy(error))} data-send-failed
              action=${draft?.trim() && !sending ? { label: t(TRY_AGAIN), secondary: true, run: () => void send(draft) } : null} />` : null}
            ${error && errorAtComposer ? html`<${ComposerNotice} tone="danger" quiet mark="lucide-circle-alert" role="alert" title=${t(retryLabel === TRY_AGAIN ? besideRetry(failureCopy(error)) : failureCopy(error))} data-composer-failure
              action=${{ label: t(retryLabel), secondary: true, run: onRetry }} />` : null}
            <${ChatComposer} chat=${chat} draftOwner=${draftOwner} localBilling=${localBilling} thread=${shownThread} agentName=${agentName} options=${options} draft=${draft} onDraft=${onDraft} onSend=${send} onStop=${stopChat} onChat=${onChat} onFolderChange=${onFolderChange} busy=${sending || (!chat.local && !chat.sessionId)} />
          </div>`}
        </div>
        <${Dock} state=${dock} setState=${setDock} context=${dockContext} />
      </div>
    </main>
  `;
}

export function useGrants() {
  const [grants, setGrants] = useState(null);
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    const read = () => bridge.permissions.state().then(setGrants, (cause) => setError(cause.message));
    read();
    window.addEventListener("focus", read);
    return () => window.removeEventListener("focus", read);
  }, []);

  const run = async (key, work) => {
    setBusy(key);
    try {
      const next = await work();
      if (next) setGrants(next);
      setError(null);
    } catch {
      setError(t("macOS did not answer. Try again, or turn it on in System Settings."));
    } finally {
      setBusy(null);
    }
  };
  const pair = grants ? [["speech", grants.speech], ["microphone", grants.microphone]] : [];
  const deniedPane = pair.find(([, value]) => value === "denied")?.[0] ?? "speech";
  const dictation = !grants ? "unknown"
    : pair.some(([, value]) => value === "denied") ? "denied"
    : pair.some(([, value]) => value === "restricted") ? "restricted"
    : pair.every(([, value]) => value === "granted") ? "granted"
    : "not-determined";
  return {
    grants, busy, error, dictation,
    enableNotifications: () => run("notifications", () => bridge.permissions.enableNotifications()),
    notificationSettings: () => run("notifications", () => bridge.permissions.openSettings({ pane: "notifications" }).then(() => null)),
    enableDictation: () => run("dictation", () => bridge.permissions.enableSpeech()),
    dictationSettings: () => run("dictation", () => bridge.permissions.openSettings({ pane: deniedPane }).then(() => null)),
  };
}

/**
 * The macOS notification grant row (off → Open Settings; not asked → Turn On;
 * granted → Allowed), then the two preference rows, which `renderPrefs` may
 * place elsewhere, such as under a disclosure.
 */
const CHAT_NAMES = [["imessage", "iMessage"], ["slack", "Slack"], ["telegram", "Telegram"], ["lark", "Lark"], ["discord", "Discord"], ["whatsapp", "WhatsApp"]];

export function NotificationGrantRow({ renderPrefs = (rows) => rows } = {}) {
  const grant = useGrants();
  const [prefs, setPrefs] = useState(null);
  useEffect(() => { bridge.permissions.notifyPrefs().then(setPrefs, () => {}); }, []);
  const change = (next) => bridge.permissions.setNotifyPrefs(next).then(setPrefs, () => {});
  const [rules, setRules] = useState(null);
  const [rulesFailed, setRulesFailed] = useState(false);
  useEffect(() => { bridge.permissions.attentionRules().then(setRules, () => {}); }, []);
  const saveRules = (text) => {
    if (text === rules.text) return;
    bridge.permissions.setAttentionRules({ text }).then((next) => { setRules(next); setRulesFailed(false); }, () => setRulesFailed(true));
  };
  const [connectedChats, setConnectedChats] = useState([]);
  useEffect(() => {
    bridge.channels?.list?.().then(({ chats }) => {
      const live = new Set((chats ?? []).map((chat) => String(chat.platform).toLowerCase()));
      setConnectedChats(CHAT_NAMES.filter(([chat]) => live.has(chat)));
    }, () => {});
  }, []);
  const state = grant.grants?.notifications;
  if (!grant.grants) return html`<${Section}><div class="setting"><p class="quiet">${grant.error ?? html`<${Spinner} />`}</p></div></${Section}>`;
  return html`
    <${Section} data-notification-grant data-grant-state=${state}>
      ${state === "denied" || state === "restricted" ? html`
        <${SettingRow} title=${t("Notifications off")} description=${t("Turn on in System Settings to use options below.")}>
          ${state === "denied" ? html`<button type="button" class="ui-button" data-variant="secondary" data-size="sm" disabled=${grant.busy === "notifications"} onClick=${grant.notificationSettings}>${t("Open Settings")}</button>` : null}
        </${SettingRow}>
      ` : state !== "granted" ? html`
        <${SettingRow} title=${t("Notifications")} description=${t("When an agent finishes or needs you.")}>
          <button type="button" class="ui-button" data-variant="secondary" data-size="sm" disabled=${grant.busy === "notifications"} onClick=${grant.enableNotifications}>${grant.busy === "notifications" ? html`<${Spinner} />` : t("Turn on")}</button>
        </${SettingRow}>
      ` : html`
        <${SettingRow} title=${t("Notifications")} description=${t("When an agent finishes or needs you.")}>
          <span class="grant is-on" role="status"><${Icon} name="check" size=${12} /> ${t("Allowed")}</span>
        </${SettingRow}>
      `}
    </${Section}>
    ${renderPrefs(html`<${Section} data-notification-prefs>
      ${[["needsYou", "When an agent needs you", "always"], ["finished", "When an agent finishes", "away"], ["shared", "When someone shares a chat with you", "always"]].map(([key, label, fallback]) => html`
        <${SettingRow} title=${t(label)}>
          <${Select} aria-label=${t(label)} value=${prefs?.[key] ?? fallback} disabled=${!prefs} onChange=${(event) => change({ [key]: event.target.value })}>
            <option value="always">${t("Always")}</option><option value="away">${t("Only when I'm away")}</option><option value="never">${t("Never")}</option>
          </${Select}>
        </${SettingRow}>`)}
      <${SettingRow} title=${t("Notification sound")}>
        <${Switch} label=${t("Notification sound")} checked=${prefs?.sound !== false} disabled=${!prefs} onChange=${(sound) => change({ sound })} />
      </${SettingRow}>
      ${connectedChats.map(([chat, name]) => html`
        <${SettingRow} data-notification-chat=${chat} title=${t("Also send to {app}", { app: name })}>
          <span class="setting-checks">
            ${[["needs_you", "Needs you"], ["done", "Finished"], ["shared", "Shared"]].map(([kind, label]) => html`
              <label><${Checkbox} checked=${prefs?.chat?.[kind]?.includes(chat) ?? false} disabled=${!prefs} onChange=${(event) => change({ chat: { [kind]: event.target.checked ? [...(prefs.chat[kind] ?? []), chat] : prefs.chat[kind].filter((app) => app !== chat) } })} /> ${t(label)}</label>`)}
          </span>
        </${SettingRow}>`)}
      ${rules?.available ? html`<div class="setting setting-rules" data-attention-rules>
        <${Field} label=${t("What deserves your attention")} hint=${t("In your own words. Applies to work you didn't start.")}>
          <${Textarea} rows=${3} maxLength=${2000} value=${rules.text} placeholder=${t("Scheduled tasks: tell me only when they fail")} onBlur=${(event) => saveRules(event.target.value)} />
        </${Field}>
        ${rulesFailed ? html`<p class="quiet" role="alert">${t("That choice could not be saved. Try again.")}</p>` : null}
      </div>` : null}
    </${Section}>`)}
  `;
}

const FALLBACK_AGENTS = [
  { engine: "claude_code", name: "Claude Code" },
  { engine: "codex", name: "Codex" },
  { engine: "hermes", name: "Hermes" },
  { engine: "openclaw", name: "OpenClaw" },
];
const PLANS = Object.fromEntries(LOCAL_HARNESS_IDS.map((id) => [id, LOCAL_HARNESSES[id].provider]));
const PLAN_NAMES = Object.fromEntries(LOCAL_HARNESS_IDS.map((id) => [LOCAL_HARNESSES[id].provider, LOCAL_HARNESSES[id].plan]));

/** An agent engine's brand mark, or its initial when the app carries no mark for it. */
export function AgentLogo({ engine, name, size = 40 }) {
  const logo = AGENT_LOGOS[engine];
  if (!logo) return html`<span class="agent-initial" style=${{ width: `${size}px`, height: `${size}px`, fontSize: `${Math.round(size * 0.45)}px` }} aria-hidden="true">${(name || engine).slice(0, 1).toUpperCase()}</span>`;
  return html`<img class=${`agent-logo ${logo.invert ? "is-glyph" : ""}`} src=${logo.src} width=${size} height=${size} alt="" />`;
}

function ConnectStep({ auth, authError, signInLink, onSignIn, onSignInKey, onCancelSignIn, onClearAuthError }) {
  const [useKey, setUseKey] = useState(false);
  const [key, setKey] = useState("");
  const keyInput = useRef(null);
  useLayoutEffect(() => {
    if (useKey && !auth.signingIn) keyInput.current?.focus();
  }, [useKey, auth.signingIn, authError]);
  const keyRevocationUnconfirmed = auth.revocation?.status === "unconfirmed";
  const deviceRevocationUnconfirmed = auth.revocation?.device?.status === "unconfirmed";
  const revocationNotice = keyRevocationUnconfirmed
    ? deviceRevocationUnconfirmed
      ? "Signed out on this Mac. We couldn't confirm key revocation or removal of this Mac from your account."
      : "Signed out on this Mac. Key revocation could not be confirmed."
    : deviceRevocationUnconfirmed
      ? "Signed out on this Mac. We couldn't confirm this Mac was removed from your account."
      : null;
  const submitKey = async (event) => {
    event.preventDefault();
    if (!key.trim() || auth.signingIn) return;
    try { await onSignInKey(key); } catch {}
    finally { keyInput.current?.focus(); }
  };
  return html`
    <div class="onboarding-body is-centered">
      <div class="hero-mark"><${Mark} size=${32} /></div>
      <h1>${t("Welcome to AgentSky")}</h1>
      <p class="onboarding-lede">${t("Every agent, one place.")}</p>
      ${revocationNotice ? html`<p class="onboarding-lede" role="status">${t(revocationNotice)}</p>` : null}
      ${authError ? html`<${Notice} tone="danger">${authError}<//>` : null}
      ${signInLink ? html`<${Notice} data-sign-in-link>
        <p>${t("Your browser did not open. Copy this link and open it in a browser to finish signing in.")}</p>
        <div class="sheet-buttons"><${Button} size="sm" onClick=${() => void copyText(signInLink, { done: t("Copied") })}>${t("Copy link")}<//></div>
      <//>` : null}
    </div>
    <footer class="onboarding-foot is-centered">
      ${useKey ? html`<form class="api-key-login" onSubmit=${submitKey}>
        <label class="field"><span>${t("AgentSky API key")}</span><input ref=${keyInput} type="password" name="api-key" autoComplete="off" spellCheck=${false} value=${key} placeholder="ast_…" disabled=${auth.signingIn} onInput=${(event) => setKey(event.currentTarget.value)} /></label>
        <button type="submit" class="continue is-wide" disabled=${auth.signingIn || !key.trim()}>${auth.signingIn ? html`<${Spinner} label=${null} /> ${t("Connecting")}` : t("Connect")}</button>
      </form>` : null}
      ${auth.signingIn
        ? html`
          ${!useKey ? html`<button type="button" class="continue is-wide" disabled><${Spinner} /> ${t("Waiting for browser")}</button>` : null}
          <button type="button" class="ui-button" data-variant="ghost" data-size="sm" onClick=${onCancelSignIn}>${t("Cancel")}</button>`
        : html`${!useKey ? html`<button type="button" class="continue is-wide" onClick=${onSignIn}>${t("Continue")}</button>` : null}
          <button type="button" class="ui-button" data-variant="ghost" data-size="sm" onClick=${() => { setUseKey(!useKey); setKey(""); onClearAuthError(); }}>${useKey ? t("Sign in with browser") : t("Use an API key")}</button>`}
      <p class="onboarding-note">
        ${t("By continuing, you agree to our")} <button type="button" class="link" onClick=${() => bridge.app.openExternal({ url: "https://agentsky.dev/terms" })}>${t("Terms")}</button> & <button type="button" class="link" onClick=${() => bridge.app.openExternal({ url: "https://agentsky.dev/privacy" })}>${t("Privacy")}</button>
      </p>
    </footer>
  `;
}

function AgentTile({ agent, picked, state, disabled, onToggle }) {
  return html`
    <button type="button" class=${`agent-tile ${picked ? "is-picked" : ""}`} aria-pressed=${picked} disabled=${disabled} onClick=${onToggle}>
      <span class="tile-check">${state === "done" ? html`<${Icon} name="check" size=${12} />` : state ? html`<${Spinner} />` : picked ? html`<${Icon} name="check" size=${12} />` : null}</span>
      <${AgentLogo} engine=${agent.engine} name=${agent.name} size=${40} />
      <strong>${agent.name}</strong>
    </button>
  `;
}

function AgentsStep({ hasAgents, localDetect = null, onCreate, onNext }) {
  const [agents, setAgents] = useState(FALLBACK_AGENTS);
  const [onMac, setOnMac] = useState(null);
  const [plans, setPlans] = useState({ available: [], connected: [] });
  const [picked, setPicked] = useState(new Set());
  const [progress, setProgress] = useState({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [waiting, setWaiting] = useState(null);
  const [code, setCode] = useState("");
  const readyLocal = Object.values(localDetect ?? {}).some((agent) => agent?.installed && agent.signedIn);

  const lifetime = useRef({ active: true, pendingPlan: null });
  const stopSetup = () => {
    lifetime.current.active = false;
    const provider = lifetime.current.pendingPlan;
    lifetime.current.pendingPlan = null;
    if (provider) void bridge.plans.cancel({ provider }).catch(() => null);
  };
  const skip = () => { stopSetup(); onNext(); };
  const connectPlan = async (provider) => {
    lifetime.current.pendingPlan = provider;
    setWaiting(provider);
    await bridge.plans.signIn({ provider }).catch(() => null);
    if (lifetime.current.pendingPlan === provider) lifetime.current.pendingPlan = null;
    if (lifetime.current.active) setWaiting(null);
  };

  const known = hasAgents !== null;
  const mark = (engine, state) => setProgress((current) => ({ ...current, [engine]: state }));

  useEffect(() => {
    if (readyLocal) { onNext(); return; }
    if (!known) return;
    let disposed = false;
    lifetime.current.active = true;
    Promise.all([
      bridge.bots.local().catch(() => []),
      bridge.plans.available().catch(() => []),
      bridge.plans.connected().catch(() => []),
      bridge.catalog.agents({ sort: "newest" }).catch(() => []),
      bridge.local.detect().catch(() => null),
    ]).then(([configured, available, connected, listed, detected]) => {
      if (disposed || !lifetime.current.active) return;
      const local = Object.entries(detected ?? {}).filter(([, agent]) => agent?.installed);
      if (local.some(([, agent]) => agent.signedIn)) { onNext(); return; }
      const found = [...new Set([...configured, ...local.map(([engine]) => engine)])];
      const engines = listed.filter((entry) => entry.kind === "engine" && entry.engine_type).map((entry) => ({ engine: entry.engine_type, name: entry.name }));
      const agentList = engines.length ? engines : FALLBACK_AGENTS;
      const plansData = { available, connected };
      setAgents(agentList);
      setOnMac(new Set(found));
      setPlans(plansData);
      setPicked(new Set(hasAgents ? [] : found.length ? found : [connected.map(harnessForProvider).find(Boolean) ?? DEFAULT_LOCAL_HARNESS]));

    });
    return () => { disposed = true; stopSetup(); };
  }, [known, readyLocal]);

  const toggle = (engine) => {
    const next = new Set(picked);
    if (next.has(engine)) next.delete(engine);
    else next.add(engine);
    setPicked(next);
  };
  const pending = agents.filter((agent) => picked.has(agent.engine) && progress[agent.engine] !== "done");

  const start = async () => {
    setBusy(true);
    setError(null);
    try {
      for (const agent of pending) {
        if (!lifetime.current.active) return;
        const fromThisMac = onMac.has(agent.engine);
        const plan = PLANS[agent.engine];
        if (fromThisMac && plan && plans.available.includes(plan) && !plans.connected.includes(plan)) {
          mark(agent.engine, "plan");
          await connectPlan(plan);
          if (!lifetime.current.active) return;
          setCode("");
        }
        mark(agent.engine, "adding");
        await onCreate({ name: agent.name, job: "", engine: agent.engine, fromThisMac });
        if (!lifetime.current.active) return;
        if (!fromThisMac) mark(agent.engine, "done");
      }
      for (const agent of pending) if (onMac.has(agent.engine)) mark(agent.engine, "done");
      if (lifetime.current.active) onNext();
    } catch (cause) {
      if (!lifetime.current.active) return;
      setProgress((current) => Object.fromEntries(Object.entries(current).filter(([, state]) => state === "done")));
      setError(cause.message);
    } finally {
      if (lifetime.current.active) { setWaiting(null); setBusy(false); }
    }
  };
  const sendCode = (event) => {
    event.preventDefault();
    if (!code.trim()) return;
    void bridge.plans.submitCode({ provider: waiting, code }).catch(() => null);
    setCode("");
  };

  if (readyLocal) return null;
  if (onMac === null) {
    const doing = t("Looking for agents on this Mac…");
    return html`
      <div class="onboarding-body">
        <h1>${t("Setting up your agents")}</h1>
        <p class="quiet" role="status"><${Spinner} /> ${doing}</p>
        ${waiting === "anthropic" ? html`
          <form class="code-field" onSubmit=${sendCode}>
            <input type="text" value=${code} placeholder=${t("Paste code")} aria-label=${t("Code from Claude")} onInput=${(event) => setCode(event.target.value)} />
          </form>` : null}
      </div>
      <footer class="onboarding-foot">
        <button type="button" class="ui-button" data-variant="ghost" data-size="sm" onClick=${skip}>${t("Skip")}</button>
      </footer>
    `;
  }

  return html`
    <div class="onboarding-body">
      <h1>${t("Choose your agents")}</h1>
      ${(() => {
        const tile = (agent) => html`
          <${AgentTile} key=${agent.engine} agent=${agent} picked=${picked.has(agent.engine)}
            state=${progress[agent.engine]} disabled=${busy || progress[agent.engine] === "done"} onToggle=${() => toggle(agent.engine)} />`;
        const found = agents.filter((agent) => onMac.has(agent.engine));
        const rest = agents.filter((agent) => !onMac.has(agent.engine));
        return html`
          <div class="agent-tiles">
            ${found.length > 0 ? html`
              <p class="agent-section">${t(hasAgents ? "On this Mac · {count} found" : "On this Mac · {count} found, already picked", { count: found.length })}</p>
              ${found.map(tile)}
              <p class="agent-section">${t("More agents")}</p>` : null}
            ${rest.map(tile)}
          </div>`;
      })()}
      ${error ? html`<${Notice} tone="danger">${error}<//>` : null}
    </div>
    <footer class="onboarding-foot">
      ${waiting === "anthropic" ? html`
        <form class="code-field" onSubmit=${sendCode}>
          <input type="text" value=${code} placeholder=${t("Paste code")} aria-label=${t("Code from Claude")} onInput=${(event) => setCode(event.target.value)} />
        </form>` : null}
      ${pending.length > 0 ? html`<button type="button" class="ui-button" data-variant="ghost" data-size="sm" onClick=${skip}>${t("Skip")}</button>` : null}
      <button type="button" class="continue" disabled=${busy} onClick=${pending.length > 0 ? start : onNext}>
        ${waiting ? html`<${Spinner} /> ${t("Waiting for browser")}` : busy ? html`<${Spinner} /> ${t("Adding")}` : pending.length === 0 ? t("Continue") : pending.length === 1 ? t("Add 1 agent") : t("Add {count} agents", { count: pending.length })}
        ${busy ? null : html`<${Icon} name="arrow" size=${15} />`}
      </button>
    </footer>
  `;
}

/** First run: sign in, then add detected local agents for a new account or offer the existing manual choice. */
export function Onboarding({ auth, authError, signInLink, step, hasAgents, localDetect, onSignIn, onSignInKey, onCancelSignIn, onClearAuthError, onCreate, onStep, onDone }) {
  return html`
    <div class="scrim scrim-onboarding">
      <section class=${`onboarding ${step === 0 ? "is-compact" : ""}`} role="dialog" aria-modal="true" aria-label=${t("Set up AgentSky")}>
        ${step === 0 ? null : html`<header class="onboarding-head"><div class="wordmark"><${Mark} size=${22} />AgentSky</div></header>`}
        ${step === 0 ? html`<${ConnectStep} auth=${auth} authError=${authError} signInLink=${signInLink} onSignIn=${onSignIn} onSignInKey=${onSignInKey} onCancelSignIn=${onCancelSignIn} onClearAuthError=${onClearAuthError} />` : null}
        ${step === 1 ? html`<${AgentsStep} hasAgents=${hasAgents} localDetect=${localDetect} onCreate=${onCreate} onNext=${onDone} />` : null}
      </section>
    </div>
  `;
}

import { useLocalAccent } from "./settings.mjs";
import { keepTabInWindow } from "./focus-wrap.mjs";
import { stageDockFiles } from "./native-intents.mjs";
import { linkStartedChat, publishChatActivity } from "./reader-actions.mjs";
import { html, render, useCallback, useEffect, useMemo, useRef, useState } from "htm/preact/standalone";
import * as bridge from "./bridge.mjs";
import { installMenus, showMenu } from "./menu.mjs";
import { Button, StatePanel } from "./parts.mjs";
import { installTooltips } from "./tooltips.mjs";
import { warmFonts } from "./markdown.mjs";
import { createEventBatch } from "./event-batch.mjs";
import { addUserMessage, applyEvent, emptyThread, mergeEarlier, mergeTail, preview, withConnection } from "./thread.mjs";
import { bindPages, findPage, KeptPage, keptPageIds } from "./pages.mjs";
import { MeetingLive } from "./meeting-live.mjs";
import { statusLayer } from "./status-bar.mjs";
import { handoffText } from "./fork-model.mjs";
import { continueHereFailure } from "./continue-here-model.mjs";
import { clearPressure, clearRefusal, clearRunPressure, notePressure, noteRefusal, notify, onPressureLift, pressureNotices, retireNotices, useRefusal } from "./notices.mjs";
import { RailExpand, Sidebar, toggleRailCollapsed, useRailCollapsed, useRailPeek } from "./sidebar.mjs";
import { useLocalApprovals } from "./local-approvals.mjs";
import { togglePalette } from "./palette.mjs";
import { chooseWorkspace, clearCompared, comparedAgents, currentWorkspace, goneNotice, onContinueHereRequested, openTeamThread, onWorkspaceChanged, sendTarget, startWorkspace, useMarkSeen } from "./thread-actions.mjs";
import "./library.mjs";
import "./connectors.mjs";
import { clearLocal, LOCAL_MARKS_KEY, markLocal, readLocalMarks, writeLocalMarks } from "./local-marks.mjs";
import { refreshSavedAgents, watchSavedAgents, withSavedAgents } from "./my-agents.mjs";
import "./chats-home.mjs";
import "./market.mjs";
import "./channels.mjs";
import "./plugins.mjs";
import "./fee-dispute.mjs";
import { Conversation, ConversationSkeleton, NewChat, Onboarding, PlaceSkeleton, ShellSkeleton } from "./views.mjs";
import { skyConversation } from "./sky-thread.mjs";
import { PlaceDock, openDockDocument, openTabWhenShown, panelCommand, panelTabCommand, showInDock, toggleDockPanel } from "./dock.mjs";
import { MacPermissions } from "./mac-permissions.mjs";
import { planChoice, sendDelivery } from "./composer-state.mjs";
import { rememberLocalProject, retireDraftAttachments, usePlanAllowance } from "./composer.mjs";
import { draftOwner, draftPrincipals, sameDraftOwner, newChatDrafts, persistDrafts, readDrafts, writeDraft, readDraftExperience, writeDraftExperience, waitForDocumentDrafts } from "./drafts.mjs";
import { readComposerOptions, writeComposerOptions } from "./composer-options-cache.mjs";
import { listenLegacyRecovery } from "./legacy-recovery-bridge.mjs";
import { warmEditors } from "./artifact-editor.mjs";
import { selectionExists } from "./chat-selection.mjs";
import { isOutOfCredits } from "./rich-text.mjs";
import { onNavigateRequest } from "./navigate.mjs";
import { leave, locationOf, startHistory, step, visit } from "./nav-history-model.mjs";
import { learnEngineNames } from "./turn-run.mjs";
import { useMacOnlyMode } from "./cloud-state.mjs";
import { t } from "./i18n.mjs";
import { TRY_AGAIN, failureCopy, failureKind } from "./web-failure-copy.mjs";
import { harnessName } from "../../src/shared/local-run.cjs";

const IDLE_REFRESH_MS = 2000;
const SELECTED_KEY = "agentsky:selected-chat";
const CHOICE_KEY = "agentsky:composer-choice";
const ONBOARDED_KEY = "agentsky:onboarded";
const INITIAL_NEW = new URLSearchParams(window.location.search).get("draft") ?? "new";
const WARM_CHATS = 4;
const WARM_STAGGER_MS = 120;
// Once the app has settled after sign-in, each kept page mounts hidden, one per idle moment, so even the first
// visit to Agents, Plugins or Files shows it at once instead of waiting on its reads.
const WARM_PAGES_AFTER_MS = 1500;
const RETIRED_PAGES = { connectors: "plugins" };
const pendingTitle = (text) => String(text).trim().split("\n")[0].trim().slice(0, 80) || "New chat";

const stored = (key) => {
  try { return (key === SELECTED_KEY ? sessionStorage : localStorage).getItem(key); } catch { return null; }
};
const store = (key, value) => {
  try {
    const storage = key === SELECTED_KEY ? sessionStorage : localStorage;
    if (value === null) storage.removeItem(key);
    else storage.setItem(key, value);
  } catch {}
};
const draftStore = () => {
  try { return localStorage; } catch { return null; }
};
const BOOT_HINT_KEY = "agentsky:boot-hint";

/**
 * The reads a launch makes once it knows the account and the cloud setting, started at once instead: the chat list,
 * the agents a new chat offers and the open chat's latest messages (as soon as the list names its session, when the last
 * launch left another chat open). They start only when the last launch left the
 * cloud on and this account signed in to the same workspace, and an answer is used only by the first read of its kind
 * under the account's first answer, so a changed account or setting never sees it.
 */
function startBootReads() {
  let hint = null;
  try { hint = JSON.parse(localStorage.getItem(BOOT_HINT_KEY) ?? "null"); } catch {}
  const workspace = currentWorkspace();
  if (hint?.cloud !== true || hint.signedIn !== true || hint.workspace !== workspace) return null;
  const settle = (call) => call.then((value) => ({ value }), (error) => ({ error }));
  const selected = bridge.bootstrap?.resultCapture?.threadId ?? stored(SELECTED_KEY);
  const chats = settle(bridge.chats.list({ workspace, includes: selected }));
  return {
    workspace,
    chats,
    options: settle(bridge.composer.options()),
    history: selected ? bootHistory(selected, hint.selected?.chatId === selected ? hint.selected.sessionId : null, chats, settle) : null,
  };
}

function bootHistory(chatId, knownSession, chats, settle) {
  const read = (sessionId) => settle(bridge.sessions.history({ id: sessionId, tail: true }));
  if (typeof knownSession === "string") return { chatId, sessionId: knownSession, read: read(knownSession) };
  const entry = { chatId, sessionId: null, read: null };
  entry.read = chats.then(({ value }) => {
    const sessionId = value?.find((chat) => chat.id === chatId)?.sessionId;
    if (typeof sessionId !== "string") return { error: new Error("The chat has no session.") };
    entry.sessionId = sessionId;
    return read(sessionId);
  });
  return entry;
}

const bootReads = startBootReads();

/** A boot read's answer as the call would have given it, once, or null when it is not there to use. */
function takeBootRead(name, matches) {
  const entry = bootReads?.[name];
  if (!entry || !matches(entry)) return null;
  bootReads[name] = null;
  const read = entry.read ?? entry;
  return read.then(({ value, error }) => (error ? Promise.reject(error) : value));
}

const storedChoice = () => {
  try { return JSON.parse(stored(CHOICE_KEY) ?? "null") ?? {}; } catch { return {}; }
};

/** The agent, model and thinking level a new chat starts on: the person's last choice where it is still offered, else a connected plan with allowance left, else the defaults. */
function resolveChoice(options, wanted, planned = null) {
  const start = wanted.agentType ? wanted : planned ?? wanted;
  const agent = options?.find((entry) => entry.agentType === start.agentType)
    ?? (start.agentType ? null : options?.find((entry) => entry.agentType === "hermes"))
    ?? options?.[0] ?? null;
  if (!agent) return null;
  const model = agent.models.find((entry) => entry.id === start.llm) ?? agent.models.find((entry) => entry.id === agent.defaultModel) ?? agent.models[0];
  const effort = model.efforts.some((entry) => entry.value === wanted.effort) ? wanted.effort : model.defaultEffort;
  return { agent, model, effort };
}

function App() {
  useLocalAccent();
  const [requestedNewKey, setNewDraftKey] = useState(INITIAL_NEW);
  useEffect(() => bridge.on("app:prepare-close", async ({ requestId }) => {
    let receipt;
    try { receipt = await waitForDocumentDrafts(); }
    catch (cause) { receipt = { ready: false, error: cause.message }; }
    await bridge.app.closeReady({ requestId, ...receipt });
  }), []);
  const macOnlyMode = useMacOnlyMode();
  const cloudMode = useRef(macOnlyMode);
  cloudMode.current = macOnlyMode;
  const [auth, setAuth] = useState(null);
  // A first read of the account that fails says so and offers Retry, instead of a spinner that never ends.
  const [authFailed, setAuthFailed] = useState(false);
  const readAuth = () => { setAuthFailed(false); bridge.auth.state().then(setAuth, () => setAuthFailed(true)); };
  const draftAccount = auth?.signedIn ? { userId: auth.userId, email: auth.email, localCredentialId: auth.localCredentialId } : null;
  const draftAccountKey = JSON.stringify(draftPrincipals(draftAccount));
  const draftAccountRef = useRef(draftAccount);
  draftAccountRef.current = draftAccount;
  const rotation = useRef(null);
  const requestedOwner = draftOwner(draftStore(), requestedNewKey);
  let NEW = requestedNewKey;
  if (auth !== null && requestedOwner && !sameDraftOwner(requestedOwner, draftAccount)) {
    const scope = `${draftAccountKey}:${requestedNewKey}`;
    if (rotation.current?.scope !== scope) rotation.current = { scope, key: `new:${crypto.randomUUID()}` };
    NEW = rotation.current.key;
  }
  const [neededGrant, setNeededGrant] = useState(null);
  const declinedGrants = useRef(new Set());
  const [authError, setAuthError] = useState(null);
  const [signInLink, setSignInLink] = useState(null);
  const [info, setInfo] = useState(null);
  const [chats, setChats] = useState(null);
  const [prefillTaken, setPrefillTaken] = useState(false);
  const [pendingSession, setPendingSession] = useState(null);
  const [chatsError, setChatsError] = useState(null);
  const [selected, setSelected] = useState(() => bridge.bootstrap?.resultCapture?.threadId ?? stored(SELECTED_KEY));
  useEffect(() => {
    const request = bridge.bootstrap?.resultCapture;
    if (request && selected !== request.threadId) void bridge.arena.resultReply({ requestId: request.requestId, documentNonce: request.documentNonce, error: "result_changed" }).catch(() => {});
  }, [selected]);
  const [threads, setThreads] = useState({});
  const [errors, setErrors] = useState({});
  const [folderGone, setFolderGone] = useState({});
  const [localChats, setLocalChats] = useState(null);
  const localDraftIds = useRef(new Set());
  localDraftIds.current = new Set((localChats ?? []).map((chat) => chat.chatId));
  const [draftState, setDraftState] = useState(() => readDrafts(draftStore(), Date.now(), null));
  const draftStateScope = useRef(draftAccountKey);
  const drafts = draftStateScope.current === draftAccountKey ? draftState : readDrafts(draftStore(), Date.now(), draftAccount);
  const [, redrawExperience] = useState(0);
  const selectedExperience = readDraftExperience(draftStore(), NEW, draftAccount);
  const newDraft = useRef("");
  newDraft.current = drafts[NEW] ?? "";
  const draftEdits = useRef(new Map());
  const setDrafts = useCallback((change) => setDraftState((current) => {
    const currentAccount = draftAccountRef.current;
    const currentKey = JSON.stringify(draftPrincipals(currentAccount));
    const active = currentKey === draftAccountKey || sameDraftOwner(draftAccount, currentAccount);
    const before = active && draftStateScope.current === currentKey ? current : readDrafts(draftStore(), Date.now(), draftAccount);
    const next = typeof change === "function" ? change(before) : change;
    persistDrafts(draftStore(), before, next, Date.now(), key => localDraftIds.current.has(key) ? null : draftAccount);
    if (!active) return current;
    draftStateScope.current = currentKey;
    return next;
  }), [draftAccountKey]);
  useEffect(() => {
    const changed = (event) => {
      if (event.storageArea !== localStorage || (event.key !== null && !event.key.startsWith("draft:"))) return;
      setDraftState((current) => {
        const owner = draftAccountRef.current;
        const visible = readDrafts(draftStore(), Date.now(), owner);
        const currentOwner = draftOwner(draftStore(), NEW);
        draftStateScope.current = JSON.stringify(draftPrincipals(owner));
        return { ...visible, ...(!currentOwner || sameDraftOwner(currentOwner, owner) ? { [NEW]: current[NEW] ?? "" } : {}) };
      });
    };
    window.addEventListener("storage", changed);
    return () => window.removeEventListener("storage", changed);
  }, [NEW]);
  const restoreDraft = useCallback((key, text, revision) => {
    if ((draftEdits.current.get(key) ?? 0) !== revision) return;
    setDrafts((current) => current[key] ? current : { ...current, [key]: text });
  }, [setDrafts]);
  /** Messages waiting on the person's answer, by chat: why a Mac could not take them, and what would be sent. */
  const [macAsks, setMacAsks] = useState({});
  const refused = useRef(new Set());
  const refuse = useCallback((key, cause, messageInThread = false) => {
    refused.current.add(key);
    setErrors((current) => ({ ...current, [key]: messageInThread ? { message: cause.message, messageInThread: true } : { message: cause.message, unsent: true } }));
  }, []);
  const editDraft = useCallback((key, text) => {
    setMacAsks((current) => (current[key] ? { ...current, [key]: null } : current));
    draftEdits.current.set(key, (draftEdits.current.get(key) ?? 0) + 1);
    setDrafts((existing) => ({ ...existing, [key]: text }));
    if (!refused.current.delete(key)) return;
    clearRefusal(key);
    setErrors((current) => (current[key] ? { ...current, [key]: null } : current));
  }, [setDrafts]);
  const [localMarks, setLocalMarks] = useState(() => readLocalMarks(stored(LOCAL_MARKS_KEY)));
  const unread = useMemo(() => new Set([...localMarks].filter(([, kind]) => kind === "done").map(([chatId]) => chatId)), [localMarks]);
  useEffect(() => { store(LOCAL_MARKS_KEY, localMarks.size ? writeLocalMarks(localMarks) : null); }, [localMarks]);
  useEffect(() => {
    if (!localChats?.length) return;
    const listed = new Set(localChats.map((chat) => chat.chatId));
    setLocalMarks((current) => [...current.keys()].some((chatId) => !listed.has(chatId)) ? new Map([...current].filter(([chatId]) => listed.has(chatId))) : current);
  }, [localChats]);
  const [page, setPage] = useState(null);
  const [workspace, setWorkspace] = useState(currentWorkspace);
  const showPage = useCallback((asked) => {
    const retired = asked && Object.hasOwn(RETIRED_PAGES, asked.id) ? { id: RETIRED_PAGES[asked.id], payload: asked.payload ?? null } : asked;
    const next = retired?.id === "library" && (retired.payload?.section ?? retired.payload?.tab) === "skills" ? { id: "plugins", payload: { tab: "skills", bring: retired.payload?.bring === true } } : retired;
    if (next?.id === "archived-chats" || (next?.id === "settings" && next.payload?.section === "archived-chats")) {
      setPage(null);
      window.dispatchEvent(new Event("agentsky:show-archived"));
      return;
    }
    setPage(next);
  }, []);
  useEffect(() => bindPages(showPage), [showPage]);
  // Pages registered with `keep`, mounted once shown, hovered in the sidebar or warmed when the app is idle, and hidden while elsewhere.
  const kept = useRef(new Map());
  const shownPage = useRef(null);
  const keptScope = useRef(null);
  const [, keepRedraw] = useState(0);
  const [options, setOptions] = useState(null);
  const [optionsError, setOptionsError] = useState(null);
  useMemo(() => learnEngineNames(options), [options]);
  const [wanted, setWanted] = useState(storedChoice);
  const [newChatFocus, setNewChatFocus] = useState(0);
  const [setupStep, setSetupStep] = useState(() => (stored(ONBOARDED_KEY) === "1" ? null : 1));
  // Local agents and chats (independent of sign-in).
  const [localDetect, setLocalDetect] = useState(null);
  const changeLocalFolder = async (chatId, folder) => {
    try {
      await bridge.local.updateFolder({ chatId, folder });
      setLocalChats((list) => (list ?? []).map((entry) => entry.chatId === chatId ? { ...entry, folder } : entry));
      setFolderGone((current) => ({ ...current, [chatId]: false }));
      setErrors((current) => ({ ...current, [chatId]: null }));
    } catch (cause) {
      setErrors((current) => ({ ...current, [chatId]: cause.message }));
    }
  };
  const started = useRef(new Set());
  const stopAfterStart = useRef(new Set());
  const initialGoalRequests = useRef(new Map());
  const deliveries = useRef(new Map());
  const [goalDrafts, setGoalDrafts] = useState({});
  const localTurns = useRef(new Map());
  const liftRef = useRef(() => {});
  const continuedRef = useRef(() => {});
  const continuedChats = useRef(new Map());
  const liftContexts = useRef(new Map());
  const liftNotices = useRef(new Map());
  const openedChats = useRef(new Set());
  useEffect(() => {
    const slot = statusLayer("call");
    render(html`<${MeetingLive} />`, slot);
    return () => render(null, slot);
  }, []);
  useEffect(() => {
    retireNotices(({ view, kind }) => view?.id === selected || (kind === "needs_you" && view?.view === "chat" && chats?.some((chat) => chat.id === view.id && chat.attention !== "needs_you")));
  }, [chats, selected]);
  const live = useRef({ chats: null, selected: null, localChats: null, threads: {} });
  live.current = { chats, selected, localChats, threads, page, draftKey: NEW, authGeneration: auth?.generation };
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const signedIn = auth?.signedIn === true;
  const firstGeneration = useRef(undefined);
  if (auth && firstGeneration.current === undefined) firstGeneration.current = auth.generation;
  const bootReadUsable = (workspace) => bootReads !== null && workspace === bootReads.workspace && live.current.authGeneration === firstGeneration.current;
  useEffect(() => {
    if (!signedIn) return;
    return listenLegacyRecovery({ bridge, storage: draftStore, identity: () => ({
      userId: draftAccountRef.current?.userId,
      localCredentialId: draftAccountRef.current?.localCredentialId,
      generation: live.current.authGeneration,
    }) });
  }, [signedIn, draftAccountKey, auth?.generation]);
  const accountEmail = signedIn ? auth?.email ?? null : null;
  const accountRef = useRef(accountEmail);
  accountRef.current = accountEmail;
  useEffect(() => {
    if (requestedNewKey !== NEW) {
      const url = new URL(window.location.href);
      url.searchParams.set("draft", NEW);
      window.history.replaceState(null, "", url);
      setNewDraftKey(NEW);
    }
    draftStateScope.current = draftAccountKey;
    setDraftState(readDrafts(draftStore(), Date.now(), draftAccount));
  }, [draftAccountKey, NEW, requestedNewKey]);
  const optionsReads = useRef(0);
  // The agents New chat offers, fresh from the server and kept for the next launch or window.
  const fetchOptions = useCallback((cached = false) => {
    const email = accountRef.current;
    const workspace = currentWorkspace();
    const generation = live.current.authGeneration;
    const read = ++optionsReads.current;
    const isCurrent = () => read === optionsReads.current && cloudMode.current === false && workspace === currentWorkspace() && generation === live.current.authGeneration && email === accountRef.current;
    const early = bootReadUsable(workspace) ? takeBootRead("options", () => true) : null;
    return (early ?? bridge.composer.options()).then(
      (list) => { if (!isCurrent()) return; setOptions(list); setOptionsError(null); writeComposerOptions(draftStore(), email, list, workspace); },
      (cause) => { if (isCurrent() && !cached) setOptionsError(cause ?? new Error()); },
    );
  }, []);

  // Thread key for a local chat: its chatId (no cloud sessionId).
  const localThreadKey = (chatId) => `local:${chatId}`;

  const streamed = useRef(null);
  streamed.current ??= createEventBatch((batch) => setThreads((current) => {
    const next = { ...current };
    for (const [key, events] of batch) next[key] = events.reduce(applyEvent, next[key] ?? emptyThread());
    return next;
  }));
  const updateThread = useCallback((sessionId, change) => {
    streamed.current.flush();
    setThreads((current) => ({ ...current, [sessionId]: change(current[sessionId] ?? emptyThread()) }));
  }, []);
  const setError = useCallback((key, message) => setErrors((current) => ({ ...current, [key]: message })), []);

  const loadLocalHistory = useCallback((chatId) => {
    if (!refused.current.has(chatId)) setError(chatId, null);
    return bridge.local.open({ chatId }).then(
      ({ events, earlier }) => updateThread(localThreadKey(chatId), (thread) => mergeTail(thread, events, null, earlier)),
      (cause) => setError(chatId, cause.message),
    );
  }, [updateThread, setError]);

  const joinEarlier = useCallback((key, before, events, earlier) => {
    const held = live.current.threads[key];
    const joined = held?.earlier === before ? mergeEarlier(held, events, earlier) : null;
    return new Promise((done) => setTimeout(() => {
      updateThread(key, (thread) => {
        if (thread.earlier !== before) return thread;
        return thread === held && joined ? joined : mergeEarlier(thread, events, earlier);
      });
      done();
    }, 0));
  }, [updateThread]);

  const loadLocalEarlier = useCallback((chatId, before) => bridge.local.open({ chatId, before }).then(
    ({ events, earlier }) => joinEarlier(localThreadKey(chatId), before, events, earlier),
    (cause) => setError(chatId, cause.message),
  ), [joinEarlier, setError]);

  const openCloudChat = useCallback((chatId, showsHistory = false) => {
    openedChats.current.add(chatId);
    if (!refused.current.has(chatId)) setError(chatId, null);
    return bridge.chats.open({ id: chatId }).then(
      (opened) => setChats((list) => (list ?? []).map((chat) => (chat.id === chatId && (!opened?.id || opened.id === chatId) ? { ...chat, continuedOnMac: opened.continuedOnMac ?? null, sessionId: opened.sessionId, agentType: opened.agentType ?? chat.agentType, llm: opened.llm, reasoningEffort: opened.reasoningEffort, interactionMode: opened.interactionMode, experience: opened.experience } : chat))),
      (cause) => {
        openedChats.current.delete(chatId);
        if (!showsHistory) setError(chatId, goneNotice(chatId, cause) ?? cause.message);
      },
    );
  }, [setError]);

  const select = useCallback((id) => {
    setPage(null);
    setSelected(id);
    store(SELECTED_KEY, id);
    if (id === null) {
      setNewChatFocus((count) => count + 1);
      return;
    }
    setLocalMarks((current) => clearLocal(current, id));
  }, []);

  const adopt = useCallback((chat) => {
    started.current.add(chat.id);
    openedChats.current.add(chat.id);
    setChats((list) => [chat, ...(list ?? []).filter((entry) => entry.id !== chat.id)]);
    select(chat.id);
  }, [select]);

  const newChat = useCallback(() => select(null), [select]);

  const chatReads = useRef(0);
  const refreshChats = useCallback(() => {
    const read = ++chatReads.current;
    if (macOnlyMode === null) return;
    if (macOnlyMode) { setChats([]); setChatsError(null); return; }
    const workspace = currentWorkspace();
    const generation = live.current.authGeneration;
    const isCurrent = () => read === chatReads.current && generation === live.current.authGeneration && cloudMode.current === false && workspace === currentWorkspace();
    ((bootReadUsable(workspace) ? takeBootRead("chats", () => true) : null) ?? bridge.chats.list({ workspace, includes: live.current.selected })).then(
      (list) => {
        if (!isCurrent()) return;
        const listed = new Set(list.map((chat) => chat.id));
        setChats((current) => [...(current ?? []).filter((chat) => started.current.has(chat.id) && !listed.has(chat.id)), ...list.map((chat) => {
          const known = current?.find((entry) => entry.id === chat.id);
          return { ...chat, ...(known?.requestTarget ? { requestTarget: known.requestTarget } : {}), ...(known?.continuedOnMac ? { continuedOnMac: known.continuedOnMac } : {}) };
        })]);
        setChatsError(null);
      },
      (cause) => {
        if (!isCurrent()) return;
        if (cause?.code === "workspace_unavailable" && currentWorkspace()) chooseWorkspace("");
        else setChatsError(cause.message);
      },
    );
  }, [macOnlyMode]);

  useEffect(() => {
    if (auth?.signedIn === false && currentWorkspace()) chooseWorkspace("");
  }, [auth]);

  const loadHistory = useCallback((chatId, sessionId) => {
    if (!refused.current.has(chatId)) setError(chatId, null);
    const early = bootReadUsable(currentWorkspace()) ? takeBootRead("history", (entry) => entry.chatId === chatId && entry.sessionId === sessionId) : null;
    return (early ?? bridge.sessions.history({ id: sessionId, tail: true })).then(
      ({ events, session, earlier }) => {
        setChats((list) => (list ?? []).map((chat) => (chat.id === chatId ? { ...chat, continuedOnMac: session?.continuedOnMac ?? null } : chat)));
        updateThread(sessionId, (thread) => mergeTail(thread, events, session, earlier));
      },
      (cause) => setError(chatId, goneNotice(chatId, cause) ?? cause.message),
    );
  }, [updateThread, setError]);

  const loadEarlier = useCallback((chatId, sessionId, before) => bridge.sessions.history({ id: sessionId, before }).then(
    ({ events, earlier }) => joinEarlier(sessionId, before, events, earlier),
    (cause) => setError(chatId, goneNotice(chatId, cause) ?? cause.message),
  ), [joinEarlier, setError]);

  const watching = useRef(new Set());
  const warmed = useRef(new Set());
  const warm = useCallback((chat) => {
    const sessionId = chat?.sessionId;
    if (!sessionId || chat.local || warmed.current.has(sessionId) || live.current.threads[sessionId]?.loaded) return;
    warmed.current.add(sessionId);
    bridge.sessions.history({ id: sessionId, tail: true }).then(
      ({ events, session, earlier }) => updateThread(sessionId, (thread) => mergeTail(thread, events, session, earlier)),
      () => warmed.current.delete(sessionId),
    );
  }, [updateThread]);

  const prefill = useCallback((text) => {
    if (newDraft.current && newDraft.current !== text) {
      void bridge.app.openWindow({ prefill: text }).catch((cause) => bridge.threads.alert({ title: t("Could not open the requested chat"), message: cause.message }));
      return;
    }
    select(null);
    setDrafts((existing) => ({ ...existing, [NEW]: text }));
  }, [select, NEW, setDrafts]);

  const navHistory = useRef(null);
  const navScope = useRef(null);
  const historyScope = `${auth?.generation ?? 0}:${workspace}`;
  useEffect(() => {
    const here = locationOf(page, selected);
    navHistory.current = navHistory.current && navScope.current === historyScope ? visit(navHistory.current, here) : startHistory(here);
    navScope.current = historyScope;
  }, [page, selected, historyScope]);
  const moveTo = useCallback((moved) => {
    if (!moved) return false;
    navHistory.current = moved.history;
    setPage(moved.location.page);
    setSelected(moved.location.selected);
    store(SELECTED_KEY, moved.location.selected);
    return true;
  }, []);
  const stepHistory = useCallback((by) => { if (navHistory.current) moveTo(step(navHistory.current, by)); }, [moveTo]);
  const leaveSettings = useCallback(() => {
    if (!navHistory.current || !moveTo(leave(navHistory.current, "settings"))) setPage(null);
  }, [moveTo]);

  const go = useCallback((target) => {
    if (target.panelTab && target.id) openTabWhenShown(target.id, target.panelTab);
    if (target.view === "back") stepHistory(-1);
    else if (target.view === "forward") stepHistory(1);
    else if (target.view === "toggle-rail") toggleRailCollapsed();
    else if (target.view === "toggle-panel") toggleDockPanel();
    else if (target.view === "panel-tab") panelTabCommand(target.action);
    else if (target.view === "panel") panelCommand(target);
    else if (target.view === "document") openDockDocument(target.source, target.label ?? "", { agent: true });
    else if (target.view === "workspace") void chooseWorkspace(target.slug).catch(() => {});
    else if (target.view === "new") {
      select(null);
      if (target.prefill) setDrafts((existing) => ({ ...existing, [NEW]: existing[NEW] ? `${existing[NEW]}\n${target.prefill}` : target.prefill }));
    }
    else if (target.view === "settings") showPage({ id: "settings", payload: target.section ? { section: target.section } : null });
    else if (target.view === "search") togglePalette();
    else if (target.view === "market") setPage({ id: "market", payload: null });
    else if (target.view === "page") showPage({ id: target.id, payload: target.payload ?? null });
    else if (target.view === "session") {
      const chat = live.current.chats?.find((entry) => entry.sessionId === target.id);
      if (chat) select(chat.id);
      else setPendingSession(target.id);
    } else if (target.view === "chat" || target.view === "local") select(target.id);
  }, [select, showPage, stepHistory]);

  useEffect(() => {
    if (!pendingSession || !chats) return;
    const chat = chats.find((entry) => entry.sessionId === pendingSession);
    setPendingSession(null);
    if (chat) select(chat.id);
    else void openTeamThread({ id: pendingSession, title: t("Chat") });
  }, [pendingSession, chats, select]);

  const earlyPrefill = useRef(null);
  useEffect(() => {
    earlyPrefill.current = bridge.app.takePrefill().then((taken) => ({ taken }), (failure) => ({ failure }));
  }, []);
  useEffect(() => {
    readAuth();
    bridge.app.info().then(setInfo);
    // Load local agents and chats on every mount (independent of sign-in).
    // A sign-in made in Terminal shows up when the window is next focused.
    let localRead = 0;
    const detectLocal = () => {
      const read = ++localRead;
      return bridge.local.detect().then((next) => { if (read === localRead) setLocalDetect(next); }).catch(() => {});
    };
    detectLocal();
    window.addEventListener("focus", detectLocal);
    bridge.local.list().then((list) => setLocalChats(list ?? [])).catch(() => {});
    const stops = [
      () => { localRead++; window.removeEventListener("focus", detectLocal); },
      onNavigateRequest(go),
      bridge.on("auth:sign-in-link", ({ url }) => setSignInLink(url)),
      bridge.on("auth:changed", (next) => { if (!next.signingIn) setSignInLink(null); retireDraftAttachments(next); live.current.authGeneration = next.generation; setAuth(next); setLocalDetect(null); detectLocal(); }),
      bridge.on("permissions:needed", ({ kind } = {}) => { if (typeof kind === "string" && !declinedGrants.current.has(kind)) setNeededGrant(kind); }),
      bridge.on("local:install", ({ engine, name, status, message } = {}) => {
        const key = `local-install:${engine}`;
        if (status === "installing") notify(t("Installing {name} on this Mac…", { name }), { key, duration: 0 });
        else if (status === "installed") { notify(t("{name} is installed.", { name }), { key }); detectLocal(); }
        else if (status === "failed") notify(t("Could not install {name} on this Mac.", { name }), { key, tone: "danger", detail: message || null });
      }),
      bridge.on("navigate", go),
      bridge.on("notice:pop", ({ key, kind, tone, action, holdMs, title, body, view, covers, popup = true, chime = null }) => {
        const { selected, page: open } = live.current;
        // A person reading the very chat, or a chat already showing the same notice, hears and sees nothing more.
        if (view && !open && selected === view.id) return;
        if (covers && !open && pressureNotices().some((notice) => notice.chatId === selected && notice.kind === covers)) return;
        if (chime) void bridge.permissions.chime({ kind: chime }).catch(() => {});
        if (popup) notify(title, { key, tone, translated: true, duration: holdMs, detail: body || null, about: { kind, view, covers }, action: view ? { label: t(action ?? "Open chat"), primary: true, onClick: () => go(view) } : null });
      }),
      bridge.on("task:prefill", prefill),
      bridge.on("chats:changed", ({ removed, renamed, title }) => setChats((current) => (current ?? [])
        .filter((chat) => chat.id !== removed)
        .map((chat) => (chat.id === renamed ? { ...chat, title } : chat)))),
      bridge.on("session:connection", ({ sessionId, state }) => updateThread(sessionId, (thread) => withConnection(thread, state))),
      bridge.on("session:event", ({ sessionId, event }) => {
        streamed.current.add(sessionId, event);
        const chat = live.current.chats?.find((entry) => entry.sessionId === sessionId);
        if (event.type === "session.show" && chat?.id === live.current.selected) showInDock(event);
        if (event.type === "session.status_running" && chat) void loadHistory(chat.id, sessionId);
        if (event.type === "session.status_idle" && chat) setTimeout(refreshChats, IDLE_REFRESH_MS);
      }),
      bridge.on("local:event", ({ chatId, event, unattended }) => {
        if (live.current.localChats && !live.current.localChats.some((entry) => entry.chatId === chatId)) bridge.local.list().then(setLocalChats).catch(() => {});
        streamed.current.add(localThreadKey(chatId), event);
        if (event.type === "session.status_running") setLocalMarks((current) => clearLocal(current, chatId));
        if (event.type === "session.status_idle" && chatId !== live.current.selected && !unattended) {
          setLocalMarks((current) => markLocal(current, chatId, "done"));
        }
      }),
      bridge.on("local:pressure", ({ chatId, notice }) => notePressure(chatId, notice)),
      bridge.on("local:pressure-lift", ({ chatId }) => { select(chatId); void liftRef.current(chatId); }),
      bridge.on("local:done", ({ chatId, cliSessionId, stopped, continuedIn, workspace }) => {
        localTurns.current.delete(chatId);
        if (continuedIn) continuedRef.current(chatId, continuedIn, workspace);
        clearRunPressure(chatId);
        const key = localThreadKey(chatId);
        if (stopped) {
          updateThread(key, (thread) => {
            const next = thread.status === "running" ? applyEvent(thread, { type: "user.interrupt", id: `stop:local:${chatId}:${Date.now()}` }) : thread;
            return { ...next, status: "idle", activity: "" };
          });
        }
        setLocalChats((list) => (list ?? []).map((entry) => entry.chatId === chatId ? { ...entry, cliSessionId, updatedAt: Date.now() } : entry));
        if (!continuedIn) bridge.local.list().then(setLocalChats).catch(() => {});
      }),
      bridge.on("local:error", ({ chatId, message, code }) => {
        clearRunPressure(chatId);
        if (chatId !== live.current.selected) setLocalMarks((current) => markLocal(current, chatId, "failed"));
        const key = localThreadKey(chatId);
        updateThread(key, (thread) => ({ ...thread, status: "idle", activity: "" }));
        const turn = localTurns.current.get(chatId);
        if (turn) {
          restoreDraft(chatId, turn.text, turn.revision);
          refuse(chatId, new Error(message), true);
        } else setErrors((current) => ({ ...current, [chatId]: { message, messageInThread: true } }));
        setFolderGone((current) => ({ ...current, [chatId]: code === "folder_gone" }));
      }),
      bridge.on("thisMac:changed", () => setErrors({})),
    ];
    return () => stops.forEach((stop) => stop());
  }, [go, prefill, updateThread, loadHistory]);

  useEffect(() => {
    // Credential replacement is a new account even when signedIn stays true.
    openedChats.current.clear();
    started.current.clear();
    watching.current.clear();
    warmed.current.clear();
    continuedChats.current.clear();
    liftContexts.current.clear();
    for (const dismiss of liftNotices.current.values()) dismiss();
    liftNotices.current.clear();
    setChats(null);
    streamed.current.flush();
    setThreads((current) => Object.fromEntries(Object.entries(current).filter(([key]) => key.startsWith("local:"))));
    setOptions(null);
    if (!signedIn) return undefined;
    let active = true;
    refreshChats();
    const takenFor = auth?.generation;
    // The main process hands each window's request over once, so a re-run of this effect while it is on its way must not drop it.
    const asked = earlyPrefill.current ?? bridge.app.takePrefill().then((taken) => ({ taken }), (failure) => ({ failure }));
    earlyPrefill.current = null;
    asked.then(({ taken, failure }) => {
      if (failure) throw failure;
      return taken;
    }).then(({ view, prefill: text, grant, files }) => {
      if (takenFor !== live.current.authGeneration) return;
      setPrefillTaken(true);
      if (typeof grant === "string") setNeededGrant(grant);
      if (text) prefill(text);
      else if (view) go(view);
      if (files?.length) stageDockFiles(files.map((file) => new File([file.bytes], file.name)));
    }).catch((cause) => { setPrefillTaken(true); bridge.threads.alert({ title: t("Could not open the requested chat"), message: cause.message }).catch(() => {}); });
    // Last launch's agents show at once; the server's answer replaces them, and a failure behind them stays quiet.
    const loadOptions = (cached = false) => {
      if (macOnlyMode !== false) { setOptionsError(null); return; }
      return fetchOptions(cached);
    };
    const kept = macOnlyMode === false ? readComposerOptions(draftStore(), accountRef.current, currentWorkspace()) : null;
    if (kept) setOptions(kept);
    loadOptions(Boolean(kept));
    if (macOnlyMode === false) bridge.app.prefetch({ pages: ["plugins", "files", "market", "settings"] }).catch(() => {});
    requestIdleCallback(warmEditors, { timeout: 5000 });
    const stopRefreshed = bridge.onRefreshed(["threads", "composer", "agents"], (family) => { if (family === "threads") refreshChats(); else if (family === "composer") loadOptions(true); else void refreshSavedAgents(); });
    const onFocus = () => { refreshChats(); if (optionsRef.current === null) loadOptions(); };
    window.addEventListener("focus", onFocus);
    const timer = setInterval(refreshChats, 30000);
    return () => { active = false; optionsReads.current++; clearInterval(timer); stopRefreshed(); window.removeEventListener("focus", onFocus); };
  }, [signedIn, accountEmail, auth?.generation, refreshChats, go, prefill, macOnlyMode, fetchOptions, workspace]);

  // Switching workspace lists only that workspace's chats, as the web's rail does.
  useEffect(() => onWorkspaceChanged((slug) => {
    optionsReads.current++;
    setWorkspace(slug);
    started.current.clear();
    setChats(null);
    refreshChats();
  }), [refreshChats]);

  useEffect(() => {
    if (!selectionExists(selected, chats, localChats)) {
      // Removing a completed local row must not navigate away from Settings.
      if (page) { setSelected(null); store(SELECTED_KEY, null); }
      else select(null);
    }
  }, [chats, localChats, selected, select, page]);

  // A selected id can be a cloud chat or a local chat.
  const localCurrent = localChats?.find((chat) => chat.chatId === selected) ?? null;
  const current = localCurrent ? { id: localCurrent.chatId, title: localCurrent.title ?? t("Local chat"), agentType: localCurrent.agent, local: true, localMeta: localCurrent, readOnly: Boolean(localCurrent.lifted), sessionId: null, llm: null, agentCount: 1, updatedAt: new Date(localCurrent.updatedAt ?? 0).toISOString(), working: false, statusLine: null, pinned: false, archived: false, attention: null, agents: [] }
    : skyConversation(chats?.find((chat) => chat.id === selected) ?? null);
  const currentId = current?.id ?? null;
  // The rail marks the chat the main area shows: a selection whose chat is not in the list reads as New chat there too.
  const railSelected = currentId ?? (chats === null ? selected : null);
  useEffect(() => {
    if (selected && !current && chats) refreshChats();
  }, [selected]);
  const currentSession = current?.local ? null : (current?.sessionId ?? null);
  useEffect(() => {
    if (macOnlyMode === null || auth === null) return;
    const selectedChat = currentSession ? { chatId: currentId, sessionId: currentSession } : null;
    store(BOOT_HINT_KEY, JSON.stringify({ cloud: macOnlyMode === false, signedIn, workspace: currentWorkspace(), selected: selectedChat }));
  }, [macOnlyMode, auth === null, signedIn, workspace, currentId, currentSession]);
  const localKey = current?.local ? localThreadKey(currentId) : null;
  const currentLoaded = localKey ? threads[localKey]?.loaded === true
    : (currentSession ? threads[currentSession]?.loaded === true : false);
  useMarkSeen(signedIn && !page && !current?.local && !current?.pending ? current : null, refreshChats);

  // Load local chat history when a local chat is selected.
  useEffect(() => {
    if (!current?.local || !currentId) return;
    if (live.current.threads[localThreadKey(currentId)]?.loaded) return;
    void loadLocalHistory(currentId);
  }, [current?.local, currentId, signedIn, loadLocalHistory]);

  useEffect(() => {
    if (!signedIn || !currentId || current?.local || current?.pending) return;
    if (!openedChats.current.has(currentId)) {
      void openCloudChat(currentId, Boolean(currentSession));
    }
    if (!currentSession) return;
    bridge.sessions.watch({ id: currentSession }).catch(() => {});
    const unwatched = !watching.current.has(currentSession);
    watching.current.add(currentSession);
    if (!currentLoaded || unwatched) void loadHistory(currentId, currentSession);
  }, [signedIn, currentId, currentSession, currentLoaded, loadHistory, openCloudChat, current?.local]);

  const reconnected = useRef({});
  useEffect(() => {
    for (const chat of chats ?? []) {
      const thread = chat.sessionId ? threads[chat.sessionId] : null;
      if (!thread) continue;
      const before = reconnected.current[chat.sessionId];
      reconnected.current[chat.sessionId] = thread.connection;
      if (before === "retrying" && thread.connection === "open") void loadHistory(chat.id, chat.sessionId);
    }
  }, [chats, threads, loadHistory]);

  const turnStatus = useRef({});
  useEffect(() => {
    for (const chat of chats ?? []) {
      const thread = chat.sessionId && watching.current.has(chat.sessionId) ? threads[chat.sessionId] : null;
      if (!thread) continue;
      const before = turnStatus.current[chat.sessionId];
      turnStatus.current[chat.sessionId] = thread.status;
      if (before === "running" && thread.status === "idle") void loadHistory(chat.id, chat.sessionId);
    }
  }, [chats, threads, loadHistory]);

  const agentName = useCallback((chat) => options?.find((entry) => entry.agentType === chat.agentType)?.name ?? chat.agentType, [options]);
  const modelName = (chat) => options?.find((entry) => entry.agentType === chat.agentType)?.models.find((entry) => entry.id === chat.llm)?.name ?? chat.llm;

  const { previews, working, ordered } = useMemo(() => {
    const lines = {};
    const busy = new Set();
    for (const chat of chats ?? []) {
      const onlyWarmed = warmed.current.has(chat.sessionId) && !watching.current.has(chat.sessionId);
      const thread = chat.sessionId && !onlyWarmed ? threads[chat.sessionId] : null;
      const last = thread ? preview(thread) : null;
      if (last) lines[chat.id] = last;
      const known = thread && (thread.loaded || thread.items.length);
      if (known ? thread.status === "running" || thread.status === "provisioning" : chat.working) busy.add(chat.id);
    }
    const stamp = (chat) => new Date(lines[chat.id]?.at ?? chat.updatedAt ?? 0).getTime();
    const list = chats === null ? null : [...chats].sort((a, b) => stamp(b) - stamp(a));
    return { previews: lines, working: busy, ordered: list };
  }, [chats, threads]);
  useEffect(() => {
    const running = (localChats ?? []).filter((entry) => threads[localThreadKey(entry.chatId)]?.status === "running").map((entry) => entry.chatId);
    publishChatActivity({ working: [...working, ...running], errors, ignore: NEW });
  }, [working, localChats, threads, errors, NEW]);

  const warmKey = (ordered ?? []).filter((chat) => chat.sessionId && !chat.local && chat.id !== selected).slice(0, WARM_CHATS).map((chat) => chat.id).join(" ");
  useEffect(() => {
    if (!signedIn || !warmKey) return undefined;
    const firsts = warmKey.split(" ").map((id) => live.current.chats?.find((chat) => chat.id === id)).filter(Boolean);
    const stops = firsts.map((chat, rank) => {
      let idle = null;
      const start = setTimeout(() => { idle = requestIdleCallback(() => warm(chat)); }, rank * WARM_STAGGER_MS);
      return () => { clearTimeout(start); if (idle !== null) cancelIdleCallback(idle); };
    });
    return () => stops.forEach((stop) => stop());
  }, [signedIn, warmKey, warm]);

  const [savedAgents, setSavedAgents] = useState([]);
  useEffect(() => (signedIn ? watchSavedAgents(setSavedAgents) : undefined), [signedIn, auth?.generation, workspace]);
  useEffect(() => onContinueHereRequested(async (chat) => {
    const generation = live.current.authGeneration;
    const moving = notify(t("Moving “{title}” to this Mac…", { title: chat.title }), { duration: 0 });
    try {
      const entry = await bridge.local.continueHere({ threadId: chat.id, sessionId: chat.sessionId, agentType: chat.agentType, title: chat.title });
      moving?.();
      if (generation !== live.current.authGeneration || !entry) return;
      setLocalChats(await bridge.local.list().catch(() => null) ?? [entry]);
      select(entry.chatId);
    } catch (cause) {
      moving?.();
      console.warn("[continue-here]", cause);
      await bridge.threads.alert({ title: t("Could not continue this chat on this Mac"), message: t(continueHereFailure(cause)) }).catch(() => {});
    }
  }), [select]);
  const [hasOwnAgents, setHasOwnAgents] = useState(null);
  useEffect(() => {
    if (!signedIn || setupStep === null) { setHasOwnAgents(null); return undefined; }
    let live = true;
    bridge.agents.composer().then((list) => { if (live) setHasOwnAgents(list.length > 0); }, () => { if (live) setHasOwnAgents(true); });
    return () => { live = false; };
  }, [signedIn, setupStep]);
  const offered = useMemo(() => withSavedAgents(options, savedAgents), [options, savedAgents]);
  const allowance = usePlanAllowance(signedIn);
  const planned = useMemo(() => planChoice(offered ?? [], allowance.plans, allowance.spent), [offered, allowance]);
  const choice = useMemo(() => resolveChoice(offered, wanted, planned), [offered, wanted, planned]);
  const choose = (change) => {
    const next = { ...wanted, ...change };
    setWanted(next);
    store(CHOICE_KEY, JSON.stringify(next));
  };

  const send = async (chat, text, extra = {}) => {
    const revision = draftEdits.current.get(chat.id) ?? 0;
    if (chat.local) {
      setError(chat.id, null);
      const key = localThreadKey(chat.id);
      localTurns.current.set(chat.id, { text, revision });
      updateThread(key, (thread) => addUserMessage(thread, text));
      if (!extra.preserveDraft) setDrafts((existing) => ({ ...existing, [chat.id]: "" }));
      try {
        await bridge.local.start({
          chatId: chat.id,
          agent: chat.agentType,
          folder: chat.localMeta?.folder,
          text,
          cliSessionId: chat.localMeta?.cliSessionId ?? null,
          ...(extra.interactionMode ? { interactionMode: extra.interactionMode } : {}),
        });
      } catch (cause) {
        updateThread(key, (thread) => ({ ...thread, items: thread.items.filter((item) => !(item.pending && item.text === text)), status: "idle", activity: "" }));
        restoreDraft(chat.id, text, revision);
        refuse(chat.id, cause);
        throw cause;
      }
      return;
    }
    try {
      setError(chat.id, null); // clear any stale error (e.g. "folder no longer available") before the new attempt
      setMacAsks((current) => (current[chat.id] ? { ...current, [chat.id]: null } : current));
      updateThread(chat.sessionId, (thread) => (text ? addUserMessage(thread, text) : { ...thread, status: "running", activity: "Thinking" }));
      setDrafts((existing) => ({ ...existing, [chat.id]: "" }));
      const delivery = sendDelivery(deliveries.current.get(chat.id), { text, files: extra.files, scope: JSON.stringify([extra.context ?? null, extra.interactionMode ?? null, extra.columnIds ?? null]) });
      deliveries.current.set(chat.id, delivery);
      await bridge.sessions.send({ chatId: chat.id, deliveryId: delivery.id, text, files: extra.files, ...(extra.context ? { context: extra.context } : {}), ...(extra.interactionMode ? { interactionMode: extra.interactionMode } : {}), ...(Array.isArray(extra.columnIds) ? { columnIds: extra.columnIds } : sendTarget(chat)) });
      deliveries.current.delete(chat.id);
      refused.current.delete(chat.id);
      setError(chat.id, null);
      if (chat.continuedOnMac) setChats((list) => (list ?? []).map((entry) => (entry.id === chat.id ? { ...entry, continuedOnMac: null } : entry)));
      void loadHistory(chat.id, chat.sessionId);
    } catch (cause) {
      updateThread(chat.sessionId, (thread) => ({ ...thread, items: thread.items.filter((item) => !(item.pending && item.text === text)), status: "idle", activity: "" }));
      restoreDraft(chat.id, text, revision);
      const gone = goneNotice(chat.id, cause);
      if (gone) setError(chat.id, gone);
      else if (cause?.code === "runs_on_mac") {
        setMacAsks((current) => ({ ...current, [chat.id]: { question: cause.message, text, files: extra.files } }));
        bridge.sessions.mirrorFolder({ chatId: chat.id }).then(
          (folder) => setMacAsks((current) => (current[chat.id]?.text === text ? { ...current, [chat.id]: { ...current[chat.id], folder: folder ?? null } } : current)),
          () => {},
        );
      }
      else refuse(chat.id, cause);
      if (cause?.code === "continued_on_mac") void openCloudChat(chat.id, true);
      noteRefusal(chat.id, cause);
      throw cause;
    }
  };

  const answerMacAsk = (chat, yes) => {
    const ask = macAsks[chat.id];
    if (!ask) return Promise.resolve();
    if (!yes) { setMacAsks((current) => ({ ...current, [chat.id]: null })); return Promise.resolve(); }
    return bridge.sessions.continueMirrored({ chatId: chat.id, text: ask.text, files: ask.files }).then(() => {
      setMacAsks((current) => ({ ...current, [chat.id]: null }));
      setDrafts((existing) => ({ ...existing, [chat.id]: "" }));
      void openCloudChat(chat.id, true);
    });
  };

  const start = async (text, extra = {}, onStartFailure = null) => {
    if (extra.experience) {
      const draftKey = NEW;
      const selection = extra.experience;
      const owner = draftAccount;
      const workspace = currentWorkspace();
      const generation = live.current.authGeneration;
      const originalView = { selected: live.current.selected, page: live.current.page };
      const revision = draftEdits.current.get(draftKey) ?? 0;
      const previous = selection.attempt;
      if (previous && previous.workspace !== workspace) {
        const cause = new Error("This task was started in another workspace. Switch back to retry it, or edit the task to start a new one here.");
        refuse(draftKey, cause);
        throw cause;
      }
      const attempt = previous?.text === text ? previous : { requestId: crypto.randomUUID(), text, workspace };
      const frozen = { ...selection, attempt };
      if (!writeDraftExperience(draftStore(), draftKey, text, frozen, Date.now(), owner)) {
        const cause = new Error("This task could not be saved. Try again before starting it.");
        refuse(draftKey, cause);
        throw cause;
      }
      redrawExperience(count => count + 1);
      let changed = false;
      const stop = onWorkspaceChanged(() => { changed = true; });
      const sameScope = () => !changed && currentWorkspace() === workspace && live.current.authGeneration === generation;
      setError(draftKey, null);
      try {
        const chat = await bridge.market.experience({ experience: selection.experience, title: selection.title, text: attempt.text, requestId: attempt.requestId, workspace });
        if (!sameScope()) return;
        if (typeof chat?.id !== "string" || !chat.id) throw new Error("The experience did not return a chat. Try again.");
        started.current.add(chat.id);
        writeDraftExperience(draftStore(), draftKey, text, { ...frozen, attempt: { ...attempt, playgroundId: chat.id, ...(chat.sessionId ? { sessionId: chat.sessionId } : {}) } }, Date.now(), owner);
        redrawExperience(count => count + 1);
        try {
          const canOpen = () => sameScope() && live.current.draftKey === draftKey && live.current.selected === originalView.selected && live.current.page === originalView.page;
          const opened = canOpen() && await openStarted(chat.id, { workspace, canOpen });
          if (opened && sameScope() && (draftEdits.current.get(draftKey) ?? 0) === revision) setDrafts(current => ({ ...current, [draftKey]: "" }));
        } catch {
          throw Object.assign(new Error("Your chat started but could not be opened. Open the created chat, or retry with the saved request."), { playgroundId: chat.id, sessionId: chat.sessionId });
        }
      } catch (cause) {
        if (!sameScope()) throw cause;
        if (cause.playgroundId) {
          writeDraftExperience(draftStore(), draftKey, text, { ...frozen, attempt: { ...attempt, playgroundId: cause.playgroundId, ...(cause.sessionId ? { sessionId: cause.sessionId } : {}) } }, Date.now(), owner);
          redrawExperience(count => count + 1);
        }
        refuse(draftKey, cause);
        throw cause;
      } finally {
        stop();
      }
      return;
    }
    // Starting a local agent chat.
    if (extra.localAgent) {
      const { agent, folder, picked, model = null, effort = null, permissionMode, interactionMode = null, goal = false } = extra.localAgent;
      const chatId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const key = localThreadKey(chatId);
      const revision = draftEdits.current.get(chatId) ?? 0;
      localTurns.current.set(chatId, { text, revision });
      const localEntry = { chatId, agent, folder, title: pendingTitle(text), updatedAt: Date.now(), cliSessionId: null, model, effort };
      localDraftIds.current.add(chatId);
      setLocalChats((list) => [localEntry, ...(list ?? [])]);
      updateThread(key, (thread) => addUserMessage(thread, text));
      if (!extra.handoff) setDrafts((existing) => ({ ...existing, [NEW]: "" }));
      setError(NEW, null);
      select(chatId);
      linkStartedChat(chatId, text);
      try {
        const started = await bridge.local.start({ chatId, agent, folder, picked, text, cliSessionId: null, model, effort, ...(permissionMode ? { permissionMode } : {}), ...(interactionMode ? { interactionMode } : {}), ...(goal ? { goal: true } : {}) });
        if (started?.folder && started.folder !== folder) setLocalChats((list) => (list ?? []).map((entry) => (entry.chatId === chatId ? { ...entry, folder: started.folder } : entry)));
      } catch (cause) {
        updateThread(key, (thread) => ({ ...thread, items: thread.items.filter((item) => !(item.pending && item.text === text)), status: "idle", activity: "" }));
        restoreDraft(chatId, text, revision);
        refuse(chatId, cause);
        throw cause;
      }
      return;
    }
    const revision = draftEdits.current.get(NEW) ?? 0;
    const owner = draftAccount;
    const workspace = currentWorkspace();
    const generation = live.current.authGeneration;
    let changed = false;
    const stop = onWorkspaceChanged(() => { changed = true; });
    const sameScope = () => !changed && workspace === currentWorkspace() && generation === live.current.authGeneration;
    const agentType = choice.agent.engineType ?? choice.agent.agentType;
    const comparison = comparedAgents();
    const startRequest = { ...extra, ...comparison, ...startWorkspace(), agentType, agentId: choice.agent.agentId, llm: choice.model.id, reasoningEffort: choice.effort ?? undefined, text };
    const goalDraftKey = JSON.stringify([owner, workspace, NEW]);
    const goalKey = extra.initialGoal ? JSON.stringify([owner, NEW, startRequest]) : null;
    const goalRequestId = goalKey ? initialGoalRequests.current.get(goalKey) ?? crypto.randomUUID() : null;
    if (goalKey) {
      if (!initialGoalRequests.current.has(goalKey) && initialGoalRequests.current.size >= 32) {
        stop();
        throw new Error("Finish retrying an existing goal before starting another.");
      }
      initialGoalRequests.current.set(goalKey, goalRequestId);
      setGoalDrafts(current => ({ ...current, [goalDraftKey]: true }));
    }
    const { text: _words, files: startFiles, secrets: _secrets, ...startOptions } = startRequest;
    const delivery = goalRequestId ? null : sendDelivery(deliveries.current.get(NEW), { text, files: startFiles, scope: JSON.stringify([workspace, startOptions]) }, () => crypto.randomUUID().replace(/-/g, ""));
    if (delivery) deliveries.current.set(NEW, delivery);
    const pendingId = `pending:${crypto.randomUUID()}`;
    const shown = { ...emptyThread(), ...(text ? addUserMessage(emptyThread(), text) : {}), status: "provisioning" };
    started.current.add(pendingId);
    setThreads((current) => ({ ...current, [pendingId]: shown }));
    setChats((list) => [{ id: pendingId, pending: true, title: pendingTitle(text), agentType, llm: choice.model.id, agentCount: 1, updatedAt: new Date().toISOString(), working: true, statusLine: null, sessionId: null, pinned: false, archived: false, attention: null }, ...(list ?? [])]);
    setError(NEW, null);
    clearRefusal(NEW);
    setDrafts((existing) => ({ ...existing, [NEW]: "" }));
    select(pendingId);
    const unpend = () => {
      started.current.delete(pendingId);
      setChats((list) => (list ?? []).filter((chat) => chat.id !== pendingId));
      setThreads(({ [pendingId]: _gone, ...rest }) => rest);
    };
    try {
      const chat = await bridge.sessions.start({ ...startRequest, requestId: goalRequestId ?? delivery.id });
      if (delivery) deliveries.current.delete(NEW);
      if (!sameScope()) { unpend(); return; }
      started.current.add(chat.id);
      linkStartedChat(chat.id, text);
      rememberLocalProject(chat.id, chat.localProject);
      if (goalKey) {
        initialGoalRequests.current.delete(goalKey);
        setGoalDrafts(current => { const next = { ...current }; delete next[goalDraftKey]; return next; });
      }
      clearCompared();
      setThreads(({ [pendingId]: painted, ...rest }) => ({ ...rest, [chat.sessionId]: { ...(rest[chat.sessionId] ?? painted ?? shown), status: "provisioning" } }));
      started.current.delete(pendingId);
      setChats((list) => [chat, ...(list ?? []).filter((entry) => entry.id !== pendingId && entry.id !== chat.id)]);
      if (live.current.selected === pendingId) select(chat.id);
      if (stopAfterStart.current.delete(pendingId)) void bridge.sessions.interrupt({ chatId: chat.id }).catch((cause) => setError(chat.id, cause.message));
    } catch (cause) {
      stopAfterStart.current.delete(pendingId);
      unpend();
      if (!sameScope()) {
        if (text.trim() && (draftPrincipals(owner).length || generation === live.current.authGeneration)) {
          const key = `new:${crypto.randomUUID()}`;
          writeDraft(draftStore(), key, text, Date.now(), owner);
          if (generation === live.current.authGeneration) setDraftState((current) => ({ ...current, [key]: text }));
        }
        throw cause;
      }
      restoreDraft(NEW, text, revision);
      if (live.current.selected === pendingId && !live.current.page) {
        select(null);
        onStartFailure?.();
      }
      refuse(NEW, cause);
      noteRefusal(NEW, cause);
      throw cause;
    } finally {
      stop();
    }
  };

  const chooseExperience = (entry) => {
    const metadata = { experience: entry.use.experience, title: entry.name, placeholder: entry.use.placeholder ?? "", examples: entry.examples ?? [] };
    const key = selectedExperience?.attempt ? `new:${crypto.randomUUID()}` : NEW;
    const text = newDraft.current;
    if (!writeDraftExperience(draftStore(), key, text, metadata, Date.now(), draftAccount)) {
      void bridge.threads.alert({ title: t("Could not select this experience"), message: t("The draft could not be saved. Try again.") });
      return;
    }
    if (key !== NEW) {
      setDraftState(current => ({ ...current, [key]: text }));
      live.current.draftKey = key;
      setNewDraftKey(key);
    }
    setError(key, null);
    clearRefusal(key);
    redrawExperience(count => count + 1);
    select(null);
    setNewChatFocus(count => count + 1);
  };
  const editExperienceDraft = (text, clear = false) => {
    if (!selectedExperience?.attempt) {
      if (clear && !writeDraftExperience(draftStore(), NEW, text, null, Date.now(), draftAccount)) { refuse(NEW, new Error(t("The draft could not be saved. Try again."))); return false; }
      editDraft(NEW, text);
      redrawExperience(count => count + 1);
      return true;
    }
    const key = `new:${crypto.randomUUID()}`;
    const { attempt: _attempt, ...selection } = selectedExperience;
    if (!writeDraftExperience(draftStore(), key, text, clear ? null : selection, Date.now(), draftAccount)) { refuse(NEW, new Error(t("The draft could not be saved. Try again."))); return false; }
    setDraftState(current => ({ ...current, [key]: text }));
    live.current.draftKey = key;
    setNewDraftKey(key);
    setNewChatFocus(count => count + 1);
    return true;
  };
  const openExperience = async () => {
    const attempt = selectedExperience?.attempt;
    if (!attempt?.playgroundId) return;
    const generation = live.current.authGeneration;
    try {
      await chooseWorkspace(attempt.workspace ?? "");
      if (live.current.authGeneration === generation) await openStarted(attempt.playgroundId, { workspace: attempt.workspace });
    } catch (cause) {
      if (live.current.authGeneration === generation) refuse(NEW, cause);
    }
  };
  const chooseAgent = (agentType, llm) => {
    if (selectedExperience && !editExperienceDraft(newDraft.current, true)) {
      void bridge.threads.alert({ title: t("Could not change the agent"), message: t("The draft could not be saved. Try again.") });
      return;
    }
    choose({ agentType, llm, effort: undefined });
    select(null);
  };
  const openStarted = async (id, { workspace = currentWorkspace(), canOpen = () => true } = {}) => {
    const generation = live.current.authGeneration;
    const list = await bridge.chats.list({ workspace });
    if (generation !== live.current.authGeneration || currentWorkspace() !== workspace || !canOpen()) return false;
    if (list) setChats((existing) => [...(existing ?? []).filter((chat) => started.current.has(chat.id) && !list.some((entry) => entry.id === chat.id)), ...list.map((chat) => {
      const continuedOnMac = existing?.find((entry) => entry.id === chat.id)?.continuedOnMac;
      return continuedOnMac ? { ...chat, continuedOnMac } : chat;
    })]);
    select(id);
    return true;
  };
  const liftLocal = async (chatId, agentType = null) => {
    const generation = live.current.authGeneration;
    const key = localThreadKey(chatId);
    const entry = live.current.localChats?.find((chat) => chat.chatId === chatId);
    const workspace = typeof entry?.workspace === "string" ? entry.workspace : currentWorkspace();
    liftContexts.current.set(chatId, { workspace, title: entry?.title ?? t("Chat") });
    setError(chatId, null);
    clearPressure(chatId);
    clearRefusal(chatId);
    updateThread(key, (thread) => ({ ...thread, status: "running", activity: "Moving to the cloud" }));
    try {
      const lifted = await bridge.local.lift({ chatId, stopRun: true, ...(agentType ? { agentType } : {}) });
      if (generation !== live.current.authGeneration) return;
      updateThread(key, (thread) => ({ ...thread, status: "idle", activity: "" }));
      if (!lifted) return;
      continuedRef.current(chatId, lifted.threadId);
    } catch (cause) {
      if (generation !== live.current.authGeneration) return;
      let lifecycleChanged = false;
      const changed = (event) => { if (event.chatId === chatId) lifecycleChanged = true; };
      const stops = [
        bridge.on("local:event", (event) => { if (["session.status_running", "session.status_idle", "user.interrupt"].includes(event.event?.type)) changed(event); }),
        bridge.on("local:done", changed),
        bridge.on("local:error", changed),
      ];
      try {
        const opened = await bridge.local.open({ chatId });
        if (generation !== live.current.authGeneration) return;
        if (!lifecycleChanged) updateThread(key, (thread) => ({ ...thread, status: opened.running ? "running" : "idle", activity: opened.running ? "Thinking" : "" }));
      } catch {
        if (generation === live.current.authGeneration && !lifecycleChanged) updateThread(key, (thread) => ({ ...thread, activity: thread.status === "running" ? "Thinking" : "" }));
      } finally { stops.forEach((stop) => stop()); }
      if (generation !== live.current.authGeneration) return;
      if (isOutOfCredits(cause?.code)) noteRefusal(chatId, cause);
      else if (cause?.code !== "transfer_selection_changed") setError(chatId, { message: failureCopy(cause, "lift"), atComposer: true, retry: () => liftRef.current(chatId, agentType), retryLabel: TRY_AGAIN });
      if (cause?.code === "transfer_selection_changed") {
        const latest = await bridge.local.list().catch(() => []);
        if (generation !== live.current.authGeneration) return;
        const request = latest.find((chat) => chat.chatId === chatId)?.liftRequest;
        const target = request?.target;
        const validId = (id) => typeof id === "string" && /^[A-Za-z0-9_-]{1,200}$/.test(id);
        if ((request?.workspace ?? "") !== workspace || !validId(target?.threadId) || !validId(target?.sessionId)) {
          setError(chatId, { message: failureCopy(cause, "lift"), atComposer: true, retry: () => liftRef.current(chatId), retryLabel: TRY_AGAIN });
          return;
        }
        const openExisting = async () => {
          if (generation !== live.current.authGeneration) return;
          await chooseWorkspace(workspace);
          if (generation !== live.current.authGeneration) return;
          await openStarted(target.threadId, { workspace, canOpen: () => generation === live.current.authGeneration });
        };
        setError(chatId, { message: t("Change the agent or model in the existing cloud chat."), retry: openExisting, retryLabel: "Open cloud chat" });
        liftNotices.current.get(chatId)?.();
        liftNotices.current.delete(chatId);
        if (live.current.selected !== chatId || live.current.page || currentWorkspace() !== workspace) {
          liftNotices.current.set(chatId, notify(t("This chat already continues in the cloud."), { action: { label: t("Open"), onClick: openExisting } }));
        }
      }
    }
  };
  liftRef.current = liftLocal;
  continuedRef.current = async (chatId, threadId, suppliedWorkspace) => {
    if (continuedChats.current.get(chatId) === threadId) return;
    continuedChats.current.set(chatId, threadId);
    const entry = live.current.localChats?.find((chat) => chat.chatId === chatId);
    const captured = liftContexts.current.get(chatId);
    const workspace = suppliedWorkspace ?? captured?.workspace ?? entry?.workspace ?? currentWorkspace();
    const generation = live.current.authGeneration;
    const canOpen = () => generation === live.current.authGeneration && live.current.selected === chatId && !live.current.page && currentWorkspace() === workspace;
    try {
      if (canOpen()) await openStarted(threadId, { workspace, canOpen });
    } catch {}
    finally { void bridge.local.list().then(setLocalChats).catch(() => {}); }
  };
  const handOffLocal = async (chatId, agent) => {
    const entry = live.current.localChats?.find((chat) => chat.chatId === chatId);
    if (!entry || agent === entry.agent) return;
    const name = harnessName;
    const text = handoffText({ from: name(entry.agent), to: name(agent), items: live.current.threads[localThreadKey(chatId)]?.items ?? [] });
    await start(text, { handoff: true, localAgent: { agent, folder: entry.folder, picked: true } }).catch(() => {});
  };
  onPressureLift((chatId, agentType = null, place = "cloud") => {
    if (place === "mac") { void handOffLocal(chatId, agentType); return; }
    select(chatId);
    void liftLocal(chatId, agentType);
  });

  const retryOptions = useCallback(() => {
    if (cloudMode.current !== false) return;
    setOptionsError(null);
    fetchOptions();
    if (chatsError) refreshChats();
  }, [fetchOptions, chatsError]);

  const retryLocal = async (chat) => {
    const text = localTurns.current.get(chat.id)?.text;
    if (!refused.current.has(chat.id) || !text) return loadLocalHistory(chat.id);
    const preserveDraft = Boolean(drafts[chat.id] && drafts[chat.id] !== text);
    try { await send(chat, text, { preserveDraft }); } catch {}
  };

  // The cloud send unmounts New chat while it runs, so a refusal reaches the composer from here.
  const otherDrafts = newChatDrafts(drafts, NEW);
  const draftPicker = otherDrafts.length ? html`<${Button} variant="ghost" size="sm" onClick=${(event) => {
    void showMenu({ anchor: event.currentTarget.getBoundingClientRect(), label: t("Other unsent drafts"), rows: otherDrafts.map(({ key, text }) => ({
      label: pendingTitle(text),
      action: () => { void bridge.app.openWindow({ draftKey: key }).catch((cause) => bridge.threads.alert({ title: t("Could not open that draft"), message: cause.message })); },
    })) });
  }}>${t("Other drafts ({count})", { count: otherDrafts.length })}</${Button}>` : null;
  const newRefusal = useRefusal(NEW);
  // New chat's composer, for the start pane.
  const newChatView = (extra = {}) => html`<${NewChat} key=${`${draftAccountKey}:${NEW}:${currentWorkspace()}`} draftKey=${NEW} draftOwner=${draftAccount} experience=${page?.id ? null : selectedExperience} onClearExperience=${() => editExperienceDraft(newDraft.current, true)} onOpenExperience=${openExperience} options=${offered} optionsError=${optionsError} onRetryOptions=${retryOptions} choice=${choice} onChoose=${choose}
    draftPicker=${draftPicker} draft=${drafts[NEW] ?? ""} onDraft=${(text) => selectedExperience ? editExperienceDraft(text) : editDraft(NEW, text)}
    goalMode=${Boolean(goalDrafts[JSON.stringify([draftAccount, currentWorkspace(), NEW])])} onGoalModeChange=${(active) => setGoalDrafts(current => ({ ...current, [JSON.stringify([draftAccount, currentWorkspace(), NEW])]: active }))}
    error=${errors[NEW]?.message ?? errors[NEW]} creditRefused=${isOutOfCredits(newRefusal?.code)} onStart=${start} focusKey=${newChatFocus} localDetect=${localDetect} workspaceKey=${currentWorkspace() ?? ""} ...${extra} />`;
  const setNewDraft = (text) => setDrafts((existing) => ({ ...existing, [NEW]: text }));

  const railPeek = useRailPeek();
  const approvals = useLocalApprovals();
  const railLocalChats = useMemo(() => (approvals.size && localChats ? localChats.map((lc) => (approvals.has(lc.chatId) ? { ...lc, waitingFor: approvals.get(lc.chatId) } : lc)) : localChats), [localChats, approvals]);
  const railCollapsed = useRailCollapsed();
  const pageScope = `${auth?.generation ?? 0}:${currentWorkspace()}`;
  if (keptScope.current !== pageScope) {
    keptScope.current = pageScope;
    kept.current.clear();
    shownPage.current = null;
  }
  const warmPage = useCallback((id) => {
    if (!signedIn || findPage(id)?.keep !== true || kept.current.has(id)) return;
    kept.current.set(id, { payload: null, mount: 0 });
    keepRedraw((count) => count + 1);
  }, [signedIn]);
  useEffect(() => {
    if (!signedIn || macOnlyMode !== false) return undefined;
    const waiting = keptPageIds();
    let idle = null;
    const next = () => {
      const id = waiting.shift();
      if (!id) return;
      warmPage(id);
      idle = requestIdleCallback(next, { timeout: 2000 });
    };
    const start = setTimeout(() => { idle = requestIdleCallback(next, { timeout: 2000 }); }, WARM_PAGES_AFTER_MS);
    return () => { clearTimeout(start); if (idle !== null) cancelIdleCallback(idle); };
  }, [signedIn, macOnlyMode, pageScope, warmPage]);
  if (auth === null) return authFailed
    ? html`<main class="centered"><${StatePanel} kind="error" title=${t("Your account could not be read")} action=${html`<${Button} variant="secondary" size="sm" onClick=${readAuth}>${t("Try again")}<//>`}>${t("Check that AgentSky is running, then try again.")}<//></main>`
    : html`<${ShellSkeleton} />`;
  const setup = signedIn ? setupStep : 0;

  if (!signedIn) kept.current.clear();
  else if (page && findPage(page.id)?.keep === true) {
    const entry = kept.current.get(page.id);
    if (!entry) kept.current.set(page.id, { payload: page.payload, mount: 0 });
    // A page already in view takes its new payload as it always has; one reached from elsewhere with a payload starts over on it.
    else if (entry.payload !== page.payload && shownPage.current === page.id) kept.current.set(page.id, { ...entry, payload: page.payload });
    else if (entry.payload !== page.payload && page.payload !== null) kept.current.set(page.id, { payload: page.payload, mount: entry.mount + 1 });
  }
  shownPage.current = page?.id ?? null;
  const pageContext = (payload) => ({ payload, chats: signedIn && macOnlyMode === false ? chats : null, options, agents: offered, chooseAgent, chooseExperience, choice, choose, newChatView, setNewDraft, openStarted, openChat: select, newChat: (text) => (text ? prefill(text) : select(null)), openPage: (id, next = null) => showPage({ id, payload: next }), close: () => setPage(null), leaveSettings });
  const keptShown = page && kept.current.has(page.id) ? page.id : null;
  const offlineSaidByComposer = Boolean(chatsError && optionsError && failureKind(optionsError) === "network" && !keptShown && !(page && findPage(page.id)) && !current && !(selected !== null && chats === null));

  const keptPlaces = [...kept.current].map(([id, entry]) => html`<div class="place" key=${`kept:${pageScope}:${id}:${entry.mount}`} hidden=${id !== keptShown}><main class="pane-solid page"><${KeptPage} active=${id === keptShown}>${findPage(id).render(pageContext(entry.payload))}<//></main>${id === keptShown ? html`<${PlaceDock} place=${`page:${id}`} />` : null}</div>`);

  return html`
    <div class="titlebar"></div>
    <div class=${`shell ${setup === null ? "" : "is-veiled"} ${railPeek ? "is-rail-peek" : ""} ${railCollapsed ? "is-rail-collapsed" : ""} ${page?.id === "settings" ? "is-settings-hub" : ""}`} inert=${setup !== null}>
      ${neededGrant ? html`<${MacPermissions} focus=${neededGrant} onClose=${() => { declinedGrants.current.add(neededGrant); setNeededGrant(null); }} onDone=${() => setNeededGrant(null)} />` : null}
      <${Sidebar} key=${auth?.generation ?? 0} page=${page?.id === "settings" && page.payload?.section === "connectors" ? "connectors" : page?.id ?? null} onPage=${(id) => showPage({ id, payload: null })} onWarmPage=${warmPage} chats=${signedIn && macOnlyMode === false ? ordered : []} chatsError=${macOnlyMode === false ? chatsError : null} chatsErrorSaid=${offlineSaidByComposer} selected=${railSelected} previews=${previews} unread=${unread} working=${working} agentName=${agentName} modelName=${modelName} onSelect=${select} onWarm=${warm}
        onNew=${newChat} onRefresh=${refreshChats} onAdopt=${adopt} onSettings=${(section) => showPage({ id: "settings", payload: section ? { section } : null })} auth=${auth}
        onLocalLift=${(chatId) => liftRef.current(chatId)} localChats=${railLocalChats} localChatState=${Object.fromEntries((localChats ?? []).map((lc) => {
          const chatId = lc.chatId;
          const thread = threads[localThreadKey(chatId)];
          if (approvals.has(chatId)) return [chatId, "needs_you"];
          if (thread?.status === "running") return [chatId, "working"];
          if (lc.needsYou) return [chatId, "needs_you"];
          if (localMarks.has(chatId)) return [chatId, localMarks.get(chatId)];
          return [chatId, null];
        }))}
        onLocalDelete=${(chatId) => {
          setLocalChats((list) => (list ?? []).filter((lc) => lc.chatId !== chatId));
          setLocalMarks((current) => clearLocal(current, chatId));
          streamed.current.flush();
          setThreads((current) => { const next = { ...current }; delete next[localThreadKey(chatId)]; return next; });
          if (selected === chatId) select(null);
        }}
        onLocalRefresh=${() => bridge.local.list().then(setLocalChats).catch(() => {})} />
      ${keptPlaces}
      ${keptShown ? null
        : page && findPage(page.id)
        ? html`<div class="place" key=${`${auth?.generation ?? 0}:${page.id}:${page.id === "settings" ? "" : workspace}`}><main class="pane-solid page">${findPage(page.id).render(pageContext(page.payload))}</main><${PlaceDock} place=${`page:${page.id}`} /></div>`
        : current
        ? html`<${Conversation} key=${current.id} draftOwner=${draftAccount} chat=${current} localBilling=${localDetect?.[current.agentType]?.billing} agentName=${current.local ? harnessName(current.agentType) : agentName(current)} modelName=${current.local ? "Local" : modelName(current)}
            thread=${localKey ? threads[localKey] ?? emptyThread() : (currentSession ? threads[currentSession] ?? emptyThread() : threads[current.id] ?? emptyThread())} error=${errors[current.id]?.message ?? errors[current.id]} errorInThread=${errors[current.id]?.messageInThread === true} errorUnsent=${errors[current.id]?.unsent === true} errorAtComposer=${errors[current.id]?.atComposer === true}
            draft=${drafts[current.id] ?? ""} onDraft=${(text) => editDraft(current.id, text)}
            onSend=${(text, extra) => send(current, text, extra)} options=${options} openChat=${select}
            onEarlier=${localKey ? (threads[localKey]?.earlier ? () => loadLocalEarlier(current.id, threads[localKey].earlier) : null) : currentSession && threads[currentSession]?.earlier ? () => loadEarlier(current.id, currentSession, threads[currentSession].earlier) : null}
            onChat=${current.local ? ({ title }) => setLocalChats((list) => (list ?? []).map((chat) => chat.chatId === current.id && typeof title === "string" ? { ...chat, title } : chat)) : (change) => setChats((list) => (list ?? []).map((chat) => (chat.id === current.id ? { ...chat, ...change } : chat)))}
            onStop=${current.local
              ? () => bridge.local.stop({ chatId: current.id }).catch(() => {})
              : current.pending
                ? () => stopAfterStart.current.add(current.id)
                : () => bridge.sessions.interrupt({ chatId: current.id }).catch((cause) => setError(current.id, cause.message))}
            macAsk=${macAsks[current.id] ?? null} onAnswerMacAsk=${(yes) => answerMacAsk(current, yes)}
            onRetry=${errors[current.id]?.retry ?? (current.local
              ? (folderGone[current.id] ? () => bridge.local.chooseFolder().then((folder) => { if (folder) return changeLocalFolder(current.id, folder); }).catch((cause) => setError(current.id, cause.message))
                : () => retryLocal(current))
              : () => (currentSession ? loadHistory(current.id, currentSession) : openCloudChat(current.id)))}
            retryLabel=${errors[current.id]?.retryLabel ?? (current.local && folderGone[current.id] ? "Choose folder" : "Try again")}
            onFolderChange=${current.local ? (folder) => changeLocalFolder(current.id, folder) : null}
            onStartFromShared=${prefill}
            onOpenLifted=${current.localMeta?.lifted?.threadId ? async () => { const generation = live.current.authGeneration; const workspace = current.localMeta.workspace ?? currentWorkspace(); await chooseWorkspace(workspace); if (generation !== live.current.authGeneration) return; await openStarted(current.localMeta.lifted.threadId, { workspace, canOpen: () => generation === live.current.authGeneration }); } : null}
            landedHere=${(localChats ?? []).find((entry) => !current.local && entry.landed?.threadId === current.id && !entry.lifted) ?? null}
            onOpenLanded=${current.localMeta?.landed?.threadId && !current.localMeta.lifted ? async () => { const generation = live.current.authGeneration; const workspace = current.localMeta.workspace || currentWorkspace(); await chooseWorkspace(workspace); if (generation !== live.current.authGeneration) return; await openStarted(current.localMeta.landed.threadId, { workspace, canOpen: () => generation === live.current.authGeneration }); } : null} />`
        : signedIn && !prefillTaken
          ? html`<${PlaceSkeleton} />`
          : selected !== null && chats === null
            ? (signedIn ? html`<${ConversationSkeleton} />` : html`<main class="centered pane-solid"></main>`)
            : newChatView()}
    </div>
    ${railCollapsed && setup === null ? html`<${RailExpand} />` : null}
    ${setup !== null ? html`<${Onboarding} auth=${auth} authError=${authError} signInLink=${signInLink} step=${setup} hasAgents=${hasOwnAgents} localDetect=${localDetect}
      onCreate=${bridge.bots.create}
      onSignIn=${() => { setAuthError(null); bridge.auth.signIn().then(setAuth, (cause) => setAuthError(cause.message)); }}
      onSignInKey=${(key) => { setAuthError(null); return bridge.auth.signInKey({ key }).then(setAuth, (cause) => { setAuthError(cause.message); throw cause; }); }}
      onCancelSignIn=${() => bridge.auth.cancelSignIn()}
      onClearAuthError=${() => setAuthError(null)}
      onStep=${setSetupStep}
      onDone=${() => { store(ONBOARDED_KEY, "1"); setSetupStep(null); }} />` : null}  `;
}

installMenus();
installTooltips();
keepTabInWindow();
render(html`<${App} />`, document.getElementById("root"));
warmFonts();

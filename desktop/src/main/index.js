"use strict";

const { app, BrowserWindow, WebContentsView, Menu, Notification, clipboard, powerMonitor, powerSaveBlocker, Tray, desktopCapturer, dialog, globalShortcut, ipcMain, nativeImage, nativeTheme, net, protocol, session, shell, systemPreferences } = require("electron");
const { execFile } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const BRAND = require("../../brand");

const LOCAL_BUILD = require("../../package.json").localBuild === true;
const RELEASE_BUILD = app.isPackaged && !LOCAL_BUILD;
app.setName(!app.isPackaged ? BRAND.devProductName : LOCAL_BUILD ? BRAND.localProductName : BRAND.productName);
if (LOCAL_BUILD) {
  const profile = path.join(app.getPath("appData"), BRAND.qaProductName, app.getVersion());
  fs.mkdirSync(profile, { recursive: true, mode: 0o700 });
  app.setPath("userData", profile);
} else if (!app.isPackaged && !app.commandLine.hasSwitch("user-data-dir")) {
  // Electron picks the data directory from package.json's productName before
  // this file runs, so a source run would otherwise share the installed app's
  // profile, sign-in and single-instance lock.
  const profile = path.join(app.getPath("appData"), BRAND.devProductName);
  fs.mkdirSync(profile, { recursive: true, mode: 0o700 });
  app.setPath("userData", profile);
}

const { createPageMenu } = require("./page-menu");
const { createConfirm } = require("./confirm");
const { createExternalOpener, requireExternalOpen, registerExternalOpen } = require("./external-browser");
const { guardWindowClose } = require("./window-close");
const { readSessionHistory } = require("./session-history");
// Computer History, dictation and speech, the CRM plugin, the WeChat reader and Mac app access are closed
// implementations the open-source export leaves out: closed-features.js loads each, or its not-installed stand-in.
const closedFeatures = require("./closed-features");
const { ActivityHistory } = closedFeatures.activityHistory;
const { summarizeHistory } = require("./history-summary");
const { registerHistory } = require("./history-handlers");

const { ORIGIN, CONTENT_SECURITY_POLICY, resolveAsset, isAppUrl } = require("./app-protocol");
const { endpoints, gatewayEndpoint } = require("./config");
const { AuthStore } = require("./auth-store");
const { validateApiKey, enrichCredentialIdentity, credentialRejected } = require("./api-key-login");
const { SettingsStore } = require("./settings-store");
const { Login, LoginCancelled, MAC_SIGN_IN_SCOPES, signOutWithRevocation } = require("./login");
const { Api } = require("./api");
const { createSessionRuns } = require("./session-runs");
const { TimelineUploader, timelineDeviceId } = require("./timeline-upload");
const { TimelinePause } = require("./timeline-pause");
const { FileActivity } = require("./file-activity");
const { ResponseCache, cacheOwner } = require("./response-cache");
const { createPagePrefetch } = require("./page-prefetch");
const { SessionStreams } = require("./session-streams");
const { Dictation, DICTATION_LANGUAGES, checkPermissions, listInputs, paneFor, requestPermissions, resolveDictationLocale } = require("./dictation");
const { helperPath } = require("./helper-path");
const { SpeechModels, findModel, runtimeAvailable, runtimePath } = require("./speech-models");
const { withoutAppContext } = require("./app-context");
const { parseVocabulary } = require("./speech-text");
const { DictationTakes } = require("./dictation-takes");
const { CrmPlugin, callNoteHandoff, meetingWorkspaceOf, meetingWorkspacePatch } = closedFeatures.crm;
const { assertCloudSessionAllowed } = require("./session-cloud-guard");
const plugins = require("./plugins");
const { meetingsFrom } = require("./meetings-shell");
const { watchWorkspacePlugins } = require("./workspace-plugins");
let workspacePlugins = null;
const workspaceAllows = (id) => workspacePlugins?.allows(id) !== false;
const { NotificationCenter, macNotificationState, noticeChoices } = require("./notifications");
const { NOTICE_ANSWER_LINES, noticeAction, noticeDelivery, noticeLook, noticeWords, readableChatTitle } = require("./web-notifications");
const { noticeHeldUntil } = require("./notice-hold");
const { Reminders } = require("./reminders");
const { startLocalRemindersServer, startLocalPermissionsServer, startLocalResultsServer, startLocalHistoryServer, startLocalPluginServer } = require("./local-screen-server");
const { createPermissionRequester } = require("./mac-permissions");
const { startLocalAuthServer } = require("./local-auth-server");
const { AttentionWatch, ReplyTracker, ShareWatch } = require("./attention");
const { ThreadList } = require("./thread-list");
const { SetupEngine, engineEntry, forkUtility, scanFrom } = require("./setup-engine");
const { TraceLibrarySync } = require("./trace-library-sync");
const { firstSignInImport } = require("./first-sign-in-import");
const { ConfigSync } = require("./config-sync");
const { LocalSubscriptionSignIn } = require("./subscription-sign-in");
const { loginPath } = require("./sky-command");
const quickAsk = require("./quick-ask");
const updates = require("./updates");
const { UPDATE_QUIT_LIMIT_MS, updateQuitDeadline } = require("./update-quit");
const installLocation = require("./install-location");
const { applicationResource } = require("./resources");
const { detectLocalAgents, localInstructions, localMcpServers } = require("./local-agents");
const artifacts = require("./artifacts");
const { ArtifactEdits } = require("./artifact-edits");
const { TurnDeliverables } = require("./turn-deliverables");
const composer = require("./composer");
const agents = require("./agents");
const sessionBrowser = require("./session-browser");
const threadShare = require("./thread-share");
const threadPeople = require("./thread-people");
const workspace = require("./workspace");
const pullRequest = require("./pull-request");
const library = require("./library");
const { DriveUploads, putWithProgress } = require("./drive-uploads");
const settingsHandlers = require("./settings-handlers");
const { shellTranslator } = require("./shell-text");
const billing = require("./billing");
const { STORAGE_SETTINGS, diskLevel, staysOnThisMac, movableAutomatically, memoryLevel, battery, planLevel, cloudPlanName, pressureNotice, leaveAction, leaveNotice, TOLD_QUIET_MS, sameLimitInCloud, moveOrResume, PressureMonitor } = require("./local-pressure");
const accountPages = require("./account-pages");
const channelsHandlers = require("./channels");
const { LinkWatch, finishLinking } = require("./consumer-link");
const surfaces = require("./surfaces");
let browserDataImport = null;
const threads = require("./threads");
const transcript = require("./transcript");
const { nativeEnvironment, prepareNativeState } = require("./local-native-state");
const { stageLocalAttachment } = require("./local-attachments");
const { searchLocalFolder } = require("./local-folder-search");
const { LocalRun, resolveBinary, forgetBinaries, signedIn, detectLocalEngines: readLocalEngines } = require("./local-runner");
const { warmClaude } = require("./local-claude-process");
const { loginShellPath, mergePath } = require("./cli-search-dirs");
const shellPathReady = loginShellPath().then((login) => { if (login) process.env.PATH = mergePath(login, process.env.PATH); }, () => {});
const { macTurnRunnerFor } = require("./mac-turn-runner");
const { LocalCliInstaller } = require("./local-cli-install");
const { LocalAccounts } = require("./local-accounts");
const { localEnginePreference, localEnginePreferencePatch, describeLocalRun, harnessName, isLocalHarness, LOCAL_HARNESS_IDS } = require("../shared/local-run.cjs");
const { spawn: spawnProcess } = require("node:child_process");
const { effectiveLocalEngine, gatewayModels, gatewayEngine, lastGoodRead } = require("./local-gateway");
const { LocalModels } = require("./local-models");
const localModels = new LocalModels({ resolveBinary });
const { CHROME_ROOT, ThisMac } = require("./this-mac");
const { LocalAgentRuns } = require("./local-tools/agent-runs");
const { LocalRunRegistry } = require("./local-run-registry");
const { ExecutorRuns } = require("./executor-runs");
const { lendForRuns, endLending, listLendings } = require("./executor-lease");
const { BROWSER_ROOT, PARTITION: BROWSER_PARTITION, flushPartitions, localRunPartition } = require("./browser-shell");
const { createAgentBrowsers } = require("./agent-browser-panel");
const { HOST_ROOT } = require("./local-tools/host-tools");
const { declineReason, stopDeclineReason, startDeclineReason } = require("./local-tools/chat-tools");
const { SCREEN_LABEL, SCREEN_ROOT, SETTINGS_PANES: SCREEN_PANES, createScreenIndicators, createAwakeHold, indicatorLook, requestScreenGrants } = require("./screen-shell");
const { createDevicePlugins, registerDevicePluginHandlers } = require("./device-plugin-host");
const { ScreenLog, chatRowsOf } = require("./screen-log");
const { ChromeSites, ScreenApps, createAskToPair, createConfirmLocalCommand, createConfirmMacChange } = require("./mac-grants");
const { RemoteControl, promptReport, chatReport, limitReport, receiptRows } = require("./remote-control");
const localChats = require("./local-chats");
const { createLocalGoalRunner } = require("./local-goals");
const { captureTurnRun, computerUseEvent, recordedRuns, withComputerUse } = require("./turn-run");
const { guardedGit } = require("./guarded-git");
const { createFolderFinder } = require("./local-folder");
const { CloudLift } = require("./continue-in-cloud");
const { MacContinue, leftTheList } = require("./continue-on-mac");
const { LocalSync } = require("./local-sync");
const { EnvironmentMirror } = require("./environment-mirror");
const { WechatReader, MacAppAccess } = closedFeatures;
const { hasLegacyIds, normalizeLocalEvent, localFailureEvents } = require("./local-translator");
const { redactPlainText } = require("./import-redact");
const { MacAutomationPolicy } = require("./mac-automation-policy");
const { reloadWhenPageDies } = require("./window-recovery");
const { MacTeammateAccess } = require("./mac-teammate-access");
const { MacTeammateActivity } = require("./mac-teammate-activity");
const { loadUiPackage } = require("./ui-package");

const PARTITION = "persist:agentsky-app";
const ICON = applicationResource(app, "icon.png");
const TRAY_ICON = applicationResource(app, "tray-icon.png");
const SHOW_SHORTCUT = "CommandOrControl+Shift+A";
const QUICK_ASK_SHORTCUT = "Alt+Space";
const RENDERER_DIR = loadUiPackage().dist;
const shellText = () => shellTranslator(settingsHandlers.interfaceLanguage(settings?.read().language, app.getPreferredSystemLanguages()), RENDERER_DIR);
const SETTINGS_PANES = {
  microphone: "x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?Privacy_Microphone",
  speech: "x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?Privacy_SpeechRecognition",
  dictation: "x-apple.systempreferences:com.apple.Keyboard-Settings.extension?Dictation",
  notifications: "x-apple.systempreferences:com.apple.Notifications-Settings.extension",
  systemAudio: "x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?Privacy_AudioCapture",
  fullDiskAccess: "x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?Privacy_AllFiles",
  ...SCREEN_PANES,
};

if (app.isPackaged && !LOCAL_BUILD) app.setAsDefaultProtocolClient(BRAND.urlScheme);
protocol.registerSchemesAsPrivileged([{ scheme: "app", privileges: { standard: true, secure: true, supportFetchAPI: true } }, artifacts.SCHEME_PRIVILEGES]);

const { apiBase, consoleBase, appBase } = endpoints();
const { connectResultLink, deepLinkAction, dockMenu, droppedFiles, linkedView, pageView } = require("./native-entry");
const { createDeviceAuthentication } = require("./device-authentication");
const { registerForWindows } = require("./window-scoped");
const { AsyncLocalStorage } = require("node:async_hooks");
const rendererCall = new AsyncLocalStorage();
let libraryDiscussion = null;
const appWindows = new Set();
const windowIntents = new Map();
const { ResultCapture } = require("./result-capture");
const resultCapture = new ResultCapture({
  readThread: (id, context) => api.request("GET", `/threads/${encodeURIComponent(id)}`, undefined, context),
  createWindow: (intent, bind) => createWindow(intent, bind),
});
let dockChats = [];
const dockLocalRunning = new Set();
let mainWindow = null;
const authenticateDevice = createDeviceAuthentication({ systemPreferences });
const authenticate = async (reason) => {
  const generation = authGeneration;
  const allowed = await authenticateDevice(reason);
  return allowed && generation === authGeneration;
};
const confirm = createConfirm({ dialog, window: callerWindow, translate: (text, values) => shellText()(text, values) });
let tray = null;
let pendingView = null;
let pendingPrefill = null;
let pendingGrant = null;
let authStore = null;
let authGeneration = 0;
let keyLogin = null;
let authAttempt = 0;
let signOutRevocation = null;
let settings = null;
const macOnly = () => settings?.read().macOnlyMode === true;
const timeline = {
  enqueue: (job) => timelineUploader()?.enqueue(job) ?? null,
  remove: (job) => timelineUploader()?.remove(job),
  uploaded: (...location) => timelineUploader()?.uploaded(...location) ?? null,
  landed: (file) => timelineUploader()?.landed(file) ?? false,
  status: () => timelineUploader()?.status() ?? null,
};

let fileActivity = null;
const computerHistory = new ActivityHistory({
  directory: path.join(app.getPath("userData"), "computer-history"),
  uploader: (owner) => owner && owner === authStore?.read()?.userId ? timelineUploader() : null,
  helper: helperPath,
  identity: () => authStore?.read()?.userId ?? null,
  accountInfo: () => ({ email: authStore?.read()?.email ?? null }),
  device: () => thisMacName(),
  activeAgent: () => {
    const screen = macStatus().screens.find((entry) => entry.state === "live");
    return screen ? { chatId: screen.chatId ?? null } : null;
  },
  cloudAllowed: () => !macOnly() && Boolean(authStore?.read()?.token),
  summarize: (options) => summarizeHistory({ ...options, gatewayBase: gatewayEndpoint(), token: authStore?.read()?.token, fetch: net.fetch.bind(net) }),
});
computerHistory.on("changed", () => { sendToPage("computer-history:changed", {}); updateTray(); syncHistoryBrowser(); });
let thisMac = null;
const automationPolicy = new MacAutomationPolicy({
  settings: { read: () => settings?.read() ?? {}, write: (patch) => settings.write(patch) },
  identity: () => {
    const saved = authStore?.read();
    const registered = thisMac?.link?.authorization;
    const matchingOwner = saved?.userId && registered?.ownerId === saved.userId;
    return { ownerId: saved?.userId ?? null, machineId: matchingOwner ? registered.machineId : null, workspaceId: matchingOwner ? registered.machineWorkspaceId : null, epoch: authGeneration, ...(saved?.userId && thisMac?.link?.status === "online" && !registered ? { requiredAction: { kind: "server_update", message: "This Mac is connected, but the server must be updated before unattended actions can be configured. Update the server, then reload approval." } } : {}) };
  },
});

function administerAutomation(request, authorization) {
  const saved = authStore?.read();
  const registered = thisMac?.link?.authorization;
  if (authorization?.authority !== "owner-administration" || typeof authorization.machineWorkspaceId !== "string" || !saved?.userId || saved.userId !== authorization.ownerId || !registered
      || !["ownerId", "machineId", "machineWorkspaceId"].every((key) => authorization[key] === registered[key])) {
    throw Object.assign(new Error("An account-wide owner administrator is required."), { code: "required_action" });
  }
  if (request.path === "/device/teammates") return administerTeammates(request);
  if (request.path !== "/device/automation" || !["GET", "PATCH", "DELETE"].includes(request.method)) throw new Error("Unknown device administration operation.");
  if (request.method === "GET") return automationPolicy.read();
  let input;
  try { input = JSON.parse(request.body); } catch { throw new Error("Send automation settings as JSON."); }
  if (!input || typeof input !== "object" || Array.isArray(input) || typeof input.request_id !== "string" || !/^[a-zA-Z0-9_-]{16,200}$/.test(input.request_id)) throw new Error("A stable request_id is required.");
  const { expectedRevision, request_id, ...patch } = input;
  if (request.method === "DELETE") {
    if (Object.keys(patch).length) throw new Error("Revoke accepts only expectedRevision and request_id.");
    return automationPolicy.revoke({ expectedRevision });
  }
  return automationPolicy.configure(patch, { expectedRevision });
}

const teammateAccess = new MacTeammateAccess({
  settings: { read: () => settings?.read() ?? {}, write: (patch) => settings.write(patch) },
  identity: () => automationPolicy.identity(),
  automation: automationPolicy,
  enabled: () => thisMac?.link?.teammateAccess === true,
});
const teammateActivity = new MacTeammateActivity({ file: path.join(app.getPath("userData"), "teammate-activity.jsonl") });

function teammateOverview() {
  const ownerId = automationPolicy.identity()?.ownerId;
  return { ...teammateAccess.read(), activity: ownerId ? teammateActivity.list({ ownerId }) : [] };
}

function configureTeammate({ expectedRevision, ...patch }) {
  teammateAccess.configure(patch, { expectedRevision });
  return teammateOverview();
}

function administerTeammates(request) {
  if (request.method === "GET") return teammateOverview();
  if (request.method !== "PATCH") throw new Error("Unknown device administration operation.");
  let input;
  try { input = JSON.parse(request.body); } catch { throw new Error("Send teammate access as JSON."); }
  if (!input || typeof input !== "object" || Array.isArray(input) || typeof input.request_id !== "string" || !/^[a-zA-Z0-9_-]{16,200}$/.test(input.request_id)) throw new Error("A stable request_id is required.");
  const { request_id, ...patch } = input;
  return configureTeammate(patch);
}

let localSync = null;
let reminders = null;
let remindersServer = null;
let permissionsServer = null;
let resultsServer = null;
let historyServer = null;
let pluginServer = null;
let localAuthServer = null;
let environmentMirror = null;
let turnDeliverables = null;
let wechatReader = null;
let browserLoginSync = null;
let browserLoginPull = null;
let chatTitles = new Map();
let threadSessions = new Map();
const untitledThreads = new Set();
const dictation = new Dictation();
const dictationTakes = new DictationTakes();
// The workspace's own CRM, a plugin that receives what Meetings and the WeChat
// reader produce. Lazy: `api` is declared below this block.
let crmPlugin = null;
const crm = () => (crmPlugin ??= new CrmPlugin({
  api,
  enabled: () => plugins.pluginEnabled(plugins.CRM_MANIFEST, settings?.read() ?? {}) && workspaceAllows("crm"),
  macOnly,
  signedIn: () => Boolean(authStore?.read()?.token),
  workspace: () => threadActions.selectedWorkspace() || "",
  meetingWorkspace: () => meetingWorkspaceOf(settings?.read()),
  wechatWorkspace: () => wechatReader?.confirmedWorkspace() ?? null,
  context: () => meetings.context(),
}));
let speechModels = null;
const models = () => (speechModels ??= new SpeechModels(path.join(app.getPath("userData"), "speech-models")));

// What belongs to the person rather than a workspace: membership and sign-in. Memory and context belong to the
// selected workspace, which everyone in it shares.
const PERSON_PATH = /^\/(universes|invites|cli|whoami)(\/|\?|$)/;

let responses = null;
const responseCache = () => (responses ??= new ResponseCache({
  file: path.join(app.getPath("userData"), "response-cache.json"),
  owner: () => cacheOwner(authStore?.read()),
  onChange: (family) => sendToPage("data:refreshed", { family }),
}));
const cache = {
  get: (...args) => responseCache().get(...args),
  wrote: (route) => responseCache().wrote(route),
  aged: (route) => responseCache().aged(route),
};

const api = new Api({
  apiBase,
  cache,
  sentFrom: "mac",
  fetch: (url, init) => net.fetch(url, init),
  universe: (path) => {
    const thread = threadActions.universeOf(path);
    if (thread !== undefined) return thread || null;
    return PERSON_PATH.test(path) ? null : threadActions.selectedWorkspace() || null;
  },
  token: () => authStore?.read()?.token ?? null,
  userAgent: `agentsky-desktop/${app.getVersion()} (${process.platform})`,
  onUpgradeRequired: (minimum) => updates.requireUpgrade(minimum),
});

// Everything this Mac captures is copied into the signed-in person's private timeline. Each account has its own
// outbox, so a queue never drains under another account's sign-in, and nothing leaves while Mac-only mode is on.
const timelineUploaders = new Map();
function timelineUploader() {
  const owner = authStore?.read()?.userId;
  if (!owner) return null;
  let uploader = timelineUploaders.get(owner);
  if (!uploader) {
    uploader = new TimelineUploader({
      directory: path.join(app.getPath("userData"), "timeline-outbox", crypto.createHash("sha256").update(owner).digest("hex")),
      deviceId: timelineDeviceId(app.getPath("userData")),
      api,
      enabled: () => authStore?.read()?.userId === owner && Boolean(authStore?.read()?.token) && !macOnly(),
      paused: () => timelinePause.paused(),
    });
    timelineUploaders.set(owner, uploader);
    uploader.start();
  }
  return uploader;
}
const timelinePause = new TimelinePause({ api, history: computerHistory, allowed: () => !macOnly() && Boolean(authStore?.read()?.token) });

const threadList = new ThreadList({ api, onWhole: () => sendToPage("data:refreshed", { family: "threads" }) });

const login = new Login({
  apiBase,
  authorizeBase: appBase,
  fetch: (url, init) => net.fetch(url, init),
  openExternal: (url) => shell.openExternal(url),
  onOpenFailed: (url) => sendToPage("auth:sign-in-link", { url }),
  clientName: BRAND.displayName,
  scopes: MAC_SIGN_IN_SCOPES,
});

const engine = new SetupEngine({
  entry: engineEntry(app.getAppPath()),
  environment: () => ({
    SKY_API_TOKEN: authStore?.read()?.token ?? "",
    SKY_API_URL: apiBase,
    SKY_CONSOLE_URL: appBase,
    AGENT_USE_URL: appBase,
    SKY_CONFIG_DIR: path.join(app.getPath("userData"), "sky"),
  }),
});

const skyEnvironment = () => ({
  SKY_API_TOKEN: authStore?.read()?.token ?? "",
  SKY_API_URL: apiBase,
  SKY_CONSOLE_URL: appBase,
  AGENT_USE_URL: appBase,
});
const traceLibrary = new TraceLibrarySync({
  api,
  entry: engineEntry(app.getAppPath()),
  fork: forkUtility,
  environment: skyEnvironment,
  machineId: () => thisMac?.link?.machineId ?? null,
  appProfile: () => {
    const profile = nativeEnvironment(app.getPath("userData"));
    return fs.existsSync(profile.CLAUDE_CONFIG_DIR) || fs.existsSync(profile.CODEX_HOME) ? { CLAUDE_CONFIG_DIR: profile.CLAUDE_CONFIG_DIR, CODEX_HOME: profile.CODEX_HOME } : null;
  },
  deviceName: () => localSync?.machine ?? os.hostname().replace(/\.local$/, ""),
  dataDir: app.getPath("userData"),
  signedIn: () => Boolean(authStore?.read()?.token),
  macOnly: () => macOnly(),
  onChange: (status) => sendToPage("traceLibrary:changed", status),
});

const setupMayRun = () => filesGrant() === "granted" && !macOnly() && engine.available();
const configSync = new ConfigSync({
  settings: { read: () => settings?.read() ?? {}, write: (patch) => settings.write(patch) },
  userId: () => authStore?.read()?.userId ?? null,
  allowed: setupMayRun,
  run: (options) => runSetup(options),
  onChange: () => { if (localSync) sendToPage("localSync:changed", localSync.status()); },
});

const firstImport = firstSignInImport({
  userId: () => authStore?.read()?.userId ?? null,
  settings: { read: () => settings.read(), write: (patch) => settings.write(patch) },
  allowed: setupMayRun,
  run: (options) => runSetup(options),
  onFinished: () => configSync.start(),
  onFailed: (error) => console.warn("[setup] first sign-in import failed:", error?.message ?? error),
});

const localAccounts = new LocalAccounts({ dataDir: app.getPath("userData"), spawn: spawnProcess, resolveBinary, isSignedIn: signedIn });
const planSignIn = new LocalSubscriptionSignIn({
  resolveBinary,
  save: (provider, credential) => authorized(async () => {
    const { modelSubscription } = await api.request("PUT", `/model-subscriptions/${encodeURIComponent(provider)}`, { credential });
    return modelSubscription;
  }),
});

/** The model subscription providers the person connected on the platform. */
async function connectedPlans() {
  const { modelSubscriptions } = await api.request("GET", "/model-subscriptions");
  return modelSubscriptions.filter((entry) => entry.status === "connected").map((entry) => entry.provider);
}

const cliInstaller = new LocalCliInstaller({
  detect: () => readLocalEngines({ gateway: true }),
  providers: () => authorized(connectedPlans),
  forget: forgetBinaries,
  onChange: (update) => sendToPage("local:install", update),
});

function prepareLocalAgents(options = {}) {
  assertDeviceCurrent(options);
  const saved = authStore?.read();
  if (!saved?.userId || macOnly() || diskLevel().full) {
    throw Object.assign(new Error("Sign in, allow cloud access and free disk space before preparing local agents."), { code: "required_action" });
  }
  const generation = authGeneration;
  const ownerId = saved.userId;
  const token = saved.token;
  const binding = options.authorization ? { ...options.authorization } : null;
  // An admitted preparation outlives its HTTP request, while retaining the owning account and machine.
  const isCurrent = () => authGeneration === generation && authStore?.read()?.userId === ownerId
    && authStore?.read()?.token === token && !macOnly() && !diskLevel().full
    && (!binding || ["ownerId", "machineId", "machineWorkspaceId"].every(key => thisMac?.link?.authorization?.[key] === binding[key]));
  return cliInstaller.prepare({ isCurrent });
}

function ensureLocalClis() {
  if (!authStore?.read()?.userId || macOnly() || diskLevel().full) return;
  prepareLocalAgents();
}

const notifications = new NotificationCenter({
  t: (text, values) => shellText()(text, values),
  soundOn: () => settings?.read()?.notifySound !== false,
  onClick: showWindow,
  isWindowFocused: () => Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isFocused()),
  onState: (state) => {
    if (settings && settings.read().notifications !== state) settings.write({ notifications: state });
  },
});

const BACKGROUND_LIST_MS = 30000;
const attention = new AttentionWatch();
const shares = new ShareWatch();
// The last answer about teammates' threads for the listed workspace, kept so each list read observes them beside the
// person's own chats; `teamAttentionRead` lets only the newest read's answer replace it.
let teamAttention = { scope: null, rows: [] };
let teamAttentionRead = 0;
const replies = new ReplyTracker();
let lastListScope = {};

const streams = new SessionStreams({
  api,
  onEvent: (sessionId, event) => {
    sendToPage("session:event", { sessionId, event });
    replies.add(sessionId, event);
    if (["session.status_running", "session.status_idle"].includes(event.type)) {
      dockChats = dockChats.map((row) => row.sessionId === sessionId ? { ...row, working: event.type === "session.status_running" } : row);
      updateDock();
    }
    if (event.type === "session.status_running") {
      meetings.followUpRunning(sessionId, event);
    }
    if (event.type === "session.status_idle") void announceFinished(sessionId, event);
  },
  onConnection: (sessionId, state) => sendToPage("session:connection", { sessionId, state }),
});

const windowStateFile = () => path.join(app.getPath("userData"), "window-state.json");

function loadWindowState() {
  try {
    const saved = JSON.parse(fs.readFileSync(windowStateFile(), "utf8"));
    if (saved.width >= 900 && saved.height >= 600) return saved;
  } catch {}
  return { width: 1320, height: 900 };
}

function saveWindowState(target) {
  if (target.isMaximized() || target.isFullScreen()) return;
  try {
    fs.writeFileSync(windowStateFile(), JSON.stringify(target.getBounds()));
  } catch {}
}

function callerWindow() {
  const contents = rendererCall.getStore();
  if (contents) {
    const win = BrowserWindow.fromWebContents(contents);
    return win && appWindows.has(win) && !win.isDestroyed() ? win : null;
  }
  return mainWindow && !mainWindow.isDestroyed() ? mainWindow : null;
}

function sendToPage(channel, payload) {
  if (channel === "local:event" && ["session.status_running", "session.status_idle"].includes(payload?.event?.type)) {
    if (payload.event.type === "session.status_running") dockLocalRunning.add(payload.chatId);
    else dockLocalRunning.delete(payload.chatId);
    updateDock();
  }
  if (["local:done", "local:error"].includes(channel)) { dockLocalRunning.delete(payload?.chatId); updateDock(); }
  if (channel === "auth:changed") browserLoginSync?.invalidateContext();
  if (channel === "auth:changed") void workspacePlugins?.check();
  if (channel === "dictation:event") {
    const owner = [...appWindows].find((win) => !win.isDestroyed() && win.webContents.id === dictationTakes.owner);
    owner?.webContents.send(channel, payload);
    return;
  }
  const caller = rendererCall.getStore();
  if (channel === "menu:show" && caller && !caller.isDestroyed()) { caller.send(channel, payload); return; }
  for (const win of appWindows) if (!win.isDestroyed()) win.webContents.send(channel, payload);
}

function serveApp() {
  session.fromPartition(PARTITION).protocol.handle("app", async (request) => {
    const asset = resolveAsset(request.url, { rendererDir: RENDERER_DIR });
    if (!asset) return new Response("Not found", { status: 404 });
    try {
      const body = await fs.promises.readFile(asset.file);
      return new Response(body, { headers: { "content-type": asset.type, "content-security-policy": CONTENT_SECURITY_POLICY, "x-content-type-options": "nosniff" } });
    } catch {
      return new Response("Not found", { status: 404 });
    }
  });
}

const openOutside = createExternalOpener(shell);

function confine(contents) {
  const follow = (url) => {
    const view = linkedView(url, appBase);
    if (view) openView(view);
    else openOutside(url);
  };
  contents.setWindowOpenHandler(({ url }) => {
    follow(url);
    return { action: "deny" };
  });
  const stay = (event, url) => {
    if (isAppUrl(url)) return;
    event.preventDefault();
    follow(url);
  };
  contents.on("will-navigate", stay);
  contents.on("will-redirect", stay);
}

const windowCloseGuards = new WeakMap();
let quittingApp = false;

function createWindow(intent = null, bind = null) {
  const draftKey = intent?.draftKey ?? (appWindows.size ? `new:${crypto.randomUUID()}` : "new");
  const win = new BrowserWindow({
    ...loadWindowState(),
    minWidth: 900,
    minHeight: 600,
    title: BRAND.productName,
    titleBarStyle: "hiddenInset",
    trafficLightPosition: { x: 18, y: 18 },
    vibrancy: "sidebar",
    visualEffectState: "followWindow",
    backgroundColor: "#00000000",
    show: false,
    icon: ICON,
    webPreferences: {
      preload: path.join(__dirname, "..", "preload.js"),
      partition: PARTITION,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: true,
      ...(intent?.bootstrap ? { additionalArguments: [`--agentsky-window-bootstrap=${encodeURIComponent(JSON.stringify(intent.bootstrap))}`] } : {}),
    },
  });
  windowCloseGuards.set(win, guardWindowClose({
    window: win,
    quitting: () => quittingApp,
    quit: () => app.quit(),
    failed: (message) => {
      quittingApp = false;
      updateQuit.disarm();
      updates.quitCancelled();
      win.show();
      const say = shellText();
      void dialog.showMessageBox(win, { type: "warning", message: say("Your editor is still open"), detail: say(message), buttons: [say("Keep editing")] });
    },
  }));
  mainWindow = win;
  appWindows.add(win);
  const contentsId = win.webContents.id;
  if (intent) windowIntents.set(win.webContents.id, intent);
  if (intent?.bootstrap) threadActions.seedWorkspace(contentsId, intent.bootstrap.workspace);
  bind?.(win);
  confine(win.webContents);
  reloadWhenPageDies(win.webContents);
  win.loadURL(`${ORIGIN}/index.html?lang=${settingsHandlers.interfaceLanguage(settings?.read().language, app.getPreferredSystemLanguages())}&draft=${encodeURIComponent(draftKey)}`);
  win.once("ready-to-show", () => win.show());
  win.on("focus", () => {
    mainWindow = win;
    notifications.clearUnread();
    void settingsPage.refreshLanguage();
    void linkWatch.check();
    void syncNoticeChoices().catch(() => {});
  });
  win.on("resize", () => saveWindowState(win));
  win.on("move", () => saveWindowState(win));
  win.on("closed", () => {
    appWindows.delete(win);
    windowIntents.delete(contentsId);
    if (dictationTakes.owner === contentsId) {
      const id = dictationTakes.pending ?? dictationTakes.active;
      const state = dictationTakes.cancel(id, contentsId);
      if (state === "active") dictation.cancel();
    }
    if (mainWindow === win) mainWindow = [...appWindows].at(-1) ?? null;
    if (!appWindows.size) {
      if (dictationTakes.pending) dictationTakes.cancel(dictationTakes.pending);
      dictation.stop();
    }
  });
  updateDock();
  return win;
}

function showWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function toggleWindow() {
  if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isFocused()) {
    mainWindow.hide();
    return;
  }
  showWindow();
}

function openView(view) {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send("navigate", view);
  else pendingView = view;
  showWindow();
}

/** Hands a tab command (New Tab, Reopen Closed Tab, Close Tab) to the app window it was given in. Any other window
 *  (Quick Ask, a pop-up) has no tabs, so Close Tab closes it. */
function panelTab(window, action) {
  if (!window || window.isDestroyed()) return;
  if (appWindows.has(window)) window.webContents.send("navigate", { view: "panel-tab", action });
  else if (action === "close") window.close();
}

function prefillTask(text) {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send("task:prefill", text);
  else pendingPrefill = text;
  showWindow();
}

function wireQuickAsk({ window, created }) {
  if (created) confine(window.webContents);
}

function toggleQuickAsk() {
  wireQuickAsk(quickAsk.toggle({ partition: PARTITION }));
}

const windowFocused = () => Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isFocused());

async function noticeAnswers(sessionId) {
  try {
    const { notice } = await api.request("GET", `/notification-actions?session_id=${encodeURIComponent(sessionId)}`, undefined, { signal: AbortSignal.timeout(5000) });
    return notice?.actions?.length ? notice : null;
  } catch {
    return null;
  }
}

async function answerNotice(notice, action, text, { title, tag }) {
  let line = NOTICE_ANSWER_LINES.not_sent;
  try {
    ({ line } = await api.request("POST", "/notification-actions", { token: notice.action_token, action, ...(text ? { text } : {}) }));
  } catch (error) {
    if ([401, 409, 410].includes(error?.status) && error.message) line = error.message;
  }
  notifications.show({ id: crypto.randomUUID(), title, body: line, tag, quiet: true, attention: false, activate: false }, () => {});
}

/**
 * Every notice on this Mac goes through here. `id` names the row of the notification table; `view` is the exact place it
 * opens. In front of the app it pops up in the window, away it is a system notification, each as the person chose.
 * `covers` names the composer notice that says the same thing, so a chat already showing it gets no pop-up as well.
 * `answersFor` names the cloud session whose answers (Allow, Deny, Reply) the system notification offers, when it has any.
 * The pop-up's mark and its one action follow the row: the amber dot for a wait, the red alert for a failure, and the
 * action named by where it lands. In front, the page decides both the pop-up and its sound (`popup`, `chime`), since only
 * the page knows which chat is on screen: a person reading the very chat gets neither.
 */
function tell(id, { title, body = "", systemBody = body, tag, view, covers = null, actions = [], onPress = null, answersFor = null, inWindow = true }) {
  const look = noticeLook(id);
  const inFront = windowFocused();
  const saved = settings?.read() ?? {};
  // During the person's quiet hours or snooze, or while it waits for their digest, news of a finished task neither pops up nor sounds here, as in email and push.
  const held = Boolean(saved.noticeHold && noticeHeldUntil(saved.noticeHold, look.kind, new Date()));
  const delivery = noticeDelivery(look.kind, { choices: noticeChoices(saved), inFront });
  const { popup, system, sound } = held ? { popup: false, system: false, sound: false } : delivery;
  const press = onPress ?? (() => { if (view) openView(view); });
  const action = noticeAction(look.opens);
  const kind = look.kind === "needs_you" ? "needs_you" : "finished";
  if (inFront && inWindow && (popup || sound)) sendToPage("notice:pop", { key: tag, kind: look.kind, tone: look.tone, action: action && shellText()(action), holdMs: look.holdMs, title, body, view: view ?? null, covers, popup, chime: sound ? kind : null });
  if (system) {
    const show = (answers) => {
      const buttons = answers ? answers.actions.filter((action) => !action.input) : [];
      const reply = Boolean(answers?.actions.some((action) => action.input === "text"));
      notifications.show({ id: crypto.randomUUID(), title, body: systemBody, tag, actions: answers ? buttons.map((action) => action.label) : actions, reply, activate: !answers, kind }, (_id, type, detail) => {
        if (answers && type === "action" && buttons[detail ?? 0]) return answerNotice(answers, buttons[detail ?? 0].id, undefined, { title, tag });
        if (answers && type === "reply") return String(detail ?? "").trim() ? answerNotice(answers, "reply", String(detail).trim(), { title, tag }) : undefined;
        if (type === "click" || type === "action") press(type, detail);
      });
    };
    if (answersFor) noticeAnswers(answersFor).then(show);
    else show(null);
  } else if (sound && inFront && !inWindow) notifications.chime(kind);
}

/** Tells about a chat in words built one way for every kind: who (the chat, else its agent), then what is needed. */
function tellChat(id, { chat, agent = null, need = null, stopped = false, ...delivery }) {
  const words = noticeWords(id, { chat, agent, need, stopped }, shellText());
  tell(words.id, { title: words.title, body: words.line, ...delivery });
}

function announceLocal(chatId, agent, { need = null, stopped = false } = {}, id = "finished") {
  const entry = localChats.listChats(app.getPath("userData")).find((e) => e.chatId === chatId);
  tellChat(id, { chat: entry?.title, agent: harnessName(agent), need, stopped, tag: `local:${chatId}`, view: { view: "local", id: chatId } });
}

async function announceFinished(sessionId, event) {
  const question = replies.question(sessionId);
  const line = replies.take(sessionId);
  await meetings.followUpIdle(sessionId, event, line);
  await nameChat(sessionId).catch(() => {});
  const chatId = [...threadSessions].find(([, session]) => session === sessionId)?.[0];
  attention.announcedFinish(chatId);
  if (chatId) await listChats(lastListScope).catch(() => {});
  const waiting = typeof question === "object" ? shellText()(question.word, question.values) : question || attention.waitingLine(chatId);
  if (waiting && chatId && attention.markAsked(chatId)) return;
  if (!waiting && chatId && attention.nothingToTell(chatId)) return;
  const view = chatId ? { view: "chat", id: chatId } : { view: "session", id: sessionId };
  tellChat(waiting ? "question" : "finished", { chat: chatTitles.get(sessionId), need: waiting, tag: chatId || sessionId, view, answersFor: sessionId });
}

/**
 * The notices about chats: `changes` are `{ kind, id, title, body }`, and each opens its chat. Changes found in one read
 * are one notice, never a burst: the first chat's words, with how many more wait under Needs you.
 */
function announce(changes) {
  const waits = changes.filter((change) => change.kind === "needs_you");
  if (waits.length > 1) {
    const [first] = waits;
    const view = first.id.startsWith("team:") ? { view: "session", id: first.id.slice(5) } : { view: "chat", id: first.id };
    const say = shellText();
    tell("question", { title: say("{count} chats need you", { count: waits.length }), body: waits.map((change) => readableChatTitle(change.title, 32)).filter(Boolean).join(" · "), tag: "needs-you-batch", view });
    changes = changes.filter((change) => change.kind !== "needs_you");
  }
  const done = changes.filter((change) => change.kind === "done");
  if (done.length > 1) {
    const say = shellText();
    tell("finished", { title: say("{count} finished", { count: done.length }), body: done.map((change) => readableChatTitle(change.title, 32)).filter(Boolean).join(" · "), tag: "finished-batch", view: { view: "chat", id: done[0].id } });
    changes = changes.filter((change) => change.kind !== "done");
  }
  for (const change of changes) {
    const view = change.id.startsWith("team:") ? { view: "session", id: change.id.slice(5) } : { view: "chat", id: change.id };
    const answersFor = change.id.startsWith("team:") ? change.id.slice(5) : threadSessions.get(change.id) ?? null;
    const id = change.kind === "needs_you" ? (change.failed ? "failed" : "question") : change.kind === "shared" ? "shared" : "finished";
    tellChat(id, { chat: change.title, need: change.body ?? null, tag: change.id, view, ...(id === "shared" ? {} : { answersFor }) });
  }
}

function announceAttention(scope, rows) {
  announce(attention.observe(scope, rows));
}

/** Tells the person about threads newly shared with them, and has the rail show them. */
function announceShares(rows) {
  const say = shellText();
  const changes = shares.observe(rows, (row) => say("{owner} shared this chat with you", { owner: row.sharedBy || say("Someone") }));
  if (changes.length) sendToPage("threads:shared-changed");
  announce(changes);
}

let noticesAfter = null;
/** Pops up what agents asked to tell this person since the last read. The first read after starting only marks the place. */
async function readNotices() {
  if (macOnly() || !authStore?.read()?.token) return;
  const first = noticesAfter === null;
  const query = first ? "" : `?${new URLSearchParams({ after: noticesAfter })}`;
  const { data } = await api.request("GET", `/notifications${query}`);
  if (first) noticesAfter = data.at(-1)?.created_at ?? new Date().toISOString();
  else if (data.length > 1) {
    noticesAfter = data.at(-1).created_at;
    const waits = data.filter((notice) => notice.kind === "needs_you");
    const lead = waits[0] ?? data[0];
    const say = shellText();
    tell(waits.length ? "question" : "finished", { title: waits.length ? say("{count} chats need you", { count: waits.length }) : say("{count} finished", { count: data.length }), body: (waits.length ? waits : data).map((notice) => readableChatTitle(notice.title, 32)).filter(Boolean).join(" · "), tag: "notices-batch", view: { view: "session", id: lead.session_id } });
  } else for (const notice of data) {
    noticesAfter = notice.created_at;
    tellChat(notice.kind === "needs_you" ? "question" : "finished", { chat: notice.title, need: notice.body ?? null, tag: notice.id, view: { view: "session", id: notice.session_id } });
  }
}

/** Reads the threads shared with this person while the list itself is not being re-read. */
function readShares() {
  if (macOnly()) return Promise.resolve();
  const { workspace } = lastListScope;
  const scope = typeof workspace === "string" ? `?${new URLSearchParams({ workspace })}` : "";
  return api.request("GET", `/threads/joinable${scope}`).then((answer) => announceShares(answer?.shared));
}

function windowInBackground() {
  return !mainWindow || mainWindow.isDestroyed() || !mainWindow.isVisible() || mainWindow.isMinimized();
}

let identityRead = null;

function authState() {
  const saved = authStore.read();
  if (saved && !saved.userId && (!identityRead || identityRead.token !== saved.token || identityRead.generation !== authGeneration)) {
    const read = { token: saved.token, generation: authGeneration };
    identityRead = read;
    void enrichCredentialIdentity({ store: authStore, api, generation: read.generation, currentGeneration: () => authGeneration, onChanged: () => {
      const verified = authStore.read();
      if (verified?.localCredentialId === saved.localCredentialId && verified?.userId) {
        localChats.bindCredentialOwner(app.getPath("userData"), saved.localCredentialId, verified.userId);
      }
      sendToPage("auth:changed", authState());
      void thisMac?.connect().catch(() => {});
      firstImport.identified();
    } })
      .finally(() => { if (identityRead === read) identityRead = null; });
  }
  return { generation: authGeneration, signedIn: Boolean(saved), email: saved?.email ?? null, userId: saved?.userId ?? null, localCredentialId: saved?.localCredentialId ?? null, signingIn: login.pending || Boolean(keyLogin), ...(signOutRevocation ? { revocation: signOutRevocation } : {}) };
}

function clearAccountRuntime() {
  warmClaude.closeAll();
  browserDataImport?.reset();
  endLocalChatBrowsers();
  responseCache().clear();
  quickAsk.reset();
  libraryDiscussion?.invalidate();
  streams.stopAll();
  attention.reset();
  shares.reset();
  teamAttention = { scope: null, rows: [] };
  teamAttentionRead += 1;
  threadList.reset();
  replies.clear();
  thisMac?.invalidateConnection(true);
  localSync?.signedOut();
  traceLibrary?.signedOut();
  environmentMirror?.signedOut();
  wechatReader?.signedOut();
  dockChats = [];
  updateDock();
  chatTitles = new Map();
  threadSessions = new Map();
  untitledThreads.clear();
  artifactPreview.signedOut();
  browserTabs.signedOut();
  threadActions.signedOut();
}

function signOut(revocation = null) {
  computerHistory.stopProcess();
  authAttempt += 1;
  keyLogin?.abort();
  keyLogin = null;
  login.cancel();
  stopKeyBackedRuns();
  signOutRevocation = revocation;
  linkWatch.stop();
  authGeneration += 1;
  authStore.clear();
  clearAccountRuntime();
  sendToPage("auth:changed", authState());
}

async function authorized(work) {
  const generation = authGeneration;
  try {
    return await work();
  } catch (error) {
    if (error?.status === 401) void signOutIfRejected(generation);
    throw error;
  }
}

async function signOutIfRejected(generation) {
  const token = authStore.read()?.token;
  if (!token || generation !== authGeneration) return;
  if (await credentialRejected({ api, token }) && generation === authGeneration && authStore.read()?.token === token) signOut();
}

function isMainPageEvent(event) {
  return Boolean([...appWindows].some((win) => !win.isDestroyed() && event.sender === win.webContents)
    && event.senderFrame === event.sender.mainFrame
    && isAppUrl(event.senderFrame?.url ?? ""));
}

function handle(channel, handler) {
  ipcMain.handle(channel, async (event, payload) => {
    if (!isMainPageEvent(event)) throw new Error("untrusted renderer");
    if (channel === "threads:select-workspace") resultCapture.workspaceChanged(event.sender, payload?.slug ?? "");
    if (channel === "threads:select-workspace") browserLoginSync?.invalidateContext();
    if (channel === "threads:select-workspace") void workspacePlugins?.check();
    if (channel === "threads:select-workspace") libraryDiscussion?.invalidate(event.sender);
    try {
      if (channel === "transcript:secret-move" && !(await authenticate("move stored secrets to your workspace"))) throw new Error("Authentication cancelled. No secrets were moved.");
      return { ok: true, value: await rendererCall.run(event.sender, () => handler(payload ?? {}, event)) };
    } catch (error) {
      const receipt = channel === "market:experience" ? Object.fromEntries(["playgroundId", "sessionId"].filter((key) => typeof error?.[key] === "string" && /^[a-zA-Z0-9_-]{1,200}$/.test(error[key])).map((key) => [key, error[key]])) : {};
      return { ok: false, error: { code: error?.code ?? "failed", message: error instanceof Error ? error.message : String(error), ...receipt } };
    }
  });
}

// Pop-up menus are drawn by the page in the web's menu design (page-menu.js).
const pageMenu = createPageMenu({ handle, sendToPage });

/** The parts of a cloud computer's boot the platform reports on a session (`provisioningStage`). */
const BOOT_STAGES = new Set(["creating_computer", "starting_agent"]);
const sessionPath = (id) => `/sessions/${encodeURIComponent(String(id))}`;

handle("app:close-ready", ({ requestId, ready, error }) => {
  const window = BrowserWindow.fromWebContents(rendererCall.getStore());
  return windowCloseGuards.get(window)?.reply({ requestId, ready, error }) ?? false;
});
handle("app:info", () => ({ version: app.getVersion(), apiBase, appBase, quickAskShortcut: globalShortcut.isRegistered(QUICK_ASK_SHORTCUT) ? "⌥Space" : null }));
const prefetchPages = createPagePrefetch({
  clients: { v1: api },
  scope: () => `${cacheOwner(authStore?.read()) ?? ""}:${threadActions.selectedWorkspace()}`,
});
handle("app:prefetch", ({ pages }) => (authStore?.read() ? prefetchPages({ pages }) : { started: [] }));
handle("app:update-state", () => updates.state());
handle("app:restart-to-update", () => updates.restartToInstall());
registerExternalOpen(handle, openOutside);
const PANEL_TAB_KEY = /^[A-Za-z0-9_:.#@/-]{1,300}$/;
const PANEL_TAB_BYTES = 20_000;
const panelTabIntent = ({ tab, payload = null, document = null }) => {
  if (typeof tab !== "string" || !PANEL_TAB_KEY.test(tab)) throw new Error("Invalid panel tab");
  const carried = { tab, ...(payload && typeof payload === "object" ? { payload } : {}), ...(document && typeof document === "object" && document.source && typeof document.source === "object" ? { document: { source: document.source, label: typeof document.label === "string" ? document.label : "" } } : {}) };
  if (Buffer.byteLength(JSON.stringify(carried)) > PANEL_TAB_BYTES) throw new Error("Invalid panel tab");
  return carried;
};
const openAppWindow = ({ view = "new", id = null, prefill = null, draftKey = null, tab = null, payload = null, document = null }, options = {}) => {
  assertDeviceCurrent(options);
  if (!["new", "chat", "local", "session"].includes(view) || (view !== "new" && (typeof id !== "string" || !/^[a-zA-Z0-9_-]{1,200}$/.test(id)))) throw new Error("Invalid window target");
  if (tab !== null && view === "new") throw new Error("Invalid panel tab");
  const panelTab = tab === null ? null : panelTabIntent({ tab, payload, document });
  if (prefill !== null && (view !== "new" || typeof prefill !== "string" || prefill.length > 100000)) throw new Error("Invalid window draft");
  if (draftKey !== null && (view !== "new" || prefill !== null || typeof draftKey !== "string" || !/^new(?::[a-f0-9-]{36})?$/.test(draftKey))) throw new Error("Invalid draft target");
  if (draftKey) {
    const existing = [...appWindows].find((window) => !window.isDestroyed() && new URL(window.webContents.getURL() || ORIGIN).searchParams.get("draft") === draftKey);
    if (existing) {
      if (existing.isMinimized()) existing.restore();
      existing.webContents.send("navigate", { view: "new" });
      existing.show();
      existing.focus();
      return;
    }
  }
  createWindow({ view: { view, ...(id ? { id } : {}), ...(panelTab ? { panelTab } : {}) }, ...(prefill !== null ? { prefill } : {}), ...(draftKey ? { draftKey } : {}) });
};
handle("app:open-window", openAppWindow);
handle("arena:result-ready", (payload, event) => resultCapture.ready(payload, event));
handle("arena:result-reply", (payload, event) => resultCapture.reply(payload, event));
handle("app:take-prefill", async () => {
  const sender = rendererCall.getStore();
  const intent = windowIntents.get(sender.id);
  if (intent) {
    windowIntents.delete(sender.id);
    return { ...intent, ...(intent.paths ? { files: await droppedFiles(intent.paths, composer.MAX_FILE_BYTES), paths: undefined } : {}) };
  }
  if (sender !== mainWindow?.webContents) return {};
  const taken = { view: pendingView, prefill: pendingPrefill, grant: pendingGrant };
  pendingView = null;
  pendingPrefill = null;
  pendingGrant = null;
  return taken;
});

const linkWatch = new LinkWatch({
  api,
  onLinked: () => {
    authGeneration += 1;
    sendToPage("auth:changed", authState());
    thisMac?.connect().catch(() => {});
    ensureLocalClis();
  },
});

function acceptCredential(credential) {
  linkWatch.stop();
  computerHistory.stopProcess();
  stopKeyBackedRuns();
  authGeneration += 1;
  clearAccountRuntime();
  authStore.write(credential);
  void browserDataImport?.restoreExtensions().catch(() => {});
  if (credential.userId) void historyPage.firstRun().catch(() => {});
  thisMac?.connect().catch(() => {});
  ensureLocalClis();
  localSync?.start();
  traceLibrary.start();
  wechatReader?.start();
  driveUploads.resume();
  showWindow();
  firstImport.signedIn();
  if (credential.credentialSource !== "api-key") {
    finishLinking({ api, openOutside, appBase }).then((opened) => { if (opened) linkWatch.expect({ unlinked: true }); }).catch(() => {});
  }
}

handle("auth:state", authState);
async function signInWithBrowser() {
  const attempt = ++authAttempt;
  keyLogin?.abort();
  keyLogin = null;
  signOutRevocation = null;
  const pending = login.begin();
  sendToPage("auth:changed", authState());
  try {
    const credential = await pending;
    if (attempt === authAttempt) acceptCredential(credential);
  } catch (error) {
    if (!(error instanceof LoginCancelled)) throw error;
  } finally {
    sendToPage("auth:changed", authState());
  }
  return authState();
}
handle("auth:sign-in", signInWithBrowser);

/** A sign-in link from an older copy names a request this app never made, so its code is never used: the person is told, and signs in from here. */
async function answerStaleSignIn() {
  showWindow();
  if (authStore.read()) return;
  const again = await confirm({
    message: "This sign-in link is out of date",
    detail: "It came from an older copy of AgentSky. Sign in again from this app.",
    action: "Sign In",
  });
  if (again) await signInWithBrowser();
}
async function signInKey({ key }) {
  const generation = ++authAttempt;
  login.cancel();
  keyLogin?.abort();
  const attempt = new AbortController();
  keyLogin = attempt;
  signOutRevocation = null;
  sendToPage("auth:changed", authState());
  try {
    const credential = await validateApiKey({ key, api, signal: AbortSignal.any([attempt.signal, AbortSignal.timeout(10_000)]), translate: (text) => shellText()(text) });
    attempt.signal.throwIfAborted();
    if (generation === authAttempt) acceptCredential(credential);
  } catch (error) {
    if (!attempt.signal.aborted) throw error;
  } finally {
    if (keyLogin === attempt) keyLogin = null;
    sendToPage("auth:changed", authState());
  }
  return authState();
}
handle("auth:sign-in-key", signInKey);
function cancelDeviceSignIn(_input = {}, options = {}) {
  assertDeviceCurrent(options);
  authAttempt += 1;
  keyLogin?.abort();
  keyLogin = null;
  login.cancel();
  sendToPage("auth:changed", authState());
  return { cancelled: true };
}
handle("auth:cancel", cancelDeviceSignIn);
async function signOutApp() {
  const saved = authStore.read();
  const deadline = Date.now() + 5000;
  const device = thisMac?.revokeOwnRegistration({ ownerId: saved?.userId, bearerToken: saved?.token }, deadline - Date.now())
    ?? Promise.resolve({ status: "not_registered" });
  signOut({ status: saved?.credentialSource === "api-key" ? "retained" : "pending", device: { status: "pending" } });
  const generation = authGeneration;
  const registration = await device;
  const remaining = Math.max(0, deadline - Date.now());
  const key = saved?.credentialSource === "api-key" ? { status: "retained" }
    : remaining > 0 ? await signOutWithRevocation(api, { read: () => saved }, () => {}, remaining)
      : { status: saved?.token ? "unconfirmed" : "not_required", ...(saved?.token ? { reason: "timeout" } : { reason: "no_token" }) };
  if (generation === authGeneration && !authStore.read()) {
    signOutRevocation = { ...key, device: registration };
    sendToPage("auth:changed", authState());
  }
  return authState();
}
handle("auth:sign-out", signOutApp);

handle("catalog:agents", ({ category, q, sort }) => {
  const query = new URLSearchParams();
  if (category) query.set("category", category);
  if (q) query.set("q", q);
  if (sort) query.set("sort", sort);
  return api.request("GET", `/catalog/agents${query.size ? `?${query}` : ""}`).then((body) => body.agents);
});

const UNTITLED = "New chat";
const titleFrom = (text) => String(text).trim().split("\n")[0].trim().slice(0, 80) || UNTITLED;
const titleOf = (thread) => {
  const set = String(thread.title ?? "").trim();
  return set && !/^Playground \d+$/.test(set) ? set : titleFrom(withoutAppContext(thread.openerText));
};
const threadPath = (id) => `/threads/${encodeURIComponent(String(id))}`;
const timezone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** The chats of one workspace, as the web's rail lists them: a team slug, or "" for the personal one; no workspace lists every chat. */
async function listChats({ workspace, includes } = {}) {
  const scope = typeof workspace === "string" ? `?${new URLSearchParams({ workspace })}` : "";
  const listedThreads = await threadList.read({ workspace, includes });
  lastListScope = { workspace };
  // An app chat's synced copy is the same conversation the sidebar already lists under this Mac.
  const mirrored = localSync?.appThreadIds() ?? new Set();
  const rows = listedThreads.filter((thread) => !thread.deleting && !mirrored.has(thread.id)).map((thread) => ({
    id: thread.id,
    title: titleOf(thread),
    agentType: thread.agents[0]?.agentType ?? "",
    llm: thread.agents[0]?.llm ?? "",
    agentCount: thread.columnCount,
    updatedAt: thread.updatedAt,
    working: thread.working,
    statusLine: thread.statusLine,
    sessionId: threadActions.selectedSession(thread.id) ?? threadSessions.get(thread.id) ?? (thread.columnCount === 1 ? thread.agents[0]?.sessionId : null) ?? null,
    ...threadActions.rowFields(thread),
  }));
  dockChats = rows;
  updateDock();
  const attentionScope = workspace ?? "*";
  const read = ++teamAttentionRead;
  if (teamAttention.scope !== attentionScope) teamAttention = { scope: attentionScope, rows: [] };
  announceAttention(attentionScope, [...rows, ...teamAttention.rows]);
  // Teammates' threads the person has not opened are followed beside their own
  // chats, so a teammate's thread that starts waiting on this person is
  // announced like their own. The read never holds up the list; an answer a
  // newer list read has overtaken, or a team list that does not answer,
  // changes nothing.
  if (macOnly()) return rows;
  api.request("GET", `/threads/joinable${scope}`).then((answer) => {
    announceShares(answer?.shared);
    if (read !== teamAttentionRead || !Array.isArray(answer?.team)) return;
    teamAttention = { scope: attentionScope, rows: threads.teamAttentionRows(answer.team) };
    announceAttention(attentionScope, [...rows, ...teamAttention.rows]);
  }, () => {});
  return rows;
}

async function openChat(id) {
  const thread = await api.request("GET", threadPath(id));
  threadActions.note(thread);
  const column = thread.columns.find((entry) => entry.id === threadActions.shownColumn(thread.id)) ?? thread.columns[0];
  if (!column) throw new Error("This chat has no agent any more.");
  threadSessions.set(thread.id, column.sessionId);
  chatTitles.set(column.sessionId, titleOf(thread));
  return { id: thread.id, title: titleOf(thread), sessionId: column.sessionId, continuedOnMac: column.continuedOnMac ?? null, agentType: column.agentType, llm: column.llm, reasoningEffort: column.reasoningEffort, status: column.status, interactionMode: column.interactionMode ?? null, experience: column.experience ?? null };
}

handle("plans:available", () => planSignIn.available());
handle("plans:connected", () => authorized(connectedPlans));
handle("plans:sign-in", ({ provider }) => planSignIn.signIn(String(provider)));
handle("plans:cancel", ({ provider }) => planSignIn.cancel(String(provider)));
handle("plans:submit-code", ({ provider, code }) => planSignIn.submitCode(String(provider), code));
handle("bots:local", () => detectLocalAgents());
async function ownWorkspaceSlug() {
  const read = await threads.readWorkspaces(api);
  if (typeof read?.own?.slug !== "string" || !read.own.slug) throw new ApiError(409, "workspace_unavailable", "Your workspace could not be found. Try again.");
  return read.own.slug;
}

handle("bots:create", ({ name, job, engine, fromThisMac }) => authorized(async () => {
  const displayName = String(name).trim().slice(0, 60);
  const description = String(job ?? "").trim();
  const imported = fromThisMac === true ? localInstructions(String(engine)) : "";
  const mcpServers = fromThisMac === true ? localMcpServers(String(engine)) : [];
  const workspace = threadActions.selectedWorkspace() || await ownWorkspaceSlug();
  const { agent } = await api.request("POST", "/agents", {
    displayName,
    agentType: String(engine),
    ...(description ? { description: description.slice(0, 500), prompt: `You are ${displayName}. Your job: ${description}` } : imported ? { prompt: imported } : {}),
    ...(mcpServers.length ? { mcpServers } : {}),
  }, { idempotencyKey: crypto.randomUUID(), workspace });
  return { id: agent.id, name: agent.displayName || agent.name, agentType: agent.agentType, llm: agent.llm, createdAt: agent.createdAt, sessionId: null, status: "idle" };
}));

async function removeChat(id) {
  const sessionId = threadSessions.get(id);
  if (sessionId) {
    streams.unwatch(sessionId);
    chatTitles.delete(sessionId);
  }
  await api.request("DELETE", threadPath(id));
  threadSessions.delete(id);
  await thisMac?.endBrowsersFor(id).catch(() => {});
  await thisMac?.endScreensFor(id).catch(() => {});
}

async function nameChat(sessionId) {
  const id = [...threadSessions].find(([, session]) => session === sessionId)?.[0];
  if (!id || !untitledThreads.has(id)) return;
  const named = await api.request("POST", `${threadPath(id)}/title`, {}).catch(() => null);
  if (!named?.title) return;
  untitledThreads.delete(id);
  chatTitles.set(sessionId, named.title);
  sendToPage("chats:changed", { renamed: id, title: named.title });
}

handle("composer:options", () => authorized(() => api.request("GET", "/threads/options").then((body) => body.agents)));
composer.register({ handle, api, getDrive: () => driveUploads, authorized, openOutside, appBase, shownColumn: (id) => threadActions.shownColumn(id), sendToPage, post: (url, init, onProgress) => composer.postWithProgress(net, url, init, onProgress) });
const agentsPage = agents.register({
  handle, api, authorized, openOutside, appBase,
  captureChart: async (rect) => (await callerWindow().webContents.capturePage(rect)).toDataURL(),
  captureResult: (target, options) => resultCapture.capture(target, options),
  saveChart: async (bytes, request = {}, options = {}) => {
    let target = request.filePath;
    if (!target) {
      const { canceled, filePath } = await dialog.showSaveDialog(callerWindow(), { defaultPath: "agentsky-comparison.png" });
      if (canceled || !filePath) return { saved: null };
      target = filePath;
    }
    if (options.isCurrent) {
      const { assertTransfer, verifiedWorkspaceFile, saveTransferStream } = require("./transfer-authorization");
      assertTransfer(options, target);
      const source = request.fileId !== undefined
        ? await verifiedWorkspaceFile(api, request, options, Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
        : require("node:stream").Readable.from([bytes]);
      await saveTransferStream(target, source, options, { replace: request.replaceExisting === true });
      return { saved: target, committed: true, receipt: { status: "saved", bytes: request.fileId !== undefined ? request.sizeBytes : bytes.length,
        sha256: request.fileId !== undefined ? request.sha256 : crypto.createHash("sha256").update(bytes).digest("hex") } };
    }
    await fs.promises.writeFile(target, bytes);
    return { saved: target };
  },
  timezone: () => timezone(),
  context: () => ({ generation: authGeneration, workspace: threadActions.selectedWorkspace() || null }),
  confirm,
  opened: async ({ threadId, sessionId, title, context }) => {
    threadSessions.set(threadId, sessionId);
    chatTitles.set(sessionId, title);
    await streams.watch(sessionId, context);
  },
});
handle("chats:open", ({ id }) => authorized(() => openChat(String(id))));
handle("chats:list", ({ workspace, includes } = {}) => authorized(() => listChats({ workspace, includes })));
handle("sessions:history", ({ id, tail, before }) => authorized(async () => {
  const older = typeof before === "string" && /^\d+$/.test(before) ? before : null;
  if (older) return readSessionHistory((method, path) => api.request(method, path), sessionPath(id), { before: older });
  const summary = api.request("GET", sessionPath(id));
  summary.catch(() => {});
  const { events, earlier } = await readSessionHistory((method, path) => api.request(method, path), sessionPath(id), { tail: tail === true });
  return { events, earlier, session: (await summary).session };
}));
handle("sessions:watch", ({ id }) => streams.watch(String(id)));
handle("sessions:boot-stage", ({ id }) => authorized(async () => {
  const { session } = await api.request("GET", sessionPath(id));
  return { status: typeof session?.status === "string" ? session.status : null, stage: BOOT_STAGES.has(session?.provisioningStage) ? session.provisioningStage : null };
}));
const SENT_FROM_MAC = Object.freeze({ "x-agentsky-surface": "mac" });

const initialGoalStarts = new Map();
handle("sessions:start", ({ agentType, llm, reasoningEffort, text, localProject, browser, chromeTab, screen, secrets, initialGoal, requestId, ...extra }) => authorized(async () => {
  assertCloudSessionAllowed(macOnly);
  void notifications.askOnce(settings);
  composer.assertMacReachChoice({ ...extra, browser, chromeTab, screen });
  const held = typeof localProject?.folder === "string";
  // Pasted credentials go into the new session's vault before its agent reads the opener.
  const vaulted = Array.isArray(secrets) ? secrets.slice(0, 10).map(transcript.secretBody) : [];
  if (initialGoal && (held || vaulted.length || extra.files?.length || typeof requestId !== "string" || !/^[a-zA-Z0-9_-]{16,100}$/.test(requestId))) {
    throw new Error("A new goal needs its saved request identity and no attached files.");
  }
  const goalStartKey = initialGoal ? `${api.token()}:${requestId}` : null;
  const retainedStart = goalStartKey ? initialGoalStarts.get(goalStartKey) : null;
  // Keep failed starts retryable without letting abandoned drafts grow forever.
  if (goalStartKey && !retainedStart && initialGoalStarts.size >= 32) {
    throw new Error("Finish retrying an existing goal before starting another.");
  }
  const browserMount = retainedStart ? retainedStart.browserMount : browser === true ? await thisMac.openBrowser() : chromeTab === true ? await withChromeSetup(() => thisMac.openChromeTab()) : null;
  const screenMount = retainedStart ? retainedStart.screenMount : screen === true && await thisMac.aloneIn(extra.workspace) ? await thisMac.openScreen().catch(async (error) => {
    if (browserMount) await thisMac.endBrowser(browserMount.id).catch(() => {});
    throw error;
  }) : null;
  const startBody = retainedStart?.body ?? {
    ...composer.startFields(held || vaulted.length ? { ...extra, files: undefined, browserMount, screenMount } : { ...extra, browserMount, screenMount }),
    ...threads.startFields(extra),
    ...agents.startFields(extra),
    requestId: initialGoal || (retrySafe(requestId) && !browserMount && !screenMount && !held && !vaulted.length) ? requestId : crypto.randomUUID(),
    agentType: String(agentType),
    ...(llm ? { llm: String(llm) } : {}),
    ...(reasoningEffort ? { reasoningEffort: String(reasoningEffort) } : {}),
    text: String(text),
    ...(held || vaulted.length || initialGoal ? { holdOpener: true } : {}),
    ...(typeof extra.importId === "string" && extra.importId ? { importId: extra.importId } : {}),
    timezone: timezone(),
  };
  const savedStart = retainedStart ?? { body: startBody, browserMount, screenMount };
  if (goalStartKey) initialGoalStarts.set(goalStartKey, savedStart);
  const created = savedStart.created ?? await api.request("POST", "/threads", startBody, { workspace: startBody.workspace ?? null, headers: SENT_FROM_MAC }).catch(async (error) => {
    if (initialGoal) throw error;
    if (browserMount) await thisMac.endBrowser(browserMount.id).catch(() => {});
    if (screenMount) await thisMac.endScreen(screenMount.id, "revoked").catch(() => {});
    throw error;
  });
  if (goalStartKey) savedStart.created = created;
  if (extra.project?.live && extra.project.mount?.id) thisMac.assignFolder(extra.project.mount.id, created.playgroundId);
  if (browserMount) thisMac.assignBrowser(browserMount.id, created.playgroundId, created.columns[0].sessionId);
  if (screenMount) thisMac.assignScreen(screenMount.id, created.playgroundId);
  const sessionId = created.columns[0].sessionId;
  let copied = null;
  if (held || vaulted.length) {
    try {
      for (const secret of vaulted) await api.request("POST", `${sessionPath(sessionId)}/secrets`, secret);
      if (held) copied = await localRepos.importFolder({ folder: localProject.folder, sessionId, onProgress: (progress) => sendToPage("repos:progress", { folder: localProject.folder, ...progress }) });
      await api.request("POST", `${threadPath(created.playgroundId)}/messages`, {
        ...composer.sendFields({ files: extra.files, interactionMode: extra.interactionMode }),
        text: copied ? `${String(text)}\n\n${pullRequest.localProjectNote(copied.name)}` : String(text),
        deliveryId: crypto.randomUUID(),
        timezone: timezone(),
      }, { headers: SENT_FROM_MAC });
    } catch (error) {
      await removeChat(created.playgroundId).catch(() => {});
      throw error;
    }
  }
  threadActions.started(created, extra);
  if (initialGoal) {
    try {
      for (const column of created.columns) {
        await api.request("POST", `${sessionPath(column.sessionId)}/goal`, { objective: String(text) }, { idempotencyKey: `${requestId}:goal:${column.sessionId}` });
      }
    } catch (error) {
      error.message = `${error.message} Retry to set the goal in the existing chat.`;
      throw Object.assign(error, { playgroundId: created.playgroundId, sessionId });
    }
  }
  if (goalStartKey) initialGoalStarts.delete(goalStartKey);
  const title = titleFrom(text);
  threadSessions.set(created.playgroundId, sessionId);
  chatTitles.set(sessionId, title);
  untitledThreads.add(created.playgroundId);
  void streams.watch(sessionId);
  return { id: created.playgroundId, title, agentType: String(agentType), llm: llm ? String(llm) : "", interactionMode: extra.interactionMode === "plan" ? "plan" : null, agentCount: created.columns.length, updatedAt: new Date().toISOString(), working: true, statusLine: null, sessionId, ...(copied ? { localProject: { folder: localProject.folder, name: copied.name } } : {}) };
}));
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function retrySafe(id) {
  return typeof id === "string" && /^[a-zA-Z0-9_-]{16,100}$/.test(id);
}

handle("sessions:send", ({ chatId, text, ...extra }) => authorized(async () => {
  assertCloudSessionAllowed(macOnly);
  return sendThreadMessage({ chatId, text, ...extra });
}));

/** Sends one message to a cloud chat, with the note a chat continued from this Mac carries on its first message. */
async function sendThreadMessage({ chatId, text, deliveryId, ...extra }, { cancelled = () => false, context = {} } = {}) {
  assertCloudSessionAllowed(macOnly);
  const sessionId = threadSessions.get(String(chatId));
  if (sessionId) await streams.watch(sessionId, context);
  if (cancelled()) return;
  const lifted = text ? cloudLift.pendingNote(String(chatId)) : null;
  const { results } = await api.request("POST", `${threadPath(chatId)}/messages`, { ...composer.sendFields(extra), ...threads.sendFields(extra), text: lifted ? `${String(text)}\n\n${lifted.note}` : String(text), deliveryId: UUID.test(deliveryId ?? "") ? deliveryId : crypto.randomUUID(), timezone: timezone() }, { ...context, headers: SENT_FROM_MAC });
  const refused = Object.values(results).find((result) => !result.ok);
  if (refused) throw Object.assign(new Error(refused.error), refused.code ? { code: refused.code } : {});
  if (lifted) cloudLift.noteSent(lifted.chatId);
}
handle("sessions:interrupt", ({ chatId }) => authorized(() => {
  for (const attempt of pendingCloudLifts.values()) if (attempt.target?.threadId === String(chatId)) attempt.cancel({ notify: false });
  return api.request("POST", `${threadPath(chatId)}/interrupt`, {});
}));
// F08/F20/F29: the runs of a cloud chat's Session, and Stop, Stop all, Retry and Withdraw by run (session-runs.js).
const sessionRuns = createSessionRuns(api);
handle("sessions:runs", ({ sessionId }) => authorized(() => sessionRuns.read(String(sessionId))));
handle("sessions:stop-run", ({ sessionId, runId, all }) => authorized(() => sessionRuns.stop(String(sessionId), { runId: typeof runId === "string" ? runId : null, all: all === true })));
handle("sessions:retry-run", ({ runId }) => authorized(() => sessionRuns.retry(String(runId))));
handle("sessions:withdraw-question", ({ sessionId, requestId }) => authorized(() => sessionRuns.withdraw(String(sessionId), String(requestId))));

/**
 * Continues a chat synced from another Mac in the cloud, once the person said yes on the card that told them why the
 * message could not run on that Mac (`runs_on_mac`). The same request is asked again while the cloud session is set up.
 */
async function continueMirroredInCloud({ chatId, text, files }) {
  assertCloudSessionAllowed(macOnly);
  const body = { requestId: crypto.randomUUID(), text: String(text ?? ""), ...composer.sendFields({ files }), timezone: timezone() };
  for (let attempt = 0; ; attempt++) {
    try {
      return await api.request("POST", `${threadPath(chatId)}/continue-mirrored`, body);
    } catch (error) {
      if (error?.code !== "continue_pending" || attempt >= 30) throw error;
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
  }
}
handle("sessions:continue-mirrored", ({ chatId, text, files }) => authorized(() => continueMirroredInCloud({ chatId, text, files })));

/** When the Mac a synced chat runs on last stored its working folder in the cloud, read for the chat's owner: what
 *  continuing it in the cloud would bring. Null when none is stored, or the person is not its owner. */
handle("sessions:mirror-folder", ({ chatId }) => authorized(async () => {
  const sessionId = threadSessions.get(String(chatId));
  if (!sessionId) return null;
  try {
    const stored = await api.request("GET", `/sessions/${encodeURIComponent(sessionId)}/mirror/environment`);
    return typeof stored?.staged_at === "string" ? { storedAt: stored.staged_at } : null;
  } catch (error) {
    if (error?.status === 404) return null;
    throw error;
  }
}));

/** The thread whose artifacts a chat lists: a cloud chat's own, or the synced copy of one of the app's chats on this Mac (null while it does not sync). */
function syncedThreadOf(chatId) {
  const chat = localChats.listChats(app.getPath("userData")).find((entry) => entry.chatId === chatId);
  return chat ? localSync?.sharedThread(chat)?.playgroundId ?? null : chatId;
}
const artifactPreview = registerForWindows(artifacts.register, { kind: "artifacts", handle, api, authorized, window: callerWindow, openOutside, dataDir: () => app.getPath("userData"), appBase, send: sendToPage,
  saved: (edit) => meetings.artifactSaved(edit), threadOf: syncedThreadOf, editPreload: path.join(__dirname, "..", "preload-artifact-edit.js"), annotatePreload: path.join(__dirname, "..", "preload-artifact-annotate.js") });
threadShare.register({ handle, api, authorized, appBase, clipboard });
threadPeople.register({ handle, api, authorized });
const browserTabs = registerForWindows(sessionBrowser.register, { kind: "browser", handle, api, authorized, sendToPage, window: callerWindow, openOutside, reachFor: browserReachFor });
const threadActions = threads.register({
  handle, api, authorized, sendToPage, streams, openOutside, appBase, menu: pageMenu, dialog,
  window: callerWindow,
  threadRemoved: (id) => threadList.forget(id),
  beforeAddAgent: (id, sessionIds) => thisMac?.assertCanCompare(id, sessionIds),
  rememberSession: (id, sessionId) => {
    const before = threadSessions.get(id);
    threadSessions.set(id, sessionId);
    if (before && chatTitles.has(before)) chatTitles.set(sessionId, chatTitles.get(before));
  },
});
const workspaceFiles = workspace.register({
  handle,
  api,
  authorized,
  view: artifactPreview.view,
  chooseFile: async (name) => (await dialog.showSaveDialog(callerWindow(), { defaultPath: path.join(app.getPath("downloads"), name) })).filePath || null,
});
const driveUploads = new DriveUploads({
  api,
  file: path.join(app.getPath("userData"), "drive-uploads.json"),
  put: (url, init, onSent) => putWithProgress(net, url, init, onSent),
  mediaTypeOf: library.mediaTypeOf,
  captureAuthorization: () => {
    const authorization = thisMac?.link?.authorization;
    const ownerId = authStore?.read()?.userId;
    if (!ownerId) return null;
    const workspace = threadActions.selectedWorkspace() || null;
    return authorization?.ownerId === ownerId && authorization.workspace === workspace ? { ...authorization }
      : { ownerId, machineId: null, machineWorkspaceId: null, workspaceId: null, workspace };
  },
  captureContext: () => ({ workspace: threadActions.selectedWorkspace() || null, bearerToken: authStore?.read()?.token ?? null, generation: authGeneration }),
  currentAuth: (context, authorization) => {
    const saved = authStore?.read();
    const registered = thisMac?.link?.authorization;
    const machineMatches = authorization?.machineId === null && authorization?.workspaceId === null
      || registered && ["ownerId", "machineId", "workspaceId"].every((key) => registered[key] === authorization?.[key]);
    return Boolean(context && authorization && context.generation === authGeneration && context.bearerToken === saved?.token
      && authorization.ownerId === saved?.userId && context.workspace === authorization.workspace && machineMatches);
  },
  macOnly,
  sendWhole: async ({ path: file, name, mediaType, bytes: selectedBytes }, options, uiOptions) => {
    const lifetime = options ?? uiOptions;
    if (lifetime) assertDeviceCurrent(lifetime);
    const bytes = selectedBytes ?? await require("./transfer-authorization").readTransfer(file, options);
    if (lifetime) assertDeviceCurrent(lifetime);
    const stored = await composer.upload(api, { name, mediaType, bytes }, null, null, { allowEmpty: true, ...lifetime });
    return { id: stored.id, filename: stored.name, mime_type: stored.mediaType, size_bytes: stored.sizeBytes };
  },
  onChange: (uploads) => sendToPage("drive:uploads", uploads),
  onUploaded: (file) => sendToPage("drive:uploaded", file),
});
libraryDiscussion = library.register({
  discussionScope: () => ({ bearerToken: authStore?.read()?.token ?? null, generation: authGeneration, workspace: threadActions.selectedWorkspace() || null }),
  todoSaved: (artifactId) => meetings.todoSaved(artifactId),
  answerHere: (promptId, decision) => {
    const prompt = remoteControl.openPrompts().find((open) => open.id === promptId);
    return Boolean(prompt) && remoteControl.answerHere({ promptId, decision, chatId: prompt.chatId }).accepted === true;
  },
  handle,
  api,
  drive: driveUploads,
  authorized,
  openOutside,
  appBase,
  chooseSaveFile: async (name) => (await dialog.showSaveDialog(callerWindow(), { defaultPath: path.join(app.getPath("downloads"), name) })).filePath || null,
  chooseFiles: async ({ folders = false } = {}) => (await dialog.showOpenDialog(callerWindow(), { properties: [folders ? "openDirectory" : "openFile", "multiSelections"] })).filePaths ?? [],
  chooseFolder: async () => (await dialog.showOpenDialog(callerWindow(), { message: "Choose a skill folder", properties: ["openDirectory"] })).filePaths?.[0] ?? null,
  menu: pageMenu,
  window: callerWindow,
});
const localRepos = pullRequest.register({
  credential: () => ({ bearerToken: authStore?.read()?.token ?? null, generation: authGeneration }),
  onUnauthorized: () => void signOutIfRejected(authGeneration),
  recordQueueFile: path.join(app.getPath("userData"), "pending-pr-records.json"),
  onRecordStatus: (state) => sendToPage("repos:recording", state),
  handle,
  api,
  authorized,
  openOutside,
  chooseFolder: async () => (await dialog.showOpenDialog(callerWindow(), { message: "Choose your project folder", buttonLabel: "Choose", properties: ["openDirectory"] })).filePaths?.[0] ?? null,
  run: pullRequest.commandRunner(() => loginPath().join(":")),
});

// ── Local agents (phase 1) ───────────────────────────────────────────────────

let promptReportTimer = null;
const activeLocalRuns = new LocalRunRegistry({ onChange: () => reportPromptsSoon() }); // runId → { chatId, LocalRun }; chat readers see each chat's newest run
const pendingLocalStarts = new Map(); // chatId → preparation attempt
const pendingCloudLifts = new Map(); // chatId → cancellable transfer attempt

function localChatRunning(chatId) {
  return activeLocalRuns.has(chatId) || pendingLocalStarts.get(chatId)?.cancelled === false || pendingCloudLifts.get(chatId)?.cancelled === false;
}

async function usesLocalGateway(agent) {
  const generation = authGeneration;
  const runner = await localTurnRunner(agent);
  if (authGeneration !== generation) throw new Error("The signed-in account changed. Try again.");
  return runner.payer === "wallet";
}

function stopKeyBackedRuns() {
  for (const pending of pendingCloudLifts.values()) pending.cancel({ notify: false });
  if (!authStore?.read()) return;
  for (const pending of pendingLocalStarts.values()) pending.cancel({ notify: false });
  activeLocalRuns.stopAll();
  cloudRuns.cancelAll();
}

/** Who pays for this agent's next turn on this Mac; the one place a local run's payer is decided. */
function localTurnRunner(agent) {
  return macTurnRunnerFor({
    keyBacked: authStore?.read()?.credentialSource === "api-key" && !macOnly(),
    walletReachable: Boolean(authStore?.read()?.token) && !macOnly(),
    planReady: async () => { const bin = await resolveBinary(agent); return Boolean(bin) && await signedIn(agent, bin); },
  });
}

async function localGateway(agent, requested = {}, { walletDecided = false } = {}) {
  const generation = authGeneration;
  const saved = authStore?.read();
  if (!walletDecided && (await localTurnRunner(agent)).payer !== "wallet") return null;
  if (authGeneration !== generation) throw new Error("The signed-in account changed. Start the turn again.");
  if (!saved?.token) return null;
  const body = await threadOptions(saved.token, generation);
  if (authGeneration !== generation) throw new Error("The signed-in account changed. Start the turn again.");
  const choice = body?.agents?.find((entry) => entry.agentType === agent);
  return { token: saved.token, ...gatewayEngine(choice, requested), models: gatewayModels(choice), baseUrl: gatewayEndpoint(), apiBase };
}

// The gateway's options, read for every local turn on credits: kept per sign-in for a while, and once older read again
// behind the answer, so a turn does not wait seconds on the network (12 s were seen on a busy Mac) for what rarely changes.
const THREAD_OPTIONS_FRESH_MS = 120_000;
let threadOptionsKept = null;
async function threadOptions(token, generation) {
  const read = () => api.request("GET", "/threads/options", undefined, { bearerToken: token, workspace: null, signal: AbortSignal.timeout(10_000) })
    .then((body) => { if (authGeneration === generation) threadOptionsKept = { generation, body, at: Date.now() }; return body; });
  const kept = threadOptionsKept?.generation === generation ? threadOptionsKept : null;
  if (!kept) return read();
  if (Date.now() - kept.at > THREAD_OPTIONS_FRESH_MS && !kept.refreshing) {
    kept.refreshing = true;
    void read().catch(() => {}).finally(() => { kept.refreshing = false; });
  }
  return kept.body;
}

function recordLocalFailure(chatId, error, historyUnconfirmed = false) {
  const message = redactPlainText(String(error.message)).text;
  const dataDir = app.getPath("userData");
  let history = [];
  try { history = localChats.readHistory(dataDir, chatId).filter((row) => row?.event && typeof row.event === "object"); }
  catch { console.warn("Could not read local failure history; showing the failure live."); }
  const turn = history.slice(history.findLastIndex(({ event }) => event.type === "user.message") + 1);
  if (turn.some(({ event }) => event.type === "agent.message" && Array.isArray(event.parts) && event.parts.some((part) => part?.type === "error"))) {
    if (historyUnconfirmed) warnLocalHistory(chatId, true);
    return message;
  }
  let unconfirmed = historyUnconfirmed;
  const events = localFailureEvents(message, error.code ?? "process_error").map((event) => {
    const shown = screenLog().maskEvent(event);
    let at = null;
    try { at = localChats.appendEvent(dataDir, chatId, shown); }
    catch { unconfirmed = true; }
    return { event: shown, at };
  });
  if (unconfirmed) {
    console.warn("Local failure history could not be confirmed; showing the failure live.");
    events[0].event = { ...events[0].event, parts: [...events[0].event.parts, { type: "error", code: "local_history_unconfirmed", message: "This error may not have been saved. Copy it before closing.", retryable: false }] };
  }
  for (const { event, at } of events) sendToPage("local:event", { chatId, event: withRecordedAt(event, unconfirmed ? null : at) });
  return message;
}

function warnLocalHistory(chatId, terminal = false) {
  console.warn("Local history could not be confirmed; showing its status live.");
  const events = localFailureEvents("This reply may be missing when you reopen this chat.", "local_history_unconfirmed");
  for (const event of terminal ? events : events.slice(0, 1)) sendToPage("local:event", { chatId, event });
}

const cloudRuns = new LocalAgentRuns({
  createRun: (options) => {
    const generation = authGeneration;
    return new LocalRun({ ...options, nativeState: { dataDir: app.getPath("userData"), isolated: true }, gateway: localGateway, isCurrent: () => authGeneration === generation });
  },
  resolveBinary,
  isSignedIn: async (agent, bin) => await usesLocalGateway(agent) ? Boolean(bin) : signedIn(agent, bin),
});
const cloudRunChats = new Map();
const cloudHistoryWarnings = new WeakSet();
const warnCloudHistory = (run, terminal = false) => {
  if (cloudHistoryWarnings.has(run)) return;
  cloudHistoryWarnings.add(run);
  warnLocalHistory(run.chatId, terminal);
};

cloudRuns.on("started", (run) => {
  const dataDir = app.getPath("userData");
  run.chatId = localChats.createChat(dataDir, { ownerUserId: authStore?.read()?.userId, ownerCredentialId: authStore?.read()?.localCredentialId, agent: run.agent, folder: run.folder, workspace: threadActions.selectedWorkspace() || "" });
  const firstLine = run.prompt.split("\n")[0].slice(0, 60);
  localChats.updateChat(dataDir, run.chatId, { title: `From the cloud · ${firstLine}`, nativeState: true });
  run.process.nativeState.onPrepared = ({ cliSessionId, nativeRolloutPath, nativeRolloutPaths }) => {
    const stoppedHistory = run.status === "cancelled" && nativeRolloutPaths !== undefined && !activeLocalRuns.has(run.chatId) && localChats.listChats(dataDir).find(entry => entry.chatId === run.chatId)?.nativeRolloutPaths === null;
    if (run.status !== "running" && !stoppedHistory || !run.process.isCurrent()) throw new Error("The local turn changed before it started.");
    localChats.updateChat(dataDir, run.chatId, { cliSessionId, nativeRolloutPath, nativeRegistered: true, ...(nativeRolloutPaths !== undefined ? { nativeRolloutPaths } : {}) });
  };
  const userMessage = { type: "user.message", id: crypto.randomUUID(), content: [{ type: "text", text: run.prompt }] };
  localChats.appendEvent(dataDir, run.chatId, userMessage);
  cloudRunChats.set(run.chatId, run.id);
  sendToPage("local:event", { chatId: run.chatId, event: userMessage });
  announceLocal(run.chatId, run.agent, { need: `A cloud task started ${run.agentName} in ${run.label}.` });
});

cloudRuns.on("event", (run, event) => {
  try { localChats.appendEvent(app.getPath("userData"), run.chatId, event); }
  catch { warnCloudHistory(run); }
  sendToPage("local:event", { chatId: run.chatId, event });
});

cloudRuns.on("finished", (run) => {
  cloudRunChats.delete(run.chatId);
  const cliSessionId = run.process?.capturedCliSessionId ?? null;
  if (cliSessionId) {
    try { localChats.updateChat(app.getPath("userData"), run.chatId, { cliSessionId, ...(run.process?.nativeRolloutPath ? { nativeRolloutPath: run.process.nativeRolloutPath, nativeRolloutPaths: run.agent === "codex" && run.status !== "completed" ? null : run.process.nativeRolloutPaths } : {}) }); }
    catch { warnCloudHistory(run, true); }
  }
  if (cliSessionId) void localSync?.chatFinished({ agent: run.agent, cliSessionId }).catch(() => {});
  if (run.status === "failed") {
    const message = recordLocalFailure(run.chatId, { message: run.error });
    sendToPage("local:error", { chatId: run.chatId, message, code: null });
    announceLocal(run.chatId, run.agent, { need: message }, "failed");
    return;
  }
  sendToPage("local:done", { chatId: run.chatId, cliSessionId, stopped: run.status === "cancelled" });
  announceLocal(run.chatId, run.agent, { stopped: run.status === "cancelled" });
});

function stopCloudRun(chatId) {
  const runId = cloudRunChats.get(chatId);
  if (runId) cloudRuns.cancelRun(runId);
}

async function detectLocalEngines() {
  const generation = authGeneration;
  const engines = await readLocalEngines();
  await Promise.all(Object.entries(engines).map(async ([agent, engine]) => {
    if (engine.installed && await usesLocalGateway(agent)) {
      engine.signedIn = true;
      engine.billing = "agentsky";
    }
  }));
  if (authGeneration !== generation) throw new Error("The signed-in account changed. Try again.");
  return engines;
}

handle("local:detect", async () => ({ ...await detectLocalEngines(), diskFull: diskLevel().full && cloudWhenNeeded() }));

async function startLocalChat(options, hostOptions) {
  if (hostOptions) assertDeviceCurrent(hostOptions);
  if (!options.chatId || !options.agent || !options.text) throw new Error("local:start missing required fields");
  await shellPathReady;
  pendingCloudLifts.get(options.chatId)?.cancel({ notify: false });
  const attempt = { cancelled: false };
  const previous = pendingLocalStarts.get(options.chatId);
  previous?.cancel({ notify: false });
  pendingLocalStarts.set(options.chatId, attempt);
  try { return await prepareLocalChat(options, attempt, hostOptions); }
  catch (error) { if (attempt.cancelled) return { started: false, stopped: true }; throw error; }
  finally { if (pendingLocalStarts.get(options.chatId) === attempt) pendingLocalStarts.delete(options.chatId); }
}

const PERMISSION_MODES = ["bypass", "auto", "manual"];

/** The mode one local chat runs under: the one the person picked for it, or this Mac's. */
function chatPermissionMode(chatId) {
  const picked = chatId ? localChats.listChats(app.getPath("userData")).find((entry) => entry.chatId === chatId)?.permissionMode : null;
  return PERMISSION_MODES.includes(picked) ? picked : automationPolicy.read().mode;
}

async function prepareLocalChat({ chatId, agent, folder: given, picked = false, text, cliSessionId, model, effort, permissionMode, interactionMode = null, goal: startsGoal = false, goalTurn = false, title, automatic = false, origin = { surface: "mac" }, startRequestId = null, onSettled = () => {} }, attempt, hostOptions) {
  if (hostOptions) assertDeviceCurrent(hostOptions);
  const generation = authGeneration;
  const gatewayMode = await usesLocalGateway(agent);
  if (authGeneration !== generation) throw new Error("The signed-in account changed. Start the turn again.");
  const dataDir = app.getPath("userData");
  const known = localChats.listChats(dataDir).find((entry) => entry.chatId === chatId);
  if (known?.lifted) throw new Error("This chat continues in the cloud. Open the cloud chat to keep going.");
  if (known?.landed && await hearReturned(known)) throw new Error("This chat continues in the cloud. Open the cloud chat to keep going.");
  if (hostOptions && known && (known.workspace || null) !== hostOptions.context.workspace) throw Object.assign(new Error("This chat belongs to a different workspace."), { code: "required_action" });
  const initialFolder = known?.folder ?? given ?? defaultLocalFolder();
  if (hostOptions && !hostOptions.pathAllowed?.(initialFolder)) throw Object.assign(new Error("This folder is outside device authorization."), { code: "required_action" });
  if (!known) localChats.createChat(dataDir, { ownerUserId: authStore?.read()?.userId, ownerCredentialId: authStore?.read()?.localCredentialId, agent, folder: initialFolder, chatId, workspace: hostOptions ? hostOptions.context.workspace || "" : threadActions.selectedWorkspace() || "" });
  if (!known && title) localChats.updateChat(dataDir, chatId, { title });
  if (!known && typeof startRequestId === "string" && startRequestId) localChats.updateChat(dataDir, chatId, { startRequestId: startRequestId.slice(0, 200) });
  if (!hostOptions && PERMISSION_MODES.includes(permissionMode)) localChats.updateChat(dataDir, chatId, { permissionMode });
  if (!hostOptions && ["plan", "build"].includes(interactionMode)) localChats.updateChat(dataDir, chatId, { interactionMode });
  if (!hostOptions && startsGoal) localGoalRunner.begin(chatId, text);
  if (known && !automatic) localChats.updateChat(dataDir, chatId, { needsYou: null, ...(isFollowUpChat(chatId) ? { surfaced: true } : {}) });
  const unattended = automatic || Boolean(hostOptions) || isFollowUpChat(chatId);
  const billing = gatewayMode ? "agentsky" : "subscription";
  const savedEngine = localEnginePreference(known, billing);
  const engine = { model: model === undefined ? savedEngine.model : model || null, effort: effort === undefined ? savedEngine.effort : effort || null };
  const userMessage = { type: "user.message", id: crypto.randomUUID(), content: [{ type: "text", text }] };
  let accountCurrent = () => true;
  const authorized = () => authGeneration === generation && accountCurrent() && (!hostOptions || hostOptions.isCurrent());
  const current = () => pendingLocalStarts.get(chatId) === attempt && !attempt.cancelled && authorized();
  attempt.cancel = ({ notify = true, record = true } = {}) => {
    if (attempt.cancelled) return;
    attempt.cancelled = true;
    onSettled({ status: "stopped" });
    const at = record ? localChats.appendEvent(dataDir, chatId, userMessage) : null;
    if (!notify) return;
    if (record) sendToPage("local:event", { chatId, event: withRecordedAt(userMessage, at) });
    const saved = localChats.listChats(dataDir).find((entry) => entry.chatId === chatId);
    sendToPage("local:done", { chatId, cliSessionId: saved?.cliSessionId ?? null, stopped: true });
  };

  let folder = known?.folder ?? (picked && given ? given : await folderFinder.resolve(text, given || defaultLocalFolder()));
  if (!current()) return { started: false, stopped: true };
  if (hostOptions && !hostOptions.pathAllowed?.(folder)) throw Object.assign(new Error("This folder is outside device authorization."), { code: "required_action" });
  if (!known) {
    const saved = localChats.listChats(dataDir).find((entry) => entry.chatId === chatId);
    if (saved?.folder === initialFolder) localChats.updateChat(dataDir, chatId, { folder });
    else folder = saved?.folder ?? folder;
  }
  void notifications.askOnce(settings);
  const agentName = harnessName(agent);
  if (known?.cliSessionId) {
    const continued = await localSync?.continuedElsewhere(known);
    if (!current()) return { started: false, stopped: true };
    const cameBack = continued && known.landed && (continued.sessionId === known.landed.sessionId || continued.playgroundId === known.landed.threadId);
    if (continued && !cameBack) throw new Error("This chat continues in the cloud now, so it does not run on this Mac too. Open the cloud chat to keep going.");
  }
  const gateway = gatewayMode ? await localGateway(agent, engine, { walletDecided: true }) : null;
  if (!current()) return { started: false, stopped: true };
  if (await usesLocalGateway(agent) !== gatewayMode) {
    throw Object.assign(new Error("How this turn is paid for changed while it was starting. Start it again."), { code: "required_action" });
  }
  if (!current()) return { started: false, stopped: true };
  const effective = effectiveLocalEngine(engine, gateway);
  localChats.updateChat(dataDir, chatId, localEnginePreferencePatch(effective, billing));
  const described = describeLocalRun({ harness: agent, model: effective.model });
  localChats.updateChat(dataDir, chatId, { provider: described.provider, plan: described.plan, signInAgent: described.signInAgent });
  const turnRun = await captureTurnRun({
    origin, machine: thisMacName(), agent, bin: resolveBinary(agent),
    model: effective.model, effort: effective.effort, folder,
    reach: [...(browserAllowed() ? ["Browser"] : []), ...(screenAllowed() ? ["Screen"] : [])],
  });
  if (!current()) return { started: false, stopped: true };

  const existing = activeLocalRuns.get(chatId);
  const latest = localChats.listChats(dataDir).find((entry) => entry.chatId === chatId);
  const account = gatewayMode ? null : localAccounts.choose(agent, latest?.accountId ?? known?.accountId);
  if (account && account.id !== "default") accountCurrent = () => localAccounts.list(agent).some(candidate => candidate.id === account.id && !candidate.removing);
  if (account && account.id !== (latest?.accountId ?? known?.accountId ?? "default")) localChats.updateChat(dataDir, chatId, { accountId: account.id });
  const accountArgs = account ? await localAccounts.argsFor(agent, account.id, { isCurrent: current }) : [];
  if (!current()) return { started: false, stopped: true };
  const resumeId = latest?.cliSessionId ?? existing?.capturedCliSessionId ?? cliSessionId ?? null;
  const queues = Boolean(existing) && !hostOptions && agent === "claude_code" && activeLocalRuns.runsOf(chatId).every((other) => other.agent === "claude_code" && other.warmKey === chatId);
  if (existing && !queues) activeLocalRuns.stopChat(chatId);
  stopCloudRun(chatId);

  if (agent !== "codex") {
    prepareNativeState(agent, { dataDir, nativeId: resumeId, isolated: latest?.nativeState === true });
    localChats.updateChat(dataDir, chatId, { nativeState: true });
  }
  userMessage.run = turnRun;
  const sentAt = localChats.appendEvent(dataDir, chatId, userMessage);
  sendToPage("local:event", { chatId, event: withRecordedAt(userMessage, sentAt) });

  const landingNote = macContinue.pendingNote(chatId);
  const engineText = !hostOptions && (startsGoal || goalTurn) ? localGoalRunner.promptFor(chatId, text) : text;
  const run = new LocalRun({
    accountEnv: account ? localAccounts.envFor(agent, account.id) : {}, accountArgs,
    nativeState: { dataDir, isolated: agent !== "codex" || latest?.nativeState === true, rolloutPath: latest?.nativeRolloutPath ?? null, rolloutPaths: latest?.nativeRolloutPaths, restored: Boolean(latest?.landed && !latest?.nativeRegistered),
      onPrepared: ({ cliSessionId, nativeRolloutPath, nativeRolloutPaths }) => {
        if (!authorized() || !activeLocalRuns.isCurrent(chatId, run)) throw new Error("The local turn changed before it started.");
        localChats.updateChat(dataDir, chatId, { nativeState: true, cliSessionId, nativeRolloutPath, nativeRegistered: true, ...(nativeRolloutPaths !== undefined ? { nativeRolloutPaths } : {}) });
      },
    },
    gateway: () => gateway,
    isCurrent: authorized,
    agent,
    folder,
    text: landingNote ? `${landingNote}\n\n${engineText}` : engineText,
    cliSessionId: resumeId,
    model: effective.model,
    effort: effective.effort,
    permissionMode: hostOptions ? null : chatPermissionMode(chatId),
    interactionMode: !hostOptions && interactionMode === "plan" ? "plan" : null,
    confirm: (details) => confirmLocalCommand({ ...details, chatId, chatMode: chatPermissionMode(chatId) }),
    screen: localScreen(chatId),
    // A kept Claude Code process serves the chat's later turns with this browser too, so it follows whichever turn runs.
    browser: () => localBrowser(chatId, { folder, workspace: latest?.workspace || "", isCurrent: () => authorized() && Boolean(activeLocalRuns.get(chatId)), hostOptions }),
    reminders: () => (appsAllowed() ? remindersServer?.url ?? null : null),
    permissions: () => permissionsServer?.url ?? null,
    results: () => (authStore?.read()?.token ? resultsServer?.url ?? null : null),
    history: () => historyUrlFor(chatId, latest?.title ?? ""),
    // The person's own chat answers its Meetings, WeChat and CRM calls here; one a device call started keeps the relay.
    plugins: hostOptions ? null : () => pluginServer?.urlFor(chatId) ?? null,
    warmKey: hostOptions ? null : chatId,
    supersede: () => { for (const other of activeLocalRuns.runsOf(chatId)) if (other !== run) activeLocalRuns.stopRun(other.runId); },
  });

  run.startedAt = Date.now();
  run.described = described;
  run.accountId = account?.id ?? null;
  run.staysOnMac = Boolean(hostOptions);
  activeLocalRuns.start(chatId, run, { alongside: queues });
  pendingLocalStarts.delete(chatId);
  if (landingNote) macContinue.noteSent(chatId);
  setTimeout(() => void checkPressure(), 5_000);

  let terminalHistoryUnconfirmed = false;
  const warnTerminalHistory = (terminal = false) => {
    if (terminalHistoryUnconfirmed) return;
    terminalHistoryUnconfirmed = true;
    warnLocalHistory(chatId, terminal);
  };

  run.on("event", (event) => {
    if (event.type === "local.plan_limit") {
      const plan = planLevel({ ...event, model: described.model, plan: described.plan, signInAgent: described.signInAgent });
      if (plan) {
        planLimits.set(chatId, limitReport(plan));
        reportPromptsSoon();
        void tellPlanLimit(chatId, plan).catch(() => {});
      }
      return;
    }
    if (event.type === "user.interrupt" || event.type === "session.status_idle") {
      const shown = screenLog().maskEvent(event);
      let at = null;
      try {
        const capturedId = run.capturedCliSessionId;
        if (capturedId) localChats.updateChat(dataDir, chatId, { cliSessionId: capturedId });
        at = localChats.appendEvent(dataDir, chatId, shown);
      } catch { warnTerminalHistory(); }
      sendToPage("local:event", { chatId, event: withRecordedAt(shown, at), unattended });
      if (event.type === "session.status_idle" && !activeLocalRuns.isCurrent(chatId, run)) replies.take(`local:${chatId}`);
      return;
    }
    // A reply can arrive before the CLI process exits. Keep its identity before
    // exposing that reply, so an immediate next turn continues the same trace.
    const shown = screenLog().maskEvent(event);
    let at = null;
    try {
      const entry = localChats.listChats(dataDir).find((e) => e.chatId === chatId);
      const capturedId = run.capturedCliSessionId;
      if (capturedId && capturedId !== entry?.cliSessionId) localChats.updateChat(dataDir, chatId, { cliSessionId: capturedId });
      at = localChats.appendEvent(dataDir, chatId, shown);
      if (!entry?.title && event.type === "agent.message") {
        const history = localChats.readHistory(dataDir, chatId);
        localChats.updateChat(dataDir, chatId, { title: localChats.deriveTitle(history) });
      }
    } catch { at = null; warnTerminalHistory(); }
    sendToPage("local:event", { chatId, event: withRecordedAt(shown, at) });
    replies.add(`local:${chatId}`, shown);
  });

  const countComputerUse = () => {
    if (!run.computerUse) return true;
    const event = computerUseEvent(userMessage.id, run.computerUse);
    let at = sentAt;
    try { localChats.appendEvent(dataDir, chatId, event); }
    catch { at = null; }
    sendToPage("local:event", { chatId, event: withRecordedAt({ ...userMessage, run: { ...turnRun, computerUse: run.computerUse } }, at) });
    return at !== null;
  };

  run.on("done", ({ cliSessionId: newCliSessionId, nativeRolloutPath, nativeRolloutPaths, stopped }) => {
    if (!activeLocalRuns.settle(chatId, run)) return;
    if (!countComputerUse()) warnTerminalHistory(true);
    onSettled({ status: stopped ? "stopped" : "reviewed" });
    const wholeReply = replies.latest(`local:${chatId}`);
    const reply = replies.take(`local:${chatId}`);
    const outcome = stopped === true ? null : isFollowUpChat(chatId) ? followUpOutcome(reply) : { ...followUpOutcome(reply), surfaced: true };
    try { localChats.updateChat(app.getPath("userData"), chatId, { cliSessionId: newCliSessionId, ...(nativeRolloutPath ? { nativeRolloutPath, nativeRolloutPaths } : {}), ...(outcome ? { needsYou: outcome.needsYou } : {}), ...(outcome?.surfaced ? { surfaced: true } : {}) }); }
    catch { warnTerminalHistory(true); }
    void localSync?.chatFinished({ agent, cliSessionId: newCliSessionId }).catch(() => {});
    sendToPage("local:done", { chatId, cliSessionId: newCliSessionId, stopped: stopped === true });
    if (stopped !== true && continueOnNextAccount(chatId, agent, newCliSessionId)) return;
    if (localGoalRunner.afterTurn(chatId, agent, newCliSessionId, { reply: wholeReply, stopped: stopped === true })) return;
    if (outcome && !outcome.surfaced) return;
    if (unattended && stopped !== true && !outcome?.needsYou) return;
    announceLocal(chatId, agent, { need: outcome?.needsYou ? reply || null : null, stopped: stopped === true }, outcome?.needsYou ? "question" : "finished");
  });

  run.on("error", (err) => {
    if (!activeLocalRuns.settle(chatId, run)) return;
    let historyUnconfirmed = !countComputerUse();
    onSettled({ status: "failed" });
    const capturedId = run.capturedCliSessionId;
    try {
      if (capturedId) localChats.updateChat(app.getPath("userData"), chatId, { cliSessionId: capturedId, ...(agent === "codex" ? { nativeRolloutPaths: null } : {}) });
      else if (resumeId) localChats.updateChat(app.getPath("userData"), chatId, { cliSessionId: null });
      if (isFollowUpChat(chatId)) localChats.updateChat(app.getPath("userData"), chatId, { surfaced: true });
    } catch { historyUnconfirmed = true; }
    if (continueOnNextAccount(chatId, agent, capturedId ?? resumeId)) {
      sendToPage("local:done", { chatId, cliSessionId: capturedId ?? resumeId ?? null, stopped: false });
      return;
    }
    const message = recordLocalFailure(chatId, err, historyUnconfirmed);
    sendToPage("local:error", { chatId, message, code: err.code ?? null });
    localGoalRunner.afterTurn(chatId, agent, null, { failed: true });
    replies.take(`local:${chatId}`);
    announceLocal(chatId, agent, { need: message }, "failed");
  });

  run.start().catch((err) => {
    if (!activeLocalRuns.settle(chatId, run)) return;
    onSettled({ status: "failed" });
    const message = recordLocalFailure(chatId, err);
    sendToPage("local:error", { chatId, message, code: err.code ?? null });
    localGoalRunner.afterTurn(chatId, agent, null, { failed: true });
  });

  return hostOptions ? { started: true, folder, committed: true, receipt: { status: "started", chatId } } : { started: true, folder };
}

handle("local:start", ({ onSettled, startRequestId: _startRequestId, ...options }) => startLocalChat(options));

/**
 * A run the platform admitted for this Mac, started in its own folder (never the owner's files) with the run's model
 * credential. The owner is asked about each command, as for any teammate's agent; the run ends through its lease.
 */
async function startAdmittedRun({ runId, agent, text, gateway }) {
  const folder = path.join(app.getPath("userData"), "admitted-runs", String(runId).replace(/[^A-Za-z0-9_-]/g, ""));
  await fs.promises.mkdir(folder, { recursive: true, mode: 0o700 });
  const run = new LocalRun({ agent, folder, text, gateway: () => gateway, isCurrent: () => true,
    confirm: (details) => confirmLocalCommand({ ...details, chatId: `admitted-${runId}`, chatMode: "manual" }) });
  run.start().catch((error) => run.emit("error", error));
  return run;
}
handle("local:stage-file", ({ chatId, path: filePath, name, bytes }) => stageLocalAttachment(path.join(app.getPath("userData"), "local-attachments"), { chatId, path: filePath, name, bytes }));
function homeFolder(folder) {
  if (typeof folder !== "string" || !path.isAbsolute(folder)) return null;
  const resolved = path.resolve(folder);
  return resolved.startsWith(`${app.getPath("home")}${path.sep}`) ? resolved : null;
}
handle("local:folder-search", ({ chatId, folder, q = "" } = {}) => searchLocalFolder(chatId
  ? localChats.listChats(app.getPath("userData")).find((entry) => entry.chatId === chatId)?.folder ?? null
  : homeFolder(folder), q));
// The gateway answer the model picker last read, per account and agent: what it shows when a read stalls.
const pickerGateways = new Map();
const pickerGateway = (agent) => lastGoodRead(() => localGateway(agent), `${authGeneration}:${agent}`, pickerGateways);

async function localModelChoices(agent) {
  const gateway = await pickerGateway(agent);
  return gateway ? gateway.models : localModels.list(agent);
}

async function localModelDefault(agent) {
  const gateway = await pickerGateway(agent);
  return gateway ? { model: gateway.model, name: gateway.models.find((model) => model.id === gateway.model)?.name, effort: gateway.effort } : localModels.nativeDefault(agent);
}

handle("local:models", ({ agent }) => localModelChoices(agent));
handle("local:nativeDefault", ({ agent }) => localModelDefault(agent));
async function setLocalChatEngine(chatId, { model = null, effort = null }) {
  const generation = authGeneration;
  const chat = localChats.listChats(app.getPath("userData")).find((entry) => entry.chatId === chatId);
  if (!chat) throw new Error("That chat is no longer on this Mac.");
  const gateway = await localGateway(chat.agent, { model, effort });
  if (authGeneration !== generation) throw new Error("The signed-in account changed. Try again.");
  const latest = localChats.listChats(app.getPath("userData")).find((entry) => entry.chatId === chatId);
  const billing = gateway ? "agentsky" : "subscription";
  if (!latest || JSON.stringify(localEnginePreference(latest, billing)) !== JSON.stringify(localEnginePreference(chat, billing))) throw Object.assign(new Error("This chat changed while saving. Try again."), { code: "conflict" });
  const next = effectiveLocalEngine({ model: model || null, effort: effort || null }, gateway);
  localChats.updateChat(app.getPath("userData"), chatId, localEnginePreferencePatch(next, billing));
  return next;
}

handle("local:permission-mode", ({ chatId = null, mode } = {}) => {
  if (mode !== undefined) {
    if (!PERMISSION_MODES.includes(mode)) throw new Error("Unknown permission mode.");
    localChats.updateChat(app.getPath("userData"), chatId, { permissionMode: mode });
  }
  return { mode: chatPermissionMode(chatId) };
});
handle("local:engine", ({ chatId, model = null, effort = null }) => setLocalChatEngine(chatId, { model, effort }));

const continuedRetries = new Set();

/**
 * A conversation that went on in the cloud from another device, by this person or a teammate, stops on this Mac, so
 * it has one stream: its run here ends and the person hears where it went on. Once its cloud thread is known, that
 * thread is the chat from then on and replaces the local row. A cloud chat not yet known by its thread is asked about
 * again for a little while.
 */
function continuedInCloud({ key, origin, title, sessionId, playgroundId }) {
  const dataDir = app.getPath("userData");
  const chat = localChats.listChats(dataDir).find((entry) => localSync?.keyForChat(entry) === key && !(entry.landed && (entry.landed.sessionId === sessionId || entry.landed.threadId === playgroundId)));
  if (chat) {
    pendingLocalStarts.get(chat.chatId)?.cancel({ notify: false });
    const run = activeLocalRuns.get(chat.chatId);
    if (run) activeLocalRuns.stopChat(chat.chatId);
    if (!chat.lifted) localChats.updateChat(dataDir, chat.chatId, { lifted: { threadId: playgroundId ?? null, sessionId: sessionId ?? null, mode: "web", at: new Date().toISOString(), folder: chat.folder ?? null, folderName: null, notePending: false } });
    if (playgroundId && sessionId) threadSessions.set(playgroundId, sessionId);
    sendToPage("local:done", { chatId: chat.chatId, cliSessionId: chat.cliSessionId ?? null, stopped: Boolean(run), ...(playgroundId ? { continuedIn: playgroundId, workspace: typeof chat.workspace === "string" ? chat.workspace : localSync?.threadFor(chat)?.workspace ?? "" } : {}) });
    if (!playgroundId && !continuedRetries.has(key)) {
      continuedRetries.add(key);
      let tries = 0;
      const again = () => {
        const current = localChats.listChats(dataDir).find((entry) => entry.chatId === chat.chatId);
        if (current?.lifted?.threadId || tries++ >= 24) { continuedRetries.delete(key); return; }
        void localSync?.continuedElsewhere(current).finally(() => setTimeout(again, 5000));
      };
      setTimeout(again, 5000);
    }
    return;
  }
}

function stopLocalChat(chatId) {
  pendingCloudLifts.get(chatId)?.cancel();
  const pending = pendingLocalStarts.get(chatId);
  pending?.cancel();
  const runs = activeLocalRuns.runsOf(chatId);
  for (const run of runs) run.stop();
  if (!runs.length && warmClaude.get(chatId)?.followingOn) warmClaude.get(chatId).interrupt();
  stopCloudRun(chatId);
  return { stopped: true };
}

handle("local:stop", ({ chatId }) => stopLocalChat(chatId));

const searchLocalChats = localChats.createSearchReader({
  dataDir: () => app.getPath("userData"),
  identity: () => ({ ownerUserId: authStore?.read()?.userId ?? null, ownerCredentialId: authStore?.read()?.localCredentialId ?? null, generation: authGeneration, workspace: threadActions.selectedWorkspace() || "" }),
  visible: chat => !leftTheList(chat) && !localSync?.continuedHere(chat) && (!isFollowUpChat(chat.chatId) || chat.surfaced === true),
  syncedThread: entry => localSync?.threadFor(entry)?.playgroundId ?? null,
});
handle("local:search", input => searchLocalChats(input));
handle("local:cancel-search", ({ requestId }) => { searchLocalChats.cancel(requestId); return { cancelled: true }; });

function listLocalChats() {
  try { return localChats.listChats(app.getPath("userData"), { strict: true }); }
  catch { throw new Error("Your chats on this Mac could not be read. Quit and reopen AgentSky."); }
}

handle("local:list", () => { sweepReturnedSoon(); return listLocalChats().filter((chat) => !leftTheList(chat) && !localSync?.continuedHere(chat)); });

function moveLocalChat(chatId, folder) {
  localChats.updateChat(app.getPath("userData"), chatId, { folder });
  return { updated: true };
}

handle("local:update-folder", ({ chatId, folder }) => moveLocalChat(chatId, folder));

/** The git branch a chat on this Mac works on, read from its own saved folder (never a folder the page names); null outside a repository. */
handle("local:branch", async ({ chatId }) => {
  const folder = localChats.listChats(app.getPath("userData")).find((entry) => entry.chatId === chatId)?.folder;
  if (typeof folder !== "string" || !path.isAbsolute(folder) || !fs.existsSync(folder)) return { branch: null };
  const args = await guardedGit(["-C", folder, "rev-parse", "--abbrev-ref", "HEAD"]);
  return new Promise((resolve) => {
    execFile("git", args, { timeout: 3000 }, (error, stdout) => {
      const branch = error ? "" : String(stdout).trim();
      resolve({ branch: branch && branch !== "HEAD" && !/[\x00-\x1f]/.test(branch) ? branch.slice(0, 200) : null });
    });
  });
});

const LOCAL_EXEC_TIMEOUT_MS = 120_000;
const LOCAL_EXEC_OUTPUT_BYTES = 64_000;

/** Runs one command the person typed into a chat's Terminal tab, in that chat's own saved folder (never a folder the
 *  page names), through their login shell; answers as the cloud sandbox does. */
handle("local:exec", ({ chatId, command }) => {
  if (typeof command !== "string" || !command.trim() || command.length > 100_000) throw new Error("Type a command to run.");
  const folder = localChats.listChats(app.getPath("userData")).find((entry) => entry.chatId === chatId)?.folder;
  if (typeof folder !== "string" || !path.isAbsolute(folder) || !fs.existsSync(folder)) throw new Error("This chat has no folder on this Mac.");
  const shell = process.env.SHELL && path.isAbsolute(process.env.SHELL) ? process.env.SHELL : "/bin/zsh";
  const cut = (text) => (Buffer.byteLength(text) > LOCAL_EXEC_OUTPUT_BYTES ? Buffer.from(text).subarray(0, LOCAL_EXEC_OUTPUT_BYTES).toString() : text);
  return new Promise((resolve) => {
    execFile(shell, ["-lc", command], { cwd: folder, timeout: LOCAL_EXEC_TIMEOUT_MS, maxBuffer: LOCAL_EXEC_OUTPUT_BYTES * 4, env: process.env }, (error, stdout, stderr) => {
      const out = String(stdout ?? "");
      const err = String(stderr ?? "");
      const timedOut = Boolean(error?.killed);
      resolve({ exit_code: timedOut ? 124 : typeof error?.code === "number" ? error.code : error ? 1 : 0, stdout: cut(out), stderr: cut(err), truncated: out.length !== cut(out).length || err.length !== cut(err).length, timed_out: timedOut });
    });
  });
});

function withRecordedAt(event, at) {
  return (event?.type === "user.message" || event?.type === "agent.message") && at ? { ...event, recordedAt: at } : event;
}

function thisMacName() {
  return localSync?.machine ?? os.hostname().replace(/\.local$/, "");
}

async function openLocalChat(chatId, before = null) {
  const dataDir = app.getPath("userData");
  let page = await localChats.readPage(dataDir, chatId, { before });
  if (page.earlier !== null && page.records.some(({ event }) => hasLegacyIds(event))) page = await localChats.readPage(dataDir, chatId, { before, maxBytes: Infinity });
  const entries = localChats.listChats(dataDir);
  const meta = entries.find((e) => e.chatId === chatId) ?? null;
  let turn = 0;
  return { meta, running: localChatRunning(chatId), earlier: page.earlier === null ? null : String(page.earlier), events: withComputerUse(page.records).map(({ event, at, offset }) => {
    if (event.type === "session.status_running") turn += 1;
    return { ...normalizeLocalEvent(withRecordedAt(event, at), { prefix: `legacy-turn-${turn}:` }), rowId: offset + 1 };
  }) };
}

handle("local:open", ({ chatId, before }) => openLocalChat(chatId, typeof before === "string" && /^\d+$/.test(before) ? Number(before) : null));
handle("transcript:tool-images", async ({ sessionId, chatId, callId }) => {
  const chat = chatId ? localChats.listChats(app.getPath("userData")).find((entry) => entry.chatId === chatId) : null;
  if ((!chat && !sessionId) || typeof callId !== "string" || !callId) return { images: [] };
  return { images: await localSync?.toolImages({ sessionId, chat, callId }) ?? [] };
});

/**
 * The folder a new chat on this Mac starts in: the last folder the person worked in, else ~/AgentSky. A folder inside
 * the app's own data (the meeting follow-ups' notes folder, a landing folder) is never one, so an automatic chat cannot
 * make the person's next chat write into it.
 */
function defaultLocalFolder() {
  const dataDir = path.resolve(app.getPath("userData"));
  const ownData = (folder) => path.resolve(folder) === dataDir || path.resolve(folder).startsWith(dataDir + path.sep);
  const recent = localChats.listChats(dataDir).map((entry) => entry.folder).find((folder) => typeof folder === "string" && !ownData(folder) && fs.existsSync(folder));
  if (recent) return recent;
  const folder = path.join(app.getPath("home"), BRAND.productName);
  fs.mkdirSync(folder, { recursive: true });
  return folder;
}

const folderFinder = createFolderFinder({ home: app.getPath("home") });

handle("local:default-folder", () => {
  folderFinder.warm();
  return defaultLocalFolder();
});

handle("local:choose-folder", async () => {
  const { filePaths } = await dialog.showOpenDialog(callerWindow(), {
    message: "Choose a folder for this local agent",
    properties: ["openDirectory", "createDirectory"],
  });
  return filePaths?.[0] ?? null;
});

handle("local:menu", async ({ chatId, title }) => {
  const entry = localChats.listChats(app.getPath("userData")).find((candidate) => candidate.chatId === chatId);
  const mirror = authStore?.read()?.token && localSync ? localSync.threadFor(entry) : null;
  const canLift = Boolean(entry?.cliSessionId && !entry.lifted && !macOnly() && authStore?.read()?.token);
  const chosen = await localMenu({ title, mirror, canLift, archived: Boolean(entry?.archivedAt) });
  if (chosen === "open-web" && mirror?.playgroundId) { openOutside(`${appBase}/playground/${encodeURIComponent(mirror.playgroundId)}`); return null; }
  if (chosen === "sync-off" || chosen === "sync-on") localSync.setChat(mirror.key, chosen === "sync-on");
  if (chosen === "archive" || chosen === "unarchive") localChats.updateChat(app.getPath("userData"), chatId, { archivedAt: chosen === "archive" ? Date.now() : null });
  return chosen;
});

const localMenu = ({ title, mirror, canLift, archived = false }) => new Promise((resolve) => {
  let chosen = null;
  const pick = (command) => () => { chosen = command; };
  const rename = { label: "Rename…", glyph: "lucide-pencil", click: pick("rename") };
  const remove = { label: "Delete Chat…", glyph: "lucide-trash-2", danger: true, click: pick("delete") };
  pageMenu.buildFromTemplate(archived ? [rename, { type: "separator" }, { label: "Unarchive", glyph: "lucide-archive-restore", click: pick("unarchive") }, remove] : [
    rename,
    ...(canLift ? [{ label: "Continue in the Cloud", sublabel: "Uses AgentSky credits", glyph: "lucide-cloud-upload", click: pick("continue-cloud") }] : []),
    ...(mirror?.playgroundId && !mirror.excluded ? [{ label: "Open on the Web", glyph: "lucide-external-link", click: pick("open-web") }] : []),
    ...(mirror ? [mirror.excluded ? { label: "Sync This Chat", glyph: "lucide-cloud", click: pick("sync-on") } : { label: "Stop Syncing", glyph: "lucide-cloud-off", click: pick("sync-off") }] : []),
    { type: "separator" },
    { label: "Archive", glyph: "lucide-archive", click: pick("archive") },
    remove,
  ]).popup({ window: callerWindow(), callback: () => setImmediate(async () => {
    if (chosen !== "delete") { resolve(chosen); return; }
    const agreed = await confirm({ message: `Delete “${String(title ?? "Local chat")}”?`, detail: "The conversation is removed from this Mac. This cannot be undone.", action: "Delete" });
    resolve(agreed ? "delete" : null);
  }) });
});

const macContinue = new MacContinue({ api, chats: localChats, dataDir: () => app.getPath("userData"), installed: (agent) => resolveBinary(agent).then(Boolean), machineId: () => thisMac?.link?.machineId ?? null });

function macContinueContext() {
  const saved = authStore.read();
  return { workspace: threadActions.selectedWorkspace() || null, bearerToken: saved?.token ?? null };
}

function announceReturned(entry) {
  const run = activeLocalRuns.get(entry.chatId);
  if (run) activeLocalRuns.stopChat(entry.chatId);
  threadSessions.set(entry.lifted.threadId, entry.lifted.sessionId);
  sendToPage("local:done", { chatId: entry.chatId, cliSessionId: entry.cliSessionId ?? null, stopped: Boolean(run), continuedIn: entry.lifted.threadId, workspace: typeof entry.workspace === "string" ? entry.workspace : "" });
}

async function hearReturned(entry) {
  const asked = await Promise.race([macContinue.wentBack(entry, macContinueContext()), new Promise((resolve) => setTimeout(() => resolve(false), 3000))]);
  if (!asked) return false;
  announceReturned(macContinue.noteReturned(entry));
  return true;
}

let returnedSweptAt = 0;
function sweepReturnedSoon() {
  if (!authStore?.read()?.token || Date.now() - returnedSweptAt < 30_000) return;
  returnedSweptAt = Date.now();
  meetings.recoverFollowUps();
  void macContinue.sweepReturned(macContinueContext()).then((changed) => changed.forEach(announceReturned), () => {});
}

handle("local:return-to-cloud", ({ sessionId }) => authorized(async () => {
  const entry = await macContinue.returnToCloud({ sessionId: String(sessionId ?? "") }, macContinueContext());
  if (entry) announceReturned(entry);
  return { returned: true };
}));

handle("local:continue-here", ({ threadId, sessionId, agentType, title }) => authorized(async () => {
  const saved = authStore.read();
  const result = await macContinue.continueHere(
    { threadId: String(threadId ?? ""), sessionId: String(sessionId ?? ""), agentType: String(agentType ?? ""), title: typeof title === "string" ? title.slice(0, 120) : null },
    { context: { ownerUserId: saved?.userId ?? null, ownerCredentialId: saved?.localCredentialId ?? null, workspace: threadActions.selectedWorkspace() || null, bearerToken: saved?.token ?? null } },
  );
  const verified = authStore.read();
  if (!saved?.userId && saved?.localCredentialId && verified?.localCredentialId === saved.localCredentialId && verified?.userId) {
    localChats.bindCredentialOwner(app.getPath("userData"), saved.localCredentialId, verified.userId);
  }
  return result;
}));

const cloudLift = new CloudLift({ api, browserTabs: macBrowserTabs, repos: localRepos, chats: localChats, dataDir: () => app.getPath("userData"), syncedCopy: (entry) => localSync?.threadFor(entry)?.sessionId ?? null, selectedInput: (entry, options) => meetings.followUpCloudInput(entry, options) });
let liftChecked = { at: 0, value: null };

/**
 * Whether this local chat can continue in the cloud: the one condition behind a pressure notice's "Continue in the
 * cloud" and the moves when this Mac goes away. A running chat counts by the session id its run captured.
 */
async function canContinueInCloud(entry) {
  if (!entry || entry.lifted || macOnly() || !authStore?.read()?.token) return false;
  if (!entry.cliSessionId && !activeLocalRuns.get(entry.chatId)?.capturedCliSessionId) return false;
  return Boolean(await liftAvailability({ workspace: typeof entry.workspace === "string" ? entry.workspace || null : threadActions.selectedWorkspace() || null, bearerToken: authStore?.read()?.token ?? null, generation: authGeneration }));
}

async function liftAvailability(context = { workspace: threadActions.selectedWorkspace() || null, bearerToken: authStore?.read()?.token ?? null, generation: authGeneration }) {
  if (liftChecked.generation === context.generation && liftChecked.workspace === context.workspace && Date.now() - liftChecked.at < 60_000) return liftChecked.value;
  const value = await cloudLift.available(context);
  liftChecked = { at: Date.now(), value, generation: context.generation, workspace: context.workspace };
  return value;
}

handle("local:lift", ({ chatId, agentType = null }) => authorized(async () => {
  assertCloudSessionAllowed(macOnly);
  if (agentType && !isLocalHarness(agentType)) throw new Error(`Choose ${LOCAL_HARNESS_IDS.map(harnessName).join(" or ")} to continue in the cloud.`);
  const entry = localChats.listChats(app.getPath("userData")).find((chat) => chat.chatId === chatId);
  if (!agentType || agentType === entry?.agent) return moveToCloud(chatId, "manual");
  return moveToCloud(chatId, "manual", { agentType, copyFolder: true, handoff: true });
}));

// ── This Mac under pressure ──────────────────────────────────────────────────
// A disk over 90% full, critical memory, a reached plan limit, a dying battery or sleep moves every unfinished chat
// that can continue in the cloud and does not need this Mac (`staysOnThisMac`), unless the balance is known to be $0; a chat never runs in both places. One that
// does not move keeps running here, and the person hears about the pressure itself only when they can do something.

const OUT_OF_CREDITS = new Set(["NO_CREDITS", "insufficient_credits", "payment_setup_required"]);

const pressure = new PressureMonitor();
const pressureTold = new PressureMonitor({ quietMs: TOLD_QUIET_MS });
let leaving = null;

/** True only when the cloud balance was read and is $0; an unreadable balance is not news. */
async function cloudBalanceEmpty() {
  try {
    const { spendableUsd } = await billing.readBilling({ api, card: false });
    return spendableUsd !== null && spendableUsd <= 0;
  } catch {
    return false;
  }
}

const agentLabel = harnessName;

async function cloudPayerName(agentType, model = null) {
  try {
    return cloudPlanName(agentType, (await api.request("GET", "/threads/options"))?.agents, model);
  } catch {
    return null;
  }
}

/**
 * Says one pressure above the composer of each of `chatIds`. Only what has reached critical also interrupts, and only
 * once: a plan limit belongs to the plan and the rest to this Mac, however many chats it touches.
 */
async function tellPressure(kind, level, detail, chatIds) {
  const entries = localChats.listChats(app.getPath("userData"));
  const autoMove = cloudWhenNeeded();
  let cloudEmpty = null;
  let told = level !== "critical" || !pressureTold.observe(kind === "plan" ? `plan:${detail.plan ?? detail.harness}` : kind, level);
  for (const chatId of chatIds) {
    const entry = entries.find((candidate) => candidate.chatId === chatId);
    if (!entry || entry.lifted) continue;
    const canLift = !(kind === "disk" && autoMove) && await canContinueInCloud(entry);
    if (canLift && cloudEmpty === null) cloudEmpty = await cloudBalanceEmpty();
    const cloudPlan = canLift ? await cloudPayerName(entry.agent, entry.model || detail?.model) : null;
    const notice = detail.nextAccount ? { ...pressureNotice({ kind, level, detail, agentName: agentLabel(entry.agent), canLift: false, autoMove, t: shellText() }), action: `account:${detail.nextAccount.id}`, actionLabel: shellText()("Switch to {account}", { account: detail.nextAccount.label }) } : pressureNotice({ kind, level, detail, agentName: agentLabel(entry.agent), canLift, autoMove, cloudEmpty: Boolean(cloudEmpty), cloudPlan, localCredits: await usesLocalGateway(entry.agent), locale: app.getLocale(), t: shellText() });
    if (!notice) continue;
    sendToPage("local:pressure", { chatId, notice });
    if (told) continue;
    told = true;
    const systemBody = notice.note ? `${notice.body} ${notice.note}` : notice.body;
    tell("mac_pressure", { title: notice.title, body: notice.body, systemBody, covers: kind, tag: `pressure:${kind}`, view: { view: "local", id: chatId }, actions: notice.actionLabel ? [notice.actionLabel] : [], onPress: (type) => {
      openView({ view: "local", id: chatId });
      if (type === "action") pressureAction(chatId, notice.action);
    } });
  }
}

function pressureAction(chatId, action) {
  if (typeof action === "string" && action.startsWith("account:")) setChatAccount(chatId, action.slice("account:".length), { resume: true });
  else if (action === "lift") sendToPage("local:pressure-lift", { chatId });
  else if (action === "storage") void shell.openExternal(STORAGE_SETTINGS).catch(() => {});
}

async function removeLocalAccount(agent, id) {
  const removing = localAccounts.remove(agent, id);
  for (const [, run] of activeLocalRuns.allRuns()) if (run.agent === agent && run.accountId === id) run.stop();
  for (const chat of localChats.listChats(app.getPath("userData"))) {
    if (chat.agent === agent && chat.accountId === id) pendingLocalStarts.get(chat.chatId)?.cancel();
  }
  try { return await removing; }
  finally { sendToPage("localAccounts:changed", {}); }
}

handle("localAccounts:list", ({ agent }) => ({ accounts: localAccounts.list(agent), mode: localAccounts.mode() }));
handle("localAccounts:add", ({ agent, label }) => localAccounts.add(agent, label).then((added) => { sendToPage("localAccounts:changed", {}); return added; }));
handle("localAccounts:cancel-add", ({ agent }) => localAccounts.cancelAdd(agent));
handle("localAccounts:remove", ({ agent, id }) => removeLocalAccount(agent, id));
handle("localAccounts:set-mode", ({ mode }) => localAccounts.setMode(mode));
handle("localAccounts:set-chat-account", ({ chatId, accountId, resume }) => setChatAccount(chatId, accountId, { resume: resume === true }));
handle("local:pressure-action", ({ chatId, action }) => pressureAction(chatId, action));

const untriedMoves = (kind, chatIds) => chatIds.filter((chatId) => pressure.observe(`${kind}-move:${chatId}`, "critical"));

const accountContinuations = new Map();

/** After a turn that hit its plan limit ended: resumes the chat on the account chosen for it. Answers whether it did. */
function continueOnNextAccount(chatId, agent, cliSessionId) {
  const next = accountContinuations.get(chatId);
  if (!next) return false;
  accountContinuations.delete(chatId);
  const entry = localChats.listChats(app.getPath("userData")).find((candidate) => candidate.chatId === chatId);
  if (!entry || entry.lifted) return false;
  void startLocalChat({ chatId, agent, cliSessionId, text: `Keep going with what you were doing. My plan's limit ran out on one account, so this chat switched to ${next.label}.`, automatic: true })
    .catch((error) => sendToPage("local:error", { chatId, message: error.message, code: error.code ?? null }));
  return true;
}

/** Puts a chat on another account of its agent, from its next turn. A chat waiting on its limit continues right away. */
function setChatAccount(chatId, accountId, { resume = false } = {}) {
  const dataDir = app.getPath("userData");
  const entry = localChats.listChats(dataDir).find((candidate) => candidate.chatId === chatId);
  if (!entry || entry.lifted) throw new Error("This chat is not running on this Mac.");
  const account = localAccounts.list(entry.agent).find((candidate) => candidate.id === accountId && !candidate.removing);
  if (!account) throw new Error("Unknown account.");
  localChats.updateChat(dataDir, chatId, { accountId });
  sendToPage("localAccounts:changed", {});
  if (!resume) return { chatId, accountId, committed: true, receipt: { status: "account_set" } };
  if (activeLocalRuns.has(chatId)) accountContinuations.set(chatId, account);
  else continueOnNextAccountNow(entry, account);
  return { chatId, accountId, committed: true, receipt: { status: "continuing" } };
}

function continueOnNextAccountNow(entry, account) {
  accountContinuations.set(entry.chatId, account);
  continueOnNextAccount(entry.chatId, entry.agent, entry.cliSessionId ?? null);
}

async function tellPlanLimit(chatId, plan) {
  const run = activeLocalRuns.get(chatId);
  const ownSignIn = Boolean(run?.accountId) && (plan.signInAgent ?? plan.harness) === plan.harness;
  if (ownSignIn) localAccounts.observe(plan.harness, run.accountId, plan);
  if (plan.level === "critical" && ownSignIn) {
    const next = localAccounts.limitReached(plan.harness, run.accountId, plan.resetsAt);
    sendToPage("localAccounts:changed", {});
    if (next && localAccounts.mode() === "auto") {
      localChats.updateChat(app.getPath("userData"), chatId, { accountId: next.id });
      accountContinuations.set(chatId, next);
      tell("mac_pressure", { title: shellText()("Switched to {account}", { account: next.label }), body: shellText()("The plan limit ran out on the other account. This chat keeps going."), tag: `account:${chatId}`, view: { view: "local", id: chatId }, actions: [], onPress: () => openView({ view: "local", id: chatId }) });
      return;
    }
    if (next) {
      plan = { ...plan, nextAccount: next };
    }
  }
  const entry = localChats.listChats(app.getPath("userData")).find((candidate) => candidate.chatId === chatId);
  const moves = plan.level === "critical" && !plan.nextAccount && cloudWhenNeeded() && !sameLimitInCloud("plan", plan, await cloudPayerName(entry?.agent, entry?.model || plan.model));
  const stayed = moves ? await leave("plan", null, [chatId]) : [chatId];
  if (stayed.length && pressure.observe(`plan:${chatId}`, plan.level)) await tellPressure("plan", plan.level, plan, stayed);
}

async function checkPressure() {
  if (!activeLocalRuns.size) return;
  const disk = diskLevel();
  if (disk.full && cloudWhenNeeded()) {
    const chats = untriedMoves("disk", movableAutomatically([...activeLocalRuns], "disk"));
    if (chats.length) await leave("disk", null, chats);
  }
  if (activeLocalRuns.size && pressure.observe("disk", disk.level)) await tellPressure("disk", disk.level, disk, [...activeLocalRuns.keys()]);
  const memory = await memoryLevel();
  if (memory.level === "critical" && cloudWhenNeeded()) {
    const chats = untriedMoves("memory", movableAutomatically([...activeLocalRuns], "memory"));
    if (chats.length) await leave("memory", null, chats);
  }
  if (activeLocalRuns.size && pressure.observe("memory", memory.level)) await tellPressure("memory", memory.level, memory, [...activeLocalRuns.keys()]);
  const power = await battery();
  reportMacPressure(disk, memory, power);
  if (!power || power.charging) return pressure.observe("battery", "ok");
  if (power.percent <= 10) {
    const chats = untriedMoves("battery", [...activeLocalRuns.keys()]);
    if (chats.length) await leave("battery", power.percent, chats);
    return;
  }
  if (power.percent <= 20 && activeLocalRuns.size && pressure.observe("battery", "warn")) await tellPressure("battery", "warn", power, [...activeLocalRuns.keys()]);
}

setInterval(() => void checkPressure().catch(() => {}), 60_000).unref?.();

const MOVE_REASONS = { battery: "My Mac's battery ran low", sleep: "My Mac went to sleep", pressure: "My Mac couldn't keep up", disk: "My Mac ran out of disk space", memory: "My Mac ran out of memory", plan: "My plan's limit ran out on my Mac" };

/**
 * The one way a chat on this Mac goes on in the cloud: it stops here and continues there with the same agent where
 * it fits, the agent told to carry on. Used when this Mac goes away and from a pressure notice's action; nothing asks
 * the person where it should run. What would leave this Mac is measured before its run stops; when the cloud then
 * refuses or cannot be reached, the run it stopped picks up again here, so the turn is never lost in both places.
 * `reason` is `manual` for the person's own move, otherwise the trigger that moves it (`MOVE_REASONS`); an automatic
 * move never takes a chat that needs this Mac (`staysOnThisMac`).
 */
async function moveToCloud(chatId, reason, explicit = null) {
  if (reason !== "manual" && staysOnThisMac(activeLocalRuns.get(chatId))) throw Object.assign(new Error("This chat uses this Mac, so it stays here."), { code: "stays_on_mac" });
  const hostOptions = explicit?.isCurrent ? explicit : undefined;
  if (hostOptions) assertDeviceCurrent(hostOptions);
  const previous = pendingCloudLifts.get(chatId);
  if (previous && !previous.cancelled) return previous.promise;
  const dataDir = app.getPath("userData");
  const entry = localChats.listChats(dataDir).find((chat) => chat.chatId === chatId);
  const generation = authGeneration;
  const bearerToken = authStore?.read()?.token ?? null;
  if (!bearerToken) throw new Error("Sign in before continuing in the cloud.");
  const controller = new AbortController();
  if (hostOptions && (entry?.workspace || null) !== hostOptions.context.workspace) throw Object.assign(new Error("This chat belongs to a different workspace."), { code: "required_action" });
  if (hostOptions && entry?.folder && !hostOptions.pathAllowed?.(entry.folder)) throw Object.assign(new Error("This folder is outside device authorization."), { code: "required_action" });
  const context = { workspace: typeof entry?.workspace === "string" ? entry.workspace || null : threadActions.selectedWorkspace() || null, bearerToken, signal: controller.signal, generation, ...(hostOptions?.context ?? {}) };
  const attempt = { cancelled: false, target: null, promise: null };
  const committedTransfer = (lifted = null) => hostOptions && (lifted || attempt.target) ? {
    ...(lifted ?? {}), committed: true,
    receipt: { status: lifted ? "continued" : "cloud_created", threadId: (lifted ?? attempt.target).threadId, sessionId: (lifted ?? attempt.target).sessionId },
  } : null;
  const cancelled = () => attempt.cancelled || generation !== authGeneration || Boolean(hostOptions && !hostOptions.isCurrent());
  const interrupt = () => pendingCloudLifts.get(chatId) === attempt && attempt.target
    ? api.request("POST", `${threadPath(attempt.target.threadId)}/interrupt`, {}, { workspace: context.workspace, bearerToken: context.bearerToken, signal: AbortSignal.timeout(3000) }).catch((error) => console.warn("[move] could not stop", error?.message ?? error))
    : Promise.resolve();
  attempt.cancel = ({ notify = true } = {}) => {
    if (attempt.cancelled) return;
    attempt.cancelled = true;
    controller.abort();
    attempt.stopPromise = interrupt();
    if (notify) sendToPage("local:done", { chatId, stopped: true });
  };
  pendingCloudLifts.set(chatId, attempt);
  attempt.promise = (async () => {
    try {
      await previous?.stopPromise;
      if (cancelled()) return null;
      const run = activeLocalRuns.get(chatId);
      const captured = run?.capturedCliSessionId;
      if (captured && !localChats.listChats(dataDir).find((entry) => entry.chatId === chatId)?.cliSessionId) localChats.updateChat(dataDir, chatId, { cliSessionId: captured });
      const selection = explicit?.agentType && explicit.agentType !== entry?.agent
        ? { model: null, effort: null }
        : await cloudLift.selection(localChats.listChats(dataDir).find((entry) => entry.chatId === chatId));
      const identity = await localRepos.currentIdentity(context);
      if (cancelled()) return null;
      if (!identity) throw new Error("Sign in before continuing in the cloud.");
      context.actorId = identity.actorId;
      const available = await liftAvailability(context);
      if (cancelled()) return null;
      if (!available) throw new Error("Continuing in the cloud is not available for this account.");
      const tabs = macBrowserTabs(chatId);
      const lifted = await moveOrResume({
        measure: async () => {
          const plan = await cloudLift.preview(chatId, available, selection, hostOptions);
          if (cancelled()) throw Object.assign(new Error("This chat stayed on this Mac."), { code: "transfer_stopped" });
          if (!plan.fitsNatively && (!explicit || explicit.agentType === plan.agent)) throw Object.assign(new Error("This conversation is too large to continue with the same agent. Nothing was moved or stopped; continue working on this Mac."), { code: "transfer_checkpoint_too_large" });
          if (plan.folder?.error && (!explicit || explicit.copyFolder)) throw new Error(`This chat's folder could not be copied to the cloud: ${plan.folder.error}`);
          return plan;
        },
        stop: async () => {
          pendingLocalStarts.get(chatId)?.cancel({ notify: false });
          if (!run) return false;
          run.removeAllListeners(); run.on("error", () => {});
          try {
            const stopped = await run.stop();
            if (cancelled()) throw Object.assign(new Error("This chat stayed on this Mac."), { code: "transfer_stopped" });
            if (stopped?.nativeRolloutPath) localChats.updateChat(dataDir, chatId, { nativeRolloutPath: stopped.nativeRolloutPath, nativeRolloutPaths: stopped.nativeRolloutPaths });
          } catch (error) {
            if (entry?.agent === "codex") localChats.updateChat(dataDir, chatId, { nativeRolloutPaths: null });
            throw error;
          } finally { activeLocalRuns.settle(chatId, run); }
          return true;
        },
        lift: (plan) => cloudLift.lift(chatId, {
          agentType: explicit?.agentType ?? plan.agent,
          copyFolder: explicit ? explicit.copyFolder === true : Boolean(plan.folder && !plan.folder.error),
          cancelled, context, options: hostOptions, selection: plan.selection, tabs, availability: available,
          onCreated: (target) => { attempt.target = target; if (cancelled()) void interrupt(); },
        }),
        resume: () => cancelled() ? Promise.resolve() : resumeHere(chatId),
      });
      if (lifted) attempt.target = { threadId: lifted.threadId, sessionId: lifted.sessionId };
      if (cancelled() || !lifted) { await interrupt(); return committedTransfer(lifted); }
      meetings.followUpLifted(chatId, lifted, hostOptions);
      threadSessions.set(lifted.threadId, lifted.sessionId);
      await streams.watch(lifted.sessionId, context);
      if (cancelled()) { await interrupt(); return committedTransfer(lifted); }
      const moved = localChats.listChats(dataDir).find((entry) => entry.chatId === chatId);
      if (moved) await localSync?.continuedElsewhere(moved, { context }).catch(() => null);
      if (cancelled()) { await interrupt(); return committedTransfer(lifted); }
      sendToPage("local:done", { chatId, cliSessionId: moved?.cliSessionId ?? null, stopped: Boolean(run), continuedIn: lifted.threadId, workspace: context.workspace ?? "" });
      if (!explicit || explicit.handoff) await sendThreadMessage({ chatId: lifted.threadId, text: reason === "manual" ? "Keep going with what you were doing. I moved this chat here from my Mac." : `Keep going with what you were doing. ${MOVE_REASONS[reason]} in the middle of it, so it moved here.` }, { cancelled, context });
      if (cancelled()) { await interrupt(); return committedTransfer(lifted); }
      return hostOptions ? { ...lifted, committed: true, receipt: { status: "continued", threadId: lifted.threadId, sessionId: lifted.sessionId } } : lifted;
    } catch (error) {
      if (cancelled()) { await interrupt(); return committedTransfer(); }
      throw error;
    } finally {
      if (pendingCloudLifts.get(chatId) === attempt) pendingCloudLifts.delete(chatId);
    }
  })();
  return attempt.promise;
}

const startedFromElsewhere = new Set();

/**
 * The person's next message in a chat of this Mac, sent from the web or their phone: it runs here, as if typed in the
 * app, and its turn syncs back to where it was sent. Declined (and so continued in the cloud by the sender) when the
 * chat is not one this Mac still syncs, ran in Terminal, already continues in the cloud, or is running now.
 */
async function continueChatFromElsewhere({ sessionId, text, requestId, surface = null, actorId = null }) {
  if (startedFromElsewhere.has(requestId)) return { accepted: true, duplicate: true };
  const synced = localSync?.syncedAs(sessionId) ?? null;
  const chat = synced ? localChats.listChats(app.getPath("userData")).find((entry) => localSync.keyForChat(entry) === synced.key) ?? null : null;
  const reason = declineReason({ synced, chat, running: Boolean(chat && localChatRunning(chat.chatId)) });
  if (reason) return { accepted: false, reason };
  const origin = { surface: surface || "web", ...(actorId ? { actorId } : {}) };
  startedFromElsewhere.add(requestId);
  try {
    await startLocalChat({ chatId: chat.chatId, agent: chat.agent, text, cliSessionId: chat.cliSessionId ?? null, origin });
  } catch (error) {
    startedFromElsewhere.delete(requestId);
    throw error;
  }
  return { accepted: true, chat_id: chat.chatId };
}

/** Stops a message from another device that this Mac started after its sender stopped waiting, so it does not also
 *  run wherever the sender took it next. A retry with the same request id may start it again. */
function takeBackFromElsewhere({ sessionId, requestId }) {
  startedFromElsewhere.delete(requestId);
  const chatId = chatIdForSession(sessionId);
  if (!chatId || !localChatRunning(chatId)) return;
  stopLocalChat(chatId);
  writeRemoteReceipt(chatId, { kind: "taken_back" });
}

/** How long a chat started from another device waits for its synced copy, so the sender can open it there. */
const START_SYNC_WAIT_MS = 12_000;
const newChatsFromElsewhere = new Map();
const threadOpenedWaiters = new Map();

/** Resolves with `{ sessionId, playgroundId }` once the chat's synced copy opens, or null after `ms`. */
function whenThreadOpened(chatId, ms) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => { threadOpenedWaiters.delete(chatId); resolve(null); }, ms);
    threadOpenedWaiters.set(chatId, (opened) => { clearTimeout(timer); threadOpenedWaiters.delete(chatId); resolve(opened); });
  });
}

/**
 * A new task the person typed on the web or their phone while this Mac is online: it starts here, with their own
 * Claude Code or Codex, as if typed in the app, instead of in a cloud sandbox that has to boot first. The folder is the
 * one the task names (or the repository they picked), as for a chat typed here. Declined, and so started in the cloud
 * by the sender, when the agent is not installed and signed in here, or the disk is full while the cloud takes over.
 * A retry with the same request id answers what the first one answered.
 */
async function startChatFromElsewhere({ text, requestId, agent, repository = null, surface = null, actorId = null }) {
  const known = newChatsFromElsewhere.get(requestId);
  if (known) return known;
  const pending = (async () => {
    const engines = await detectLocalEngines();
    const reason = startDeclineReason({ engine: engines?.[agent], diskFull: diskLevel().full && cloudWhenNeeded(), signedIn: Boolean(authStore?.read()?.token) });
    if (reason) return { accepted: false, reason };
    const chatId = crypto.randomUUID();
    const opened = whenThreadOpened(chatId, START_SYNC_WAIT_MS);
    const origin = { surface: surface || "web", ...(actorId ? { actorId } : {}) };
    const folder = repository ? await folderFinder.resolve(repository, defaultLocalFolder()) : undefined;
    try {
      await startLocalChat({ chatId, agent, text, cliSessionId: null, origin, startRequestId: requestId, ...(folder ? { folder, picked: true } : {}) });
    } catch (error) {
      threadOpenedWaiters.delete(chatId);
      throw error;
    }
    const synced = await opened;
    return { accepted: true, chat_id: chatId, ...(synced?.sessionId ? { session_id: synced.sessionId } : {}), ...(synced?.playgroundId ? { playground_id: synced.playgroundId } : {}) };
  })();
  newChatsFromElsewhere.set(requestId, pending);
  try {
    const answer = await pending;
    if (!answer.accepted) newChatsFromElsewhere.delete(requestId);
    return answer;
  } catch (error) {
    newChatsFromElsewhere.delete(requestId);
    throw error;
  }
}

/** The local chat this Mac syncs as session `sessionId`, or null. */
function chatIdForSession(sessionId) {
  const synced = localSync?.syncedAs(sessionId) ?? null;
  return synced ? localChats.listChats(app.getPath("userData")).find((entry) => localSync.keyForChat(entry) === synced.key)?.chatId ?? null : null;
}

/** A paired device stops the run of one of this Mac's chats, as the chat's Stop button does. */
function stopChatFromElsewhere({ sessionId, controller }) {
  const synced = localSync?.syncedAs(sessionId) ?? null;
  const chat = synced ? localChats.listChats(app.getPath("userData")).find((entry) => localSync.keyForChat(entry) === synced.key) ?? null : null;
  const reason = stopDeclineReason({ synced, chat, running: Boolean(chat && localChatRunning(chat.chatId)) });
  if (reason) return { accepted: false, reason };
  stopLocalChat(chat.chatId);
  writeRemoteReceipt(chat.chatId, { kind: "stopped", label: controller });
  return { accepted: true, chat_id: chat.chatId };
}

function writeRemoteReceipt(chatId, receipt) {
  for (const event of receiptRows({ ...receipt, at: new Date().toISOString() })) {
    try {
      const at = localChats.appendEvent(app.getPath("userData"), chatId, event);
      sendToPage("local:event", { chatId, event: withRecordedAt(event, at) });
    } catch (error) {
      console.warn("[remote-control] could not write the receipt", chatId, error?.message ?? error);
    }
  }
}

async function resumeHere(chatId) {
  const entry = localChats.listChats(app.getPath("userData")).find((candidate) => candidate.chatId === chatId);
  if (!entry || entry.lifted || !entry.cliSessionId) return;
  await startLocalChat({ chatId, agent: entry.agent, text: "Keep going with what you were doing. You were paused to move this chat to the cloud, which did not work, so it carries on here.", cliSessionId: entry.cliSessionId })
    .catch((error) => console.warn("[move] could not resume", chatId, error?.message ?? error));
}

/** Whether a chat this Mac cannot keep going moves to the cloud by itself (Settings › This Mac; on unless turned off). */
const cloudWhenNeeded = () => settings?.read().cloudWhenNeeded !== false;

const chatName = (entry) => (entry?.title ? `“${entry.title.length > 40 ? `${entry.title.slice(0, 40)}…` : entry.title}”` : null);

/**
 * This Mac can't keep chats going: each one moves to the cloud when the cloud can take it, with one notification for
 * the batch. Answers the chats that did not move; those keep running here.
 */
async function leave(reason, percent = null, only = null) {
  if (leaving && !only) return leaving;
  if (leaving) await leaving.catch(() => {});
  const dataDir = app.getPath("userData");
  const chatIds = (only ?? [...activeLocalRuns.keys()]).filter((chatId) => !localChats.listChats(dataDir).find((entry) => entry.chatId === chatId)?.lifted);
  const entries = localChats.listChats(dataDir);
  const liftable = [];
  for (const chatId of chatIds) if (!staysOnThisMac(activeLocalRuns.get(chatId)) && await canContinueInCloud(entries.find((entry) => entry.chatId === chatId))) liftable.push(chatId);
  const cloudEmpty = liftable.length > 0 && await cloudBalanceEmpty();
  const action = leaveAction({ unfinished: chatIds.length, canLift: liftable.length > 0, cloudEmpty, macOnly: macOnly(), autoMove: cloudWhenNeeded() });
  if (action === "none") return chatIds;
  leaving = (async () => {
    const movedChats = new Set();
    let first = null;
    const threads = [];
    const movedRuns = [];
    let credit = cloudEmpty;
    if (action === "move") {
      for (const chatId of liftable) {
        try {
          const lifted = await moveToCloud(chatId, reason);
          if (!lifted) continue;
          movedChats.add(chatId);
          first ??= lifted.threadId;
          threads.push(lifted.threadId);
          movedRuns.push({ agent: lifted.agentType, model: entries.find((entry) => entry.chatId === chatId)?.model });
        } catch (error) {
          if (OUT_OF_CREDITS.has(error?.code)) credit = true;
          console.warn("[leave] could not move", chatId, error?.message ?? error);
        }
      }
    }
    const stayed = chatIds.filter((chatId) => !movedChats.has(chatId));
    const moved = movedChats.size;
    const plans = await Promise.all(movedRuns.map((run) => cloudPayerName(run.agent, run.model)));
    const plan = plans.length && plans.every((name) => name && name === plans[0]) ? plans[0] : null;
    const t = shellText();
    const named = moved === 1 ? [...movedChats] : !moved && stayed.length === 1 ? stayed : [];
    const name = chatName(entries.find((entry) => entry.chatId === named[0]));
    const notice = leaveNotice({ reason, moved, left: stayed.length, percent, credit, plan, name, t });
    if (!notice || (!moved && !pressure.observe(`leave:${reason}`, "critical"))) return stayed;
    const addCredits = t("Add credits");
    const actions = [...(notice.stop ? [notice.stop] : []), ...(notice.action ? [addCredits] : [])];
    tell("mac_moved", { title: notice.title, body: notice.body, tag: "leave", view: first ? { view: "chat", id: first } : null, actions, onPress: (type, index) => {
      const chosen = type === "action" ? actions[index ?? 0] : null;
      if (chosen === notice.stop) void stopMoved(threads);
      else if (chosen === addCredits) openView({ view: "settings", section: "billing" });
      else if (first) openView({ view: "chat", id: first });
    } });
    return stayed;
  })().finally(() => { leaving = null; });
  return leaving;
}

/** Stops the cloud runs a move just started, so a person who did not want them stops paying for them. */
async function stopMoved(threads) {
  for (const threadId of threads) {
    await authorized(() => api.request("POST", `${threadPath(threadId)}/interrupt`, {})).catch((error) => console.warn("[leave] could not stop", threadId, error?.message ?? error));
  }
}

async function deleteLocalChat(chatId) {
  pendingCloudLifts.get(chatId)?.cancel({ notify: false });
  pendingLocalStarts.get(chatId)?.cancel({ notify: false, record: false });
  const run = activeLocalRuns.get(chatId);
  if (run) activeLocalRuns.stopChat(chatId);
  stopCloudRun(chatId);
  await cloudLift.cleanupRequest(chatId);
  endLocalChatBrowser(chatId);
  warmClaude.retire(chatId);
  localChats.deleteChat(app.getPath("userData"), chatId);
  return { deleted: true };
}

handle("local:delete", async ({ chatId }) => deleteLocalChat(chatId));

function renameLocalChat(chatId, title) {
  localChats.renameChat(app.getPath("userData"), chatId, title);
  return { renamed: true };
}

handle("local:rename", ({ chatId, title }) => renameLocalChat(chatId, title));

// ── End local agents ─────────────────────────────────────────────────────────

/** What macOS allows now. Notifications are read from System Settings' own record, so a switch turned off there shows as off; what a notification last did stands in only where macOS has no record of the app. */
async function permissionState() {
  const [report, notified] = await Promise.all([
    checkPermissions(app.getLocale()).catch(() => ({ speech: "unknown", microphone: "unknown" })),
    macNotificationState(app.isPackaged ? BRAND.bundleId : "com.github.Electron"),
  ]);
  return {
    speech: report.speech,
    microphone: report.microphone,
    notifications: notified ?? (settings.read().notifications || "not-determined"),
    systemAudio: meetings.systemAudio(),
  };
}

// Computer use is a device plugin (closed, bundled by the official build): without it there is no driver and
// the window offers it as installable. No agent may drive AgentSky itself; in a checkout the app runs as Electron.
const devicePlugins = createDevicePlugins({
  app,
  settings: { read: () => settings?.read() ?? {}, write: (patch) => settings.write(patch) },
  api: () => api,
  fetch: (url) => net.fetch(url),
});
const computerUse = () => devicePlugins.capability("computer-use", "computer-use.reach@1");
// Chrome login import and the cloud sharing of browser sign-ins: the browser-use device plugin, absent in a build without it.
const browserUse = () => devicePlugins.capability("browser-use", "browser-use.logins@1");
// The agent browser and the person's Chrome tab: the browser-use plugin's reach capability, null without it.
const browserReaches = () => devicePlugins.capability("browser-use", "browser-use.reach@1");
let screenDriverInstance = null;
const screenDriver = () => {
  if (screenDriverInstance) return screenDriverInstance;
  screenDriverInstance = computerUse()?.createDriver({
    helperPath,
    ownBundleIds: app.isPackaged ? [BRAND.bundleId] : [BRAND.bundleId, "com.github.Electron"],
    onMissingGrant: (kind) => {
      if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isLoading()) sendToPage("permissions:needed", { kind });
      else pendingGrant = kind;
      showWindow();
    },
  }) ?? null;
  return screenDriverInstance;
};
/** macOS's two grants as the computer-use driver reads them; both false while the plugin is not installed. */
const screenPermissions = () => screenDriver()?.permissions() ?? { accessibility: false, screen: false };
// On unless turned off, like every plugin: Computer use's switch, and the Web browser's on this Mac (which reads Computer use's
// until it is set, because it was that switch before it had its own).
const screenAllowed = () => settings?.read().screenReach !== false && workspaceAllows("computer-use");
const browserOnHere = () => plugins.pluginEnabled(plugins.BROWSER_MANIFEST, settings?.read() ?? {}) === true;
const browserAllowed = () => browserOnHere() && workspaceAllows("browser");

const screenApps = new ScreenApps({ read: () => settings?.read() ?? {}, write: (patch) => settings.write(patch) });
const chromeSites = new ChromeSites({ read: () => settings?.read() ?? {}, write: (patch) => settings.write(patch) });
const chromeBridge = browserReaches()?.createChromeBridge({ socketPath: path.join(app.getPath("userData"), "chrome.sock") }) ?? null;
let historyBrowserConfiguration = "";
function syncHistoryBrowser() {
  const enabled = computerHistory.state === "running" && computerHistory.identity() === computerHistory.owner;
  const configuration = { enabled, ...(enabled ? { observation: computerHistory.store.settings().observation } : {}) };
  const key = JSON.stringify(configuration);
  if (key === historyBrowserConfiguration) return;
  historyBrowserConfiguration = key;
  chromeBridge?.setHistory(configuration);
}
chromeBridge?.on("history-event", (event) => {
  try { computerHistory.browserEvent(event); }
  catch { computerHistory.pause(); }
});
chromeBridge?.on("history-status", (state) => { computerHistory.browserState = state; computerHistory.changed(); });
let chromeExtensionDir = null;
let chromeBridgeStarting = null;

/** Readies the person's Chrome for "Use this Chrome tab": the extension folder to load, the native host registration, and the socket the host relays to. */
async function startChromeBridge({ register = app.isPackaged && !LOCAL_BUILD && !app.commandLine.hasSwitch("user-data-dir")
  && path.resolve(app.getPath("userData")) === path.resolve(app.getPath("appData"), BRAND.productName) } = {}) {
  if (!chromeBridge) return false;
  try {
    chromeBridgeStarting ??= chromeBridge.listen().catch(error => {
      chromeBridge?.close();
      chromeBridgeStarting = null;
      throw error;
    });
    await chromeBridgeStarting;
    chromeExtensionDir = browserReaches().installChromeHost({ userData: app.getPath("userData"), socketPath: chromeBridge.socketPath, appSupport: app.getPath("appData"), register }).extensionDir;
    return true;
  } catch (error) {
    console.warn("[chrome] could not start", error?.message ?? error);
    return false;
  }
}

/** The one-time setup sheet shown while the AgentSky extension is not in Chrome: the store's page once it is published, else Chrome's extensions page and the folder to load. */
async function offerChromeSetup() {
  if (!browserReaches()) return;
  const listing = await browserReaches().chromeStoreListing();
  const setUp = await confirm(listing ? {
    message: "Add AgentSky to Chrome",
    detail: "To let an agent use a tab in your own Chrome, add the AgentSky extension once. Chrome opens its page in the Chrome Web Store: choose Add to Chrome.\n\nThe site you lend can stay signed in when this chat continues in the cloud. Google account sign-ins stay in Chrome. Then ask the agent again.",
    action: "Open Chrome Web Store",
  } : {
    message: "Add AgentSky to Chrome",
    detail: "To let an agent use a tab in your own Chrome, add the AgentSky extension once:\n\n1. In Chrome's Extensions page, turn on Developer mode.\n2. Click Load unpacked and choose the “Chrome Extension” folder AgentSky shows you.\n\nThe site you lend can stay signed in when this chat continues in the cloud. Google account sign-ins stay in Chrome. Then ask the agent again.",
    action: "Set up",
  });
  if (!setUp || !await startChromeBridge({ register: true })) return;
  if (listing) { execFile("open", ["-a", "Google Chrome", listing], () => {}); return; }
  if (chromeExtensionDir) shell.showItemInFolder(chromeExtensionDir);
  execFile("open", ["-a", "Google Chrome", "chrome://extensions/"], () => {});
}

/** Runs a reach request, turning a missing Chrome extension into the setup sheet and a plain refusal. */
async function withChromeSetup(work) {
  try {
    return await work();
  } catch (error) {
    if (error?.code !== "chrome_setup") throw error;
    void offerChromeSetup();
    throw new Error("Add the AgentSky extension to Chrome, then ask the agent again.");
  }
}

// While an agent uses this Mac's screen, the display stays awake so the idle lock does not cut the agent off.
const screenAwake = createAwakeHold({ powerSaveBlocker });
const screenIndicators = createScreenIndicators({ globalShortcut, onChange: (live) => { screenAwake.update(live); updateTray(); } });

let screenLogStore = null;
const screenLog = () => (screenLogStore ??= new ScreenLog({ dataDir: app.getPath("userData") }));

const localScreens = new Map();
let computerUseRecordsInstance;
const computerUseRecords = () => (computerUseRecordsInstance ??= computerUse()?.createRecords({
  directory: path.join(app.getPath("userData"), "computer-use", "runs"),
  identity: () => authStore?.read()?.userId ?? null,
  uploader: () => timelineUploader(),
}) ?? null);

const localScreenStatus = () => [...localScreens.entries()].map(([id, entry]) => ({ id, label: entry.reach.label, chatId: entry.chatId, state: entry.reach.state, local: true, ...entry.reach.counts() }));

/** What the window shows of this Mac: the cloud link's status, with local turns' screen reaches beside the cloud ones. */
function macStatus(status = thisMac?.status() ?? { status: "offline", machineId: null, mounts: [], browsers: [], screens: [], screenAllowed: false, pending: [] }) {
  return { ...status, screens: [...(status.screens ?? []), ...localScreenStatus()] };
}

const sendMacStatus = () => sendToPage("thisMac:changed", macStatus());

/** Writes one screen log entry for a local chat, and shows the person's answers and the end as rows in that chat. */
function logLocalScreen(chatId, entry) {
  const line = screenLog().write({ ...entry, chatId });
  if (!line) return;
  for (const event of chatRowsOf(line)) {
    const at = localChats.appendEvent(app.getPath("userData"), chatId, event);
    sendToPage("local:event", { chatId, event: withRecordedAt(event, at) });
  }
}

/** Computer use for one local Claude Code or Codex turn while it is on; the reach opens on the agent's first call. */
function localScreen(chatId) {
  if (!screenAllowed() || !computerUse()) return null;
  return {
    openReach: () => {
      if (!screenAllowed() || !screenDriver()) return null;
      const id = `local_${crypto.randomUUID()}`;
      const reach = computerUse().createReach({ id, label: SCREEN_LABEL, driver: screenDriver(), indicator: () => screenIndicators.open({ label: SCREEN_LABEL }), apps: screenApps, log: (entry) => logLocalScreen(chatId, entry), recorder: computerUseRecords()?.open({ owner: chatId, run: id }) ?? null });
      localScreens.set(id, { reach, chatId });
      for (const event of ["state", "activity"]) reach.on(event, sendMacStatus);
      reach.on("ended", () => { localScreens.delete(id); sendMacStatus(); });
      sendMacStatus();
      return reach;
    },
    confirm: (details) => confirmMacChange({ ...details, root: SCREEN_ROOT, chatMode: chatPermissionMode(chatId) }),
  };
}
const agentBrowsers = createAgentBrowsers({
  hostWindow: () => (mainWindow && !mainWindow.isDestroyed() ? mainWindow : null),
  send: (channel, payload) => { for (const window of appWindows) if (!window.isDestroyed()) window.webContents.send(channel, payload); },
  reveal: () => {
    if (!mainWindow || mainWindow.isDestroyed()) { createWindow(); return; }
    mainWindow.show();
    app.focus({ steal: true });
    mainWindow.focus();
  },
});
handle("agentBrowser:list", () => agentBrowsers.list());
handle("agentBrowser:place", ({ id, bounds }) => agentBrowsers.place({ id: String(id), bounds: bounds ?? null, window: callerWindow() }));
handle("agentBrowser:snapshot", ({ id }) => agentBrowsers.snapshot({ id: String(id) }));
handle("agentBrowser:act", ({ id, action }) => agentBrowsers.act({ id: String(id), action: String(action) }));
const localBrowserReaches = new Set();
const localChatBrowsers = new Map();

function endLocalChatBrowser(chatId, reason = "revoked") {
  const kept = localChatBrowsers.get(String(chatId));
  localChatBrowsers.delete(String(chatId));
  try { kept?.reach.end(reason); } catch {}
}

function endLocalChatBrowsers() {
  for (const chatId of [...localChatBrowsers.keys()]) endLocalChatBrowser(chatId);
}

function macBrowserTabs(chatId) {
  if (!browserLoginPull?.available) return [];
  const local = [...localBrowserReaches].filter((reach) => reach.chatId === String(chatId)).flatMap((reach) => reach.pages()).filter((page) => page && !page.isDestroyed?.()).map((page) => page.getURL());
  return [...local, ...(thisMac?.browserTabUrls(chatId) ?? [])];
}

/** The browser reach, cloud or local, whose page is that web contents. */
function browserReachFor(contentsId) {
  return thisMac?.reachFor(contentsId) ?? [...localBrowserReaches].find((reach) => reach.ownsPage(contentsId)) ?? null;
}

/** The partition a local turn's browser uses, from the chat's synced copy (`localRunPartition`). */
async function localBrowserPartition(chatId) {
  const entry = localChats.listChats(app.getPath("userData")).find((chat) => chat.chatId === chatId);
  const mirror = entry && !macOnly() && authStore?.read()?.token && localSync ? localSync.threadFor(entry) : null;
  if (!mirror?.sessionId) return localRunPartition(undefined);
  const session = await api.request("GET", `/sessions/${encodeURIComponent(mirror.sessionId)}?include=browser_logins`)
    .then((answer) => answer?.session ?? null, () => null);
  return localRunPartition(session);
}

/** The Mac app's browser for a local Claude Code or Codex chat while the Browser plugin is on; its window opens on the
 *  agent's first call, in the partition the chat's logins name, and later turns keep its tabs until that partition changes. */
async function localBrowser(chatId, turn) {
  if (!browserAllowed() || !browserReaches()) return null;
  const partition = await localBrowserPartition(chatId);
  const generation = authGeneration;
  return {
    openReach: () => {
      if (!browserAllowed()) return null;
      const kept = localChatBrowsers.get(String(chatId));
      if (kept?.reach.state !== "ended" && kept?.partition === partition && kept?.generation === generation) return kept.reach;
      endLocalChatBrowser(chatId);
      const label = "Browser";
      const shell = agentBrowsers.open({ label, chatId: String(chatId), partition, reachFor: browserReachFor });
      const reach = browserReaches().createReach({ id: `local_${crypto.randomUUID()}`, label, shell });
      localBrowserReaches.add(reach);
      reach.chatId = String(chatId);
      if (partition === BROWSER_PARTITION) browserLoginSync?.watchReach(reach, () => {
        const entry = localChats.listChats(app.getPath("userData")).find((chat) => chat.chatId === chatId);
        return entry && localSync?.threadFor(entry)?.sessionId;
      }, { workspace: turn.workspace || undefined });
      localChatBrowsers.set(String(chatId), { reach, partition, generation });
      reach.on("ended", () => {
        localBrowserReaches.delete(reach);
        if (localChatBrowsers.get(String(chatId))?.reach === reach) localChatBrowsers.delete(String(chatId));
      });
      return reach;
    },
    confirm: (details) => confirmMacChange({ ...details, root: BROWSER_ROOT, chatMode: chatPermissionMode(chatId) }),
    downloadOptions: (_file, { reach, requestCurrent, lifetimeCurrent }) => {
      const origin = new URL(reach.currentUrl()).origin;
      return require("./transfer-authorization").localTurnTransfer({
        folder: turn.folder,
        workspace: turn.workspace || null,
        hostOptions: turn.hostOptions,
        admissionCurrent: requestCurrent,
        isCurrent: () => {
          const chat = localChats.listChats(app.getPath("userData")).find((entry) => entry.chatId === chatId);
          return Boolean(chat && generation === authGeneration && turn.isCurrent() && lifetimeCurrent() && browserAllowed()
            && (chat.workspace || "") === turn.workspace && localBrowserReaches.has(reach) && reach.state === "live"
            && new URL(reach.currentUrl()).origin === origin && reach.approved.has(origin));
        },
      });
    },
  };
}

const askingLocalChat = (chatId) => (typeof chatId === "string" && localChats.listChats(app.getPath("userData")).some((entry) => entry.chatId === chatId) ? chatId : null);
const tellMacQuestion = ({ title, body, dialogOpen = false, chatId = null }) => {
  const asking = askingLocalChat(chatId);
  const entry = asking ? localChats.listChats(app.getPath("userData")).find((chat) => chat.chatId === asking) : null;
  if (asking) tellChat("approval", { chat: entry?.title ?? null, need: body, tag: `local:${asking}`, view: { view: "local", id: asking }, inWindow: !dialogOpen });
  else tell("mac_question", { title, body, tag: "mac-question", inWindow: !dialogOpen });
};
const showGrantQuestion = (win, options) => dialog.showMessageBox(...(win ? [win, options] : [options]));
const confirmMacChange = createConfirmMacChange({
  window: callerWindow,
  showWindow,
  showMessageBox: showGrantQuestion,
  notify: tellMacQuestion,
  t: (text, values) => shellText()(text, values),
  screenRoot: SCREEN_ROOT,
  browserRoot: BROWSER_ROOT,
  chromeRoot: CHROME_ROOT,
  hostRoot: HOST_ROOT,
  authenticate,
  permissionMode: () => automationPolicy.read().mode,
});
const remoteControl = new RemoteControl({
  settings: { read: () => settings?.read() ?? {}, write: (patch) => settings?.write(patch) },
  askPerson: createAskToPair({
    window: callerWindow,
    showWindow,
    showMessageBox: showGrantQuestion,
    notify: tellMacQuestion,
    t: (text, values) => shellText()(text, values),
    authenticate,
  }),
});
remoteControl.on("changed", () => { sendToPage("remoteControl:changed", remoteControlView()); reportPromptsSoon(); });

const planLimits = new Map();
let macPressure = null;

function currentPlanLimit(chatId) {
  const limit = planLimits.get(chatId);
  if (!limit || macOnly()) return null;
  if (limit.resets_at && Date.parse(limit.resets_at) <= Date.now()) {
    planLimits.delete(chatId);
    return null;
  }
  return limit;
}

function reportMacPressure(disk, memory, power) {
  const next = {
    disk: { level: disk.level, free_bytes: typeof disk.freeBytes === "number" ? Math.round(disk.freeBytes / 1e9) * 1e9 : null },
    memory: { level: memory.level },
    ...(power ? { battery: { percent: power.percent, charging: Boolean(power.charging) } } : {}),
  };
  if (JSON.stringify(next) === JSON.stringify(macPressure)) return;
  macPressure = next;
  reportPromptsSoon();
}

function reportPromptsSoon() {
  clearTimeout(promptReportTimer);
  promptReportTimer = setTimeout(() => {
    const chats = localChats.listChats(app.getPath("userData"));
    const sessionFor = (chatId) => localSync?.sharedThread(chats.find((entry) => entry.chatId === chatId))?.sessionId ?? null;
    const enabled = remoteControl.state().enabled && !macOnly();
    const local = chatReport({ enabled, chats, sessionFor: (entry) => localSync?.sharedThread(entry)?.sessionId ?? null, running: localChatRunning, limitFor: currentPlanLimit, pressure: macOnly() ? null : macPressure });
    void thisMac?.link?.reportPrompts(promptReport({ enabled, prompts: remoteControl.openPrompts(), sessionFor }), local);
  }, 300);
}
remoteControl.on("answered", ({ label, command, chatId, decision }) => writeRemoteReceipt(chatId, { kind: decision === "allow" ? "allowed" : "denied", label, command }));
const confirmLocalCommand = createConfirmLocalCommand(confirmMacChange, remoteControl, { showsInChat: (chatId) => askingLocalChat(chatId) !== null });

function remoteControlView() {
  const { enabled, controllers } = remoteControl.state();
  return { enabled, controllers: controllers.map(({ id, label, kind, addedAt, lastUsedAt, canApprove }) => ({ id, label, kind, addedAt, lastUsedAt, canApprove: canApprove === true })), prompts: remoteControl.openPrompts() };
}

async function removeRemoteController(id) {
  remoteControl.forget(id);
  const machine = thisMac?.link?.machineId;
  if (!machine) return remoteControlView();
  try {
    await api.request("DELETE", `/desktop/machines/${encodeURIComponent(machine)}/controllers/${encodeURIComponent(id)}`);
  } catch (error) {
    if (error?.status !== 404) console.warn("[remote-control] could not remove the pairing on the platform", error?.message ?? error);
  }
  return remoteControlView();
}

handle("remoteControl:state", () => remoteControlView());
handle("remoteControl:set-enabled", ({ enabled }) => { remoteControl.setEnabled(enabled === true); return remoteControlView(); });
handle("remoteControl:remove", ({ id }) => removeRemoteController(String(id)));
handle("remoteControl:answer-here", ({ promptId, decision, chatId }) => remoteControl.answerHere({ promptId: String(promptId ?? ""), decision, chatId: String(chatId ?? "") }));

/** A free name in Downloads: what a cloud agent saves there never replaces a file the person has. */
function downloadsTarget(name) {
  const folder = app.getPath("downloads");
  const base = path.basename(String(name ?? "").trim()) || "download";
  const ext = path.extname(base);
  const stem = base.slice(0, base.length - ext.length) || "download";
  for (let n = 0; n < 1000; n += 1) {
    const candidate = path.join(folder, n === 0 ? `${stem}${ext}` : `${stem} (${n})${ext}`);
    if (!fs.existsSync(candidate)) return candidate;
  }
  throw new Error("Downloads has too many files with that name.");
}

/**
 * The app's own functions a host reach lends to one cloud task (see
 * local-tools/host-tools.js). Each is the function behind the app's own
 * window, so a cloud agent and the person do exactly the same thing.
 */
// Null in a build without Mac app access: no app is listed, and agents' app tools answer that it is unavailable.
const appAccess = MacAppAccess ? new MacAppAccess({
  settings: { read: () => settings?.read() ?? {}, write: (patch) => settings.write(patch) },
  confirm: (details) => confirmMacChange({ ...details, root: HOST_ROOT }),
  onChange: () => thisMac?.emit("changed", thisMac.status()),
}) : null;
require("./local-tools/protected-paths").setBlockedFoldersReader(() => settings?.read().macBlockedFolders ?? []);

// Meetings is a device plugin (closed, bundled by the official build): call notes, speakers, the follow-up and the
// note upload. Without it, meetings-shell.js stands in and Meetings reads as not installed.
const meetingsPlugin = () => devicePlugins.capability("meetings", "meetings.notes@1");
const isFollowUpChat = (chatId) => meetingsPlugin()?.isFollowUpChat(chatId) ?? false;
const followUpOutcome = (reply) => meetingsPlugin()?.followUpOutcome(reply) ?? {};
require("./local-tools/host-tools").setNoteQuery((args) => meetingsPlugin()?.noteQuery(args));
const meetings = meetingsFrom(meetingsPlugin(), {
  dataDir: app.getPath("userData"),
  releaseBuild: RELEASE_BUILD,
  handle, authorized, sendToPage, updateTray, tell, translate: shellText, confirm, openOutside, openView, showWindow,
  notifications,
  settings: () => settings,
  auth: () => authStore,
  authGeneration: () => authGeneration,
  macOnly,
  gatewayBase: gatewayEndpoint,
  fetch: net.fetch.bind(net),
  api,
  selectedWorkspace: () => threadActions.selectedWorkspace(),
  timeline,
  timelineForContext: () => timelineUploader(),
  upload: ({ name, mediaType, bytes }) => composer.upload(api, { name, mediaType, bytes }, null, null, { allowEmpty: true }),
  speechModels: () => models(),
  locale: () => dictationLanguage().locale,
  macApps: () => appAccess,
  // Who a WeChat call was with, read from WeChat on this Mac while the WeChat plugin is on.
  wechatCall: (window) => wechatReader?.callAt(window) ?? null,
  // The plugins that receive each finished note; each decides what it keeps.
  handoffs: () => [{ id: "crm", deliver: (facts, options) => crm().meetingNote(facts, options) }],
  chats: () => localChats.listChats(app.getPath("userData")),
  updateChat: (chatId, patch) => localChats.updateChat(app.getPath("userData"), chatId, patch),
  chatRunning: localChatRunning,
  startChat: startLocalChat,
  assertDeviceCurrent, hostRequestOptions,
  bypassesQuestions: () => automationPolicy.read().mode === "bypass",
});

function assertDeviceCurrent(options = {}) {
  if (options.isCurrent && !options.isCurrent()) throw Object.assign(new Error("Device authorization changed. Renew access before retrying."), { code: "required_action" });
}

function hostRequestOptions(options = {}) {
  if (typeof options.isCurrent !== "function") throw Object.assign(new Error("Device authorization is required."), { code: "required_action" });
  const authorization = options.authorization;
  const bound = thisMac?.link?.authorization;
  const saved = authStore?.read() ?? {};
  if (!authorization || !bound || typeof authorization.machineWorkspaceId !== "string" || typeof authorization.workspaceId !== "string" || !Object.hasOwn(authorization, "workspace") || authorization.ownerId !== saved.userId || ["ownerId", "machineId", "machineWorkspaceId"].some((key) => authorization[key] !== bound[key])) throw Object.assign(new Error("Device identity changed. Renew access before retrying."), { code: "required_action" });
  const context = { workspace: authorization.workspace, bearerToken: saved.token, generation: authGeneration };
  const isCurrent = () => options.isCurrent() && authGeneration === context.generation && authStore?.read()?.token === context.bearerToken && authStore?.read()?.userId === authorization.ownerId && ["ownerId", "machineId", "machineWorkspaceId"].every((key) => thisMac?.link?.authorization?.[key] === authorization[key]);
  const captured = { ...options, context, isCurrent };
  assertDeviceCurrent(captured);
  return captured;
}

function assertDeviceDestination(options, workspace) {
  assertDeviceCurrent(options);
  if (options?.isCurrent && (typeof options.destinationAllowed !== "function" || !options.destinationAllowed(workspace ?? null))) throw Object.assign(new Error("This workspace is outside the device authorization."), { code: "required_action" });
}

const hostFunctions = {
  apps: appAccess,
  detectEngines: () => detectLocalEngines(),
  importableAgents: () => detectLocalAgents(),
  listChats: () => listLocalChats(),
  searchChats: (input, options) => searchLocalChats(input, hostRequestOptions(options)),
  readChat: (chatId, before = null) => openLocalChat(chatId, before),
  chatForSession: (sessionId) => listLocalChats().find((chat) => localSync?.threadFor(chat)?.sessionId === sessionId) ?? null,
  toolImages: async (input) => (await localSync?.toolImages(input)) ?? [],
  localThread: (entry, options) => {
    const captured = options ? hostRequestOptions(options) : undefined;
    const mirror = sharedLocalThread(entry);
    if (captured && mirror) assertDeviceDestination(captured, mirror.workspace || null);
    return mirror;
  },
  running: localChatRunning,
  stopChat: (chatId) => stopLocalChat(chatId),
  setChatEngine: (chatId, options) => setLocalChatEngine(chatId, options),
  startLocalChat: (input, options) => startLocalChat(input, options ? hostRequestOptions(options) : undefined),
  localModels: localModelChoices,
  localNativeDefault: localModelDefault,
  renameChat: (chatId, title) => renameLocalChat(chatId, title),
  chatGoal: {
    read: (chatId) => localGoalRunner.read(chatId),
    set: (chatId, objective) => localGoalRunner.set(chatId, objective),
    pause: (chatId) => localGoalRunner.pause(chatId),
    resume: (chatId) => localGoalRunner.resume(chatId),
    clear: (chatId) => localGoalRunner.clear(chatId),
  },
  moveChat: (chatId, folder) => moveLocalChat(chatId, folder),
  deleteChat: (chatId) => deleteLocalChat(chatId),
  liftAvailability: (chatId, options) => {
    const captured = options ? hostRequestOptions(options) : undefined;
    assertCloudSessionAllowed(macOnly);
    const entry = localChats.listChats(app.getPath("userData")).find((chat) => chat.chatId === chatId);
    if (captured && (entry?.workspace || null) !== captured.context.workspace) throw Object.assign(new Error("This chat belongs to a different workspace."), { code: "required_action" });
    return liftAvailability(captured?.context ?? { workspace: typeof entry?.workspace === "string" ? entry.workspace || null : threadActions.selectedWorkspace() || null, bearerToken: authStore?.read()?.token ?? null, generation: authGeneration });
  },
  cloudLift: {
    preview: async (chatId, available, selection, options) => {
      const captured = options ? hostRequestOptions(options) : undefined;
      const preview = await cloudLift.preview(chatId, available, selection, captured);
      if (captured) assertDeviceCurrent(captured);
      return preview;
    },
    lift: (chatId, options) => authorized(async () => {
      const lifted = await moveToCloud(chatId, "manual", options?.isCurrent ? { ...options, ...hostRequestOptions(options) } : options);
      if (!lifted) throw new Error("This chat stayed on this Mac.");
      return lifted;
    }),
  },
  callNotes: meetings.host,
  drive: { add: (paths, options) => driveUploads.add(paths, options ? hostRequestOptions(options) : undefined), list: (options) => driveUploads.list(options ? hostRequestOptions(options) : undefined) },
  saveFile: (id, name, options) => authorized(async () => {
    const captured = options ? hostRequestOptions(options) : undefined;
    const named = name ?? (await api.request("GET", `/files/${encodeURIComponent(String(id))}`, undefined, captured?.context).catch(() => null))?.filename ?? String(id);
    if (captured) assertDeviceCurrent(captured);
    const saved = await library.saveWorkspaceFile(api, id, named, async (chosen) => downloadsTarget(chosen), captured);
    return captured ? saved : { saved };
  }),
  saveArtifact: (id, name, options) => authorized(async () => {
    const captured = options ? hostRequestOptions(options) : undefined;
    const saved = await library.saveArtifactExport(api, id, name ?? String(id), async (chosen) => downloadsTarget(chosen), captured);
    return captured ? saved : { saved };
  }),
  saveSessionFile: (payload, options) => authorized(async () => {
    const captured = options ? hostRequestOptions(options) : undefined;
    const saved = await workspaceFiles.save(payload, { choose: async (chosen) => downloadsTarget(chosen) }, captured);
    return captured ? saved : { saved: saved.file ?? null };
  }),
  repos: {
    inspect: (folder) => localRepos.inspect(folder),
    applyToFolder: (payload, options) => authorized(() => localRepos.applyToFolder(payload, options ? hostRequestOptions(options) : undefined)),
    createPullRequest: (payload, options) => authorized(() => localRepos.createPullRequest(payload, options ? hostRequestOptions(options) : undefined)),
  },
  wechat: () => wechatReader,
  crm: () => ({
    status: () => crm().status(),
    ...callNoteHandoff({
      crm,
      notes: meetings.handoff,
      context: meetings.context,
      readWorkspaces: (captured) => threads.readWorkspaces(api, captured?.context),
      hostRequestOptions, assertDeviceCurrent, assertDeviceDestination,
    }),
  }),
  pluginOn: async (id) => {
    const manifest = plugins.pluginById(id);
    if (!manifest || plugins.pluginEnabled(manifest, pluginSettings()) === false || !workspaceAllows(manifest.id)) return false;
    return manifest.listedWith?.connector === "crm" ? (await crm().installed()) === true : true;
  },
  localSync: (options) => {
    if (!options) return localSync;
    const captured = hostRequestOptions(options);
    return localSync ? { status: () => localSync.status(captured), syncNow: () => localSync.syncNow(captured) } : null;
  },
  scanImportable: () => scanSetup(),
};

handle("traceLibrary:status", () => traceLibrary.status());
handle("traceLibrary:disclosure", (workspace) => traceLibrary.disclosure(workspace));
handle("traceLibrary:configure", (choice) => traceLibrary.configure(choice));
handle("traceLibrary:sync-now", () => { void traceLibrary.syncNow().catch(() => {}); return traceLibrary.snapshot(); });
handle("localSync:status", () => localSync?.status() ?? null);

/** The person's other computers whose chats sync into the selected workspace, with how many chats each has here and
 *  how many of those have their files in the cloud. This Mac is left out. */
handle("localSync:other-computers", () => authorized(async () => {
  const { computers } = await api.request("GET", "/sessions/mirror-computers");
  const here = thisMacName();
  return (Array.isArray(computers) ? computers : []).filter((computer) => computer?.machine !== here && computer?.chats > 0);
}));
handle("localSync:configure", (patch) => localSync.configure(patch));
handle("localSync:sync-now", () => { localSync?.queueAll(); void configSync.syncNow(); return localSync?.status() ?? null; });
function sharedLocalThread(entry) {
  if (macOnly() || !authStore?.read()?.token || !localSync || !entry) return null;
  const mirror = localSync.sharedThread(entry);
  return mirror ? { ...mirror, workspace: localSync.state.sources[localSync.keyForChat(entry)]?.workspace ?? "" } : null;
}
handle("localSync:thread", ({ chatId }) => {
  const mirror = sharedLocalThread(localChats.listChats(app.getPath("userData")).find((candidate) => candidate.chatId === chatId));
  if (!mirror) return null;
  threadActions.note({ columns: [{ sessionId: mirror.sessionId, universe: mirror.workspace }] });
  return { sessionId: mirror.sessionId, playgroundId: mirror.playgroundId };
});
handle("wechat:status", () => wechatReader?.status() ?? null);
handle("wechat:configure", (patch) => wechatReader?.configure(patch) ?? null);
handle("wechat:sweep-now", () => wechatReader?.sweepNow() ?? null);
handle("wechat:forget", () => wechatReader?.forget() ?? null);
handle("wechat:import-keys", async () => {
  const { canceled, filePaths } = await dialog.showOpenDialog(callerWindow(), { message: "Choose the WeChat keys file", buttonLabel: "Import", properties: ["openFile"], filters: [{ name: "Keys file", extensions: ["json"] }] });
  if (canceled || !filePaths[0]) return null;
  return wechatReader?.importKeys(filePaths[0]) ?? null;
});
handle("wechat:authorize", () => wechatReader?.authorize() ?? null);
handle("wechat:locate", () => wechatReader?.locate() ?? { access: null, accounts: [] });
handle("wechat:chats", () => wechatReader?.chats() ?? { chats: [] });
handle("thisMac:automation-policy", () => automationPolicy.read());
handle("thisMac:configure-automation", ({ expectedRevision, ...patch }) => automationPolicy.configure(patch, { expectedRevision }));
handle("thisMac:revoke-automation", ({ expectedRevision }) => automationPolicy.revoke({ expectedRevision }));
handle("thisMac:teammate-access", () => teammateOverview());
handle("thisMac:configure-teammate", (patch) => configureTeammate(patch));
// Lending this Mac for a teammate's Agent runs (F15): the owner confirms here, the platform records it on the Mac's
// own connect token, and ending it fences that teammate's runs on this Mac.
const executorLink = () => {
  const link = thisMac?.link;
  if (!link?.executorCall) throw new Error(`This Mac is not connected to ${BRAND.productName}. Sign in and try again.`);
  return { call: (method, route, body) => link.executorCall(method, route, body) };
};
handle("thisMac:lendings", () => listLendings(executorLink()));
handle("thisMac:lend", ({ teammateUserId, teammateName, workspace, workspaceName } = {}) => lendForRuns({
  ...executorLink(),
  confirm: () => confirm({
    message: "Lend this Mac to {name} for Agent runs?",
    detail: "Their Agent runs in {workspace} can run on this Mac and are paid as their runs. End it any time in Settings › This Mac.",
    action: "Lend this Mac",
    values: { name: teammateName || "this teammate", workspace: workspaceName || "this workspace" },
  }),
}, { teammateUserId, workspace, teammateName, workspaceName }));
handle("thisMac:end-lending", ({ teammateUserId } = {}) => endLending(executorLink(), teammateUserId));
handle("thisMac:status", () => macStatus());
handle("thisMac:add-reach", (input) => authorized(async () => {
  const thread = await api.request("GET", threadPath(input.chatId));
  if (thread.columns?.length !== 1 || thread.columns[0]?.sessionId !== input.sessionId) throw new Error("Choose a single-agent chat before lending this Mac. Each comparison agent has its own task.");
  return withChromeSetup(() => thisMac.addReach(input));
}));
handle("thisMac:browser-show", ({ id }) => thisMac?.showBrowser(String(id)));
handle("thisMac:browser-stop", ({ id }) => thisMac?.endBrowser(String(id)) ?? false);
handle("thisMac:screen-stop", ({ id }) => {
  const local = localScreens.get(String(id));
  if (local) {
    local.reach.end("stopped");
    return true;
  }
  return thisMac?.endScreen(String(id), "stopped") ?? false;
});
const screenState = () => ({ allowed: screenAllowed(), apps: screenApps.list(), chromeSites: chromeSites.list(), plugin: devicePlugins.state("computer-use"), ...screenPermissions() });
handle("thisMac:screen-state", () => screenState());
handle("thisMac:apps-state", () => ({ apps: appAccess?.list() ?? [], folders: settings.read().macBlockedFolders ?? [] }));
function configureDeviceAppAccess(patch, options = {}) {
  assertDeviceCurrent(options);
  if (!appAccess) throw new Error(closedFeatures.notInstalled("Mac app access"));
  return appAccess.configure(patch);
}
handle("thisMac:apps-configure", configureDeviceAppAccess);
function configureDeviceBlockedFolder({ path: folder, blocked }, options = {}) {
  assertDeviceCurrent(options);
  if (typeof folder !== "string" || !path.isAbsolute(folder) || path.normalize(folder) !== folder || folder.includes("\0")) throw new Error("Choose a normalized absolute folder.");
  const current = settings.read().macBlockedFolders ?? [];
  settings.write({ macBlockedFolders: blocked ? [...new Set([...current, folder])] : current.filter((candidate) => candidate !== folder) });
  return { folders: settings.read().macBlockedFolders ?? [], committed: true, receipt: { status: "configured" } };
}
handle("thisMac:folder-block", async ({ remove } = {}) => {
  if (typeof remove === "string") return configureDeviceBlockedFolder({ path: remove, blocked: false }).folders;
  const chosen = await dialog.showOpenDialog(mainWindow, { title: "Block a folder from agents", properties: ["openDirectory"] });
  if (!chosen.canceled && chosen.filePaths[0]) return configureDeviceBlockedFolder({ path: chosen.filePaths[0], blocked: true }).folders;
  return settings.read().macBlockedFolders ?? [];
});
function forgetDeviceScreenApp({ bundleId }, options = {}) {
  assertDeviceCurrent(options);
  screenApps.remove(String(bundleId));
  return screenState();
}
handle("thisMac:screen-forget-app", forgetDeviceScreenApp);
async function forgetDeviceChromeSite({ origin }, options = {}) {
  assertDeviceCurrent(options);
  const draining = [];
  try { chromeSites.remove(String(origin), draining); }
  finally { await Promise.all(draining); }
  assertDeviceCurrent(options);
  return screenState();
}
handle("thisMac:chrome-forget-site", forgetDeviceChromeSite);
async function setScreenReach(allowed) {
  // The Web browser on this Mac read this switch until it had its own: keep what it showed before this one changes.
  if (settings.read().browserReach === undefined) settings.write({ browserReach: browserOnHere() });
  settings.write({ screenReach: allowed });
  if (!allowed) screenApps.clear();
  await applyScreenReach();
}
async function applyScreenReach() {
  if (!screenAllowed()) {
    for (const { reach } of [...localScreens.values()]) reach.end("off");
    await thisMac?.endAllScreens("off").catch(() => {});
  }
  thisMac?.emit("changed", thisMac.status());
}
/** The Web browser on this Mac: the local chats' browser windows and the sharing of their sign-ins. */
function setBrowserReach(allowed) {
  settings.write({ browserReach: allowed });
  applyBrowserReach();
}
function applyBrowserReach() {
  const allowed = browserAllowed();
  if (allowed) browserLoginSync?.start();
  else browserLoginSync?.stop();
  if (allowed) browserLoginPull?.start();
  else browserLoginPull?.stop();
  if (!allowed) endLocalChatBrowsers();
  thisMac?.emit("changed", thisMac.status());
}
/** Follows the workspace turning one of this Mac's plugins off or back on: its local tools stop or come back, and the
 *  person's own switch here is kept as it was. Computer history keeps recording under the person's switch. */
function workspacePluginChanged(id, allowed) {
  if (id === "meetings") meetings.setWorkspaceAllowed(allowed);
  else if (id === "computer-use") void applyScreenReach();
  else if (id === "browser") applyBrowserReach();
  else thisMac?.emit("changed", thisMac.status());
}
async function configureDeviceScreenReach({ allowed }, options = {}) {
  assertDeviceCurrent(options);
  await setScreenReach(allowed === true);
  return { ...screenState(), committed: true, receipt: { status: "configured" } };
}
handle("thisMac:screen-allow", configureDeviceScreenReach);
// The device plugins (computer use, browser use): what is installed, and installing one through the API.
registerDevicePluginHandlers({ handle, plugins: devicePlugins, onChange: () => { screenDriverInstance = null; computerUseRecordsInstance = undefined; sendToPage("devicePlugins:changed", devicePlugins.list()); thisMac?.emit("changed", thisMac.status()); } });
handle("thisMac:screen-grant", ({ which }) => {
  if (which !== "accessibility" && which !== "screen") throw new Error("invalid grant");
  requestScreenGrants({ systemPreferences, shell, desktopCapturer }, which);
  return screenState();
});
// macOS applies a new Screen Recording grant to an app only once it is reopened.
const relaunchApp = (_input = {}, options = {}) => {
  assertDeviceCurrent(options);
  app.relaunch();
  app.quit();
  return true;
};
handle("thisMac:relaunch", relaunchApp);
handle("thisMac:pick", () => authorized(async () => {
  const mount = await thisMac.pickFolder(callerWindow() ?? undefined);
  if (!mount) return null;
  return mount;
}));
handle("thisMac:revoke", ({ id }) => authorized(() => thisMac.revokeMount(String(id))));
handle("thisMac:machines", () => authorized(() => thisMac.machines()));
handle("thisMac:revoke-machine", ({ id }) => authorized(() => thisMac.revokeMachine(String(id))));
handle("thisMac:remove-machine-mount", ({ id }) => authorized(() => thisMac.removeMachineMount(String(id))));

handle("permissions:state", permissionState);
handle("permissions:enable-speech", async () => {
  const report = await requestPermissions(app.getLocale()).catch(() => null);
  if (report?.microphone === "denied") void shell.openExternal(SETTINGS_PANES.microphone);
  else if (report?.speech === "denied") void shell.openExternal(SETTINGS_PANES.speech);
  return permissionState();
});
handle("permissions:enable-notifications", async () => {
  const bundleId = app.isPackaged ? BRAND.bundleId : "com.github.Electron";
  await notifications.probe(settings, { bundleId });
  return permissionState();
});
const notifyPrefs = () => {
  const { popup, sound } = noticeChoices(settings.read());
  return { finished: popup.done, needsYou: popup.needs_you, shared: popup.shared, sound, chat: settings.read().notifyChats ?? { needs_you: [], done: [], shared: [] } };
};
handle("notifications:prefs", notifyPrefs);
// The sound of a notice the page let through: the shell left it to the page, which knows whether its chat is on screen.
handle("notifications:chime", ({ kind } = {}) => notifications.chime(kind === "needs_you" ? "needs_you" : "finished"));

/** Keeps this Mac's copy of the person's choices the same as their account's. A Mac's own older choices go up once. */
let noticeChoicesReadAt = 0;
async function syncNoticeChoices() {
  if (macOnly() || !authStore?.read()?.token || Date.now() - noticeChoicesReadAt < 60_000) return;
  noticeChoicesReadAt = Date.now();
  const saved = settings.read();
  if (!saved.notifyChoicesShared) {
    const { popup, sound } = noticeChoices(saved);
    const chosen = { ...(saved.notifyFinished === undefined ? {} : { done: popup.done }), ...(saved.notifyNeedsYou === undefined ? {} : { needs_you: popup.needs_you }), ...(saved.notifyShared === undefined ? {} : { shared: popup.shared }) };
    if (Object.keys(chosen).length || saved.notifySound !== undefined) await api.request("PATCH", "/notification-preferences", { ...(Object.keys(chosen).length ? { popup: chosen } : {}), ...(saved.notifySound === undefined ? {} : { sound }) });
    settings.write({ notifyChoicesShared: true });
  }
  const { notification_preferences: { popup, sound, chat, hold } } = await api.request("GET", "/notification-preferences");
  if (popup) settings.write({ notifyFinished: popup.done, notifyNeedsYou: popup.needs_you, notifyShared: popup.shared, notifySound: sound !== false, ...(chat ? { notifyChats: chat } : {}) });
  if (hold) settings.write({ noticeHold: { quietHours: hold.quiet_hours ? { start: hold.quiet_hours.start, end: hold.quiet_hours.end, timeZone: hold.quiet_hours.time_zone } : null, snoozeUntil: hold.snooze_until ?? null, digest: !hold.digest ? null : hold.digest.every === "hour" ? { every: "hour" } : { every: "day", at: hold.digest.at, timeZone: hold.digest.time_zone } } });
}

const NOTICE_MODES = ["always", "away", "never"];
const noticeMode = (value) => (value === undefined ? undefined : value === true ? "always" : value === false ? "never" : value === "unfocused" ? "away" : value);
function configureNotifications(changes, options = {}) {
  assertDeviceCurrent(options);
  const [finished, needsYou, shared] = [changes.finished, changes.needsYou, changes.shared].map(noticeMode);
  const { sound, chat } = changes;
  if ([finished, needsYou, shared].some((mode) => mode !== undefined && !NOTICE_MODES.includes(mode))) throw new Error("invalid notification preference");
  const next = {};
  if (finished !== undefined) next.notifyFinished = finished;
  if (needsYou !== undefined) next.notifyNeedsYou = needsYou;
  if (shared !== undefined) next.notifyShared = shared;
  if (sound !== undefined) next.notifySound = sound === true;
  if (chat) next.notifyChats = { ...notifyPrefs().chat, ...chat };
  settings.write(next);
  if (sound === true) notifications.chime("finished");
  if (!macOnly() && authStore?.read()?.token) void api.request("PATCH", "/notification-preferences", { popup: { done: finished, needs_you: needsYou, shared }, sound: next.notifySound, chat }).catch(() => {});
  return notifyPrefs();
}
handle("notifications:set-prefs", configureNotifications);
handle("notifications:attention-rules", async () => {
  if (macOnly() || !authStore?.read()?.token) return { available: false, text: "" };
  const { notification_preferences: prefs } = await api.request("GET", "/notification-preferences");
  return { available: true, text: prefs.attention_rules ?? "" };
});
handle("notifications:set-attention-rules", async ({ text }) => {
  const { notification_preferences: prefs } = await api.request("PATCH", "/notification-preferences", { attention_rules: String(text ?? "") });
  return { available: true, text: prefs.attention_rules ?? "" };
});
function showReminder(payload, onAnswer) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (sent) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(sent);
    };
    const timer = setTimeout(() => { notifications.close(payload.id); finish(false); }, 10_000);
    try {
      const started = notifications.show({ ...payload, attention: false, activate: false }, (_id, type, index) => {
        if (type === "show") finish(true);
        if (type === "error") finish(false);
        if (type === "action") onAnswer(index === 1 ? "snooze" : "done");
        if (type === "click") onAnswer("done");
        if (type === "close") onAnswer("dismissed");
      });
      if (!started) finish(false);
    } catch {
      finish(false);
    }
  });
}
const requireReminders = () => {
  if (!reminders) throw Object.assign(new Error("Reminders are not ready yet."), { code: "not_ready" });
  return reminders;
};
handle("reminders:list", () => requireReminders().list());
handle("reminders:create", (input) => requireReminders().create(input, "you"));
handle("reminders:update", ({ id, ...input }) => requireReminders().update(String(id), input));
handle("reminders:remove", ({ id }) => requireReminders().remove(String(id)));
handle("reminders:pause", ({ minutes }) => requireReminders().pause(minutes));
handle("reminders:test", ({ id }) => requireReminders().test(String(id)));
handle("permissions:open-settings", ({ pane }) => {
  if (!Object.hasOwn(SETTINGS_PANES, pane)) throw new Error("invalid settings pane");
  return shell.openExternal(SETTINGS_PANES[pane]);
});

/** The Files grant is on unless the person turned it off (owner ruling, 2026-10-07: the first run grants it by default). */
const filesGrant = () => settings.read().files || "granted";

function setupState() {
  return { files: filesGrant(), available: engine.available(), home: os.homedir(), preparation: cliInstaller.snapshot() };
}

function requireFiles() {
  if (filesGrant() !== "granted") throw Object.assign(new Error("Files is off for AgentSky."), { code: "files_off" });
}

async function runSetup(options, onEvent) {
  requireFiles();
  if (!options.dryRun && (options.steps?.includes("secrets") || options.secrets?.length) && !(await authenticate("import stored secrets"))) throw new Error("Authentication cancelled. No secrets were imported.");
  const result = await engine.run(options, onEvent);
  if (!result.ok) throw Object.assign(new Error(result.error.message), { code: result.error.code });
  return result.events;
}

billing.register({ handle, api, authorized, openCheckout: billing.createCheckout({ BrowserWindow, session, parent: callerWindow, appBase, consoleBase, openOutside }),
  chooseSaveFile: async (name) => (await dialog.showSaveDialog(callerWindow(), { defaultPath: path.join(app.getPath("downloads"), name) })).filePath || null });

function browserData() {
  if (!browserDataImport && !browserUse()) throw new Error("Web browser is not installed on this Mac.");
  if (!browserDataImport) browserDataImport = browserUse().createDataImport({
    chromeRoot: path.join(app.getPath("appData"), "Google", "Chrome"),
    directory: path.join(app.getPath("userData"), "browser-import"),
    session: session.fromPartition(BROWSER_PARTITION),
    safeStorage: require("electron").safeStorage,
    clipboard,
    owner: () => authStore?.read()?.userId || authStore?.read()?.email || "local",
  });
  return browserDataImport;
}
handle("browserData:profiles", () => browserData().profiles());
handle("browserData:sites", (options) => browserData().sites(options));
handle("browserData:import", (options) => browserData().import(options));
handle("browserData:list", (options) => browserData().list(options));
handle("browserData:remove", (options) => browserData().remove(options));
handle("browserData:copy-password", async (options) => {
  const generation = authGeneration;
  if (!await authenticate(shellText()("copy a saved browser password")) || generation !== authGeneration) return { error: "cancelled" };
  return browserData().copyPassword(options);
});

const signInWindows = require("./sign-in-window").createSignInWindows({
  BrowserWindow, session, partition: BROWSER_PARTITION,
  guard: (ses) => require("./browser-shell").guardSession(ses, browserReachFor),
  parent: () => (mainWindow && !mainWindow.isDestroyed() ? mainWindow : null),
});
surfaces.register({
  importChromeLogin: async (confirm) => {
    await startChromeBridge();
    if (!browserLoginPull || !browserUse()) return { imported: false, reason: browserUse() ? "no_chrome" : "plugin_not_installed" };
    return browserUse().importChromeLogin({ chrome: chromeBridge, confirm, importState: (state) => browserLoginPull.importState(state) });
  },
  handle, api, authorized,
  confirm,
  openSignIn: (site) => signInWindows.open(site),
});
const settingsPage = settingsHandlers.register({ handle, api, authorized, openOutside, dialog, window: callerWindow, nativeTheme, store: () => settings, appBase, consoleBase, selectedWorkspace: () => threadActions.selectedWorkspace(), onAccent: (accent) => quickAsk.setAccent(accent),
  onChanged: (change) => sendToPage("settings:changed", change), authGeneration: () => authGeneration, rendererSender: () => rendererCall.getStore(), systemLanguages: () => app.getPreferredSystemLanguages(), onLanguage: (language, exceptSender) => {
  quickAsk.setLanguage(language);
  buildMenu();
  updateTray();
  for (const win of appWindows) if (!win.isDestroyed() && win.webContents !== exceptSender) {
    const address = new URL(win.webContents.getURL() || `${ORIGIN}/index.html`);
    address.searchParams.set("lang", language);
    win.loadURL(address.href);
  }
}, onMacOnlyMode: (on) => { if (on) { localSync?.stop(); thisMac?.disconnect(); wechatReader?.stop(); } else { if (authStore?.read()) { localSync?.start(); void thisMac?.connect().catch(() => {}); driveUploads.resume(); wechatReader?.start(); } } } });
const historyPage = registerHistory({ handle, api, cloudAllowed: () => !macOnly() && Boolean(authStore?.read()?.token), history: computerHistory, dialog, confirm, window: callerWindow, shell, askAccessibility: () => { systemPreferences.isTrustedAccessibilityClient(true); return shell.openExternal(SETTINGS_PANES.accessibility); }, openSettings: () => openView({ view: "settings", section: "computer-history" }), appIcon: async (file) => (await app.getFileIcon(file, { size: "normal" })).toDataURL() });

/**
 * What one local chat's Meetings, WeChat and CRM calls run with, or null when the chat has no turn running here: this
 * Mac's host functions, its question for a change under the chat's permission mode, and whether the same turn, signed
 * in as the same account, is still the one running. A chat a device call started has no route (it keeps the relay).
 */
function localPluginContext(chatId) {
  const run = activeLocalRuns.get(chatId);
  if (!run || run.staysOnMac) return null;
  const generation = authGeneration;
  const isActive = () => authGeneration === generation && Boolean(authStore?.read()?.userId) && activeLocalRuns.isCurrent(chatId, run);
  if (!isActive()) return null;
  return {
    host: hostFunctions,
    isActive,
    confirm: (details) => confirmMacChange({ ...details, root: HOST_ROOT, chatMode: chatPermissionMode(chatId) }),
  };
}

/** This Mac's switches as the plugins read them: the settings file, with Computer history's switch read from the history
 *  itself (its own setting, the one Settings › Computer history changes), so the plugin and Settings never disagree. */
function pluginSettings() {
  let historyOn = false;
  try { historyOn = closedFeatures.installed.activityHistory && Boolean(computerHistory.identity()) && computerHistory.status().enabled === true; } catch {}
  return { ...(settings?.read() ?? {}), computerHistory: { enabled: historyOn } };
}
const appsAllowed = () => plugins.pluginEnabled(plugins.APPS_MANIFEST, settings?.read() ?? {}) === true && workspaceAllows("apps");

/** This chat's Computer History tools while history is on; a chat reads it only after the person allows that chat. */
function historyUrlFor(chatId, title) {
  try {
    if (!historyServer || !computerHistory.identity() || !computerHistory.account().settings().enabled) return null;
    return historyServer.urlFor(chatId, title);
  } catch { return null; }
}

async function askHistoryAccess({ chatId, chatTitle }) {
  if (chatPermissionMode(chatId) !== "manual" && !computerHistory.chatRevoked(chatId)) return computerHistory.identity() !== null;
  const allowed = await confirm({
    message: `Let ${chatTitle ? `“${chatTitle}”` : "this chat"} read your Computer History?`,
    detail: "Its agent can search and read your activity summaries (not raw keystrokes) to answer you, and what it reads goes to that agent's model and stays in this chat. Other chats, and people this chat is shared with, do not get access. You can withdraw it in Settings › Computer history.",
    action: "Allow this chat",
  });
  return allowed && computerHistory.identity() !== null;
}

/** Stops recording while the Mac sleeps or locks, as a system pause the next unlock undoes. */
function systemHistoryPause(reason) {
  try { if (computerHistory.identity() && computerHistory.account().settings().enabled) computerHistory.pause({ by: "system", reason }); } catch {}
}
accountPages.register({ handle, api, authorized, openOutside, confirm, workspace: () => settingsPage.workspace() });
channelsHandlers.register({ handle, api, authorized, openOutside, appBase, wechatReader: () => wechatReader });
transcript.register({ handle, api, authorized, openSettings: (section) => openView({ view: "settings", section }), openOutside });

handle("setup:state", setupState);
function configureDeviceSetupFiles({ allow }, options = {}) {
  assertDeviceCurrent(options);
  settings.write({ files: allow ? "granted" : "denied" });
  return setupState();
}
handle("setup:allow-files", configureDeviceSetupFiles);
const scanSetup = async ({ agents } = {}) => scanFrom(await runSetup({ dryRun: true, agents }));
handle("setup:scan", (options) => scanSetup(options));
handle("setup:run", async ({ steps, plans, secrets, agents }) => ({
  events: await runSetup({ steps: steps ?? [], plans: plans ?? [], secrets: secrets ?? [], agents }, (event) => sendToPage("setup:event", event)),
}));
handle("setup:open-site", async () => { await openOutside(`${appBase}/playground`); });

dictation.on("partial", (text) => sendToPage("dictation:event", { id: dictationTakes.active, type: "partial", text }));
dictation.on("level", (level) => sendToPage("dictation:event", { id: dictationTakes.active, type: "level", level }));
dictation.on("final", (text) => sendToPage("dictation:event", { id: dictationTakes.active, type: "final", text }));
dictation.on("error", (error) => sendToPage("dictation:event", { id: dictationTakes.active, type: "error", ...error, pane: paneFor(error.code) }));
dictation.on("notice", (notice) => sendToPage("dictation:event", { id: dictationTakes.active, type: "notice", ...notice }));

/**
 * What a take runs on, which microphone it hears, and the person's own words,
 * as Settings › This Mac shows them. A local model is offered only where its
 * runtime shipped; "apple" is the Mac's own recogniser.
 */
function dictationVoice() {
  const saved = settings?.read() ?? {};
  return {
    engine: saved.dictationEngine ?? "apple",
    device: saved.dictationDevice ?? "",
    vocabulary: saved.dictationVocabulary ?? "",
    localAvailable: runtimeAvailable(),
    models: models().list(),
  };
}

/** The engine for the next take: the chosen local model when it is downloaded, else Apple's, with a quiet word why. */
function takeEngine() {
  const { engine } = dictationVoice();
  if (engine === "apple") return { engine: "apple" };
  const model = findModel(engine);
  if (model && runtimeAvailable() && models().installed(engine)) {
    return { engine: { model, dir: models().dir(engine), runtime: runtimePath() } };
  }
  const name = model?.label ?? "The chosen speech model";
  return { engine: "apple", notice: { code: "model_missing", message: `${name} isn't downloaded, so this take used Apple's recogniser.` } };
}

handle("dictation:voice", () => dictationVoice());
handle("dictation:inputs", () => listInputs());
// The app's plugins as one thing: their manifests, each requirement's live
// state, and one switch each. The switch is flipped through the module that
// owns the setting, so the card and the older control never disagree.
const pluginsStatus = () => plugins.collectStatus({
  plugins: plugins.CATALOG,
  enabled: (manifest) => plugins.pluginEnabled(manifest, pluginSettings()),
  api,
  workspace: () => threadActions.selectedWorkspace() || null,
  workspaceFor: (manifest) => manifest.id === "crm" ? crm().destination() : undefined,
  configured: (manifest) => manifest.id === "crm" && meetingWorkspaceOf(settings?.read()) !== null,
  permissions: async () => ({ ...(await permissionState()), ...screenPermissions(), accessibility: systemPreferences.isTrustedAccessibilityClient(false) || screenPermissions().accessibility }),
  gateway: async (endpoint) => {
    const response = await net.fetch(`${gatewayEndpoint()}/v1/endpoints/${endpoint}`);
    return response.ok ? response.json() : null;
  },
  probes: async () => ({
    ...(wechatReader ? await wechatReader.probes() : {}),
    "browser.logins": browserLoginSync ? browserLoginSync.check() : false,
    "local.agents": (() => {
      const found = detectLocalAgents().filter(isLocalHarness).map(harnessName);
      return { ok: found.length > 0, note: found.length ? found.join(" and ") : "neither was found in your home folder" };
    })(),
  }),
}).then((list) => list.map(withWorkspaceState).map((status) => status.id === "meetings" ? meetings.pluginStatus(status)
  : status.id === "crm" ? (closedFeatures.installed.crm ? { ...status, meetingWorkspace: meetingWorkspaceOf(settings?.read()), destination: crm().destination() } : closedFeatures.notInstalledStatus(status, "The CRM plugin"))
  : status.id === "wechat" && !closedFeatures.installed.wechat ? closedFeatures.notInstalledStatus(status, "The WeChat plugin")
  : status.id === "computer-history" && !closedFeatures.installed.activityHistory ? closedFeatures.notInstalledStatus(status, "Computer history")
  : status.id === "apps" && !closedFeatures.installed.macApps ? closedFeatures.notInstalledStatus(status, "Mac apps")
  : status));
/** A plugin's status with the workspace's own state of it: off there, it reads off for the workspace and not ready;
 *  where the workspace can switch it, its workspace switch shows that state. */
function withWorkspaceState(status) {
  const state = workspacePlugins?.workspaceOf(status.id);
  if (!state || (!state.switchable && state.enabled)) return status;
  const enabled = status.workspace?.enabled !== false && state.enabled;
  return { ...status, workspace: { ...(status.workspace ?? {}), enabled, rule: status.workspace?.rule ?? null, plugin: state.platformId }, ready: status.ready && enabled };
}
const configurePlugin = async ({ id, enabled, meetingWorkspace }, options = {}) => {
  assertDeviceCurrent(options);
  if (meetingWorkspace !== undefined) assertDeviceDestination(options, meetingWorkspace);
  if (String(id) === "crm" && meetingWorkspace !== undefined) {
    if (meetingWorkspace !== null && await crm().installed(meetingWorkspace, options.isCurrent ? options : undefined) !== true) throw new Error("That workspace has no verified CRM connection.");
    assertDeviceCurrent(options);
    settings.write(meetingWorkspacePatch(settings.read(), meetingWorkspace));
    return { id: "crm", meetingWorkspace };
  }
  return plugins.setPluginEnabled(String(id), enabled === true, {
    meetings: (on) => meetings.setEnabled(on),
    wechat: (on) => {
      assertDeviceCurrent(options);
      if (on && !closedFeatures.installed.wechat) throw new Error(closedFeatures.notInstalled("The WeChat plugin"));
      return wechatReader?.configure({ enabled: on }, options.isCurrent ? options : undefined);
    },
    "computer-use": (on) => setScreenReach(on),
    browser: (on) => setBrowserReach(on),
    "computer-history": async (on) => {
      assertDeviceCurrent(options);
      if (on && !closedFeatures.installed.activityHistory) throw new Error(closedFeatures.notInstalled("Computer history"));
      return historyPage.setEnabled(on);
    },
    apps: (on) => {
      if (on && !closedFeatures.installed.macApps) throw new Error(closedFeatures.notInstalled("Mac apps"));
      return settings.write({ macApps: { ...(settings.read()?.macApps ?? {}), enabled: on } });
    },
    crm: (on) => {
      if (on && !closedFeatures.installed.crm) throw new Error(closedFeatures.notInstalled("The CRM plugin"));
      return settings.write({ crm: { ...(settings.read()?.crm ?? {}), enabled: on } });
    },
  });
};
handle("plugins:status", pluginsStatus);
handle("plugins:set", configurePlugin);
// The workspace switch is the platform's own rule: blocking the calendar
// connector turns meetings off for every member. Owners only, as every rule.
handle("plugins:workspace-set", ({ id, enabled }) => authorized(async () => {
  const toggle = plugins.pluginById(String(id))?.toggle?.workspace;
  const state = workspacePlugins?.workspaceOf(String(id));
  if (!toggle && !state?.switchable) throw new Error("this plugin has no workspace switch");
  try {
    if (state?.switchable) await api.request("PATCH", `/plugins/${state.platformId}`, { enabled: enabled === true });
    if (toggle) {
      const { hook_rules: rules = [] } = await api.request("GET", "/hook_rules");
      await api.request("PUT", "/hook_rules", { rules: plugins.workspaceRules(rules, toggle, enabled === true) });
    }
  } finally {
    await workspacePlugins?.check();
  }
  return { id: String(id), enabled: enabled === true };
}));
const configureDictationVoice = (patch, options = {}) => {
  assertDeviceCurrent(options);
  const next = {};
  if (Object.hasOwn(patch, "engine")) {
    if (patch.engine !== "apple" && !findModel(patch.engine)) throw new Error("That speech engine is not offered.");
    next.dictationEngine = patch.engine;
  }
  if (Object.hasOwn(patch, "device")) next.dictationDevice = String(patch.device ?? "").slice(0, 300);
  if (Object.hasOwn(patch, "vocabulary")) next.dictationVocabulary = parseVocabulary(patch.vocabulary).join("\n");
  settings.write(next);
  return dictationVoice();
};
handle("dictation:set-voice", configureDictationVoice);
const downloadSpeechModel = async ({ id }, options = {}) => {
  assertDeviceCurrent(options);
  const shared = models().downloads.has(id);
  if (!findModel(id)) throw new Error("No such speech model.");
  let sent = 0;
  const progress = (value) => {
    if (options.isCurrent && !options.isCurrent()) { if (!shared) models().cancel(id); return; }
    if (value - sent < 0.01 && value < 1) return;
    sent = value;
    sendToPage("dictation:model", { id, progress: value });
  };
  try {
    await models().download(id, progress);
    if (options.isCurrent && !options.isCurrent()) return { committed: true, receipt: { status: "downloaded", id } };
    sendToPage("dictation:model", { id, done: true });
  } catch (error) {
    sendToPage("dictation:model", { id, error: error.name === "AbortError" ? null : error.message });
    throw error;
  }
  return dictationVoice();
};
handle("dictation:download-model", (input) => downloadSpeechModel(input).catch(() => dictationVoice()));
const cancelSpeechDownload = ({ id }, options = {}) => {
  assertDeviceCurrent(options);
  models().cancel(id);
  return dictationVoice();
};
handle("dictation:cancel-download", cancelSpeechDownload);
const deleteSpeechModel = ({ id }, options = {}) => {
  assertDeviceCurrent(options);
  models().remove(id);
  if (settings?.read().dictationEngine === id) settings.write({ dictationEngine: "apple" });
  return dictationVoice();
};
handle("dictation:delete-model", deleteSpeechModel);

/** The language a take listens for: the person's choice, else worked out from the Mac's languages. */
function dictationLanguage() {
  const setting = settings?.read().dictationLanguage ?? "auto";
  return { setting, locale: resolveDictationLocale(setting, app.getPreferredSystemLanguages()), languages: DICTATION_LANGUAGES };
}
handle("dictation:language", () => dictationLanguage());
const configureDictationLanguage = ({ language }, options = {}) => {
  assertDeviceCurrent(options);
  const known = language === "auto" || DICTATION_LANGUAGES.some((entry) => entry.id === language);
  if (!known) throw new Error("That language is not offered for dictation.");
  settings.write({ dictationLanguage: language });
  meetings.localeChanged();
  return dictationLanguage();
};
handle("dictation:set-language", configureDictationLanguage);

function deviceOwner(owner) {
  return (input = {}, options = {}) => owner(input, hostRequestOptions(options));
}

function deviceConfiguration(owner) {
  return deviceOwner((input, options) => {
    const receipt = (value) => value?.committed === true ? value : { ...(value && typeof value === "object" ? value : { value }), committed: true, receipt: { status: "configured" } };
    const result = owner(input, options);
    return result && typeof result.then === "function" ? result.then(receipt) : receipt(result);
  });
}

async function importDeviceWechatKeys({ file }, options) {
  const { withTransferRoot, assertTransfer } = require("./transfer-authorization");
  const { secureFileOperation } = require("./local-tools/secure-files");
  let content;
  await withTransferRoot(file, options, async (rootFd, relative, rootPath) => {
    const loaded = await secureFileOperation(rootFd, "read_file", { path: relative, max_bytes: 8 * 1024 * 1024 }, rootPath);
    assertTransfer(options, file);
    if (loaded.truncated) throw new Error("The keys file is too large.");
    content = loaded.content;
  });
  assertDeviceCurrent(options);
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "agentsky-wechat-import-"));
  fs.chmodSync(directory, 0o700);
  const staged = path.join(directory, "keys.json");
  try {
    fs.writeFileSync(staged, content, { flag: "wx", mode: 0o600 });
    assertDeviceCurrent(options);
    if (!wechatReader) throw new Error("The WeChat reader is unavailable.");
    return await wechatReader.importKeys(staged, { ...options, pathAllowed: (candidate) => candidate === staged && options.isCurrent() });
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
}

async function saveDeviceOfficeDraft(input, options) {
  let saved;
  await require("./transfer-authorization").withTransferRoot(input.filePath, options, async (rootFd, _relative, rootPath) => {
    assertDeviceCurrent(options);
    saved = await require("./artifact-edits").saveDraftFile(input, { rootFd, rootPath, isCurrent: options.isCurrent, replace: input.replaceExisting === true, api, transferOptions: options });
  });
  return saved;
}

hostFunctions.deviceControls = {
  listReminders: deviceOwner(() => requireReminders().list()),
  createReminder: deviceConfiguration((input) => requireReminders().create(require("./local-tools/reminder-tools").reminderInput(input), "agent")),
  updateReminder: deviceConfiguration(({ id, ...input }) => requireReminders().update(id, require("./local-tools/reminder-tools").reminderInput(input))),
  deleteReminder: deviceConfiguration(({ id }) => requireReminders().remove(id)),
  testReminder: deviceOwner(({ id }) => requireReminders().test(id)),
  snoozeReminder: deviceConfiguration(({ id }) => require("./local-tools/reminder-tools").snoozeReminder(requireReminders(), id)),
  pauseReminders: deviceConfiguration(({ minutes }) => requireReminders().pause(minutes)),
  meetingStatus: deviceOwner(() => meetings.state()),
  configureMeetings: deviceConfiguration(meetings.configure),
  listSpeakers: deviceOwner(meetings.device.speakers),
  enrollSpeaker: deviceOwner(meetings.device.enrollSpeaker),
  forgetSpeaker: deviceOwner(meetings.device.forgetSpeaker),
  configureWechat: deviceOwner((patch, options) => {
    assertDeviceDestination(options, options.context.workspace);
    if (!wechatReader) throw new Error("The WeChat reader is unavailable.");
    return wechatReader.configure(patch, options);
  }),
  forgetWechat: deviceOwner((_input, options) => {
    if (!wechatReader) throw new Error("The WeChat reader is unavailable.");
    return wechatReader.forget(options);
  }),
  importWechatKeys: deviceOwner(importDeviceWechatKeys),
  locateWechat: deviceOwner(async (_input, options) => { const result = await wechatReader?.locate() ?? { access: null, accounts: [] }; assertDeviceCurrent(options); return result; }),
  pluginsStatus: deviceOwner(async (_input, options) => { const result = await pluginsStatus(); assertDeviceCurrent(options); return result; }),
  configurePlugin: deviceConfiguration(configurePlugin),
  notificationPreferences: deviceOwner(() => notifyPrefs()),
  configureNotifications: deviceConfiguration(configureNotifications),
  dictationVoice: deviceOwner(() => dictationVoice()),
  dictationInputs: deviceOwner(async (_input, options) => { const result = await listInputs(); assertDeviceCurrent(options); return result; }),
  configureDictationVoice: deviceConfiguration(configureDictationVoice),
  downloadSpeechModel: deviceOwner(downloadSpeechModel),
  cancelSpeechDownload: deviceOwner(cancelSpeechDownload),
  deleteSpeechModel: deviceOwner(deleteSpeechModel),
  dictationLanguage: deviceOwner(() => dictationLanguage()),
  configureDictationLanguage: deviceConfiguration(configureDictationLanguage),
  configureLocalSync: deviceConfiguration((patch, options) => {
    if (!localSync) throw new Error("Local sync is unavailable.");
    for (const workspace of [patch.workspace, patch.terminalWorkspace === null ? options.context.workspace : patch.terminalWorkspace].filter((value) => value !== undefined)) assertDeviceDestination(options, workspace);
    // The implicit Terminal destination belongs to this fixed authorization, never the sidebar.
    if (patch.terminalWorkspace === null || (patch.terminal === true && patch.terminalWorkspace === undefined)) patch = { ...patch, terminalWorkspace: options.context.workspace || "" };
    return localSync.configure(patch, options);
  }),
  retryUpload: deviceOwner(({ key }, options) => driveUploads.retry(key, options)),
  retryUploads: deviceOwner((_input, options) => driveUploads.retryAll(options)),
  cancelUpload: deviceOwner(({ key }, options) => driveUploads.cancel(key, options)),
  cancelUploads: deviceOwner((_input, options) => driveUploads.cancelAll(options)),
  saveOfficeDraft: deviceOwner(saveDeviceOfficeDraft),
  appInfo: deviceOwner(() => ({ version: app.getVersion(), apiBase, quickAskShortcut: globalShortcut.isRegistered(QUICK_ASK_SHORTCUT) ? "⌥Space" : null })),
  updateState: deviceOwner(() => updates.state()),
  restartToUpdate: () => { throw Object.assign(new Error("Use account-owner administration to admit an update restart before this Mac disconnects."), { code: "required_action" }); },
  relaunch: () => { throw Object.assign(new Error("Use account-owner administration to admit a relaunch before this Mac disconnects."), { code: "required_action" }); },
  openWindow: deviceOwner(openAppWindow),
  openDocument: deviceOwner(({ artifactId, version, fileId, noteFile, name }) => {
    const source = artifactId ? { artifactId, ...(version ? { version } : {}) } : fileId ? { fileId } : { noteFile };
    openView({ view: "document", source: { ...source, ...(name ? { name } : {}) }, label: name ?? "" });
    return { requested: true };
  }),
  openPage: deviceOwner((input) => {
    openView(pageView(input));
    return { requested: true };
  }),
  selectWorkspace: deviceOwner(({ slug }) => {
    openView({ view: "workspace", slug });
    return { requested: true };
  }),
  panel: deviceOwner(({ action, place, panelView, width, name, tab }) => {
    openView({ view: "panel", ...(action ? { action } : {}), ...(place ? { place } : {}), ...(panelView ? { panelView } : {}), ...(width ? { width } : {}), ...(typeof name === "string" ? { name } : {}), ...(tab ? { tab } : {}) });
    return { requested: true };
  }),
  skipCall: deviceOwner(meetings.device.skipCall),
  openExternal: deviceOwner(({ url }) => requireExternalOpen(openOutside, url)),
  openSettingsPage: deviceOwner((input, options) => settingsPage.openWeb(input, options)),
  openSetupSite: deviceOwner(() => requireExternalOpen(openOutside, `${appBase}/playground`)),
  showBrowser: deviceOwner(({ id }) => thisMac?.showBrowser(id)),
  browserCommand: deviceOwner((input) => browserTabs.command(input)),
  closeBrowserTab: deviceOwner((input) => browserTabs.close(input)),
  reloadArtifact: deviceOwner((input, options) => artifactPreview.reload(input, options)),
  macStatus: deviceOwner(() => {
    const state = macStatus();
    const summarize = (rows) => (rows ?? []).map(({ id, kind, status, name, title }) => ({ id, kind, status, name, title }));
    return { status: state.status, machineId: state.machineId, name: state.name, screenAllowed: state.screenAllowed, mounts: summarize(state.mounts), browsers: summarize(state.browsers), screens: summarize(state.screens) };
  }),
  screenState: deviceOwner(() => screenState()),
  appsState: deviceOwner(() => ({ apps: appAccess?.list() ?? [], folders: settings.read().macBlockedFolders ?? [] })),
  permissionsState: deviceOwner(async (_input, options) => { const result = await permissionState(); assertDeviceCurrent(options); return result; }),
  setupState: deviceOwner(() => setupState()),
  defaultFolder: deviceOwner(() => { folderFinder.warm(); return defaultLocalFolder(); }),
  repositoryReceipts: deviceOwner(() => localRepos.recordingStates()),
  interfaceLanguage: deviceOwner((_input, options) => settingsPage.getLanguage(options)),
  setInterfaceLanguage: deviceConfiguration((input, options) => settingsPage.setLanguage(input, options)),
  appearance: deviceOwner(() => settingsPage.getAppearance()),
  setAppearance: deviceConfiguration((input, options) => settingsPage.setAppearance(input, options)),
  accent: deviceOwner(() => settingsPage.getAccent()),
  setAccent: deviceConfiguration((input, options) => settingsPage.setAccent(input, options)),
  macOnlyMode: deviceOwner(() => settingsPage.getMacOnlyMode()),
  setMacOnlyMode: deviceConfiguration((input, options) => settingsPage.setMacOnlyMode(input, options)),
  executionMode: deviceOwner(() => settingsPage.getExecutionMode()),
  setExecutionMode: deviceConfiguration((input, options) => settingsPage.setExecutionMode(input, options)),
  agentHarness: deviceOwner(() => settingsPage.getAgentHarness()),
  setAgentHarness: deviceConfiguration((input, options) => settingsPage.setAgentHarness(input, options)),
  localAccounts: deviceOwner(({ agent }) => ({ accounts: localAccounts.list(agent), mode: localAccounts.mode() })),
  setLocalAccountMode: deviceConfiguration(({ mode }) => localAccounts.setMode(mode)),
  setChatLocalAccount: deviceConfiguration(({ chatId, accountId, resume }) => setChatAccount(chatId, accountId, { resume: resume === true })),
  addLocalAccount: deviceConfiguration(({ agent, label }) => localAccounts.add(agent, label)),
  removeLocalAccount: deviceConfiguration(({ agent, id }) => removeLocalAccount(agent, id)),
  cloudWhenNeeded: deviceOwner(() => settingsPage.getCloudWhenNeeded()),
  setCloudWhenNeeded: deviceConfiguration((input, options) => settingsPage.setCloudWhenNeeded(input, options)),
};

hostFunctions.wechatSweepNow = (options) => {
  if (!wechatReader) return { enabled: false };
  return options ? wechatReader.sweepNow(hostRequestOptions(options)) : wechatReader.sweepNow();
};

dictation.on("end", () => {
  sendToPage("dictation:event", { id: dictationTakes.active, type: "end" });
  dictationTakes.end();
});

async function startDictationTake({ id }, { owner, isCurrent = () => true, allowPermissionPrompt = true } = {}) {
  if (!isCurrent()) throw Object.assign(new Error("Dictation authorization changed."), { code: "required_action" });
  if (!dictationTakes.begin(id, owner)) throw Object.assign(new Error("A dictation is already running."), { code: "busy" });
  try {
    const { engine, notice } = takeEngine();
    let granted;
    if (allowPermissionPrompt) granted = await systemPreferences.askForMediaAccess("microphone");
    else {
      const report = await checkPermissions(app.getLocale());
      granted = report.microphone === "granted" && (engine !== "apple" || report.speech === "granted");
    }
    if (!isCurrent()) { dictationTakes.cancel(id, owner); throw Object.assign(new Error("Dictation authorization changed."), { code: "required_action" }); }
    if (!granted) { dictationTakes.cancel(id, owner); throw Object.assign(new Error("Microphone or speech access is off for AgentSky."), { code: allowPermissionPrompt ? "mic_denied" : "required_action", pane: "microphone" }); }
    if (!dictationTakes.activate(id)) return { started: false, id };
    const { locale } = dictationLanguage();
    const { device, vocabulary } = dictationVoice();
    sendToPage("dictation:event", { id, type: "listening", locale, engine: engine === "apple" ? "apple" : engine.model.id });
    if (notice) sendToPage("dictation:event", { id, type: "notice", ...notice });
    dictation.start(locale, { engine, device, vocabulary: parseVocabulary(vocabulary) });
    return { started: true, id };
  } catch (error) {
    const state = dictationTakes.cancel(id, owner);
    if (state === "active") { dictation.cancel(); dictationTakes.end(); }
    throw error;
  }
}

function cancelDictationTake({ id }, { owner, isCurrent = () => true } = {}) {
  if (!isCurrent()) throw Object.assign(new Error("Dictation authorization changed."), { code: "required_action" });
  const state = dictationTakes.cancel(id, owner);
  if (state === "active") dictation.cancel();
  else if (state === "pending") sendToPage("dictation:event", { id, type: "end" });
  return { state, id };
}

function stopDictationTake({ id }, { owner, isCurrent = () => true } = {}) {
  if (!isCurrent()) throw Object.assign(new Error("Dictation authorization changed."), { code: "required_action" });
  const state = dictationTakes.cancel(id, owner);
  if (state === "active") dictation.stop();
  else if (state === "pending") sendToPage("dictation:event", { id, type: "end" });
  return { state, id };
}

const deviceDictation = new (require("./device-dictation").DeviceDictation)({
  dictation, activeTake: () => ({ id: dictationTakes.active, owner: dictationTakes.owner }),
  startTake: startDictationTake, stopTake: stopDictationTake, cancelTake: cancelDictationTake,
});
Object.assign(hostFunctions.deviceControls, {
  startDictation: deviceOwner((input, options) => deviceDictation.start(input, options)),
  stopDictation: deviceOwner((input, options) => deviceDictation.stop(input, options)),
  cancelDictation: deviceOwner((input, options) => deviceDictation.cancel(input, options)),
  dictationResult: deviceOwner((input, options) => deviceDictation.read(input, options)),
});

const legacyDraftRecovery = new (require("./legacy-draft-recovery").LegacyDraftRecovery)({
  renderer: () => {
    const window = callerWindow() ?? createWindow({ view: { view: "new" } });
    if (!window || window.isDestroyed()) throw Object.assign(new Error("Open an AgentSky window before recovering drafts."), { code: "required_action" });
    return window.webContents;
  },
  identity: () => ({ userId: authStore?.read()?.userId, email: authStore?.read()?.email, localCredentialId: authStore?.read()?.localCredentialId, generation: authGeneration,
    machineId: thisMac?.link?.authorization?.machineId, machineWorkspaceId: thisMac?.link?.authorization?.machineWorkspaceId }),
});
handle("app:legacy-recovery-ready", (payload, event) => legacyDraftRecovery.ready(event.sender, payload, event.senderFrame));
handle("app:legacy-recovery-check", (payload) => legacyDraftRecovery.check(rendererCall.getStore(), payload));
handle("app:legacy-recovery-reply", (payload) => legacyDraftRecovery.reply(rendererCall.getStore(), payload));
Object.assign(hostFunctions.deviceControls, {
  configureAppAccess: deviceConfiguration(configureDeviceAppAccess),
  configureBlockedFolder: deviceOwner(configureDeviceBlockedFolder),
  configureScreenReach: deviceOwner(configureDeviceScreenReach),
  forgetScreenApp: deviceConfiguration(forgetDeviceScreenApp),
  forgetChromeSite: deviceConfiguration(forgetDeviceChromeSite),
  configureSetupFiles: deviceConfiguration(configureDeviceSetupFiles),
  prepareLocalAgents: deviceOwner((input, options) => prepareLocalAgents(options)),
  authState: deviceOwner(() => { const state = authState(); return { signedIn: state.signedIn, email: state.email, userId: state.userId, signingIn: state.signingIn }; }),
  cancelSignIn: deviceOwner(cancelDeviceSignIn),
  signOut: deviceOwner(() => signOutApp()),
  availablePlans: deviceOwner(() => planSignIn.available()),
  cancelPlanSignIn: deviceOwner(({ provider }) => ({ cancelled: planSignIn.cancel(provider) !== false })),
  captureArenaChart: deviceOwner((input, options) => agentsPage.captureArenaChart(input, options)),
  saveArenaChart: deviceOwner((input, options) => agentsPage.saveArenaChart(input, options)),
  legacyDraftsList: deviceOwner((input, options) => legacyDraftRecovery.list(input, options)),
  legacyDraftsAdopt: deviceOwner((input, options) => legacyDraftRecovery.adopt(input, options)),
});

function administrationReceipt(value, sameOwner) {
  if (value?.committed !== true || !value.receipt || typeof value.receipt !== "object") return null;
  if (!sameOwner) return { committed: true, receipt: { status: "effect_committed", detailsAvailableAfterSignIn: true } };
  const encoded = JSON.stringify(value.receipt);
  return encoded.length <= 4096 ? { committed: true, receipt: value.receipt } : { committed: true, receipt: { status: "effect_committed" } };
}

async function administerDevice(request, authorization, lifetime = {}) {
  const bound = thisMac?.link?.authorization;
  const credential = authStore?.read();
  const generation = authGeneration;
  if (authorization?.authority !== "owner-administration" || !["machineWorkspaceId", "workspaceId"].every((key) => typeof authorization[key] === "string" && authorization[key]) || !Object.hasOwn(authorization, "workspace") || !bound || !credential?.userId || credential.userId !== authorization.ownerId
    || !["ownerId", "machineId", "machineWorkspaceId"].every((key) => authorization[key] === bound[key]) || typeof lifetime.isCurrent !== "function") throw Object.assign(new Error("Account-wide owner administration is required."), { code: "required_action" });
  const sameOwner = () => generation === authGeneration && authStore?.read()?.userId === authorization.ownerId
    && ["ownerId", "machineId", "machineWorkspaceId"].every((key) => thisMac?.link?.authorization?.[key] === authorization[key]);
  const isCurrent = () => sameOwner() && authStore?.read()?.token === credential.token && lifetime.isCurrent();
  if (!isCurrent()) throw Object.assign(new Error("Owner administration expired."), { code: "required_action" });
  const match = /^\/device\/administration\/([a-z][a-z0-9_]*)$/.exec(request.path);
  if (request.method !== "POST" || !match) throw new Error("Unknown owner administration operation.");
  let input;
  try { input = JSON.parse(request.body); } catch { throw new Error("Send exact administration arguments as JSON."); }
  if (!input || Object.keys(input).some((key) => !["arguments", "request_id"].includes(key)) || typeof input.request_id !== "string" || !/^[a-zA-Z0-9_-]{16,200}$/.test(input.request_id)) throw new Error("A stable request_id and exact arguments are required.");
  const tools = require("./local-tools/device-control-tools");
  tools.validateAdministration(match[1], input.arguments);
  const action = { device_sign_out: "sign_out", device_relaunch: "relaunch", device_restart_to_update: "restart_to_update" }[match[1]];
  if (action) {
    if (action === "restart_to_update" && !updates.ready() && !updates.state().failure) return { requested: false, reason: "no_update_ready" };
    return { afterAcknowledgedAction: action, value: { requested: true, action, completion: "pending" } };
  }
  const destinations = authorization.administrationWorkspaces;
  if (!Array.isArray(destinations)) throw Object.assign(new Error("Reload this Mac's owner authorization before retrying."), { code: "required_action" });
  const roots = [];
  if (["device_save_arena_chart", "device_capture_arena_chart"].includes(match[1]) && input.arguments.filePath !== undefined) {
    const folder = path.dirname(input.arguments.filePath);
    if (fs.realpathSync(folder) !== folder || require("./local-tools/protected-paths").isProtectedRoot(folder)) throw Object.assign(new Error("The chart folder is blocked or changed."), { code: "required_action" });
    roots.push(folder);
  }
  const options = { ownerAdministration: true, authorization, isCurrent,
    context: { workspace: authorization.workspace, bearerToken: credential.token, generation },
    destinationAllowed: (workspace) => destinations.includes(workspace ?? null), folderRoots: roots,
    hasAuthority: () => isCurrent(),
    pathAllowed: (file) => roots.some((root) => file === root || file.startsWith(`${root}${path.sep}`)) && isCurrent(),
  };
  let result;
  try { result = await tools.runAdministration(match[1], input.arguments, hostFunctions, options); }
  catch (error) { const receipt = administrationReceipt(error, sameOwner()); if (receipt) return receipt; if (!isCurrent()) throw Object.assign(new Error("Owner administration changed. Read current state before retrying."), { code: "required_action" }); throw error; }
  if (!isCurrent()) {
    const receipt = administrationReceipt(result, sameOwner());
    if (receipt) return receipt;
    throw Object.assign(new Error("Owner administration changed. Read current state before retrying."), { code: "required_action" });
  }
  if (Buffer.byteLength(JSON.stringify(result ?? null), "utf8") > 900 * 1024) throw Object.assign(new Error("This result is too large. Request a smaller chart or fewer drafts."), { code: "response_too_large" });
  return result;
}

async function performAcknowledgedDeviceAction(action, authorization) {
  const current = thisMac?.link?.authorization;
  if (authorization?.authority !== "owner-administration" || authStore?.read()?.userId !== authorization.ownerId
    || !["ownerId", "machineId", "machineWorkspaceId"].every((key) => authorization[key] === current?.[key])) return;
  if (action === "sign_out") await signOutApp();
  else if (action === "relaunch") relaunchApp();
  else if (action === "restart_to_update") updates.restartToInstall();
}

ipcMain.on("dictation:start", async (event, { id }) => {
  if (!isMainPageEvent(event)) return;
  try { await startDictationTake({ id }, { owner: event.sender.id, isCurrent: () => isMainPageEvent(event), allowPermissionPrompt: true }); }
  catch (error) {
    if (!isMainPageEvent(event)) return;
    event.sender.send("dictation:event", { id, type: "error", code: error.code ?? "failed", message: error.message, ...(error.pane ? { pane: error.pane } : {}) });
    event.sender.send("dictation:event", { id, type: "end" });
  }
});
ipcMain.on("dictation:cancel", (event, { id }) => {
  if (isMainPageEvent(event)) cancelDictationTake({ id }, { owner: event.sender.id });
});
ipcMain.on("dictation:stop", (event, { id }) => {
  if (isMainPageEvent(event)) stopDictationTake({ id }, { owner: event.sender.id });
});

ipcMain.handle("quick-ask:submit", (event, { text }) => {
  if (!quickAsk.accepts(event)) throw new Error("untrusted renderer");
  const task = String(text ?? "").trim();
  if (!task) return;
  quickAsk.hide();
  prefillTask(task);
});
ipcMain.handle("quick-ask:open", (event, { view }) => {
  if (!quickAsk.accepts(event)) throw new Error("untrusted renderer");
  if (!quickAsk.isView(view)) throw new Error("invalid view");
  quickAsk.hide();
  openView({ view });
});
ipcMain.handle("quick-ask:dismiss", (event) => {
  if (!quickAsk.accepts(event)) throw new Error("untrusted renderer");
  quickAsk.hide();
});

function openDeepLink(deepLink) {
  const connectResult = connectResultLink(deepLink);
  if (connectResult) {
    if (nativeReady) {
      showWindow();
      for (const win of appWindows) if (!win.isDestroyed()) win.webContents.send("plugins:connect-result", connectResult);
    }
    return;
  }
  const intent = deepLinkAction(deepLink);
  if (intent?.staleSignIn) {
    if (nativeReady) void answerStaleSignIn().catch(() => {});
    else pendingStaleSignIn = true;
  } else if (intent) {
    if (nativeReady) createWindow(intent);
    else pendingNativeIntents.push(intent);
  } else if (nativeReady) {
    showWindow();
    void linkWatch.check();
  }
}

function updateDock() {
  if (!app.isReady()) return;
  const local = localChats.listChats(app.getPath("userData")).map((row) => ({ id: row.chatId, title: row.title, updatedAt: row.updatedAt, local: true, working: dockLocalRunning.has(row.chatId) }));
  const rows = [...dockChats, ...local];
  const using = indicatorLook(screenIndicators.live(), shellText());
  app.dock?.setMenu(Menu.buildFromTemplate(dockMenu(rows, {
    newChat: () => openView({ view: "new" }), quickAsk: toggleQuickAsk,
    openChat: (row) => openView({ view: row.local ? "local" : "chat", id: row.id }),
    stop: using && { label: using.stop, click: () => screenIndicators.stopAll() },
  })));
  const progress = rows.some((row) => row.working) ? 2 : -1;
  for (const win of appWindows) if (!win.isDestroyed()) win.setProgressBar(progress);
}

const pendingNativeIntents = [];
let pendingStaleSignIn = false;
let nativeReady = false;
let dropTimer = null;
let dropPaths = [];
app.on("open-file", (event, file) => {
  event.preventDefault();
  dropPaths.push(file);
  clearTimeout(dropTimer);
  dropTimer = setTimeout(() => {
    const intent = { view: { view: "new" }, paths: dropPaths.splice(0) };
    if (nativeReady) createWindow(intent);
    else pendingNativeIntents.push(intent);
  }, 100);
});

function buildMenu() {
  const t = shellText();
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    {
      label: app.name,
      submenu: [
        { role: "about" },
        ...(app.isPackaged && !LOCAL_BUILD ? [{ label: t("Check for Updates…"), click: () => updates.checkNow() }] : []),
        { type: "separator" },
        { label: t("Settings…"), accelerator: "CmdOrCtrl+,", click: () => openView({ view: "settings" }) },
        { type: "separator" },
        { role: "hide" },
        { role: "hideOthers" },
        { role: "unhide" },
        { type: "separator" },
        { role: "quit" },
      ],
    },
    {
      label: t("File"),
      submenu: [
        { label: t("New Window"), accelerator: "CmdOrCtrl+Shift+N", click: () => createWindow({ view: { view: "new" } }) },
        { label: t("New Chat"), accelerator: "CmdOrCtrl+N", click: () => openView({ view: "new" }) },
        { label: t("Search Chats and Commands"), accelerator: "CmdOrCtrl+K", click: () => openView({ view: "search" }) },
        { label: t("Agents"), accelerator: "CmdOrCtrl+Shift+K", click: () => openView({ view: "market" }) },
        { label: t("Quick Ask"), accelerator: QUICK_ASK_SHORTCUT, click: toggleQuickAsk },
        { type: "separator" },
        { label: t("New Tab"), accelerator: "CmdOrCtrl+T", click: (_item, window) => panelTab(window, "new") },
        { label: t("Reopen Closed Tab"), accelerator: "CmdOrCtrl+Shift+T", click: (_item, window) => panelTab(window, "reopen") },
        { label: t("Close Tab"), accelerator: "CmdOrCtrl+W", click: (_item, window) => panelTab(window, "close") },
        { role: "close", accelerator: "CmdOrCtrl+Shift+W" },
      ],
    },
    { role: "editMenu" },
    {
      label: t("View"),
      submenu: [
        { label: t("Back"), accelerator: "CmdOrCtrl+[", click: () => openView({ view: "back" }) },
        { label: t("Forward"), accelerator: "CmdOrCtrl+]", click: () => openView({ view: "forward" }) },
        { type: "separator" },
        { label: t("Toggle sidebar"), accelerator: "CmdOrCtrl+Alt+[", click: () => openView({ view: "toggle-rail" }) },
        { label: t("Toggle side panel"), accelerator: "CmdOrCtrl+Alt+B", click: () => openView({ view: "toggle-panel" }) },
        { type: "separator" },
        { role: "resetZoom" },
        { role: "zoomIn" },
        { role: "zoomOut" },
        { type: "separator" },
        { role: "togglefullscreen" },
        ...(app.isPackaged ? [] : [{ role: "reload" }, { role: "toggleDevTools" }]),
      ],
    },
    {
      label: t("Window"),
      submenu: [
        { label: t("Show AgentSky"), accelerator: SHOW_SHORTCUT, click: showWindow },
        { role: "minimize" },
        { role: "zoom" },
        { type: "separator" },
        { role: "front" },
      ],
    },
    { role: "help", submenu: [] },
  ]));
}

function createTray() {
  const image = nativeImage.createFromPath(TRAY_ICON);
  image.setTemplateImage(true);
  tray = new Tray(image);
  updateTray();
}

/** The menu-bar item, which also says while an agent is using this Mac (with Stop) and while a call is being noted. */
/** Computer History in the menu bar: what it is recording now, pause and resume, and the quick deletions. */
function historyTrayItems(t = shellText()) {
  let status = null;
  try { status = computerHistory.identity() ? computerHistory.status() : null; } catch {}
  if (!status) return [];
  const open = { label: t("Open Computer History…"), click: () => openView({ view: "settings", section: "computer-history" }) };
  if (!status.enabled) return [{ label: t("Computer History: Off"), submenu: [open] }];
  const label = t(status.recording ? "Recording" : { paused: "Paused", needs_permission: "Needs permission", needs_consent: "Needs your confirmation", starting: "Starting" }[status.state] ?? "Not recording");
  const source = computerHistory.lastSource;
  const clear = (options) => () => void computerHistory.clear(options, historyPage.clearConfirmation).catch((error) => dialog.showErrorBox("Could not clear Computer History", "Try again."));
  return [{ label: t("Computer History: {state}", { state: label }), submenu: [
    ...(status.recording && source ? [{ label: t("Last recorded: {name}", { name: source.name }), enabled: false }] : []),
    ...(status.problem ? [{ label: status.problem.length > 70 ? `${status.problem.slice(0, 69)}…` : status.problem, enabled: false }] : []),
    { type: "separator" },
    status.paused || status.state !== "running" ? { label: t(status.paused ? "Resume" : "Try again"), enabled: !status.consentUnknown, click: () => void computerHistory.resume().catch(() => {}) } : { label: t("Pause"), click: () => { try { computerHistory.pause({ everywhere: true }); } catch {} } },
    { type: "separator" },
    { label: t("Delete the last 10 minutes…"), click: clear({ since: Date.now() - 600_000 }) },
    ...(source ? [{ label: t("Delete {name}'s last session…", { name: source.name }), click: clear({ app: source.bundleIdentifier, lastSession: true }) }] : []),
    { type: "separator" },
    open,
  ] }];
}

function updateTray() {
  const t = shellText();
  const using = indicatorLook(screenIndicators.live(), t);
  updateDock();
  if (!tray || tray.isDestroyed()) return;
  const look = meetings.trayLook(t);
  const linked = thisMac?.status().status === "online";
  tray.setTitle(`${using?.title ?? look.title}${linked ? " •" : ""}`);
  tray.setToolTip(`${using?.tooltip ?? look.tooltip}${linked ? t(" · This Mac is connected") : ""}${computerHistory.state === "running" ? t(" · Computer History is recording") : computerHistory.state === "paused" ? t(" · Computer History is paused") : ""}`);
  tray.setContextMenu(Menu.buildFromTemplate([
    ...(using ? [
      { label: using.status, enabled: false },
      { label: using.stop, click: () => screenIndicators.stopAll() },
      { type: "separator" },
    ] : []),
    ...(look.status ? [
      { label: look.status, enabled: false },
      ...(look.recordingByHand ? [{ label: t("Stop Recording"), click: () => { try { meetings.stopRecording(); } catch {} } }] : []),
      { label: t("Call Notes Settings…"), click: () => openView({ view: "settings", section: "mac" }) },
      { type: "separator" },
    ] : look.canRecord ? [
      { label: t("Record a Meeting"), click: () => { try { meetings.startRecording(); } catch {} } },
      { type: "separator" },
    ] : []),
    { label: t("Show AgentSky"), accelerator: SHOW_SHORTCUT, click: showWindow },
    { label: t("New Chat"), click: () => openView({ view: "new" }) },
    { label: t("Quick Ask"), accelerator: QUICK_ASK_SHORTCUT, click: toggleQuickAsk },
    ...historyTrayItems(t),
    { type: "separator" },
    { role: "quit" },
  ]));
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", (_event, argv) => {
    if (!app.isReady()) return;
    const deepLink = argv.find((argument) => argument.startsWith(`${BRAND.urlScheme}://`));
    if (deepLink) openDeepLink(deepLink);
    else showWindow();
  });

  app.on("open-url", (event, url) => {
    event.preventDefault();
    openDeepLink(url);
  });

  app.whenReady().then(async () => {
    try { computerHistory.maintain(); } catch {}
    fileActivity = new FileActivity({
      home: os.homedir(),
      stateDirectory: path.join(app.getPath("userData"), "file-activity"),
      exclude: [app.getPath("userData")],
      record: (event) => computerHistory.observeFile(event),
      active: () => computerHistory.acceptsFiles(),
      owner: () => authStore?.read()?.userId ?? null,
      uploader: () => timelineUploader(),
    });
    try { fileActivity.start(); } catch {}
    const historyMaintenance = setInterval(() => { try { computerHistory.maintain(); } catch {} }, 60_000);
    historyMaintenance.unref();
    const historyPermission = setInterval(() => {
      if (computerHistory.state === "needs_permission" && systemPreferences.isTrustedAccessibilityClient(false)) void computerHistory.resume().catch(() => {});
    }, 3_000);
    historyPermission.unref();
    powerMonitor.on("suspend", () => systemHistoryPause("session_inactive"));
    powerMonitor.on("lock-screen", () => systemHistoryPause("screen_locked"));
    for (const event of ["unlock-screen", "resume"]) powerMonitor.on(event, () => void computerHistory.systemResume().catch(() => {}));
    for (const event of ["unlock-screen", "resume"]) powerMonitor.on(event, () => streams.reopenAll());
    powerMonitor.on("suspend", () => void leave("sleep"));
    authStore = new AuthStore({ file: path.join(app.getPath("userData"), "auth.json") });
    require("./local-tools/protected-paths").setAppCredentialFile(authStore.file);
    settings = new SettingsStore(path.join(app.getPath("userData"), "settings.json"));
    if (await installLocation.offerMove({ app, dialog, settings, localBuild: LOCAL_BUILD, t: (text, values) => shellText()(text, values) })) return;
    settingsPage.applyAppearance();
    reminders = new Reminders({
      store: settings,
      notify: showReminder,
      idleSeconds: () => powerMonitor.getSystemIdleTime(),
      onChange: (listed) => sendToPage("reminders:changed", listed),
    });
    reminders.start();
    powerMonitor.on("resume", () => reminders.settleOverdue());
    remindersServer = await startLocalRemindersServer({ reminders });
    permissionsServer = await startLocalPermissionsServer({
      permissions: createPermissionRequester({ systemPreferences, shell, chinese: () => /^zh/i.test(app.getLocale()), showSheet: (kind) => { sendToPage("permissions:needed", { kind }); showWindow(); } }),
    }).catch(() => null);
    resultsServer = await startLocalResultsServer({ save: async ({ name, bytes }) => (await api.request("POST", "/artifacts/imports", { file_name: name, content_base64: Buffer.from(bytes).toString("base64"), request_id: crypto.randomUUID() }))?.artifact, appBase }).catch(() => null);
    // Agents get the history tools only in a build that has Computer History.
    historyServer = closedFeatures.installed.activityHistory ? await startLocalHistoryServer({ history: computerHistory, ask: askHistoryAccess, workspaceAllows: () => workspaceAllows("computer-history") }).catch(() => null) : null;
    pluginServer = await startLocalPluginServer({ contextFor: localPluginContext }).catch(() => null);
    serveApp();
    buildMenu();
    createTray();
    timelinePause.start();
    if (authStore.read()?.userId) void historyPage.firstRun().catch(() => {});
    globalShortcut.register(SHOW_SHORTCUT, toggleWindow);
    globalShortcut.register(QUICK_ASK_SHORTCUT, toggleQuickAsk);
    if (!app.isPackaged) app.dock?.setIcon(nativeImage.createFromPath(ICON));
    nativeReady = true;
    createWindow();
    for (const intent of pendingNativeIntents.splice(0)) createWindow(intent);
    if (pendingStaleSignIn) void answerStaleSignIn().catch(() => {});
    const startupUrl = process.argv.find((argument) => argument.startsWith(`${BRAND.urlScheme}://`));
    if (startupUrl) openDeepLink(startupUrl);
    meetings.start();
    workspacePlugins = watchWorkspacePlugins({
      api: () => api,
      signedIn: () => Boolean(authStore?.read()),
      workspace: () => threadActions.selectedWorkspace() || "",
      onChange: workspacePluginChanged,
    });
    void workspacePlugins.check();
    mainWindow.once("show", () => void installLocation.offerDock({ app, dialog, settings, parent: mainWindow, localBuild: LOCAL_BUILD }));
    thisMac = new ThisMac({
      api,
      computerUseRecords: computerUseRecords(),
      createScreenReach: (options) => computerUse().createReach(options),
      apiBase,
      appVersion: app.getVersion(),
      owner: () => authStore?.read()?.userId ?? null,
      automationPolicy,
      automationAdmin: administerAutomation,
      teammateAccess,
      teammateActivity,
      deviceAdministration: administerDevice,
      afterAcknowledgedAction: performAcknowledgedDeviceAction,
      confirmWith: confirmMacChange,
      agentRuns: cloudRuns,
      macOnly,
      stateFile: path.join(app.getPath("userData"), "this-mac.json"),
      onBrowser: (reach, sessionId, binding) => browserLoginSync?.watchReach(reach, sessionId, binding),
      openBrowserWindow: ({ label, partition, reachFor }) => agentBrowsers.open({ label, partition, reachFor: reachFor ?? browserReachFor }),
      openScreenIndicator: ({ label }) => screenIndicators.open({ label }),
      screenDriver: screenDriver(),
      screenAllowed,
      screenApps,
      chrome: chromeBridge,
      browserReaches: browserReaches(),
      offerChromeSetup: () => offerChromeSetup(),
      chromeSites,
      screenLog: (entry) => screenLog().write(entry),
      host: hostFunctions,
      chats: { continueChat: continueChatFromElsewhere, takeBack: takeBackFromElsewhere, startChat: startChatFromElsewhere, stopChat: stopChatFromElsewhere, chatIdFor: chatIdForSession,
        observeBrowser: (request) => require("./session-browser-observation").observeLocalSessionBrowser(request, {
          sync: localSync, chats: () => localChats.listChats(app.getPath("userData")), reaches: localBrowserReaches, linkedReaches: thisMac?.browsers,
        }),
      },
      remoteControl,
      presentWindow: () => {
        showWindow();
        return mainWindow && !mainWindow.isDestroyed() ? mainWindow : null;
      },
    });
    thisMac.on("changed", (status) => { sendToPage("thisMac:changed", macStatus(status)); updateTray(); });
    thisMac.link?.on("open", reportPromptsSoon);
    // Runs the platform admitted for this Mac (F15): each holds its execution lease and talks to the model gateway
    // with its own run credential, so a teammate's run is paid as the teammate's run, never on this owner's key.
    const executorRuns = new ExecutorRuns({
      call: (method, route, body) => thisMac.link.executorCall(method, route, body),
      startRun: startAdmittedRun, gatewayEndpoint, apiBase: () => apiBase,
      log: (...entry) => console.warn("[executor]", ...entry),
    });
    thisMac.link?.on("open", () => executorRuns.start());
    thisMac.link?.on("close", () => executorRuns.stop());
    void startChromeBridge();
    environmentMirror = new EnvironmentMirror({
      dataDir: app.getPath("userData"), api,
      enabled: () => !macOnly() && Boolean(authStore?.read()?.token) && localSync?.options().cloudFolders !== false,
      onChange: () => { if (localSync) sendToPage("localSync:changed", localSync.status()); },
    });
    turnDeliverables = new TurnDeliverables({
      chats: () => localChats.listChats(app.getPath("userData")),
      history: (chatId) => localChats.readHistory(app.getPath("userData"), chatId),
      sharedThread: (chat) => localSync?.sharedThread(chat) ?? null,
      upload: (file, options) => new ArtifactEdits({ api }).upload(file, options),
      macOnly,
      onSaved: ({ chatId }) => sendToPage("artifacts:saved", { chatId }),
    });
    localSync = new LocalSync({
      dataDir: app.getPath("userData"),
      api,
      settings,
      localChats: () => localChats.listChats(app.getPath("userData")),
      runsFor: (chat) => recordedRuns(localChats.readHistory(app.getPath("userData"), chat.chatId)),
      startingChats: () => activeLocalRuns.allRuns().map(([, run]) => run).filter((run) => !run.cliSessionId).map((run) => run.folder),
      maskParts: (parts) => screenLog().maskParts(parts),
      workspace: () => threadActions.selectedWorkspace() || "",
      signedIn: () => Boolean(authStore?.read()?.token),
      macOnly,
      onChange: (status) => sendToPage("localSync:changed", status),
      onThreadOpened: ({ chatId, sessionId, playgroundId }) => {
        threadOpenedWaiters.get(String(chatId))?.({ sessionId, playgroundId: playgroundId ?? null });
        for (const reach of localBrowserReaches) if (reach.chatId === String(chatId)) browserLoginSync?.refreshReach(reach);
      },
      onContinued: continuedInCloud,
      onTurnSynced: (turn, options) => {
        if (!options) void turnDeliverables?.turnSynced(turn).catch(() => {});
        return environmentMirror.schedule(turn, options);
      },
      cloudCopy: () => environmentMirror.status(),
      configSync,
    });
    if (authStore.read()) { localSync.start(); configSync.start(); traceLibrary.start(); }
    // No reader in a build without the WeChat plugin: its window reads empty and its switch says not installed.
    wechatReader = WechatReader ? new WechatReader({
      timeline,
      dataDir: app.getPath("userData"),
      api,
      settings,
      helperBin: helperPath(),
      workspace: () => threadActions.selectedWorkspace() || "",
      user: () => authStore?.read()?.email ?? null,
      signedIn: () => Boolean(authStore?.read()?.token),
      macOnly,
      forward: (envelopes, options) => crm().messages(envelopes, options),
      onChange: (status) => sendToPage("wechat:changed", status),
    }) : null;
    wechatReader?.start();
    void browserData().restoreExtensions().catch(() => {});
    const browserLoginScope = {
      session: session.fromPartition(BROWSER_PARTITION),
      api,
      signedIn: () => !!authStore?.read(),
      macOnly,
      context: () => `${authStore?.read()?.email ?? ""}:${api.universe("/browser_profiles/mine/imports") ?? ""}`,
      agentActing: () => thisMac.browserActing() || [...localBrowserReaches].some((reach) => reach.isActing()),
    };
    const logins = browserUse();
    browserLoginSync = logins?.createLoginSync({
      ...browserLoginScope,
      identity: () => ({ userId: authStore?.read()?.userId ?? null, deviceId: thisMac?.link?.authorization?.machineId ?? null }),
      onEvent: (event) => console.info(JSON.stringify(event)),
      pages: () => [...browserTabs.pages(), ...thisMac.browserPages(), ...[...localBrowserReaches].flatMap((reach) => reach.pages())]
        .filter((page) => page && !page.isDestroyed?.() && page.session === session.fromPartition(BROWSER_PARTITION)),
      onSaved: (sites) => sendToPage("browserLogins:saved", { sites }),
      onChange: () => thisMac.emit("changed", thisMac.status()),
    }) ?? null;
    browserLoginPull = logins?.createLoginPull({
      ...browserLoginScope,
      sync: browserLoginSync,
      storeFile: path.join(app.getPath("userData"), "browser-login-pull.json"),
      storage: { WebContentsView, partition: BROWSER_PARTITION },
    }) ?? null;
    if (browserAllowed()) browserLoginSync?.start();
    if (browserAllowed()) browserLoginPull?.start();
    // The page's media query flips with the appearance, but its change event does not fire for themeSource, so say so.
    nativeTheme.on("updated", () => sendToPage("appearance:changed", { dark: nativeTheme.shouldUseDarkColors }));
    if (authStore.read()) thisMac.connect().catch(() => {});
    ensureLocalClis();
    if (authStore.read() && authStore.read().credentialSource !== "api-key") {
      linkWatch.expect({ unlinked: false });
      void linkWatch.check();
    }
    if (authStore.read()) driveUploads.resume();
    try {
      localAuthServer = await startLocalAuthServer({
        userData: app.getPath("userData"), signInKey, authState,
        authEpoch: () => `${authGeneration}:${authAttempt}`,
        authAttempt: () => authAttempt,
      });
    } catch {
      console.warn("Local sign-in control could not start; sign in through the app remains available.");
    }
    quickAsk.setLanguage(settingsPage.getLanguage());
    wireQuickAsk(quickAsk.prepare({ partition: PARTITION }));
    updates.start({ enabled: !LOCAL_BUILD, translate: (text, values) => shellText()(text, values), onReady: (version) => sendToPage("update:ready", { version }), onState: (state) => sendToPage("update:state", state), installMarker: path.join(app.getPath("userData"), "update-install.json") });
    setInterval(() => {
      if (!authStore.read()) return;
      void readNotices().catch(() => {});
      void (windowInBackground() ? listChats(lastListScope) : readShares()).catch(() => {});
    }, BACKGROUND_LIST_MS);
    app.on("activate", showWindow);
  });

  app.on("window-all-closed", () => {});

  app.on("before-quit", (event) => {
    computerHistory.stopProcess();
    quittingApp = true;
    const forUpdate = updates.installing();
    if (forUpdate) updateQuit.arm();
    meetings.beforeQuit(event, () => app.quit(), forUpdate ? { limitMs: UPDATE_QUIT_LIMIT_MS } : undefined);
  });

  app.on("will-quit", releaseForQuit);
  app.on("will-quit", () => globalShortcut.unregisterAll());
  app.on("will-quit", () => fileActivity?.stop());
}

let released = false;
function releaseForQuit() {
  if (released) return;
  released = true;
  warmClaude.closeAll();
  agentBrowsers.closeAll();
  chromeBridge.close();
  reminders?.stop();
  remindersServer?.close();
  permissionsServer?.close();
  resultsServer?.close();
  historyServer?.close();
  pluginServer?.close();
  localAuthServer?.close();
  login.cancel();
  engine.cancel();
  planSignIn.cancelAll();
  streams.stopAll();
  localSync?.stop();
  wechatReader?.stop();
  for (const pending of pendingCloudLifts.values()) pending.cancel({ notify: false });
  for (const pending of pendingLocalStarts.values()) pending.cancel({ notify: false });
  for (const [, run] of activeLocalRuns.allRuns()) { run.stop(); }
  activeLocalRuns.clear();
  cloudRuns.cancelAll();
  dictation.stop();
  void thisMac?.endAllScreens().catch(() => {});
  flushPartitions((partition) => session.fromPartition(partition), [PARTITION, BROWSER_PARTITION]);
}

const updateQuit = updateQuitDeadline({
  installing: () => updates.installing(),
  waitingOnPerson: () => [...appWindows].some((win) => windowCloseGuards.get(win)?.waiting()),
  release: () => {
    releaseForQuit();
    globalShortcut.unregisterAll();
    fileActivity?.stop();
  },
  exit: (code) => app.exit(code),
});

const localGoalRunner = createLocalGoalRunner({
  chat: (chatId) => localChats.listChats(app.getPath("userData")).find((entry) => entry.chatId === chatId) ?? null,
  save: (chatId, goal) => localChats.updateChat(app.getPath("userData"), chatId, { goal }),
  running: (chatId) => activeLocalRuns.has(chatId) || pendingLocalStarts.has(chatId),
  start: (options) => startLocalChat(options),
  report: (chatId, error) => sendToPage("local:error", { chatId, message: error.message, code: error.code ?? null }),
});
handle("local:goal", ({ chatId }) => localGoalRunner.read(chatId));
handle("local:set-goal", ({ chatId, objective }) => localGoalRunner.set(chatId, objective));
handle("local:pause-goal", ({ chatId }) => localGoalRunner.pause(chatId));
handle("local:resume-goal", ({ chatId }) => localGoalRunner.resume(chatId));
handle("local:clear-goal", ({ chatId }) => localGoalRunner.clear(chatId));

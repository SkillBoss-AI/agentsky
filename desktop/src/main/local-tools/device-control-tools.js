"use strict";

const { LOCAL_HARNESS_IDS } = require("../../shared/local-run.cjs");

/** Exact device administration operations. The host relay owns caller identity,
 * delegation and revocation; these callers never grant themselves authority. Both
 * native IPC and this registry use the same injected deviceControls owners. */
const path = require("node:path");
const { isProtectedRoot } = require("./protected-paths");
const reminderTools = require("./reminder-tools");

const string = (description, maxLength = 300, extra = {}) => ({ type: "string", description, maxLength, ...extra });
const boolean = (description) => ({ type: "boolean", description });
const enumeration = (description, values) => ({ description, enum: values });
const strings = (description, extra = {}) => ({ type: "array", description, maxItems: 2000, items: string(description, 4096, extra) });
const id = string("The exact id returned by the corresponding list or status operation.", 300, { minLength: 1 });
const model = { id: string("A speech model id returned by device_dictation_voice.", 100, { minLength: 1 }) };
const key = { key: string("The exact upload key from upload_status.", 4096, { minLength: 1 }) };
const TABLE = "^[0-9a-f]{32}$";

function operation(owner, description, properties = {}, required = [], changes = false, authority = "device_configuration") {
  return {
    owner, authority, plugin: null,
    description: `${description} Uses this Mac's existing device settings and owner-authorized device administration; cannot expand its own delegation.`,
    inputSchema: { type: "object", properties, required, additionalProperties: false },
    change: changes ? async () => description : null,
  };
}

const TOOLS = {
  ...Object.fromEntries(Object.entries({ list_reminders: "listReminders", create_reminder: "createReminder", update_reminder: "updateReminder", delete_reminder: "deleteReminder", test_reminder: "testReminder", snooze_reminder: "snoozeReminder", pause_reminders: "pauseReminders" }).map(([name, owner]) => {
    const entry = reminderTools.TOOLS[name];
    return [`device_${name}`, operation(owner, entry.description, entry.inputSchema.properties, entry.inputSchema.required, name !== "list_reminders")];
  })),
  device_start_dictation: operation("startDictation", "Start a bounded dictation take through the same native capture owner as the UI. Busy UI takes are not replaced. Existing microphone/speech OS permission is required; missing permission returns required_action without prompting. Read the result with device_dictation_result within five minutes after it ends.", {
    id: string("Caller-generated stable take id, reused only for retrying this same take.", 100, { pattern: "^[A-Za-z0-9_-]{1,100}$" }),
    maxSeconds: { type: "integer", minimum: 1, maximum: 900, description: "Maximum capture duration; default 60 seconds." },
  }, ["id"], true, "recording_administration"),
  device_stop_dictation: operation("stopDictation", "Stop only this caller's active dictation and retain its recognized text for device_dictation_result.", { id }, ["id"], true, "recording_administration"),
  device_cancel_dictation: operation("cancelDictation", "Cancel only this caller's dictation and discard its text. Does not stop another caller's or UI take.", { id }, ["id"], true, "recording_administration"),
  device_dictation_result: operation("dictationResult", "Read only this immutable caller/machine/workspace's dictation status/text; bounded to five minutes after completion. Revoking the grant cancels capture and clears text.", { id }, ["id"], false, "recording_administration"),
  device_meeting_status: operation("meetingStatus", "Read this Mac's recording status, retention, follow-up agent and active calls."),
  device_configure_meetings: operation("configureMeetings", "Configure this Mac's existing Meetings recorder. Turning it on does not grant missing macOS microphone or system-audio access; changing retention applies existing pruning.", {
    enabled: boolean("Whether the recorder is enabled."), keep: enumeration("Recording retention: \"transcribed\" deletes each recording once its note is written; \"30d\" keeps recordings 30 days.", ["transcribed", "30d"]),
    agent: enumeration("Local follow-up agent, or null to disable.", [...LOCAL_HARNESS_IDS, null]),
  }, [], true, "recording_administration"),
  device_list_speakers: operation("listSpeakers", "List this Mac's saved speaker identities. Does not return raw biometric vectors.", {}, [], false, "speaker_administration"),
  device_enroll_speaker: operation("enrollSpeaker", "Name an observed voice in an existing call note and optionally merge its saved identity, using the canonical note and speaker store.", {
    id, name: string("Speaker name.", 200, { minLength: 1 }), voiceIndex: { type: "object", properties: { voice: { type: "integer", minimum: 0, maximum: 10000 } }, required: ["voice"], additionalProperties: false },
    noteFile: string("Existing call-note file returned by list_call_notes.", 4096, { minLength: 1 }), mergeFrom: string("Optional saved identity to merge.", 300, { minLength: 1 }),
  }, ["id", "name", "voiceIndex", "noteFile"], true, "speaker_administration"),
  device_forget_speaker: operation("forgetSpeaker", "Forget a saved speaker profile for future recognition. Historical notes, names and recordings remain. Returns the canonical deletion receipt.", { id }, ["id"], true, "speaker_administration"),
  device_configure_wechat: operation("configureWechat", "Configure the dedicated AgentSky WeChat reader's exact chat selection and history window. Enabling confirms the current account/workspace destination under delegated data-sharing authority; Only on this Mac still prevents cloud sends.", {
    enabled: boolean("Enable the dedicated reader."), readAll: boolean("Read all chats except excluded ones."),
    allowlist: strings("Explicit chat table ids.", { pattern: TABLE }), excluded: strings("Excluded chat table ids.", { pattern: TABLE }),
    backfillDays: { type: "integer", minimum: 0, maximum: 3650, description: "Days of history for newly discovered chats." },
  }, [], true, "data_sharing_administration"),
  device_forget_wechat: operation("forgetWechat", "Stop the reader and revoke its saved dedicated WeChat keys through the canonical durable Forget operation.", {}, [], true, "wechat_key_administration"),
  device_import_wechat_keys: operation("importWechatKeys", "Import keys from an explicitly authorized local JSON file; never paste key contents into arguments or results. Does not authorize reading an arbitrary path.", {
    file: string("Normalized absolute path of the owner-authorized local keys JSON file.", 4096, { minLength: 1, pattern: "^/" }),
  }, ["file"], true, "wechat_key_administration"),
  device_locate_wechat: operation("locateWechat", "Inspect the dedicated WeChat reader's local access and account locations; does not grant OS access."),
  device_plugins_status: operation("pluginsStatus", "List this Mac's plugin status and unmet requirements."),
  device_configure_plugin: operation("configurePlugin", "Configure an existing plugin through its canonical switch. A CRM destination must have a verified connection; enabling never supplies missing OS/provider consent.", {
    id: enumeration("Existing plugin id. computer-use is Computer use; browser is the Web browser on this Mac (its browser windows and shared sign-ins).", ["meetings", "wechat", "computer-use", "browser", "computer-history", "apps", "crm"]), enabled: boolean("Enable or disable the plugin."),
    meetingWorkspace: { description: "CRM destination workspace, or null to use its default.", type: ["string", "null"], maxLength: 300 },
  }, ["id"], true, "data_sharing_administration"),
  device_notification_preferences: operation("notificationPreferences", "Read when each kind of notice pops up on this Mac (always, away, never) and whether it makes a sound. These are the account's choices."),
  device_configure_notifications: operation("configureNotifications", "Change when each kind of notice pops up, for this person on every device; macOS notification permission remains separate.", {
    finished: enumeration("When a finished task pops up.", ["never", "away", "always"]), needsYou: enumeration("When a task that needs the person pops up.", ["never", "away", "always"]), shared: enumeration("When a shared chat pops up.", ["never", "away", "always"]), sound: boolean("Whether a notice makes a sound."),
  }, [], true),
  device_dictation_voice: operation("dictationVoice", "Read selected speech engine, microphone, vocabulary, local runtime availability and offered/downloaded models."),
  device_dictation_inputs: operation("dictationInputs", "List the Mac's available audio inputs."),
  device_configure_dictation_voice: operation("configureDictationVoice", "Select the existing speech engine, input device and vocabulary. The owner validates offered models; a missing model falls back through the existing recognition policy.", {
    engine: string("apple or an offered local model id.", 100, { minLength: 1 }), device: string("Audio input id; empty uses the default.", 300), vocabulary: string("Recognition vocabulary, one term per line.", 30000),
  }, [], true),
  device_download_speech_model: operation("downloadSpeechModel", "Download one offered speech model using the existing cancellable model manager. Reports actual download failure.", model, ["id"], true),
  device_cancel_speech_download: operation("cancelSpeechDownload", "Cancel an in-progress speech model download.", model, ["id"], true),
  device_delete_speech_model: operation("deleteSpeechModel", "Remove a downloaded speech model and select Apple's recognizer if it was selected.", model, ["id"], true),
  device_dictation_language: operation("dictationLanguage", "Read dictation's selected language, resolved locale and offered languages."),
  device_configure_dictation_language: operation("configureDictationLanguage", "Select auto or one offered dictation language; does not interrupt a currently active call.", {
    language: string("auto or a language id from device_dictation_language.", 100, { minLength: 1 }),
  }, ["language"], true),
  device_configure_local_sync: operation("configureLocalSync", "Configure native local-session sync through its existing owner. Enabling Terminal/folder uploads or changing destination requires explicitly delegated data-sharing administration. Existing redaction and Only on this Mac stay in force.", {
    workspace: string("Exact workspace to enable/disable; must remain within delegated destinations.", 300), enabled: boolean("Enable sync for workspace."),
    terminal: boolean("Include Terminal sessions."), cloudFolders: boolean("Include configured folders in cloud copies."),
    config: boolean("Keep skills and global instructions up to date in the account; keys are never included."),
    terminalWorkspace: { type: ["string", "null"], maxLength: 300, description: "Destination workspace for Terminal sessions; null uses current workspace." },
    excludedFolders: strings("Normalized absolute folders excluded from sync.", { pattern: "^/" }), excludedChats: strings("Local chat ids excluded from sync."),
    backfillDays: { type: "integer", minimum: 0, maximum: 3650, description: "History window in days." },
  }, [], true, "data_sharing_administration"),
  device_retry_upload: operation("retryUpload", "Retry one failed background workspace upload through the existing queue.", key, ["key"], true),
  device_retry_uploads: operation("retryUploads", "Retry failed background workspace uploads through the existing queue.", {}, [], true),
  device_cancel_upload: operation("cancelUpload", "Cancel one background workspace upload through the existing queue.", key, ["key"], true),
  device_cancel_uploads: operation("cancelUploads", "Cancel this Mac's background workspace uploads through the existing queue.", {}, [], true),
};

// Display/navigation operations target the native owner, not a cloud data API.
Object.assign(TOOLS, {
  device_save_office_draft: operation("saveOfficeDraft", "Save a Word, spreadsheet or presentation draft into an explicitly authorized local folder through the same native draft writer. Defaults to creating a new file. Explicit replaceExisting permits replacing a regular file only within the same delegated writable folder; symlinks are refused.", {
    office: string("Inline base64 Office bytes. For large files upload through the existing files API and use fileId, sizeBytes and sha256 instead.", 100000000),
    fileId: string("Existing file id in the authorized workspace; exclusive with office.", 165, { pattern: "^file_[A-Za-z0-9_-]{1,160}$" }),
    sizeBytes: { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER },
    sha256: string("Exact lowercase SHA-256 of the source file bytes.", 64, { pattern: "^[a-f0-9]{64}$" }),
    kind: enumeration("Office document type.", ["word", "sheet", "slides"]),
    replaceExisting: boolean("Explicitly replace an existing regular file within the delegated writable folder (default false)."),
    filePath: string("Normalized absolute filename inside a delegated folder root.", 4096, { minLength: 1, pattern: "^/" }),
  }, ["kind", "filePath"], true, "device_configuration"),
  device_app_info: operation("appInfo", "Read the installed Mac app version and registered Quick Ask shortcut."),
  device_update_state: operation("updateState", "Read this Mac's app update: the version ready to install, whether a restart is under way, and why the last download or install failed."),
  device_restart_to_update: operation("restartToUpdate", "Install an already downloaded update through the normal restart/draft guard, or retry a download or install that failed. Returns its actual receipt; does not claim a new version is running before restart.", {}, [], true, "application_lifecycle"),
  device_relaunch: operation("relaunch", "Relaunch this Mac app through its normal lifecycle owner, preserving active-job and draft guards.", {}, [], true, "application_lifecycle"),
  device_open_window: operation("openWindow", "Open or focus the actual native AgentSky window for a new, cloud, local or session chat.", {
    view: enumeration("Window target.", ["new", "chat", "local", "session"]), id: string("Chat or session id for non-new targets.", 200, { pattern: "^[a-zA-Z0-9_-]{1,200}$" }),
    prefill: string("Draft for a new window; never sends a message.", 100000), draftKey: string("Existing new-chat draft key.", 100, { pattern: "^new(?::[a-f0-9-]{36})?$" }),
  }, ["view"], true, "native_navigation"),
  device_open_document: operation("openDocument", "Open one document or artifact in the Mac app's right panel, in the reader a person gets, for the chat or page on screen. Keeps the person's focus. Returns once asked of the window.", {
    artifactId: string("Artifact id.", 200, { pattern: "^[a-zA-Z0-9_-]{1,200}$" }), version: { type: "integer", minimum: 1, description: "Artifact version; default the latest." },
    fileId: string("Workspace file id.", 165, { pattern: "^file_[A-Za-z0-9_-]{1,160}$" }), noteFile: string("Existing call-note file returned by list_call_notes.", 4096, { minLength: 1 }),
    name: string("Tab label until the document names itself.", 300),
  }, [], true, "native_navigation"),
  device_open_page: operation("openPage", "Show one page of the Mac app, or a Settings section, as the rail does. Returns once asked of the window.", {
    page: enumeration("Page.", ["new", "agents", "plugins", "skills", "files", "channels", "settings"]),
    section: string("Settings section id; only with page settings.", 40, { pattern: "^[a-z-]{1,40}$" }),
  }, ["page"], true, "native_navigation"),
  device_select_workspace: operation("selectWorkspace", "Switch the workspace the Mac app shows, as the workspace menu does; an empty slug is the person's own. Does not change what the caller may reach. Returns once asked of the window.", {
    slug: string("Workspace slug, or empty for the person's own.", 100, { pattern: "^[a-z0-9-]{0,100}$" }),
  }, ["slug"], true, "native_navigation"),
  device_panel: operation("panel", "Control the right panel of the chat on screen, as its switch, tabs, Expand and drag handle do: open or close it, expand or collapse it, open the New tab, close the tab on screen, the other tabs, those to its right or all of them (the Summary and pinned tabs stay), reopen the tab closed last, pin, unpin or rename the tab on screen, or show another open view beside it in split view. Returns once asked of the window.", {
    action: enumeration("What to do.", ["open", "close", "expand", "collapse", "new_tab", "close_tab", "close_other_tabs", "close_tabs_to_the_right", "close_all_tabs", "reopen_tab", "pin_tab", "unpin_tab", "rename_tab", "split", "close_split"]),
    name: string("New name of the tab on screen; only with rename_tab, and empty gives its own name back.", 80),
    tab: string("Open view to show beside the tab on screen; only with split. A view id (task-story, subagents, browser, terminal) or a Code mode (diffstat, git, pr, files).", 80, { pattern: "^[a-z-]{1,80}$" }),
    place: enumeration("Which of the panel's five places to open.", ["preview", "activity", "code", "screen", "notes"]),
    panelView: string("View id within the selected place; Code uses code, diffstat, git, pr or files. Keeps the current file or pull request.", 200, { minLength: 1 }),
    width: { type: "integer", minimum: 360, maximum: 2000, description: "Panel width in points; the window still keeps the chat's minimum." },
  }, [], true, "native_navigation"),
  device_skip_call: operation("skipCall", "Stop recording a live call. In Bypass, this Mac's permission mode, it stops at once without asking. In Auto and Manual the person is asked on this Mac, naming the app; only Yes stops it, and No or no answer within a minute leaves it recording. Reads `stopped` and, when false, `reason`.", {
    id: string("Call id from device_meeting_status; needed only while several calls are recorded.", 300, { minLength: 1 }),
  }, [], true, "recording_administration"),
  device_open_external: operation("openExternal", "Open a normal HTTPS page in the Mac's browser through its safe external-link owner.", { url: string("HTTPS page URL, without embedded credentials.", 4096) }, ["url"], true, "native_navigation"),
  device_open_settings_page: operation("openSettingsPage", "Open one named AgentSky settings/help page in the browser.", { page: enumeration("Named page.", ["vaults", "channels", "members", "memory", "privacy", "help", "api-keys", "discord"]) }, ["page"], true, "native_navigation"),
  device_open_setup_site: operation("openSetupSite", "Open AgentSky's setup playground page in the actual browser.", {}, [], true, "native_navigation"),
  device_show_browser: operation("showBrowser", "Show the existing lent native browser window by reach id.", { id }, ["id"], true, "native_navigation"),
  device_browser_command: operation("browserCommand", "Navigate back/forward, reload or stop an existing native session-browser tab.", { tabId: id, command: enumeration("Navigation action.", ["back", "forward", "reload", "stop"]) }, ["tabId", "command"], true, "native_navigation"),
  device_close_browser_tab: operation("closeBrowserTab", "Close one existing native session-browser tab through its owner.", { tabId: id }, ["tabId"], true, "native_navigation"),
  device_reload_artifact: operation("reloadArtifact", "Reload the artifact currently shown in the native preview.", {}, [], true, "native_navigation"),
  device_mac_status: operation("macStatus", "Read the Mac link's status and its existing local/cloud reaches without bearer URLs."),
  device_screen_state: operation("screenState", "Read screen-control setting, per-app/site decisions and actual OS permission state."),
  device_apps_state: operation("appsState", "Read Mac app-data access decisions and blocked folder roots."),
  device_permissions_state: operation("permissionsState", "Read current macOS microphone, speech, notification and other reported permissions. Does not grant them."),
  device_setup_state: operation("setupState", "Read native onboarding/files-consent and available local engines."),
  device_default_folder: operation("defaultFolder", "Read the native composer's resolved default local folder."),
  device_repository_receipts: operation("repositoryReceipts", "Read this Mac's existing repository delivery/PR receipt states."),
  device_interface_language: operation("interfaceLanguage", "Read the Mac app's current English or Chinese interface language, including its existing system-language fallback."),
  device_set_interface_language: operation("setInterfaceLanguage", "Save English or Chinese as the signed-in account's interface language, then update this Mac's windows and Quick Ask. A failed or unconfirmed account save keeps the previous local choice; no automatic retry.", { language: enumeration("Interface language.", ["en", "zh"]) }, ["language"], true),
  device_appearance: operation("appearance", "Read this Mac app's selected appearance."),
  device_set_appearance: operation("setAppearance", "Select the Mac app's existing light, dark or system appearance.", { appearance: enumeration("Appearance.", ["system", "light", "dark"]) }, ["appearance"], true),
  device_accent: operation("accent", "Read the Mac app's selected accent."),
  device_set_accent: operation("setAccent", "Select the Mac app's existing named accent through its current owner.", { accent: string("Existing named accent.", 24, { pattern: "^[a-z]{2,24}$" }) }, ["accent"], true),
  device_mac_only_mode: operation("macOnlyMode", "Read whether the Mac is configured to keep work only on this Mac."),
  device_set_mac_only_mode: operation("setMacOnlyMode", "Set Only on this Mac. Turning it off requires delegated cloud/data-sharing authority and never changes that authority itself.", { on: boolean("Keep work only on this Mac.") }, ["on"], true, "data_sharing_administration"),
  device_local_accounts: operation("localAccounts", "List the accounts of a local agent on this Mac, which of them hit a limit, and whether a limit switches accounts automatically. Never returns credentials.", { agent: enumeration("Local agent.", ["claude_code", "codex"]) }, ["agent"]),
  device_set_local_account_mode: operation("setLocalAccountMode", "Choose whether a chat that hits its plan limit moves to another account of this Mac by itself (auto) or asks first (ask).", { mode: enumeration("Switching mode.", ["auto", "ask"]) }, ["mode"], true),
  device_set_chat_local_account: operation("setChatLocalAccount", "Put one local chat on another account of this Mac from its next turn; with resume, continue it there now.", { chatId: string("Local chat id.", 200, { minLength: 1 }), accountId: string("Account id from device_local_accounts.", 40, { minLength: 1 }), resume: boolean("Continue the chat on that account now.") }, ["chatId", "accountId"], true),
  device_add_local_account: operation("addLocalAccount", "Start the agent's own sign-in for another account on this Mac. The person completes it in the browser that opens; the result arrives when they finish.", { agent: enumeration("Local agent.", ["claude_code", "codex"]), label: string("Name for the account.", 60, { minLength: 1 }) }, ["agent", "label"], true),
  device_remove_local_account: operation("removeLocalAccount", "Sign one added account out of this Mac and remove its folder. Shared chat history stays.", { agent: enumeration("Local agent.", ["claude_code", "codex"]), id: string("Account id from device_local_accounts.", 40, { minLength: 1 }) }, ["agent", "id"], true),
  device_cloud_when_needed: operation("cloudWhenNeeded", "Read the existing cloud-when-needed preference."),
  device_set_cloud_when_needed: operation("setCloudWhenNeeded", "Change cloud-when-needed within delegated cloud/data-sharing authority; does not override Only on this Mac.", { on: boolean("Permit the existing cloud fallback policy.") }, ["on"], true, "data_sharing_administration"),
});

function check(value, schema, field) {
  if (schema.enum && !schema.enum.includes(value)) throw new Error(`${field} must be one of the offered values.`);
  const types = Array.isArray(schema.type) ? schema.type : schema.type ? [schema.type] : [];
  const type = value === null ? "null" : Array.isArray(value) ? "array" : typeof value;
  if (types.length && !types.includes(type) && !(types.includes("integer") && Number.isInteger(value))) throw new Error(`${field} has an invalid type.`);
  if (type === "string") {
    if ((schema.minLength && value.length < schema.minLength) || value.length > (schema.maxLength ?? Infinity) || (schema.pattern && !new RegExp(schema.pattern).test(value))) throw new Error(`${field} is invalid.`);
  }
  if (type === "number" && (!Number.isFinite(value) || value < (schema.minimum ?? -Infinity) || value > (schema.maximum ?? Infinity))) throw new Error(`${field} is outside the allowed range.`);
  if (type === "array") {
    if (value.length > (schema.maxItems ?? Infinity)) throw new Error(`${field} has too many entries.`);
    value.forEach((item, index) => check(item, schema.items, `${field}[${index}]`));
  }
  if (type === "object") {
    for (const name of schema.required ?? []) if (!Object.hasOwn(value, name)) throw new Error(`${field}.${name} is required.`);
    for (const name of Object.keys(value)) {
      if (!Object.hasOwn(schema.properties ?? {}, name)) throw new Error(`${field}.${name} is not supported.`);
      check(value[name], schema.properties[name], `${field}.${name}`);
    }
  }
}

function validate(name, args) {
  const entry = TOOLS[name];
  if (!entry) throw new Error(`Unknown device operation: ${name}.`);
  check(args, entry.inputSchema, "arguments");
  if (name === "device_configure_plugin") {
    if (args.meetingWorkspace !== undefined && args.id !== "crm") throw new Error("meetingWorkspace is only for the CRM plugin.");
    if (args.enabled === undefined && args.meetingWorkspace === undefined) throw new Error("enabled or meetingWorkspace is required.");
  }
  if (name === "device_configure_local_sync" && ((args.workspace === undefined) !== (args.enabled === undefined))) throw new Error("workspace and enabled must be given together.");
  if (["device_configure_meetings", "device_configure_wechat", "device_configure_notifications", "device_configure_dictation_voice", "device_configure_local_sync"].includes(name) && !Object.keys(args).length) throw new Error("Provide at least one supported setting.");
  if (name === "device_import_wechat_keys" && (path.normalize(args.file) !== args.file || isProtectedRoot(args.file))) throw new Error("file must be a normalized, permitted absolute path.");
  if (name === "device_save_office_draft") validateBinarySource(args, "office");
  if (name === "device_open_window") {
    if (args.view !== "new" && !args.id) throw new Error("id is required for an existing chat or session.");
    if (args.view !== "new" && (args.prefill !== undefined || args.draftKey !== undefined)) throw new Error("Drafts are only valid for a new window.");
    if (args.prefill !== undefined && args.draftKey !== undefined) throw new Error("Choose a prefill or existing draft key, not both.");
  }
  if (name === "device_open_document" && [args.artifactId, args.fileId, args.noteFile].filter(Boolean).length !== 1) throw new Error("Give exactly one of artifactId, fileId or noteFile.");
  if (name === "device_open_document" && args.version !== undefined && !args.artifactId) throw new Error("version is only for an artifact.");
  if (name === "device_open_page" && args.section !== undefined && args.page !== "settings") throw new Error("section is only for page settings.");
  if (name === "device_panel" && args.action === undefined && args.place === undefined && args.panelView === undefined && args.width === undefined) throw new Error("Give an action, a place, a panelView or a width.");
  if (name === "device_panel" && (args.place !== undefined || args.panelView !== undefined) && ["close", "collapse", "new_tab", "close_tab", "close_other_tabs", "close_tabs_to_the_right", "close_all_tabs", "reopen_tab", "pin_tab", "unpin_tab", "rename_tab", "split", "close_split"].includes(args.action)) throw new Error("A place or view cannot be opened together with a close, collapse or tab action.");
  if (name === "device_panel" && args.action === "split" && !args.tab) throw new Error("Name the open view to show beside the tab on screen.");
  if (name === "device_open_external") {
    let url;
    try { url = new URL(args.url); } catch { throw new Error("url must be an HTTPS page."); }
    if (url.protocol !== "https:" || url.username || url.password) throw new Error("url must be an HTTPS page without embedded credentials.");
  }
  return args;
}

async function run(name, args, host, { isCurrent = () => true, lifetimeCurrent, authorization, pathAllowed, destinationAllowed, folderRoots } = {}) {
  if (ADMINISTRATION_TOOLS[name] && (!TOOLS[name] || ADMINISTRATION_TOOLS[name].afterAcknowledgement)) throw Object.assign(new Error("Use the authenticated machine-owner administration route for this operation."), { code: "required_action" });
  const input = validate(name, args);
  const entry = TOOLS[name];
  const owner = host?.deviceControls?.[entry.owner];
  if (typeof owner !== "function") throw new Error("This device operation is unavailable; update the Mac app or reconnect its host reach.");
  if (!isCurrent()) throw new Error("Device authorization changed; nothing else may run under the old delegation.");
  const result = await owner(input, { isCurrent, ...(lifetimeCurrent ? { lifetimeCurrent } : {}), ...(authorization ? { authorization } : {}), ...(pathAllowed ? { pathAllowed } : {}), ...(destinationAllowed ? { destinationAllowed } : {}), ...(folderRoots ? { folderRoots } : {}) });
  if (!isCurrent()) {
    // A completed owner write is not a retryable cancellation. The enclosing
    // relay sanitizes this bounded receipt against the current owner identity.
    if (result?.committed === true && result.receipt && typeof result.receipt === "object" && !Array.isArray(result.receipt)) return result;
    throw new Error("Device authorization changed while the operation was running; re-read state before retrying.");
  }
  // The local speaker store includes biometric vectors. Device administration
  // exposes names/ids only, even when an injected native owner returns its raw registry.
  if (name === "device_list_speakers") return result.map(({ id, name }) => ({ id, name }));
  return result;
}

// Machine-owner administration has a separate fixed authenticated route. These
// operations never join the ordinary task tool catalogue or enlarge a grant.
const administration = (owner, description, properties = {}, required = [], changes = false) => ({
  ...operation(owner, description, properties, required, changes, "owner_administration"),
  ownerAdministration: true,
});
const ADMINISTRATION_TOOLS = {
  legacy_drafts_list: administration("legacyDraftsList", "List bounded summaries and opaque ids of legacy unsent drafts for the authenticated machine owner. Does not send, adopt or assign ownership automatically.", {
    offset: { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER, description: "Pagination offset; default zero." },
    limit: { type: "integer", minimum: 1, maximum: 100, description: "Page size; default 20." },
    version: string("Optional source version from the previous page.", 64, { pattern: "^[a-f0-9]{64}$" }),
  }),
  legacy_drafts_adopt: administration("legacyDraftsAdopt", "Adopt one explicitly selected legacy draft into this account's unsent drafts. Never sends its content or changes the sidebar/workspace.", {
    id: string("Opaque legacy draft id from legacy_drafts_list.", 64, { pattern: "^[a-f0-9]{64}$" }),
  }, ["id"], true),
  device_configure_app_access: administration("configureAppAccess", "Change an existing Mac app's blocked/unblocked setting. Unblocking does not invent a missing macOS permission.", {
    app: enumeration("Mac app.", ["mail", "notes", "calendar", "reminders", "contacts"]), blocked: boolean("Block or unblock this app's data access."),
  }, ["app", "blocked"], true),
  device_configure_blocked_folder: administration("configureBlockedFolder", "Add or remove a custom blocked folder. Built-in protected stores remain protected.", {
    path: string("Normalized absolute folder path.", 4096, { minLength: 1, pattern: "^/" }), blocked: boolean("Add the custom block, or remove it."),
  }, ["path", "blocked"], true),
  device_configure_screen_reach: administration("configureScreenReach", "Enable or disable the existing screen-control setting. This does not supply missing OS grants.", { allowed: boolean("Allow screen control within its separately granted scope.") }, ["allowed"], true),
  device_forget_screen_app: administration("forgetScreenApp", "Remove the remembered screen-app decision and end current reaches using that app.", { bundleId: string("Exact app bundle id from device_screen_state.", 300, { minLength: 1, pattern: "^[A-Za-z0-9][A-Za-z0-9._-]*$" }) }, ["bundleId"], true),
  device_forget_chrome_site: administration("forgetChromeSite", "Remove the remembered Chrome-site decision, end current reaches using that origin and wait for their downloads to settle.", { origin: string("Exact HTTP or HTTPS origin from device_screen_state.", 2048, { minLength: 1 }) }, ["origin"], true),
  device_configure_setup_files: administration("configureSetupFiles", "Set the existing local setup Files consent. It does not enlarge a delegated task's folder authority.", { allow: boolean("Allow local setup discovery to inspect files.") }, ["allow"], true),
  device_setup_state: { ...TOOLS.device_setup_state, ownerAdministration: true },
  device_prepare_local_agents: administration("prepareLocalAgents", "Prepare this Mac's default local agent CLIs. Returns current preparation status immediately; read device_setup_state for completion. Installed binaries and model access have separate status.", {}, [], true),
  device_auth_state: administration("authState", "Read native sign-in state without credentials or secret login material."),
  device_cancel_sign_in: administration("cancelSignIn", "Cancel the native pending sign-in attempt without supplying a new identity.", {}, [], true),
  device_sign_out: { ...administration("signOut", "Admit native sign-out, then execute only after the response has been acknowledged. Admission is not completed sign-out.", {}, [], true), afterAcknowledgement: true },
  device_available_plans: administration("availablePlans", "List the providers this Mac can sign in to locally, without starting sign-in or returning credentials."),
  device_cancel_plan_sign_in: administration("cancelPlanSignIn", "Cancel an existing local subscription sign-in attempt.", { provider: enumeration("Subscription provider.", ["anthropic", "openai"]) }, ["provider"], true),
  device_capture_arena_chart: administration("captureArenaChart", "Export the complete Result for target {kind:'thread-result',threadId} in the checked operation workspace, or capture an explicit native window rectangle. These modes are exclusive. Target export opens a normal app window; failed reads and unrevealed blind Results refuse capture, while running and authorized unknown facts remain faithful snapshots.", {
    rect: { type: "object", properties: { x: { type: "integer", minimum: 0 }, y: { type: "integer", minimum: 0 }, width: { type: "integer", minimum: 1 }, height: { type: "integer", minimum: 1 } }, required: ["x", "y", "width", "height"], additionalProperties: false },
    target: { type: "object", properties: { kind: { type: "string", enum: ["thread-result"] }, threadId: string("Exact comparison thread id, authorized in the operation workspace.", 200, { minLength: 1, pattern: "^[a-zA-Z0-9_-]{1,200}$" }) }, required: ["kind", "threadId"], additionalProperties: false },
    filePath: string("Save directly inside an authorized writable folder, returning bytes and SHA-256 instead of an inline image. Use for large charts.", 4096, { minLength: 1, pattern: "^/" }),
    replaceExisting: boolean("Explicit replacement when filePath is supplied; default false."),
  }, [], true),
  device_save_arena_chart: administration("saveArenaChart", "Save a supplied PNG chart through the native export owner. Creates a new file unless replacement is explicitly requested within an authorized writable folder.", {
    dataUrl: string("PNG data URL produced by chart capture.", 100000000, { pattern: "^data:image/png;base64,[A-Za-z0-9+/]*={0,2}$" }),
    fileId: string("Existing PNG file in the authorized workspace; exclusive with dataUrl. Upload large files with the existing files API.", 165, { pattern: "^file_[A-Za-z0-9_-]{1,160}$" }),
    sizeBytes: { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER },
    sha256: string("Exact lowercase SHA-256 of the PNG bytes.", 64, { pattern: "^[a-f0-9]{64}$" }),
    filePath: string("Normalized absolute filename within an authorized writable folder.", 4096, { minLength: 1, pattern: "^/" }),
    replaceExisting: boolean("Explicitly replace an existing regular file; default false."),
  }, ["filePath"], true),
  device_configure_local_sync: { ...TOOLS.device_configure_local_sync, ownerAdministration: true },
  device_relaunch: { ...TOOLS.device_relaunch, ownerAdministration: true, afterAcknowledgement: true },
  device_restart_to_update: { ...TOOLS.device_restart_to_update, ownerAdministration: true, afterAcknowledgement: true },
};

ADMINISTRATION_TOOLS.device_capture_arena_chart.inputSchema.oneOf = [{ required: ["rect"] }, { required: ["target"] }];

function validateBinarySource(args, inline) {
  if (args.fileId !== undefined) {
    if (args[inline] !== undefined) throw new Error(`Choose ${inline} or fileId, not both.`);
    require("../transfer-authorization").fileSourceFields(args);
  } else if (args[inline] === undefined || args.sizeBytes !== undefined || args.sha256 !== undefined) throw new Error(`Provide ${inline} or fileId with sizeBytes and sha256.`);
}

function validateAdministration(name, args) {
  const entry = ADMINISTRATION_TOOLS[name];
  if (!entry) throw new Error(`Unknown owner administration operation: ${name}.`);
  if (TOOLS[name]) return validate(name, args);
  check(args, entry.inputSchema, "arguments");
  if (name === "device_forget_chrome_site") {
    let origin;
    try { origin = new URL(args.origin); } catch { throw new Error("origin must be an exact HTTP or HTTPS origin."); }
    if (!["http:", "https:"].includes(origin.protocol) || origin.origin !== args.origin || origin.username || origin.password) throw new Error("origin must be an exact HTTP or HTTPS origin.");
  }
  for (const field of ["path", "filePath"]) if (Object.hasOwn(args, field) && (path.normalize(args[field]) !== args[field] || args[field].includes("\0"))) throw new Error(`${field} must be a normalized absolute path.`);
  if (name === "device_save_arena_chart") {
    validateBinarySource(args, "dataUrl");
    if (args.dataUrl !== undefined && !Buffer.from(args.dataUrl.slice("data:image/png;base64,".length), "base64").subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) throw new Error("dataUrl must contain PNG bytes.");
  }
  if (name === "device_capture_arena_chart") {
    if ((args.rect === undefined) === (args.target === undefined)) throw new Error("Choose a rectangle or a thread Result target.");
    if (args.replaceExisting !== undefined && args.filePath === undefined) throw new Error("replaceExisting requires filePath.");
  }
  return args;
}

async function runAdministration(name, args, host, options = {}) {
  if (options.ownerAdministration !== true || typeof options.isCurrent !== "function" || !options.isCurrent()) throw Object.assign(new Error("Authenticated machine-owner administration is required."), { code: "required_action" });
  const input = validateAdministration(name, args);
  const entry = ADMINISTRATION_TOOLS[name];
  if (entry.afterAcknowledgement) throw Object.assign(new Error("Admit this lifecycle operation through its acknowledgement-bound handler before running it."), { code: "acknowledgement_required" });
  const owner = host?.deviceControls?.[entry.owner];
  if (typeof owner !== "function") throw new Error("This owner administration operation is unavailable on the Mac.");
  const result = await owner(input, options);
  if (!options.isCurrent() && !(result?.committed === true && result.receipt && typeof result.receipt === "object" && !Array.isArray(result.receipt))) throw Object.assign(new Error("Machine-owner administration changed while the operation was running."), { code: "required_action" });
  return result;
}

/** Additional authority follows actual effects, regardless of which native
 * entry point reaches the shared owner. A plugin shortcut cannot bypass the
 * recorder/screen authority needed by its dedicated control. */
function requiredAuthorities(name, args) {
  if (name !== "device_configure_plugin" || args.enabled !== true) return [];
  if (args.id === "meetings") return ["recording_administration"];
  if (args.id === "computer-use") return ["screen_administration"];
  if (args.id === "computer-history") return ["recording_administration"];
  return [];
}
const AUTHORITIES = [...new Set([...Object.values(TOOLS).map((entry) => entry.authority), "screen_administration", "local_services_export"])];

module.exports = { TOOLS, AUTHORITIES, requiredAuthorities, validate, run, ADMINISTRATION_TOOLS, validateAdministration, runAdministration };

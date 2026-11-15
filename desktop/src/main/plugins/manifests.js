"use strict";

const BRAND = require("../../../brand");

/// The Mac app's plugins, each declared as data: what it is, its one switch,
/// and every requirement with its kind, the way an agenticCRM plugin declares
/// its `connectors`: Meetings, WeChat, Computer use, Computer history and Mac
/// apps; the Web browser's Mac half is a part (`PARTS`), not a plugin of its
/// own. Everything else the app does — chat apps,
/// session sync, dictation — is a built-in capability with no switch of its
/// own; it is still declared here (`BUILT_IN`, `toggle: null`) so the Mac's
/// Plugins page lists what it needs the same way, and `opens` names where it is
/// set up. Built-ins are the Mac's alone: the platform does not list them as
/// `mac:` plugins, and agentsky.dev shows them nowhere.
///
/// One description per plugin, shown word for word by the Mac's Plugins page
/// and by agentsky.dev/plugins (whose copy is generated from this file), and
/// translated through the site's one dictionary: `blurb` is the line on a card,
/// six words at most, and the description the platform's pre-installed catalog
/// gives a Mac plugin it lists (`preinstalled-plugins.ts`, held equal by a
/// test); `tagline` is the line under its name on its page and the page's
/// search description; `summary` says what it does; each requirement's
/// `label` and `detail` say what it needs; `faq` answers the questions people
/// search for. `search` is only the web page's title and keywords. The words
/// say "your Mac", true on the Mac and on the web alike.
///
/// Every plugin is on by default. Nothing here grants a permission: local
/// permissions are macOS's, held and asked for by the app; third-party
/// permissions are AgentSky connectors, connected once on agentsky.dev. A
/// manifest only names which of them the plugin uses.
///
/// Requirement kinds the status resolver (`status.js`) understands:
///   local                a macOS grant (`permission`) or something built in
///   connector            the person's AgentSky connection to `app`
///   capability           any of several sources (`any`: gateway endpoint | connector)
///   workspace-connector  a service the workspace installed (`connector` kind)
///   check                a fact the plugin itself reports (`probe` → true/false)
///   platform             provided by AgentSky itself, set up where `opens` points
///
/// `toggle.workspace` is the workspace rule (or rules, all of them) that turns
/// the plugin off for every member. `toggle.fallback` is the setting an unset
/// switch reads, for a plugin whose switch was once another's.
///
/// `apps` on a requirement lists the connector slugs it stands for, so the page
/// can show their marks; a `connector` requirement stands for its own `app`.
///
/// Each plugin is also a Claude Code plugin: `id` is
/// its kebab-case plugin name, `version` a semver string, `description` its
/// `tagline` and `author` AgentSky, so `claudePluginJson` returns exactly its
/// `.claude-plugin/plugin.json`. `connectors` is derived from `requires`, not
/// declared again: each AgentSky connector app the plugin uses, with whether
/// its requirement is required. Apps under one `requirement` are alternatives
/// (any connected calendar will do). A Mac plugin has no `.mcp.json` servers of
/// its own; its connectors are the person's AgentSky connections.

const CONNECTORS_PAGE = "/connectors";
const AUTHOR = Object.freeze({ name: "AgentSky" });

const meetings = Object.freeze({
  id: "meetings",
  version: "1.0.0",
  blurb: "Notes for every call",
  name: "Meetings",
  icon: "lucide-video",
  category: "Meetings & calls",
  tagline: "AI meeting notes for every call you take on your Mac, from WeChat and Zoom to Lark and Teams: transcribed on your Mac, named from your calendar.",
  summary: "Meetings notices a call in WeChat, Tencent Meeting, Zoom, Lark, Feishu, Teams, Chrome or Safari, records both sides and transcribes it on your Mac. Each call becomes one note with a summary and action items, named from your Google or Outlook calendar or your Mac's own Calendar (where a Lark calendar can be synced) and shared with your workspace as a document, where the workspace's other plugins can pick it up. For meetings you take elsewhere, a recorder can join Zoom, Meet and Teams as “AgentSky Notetaker”. In Zoom it also records the call window, what you share and what you do in it, kept closed at the end of the note; in Lark and Feishu it records the meeting window, not yet what you share. Each recording is deleted from your Mac once its call is transcribed, unless you keep recordings for 30 days; notes are kept. The menu bar shows ● Notes while a call is recorded.",
  search: Object.freeze({ title: "AI Meeting Notes for WeChat, Zoom and Lark Calls on Mac", keywords: Object.freeze(["AI meeting notes Mac", "WeChat call notes", "WeChat call transcription", "Zoom meeting notes AI", "Lark meeting minutes", "Tencent Meeting transcription", "AI notetaker"]) }),
  faq: Object.freeze([
    Object.freeze({ q: "Can AgentSky take notes on WeChat calls?",
      a: "Yes. With Meetings on, AgentSky Mac notices a WeChat voice or video call, records both sides and transcribes it on your Mac. A WeChat call has no calendar entry, so WeChat's own call record names who it was with." }),
    Object.freeze({ q: "Which meeting apps does it work with?",
      a: "Calls in WeChat, Tencent Meeting, Zoom, Lark, Feishu and Microsoft Teams, and web meetings such as Google Meet in Chrome or Safari. For meetings you are not at your Mac for, a recorder joins Zoom, Meet and Teams." }),
    Object.freeze({ q: "Is the transcription done on my Mac?",
      a: "Yes. Speech becomes text on your Mac, with Apple's recogniser or, once you download it in Settings › This Mac › Voice, the SenseVoice model, which tells Chinese, English, Cantonese, Japanese and Korean apart on its own. The summary and action items are written by an online model. Recordings stay on your Mac and are deleted once the call is transcribed, unless you keep them for 30 days." }),
    Object.freeze({ q: "Does a bot join my meetings?",
      a: "Not for calls recorded on your Mac. Only the optional recorder joins a meeting, and only once you turn on Auto-join meetings or your workspace CRM books one. It appears as “AgentSky Notetaker”, visible to everyone in the call, says in the meeting chat that the meeting is being recorded, and records video, audio and a transcript." }),
    Object.freeze({ q: "What do I need?",
      a: "AgentSky Mac on macOS 14.2 or later, a Google or Outlook calendar connected on agentsky.dev or a calendar in the Mac's Calendar app, and the microphone and system audio permissions macOS asks for on your first call." }),
  ]),
  /// Settings key the app switch reads; the workspace switch is an existing
  /// workspace rule that blocks the calendar connector for every member.
  /// The skill an agent applies to a finished meeting (skills/meeting-notes), and the follow-up that runs it, which
  /// agentsky.dev keeps as a routine of the person's, paused until they switch it on.
  skills: Object.freeze([Object.freeze({ id: "meeting-notes", name: "Meeting notes" })]),
  routines: Object.freeze([Object.freeze({ id: "follow-up", name: "Meeting follow-up",
    prompt: "A meeting I took has finished and its note is in this workspace's documents. Apply the meeting-notes skill: review the newest meeting note, keep its action checklist up to date, and follow through on clear actions assigned to me that I have already authorized. Do not send external messages or make commitments for me. Report outcomes and blockers here." })]),
  toggle: Object.freeze({ setting: "meetingNotes", workspace: Object.freeze([
    Object.freeze({ point: "tool.call", action: "block", match: Object.freeze({ connector_app: "google_calendar" }) }),
    Object.freeze({ point: "tool.call", action: "block", match: Object.freeze({ connector_app: "microsoft_outlook_calendar" }) }),
  ]) }),
  requires: Object.freeze([
    Object.freeze({ id: "call-detection", kind: "local", required: true, label: "Notice calls on your Mac",
      detail: "Notices calls in WeChat, Lark, Feishu, Tencent Meeting, Zoom, Teams, Chrome and Safari. No permission needed." }),
    Object.freeze({ id: "system-audio", kind: "local", permission: "systemAudio", required: false, label: "Hear the other side",
      detail: "macOS asks on your first call; needs macOS 14.2 or later. Without it, notes have only your side." }),
    Object.freeze({ id: "microphone", kind: "local", permission: "microphone", required: false, label: "Hear your side",
      detail: "Your microphone, the same one dictation uses." }),
    Object.freeze({ id: "shared-screen", kind: "local", permission: "screen", required: false, label: "Record what you share",
      detail: "Records the Zoom call window, and while you share your screen, exactly what you share. Nothing else on screen is recorded." }),
    Object.freeze({ id: "shared-actions", kind: "local", permission: "accessibility", required: false, label: "Note what you do while sharing",
      detail: "Clicks, edits, saves and window changes inside what you share, with the file each was in. Kept in the note, closed by default." }),
    Object.freeze({ id: "calendar", kind: "capability", required: true, label: "Calendar",
      detail: "Names each meeting and who was invited, from Google Calendar or Outlook, whichever you connected.",
      connect: CONNECTORS_PAGE, missingNote: "no calendar is connected on agentsky.dev",
      any: Object.freeze([Object.freeze({ kind: "connector", app: "google_calendar", note: "Google Calendar" }), Object.freeze({ kind: "connector", app: "microsoft_outlook_calendar", note: "Outlook Calendar" })]) }),
    Object.freeze({ id: "recorder", kind: "capability", required: false, label: "Auto-join meetings", apps: Object.freeze([]),
      detail: "Joins the Zoom, Meet and Teams meetings on your calendar that your Mac isn't recording, as “AgentSky Notetaker”, and records video, audio and a transcript. Turn it on below. A workspace CRM can also book one for meetings with outsiders.",
      missingNote: "no recorder is available to this workspace",
      any: Object.freeze([Object.freeze({ kind: "gateway", endpoint: "recall/bot-create", note: "provided by AgentSky" }), Object.freeze({ kind: "connector", app: "recall", note: "your own recorder connection" })]) }),
  ]),
});

const wechat = Object.freeze({
  id: "wechat",
  version: "1.0.0",
  blurb: "Your agents read your WeChat chats",
  name: "WeChat",
  icon: "lucide-messages-square",
  category: "Messages",
  tagline: "Let your AI agents read the WeChat chats you choose, from WeChat on your Mac. Uses your Mac permissions; agents can't send messages.",
  summary: "Reads WeChat on your Mac, so an agent can catch up on a chat, find what was agreed or prepare a reply for you to send. Once it is on, every chat can be read except the ones you turn off and official accounts. An agent sees the list of chats; verified owner reads use your Mac defaults unless explicitly limited. Agents can't send WeChat messages. History starts 30 days back. A plugin of your workspace that reads new messages, such as its own CRM, gets them as they arrive.",
  search: Object.freeze({ title: "WeChat AI Agent for Mac: Read Chats with Your OK", keywords: Object.freeze(["WeChat AI agent", "AI read WeChat messages", "WeChat AI assistant Mac", "WeChat chat summary AI", "微信 AI 助手", "AI 读微信聊天记录"]) }),
  faq: Object.freeze([
    Object.freeze({ q: "Can an AI agent read my WeChat?",
      a: "Yes, with AgentSky Mac and its WeChat plugin. It reads WeChat on your Mac, so an agent can catch up on a chat or find what was agreed. You choose the chats: all of them, minus the ones you turn off, with official accounts skipped. Verified owner reads use your Mac defaults; explicit limits still apply." }),
    Object.freeze({ q: "Can the agent send WeChat messages for me?",
      a: "No. The plugin only reads: an authorized agent can list your chats and read one chat’s messages. It has no way to send." }),
    Object.freeze({ q: "Is my WeChat uploaded?",
      a: "WeChat stays on your Mac. Messages leave it only through an authorized read, which hands that chat's messages to the agent, and as new messages sent to a plugin your workspace installed to receive them, such as its own CRM. Login codes from official accounts and anything that looks like a password are removed first." }),
    Object.freeze({ q: "What do I need?",
      a: "WeChat signed in on your Mac, Full Disk Access for AgentSky (macOS asks the first time), and the keys file made for your Mac, imported once in the plugin's settings, because WeChat encrypts its chats." }),
    Object.freeze({ q: "Can it take notes on WeChat calls?",
      a: "That is the Meetings plugin: it records and transcribes WeChat voice and video calls on your Mac." }),
  ]),
  toggle: Object.freeze({ setting: "wechat.enabled" }),
  requires: Object.freeze([
    Object.freeze({ id: "wechat-accounts", kind: "check", probe: "wechat.accounts", required: true, label: "WeChat on your Mac",
      detail: "WeChat signed in on your Mac, and its keys file imported once. macOS asks for Full Disk Access the first time." }),
    Object.freeze({ id: "wechat-allowlist", kind: "check", probe: "wechat.allowlist", required: true, label: "Chats to read",
      detail: "Every chat once it is on. Turn off any to leave out; official accounts are skipped." }),
  ]),
});

const computerUse = Object.freeze({
  id: "computer-use",
  version: "1.0.0",
  blurb: "Agents see and click on your Mac",
  name: "Computer use",
  icon: "lucide-monitor",
  category: "This Mac",
  tagline: "Let AI agents use the apps on your Mac in the background, without taking your pointer. Uses your account’s Mac permissions; Esc stops them.",
  summary: `Every new chat can use your Mac's apps when its task needs them, in ${BRAND.productName} Mac and in the Claude Code and Codex chats it runs on your Mac. Agents read an app's window through macOS Accessibility and a screenshot, so they can read a page in Chrome or a thread in Slack, then click, type and scroll in the background without moving your pointer. Verified owner requests use your Mac defaults unless explicitly limited; a bar shows while an agent works, and Esc stops it.`,
  search: Object.freeze({ title: "AI Computer Use on Mac: Agents Use Your Apps and Browser", keywords: Object.freeze(["AI computer use Mac", "computer use agent", "AI agent control Mac apps", "Claude Code computer use Mac", "Codex computer use", "AI browser agent Chrome"]) }),
  faq: Object.freeze([
    Object.freeze({ q: "Can an AI agent use my Mac?",
      a: "Yes. With Computer use on, as it is by default, an agent in AgentSky Mac can open, read and operate the apps and browser on your Mac when its task needs them. Your own agents use your Mac defaults unless explicitly limited; Esc stops them at any moment." }),
    Object.freeze({ q: "Does computer use take over my mouse and keyboard?",
      a: "No. Agents click, type and scroll inside an app's window in the background, without moving your pointer or typing over you; an app that is not running opens behind your windows. The chat and the menu bar show when an agent works." }),
    Object.freeze({ q: "Can it read web pages in Chrome or messages in Slack?",
      a: "Yes. It reads an app's window through macOS Accessibility and a screenshot, which covers Chrome, Safari, Slack and most other apps, with no browser extension." }),
    Object.freeze({ q: "Does it work with Claude Code and Codex?",
      a: "Yes. When AgentSky Mac runs Claude Code or Codex on your Mac, each turn gets the same tools through a local MCP server named agentsky-mac, so those chats can use your apps too." }),
    Object.freeze({ q: "What permissions does it need?",
      a: "Screen Recording, so agents can see app windows, and Accessibility, so they can click and type. macOS asks for each once; turn the plugin off in Plugins at any time." }),
  ]),
  toggle: Object.freeze({ setting: "screenReach" }),
  requires: Object.freeze([
    Object.freeze({ id: "screen-recording", kind: "local", permission: "screen", required: true, label: "Screen Recording",
      detail: "Agents see app windows. A bar shows while an agent is working; Esc stops it." }),
    Object.freeze({ id: "accessibility", kind: "local", permission: "accessibility", required: true, label: "Accessibility",
      detail: "Agents click, type and press keys." }),
  ]),
});

/// The Mac half of the Web browser (`plugin:browser-use`): the app's own browser windows for the chats this Mac runs, the
/// Chrome extension, and the sign-ins made in them, shared with the workspace's cloud agents. It is not a plugin of its
/// own: the platform lists it as the Web browser's "On this Mac" part (`partOf`, `part`), and this Mac keeps its switch.
/// That switch was computer use's until it had its own, so an unset switch reads computer use's (`fallback`).
const browser = Object.freeze({
  id: "browser",
  version: "1.0.0",
  blurb: "The Web browser on your Mac",
  name: "Web browser on this Mac",
  part: "On this Mac",
  partOf: "plugin:browser-use",
  icon: "lucide-globe",
  category: "This Mac",
  tagline: `${BRAND.productName}'s browser windows on your Mac for the Claude Code and Codex chats it runs, and sign-ins your cloud agents can use too.`,
  summary: `Claude Code and Codex chats that ${BRAND.productName} Mac runs on your Mac get a browser of their own, an ${BRAND.productName} browser window that opens on the agent's first call. Sites you sign in to in ${BRAND.productName}'s browser windows are signed in for the workspace's cloud agents too, and you can bring your Chrome sign-ins over once. Turned off, local chats get no browser and sign-ins stop syncing; computer use is its own plugin.`,
  toggle: Object.freeze({ setting: "browserReach", fallback: "screenReach" }),
  requires: Object.freeze([
    Object.freeze({ id: "browser-logins", kind: "check", probe: "browser.logins", required: false, label: "Browser sign-ins",
      detail: "Sites you sign in to in AgentSky's browser windows are signed in for the workspace's cloud agents too." }),
  ]),
});

/// Computer History: what the person did on this Mac, kept on it as a timeline with summaries. Its switch is the one
/// in Settings › Computer history (the history's own setting, read into `computerHistory.enabled`), so turning it on
/// here asks for the same consent. `cloudTools` are the platform tools that read the timeline it uploads: the
/// workspace's switch of `mac:computer-history` gates them.
const computerHistory = Object.freeze({
  id: "computer-history",
  version: "1.0.0",
  blurb: "Agents recall what you worked on",
  name: "Computer history",
  icon: "lucide-history",
  category: "This Mac",
  tagline: "A private timeline of the apps, documents and sites you work in on your Mac, so your agents can answer “where did I leave off?”",
  summary: "Records which apps, documents and websites you use on your Mac and summarizes them as you go. A chat on your Mac reads it only after you allow that chat; agents can pause recording, but never turn it on or widen what it records. Your cloud agents read the timeline and its digests while your workspace has the plugin on. Raw keystrokes are never returned. Choose what it records in Settings › Computer history.",
  search: Object.freeze({ title: "Computer History for Mac: AI Agents That Remember Your Work", keywords: Object.freeze(["AI work timeline Mac", "where did I leave off", "AI activity history Mac", "AI agent memory of my work", "work digest AI"]) }),
  faq: Object.freeze([
    Object.freeze({ q: "What does Computer history record?",
      a: "Which apps, documents and websites you use on your Mac, summarized as you go. You choose the apps and sites in Settings › Computer history, and you can pause it at any moment." }),
    Object.freeze({ q: "Can any agent read it?",
      a: "A chat on your Mac reads it only after you allow that chat, and you can withdraw that. Your cloud agents read the timeline and digests uploaded from your Mac while your workspace has the plugin on." }),
    Object.freeze({ q: "Can an agent turn it on?",
      a: "No. Agents can pause and resume recording within what you chose; only you turn it on, widen it or clear it." }),
  ]),
  toggle: Object.freeze({ setting: "computerHistory.enabled" }),
  opens: Object.freeze({ page: "settings", payload: Object.freeze({ section: "computer-history" }) }),
  cloudTools: Object.freeze([
    Object.freeze({ tool: "read_timeline_day", name: "Timeline by day" }),
    Object.freeze({ tool: "read_work_digest", name: "Work digest" }),
    Object.freeze({ tool: "read_timeline_pause", name: "Recording state" }),
    Object.freeze({ tool: "pause_timeline", name: "Pause recording" }),
    Object.freeze({ tool: "resume_timeline", name: "Resume recording" }),
  ]),
  requires: Object.freeze([
    Object.freeze({ id: "accessibility", kind: "local", permission: "accessibility", required: true, label: "Accessibility",
      detail: "Tells which app, window and document you are in. macOS asks once." }),
  ]),
});

/// The Mac's own apps an agent may read and add to (`local-tools/app-tools.js`), and the break reminders this Mac
/// shows. Each app is one requirement, with the macOS permission it uses; access to each is also allowed or blocked
/// app by app in Settings › This Mac.
const apps = Object.freeze({
  id: "apps",
  version: "1.0.0",
  blurb: "Mail, Calendar, Contacts, Notes and Reminders",
  name: "Mac apps",
  icon: "lucide-app-window",
  category: "This Mac",
  tagline: "Let your agents read and add to Mail, Calendar, Contacts, Notes and Reminders on your Mac. Mail is drafts only: agents never send.",
  summary: "Agents can list, search and read your inbox, calendar, contacts, notes and reminders on your Mac, save a draft email, and add a calendar event, a note or a reminder. Each app asks you once before its first read, unless your own agent uses your Mac defaults; every addition shows you its content first. Mail is never sent. Agents can also keep break reminders on this Mac, such as drinking water or resting your eyes. Block any app in Settings › This Mac.",
  search: Object.freeze({ title: "AI Agent for Apple Mail, Calendar and Notes on Mac", keywords: Object.freeze(["AI agent Apple Mail", "AI read Mac calendar", "AI assistant Apple Notes", "AI agent Mac reminders", "Claude Code Apple Mail"]) }),
  faq: Object.freeze([
    Object.freeze({ q: "Can an agent send email from my Mac?",
      a: "No. It can read your inbox and save a draft in Mail; you send it yourself." }),
    Object.freeze({ q: "Which apps does it cover?",
      a: `Mail, Calendar, Contacts, Notes and Reminders on your Mac, plus ${BRAND.productName}'s own break reminders.` }),
    Object.freeze({ q: "What permissions does it need?",
      a: "macOS asks once per app: Automation for Mail and Notes, and Calendars, Reminders and Contacts for those apps." }),
  ]),
  toggle: Object.freeze({ setting: "macApps.enabled" }),
  opens: Object.freeze({ page: "settings", payload: Object.freeze({ section: "mac" }) }),
  requires: Object.freeze([
    Object.freeze({ id: "mail", kind: "local", permission: "automation", required: false, label: "Mail",
      detail: `Reads your inbox and saves drafts; never sends. macOS asks once to let ${BRAND.productName} control Mail.` }),
    Object.freeze({ id: "calendar", kind: "local", permission: "calendars", required: false, label: "Calendar",
      detail: "Reads and adds events. macOS asks once for your calendars." }),
    Object.freeze({ id: "contacts", kind: "local", permission: "contacts", required: false, label: "Contacts",
      detail: "Reads contacts only. macOS asks once for your contacts." }),
    Object.freeze({ id: "notes", kind: "local", permission: "automation", required: false, label: "Notes",
      detail: `Reads and adds notes. macOS asks once to let ${BRAND.productName} control Notes.` }),
    Object.freeze({ id: "reminders", kind: "local", permission: "reminders", required: false, label: "Reminders",
      detail: "Reads your open reminders and adds new ones. macOS asks once for your reminders." }),
    Object.freeze({ id: "break-reminders", kind: "local", required: false, label: "Break reminders",
      detail: `${BRAND.productName}'s own repeating notifications on this Mac, such as drinking water or resting your eyes. No permission needed.` }),
  ]),
});

const chatApps = Object.freeze({
  id: "chat-apps",
  version: "1.0.0",
  name: "Chat apps",
  icon: "lucide-send",
  category: "Messages",
  tagline: "Message your agents from iMessage, Slack, Lark and more.",
  summary: "Talk to your agents from the chat apps you already use. Each app is connected once under Plugins › Chat apps; the replies come back in the same chat.",
  toggle: null,
  opens: Object.freeze({ page: "plugins", payload: Object.freeze({ use: "message" }) }),
  requires: Object.freeze([
    Object.freeze({ id: "channel-service", kind: "platform", required: true, label: "AgentSky's chat connections",
      detail: "iMessage, Telegram, Slack, Lark, Discord and WhatsApp connect through AgentSky's own bots, or your own app's credentials; nothing is installed on this Mac.",
      apps: Object.freeze(["slack", "lark", "telegram", "discord", "whatsapp"]) }),
  ]),
});

const localAgents = Object.freeze({
  id: "local-agents",
  version: "1.0.0",
  name: "Claude Code & Codex",
  icon: "lucide-laptop",
  category: "This Mac",
  tagline: "Your own Claude Code and Codex, synced to the workspace for free.",
  summary: "Runs Claude Code and Codex on this Mac on your own plan, and copies every session they record — from this app or from Terminal — to your workspace as it happens. Its one switch is Sync in Settings › This Mac.",
  toggle: null,
  opens: Object.freeze({ page: "settings", payload: Object.freeze({ section: "sync" }) }),
  requires: Object.freeze([
    Object.freeze({ id: "local-installs", kind: "check", probe: "local.agents", required: true, label: "Claude Code or Codex on this Mac",
      detail: "Found from their folders in your home directory (~/.claude, ~/.codex); signed in with your own plan." }),
  ]),
});

const dictation = Object.freeze({
  id: "dictation",
  version: "1.0.0",
  name: "Dictation",
  icon: "lucide-mic",
  category: "This Mac",
  tagline: "Speak instead of typing, recognised on this Mac.",
  summary: "The composer's microphone button turns speech into text with Apple's recogniser or a speech model downloaded to this Mac. Language and model are in Settings › This Mac › Voice.",
  toggle: null,
  opens: Object.freeze({ page: "settings", payload: Object.freeze({ section: "voice" }) }),
  requires: Object.freeze([
    Object.freeze({ id: "microphone", kind: "local", permission: "microphone", required: true, label: "Microphone",
      detail: "Asked for by macOS the first time you dictate." }),
    Object.freeze({ id: "speech", kind: "local", permission: "speech", required: false, label: "Speech Recognition",
      detail: "Apple's recogniser; a downloaded speech model works without it." }),
  ]),
});

/// The workspace's own CRM. Not in the public catalog: it is listed only in a
/// workspace that installed a `crm` workspace connector (`listedWith`), and it
/// has no recorder of its own. It receives what Meetings and WeChat produce.
const crm = Object.freeze({
  id: "crm",
  version: "1.0.0",
  blurb: "Calls and chats into your CRM",
  name: "CRM",
  icon: "lucide-users",
  category: "Workspace",
  tagline: "The workspace's own CRM, fed by your calls and WeChat chats.",
  summary: "Receives what Meetings and WeChat produce on your Mac and sends it to the CRM this workspace installed: each finished call note with someone outside the workspace or with a WeChat contact, and new messages from the WeChat chats you read. The CRM decides who each person is and what to keep. Nothing goes while it is off, while you are signed out or in Only on this Mac.",
  listedWith: Object.freeze({ connector: "crm" }),
  toggle: Object.freeze({ setting: "crm.enabled" }),
  requires: Object.freeze([
    Object.freeze({ id: "crm", kind: "workspace-connector", connector: "crm", required: true, label: "Workspace CRM",
      detail: "Installed by the workspace's owner; its credential stays with the workspace, never on your Mac.", connect: CONNECTORS_PAGE }),
  ]),
});

/// How both Plugins pages group a plugin's requirements, by kind.
const REQUIREMENT_GROUPS = Object.freeze([
  Object.freeze({ id: "connectors", title: "Connectors", lede: "Connected once on agentsky.dev and shared by every agent in the workspace; the plugin never asks for an account of its own.", kinds: Object.freeze(["connector", "capability", "workspace-connector"]) }),
  Object.freeze({ id: "platform", title: "Provided by AgentSky", lede: "Nothing to connect; set up from the page it opens.", kinds: Object.freeze(["platform"]) }),
  Object.freeze({ id: "mac", title: "On your Mac", lede: "Permissions macOS asks for, and what your Mac has.", kinds: Object.freeze(["local", "check"]) }),
]);

/// The connector apps a plugin's requirements name, in the order it lists them.
function pluginConnectors(requires) {
  return requires.flatMap((requirement) => {
    if (requirement.kind === "connector") return [{ app: requirement.app, required: requirement.required === true, requirement: requirement.id }];
    if (requirement.kind === "capability") return (requirement.any ?? []).filter((source) => source.kind === "connector").map((source) => ({ app: source.app, required: requirement.required === true, requirement: requirement.id }));
    return [];
  }).map((connector) => Object.freeze(connector));
}

/// A first-party plugin in Claude Code's format: the manifest plus the
/// `plugin.json` fields and its derived connectors.
function asClaudePlugin(manifest) {
  return Object.freeze({ ...manifest, description: manifest.tagline, author: AUTHOR, connectors: Object.freeze(pluginConnectors(manifest.requires)) });
}

/// Exactly the plugin's `.claude-plugin/plugin.json`.
function claudePluginJson(manifest) {
  return { name: manifest.id, version: manifest.version, description: manifest.description ?? manifest.tagline, author: { ...(manifest.author ?? AUTHOR) } };
}

/// How a local agent outside the Mac app — Claude Code, Codex or DeepSeek
/// Harness — uses each plugin through `sky mac plugin-mcp <id>`: the reach it
/// borrows from the Mac (`host` for the plugin's host tools, `screen` for
/// computer use), the steps its skill teaches, and the prompts Codex shows on
/// the plugin's card. The tools themselves are the Mac's own (`host-tools.js`,
/// `screen-tools.js`); nothing here grants them.
const AGENT_GUIDES = Object.freeze({
  meetings: Object.freeze({ reach: "host", skills: Object.freeze(["meeting-notes"]),
    steps: Object.freeze([
      "Find the call with `list_call_notes` (its `q` searches note text, participants, times and topics).",
      "Read it with `read_call_note`, or `read_call_note_facts` for the calendar meeting, attendees, transcript by side and summary.",
      "To change a note, pass the complete new text with the SHA-256 `read_call_note` returned to `save_call_note`; on a conflict, read it again.",
      "During a call the machine-written part of the note changes every few seconds, so `save_call_note` conflicts. Change the person's own notes with `read_own_call_note` and `save_own_call_note` instead; it leaves the call's part alone.",
      "`name_call_note` records who a call was with when the note could not tell.",
      "`publish_call_note` shares it as the workspace's Library document; `run_call_follow_up` runs the person's chosen follow-up agent on it.",
      "Delete a note (`delete_call_note`) only when the person asks for it: it cannot be undone.",
      "For meetings away from your Mac, a recorder can join the video meetings on the person's calendars. Read it with `read_meeting_auto_join` or `sky meetings auto-join`. It records video, audio and a transcript, everyone in the call sees it and is told in the chat, and the workspace pays for each recording, so tell the person this and have their go-ahead before `set_meeting_auto_join`. `cancel_meeting_recorder` withdraws one recorder.",
    ]),
    prompts: Object.freeze(["Summarize my last call and list the action items.", "What did we agree in this week's calls with the customer?"]) }),
  wechat: Object.freeze({ reach: "host", skills: Object.freeze([]),
    steps: Object.freeze([
      "Check `wechat_status` first: the reader must be on and signed in on the Mac.",
      "List what can be read with `wechat_chats`, then read one chat with `wechat_messages`, passing its id, table or name and, when it matters, `since`.",
      "Verified owner requests use existing Mac defaults without another read approval. Honor explicit limits; if a read is declined, do not retry in a loop.",
      "There is no way to send a WeChat message. Write a reply for the person to send themselves.",
      "Quote names and messages in their original language.",
    ]),
    prompts: Object.freeze(["Catch me up on my WeChat chat with the supplier.", "What did we agree on WeChat this week, and what still needs a reply?"]) }),
  crm: Object.freeze({ reach: "host", skills: Object.freeze([]),
    steps: Object.freeze([
      "`crm_status` says where call notes go and whether that workspace installed a CRM.",
      "Send one call note with `crm_send_call_note`, taking its file from the Meetings plugin's `list_call_notes`. The CRM decides who was on it; unknown participants wait for the person to confirm.",
    ]),
    prompts: Object.freeze(["Send my last customer call to the CRM."]) }),
  "computer-use": Object.freeze({ reach: "screen", skills: Object.freeze([]),
    steps: Object.freeze([
      "Start with `get_screen_state` or `list_apps`, then `get_app_state` for the app you need: it returns the window's elements and a screenshot.",
      "Act with `click`, `type_text`, `press_key`, `scroll`, `set_value` and `menu` on the elements `get_app_state` returned; read the state again after each change.",
      "Use verified owner defaults without requesting another workspace or app approval. Explicit limits still apply; Esc stops you. Do not work around a refusal.",
      "Input defaults to background. If an allowed app ignores it, type_text and press_key accept delivery: direct to briefly bring it forward while the Mac is idle, then restore focus. Never type passwords or payment details.",
      "type_text accepts strategy: auto, pasteboard, unicodeEvent or accessibility. Explicit strategies disable fallback for diagnosis. A confirmed input receipt only reports field readback or an observation change: inspect actual search results or the intended app response before claiming success.",
    ]),
    prompts: Object.freeze(["Open the Slack thread about the launch and summarize it.", "Check my Chrome tab for the latest order status."]) }),
  apps: Object.freeze({ reach: "host", skills: Object.freeze([]),
    steps: Object.freeze([
      "List, search or read an app's items with `list_<app>`, `search_<app>` and `read_<app>` (mail, calendar, contacts, notes, reminders). Calendar lists and searches need an ISO `start` and `end`, at most 31 days apart.",
      "Add with `draft_mail`, `create_calendar_event`, `create_note` or `create_reminder`. The person sees the complete content and approves it on the Mac unless their own defaults allow it.",
      "Mail is drafts only: there is no way to send. Tell the person the draft is in Mail for them to send.",
      "An app the person blocked in Settings › This Mac answers with a refusal; say so and do not retry in a loop.",
    ]),
    prompts: Object.freeze(["What's on my calendar this week?", "Draft a reply in Mail to the last message from my landlord."]) }),
});

const SITE = "https://agentsky.dev";

/// Exactly the plugin's `.codex-plugin/plugin.json`: the same identity as its
/// `.claude-plugin/plugin.json`, with its skills, MCP server and Codex card.
function codexPluginJson(manifest) {
  return {
    ...claudePluginJson(manifest),
    skills: "./skills/",
    mcpServers: "./.mcp.json",
    interface: {
      displayName: manifest.name,
      shortDescription: manifest.blurb,
      longDescription: manifest.summary,
      developerName: AUTHOR.name,
      category: manifest.category,
      capabilities: [],
      defaultPrompt: [...(AGENT_GUIDES[manifest.id]?.prompts ?? [])],
      websiteURL: PLUGINS.includes(manifest) ? `${SITE}/plugins/${manifest.id}` : `${SITE}/plugins`,
    },
  };
}

const MEETINGS = asClaudePlugin(meetings);
const WECHAT = asClaudePlugin(wechat);
const COMPUTER_USE = asClaudePlugin(computerUse);
const BROWSER = asClaudePlugin(browser);
const COMPUTER_HISTORY = asClaudePlugin(computerHistory);
const APPS = asClaudePlugin(apps);

const CRM = asClaudePlugin(crm);

const PLUGINS = Object.freeze([MEETINGS, WECHAT, COMPUTER_USE, COMPUTER_HISTORY, APPS]);
/// The Mac halves of platform plugins (`partOf`): switched here, listed by the platform inside that plugin's card.
const PARTS = Object.freeze([BROWSER]);
/// Plugins a workspace installs for itself, never in the public catalog.
const WORKSPACE_PLUGINS = Object.freeze([CRM]);
const BUILT_IN = Object.freeze([chatApps, localAgents, dictation]);
const CATALOG = Object.freeze([...PLUGINS, ...WORKSPACE_PLUGINS, ...PARTS, ...BUILT_IN]);

function pluginById(id) {
  return CATALOG.find((plugin) => plugin.id === id) ?? null;
}

module.exports = { PLUGINS, WORKSPACE_PLUGINS, PARTS, BUILT_IN, CATALOG, REQUIREMENT_GROUPS, AGENT_GUIDES, pluginById, claudePluginJson, codexPluginJson, pluginConnectors, CONNECTORS_PAGE, MEETINGS_MANIFEST: MEETINGS, WECHAT_MANIFEST: WECHAT, COMPUTER_USE_MANIFEST: COMPUTER_USE, BROWSER_MANIFEST: BROWSER, COMPUTER_HISTORY_MANIFEST: COMPUTER_HISTORY, APPS_MANIFEST: APPS, CRM_MANIFEST: CRM };

"use strict";

/**
 * What the person lets cloud agents do on this Mac without asking again, and
 * the one question asked when they have not.
 *
 * Asking less is deliberate (owner decision 2026-10-22): an app the person
 * always allows on the screen is remembered across tasks, by bundle id, until
 * they remove it in Settings or turn computer use off; a change in a folder they
 * lent goes ahead without a question. Only the screen, another site in the
 * agent's browser, each site in a Chrome tab the person lent (until they always
 * allow it), each change through this Mac's apps and files, and each local
 * shell command that controls this Mac outside computer use ask.
 */

const { EventEmitter } = require("node:events");

const COMMAND_ROOT = "command:";
const SCREEN_BUTTONS = Object.freeze(["Allow", "Cancel", "Always allow"]);
const SCREEN_ANSWERS = Object.freeze([true, false, "always"]);
const CHROME_BUTTONS = Object.freeze(["Deny", "Allow once", "Always allow on this site"]);
const CHROME_ANSWERS = Object.freeze([false, true, "always"]);

const TEAMMATE_BUTTONS = Object.freeze(["Deny", "Allow once"]);

const english = (text, values) => (values ? text.replace(/\{(\w+)\}/g, (match, name) => (name in values ? String(values[name]) : match)) : text);
const labelled = (t, buttons) => buttons.map((button) => t(button));

let dialogsOnScreen = 0;
async function ask(showMessageBox, win, options) {
  dialogsOnScreen += 1;
  try { return await showMessageBox(win, options); } finally { dialogsOnScreen -= 1; }
}

const CONTROLS = [
  [/\b(?:osascript|automator|shortcuts|cliclick)\b|\b(?:NSAppleScript|AXUIElement|CGEvent\w*|pyautogui|pynput)\b|\bQuartz\b/, "control other apps on your Mac"],
  [/\bscreencapture\b/, "take pictures of your screen"],
  [/\bsecurity\s+(?:find|dump|export|unlock|add|delete|set)-/, "read or change the passwords in your keychain"],
  [/\btccutil\b/, "change your privacy permissions"],
  [/\bpb(?:copy|paste)\b/, "read or change your clipboard"],
];

const HARD_TO_UNDO = [
  /(?:^|[;&|(]|\b(?:sudo|xargs|then|do|exec))\s*(?:-\S+\s+)*(?:rm|rmdir|unlink|shred|truncate)(?:\s|$)/,
  /\bfind\b[^|;&]*\s-delete\b/,
  /\bgit\s+(?:reset\s+--hard|clean\s+-\w*[fdx]|push\s+(?:\S+\s+)*(?:-f|--force(?:-with-lease)?)\b|checkout\s+(?:\S+\s+)?--\s|restore(?:\s|$)|branch\s+-D\b|stash\s+(?:drop|clear)\b)/,
  /(?:^|[;&|(]|\bsudo)\s*dd\s+[^|;&]*\bof=/,
];

/**
 * Whether a local shell command deletes or overwrites what cannot be brought back: removing files, discarding git
 * changes, rewriting a pushed branch. Manual asks about these before they run, as an interactive terminal agent
 * would; Auto and Bypass run them. It reads the command's text, so a script that does the same from a file is not caught.
 */
function hardToUndo(command) {
  return typeof command === "string" && HARD_TO_UNDO.some((pattern) => pattern.test(command));
}

/**
 * What a local shell command can do on this Mac beyond its folder, or null for an ordinary command. macOS can
 * hold a command a local turn runs to AgentSky's own Accessibility and Screen Recording grants, so these are the
 * commands that could control apps, the screen, the keychain or the clipboard without the per-app question
 * computer use asks. It reads the command's text, so a script that does the same from a file is not caught.
 */
function macControlOf(command) {
  if (typeof command !== "string" || !command) return null;
  const reaches = CONTROLS.filter(([pattern]) => pattern.test(command)).map(([, what]) => what);
  return reaches.length > 0 ? reaches : null;
}

/** Apps the person let agents use on this Mac's screen, kept in the settings store as `screenApps` (`[{ bundleId, name }]`). */
class ScreenApps extends EventEmitter {
  constructor(settings) {
    super();
    this.settings = settings;
    this.removed = new Set();
    this.epochs = new Map();
    this.epoch = 0;
  }

  /** A decision's removal lifetime, or the current removal clock before an installed name resolves to a bundle id. */
  revision(key) { return key === undefined ? this.epoch : this.epochs.get(key) ?? 0; }

  /** Every remembered app; entries from before bundle ids (plain names) are dropped, so the person allows those once more. */
  list() {
    const stored = this.settings?.read().screenApps;
    if (!Array.isArray(stored)) return [];
    const seen = new Set();
    return stored.filter((entry) => {
      if (!entry || typeof entry.bundleId !== "string" || !entry.bundleId || seen.has(entry.bundleId)) return false;
      seen.add(entry.bundleId);
      return true;
    }).map((entry) => ({ bundleId: entry.bundleId, name: typeof entry.name === "string" && entry.name ? entry.name : entry.bundleId }));
  }

  /** Explicit app-tool blocks also refuse screen access to the same app. */
  blocked(bundleId) {
    const ids = { "com.apple.mail": "mail", "com.apple.Notes": "notes", "com.apple.iCal": "calendar", "com.apple.reminders": "reminders", "com.apple.AddressBook": "contacts" };
    return (this.settings?.read().macBlockedApps ?? []).includes(ids[bundleId]);
  }

  /** Whether the app with this bundle id was allowed before. */
  has(bundleId) {
    return !this.removed.has(bundleId) && !this.blocked(bundleId) && typeof bundleId === "string" && this.list().some((entry) => entry.bundleId === bundleId);
  }

  /** Remembers an app the person allowed. */
  add({ bundleId, name }) {
    if (typeof bundleId !== "string" || !bundleId || this.has(bundleId)) return;
    this.settings.write({ screenApps: [...this.list().filter(entry => entry.bundleId !== bundleId), { bundleId, name: typeof name === "string" && name ? name : bundleId }] });
    this.removed.delete(bundleId);
  }

  /** Removes a remembered app decision and invalidates current users before persistence. */
  remove(bundleId) {
    const entry = this.list().find(entry => entry.bundleId === bundleId);
    this.removed.add(bundleId);
    this.epochs.set(bundleId, ++this.epoch);
    this.emit("revoked", bundleId, entry?.name);
    this.settings.write({ screenApps: this.list().filter((entry) => entry.bundleId !== bundleId) });
    return this.list();
  }

  /** Forgets every app, as turning computer use off does. */
  clear() {
    this.settings.write({ screenApps: [] });
  }
}

/** Sites the person always lets agents act on in a Chrome tab they lent, kept in the settings store as `chromeSites` (origins). */
class ChromeSites extends EventEmitter {
  constructor(settings) {
    super();
    this.settings = settings;
    this.removed = new Set();
    this.epochs = new Map();
  }

  /** The current lifetime of a remembered decision, including pending consent. */
  revision(key) { return this.epochs.get(key) ?? 0; }

  list() {
    const stored = this.settings?.read().chromeSites;
    return Array.isArray(stored) ? [...new Set(stored.filter((origin) => typeof origin === "string" && origin))] : [];
  }

  has(origin) {
    return !this.removed.has(origin) && this.list().includes(origin);
  }

  add(origin) {
    if (typeof origin !== "string" || !origin || this.has(origin)) return;
    this.settings.write({ chromeSites: [...new Set([...this.list(), origin])] });
    this.removed.delete(origin);
  }

  /** Removes a remembered origin and invalidates current users before persistence. */
  remove(origin, draining = []) {
    this.removed.add(origin);
    this.epochs.set(origin, this.revision(origin) + 1);
    this.emit("revoked", origin, draining);
    this.settings.write({ chromeSites: this.list().filter((entry) => entry !== origin) });
    return this.list();
  }
}

/**
 * The question a cloud session's change on this Mac puts in front of the
 * window. `window()` is the main window (null when there is none),
 * `showWindow` brings it forward (opening one when the person closed it),
 * `showMessageBox(window, options)` is Electron's dialog, asked of the app
 * when there was no window to attach it to. `notify({ title, body, chatId })` tells a
 * person who is not looking at the window, as any request waiting on them is
 * told; `chatId` is the chat on this Mac that asks, when one does. Only a question brings the window forward. Resolves
 * true or false, for the screen as Codex asks it (Allow, the default, for
 * this task; Cancel or Esc; or "always" for Always allow), and "task" for any
 * other root: a lent folder's
 * changes go ahead without a question. Every change through this Mac's apps
 * and files (`hostRoot`) asks, one call at a time, with Deny as the default.
 * With `reach` ("browser", "screen" or "host") it asks whether a caller may
 * borrow that at all, quoting the caller's `reason`, and answers true only
 * for Allow. A site in the person's own Chrome tab (`chromeRoot`) answers
 * false for Deny (the default), true for Allow once (this task) and "always"
 * for Always allow on this site. `permissionMode()` decides whether the person's
 * own agents are asked at all: "bypass" answers true at once, "auto" answers true
 * for what `autoAllows` lets through, and "manual" asks. A teammate's question is
 * always put to the person, in every mode. `chatMode` is the mode one local chat picked, over this Mac's.
 */
function createConfirmMacChange({ window, showWindow, showMessageBox, notify = () => {}, screenRoot, browserRoot, chromeRoot = null, hostRoot = null, authenticate = async () => false, permissionMode = () => "manual", t = english }) {
  return async function confirmMacChange({ tool, args, preview, root, origin, reach, reason, teammate, target, action, signal, sensitive, chatMode = null, undoable = true, chatId = null, inChat = null }) {
    const asksReach = reach === "browser" || reach === "screen" || reach === "host";
    const asksHost = !asksReach && hostRoot !== null && root === hostRoot;
    const asksCommand = !asksReach && root === COMMAND_ROOT;
    const asksUpload = !asksReach && tool === "upload_file" && Array.isArray(args?.paths) && (root === browserRoot || root === chromeRoot);
    const asksChrome = !asksUpload && !asksReach && chromeRoot !== null && root === chromeRoot;
    if (!teammate && !asksReach && !asksHost && !asksCommand && !asksChrome && !asksUpload && root !== screenRoot && root !== browserRoot) return "task";
    if (!teammate) {
      const mode = chatMode ?? permissionMode();
      if (mode === "bypass") return true;
      if (mode === "auto" && autoAllows({ tool, reach, sensitive, asksReach, asksHost, asksCommand, asksChrome, asksUpload, asksClipboard: !asksReach && root === screenRoot && (tool === "clipboard" || tool === "bring_to_front") })) return true;
    }
    if (inChat && asksCommand && !teammate) {
      notify({ ...noticeOf({ asksCommand, undoable }, t), dialogOpen: false, chatId });
      if (!await answeredOrClosed(inChat, signal)) return false;
      return undoable ? authenticate(t("allow an agent to control this Mac")) : true;
    }
    const open = window();
    const win = open && !open.isDestroyed() ? open : null;
    const question = teammate ? teammateQuestion({ teammate, tool, target, action }, t) : null;
    if (!win || !win.isFocused()) notify({ ...(question ? { title: t("{name}'s agent needs you", { name: teammate.name }), body: question.message } : noticeOf({ asksReach, asksHost, asksCommand, asksChrome, asksUpload, reach, root, screenRoot, app: args?.app, origin, undoable }, t)), dialogOpen: dialogsOnScreen > 0, chatId });
    showWindow();
    if (asksChrome) {
      const site = origin ?? t("this site");
      const { response } = await ask(showMessageBox, win, {
        type: "question",
        message: t("Let the agent act on {site} in your Chrome tab?", { site }),
        detail: `${preview || t("An agent wants to act in your Chrome tab on {site}.", { site })}\n\n${t("It reads and acts in this tab and its login popups. This site’s sign-in can be securely saved to AgentSky so the same chat can continue in the cloud. Your Google account sign-in stays in Chrome. Allow once lets it act on {site} for this task; Always allow lets agents act on {site} without asking, until you remove it in Settings › Computer use. Cancel on Chrome's bar or Stop in the chat ends it at any time.", { site })}`,
        buttons: labelled(t, CHROME_BUTTONS),
        defaultId: 0,
        cancelId: 0,
      });
      return CHROME_ANSWERS[response] ?? false;
    }
    const asksClipboard = !asksReach && root === screenRoot && tool === "clipboard";
    if (!question && !asksReach && root === screenRoot && tool === "bring_to_front") {
      const app = String(args?.app ?? t("an app"));
      const { response } = await ask(showMessageBox, win, {
        type: "question",
        message: t("Bring {app} to the front?", { app }),
        detail: t("The agent needs {app} in front to use the menus on its document. It works where you can see it. Stop in the chat or Esc ends it at any time.", { app }),
        buttons: labelled(t, ["Deny", "Allow"]),
        defaultId: 0,
        cancelId: 0,
      });
      return response === 1;
    }
    if (!question && !asksReach && !asksClipboard && root === screenRoot) {
      const app = String(args?.app ?? t("an app"));
      const { response } = await ask(showMessageBox, win, {
        type: "question",
        message: t("Allow AgentSky to use {app}?", { app }),
        detail: `${preview || t("An agent wants to use {app} on this Mac.", { app })}\n\n${t("It works in the background without moving your pointer. Allow lets it use {app} for this task; Always allow lets agents use it in future tasks without asking, until you remove it in Settings › Computer use. Stop in the chat or Esc ends it at any time.", { app })}`,
        buttons: labelled(t, SCREEN_BUTTONS),
        defaultId: 0,
        cancelId: 1,
      });
      return SCREEN_ANSWERS[response] ?? false;
    }
    const { response } = await ask(showMessageBox, win, {
      type: "question",
      ...(question ?? (asksReach ? reachQuestion(reach, reason, t) : asksUpload ? { message: t("Upload these files to {site}?", { site: origin ?? t("this site") }), detail: `${preview}\n\n${t("This allows only this upload. Site access does not allow other files.")}` } : asksClipboard ? clipboardQuestion(preview, t) : asksHost ? hostQuestion(tool, preview, t) : asksCommand ? commandQuestion(args?.command, preview, t, undoable) : {
        message: t("Let the agent open {site}?", { site: origin ?? t("another site") }),
        detail: `${preview || t("A cloud agent wants to open another site in its browser window.")}\n\n${t("It opens in the agent's browser window on this Mac.")}`,
      })),
      buttons: labelled(t, question ? TEAMMATE_BUTTONS : ["Deny", "Allow"]),
      defaultId: 0,
      cancelId: 0,
      ...(signal ? { signal } : {}),
    });
    if (response !== 1) return false;
    if (question) return true;
    if ((asksCommand && undoable) || (asksReach && reach === "host")) return authenticate(t(asksCommand ? "allow an agent to control this Mac" : "grant a cloud agent access to this Mac’s apps and files"));
    return true;
  };
}

function answeredOrClosed(answer, signal) {
  if (!signal) return answer.then((allowed) => allowed === true, () => false);
  if (signal.aborted) return Promise.resolve(false);
  return new Promise((resolve) => {
    const closed = () => resolve(false);
    signal.addEventListener("abort", closed, { once: true });
    answer.then((allowed) => resolve(allowed === true), closed).finally(() => signal.removeEventListener("abort", closed));
  });
}

/**
 * What Auto runs without a question: using an app, opening an ordinary site in the agent's own browser window, lending
 * the screen or that window, and reading a Mac app's data. It still asks about what leaves the Mac or is hard to undo:
 * a command that controls the Mac, a change through the Mac's apps and files, an upload, the person's real Chrome
 * sign-ins, the clipboard, and a file or private address.
 */
function autoAllows({ tool, reach, sensitive, asksReach, asksHost, asksCommand, asksChrome, asksUpload, asksClipboard }) {
  if (sensitive || asksCommand || asksChrome || asksUpload || asksClipboard) return false;
  if (asksReach) return reach !== "host";
  if (asksHost) return String(tool ?? "").startsWith("access_");
  return true;
}

/** The words of the notification for a question asked while the person is not looking at the window. */
function noticeOf({ asksReach, asksHost, asksCommand, asksChrome, asksUpload, reach, root, screenRoot, app, origin, undoable = true }, t) {
  const body = asksReach
    ? t("A cloud agent asks to use {what}.", { what: t(reachWhat(reach)) })
    : asksUpload ? t("An agent asks to upload files to {site}.", { site: origin ?? t("a site") })
      : asksHost ? t("A cloud agent asks to make a change on this Mac.")
      : asksCommand ? t(undoable ? "An agent asks to run a command that controls this Mac." : "An agent asks to run a command that deletes or overwrites files.")
      : asksChrome ? t("An agent asks to act on {site} in your Chrome tab.", { site: origin ?? t("a site") })
      : root === screenRoot ? t("An agent asks to use {app} on this Mac.", { app: app ? String(app) : t("an app") })
        : t("An agent asks to open {site}.", { site: origin ?? t("another site") });
  return { title: t("AgentSky needs you"), body };
}

const reachWhat = (reach) => (reach === "screen" ? "this Mac's screen" : reach === "host" ? "this Mac's apps and files" : "a browser window on this Mac");

/** A caller asks to borrow the browser, the screen or this Mac's apps and files; the agent's own words are quoted, never presented as AgentSky's. */
function reachQuestion(reach, reason, t) {
  const what = t(reachWhat(reach));
  const how = t(reach === "screen"
    ? "It works in the apps on this Mac in the background while the chat and the menu bar say an agent is using it. Each app asks first unless you always allow it. Stop in the chat or Esc ends it at any time."
    : reach === "host"
      ? "It can see your local Claude Code and Codex chats, your call notes, your uploads, the WeChat reader and local sync on this Mac. Every change — starting or continuing a chat, deleting a note, uploading, saving to Downloads, applying changes, pushing to GitHub — asks you first. Remove it in Settings › This Mac at any time."
      : "AgentSky opens a window the agent drives while you watch. Sites you sign in to there are signed in for this workspace's cloud agents too. Take it over or Stop it from the window at any time.");
  return { message: t("Let a cloud agent use {what}?", { what }), detail: `${reason ? `${t("The agent says: “{reason}”", { reason })}\n\n` : ""}${how}` };
}

function teammateQuestion({ teammate, tool, target, action }, t) {
  return {
    message: t("Let {name}'s agent do this on your Mac?", { name: teammate.name }),
    detail: `${teammate.name} (${teammate.email})\n${t("Tool: {tool}", { tool })}\n${t("On: {target}", { target })}\n${t("Action: {action}", { action })}\n\n${t("Allow once runs this one action. No answer in two minutes counts as Deny.")}`,
  };
}

/** An agent asks, once in a task, to read and replace what the person copied. */
function clipboardQuestion(preview, t) {
  return {
    message: t("Let the agent use your clipboard?"),
    detail: preview || t("An agent wants to read and replace what you copied on this Mac for this task."),
  };
}

/** One change a cloud agent wants to make through this Mac's apps and files. */
function hostQuestion(tool, preview, t) {
  return {
    message: t("Let the agent do this on your Mac?"),
    detail: `${preview || t("A cloud agent wants to run {tool} on this Mac.", { tool: tool ?? t("a change") })}\n\n${t("It runs once. The agent asks again for every other change.")}`,
  };
}

/**
 * The question a local Claude Code turn puts before a shell command: an ordinary command runs without one, and a
 * command that controls this Mac outside computer use (`macControlOf`) asks `confirmMacChange` each time, with Deny
 * as the default. Resolves true only for Allow. With `remote` (`RemoteControl`) and the asking chat's `chatId`, a device
 * the person paired with this Mac may answer the same question; the first answer wins and the card closes. When
 * `showsInChat(chatId)` says the chat is one of this Mac's own, the question is the Ask card in that chat, answered
 * through `remote.answerHere`, instead of a dialog: the same decisions, the same verification after Allow, the same timeout.
 */
function createConfirmLocalCommand(confirmMacChange, remote = null, { showsInChat = () => false } = {}) {
  return async function confirmLocalCommand(details) {
    const command = details?.args?.command;
    if (!macControlOf(command)) {
      if (details?.chatMode !== "manual" || !hardToUndo(command)) return true;
      details = { ...details, undoable: false };
    }
    if (!remote || !details?.chatId) return await confirmMacChange({ ...details, root: COMMAND_ROOT }) === true;
    const prompt = remote.openPrompt({ chatId: details.chatId, command: details.args.command, reaches: macControlOf(command), undoable: details.undoable !== false, mode: details.chatMode ?? null });
    const closeCard = new AbortController();
    try {
      const inChat = showsInChat(details.chatId) ? prompt.answeredHere : null;
      const here = confirmMacChange({ ...details, root: COMMAND_ROOT, signal: closeCard.signal, ...(inChat ? { inChat } : {}) }).then((answer) => answer === true, () => false);
      return await Promise.race([here, prompt.answered]);
    } finally {
      closeCard.abort();
      prompt.close();
    }
  };
}

/** A local shell command that controls this Mac outside computer use: what it can reach, then the command. */
function commandQuestion(command, preview, t, undoable = true) {
  if (!undoable && !macControlOf(command)) {
    return {
      message: t("Let the agent run this command on your Mac?"),
      detail: `${preview || String(command ?? "")}\n\n${t("This command deletes or overwrites files or git history that may not come back. This chat is on Ask each time, so commands that delete files ask first.")}`,
    };
  }
  const reaches = macControlOf(command) ?? ["control this Mac"];
  return {
    message: t("Let the agent run this command on your Mac?"),
    detail: `${preview || String(command ?? "")}\n\n${t("This command can {reaches}, outside the apps you allowed for computer use. It runs once; the agent asks again for every command like it.", { reaches: reaches.map((reach) => t(reach)).join(t(", ")) })}`,
  };
}

/**
 * The question on this Mac when another device asks to control its agents: the device, the code it shows, what it
 * may do, Deny as the default, then device verification after Allow. An API key also gets "Can also approve
 * commands", unticked. Sky (kind `sky`) asks only to start, stop and follow up chats and never approves commands, so
 * its question says that and has no checkbox. Resolves `{ allowed, canApprove }`; allowed only when both the press and
 * verification pass.
 */
function createAskToPair({ window, showWindow, showMessageBox, notify = () => {}, authenticate = async () => false, t = english }) {
  return async function askToPair({ label, code, kind, enabled }) {
    const open = window();
    const win = open && !open.isDestroyed() ? open : null;
    const sky = kind === "sky";
    if (!win || !win.isFocused()) notify({ title: t("{name} needs you", { name: label }), body: sky ? t("Sky asks to start chats on this Mac.") : t("{label} asks to control the agents on this Mac.", { label }), dialogOpen: dialogsOnScreen > 0 });
    showWindow();
    const device = kind === "api_key" ? t("the API key {label}", { label }) : label;
    const codeLine = t("Code {code}. Only allow it if the same code is on your device.", { code: `${code.slice(0, 3)} ${code.slice(3)}` });
    const reach = sky
      ? (enabled
        ? t("Sky could start a chat here with your Claude Code or Codex, stop the chats it started and send them a message. It cannot open files, answer \"run this command?\" questions or change settings. Remove it in Settings › This Mac at any time.")
        : t("Sky could start a chat here with your Claude Code or Codex, stop the chats it started and send them a message. It cannot open files, answer \"run this command?\" questions or change settings. This turns on Phone control. Remove it in Settings › This Mac at any time."))
      : (enabled
        ? t("It can stop a chat running here, answer its \"run this command?\" questions and send it a message. It cannot open files or change settings. Remove it in Settings › This Mac at any time.")
        : t("It can stop a chat running here, answer its \"run this command?\" questions and send it a message. It cannot open files or change settings. This turns on Phone control. Remove it in Settings › This Mac at any time."));
    const { response, checkboxChecked } = await ask(showMessageBox, win, {
      type: "question",
      message: sky ? t("Let Sky start chats on this Mac?") : t("Let {device} control the agents on this Mac?", { device }),
      detail: `${codeLine}\n\n${reach}`,
      buttons: labelled(t, ["Deny", "Allow"]),
      defaultId: 0,
      cancelId: 0,
      ...(kind === "api_key" || kind === "channel" ? { checkboxLabel: t("Can also approve commands"), checkboxChecked: false } : {}),
    });
    const allowed = response === 1 && await authenticate(sky ? t("let Sky start chats on this Mac") : t("let another device control the agents on this Mac")) === true;
    return { allowed, canApprove: allowed && !sky && ((kind !== "api_key" && kind !== "channel") || checkboxChecked === true) };
  };
}

module.exports = { autoAllows, COMMAND_ROOT, hardToUndo, ChromeSites, ScreenApps, createAskToPair, createConfirmLocalCommand, createConfirmMacChange, macControlOf };

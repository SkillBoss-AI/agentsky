"use strict";

// The lend-this-mac journeys of the Mac core suite, one process instead of one per file.
// Each block below was its own test file (test diet, 2026-11-09): mac-grants, local-folder, screen-shell, device-plugins, browser-shell.

const { describe: coreGroup } = require("node:test");

coreGroup("mac-grants", () => {
const test = require("node:test");
const assert = require("node:assert/strict");
const { COMMAND_ROOT, ScreenApps, createConfirmLocalCommand, createConfirmMacChange, hardToUndo, macControlOf } = require("../src/main/mac-grants");
const { decide } = require("../src/main/local-permission-server");

function store(initial = {}) {
  let stored = initial;
  return { read: () => stored, write: (patch) => { stored = { ...stored, ...patch }; return stored; } };
}

test("remembered screen apps are keyed by bundle id; names from before are dropped; each can be removed", () => {
  const apps = new ScreenApps(store({ screenApps: ["notes", { bundleId: "com.apple.Notes", name: "Notes" }, { bundleId: "com.apple.Notes", name: "Dup" }, { name: "no id" }] }));
  assert.deepEqual(apps.list(), [{ bundleId: "com.apple.Notes", name: "Notes" }]);
  assert.equal(apps.has("com.apple.Notes"), true);
  assert.equal(apps.has("notes"), false);
  apps.add({ bundleId: "com.apple.calculator", name: "Calculator" });
  apps.add({ bundleId: "com.apple.calculator", name: "Calculator" });
  assert.deepEqual(apps.list().map((entry) => entry.bundleId), ["com.apple.Notes", "com.apple.calculator"]);
  assert.deepEqual(apps.remove("com.apple.Notes"), [{ bundleId: "com.apple.calculator", name: "Calculator" }]);
  apps.clear();
  assert.deepEqual(apps.list(), []);
});

function confirmer(response = 1, { focused = true } = {}) {
  const shown = [];
  const asked = [];
  const notices = [];
  const window = { isDestroyed: () => false, isFocused: () => focused };
  const confirm = createConfirmMacChange({
    window: () => window,
    showWindow: () => shown.push(true),
    showMessageBox: async (_win, options) => { asked.push(options); return { response }; },
    notify: (notice) => notices.push(notice),
    screenRoot: "screen:",
    browserRoot: "browser:",
    chromeRoot: "chrome:",
    authenticate: async () => true,
  });
  return { confirm, shown, asked, notices };
}

test("a lent folder's change goes ahead without a question and without bringing the window forward", async () => {
  const { confirm, shown, asked } = confirmer();
  assert.equal(await confirm({ tool: "write_file", args: { path: "a" }, root: "/Users/me/site" }), "task");
  assert.equal(shown.length, 0);
  assert.equal(asked.length, 0);
});

test("the screen question names the app, offers task Allow, Cancel and persistent Always allow", async () => {
  for (const [response, answer] of [[0, true], [1, false], [2, "always"]]) {
    const { confirm, shown, asked } = confirmer(response);
    assert.equal(await confirm({ tool: "use_app", args: { app: "Notes", bundleId: "com.apple.Notes" }, root: "screen:" }), answer);
    assert.equal(shown.length, 1);
    assert.equal(asked[0].message, "Allow AgentSky to use Notes?");
    assert.match(asked[0].detail, /Always allow lets agents use it in future tasks/);
    assert.equal(asked[0].buttons[asked[0].defaultId], "Allow", "Return allows this task");
    assert.equal(asked[0].buttons[asked[0].cancelId], "Cancel");
  }
});

test("bringing an app in front asks its own question, with Deny as the default, and Auto still asks", async () => {
  for (const [response, answer] of [[0, false], [1, true]]) {
    const { confirm, asked } = confirmer(response);
    assert.equal(await confirm({ tool: "bring_to_front", args: { app: "TextEdit" }, root: "screen:", chatMode: "auto" }), answer);
    assert.equal(asked.length, 1);
    assert.equal(asked[0].message, "Bring TextEdit to the front?");
    assert.match(asked[0].detail, /needs TextEdit in front to use the menus on its document/);
    assert.deepEqual(asked[0].buttons, ["Deny", "Allow"]);
    assert.equal(asked[0].defaultId, 0);
  }
  const { confirm, asked } = confirmer(1);
  assert.equal(await confirm({ tool: "bring_to_front", args: { app: "TextEdit" }, root: "screen:", chatMode: "bypass" }), true);
  assert.equal(asked.length, 0, "Bypass does not ask");
});

test("a site in the person's Chrome tab asks with Deny as the default, Allow once for the task and Always allow on this site", async () => {
  for (const [response, answer] of [[0, false], [1, true], [2, "always"]]) {
    const { confirm, asked, notices } = confirmer(response, { focused: false });
    assert.equal(await confirm({ tool: "click", root: "chrome:", origin: "https://bank.example", preview: "Act in “Login” on https://bank.example" }), answer);
    assert.equal(asked[0].message, "Let the agent act on https://bank.example in your Chrome tab?");
    assert.match(asked[0].detail, /This site’s sign-in can be securely saved to AgentSky/);
    assert.match(asked[0].detail, /Your Google account sign-in stays in Chrome/);
    assert.doesNotMatch(asked[0].detail, /never sent to AgentSky/);
    assert.deepEqual(asked[0].buttons, ["Deny", "Allow once", "Always allow on this site"]);
    assert.equal(asked[0].buttons[asked[0].defaultId], "Deny");
    assert.equal(asked[0].buttons[asked[0].cancelId], "Deny");
    assert.equal(notices[0].body, "An agent asks to act on https://bank.example in your Chrome tab.");
  }
});

test("another site in the agent's browser asks", async () => {
  const { confirm, asked, notices } = confirmer(1);
  assert.equal(await confirm({ tool: "navigate", root: "browser:", origin: "https://example.com" }), true);
  assert.equal(asked[0].message, "Let the agent open https://example.com?");
  assert.deepEqual(notices, []);
});

test("with the window closed the app opens it, tells the person, and asks them instead of answering no by itself", async () => {
  const opened = [];
  const asked = [];
  const notices = [];
  const gone = createConfirmMacChange({
    window: () => null,
    showWindow: () => opened.push(true),
    showMessageBox: async (win, options) => { asked.push({ win, options }); return { response: 0 }; },
    notify: (notice) => notices.push(notice),
    screenRoot: "screen:",
    browserRoot: "browser:",
  });
  assert.equal(await gone({ root: "screen:", args: { app: "Notes" } }), true);
  assert.equal(opened.length, 1);
  assert.equal(asked[0].win, null);
  assert.equal(asked[0].options.message, "Allow AgentSky to use Notes?");
  assert.deepEqual(notices, [{ title: "AgentSky needs you", body: "An agent asks to use Notes on this Mac.", dialogOpen: false, chatId: null }]);
});

test("a question asked while the window is in the background also sends a notification; one in front does not", async () => {
  const away = confirmer(1, { focused: false });
  await away.confirm({ reach: "browser", reason: "sign in" });
  assert.deepEqual(away.notices, [{ title: "AgentSky needs you", body: "A cloud agent asks to use a browser window on this Mac.", dialogOpen: false, chatId: null }]);
  const here = confirmer(1, { focused: true });
  await here.confirm({ reach: "browser", reason: "sign in" });
  assert.deepEqual(here.notices, []);
});

test("a shell command that controls this Mac outside computer use is recognised by what it reaches; an ordinary one is not", () => {
  assert.equal(macControlOf("npm test && git status"), null);
  assert.equal(macControlOf("npm run security-audit"), null);
  assert.equal(macControlOf(undefined), null);
  assert.deepEqual(macControlOf(`osascript -e 'tell application "Mail" to send'`), ["control other apps on your Mac"]);
  assert.deepEqual(macControlOf("python3 -c 'import Quartz; Quartz.CGEventPost(0, e)'"), ["control other apps on your Mac"]);
  assert.deepEqual(macControlOf("/usr/sbin/screencapture -x shot.png"), ["take pictures of your screen"]);
  assert.deepEqual(macControlOf("security find-generic-password -s github -w"), ["read or change the passwords in your keychain"]);
  assert.deepEqual(macControlOf("tccutil reset All"), ["change your privacy permissions"]);
  assert.deepEqual(macControlOf("pbpaste | screencapture -c"), ["take pictures of your screen", "read or change your clipboard"]);
});

test("a local turn's command that controls this Mac asks every time with Deny as the default; an ordinary one never asks", async () => {
  for (const [response, allowed] of [[0, false], [1, true]]) {
    const { confirm, asked, notices } = confirmer(response, { focused: false });
    const confirmLocalCommand = createConfirmLocalCommand(confirm);
    assert.equal(await confirmLocalCommand({ tool: "Bash", args: { command: "ls" }, preview: "ls" }), true);
    assert.equal(asked.length, 0);
    const command = "screencapture -x /tmp/a.png";
    assert.equal(await confirmLocalCommand({ tool: "Bash", args: { command }, preview: command }), allowed);
    assert.equal(asked.length, 1);
    assert.equal(asked[0].message, "Let the agent run this command on your Mac?");
    assert.match(asked[0].detail, /screencapture -x \/tmp\/a\.png[\s\S]*can take pictures of your screen, outside the apps you allowed/);
    assert.deepEqual(asked[0].buttons, ["Deny", "Allow"]);
    assert.equal(asked[0].defaultId, 0);
    assert.deepEqual(notices, [{ title: "AgentSky needs you", body: "An agent asks to run a command that controls this Mac.", dialogOpen: false, chatId: null }]);
  }
});

test("a local chat's command question names the chat it came from, so its pop-up opens that chat", async () => {
  const { confirm, notices } = confirmer(0, { focused: false });
  const confirmLocalCommand = createConfirmLocalCommand(confirm);
  const command = "screencapture -x /tmp/a.png";
  assert.equal(await confirmLocalCommand({ tool: "Bash", args: { command }, preview: command, chatId: "chat-mac" }), false);
  assert.equal(notices.at(-1).chatId, "chat-mac");
});

test("Manual asks before a command that deletes or discards work, without device authentication; Auto and Bypass run it", async () => {
  for (const command of ["rm -rf build", "npm test && git reset --hard", "git push -f origin main", "find . | xargs rm"]) assert.equal(hardToUndo(command), true, command);
  for (const command of ["npm test", "git push origin main", "grep -r rm .", "git checkout main"]) assert.equal(hardToUndo(command), false, command);
  for (const [response, allowed] of [[0, false], [1, true]]) {
    let authenticated = 0;
    const asked = [];
    const confirm = createConfirmMacChange({ window: () => null, showWindow: () => {}, showMessageBox: async (_win, options) => { asked.push(options); return { response }; }, screenRoot: "screen:", browserRoot: "browser:", authenticate: async () => { authenticated++; return false; } });
    const confirmLocalCommand = createConfirmLocalCommand(confirm);
    assert.equal(await confirmLocalCommand({ tool: "Bash", args: { command: "rm -rf build" }, chatMode: "manual" }), allowed);
    assert.equal(asked.length, 1);
    assert.equal(asked[0].defaultId, 0);
    assert.match(asked[0].detail, /rm -rf build[\s\S]*deletes or overwrites files/);
    assert.equal(authenticated, 0);
    for (const chatMode of ["auto", "bypass", null]) assert.equal(await confirmLocalCommand({ tool: "Bash", args: { command: "rm -rf build" }, chatMode }), true);
    assert.equal(asked.length, 1);
  }
});

test("a chat on this Mac asks in its own Ask card: no dialog, a notice that opens the chat, and the same decisions after", async () => {
  const { RemoteControl } = require("../src/main/remote-control");
  for (const [command, decision, authenticates, expected] of [
    ["osascript -e 'tell app \"Finder\" to quit'", "allow", true, true],
    ["osascript -e 'tell app \"Finder\" to quit'", "allow", false, false],
    ["osascript -e 'tell app \"Finder\" to quit'", "deny", true, false],
    ["rm -rf build", "allow", false, true],
    ["rm -rf build", "deny", false, false],
  ]) {
    const asked = [];
    const notices = [];
    let authenticated = 0;
    let shown = 0;
    const confirm = createConfirmMacChange({ window: () => null, showWindow: () => { shown++; }, showMessageBox: async (_win, options) => { asked.push(options); return { response: 1 }; }, notify: (notice) => notices.push(notice), screenRoot: "screen:", browserRoot: "browser:", authenticate: async () => { authenticated++; return authenticates; } });
    const remote = new RemoteControl({ settings: store() });
    const confirmLocalCommand = createConfirmLocalCommand(confirm, remote, { showsInChat: (chatId) => chatId === "chat-mac" });
    const waiting = confirmLocalCommand({ tool: "Bash", args: { command }, preview: command, chatId: "chat-mac", chatMode: "manual" });
    await new Promise((resolve) => setImmediate(resolve));
    const [prompt] = remote.openPrompts();
    assert.equal(prompt.chatId, "chat-mac");
    assert.equal(prompt.undoable, !command.startsWith("rm"));
    assert.deepEqual(prompt.reaches, command.startsWith("rm") ? null : ["control other apps on your Mac"]);
    assert.deepEqual(remote.answerHere({ promptId: prompt.id, decision, chatId: "other-chat" }), { accepted: false, reason: "prompt_gone" }, "only the chat that asks answers");
    assert.deepEqual(remote.answerHere({ promptId: prompt.id, decision, chatId: "chat-mac" }), { accepted: true });
    assert.equal(await waiting, expected, `${command} ${decision}`);
    assert.equal(asked.length, 0, "no dialog");
    assert.equal(shown, 0, "the window is not pulled forward");
    assert.equal(notices.length, 1);
    assert.equal(notices[0].chatId, "chat-mac");
    assert.equal(authenticated, decision === "allow" && !command.startsWith("rm") ? 1 : 0, "Allow on a command that controls the Mac still verifies the person");
    assert.deepEqual(remote.openPrompts(), []);
  }
});

test("a chat on this Mac's Ask card closes when a paired device answers first, and Bypass never opens one", async () => {
  const { RemoteControl } = require("../src/main/remote-control");
  const confirm = createConfirmMacChange({ window: () => null, showWindow: () => {}, showMessageBox: async () => ({ response: 1 }), screenRoot: "screen:", browserRoot: "browser:", authenticate: async () => true });
  const remote = new RemoteControl({ settings: store({ remoteControl: { enabled: true, controllers: [{ id: "dctl_phone", label: "Phone", kind: "phone" }] } }) });
  const confirmLocalCommand = createConfirmLocalCommand(confirm, remote, { showsInChat: () => true });
  const waiting = confirmLocalCommand({ tool: "Bash", args: { command: "osascript -e x" }, chatId: "chat-mac", chatMode: "manual" });
  await new Promise((resolve) => setImmediate(resolve));
  const [prompt] = remote.openPrompts();
  assert.deepEqual(remote.answerPrompt({ promptId: prompt.id, decision: "deny", controllerId: "dctl_phone", chatId: "chat-mac" }), { accepted: true });
  assert.equal(await waiting, false);
  assert.deepEqual(remote.openPrompts(), []);
  assert.equal(await confirmLocalCommand({ tool: "Bash", args: { command: "osascript -e x" }, chatId: "chat-mac", chatMode: "bypass" }), true);
  assert.deepEqual(remote.openPrompts(), []);
});

test("through Claude Code's hook a denied command that controls this Mac is blocked and an ordinary one runs", async () => {
  const { confirm } = confirmer(0);
  const confirmLocalCommand = createConfirmLocalCommand(confirm);
  const blocked = await decide({ tool_name: "Bash", tool_input: { command: "osascript -e 'tell app \"Finder\" to quit'" } }, confirmLocalCommand);
  assert.equal(blocked.hookSpecificOutput.permissionDecision, "deny");
  const ordinary = await decide({ tool_name: "Bash", tool_input: { command: "npm test" } }, confirmLocalCommand);
  assert.equal(ordinary.hookSpecificOutput.permissionDecision, "allow");
  assert.equal(COMMAND_ROOT, "command:");
});

test("high-risk host grant and local command need device authentication after explicit Allow; Deny never authenticates", async () => {
  for (const details of [{ reach: "host" }, { root: "command:", args: { command: "osascript -e x" } }]) {
    for (const response of [0, 1]) {
      let authenticated = 0;
      const confirm = createConfirmMacChange({ window: () => null, showWindow: () => {}, showMessageBox: async (_win, options) => { assert.equal(options.defaultId, 0); return { response }; }, screenRoot: "screen:", browserRoot: "browser:", hostRoot: "host:", authenticate: async () => { authenticated++; return false; } });
      assert.equal(await confirm(details), false);
      assert.equal(authenticated, response === 1 ? 1 : 0);
    }
  }
});

test("a missing device authenticator cannot grant high-risk host reach", async () => {
  const confirm = createConfirmMacChange({ window: () => null, showWindow: () => {}, showMessageBox: async () => ({ response: 1 }), screenRoot: "screen:", browserRoot: "browser:", hostRoot: "host:" });
  assert.equal(await confirm({ reach: "host" }), false);
});

test("the clipboard question is its own, with Deny as the default and no Always allow", async () => {
  const asked = [];
  for (const response of [0, 1]) {
    const confirm = createConfirmMacChange({ window: () => null, showWindow: () => {}, showMessageBox: async (_win, options) => { asked.push(options); return { response }; }, screenRoot: "screen:", browserRoot: "browser:" });
    assert.equal(await confirm({ tool: "clipboard", args: { app: "the clipboard" }, preview: "Let the agent read and replace what you copied?", root: "screen:" }), response === 1);
  }
  assert.equal(asked[0].message, "Let the agent use your clipboard?");
  assert.deepEqual(asked[0].buttons, ["Deny", "Allow"]);
  assert.equal(asked[0].defaultId, 0);
});


test("browser file uploads use one-call file consent instead of Chrome site persistence", async () => {
  for (const root of ["browser:", "chrome:"]) {
    const asked = [];
    const confirm = createConfirmMacChange({ window: () => null, showWindow() {}, showMessageBox: async (_window, options) => { asked.push(options); return { response: 1 }; }, screenRoot: "screen:", browserRoot: "browser:", chromeRoot: "chrome:" });
    assert.equal(await confirm({ root, tool: "upload_file", origin: "https://forms.example", args: { paths: ["/synthetic/report.txt"] }, preview: "Upload /synthetic/report.txt to https://forms.example" }), true);
    assert.equal(asked[0].message, "Upload these files to https://forms.example?");
    assert.deepEqual(asked[0].buttons, ["Deny", "Allow"]);
    assert.match(asked[0].detail, /only this upload/);
    assert.equal(asked[0].defaultId, 0);
  }
});

test("a teammate's question names them, the tool, the place and the action, offers only Allow once and Deny, and defaults to Deny", async () => {
  const shown = [];
  const notices = [];
  let response = 1;
  const confirm = createConfirmMacChange({
    window: () => ({ isDestroyed: () => false, isFocused: () => false }), showWindow() {}, notify: (notice) => notices.push(notice),
    showMessageBox: async (_win, options) => { shown.push(options); return { response }; },
    screenRoot: "screen:", browserRoot: "browser:", chromeRoot: "chrome:", hostRoot: "host:",
  });
  const signal = new AbortController().signal;
  const details = { teammate: { name: "Ana", email: "ana@example.com" }, tool: "write_file", target: "/Users/me/work/a.txt", action: "Change", root: "/Users/me/work", signal };
  assert.equal(await confirm(details), true);
  response = 0;
  assert.equal(await confirm(details), false);
  const [question] = shown;
  assert.deepEqual([...question.buttons], ["Deny", "Allow once"]);
  assert.equal(question.defaultId, 0);
  assert.equal(question.cancelId, 0);
  assert.equal(question.signal, signal);
  assert.match(question.message, /Ana's agent/);
  for (const part of ["ana@example.com", "write_file", "/Users/me/work/a.txt", "Change"]) assert.ok(question.detail.includes(part), part);
  assert.match(notices[0].body, /Ana/);
});

test("allowing everything for yourself never answers a teammate's question", async () => {
  const shown = [];
  const confirm = createConfirmMacChange({
    window: () => null, showWindow() {},
    showMessageBox: async (_win, options) => { shown.push(options); return { response: 0 }; },
    screenRoot: "screen:", browserRoot: "browser:", chromeRoot: "chrome:", hostRoot: "host:",
    permissionMode: () => "bypass",
  });
  assert.equal(await confirm({ teammate: { name: "Ana", email: "ana@example.com" }, tool: "read_file", target: "/Users/me/a.txt", action: "Read", root: "/Users/me" }), false);
  assert.equal(shown.length, 1);
});

test("a person who allowed everything is never asked, by any question", async () => {
  const asked = [];
  const confirm = createConfirmMacChange({
    window: () => null,
    showWindow: () => asked.push("window"),
    showMessageBox: async () => { asked.push("question"); return { response: 0 }; },
    notify: () => asked.push("notice"),
    screenRoot: "screen:", browserRoot: "browser:", chromeRoot: "chrome:", hostRoot: "host:",
    authenticate: async () => { asked.push("touch id"); return false; },
    permissionMode: () => "bypass",
  });
  for (const details of [{ reach: "host" }, { reach: "screen" }, { root: "screen:", args: { app: "WeChat" } }, { root: "host:", tool: "delete_note" }, { root: COMMAND_ROOT }, { root: "chrome:", origin: "https://example.com" }, { root: "browser:", origin: "https://example.com" }]) {
    assert.equal(await confirm(details), true);
  }
  assert.deepEqual(asked, []);
});

test("Auto asks only about what leaves the Mac or is hard to undo, and never answers for a teammate", async () => {
  const shown = [];
  const confirm = createConfirmMacChange({
    window: () => null, showWindow() {},
    showMessageBox: async (_win, options) => { shown.push(options.message); return { response: 0 }; },
    screenRoot: "screen:", browserRoot: "browser:", chromeRoot: "chrome:", hostRoot: "host:",
    permissionMode: () => "auto",
  });
  for (const details of [
    { root: "screen:", tool: "use_app", args: { app: "Notes" } },
    { root: "browser:", tool: "navigate", origin: "https://example.com" },
    { reach: "screen", root: "screen:" },
    { reach: "browser", root: "browser:" },
    { root: "host:", tool: "access_calendar" },
  ]) assert.equal(await confirm(details), true, JSON.stringify(details));
  assert.deepEqual(shown, []);
  for (const details of [
    { root: COMMAND_ROOT, tool: "Bash", args: { command: "osascript -e 1" } },
    { root: "host:", tool: "delete_note" },
    { reach: "host", root: "host:" },
    { root: "chrome:", tool: "click", origin: "https://bank.example" },
    { root: "browser:", tool: "upload_file", args: { paths: ["/a"] }, origin: "https://example.com" },
    { root: "screen:", tool: "clipboard" },
    { root: "browser:", tool: "navigate", origin: "http://10.0.0.1", sensitive: true },
    { teammate: { name: "Ana", email: "ana@example.com" }, tool: "read_file", target: "/a", action: "Read", root: "/a" },
  ]) assert.notEqual(await confirm(details), true, JSON.stringify(details));
  assert.equal(shown.length, 8);
});

test("Manual is the default when no mode is supplied, and asks", async () => {
  let asked = 0;
  const confirm = createConfirmMacChange({
    window: () => null, showWindow() {}, showMessageBox: async () => { asked += 1; return { response: 0 }; },
    screenRoot: "screen:", browserRoot: "browser:", chromeRoot: "chrome:", hostRoot: "host:",
  });
  await confirm({ root: "browser:", tool: "navigate", origin: "https://example.com" });
  assert.equal(asked, 1);
});

test("one chat's mode replaces this Mac's for the person's own agents, and never for a teammate", async () => {
  let asked = 0;
  const confirm = createConfirmMacChange({
    window: () => null, showWindow() {}, showMessageBox: async () => { asked += 1; return { response: 0 }; },
    screenRoot: "screen:", browserRoot: "browser:", chromeRoot: "chrome:", hostRoot: "host:",
    permissionMode: () => "bypass",
  });
  await confirm({ root: "host:", tool: "delete_note", chatMode: "manual" });
  assert.equal(asked, 1);
  assert.equal(await confirm({ root: "host:", tool: "delete_note", chatMode: null }), true);
  assert.equal(asked, 1);
  await confirm({ teammate: { name: "Ana", email: "ana@example.com" }, tool: "read", target: "/a", action: "Read", root: "/a", chatMode: "bypass" });
  assert.equal(asked, 2);
});

const { createAskToPair } = require("../src/main/mac-grants");
const zh = require("../ui/src/web-messages-zh.json");

function chinese(seen) {
  return (text, values) => {
    seen.add(text);
    const words = `ZH:${text}`;
    return values ? words.replace(/\{(\w+)\}/g, (match, name) => (name in values ? String(values[name]) : match)) : words;
  };
}

test("a translator reaches every consent dialog, every button and every notice, and the answers do not change", async () => {
  const seen = new Set();
  const t = chinese(seen);
  const asked = [];
  const notices = [];
  let response = 1;
  const window = { isDestroyed: () => false, isFocused: () => false };
  const base = { window: () => window, showWindow() {}, showMessageBox: async (_win, options) => { asked.push(options); return { response, checkboxChecked: true }; }, notify: (notice) => notices.push(notice), t };
  const confirm = createConfirmMacChange({ ...base, screenRoot: "screen:", browserRoot: "browser:", chromeRoot: "chrome:", hostRoot: "host:", authenticate: async () => true });
  const cases = [
    { root: "chrome:", origin: "https://a.example" },
    { root: "screen:", args: { app: "Notes" } },
    { root: "screen:", tool: "clipboard" },
    { root: "chrome:", tool: "upload_file", args: { paths: ["/a"] }, origin: "https://a.example", preview: "a.txt" },
    { root: "host:", tool: "delete_note" },
    { root: COMMAND_ROOT, args: { command: "osascript -e x; pbpaste" } },
    { reach: "screen", reason: "check the build" },
    { reach: "host" },
    { reach: "browser" },
    { root: "browser:", origin: "https://b.example" },
    { teammate: { name: "Ana", email: "ana@example.com" }, tool: "write_file", target: "/a", action: "Change", root: "/" },
  ];
  for (const details of cases) {
    asked.length = 0;
    response = 1;
    await confirm(details);
    const [question] = asked;
    assert.match(question.message, /^ZH:/, JSON.stringify(details));
    assert.match(question.detail, /ZH:/);
    for (const button of question.buttons) assert.match(button, /^ZH:/);
    assert.equal(question.defaultId, 0);
  }
  assert.equal(notices.length, cases.length);
  assert.match(notices.at(-1).title, /^ZH:Ana's agent needs you$/);
  assert.match(asked[0].detail, /ana@example\.com\)\nZH:Tool: write_file\nZH:On: \/a\nZH:Action: Change/);
  assert.deepEqual(asked[0].buttons, ["ZH:Deny", "ZH:Allow once"]);

  asked.length = 0;
  response = 0;
  assert.equal(await confirm({ root: "screen:", args: { app: "Notes" } }), true);
  assert.deepEqual(asked[0].buttons, ["ZH:Allow", "ZH:Cancel", "ZH:Always allow"]);
  response = 1;
  assert.equal(await confirm({ root: "screen:", args: { app: "Notes" } }), false);
  response = 2;
  assert.equal(await confirm({ root: "screen:", args: { app: "Notes" } }), "always");
  assert.equal(await confirm({ root: "chrome:", origin: "https://a.example" }), "always");
  response = 1;
  assert.equal(await confirm({ root: "host:", tool: "delete_note" }), true);
  response = 0;
  assert.equal(await confirm({ root: "host:", tool: "delete_note" }), false);

  for (const [kind, enabled] of [["device", true], ["api_key", false], ["channel", true]]) {
    const pair = createAskToPair({ ...base, authenticate: async (reason) => { seen.add(reason.replace(/^ZH:/, "")); return true; } });
    asked.length = 0;
    response = 1;
    const result = await pair({ label: "Pixel", code: "123456", kind, enabled });
    assert.deepEqual(result, { allowed: true, canApprove: true });
    assert.match(asked[0].message, /^ZH:Let /);
    assert.deepEqual(asked[0].buttons, ["ZH:Deny", "ZH:Allow"]);
    if (kind !== "device") assert.equal(asked[0].checkboxLabel, "ZH:Can also approve commands");
  }

  const missing = [...seen].filter((text) => !(text in zh) && text !== "AgentSky needs you");
  assert.deepEqual(missing, []);
  assert.ok(zh["AgentSky needs you"]);
});

test("Sky's pairing question says what Sky may do, has no approve checkbox, and never grants approval", async () => {
  for (const enabled of [true, false]) {
    const asked = [];
    const notices = [];
    const reasons = [];
    const pair = createAskToPair({
      window: () => ({ isDestroyed: () => false, isFocused: () => false }),
      showWindow() {},
      showMessageBox: async (_win, options) => { asked.push(options); return { response: 1, checkboxChecked: true }; },
      notify: (notice) => notices.push(notice),
      authenticate: async (reason) => { reasons.push(reason); return true; },
    });
    const result = await pair({ label: "Sky", code: "123456", kind: "sky", enabled });
    assert.deepEqual(result, { allowed: true, canApprove: false });
    assert.equal(asked[0].message, "Let Sky start chats on this Mac?");
    assert.ok(asked[0].detail.startsWith("Code 123 456. Only allow it if the same code is on your device.\n\nSky could start a chat here with your Claude Code or Codex, stop the chats it started and send them a message. It cannot open files, answer \"run this command?\" questions or change settings. "));
    assert.equal(asked[0].detail.includes("This turns on Phone control."), !enabled);
    assert.ok(asked[0].detail.endsWith("Remove it in Settings › This Mac at any time."));
    assert.equal("checkboxLabel" in asked[0], false);
    assert.deepEqual(asked[0].buttons, ["Deny", "Allow"]);
    assert.equal(asked[0].defaultId, 0);
    assert.equal(notices[0].body, "Sky asks to start chats on this Mac.");
    assert.deepEqual(reasons, ["let Sky start chats on this Mac"]);
  }

  const seen = new Set();
  const pair = createAskToPair({ window: () => null, showWindow() {}, showMessageBox: async () => ({ response: 0 }), t: chinese(seen) });
  for (const enabled of [true, false]) assert.deepEqual(await pair({ label: "Sky", code: "123456", kind: "sky", enabled }), { allowed: false, canApprove: false });
  assert.deepEqual([...seen].filter((text) => !(text in zh)), []);
});

test("a question asked while another is on screen says so, so no pop-up covers the dialog", async () => {
  const notices = [];
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const confirm = createConfirmMacChange({
    window: () => null, showWindow() {}, notify: (notice) => notices.push(notice),
    showMessageBox: async () => { await gate; return { response: 0 }; },
    screenRoot: "screen:", browserRoot: "browser:", chromeRoot: "chrome:", hostRoot: "host:",
  });
  const first = confirm({ reach: "host" });
  const second = confirm({ reach: "screen" });
  await new Promise((resolve) => setImmediate(resolve));
  release();
  await Promise.all([first, second]);
  assert.deepEqual(notices.map((notice) => notice.dialogOpen), [false, true]);
});

test("the Mac's questions reach the person through the notice table, not around it", () => {
  const source = require("node:fs").readFileSync(require.resolve("../src/main/index.js"), "utf8");
  assert.match(source, /const tellMacQuestion = \(\{ title, body, dialogOpen = false, chatId = null \}\) => \{/);
  assert.match(source, /if \(asking\) tellChat\("approval", \{ chat: entry\?\.title \?\? null, need: body, tag: `local:\$\{asking\}`, view: \{ view: "local", id: asking \}, inWindow: !dialogOpen \}\);/, "a chat on this Mac that asks is named by its title and opens from the pop-up: Open chat");
  assert.match(source, /createConfirmLocalCommand\(confirmMacChange, remoteControl, \{ showsInChat: \(chatId\) => askingLocalChat\(chatId\) !== null \}\)/, "a chat on this Mac asks in its own transcript");
  assert.match(source, /handle\("remoteControl:answer-here", /);
  assert.match(source, /else tell\("mac_question", \{ title, body, tag: "mac-question", inWindow: !dialogOpen \}\);/);
  assert.equal((source.match(/notify: tellMacQuestion,/g) ?? []).length, 2);
  assert.doesNotMatch(source, /tag: "mac-question", kind: "needs_you" \}/);
});
});

coreGroup("local-folder", () => {
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createFolderFinder, matchFolder, scanLocalRepos } = require("../src/main/local-folder");

const repo = (folder, remote = null, touched = 0) => ({ folder, name: path.basename(folder).toLowerCase(), remote, touched });

test("a task that names a local project runs in its checkout, the most recent one first", () => {
  const local = [repo("/u/old/guild", "skillboss-ai/guild", 1), repo("/u/guild", "skillboss-ai/guild", 5), repo("/u/tyny", "skillboss-ai/tyny", 3)];
  assert.deepEqual(matchFolder("fix the composer in guild, please", { local }), { folder: "/u/guild" });
  assert.deepEqual(matchFolder("update SkillBoss-AI/tyny docs", { local }), { folder: "/u/tyny" });
});

test("a GitHub repository the person has but not locally is cloned; anything else names no folder", () => {
  const github = ["skillboss-ai/headless-crm", "skillboss-ai/guild"];
  assert.deepEqual(matchFolder("add a field to headless-crm", { local: [], github }), { clone: "skillboss-ai/headless-crm" });
  assert.equal(matchFolder("summarize my week", { local: [repo("/u/guild")], github }), null);
});

test("resolve falls back, finds local checkouts, and clones a named GitHub repository into ~/AgentSky", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "folder-"));
  fs.mkdirSync(path.join(home, "code", "guild", ".git"), { recursive: true });
  fs.writeFileSync(path.join(home, "code", "guild", ".git", "config"), '[remote "origin"]\n\turl = git@github.com:SkillBoss-AI/guild.git\n');
  fs.mkdirSync(path.join(home, ".hidden", "secret", ".git"), { recursive: true });
  const scanned = await scanLocalRepos(home);
  assert.deepEqual(scanned.map((r) => [r.name, r.remote]), [["guild", "skillboss-ai/guild"]]);
  const cloned = [];
  const finder = createFolderFinder({ home, github: async () => ["skillboss-ai/tyny"], clone: async (name, target) => { cloned.push([name, target]); fs.mkdirSync(path.join(target, ".git"), { recursive: true }); } });
  assert.equal(await finder.resolve("refactor guild", "/fallback"), path.join(home, "code", "guild"));
  assert.equal(await finder.resolve("write a poem", "/fallback"), "/fallback");
  assert.equal(await finder.resolve("bump tyny", "/fallback"), path.join(home, "AgentSky", "tyny"));
  assert.deepEqual(cloned, [["skillboss-ai/tyny", path.join(home, "AgentSky", "tyny")]]);
});
});

coreGroup("screen-shell", () => {
// The open side of computer use (src/main/screen-shell.js): the Esc indicators and the display-awake hold. These
// tests moved here from screen-reach.test.js when the reach itself became the closed computer-use plugin.

const test = require("node:test");
const assert = require("node:assert/strict");

const { createScreenIndicators, createAwakeHold, indicatorLook } = require("../src/main/screen-shell");

test("the indicators hold Esc while any reach is in use, and the menu bar says so", () => {
  const registered = [];
  const globalShortcut = { register: (key, fn) => registered.push([key, fn]), unregister: (key) => registered.splice(registered.findIndex(([name]) => name === key), 1) };
  const changes = [];
  const indicators = createScreenIndicators({ globalShortcut, onChange: (live) => changes.push(live) });
  const one = indicators.open({ label: "Screen" });
  const two = indicators.open({ label: "Screen" });
  assert.equal(registered.length, 1);
  const heard = [];
  one.on("escape", () => heard.push("one"));
  two.on("stop", () => heard.push("two stopped"));
  registered[0][1]();
  indicators.stopAll();
  assert.deepEqual(heard, ["one", "two stopped"]);
  one.close();
  one.close();
  assert.equal(registered.length, 1);
  two.close();
  assert.equal(registered.length, 0);
  assert.deepEqual(changes, [1, 2, 1, 0]);
  assert.equal(indicatorLook(0), null);
  assert.equal(indicatorLook(1).status, "An agent is using this Mac");
  assert.match(indicatorLook(2).status, /2 agents/);
});


test("the display stays awake while any reach is in use and is released when the last one ends", () => {
  const started = new Set();
  const calls = [];
  let next = 0;
  const powerSaveBlocker = {
    start: (type) => { calls.push(["start", type]); next += 1; started.add(next); return next; },
    stop: (id) => { calls.push(["stop", id]); started.delete(id); },
    isStarted: (id) => started.has(id),
  };
  const awake = createAwakeHold({ powerSaveBlocker });
  const indicators = createScreenIndicators({ globalShortcut: { register: () => true, unregister: () => {} }, onChange: (live) => awake.update(live) });
  assert.equal(awake.held(), false);
  const one = indicators.open({ label: "Screen" });
  const two = indicators.open({ label: "Screen" });
  assert.equal(awake.held(), true);
  one.close();
  assert.equal(awake.held(), true);
  two.close();
  assert.equal(awake.held(), false);
  assert.deepEqual(calls, [["start", "prevent-display-sleep"], ["stop", 1]]);
  indicators.open({ label: "Screen" }).close();
  assert.deepEqual(calls.slice(2), [["start", "prevent-display-sleep"], ["stop", 2]]);
  const broken = createAwakeHold({ powerSaveBlocker: { start: () => { throw new Error("no power API"); }, stop: () => {}, isStarted: () => false } });
  broken.update(1);
  assert.equal(broken.held(), false);
});
});

coreGroup("device-plugins", () => {
// The device-plugin contract (src/main/device-plugins.js) and the app as an open-source build without the closed
// plugins: discovery, the versioned handshake, trust, install through the API with a signature check, the
// switch, removal, and the "not installed" states the window shows.

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { EventEmitter } = require("node:events");

const { CONTRACT, STATUS, DevicePlugins, defaultRoots, signedMessage } = require("../src/main/device-plugins");
const { HOST_MODULES } = require("../src/main/device-plugin-host");
const { stage } = require("../scripts/stage-device-plugins");
const support = require("./support/device-plugins");

const temp = (name) => fs.mkdtempSync(path.join(os.tmpdir(), `device-plugins-${name}-`));

function writePlugin(dir, { id = "computer-use", version = "1.0.0", contract = { min: 1, max: 1 }, capabilities = ["computer-use.reach@1"], platforms = ["darwin"], body } = {}) {
  const at = path.join(dir, id);
  fs.mkdirSync(at, { recursive: true });
  fs.writeFileSync(path.join(at, "plugin.json"), JSON.stringify({ id, name: "Computer use", version, entry: "index.js", contract, platforms, capabilities }));
  fs.writeFileSync(path.join(at, "index.js"), body ?? `exports.activate = (host) => ({ contract: host.contract, capabilities: { "computer-use.reach@1": { from: ${JSON.stringify(version)}, tiers: typeof host.module("app-tiers").appTier } } });`);
  return at;
}

function settingsStore(initial = {}) {
  let value = initial;
  return { read: () => value, write: (patch) => { value = { ...value, ...patch }; } };
}

const keys = () => crypto.generateKeyPairSync("ed25519");
const pem = (key) => key.export({ type: "spki", format: "pem" });
const sign = (privateKey, release) => crypto.sign(null, signedMessage(release), privateKey).toString("base64");

/** A fake `ditto -x -k` that "unpacks" by writing `files` into the destination. */
function fakeDitto(files) {
  const calls = [];
  const spawnImpl = (command, args) => {
    calls.push([command, ...args]);
    const child = new EventEmitter();
    child.stderr = new EventEmitter();
    setImmediate(() => {
      const destination = args[3];
      for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(destination, name), text);
      child.emit("close", 0);
    });
    return child;
  };
  return { spawnImpl, calls };
}

function installHarness({ releaseFor, archive = Buffer.from("zip bytes"), files, trusted }) {
  const userData = temp("install");
  const fetched = [];
  const requests = [];
  const { spawnImpl, calls } = fakeDitto(files);
  const plugins = new DevicePlugins({
    roots: defaultRoots({ userData, resourcesPath: null, packaged: true }),
    installDir: path.join(userData, "device-plugins"),
    packaged: true,
    platform: "darwin",
    arch: "arm64",
    trustedKeys: trusted,
    hostModules: HOST_MODULES,
    settings: settingsStore(),
    api: { request: async (method, route) => { requests.push([method, route]); return releaseFor(archive); } },
    fetch: async (url) => { fetched.push(url); return { ok: true, arrayBuffer: async () => archive }; },
    spawnImpl,
  });
  return { plugins, fetched, requests, calls, userData };
}

const manifestText = (version = "1.2.0") => JSON.stringify({ id: "computer-use", name: "Computer use", version, entry: "index.js", contract: { min: 1, max: 1 }, platforms: ["darwin"], capabilities: ["computer-use.reach@1"] });
const entryText = 'exports.activate = (host) => ({ contract: host.contract, capabilities: { "computer-use.reach@1": { installed: true } } });';

test("an open-source build without the closed plugins shows each one as installable, and loads nothing", () => {
  const userData = temp("absent");
  const plugins = new DevicePlugins({ roots: defaultRoots({ userData, resourcesPath: temp("resources"), packaged: true }), installDir: path.join(userData, "device-plugins"), packaged: true, platform: "darwin", api: { request: async () => null }, fetch: async () => null });
  assert.equal(plugins.capability("computer-use", "computer-use.reach@1"), null);
  assert.deepEqual(plugins.list().map(({ id, status, installable }) => [id, status, installable]), [["computer-use", STATUS.notInstalled, true], ["browser-use", STATUS.notInstalled, true], ["meetings", STATUS.notInstalled, true]]);
  assert.match(plugins.state("computer-use").reason, /not installed\. Install it/);
  const offline = new DevicePlugins({ roots: [], platform: "darwin" });
  assert.match(offline.state("computer-use").reason, /not available in this build/);
});

test("a bundled plugin loads through the handshake with the host modules, and a checkout copy only in an unpackaged app", () => {
  const resources = temp("bundled");
  writePlugin(path.join(resources, "plugins"));
  const userData = temp("bundled-user");
  const packaged = new DevicePlugins({ roots: defaultRoots({ userData, resourcesPath: resources, packaged: true, checkoutRoot: temp("unused") }), packaged: true, platform: "darwin", hostModules: HOST_MODULES });
  assert.deepEqual(packaged.capability("computer-use", "computer-use.reach@1"), { from: "1.0.0", tiers: "function" });
  assert.equal(packaged.state("computer-use").status, STATUS.active);
  assert.equal(packaged.state("computer-use").source, "bundled");
  const checkout = temp("checkout");
  writePlugin(checkout);
  const ignored = new DevicePlugins({ roots: [{ dir: checkout, source: "checkout" }], packaged: true, platform: "darwin", hostModules: HOST_MODULES });
  assert.equal(ignored.load("computer-use"), null);
  const dev = new DevicePlugins({ roots: [{ dir: checkout, source: "checkout" }], packaged: false, platform: "darwin", hostModules: HOST_MODULES });
  assert.equal(dev.load("computer-use").source, "checkout");
});

test("the handshake refuses another contract, a missing capability, an unknown host module and another platform", () => {
  const dir = temp("handshake");
  const roots = [{ dir, source: "checkout" }];
  writePlugin(dir, { contract: { min: CONTRACT + 1, max: CONTRACT + 1 } });
  let plugins = new DevicePlugins({ roots, platform: "darwin", hostModules: HOST_MODULES });
  assert.equal(plugins.load("computer-use"), null);
  assert.equal(plugins.state("computer-use").status, STATUS.incompatible);
  assert.match(plugins.state("computer-use").reason, /needs a newer AgentSky/);

  fs.rmSync(dir, { recursive: true, force: true });
  writePlugin(dir, { body: 'exports.activate = () => ({ contract: 1, capabilities: {} });' });
  plugins = new DevicePlugins({ roots, platform: "darwin", hostModules: HOST_MODULES });
  assert.equal(plugins.load("computer-use"), null);
  assert.equal(plugins.state("computer-use").status, STATUS.failed);
  assert.match(plugins.state("computer-use").reason, /did not provide computer-use\.reach@1/);

  fs.rmSync(dir, { recursive: true, force: true });
  writePlugin(dir, { body: 'exports.activate = (host) => { host.module("browser-cookies"); };' });
  plugins = new DevicePlugins({ roots, platform: "darwin", hostModules: HOST_MODULES });
  assert.equal(plugins.load("computer-use"), null);
  assert.match(plugins.state("computer-use").reason, /does not provide browser-cookies/);

  fs.rmSync(dir, { recursive: true, force: true });
  writePlugin(dir);
  plugins = new DevicePlugins({ roots, platform: "linux", hostModules: HOST_MODULES });
  assert.equal(plugins.load("computer-use"), null);
  assert.equal(plugins.state("computer-use").status, STATUS.unsupported);
});

test("installing downloads through /v1, checks the digest and the Ed25519 signature, then loads the plugin", async () => {
  const { publicKey, privateKey } = keys();
  const releaseFor = (archive) => {
    const release = { id: "computer-use", version: "1.2.0", sha256: crypto.createHash("sha256").update(archive).digest("hex"), url: "https://downloads.agentsky.dev/plugins/computer-use-1.2.0.zip", key_id: "release-1" };
    return { ...release, signature: sign(privateKey, release) };
  };
  const { plugins, fetched, requests, calls } = installHarness({ releaseFor, files: { "plugin.json": manifestText(), "index.js": entryText }, trusted: { "release-1": pem(publicKey) } });
  const state = await plugins.install("computer-use");
  assert.deepEqual(requests, [["GET", "/plugins/computer-use/device-package?platform=darwin&arch=arm64&contract=1"]]);
  assert.deepEqual(fetched, ["https://downloads.agentsky.dev/plugins/computer-use-1.2.0.zip"]);
  assert.equal(calls[0][0], "/usr/bin/ditto");
  assert.equal(state.status, STATUS.active);
  assert.equal(state.source, "installed");
  assert.equal(state.removable, true);
  assert.deepEqual(plugins.capability("computer-use", "computer-use.reach@1"), { installed: true });
  assert.equal(plugins.uninstall("computer-use").status, STATUS.notInstalled);
});

test("an unsigned, wrongly signed or tampered package is never unpacked, and an installed copy changed later is not loaded", async () => {
  const { publicKey, privateKey } = keys();
  const other = keys();
  const base = (archive) => ({ id: "computer-use", version: "1.2.0", sha256: crypto.createHash("sha256").update(archive).digest("hex"), url: "https://downloads.agentsky.dev/p.zip", key_id: "release-1" });
  const cases = [
    [(archive) => base(archive), /not signed by AgentSky/],
    [(archive) => ({ ...base(archive), signature: sign(other.privateKey, base(archive)) }), /not signed by AgentSky/],
    [(archive) => { const release = { ...base(archive), sha256: "0".repeat(64) }; return { ...release, signature: sign(privateKey, release) }; }, /did not match its signature/],
  ];
  for (const [releaseFor, refusal] of cases) {
    const { plugins, calls } = installHarness({ releaseFor, files: { "plugin.json": manifestText(), "index.js": entryText }, trusted: { "release-1": pem(publicKey) } });
    await assert.rejects(plugins.install("computer-use"), refusal);
    assert.equal(calls.length, 0);
    assert.equal(plugins.state("computer-use").status, STATUS.notInstalled);
  }
  const signed = (archive) => { const release = base(archive); return { ...release, signature: sign(privateKey, release) }; };
  const mismatch = installHarness({ releaseFor: signed, files: { "plugin.json": manifestText("9.9.9"), "index.js": entryText }, trusted: { "release-1": pem(publicKey) } });
  await assert.rejects(mismatch.plugins.install("computer-use"), /not the one AgentSky described/);
  assert.equal(mismatch.plugins.state("computer-use").status, STATUS.notInstalled);

  const { plugins, userData } = installHarness({ releaseFor: signed, files: { "plugin.json": manifestText(), "index.js": entryText }, trusted: { "release-1": pem(publicKey) } });
  await plugins.install("computer-use");
  fs.writeFileSync(path.join(userData, "device-plugins", "computer-use", "package.zip"), "replaced");
  const fresh = new DevicePlugins({ roots: defaultRoots({ userData, packaged: true }), platform: "darwin", trustedKeys: { "release-1": pem(publicKey) }, hostModules: HOST_MODULES });
  assert.equal(fresh.load("computer-use"), null);
  assert.equal(fresh.state("computer-use").status, STATUS.untrusted);
});

test("a build with no pinned release key, or no API, refuses to install rather than trusting a download", async () => {
  const { plugins, fetched } = installHarness({ releaseFor: (archive) => ({ id: "computer-use", version: "1.2.0", sha256: crypto.createHash("sha256").update(archive).digest("hex"), url: "https://x.example/p.zip", key_id: "release-1", signature: "AAAA" }), files: {}, trusted: require("../src/main/device-plugin-keys.json").keys });
  await assert.rejects(plugins.install("computer-use"), /not signed by AgentSky/);
  assert.deepEqual(fetched, []);
  await assert.rejects(new DevicePlugins({ platform: "darwin" }).install("computer-use"), /not available in this build/);
});

test("turning a plugin off keeps it installed but unloaded, and turning it on loads it again", () => {
  const dir = temp("switch");
  writePlugin(dir);
  const settings = settingsStore();
  const plugins = new DevicePlugins({ roots: [{ dir, source: "checkout" }], platform: "darwin", hostModules: HOST_MODULES, settings });
  assert.ok(plugins.load("computer-use"));
  assert.equal(plugins.setEnabled("computer-use", false).status, STATUS.disabled);
  assert.deepEqual(settings.read().devicePlugins, { "computer-use": { enabled: false } });
  assert.equal(plugins.load("computer-use"), null);
  assert.equal(plugins.setEnabled("computer-use", true).status, STATUS.active);
  assert.ok(plugins.load("computer-use"));
});

test("the newest trusted copy wins, and a bundled copy wins a tie with a downloaded one", () => {
  const resources = temp("tie");
  writePlugin(path.join(resources, "plugins"), { version: "1.0.0" });
  const checkout = temp("tie-checkout");
  writePlugin(checkout, { version: "1.1.0" });
  const plugins = new DevicePlugins({ roots: [{ dir: path.join(resources, "plugins"), source: "bundled" }, { dir: checkout, source: "checkout" }], platform: "darwin", hostModules: HOST_MODULES });
  assert.equal(plugins.state("computer-use").version, "1.1.0");
});

test("the open app's source loads computer use and browser logins only through the plugin contract", () => {
  const main = path.join(__dirname, "..", "src", "main");
  const files = [];
  const walk = (dir) => { for (const entry of fs.readdirSync(dir, { withFileTypes: true })) { const full = path.join(dir, entry.name); if (entry.isDirectory()) walk(full); else if (entry.name.endsWith(".js")) files.push(full); } };
  walk(main);
  for (const file of files) {
    const text = fs.readFileSync(file, "utf8");
    assert.doesNotMatch(text, /require\(["'][^"']*(?:screen-reach|computer-use-record|\/computer-use|chrome-login-import|chrome-profile-reader|browser-data-import|browser-login-sync|browser-login-pull|browser-reach|chrome-tab|chrome-download-stream)["']\)/, path.relative(main, file));
    assert.doesNotMatch(text, /require\([^)]*device-plugins\/[a-z-]+/, path.relative(main, file));
  }
  for (const gone of ["screen-reach.js", "computer-use.js", "computer-use-record.js", "chrome-login-import.js", "chrome-profile-reader.js", "browser-data-import.js", "browser-login-sync.js", "browser-login-pull.js", "browser-reach.js", "chrome-tab.js", "chrome-download-stream.js"]) assert.equal(fs.existsSync(path.join(main, gone)), false, gone);
  const index = fs.readFileSync(path.join(main, "index.js"), "utf8");
  assert.match(index, /devicePlugins\.capability\("browser-use", "browser-use\.logins@1"\)/);
  assert.match(index, /browserLoginSync = logins\?\.createLoginSync\(/);
  assert.equal(fs.existsSync(path.join(__dirname, "..", "native", "computer-use")), false);
  assert.equal(fs.existsSync(path.join(__dirname, "..", "chrome-extension")), false);
  assert.match(index, /const chromeBridge = browserReaches\(\)\?\.createChromeBridge\(/);
});

test("packaging stages only what a plugin runs, and nothing when the closed tree is absent", () => {
  const source = temp("stage-source");
  const at = writePlugin(source);
  fs.mkdirSync(path.join(at, "test"));
  fs.writeFileSync(path.join(at, "test", "x.test.js"), "");
  fs.mkdirSync(path.join(at, "native"));
  fs.writeFileSync(path.join(at, "native", "Package.swift"), "");
  const staged = temp("staged");
  assert.deepEqual(stage({ source, staged }), ["computer-use"]);
  assert.deepEqual(fs.readdirSync(path.join(staged, "computer-use")).sort(), ["index.js", "plugin.json"]);
  const empty = temp("staged-empty");
  assert.deepEqual(stage({ source: path.join(source, "missing"), staged: empty }), []);
  assert.deepEqual(fs.readdirSync(empty), []);
  const builder = fs.readFileSync(path.join(__dirname, "..", "electron-builder.yml"), "utf8");
  assert.match(builder, /- from: build\/device-plugins\n\s+to: plugins/);
  assert.doesNotMatch(builder, /computer-use-bin/);
});

test("the official checkout's computer-use plugin loads through the same contract", { skip: !support.computerUse && support.SKIP_WITHOUT }, () => {
  const capability = support.plugins().load("computer-use");
  assert.equal(capability.manifest.contract.min <= CONTRACT && CONTRACT <= capability.manifest.contract.max, true);
  for (const name of ["createDriver", "createReach", "createRecords"]) assert.equal(typeof capability.capabilities["computer-use.reach@1"][name], "function");
  for (const name of capability.manifest.host_modules) assert.ok(Object.hasOwn(HOST_MODULES, name), name);
});

test("the official checkout's Meetings plugin loads through the same contract and answers what the app drives", { skip: !support.meetings && support.SKIP_WITHOUT }, () => {
  const notes = support.plugins().load("meetings").capabilities["meetings.notes@1"];
  for (const name of ["register", "isFollowUpChat", "followUpOutcome", "noteQuery"]) assert.equal(typeof notes[name], "function", name);
  assert.equal(notes.isFollowUpChat("not-a-meeting"), false);
});

test("the official checkout's browser-use plugin loads through the same contract", { skip: !support.browserUse && support.SKIP_WITHOUT }, () => {
  const loaded = support.plugins().load("browser-use");
  const logins = loaded.capabilities["browser-use.logins@1"];
  for (const name of ["createDataImport", "importChromeLogin", "createLoginSync", "createLoginPull"]) assert.equal(typeof logins[name], "function", name);
  const reaches = loaded.capabilities["browser-use.reach@1"];
  for (const name of ["createReach", "createChromeBridge", "createChromeTabReach", "createChromeTabShell", "installChromeHost", "chromeStoreListing", "siteOf"]) assert.equal(typeof reaches[name], "function", name);
  for (const name of loaded.manifest.host_modules) assert.ok(Object.hasOwn(HOST_MODULES, name), name);
  assert.deepEqual(support.plugins().list().map(({ id, status }) => [id, status]), [["computer-use", STATUS.active], ["browser-use", STATUS.active], ["meetings", STATUS.active]]);
});
});

coreGroup("browser-shell", () => {
// The open side of browser use (src/main/browser-shell.js): the address classifier, the local-run partition and
// the quit-time flush. These tests moved from browser-reach.test.js when the agent browser became the closed
// browser-use plugin.

const test = require("node:test");
const assert = require("node:assert/strict");

const { classifyTarget, isPrivateHost } = require("../src/main/browser-shell");

test("addresses are sorted into web pages, this Mac's own and private ones, local files and refusals", () => {
  assert.deepEqual(classifyTarget("https://example.com/a?b=1"), { ok: true, url: "https://example.com/a?b=1", key: "https://example.com", kind: "web" });
  assert.equal(classifyTarget("example.com").url, "https://example.com/");
  for (const address of ["http://localhost:3000", "http://127.0.0.1", "http://2130706433/", "http://192.168.1.4", "http://10.0.0.8", "http://172.20.1.1", "http://[::1]:8080", "http://router.local", "http://169.254.169.254/latest"]) {
    assert.equal(classifyTarget(address).kind, "private", address);
  }
  assert.equal(classifyTarget("file:///Users/me/notes.txt").kind, "file");
  for (const address of ["javascript:alert(1)", "data:text/html,hi", "chrome://settings", "ftp://example.com", "devtools://devtools", "https://me:secret@example.com"]) {
    assert.equal(classifyTarget(address).ok, false, address);
  }
  assert.equal(isPrivateHost("8.8.8.8"), false);
  assert.equal(isPrivateHost("172.32.0.1"), false);
});

test("a local run opens signed in only with the person's own browser and nothing that starts the chat signed out", () => {
  const { localRunPartition, PARTITION } = require("../src/main/browser-shell");
  assert.equal(localRunPartition(undefined), PARTITION, "a chat with no synced copy is the person's alone");
  assert.equal(localRunPartition({ browserProfile: "mine", browserLoginsBlocked: null }), PARTITION);
  const signedOut = [
    { browserProfile: "fresh", browserLoginsBlocked: null },
    { browserProfile: "mine", browserLoginsBlocked: "shared" },
    { browserProfile: "user:ann", browserLoginsBlocked: null },
    { browserProfile: "user:ann", browserLoginsBlocked: "not_shared" },
    null,
  ];
  const partitions = signedOut.map(localRunPartition);
  for (const partition of partitions) assert.match(partition, /^agentsky-signed-out-[0-9a-f-]{36}$/, "in memory: no persist: prefix");
  assert.equal(new Set(partitions).size, partitions.length, "each run gets its own");
});


test("quitting writes cookies and page storage for every partition it is given", () => {
  const { flushPartitions, PARTITION } = require("../src/main/browser-shell");
  const flushed = [];
  const session = (partition) => ({
    flushStorageData: () => flushed.push(`${partition}:storage`),
    cookies: { flushStore: async () => { flushed.push(`${partition}:cookies`); } },
  });
  flushPartitions(session, ["persist:app", PARTITION]);
  assert.deepEqual(flushed, ["persist:app:storage", "persist:app:cookies", `${PARTITION}:storage`, `${PARTITION}:cookies`]);
  assert.equal(PARTITION, "persist:agentsky-mac-browser");
  const source = require("node:fs").readFileSync(require.resolve("../src/main/index.js"), "utf8");
  assert.match(source, /flushPartitions\(\(partition\) => session\.fromPartition\(partition\), \[PARTITION, BROWSER_PARTITION\]\)/);
});
});

coreGroup("remote-control", () => {
const test = require("node:test");
const assert = require("node:assert/strict");
const { RemoteControl } = require("../src/main/remote-control");

function control(answer) {
  let stored = {};
  const asked = [];
  const remote = new RemoteControl({
    settings: { read: () => stored, write: (patch) => { stored = { ...stored, ...patch }; } },
    askPerson: async (ask) => { asked.push(ask); return answer; },
  });
  return { remote, asked };
}

test("Sky pairs as its own kind, can stop and follow up like any device, and never answers a command's question", async () => {
  const { remote, asked } = control({ allowed: true, canApprove: true });
  assert.deepEqual(await remote.pair({ controllerId: "dctl_sky", label: "Sky", code: "123456", kind: "sky" }), { accepted: true });
  assert.equal(asked[0].kind, "sky");
  const [device] = remote.state().controllers;
  assert.equal(device.kind, "sky");
  assert.equal(device.canApprove, false);
  assert.equal(remote.allows("dctl_sky"), true);

  const prompt = remote.openPrompt({ chatId: "chat-1", command: "osascript -e 'beep'" });
  assert.deepEqual(remote.answerPrompt({ promptId: prompt.id, decision: "allow", controllerId: "dctl_sky", chatId: "chat-1" }), { accepted: false, reason: "not_allowed_to_approve" });
  assert.equal(remote.openPrompts().length, 1);
  prompt.close();

  remote.touch("dctl_sky");
  assert.ok(remote.state().controllers[0].lastUsedAt);
  assert.equal(remote.forget("dctl_sky"), true);
  assert.equal(remote.allows("dctl_sky"), false);
});

test("an unknown kind is stored as a device, and a phone may still answer a command's question", async () => {
  const { remote, asked } = control(true);
  await remote.pair({ controllerId: "dctl_phone", label: "Pixel", code: "123456", kind: "robot" });
  assert.equal(asked[0].kind, "session");
  assert.deepEqual(remote.state().controllers.map(({ kind, canApprove }) => ({ kind, canApprove })), [{ kind: "session", canApprove: true }]);
  const prompt = remote.openPrompt({ chatId: "chat-1", command: "osascript -e 'beep'" });
  assert.deepEqual(remote.answerPrompt({ promptId: prompt.id, decision: "deny", controllerId: "dctl_phone", chatId: "chat-1" }), { accepted: true });
  assert.equal(await prompt.answered, false);
});
});

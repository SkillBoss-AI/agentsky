"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { personLanguage, buildArgs } = require("../src/main/local-runner");

test("the person's language is read from the script they write in", () => {
  assert.equal(personLanguage("继续测试"), "Simplified Chinese");
  assert.equal(personLanguage("這個問題怎麼做"), "Traditional Chinese");
  assert.equal(personLanguage("これを直して"), "Japanese");
  assert.equal(personLanguage("이거 고쳐줘"), "Korean");
  assert.equal(personLanguage("fix the build"), null);
  assert.equal(personLanguage("run npm test 再说"), "Simplified Chinese");
  assert.equal(personLanguage("a 字"), null, "one stray character is not enough");
});

test("a Chinese turn gives Claude Code the language setting beside the app's own settings", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lang-"));
  const settingsPath = path.join(dir, "settings.json");
  fs.writeFileSync(settingsPath, JSON.stringify({ hooks: { PreToolUse: [] } }));
  const { args } = buildArgs("claude_code", { text: "看一下这些文件", folder: dir, settingsPath });
  const used = args[args.indexOf("--settings") + 1];
  assert.notEqual(used, settingsPath);
  assert.deepEqual(JSON.parse(fs.readFileSync(used, "utf8")), { hooks: { PreToolUse: [] }, language: "Simplified Chinese" });
  const english = buildArgs("claude_code", { text: "look at these files", folder: dir, settingsPath }).args;
  assert.equal(english[english.indexOf("--settings") + 1], settingsPath);
});

test("a question or a check of understanding is answered in the chat, not built", () => {
  const { resultsGuidance } = require("../src/main/local-runner");
  assert.match(resultsGuidance("https://agentsky.dev"), /When the person asks a question, checks that you understood, or asks what you think or how something would work, answer in the chat; build, edit files or run long jobs only when they ask you to do it\./);
});

test("the guidance acts on instructions, keeps agreement in the plan, and answers research first", () => {
  const { resultsGuidance } = require("../src/main/local-runner");
  const text = resultsGuidance("https://agentsky.dev");
  assert.match(text, /When they tell you to make, change or set up something, do it: pick the reasonable reading, say the assumption in one line, and ask only before a step that cannot be undone\./);
  assert.match(text, /When they agree with or approve a plan, update the plan in the chat \(or its document\) and wait for them to ask for the build\./);
  assert.match(text, /Behind a sign-in wall, try public sources first/);
  assert.match(text, /When they say they misunderstood or want the earlier version back, put it back without asking\./);
  assert.match(text, /Before you start helpers, a long search or a long build, first write in the chat what you can already say and what you are about to do/);
  assert.match(text, /For research, answer the core question first from the code you have read \(and what you know\), then dig deeper/);
  assert.match(text, /When the question is about code, files or an app in the working folder, read the relevant parts first and point to them \(file:line\) instead of answering from memory\./);
  assert.match(text, /If doing it needs code, an account or access you do not have here, say so in your first line/);
});

test("a mixed Chinese and English message pins the reply language in the system prompt too", () => {
  const { buildArgs } = require("../src/main/local-runner");
  const { args } = buildArgs("claude_code", { text: "agentsky plugin页面你去macapp看看 很乱 很多agentky logo 你弄好", folder: "/tmp/x", streamInput: true });
  const prompt = args[args.indexOf("--append-system-prompt") + 1];
  assert.match(prompt, /The person writes in Simplified Chinese: write every reply and progress note in Simplified Chinese/);
  const plain = buildArgs("claude_code", { text: "fix the plugin page", folder: "/tmp/x", streamInput: true }).args;
  assert.doesNotMatch(plain[plain.indexOf("--append-system-prompt") + 1], /The person writes in/);
});

test("the guidance keeps to what was asked, keeps promises, keeps old versions and stays out of unrelated files", () => {
  const { resultsGuidance } = require("../src/main/local-runner");
  const text = resultsGuidance("https://agentsky.dev");
  assert.match(text, /Do what was asked first and report it; offer extras/);
  assert.match(text, /When you say you will do something once helpers return or later, do it in that report or say plainly that you dropped it\./);
  assert.match(text, /keep the earlier version beside it so it can be restored\./);
  assert.match(text, /Open only the files, folders and credentials the person pointed you to or the task needs/);
});


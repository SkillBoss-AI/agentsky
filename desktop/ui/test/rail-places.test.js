"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const read = (file) => fs.readFileSync(path.join(__dirname, "../src", file), "utf8");
const say = (text, values = {}) => text.replace(/\{(\w+)\}/g, (_, name) => String(values[name]));

test("the Chats page groups chats under Needs you and the day each changed; a failed run sits under its day", async () => {
  const { chatGroups } = await import("../src/web-chat-status.mjs");
  const now = new Date(2026, 10, 12, 15, 0).getTime();
  const at = (days, hours = 0) => new Date(2026, 10, 12 - days, 12 - hours).toISOString();
  const rows = [
    { id: "ask", state: "needs_you", updatedAt: at(3) },
    { id: "broke", state: "failed", updatedAt: at(0) },
    { id: "run", state: "running", updatedAt: at(0, 2) },
    { id: "late", state: "done", updatedAt: at(1) },
    { id: "old", state: null, updatedAt: at(9) },
  ];
  const groups = chatGroups(rows, (row) => row, now);
  assert.deepEqual(groups.map((group) => [group.label, group.rows.map((row) => row.id)]), [
    ["Needs you", ["ask"]], ["Today", ["broke", "run"]], ["Yesterday", ["late"]], ["Earlier", ["old"]],
  ]);
  assert.deepEqual(chatGroups([], (row) => row, now), [], "an empty heading is left out");
  const page = read("chats-home.mjs");
  assert.match(page, /chatGroups\(shown, \(row\) => row\)/);
  assert.match(page, /class="search chats-home-search"/, "the page has a search over its chats");
  assert.match(page, /<\$\{SkeletonRows\} rows=\$\{6\}/, "it loads as rows, not a Loading line");
  const css = read("styles/library.css");
  assert.match(css, /\.chats-home-open \{[^}]*height: 36px;/, "one 36px line per chat");
});

test("a run's line names a step it has no words for by its tool, and a wait for an agent says so", async () => {
  const { workRunTitle } = await import("../src/web-work-summary.mjs");
  const title = (steps) => workRunTitle(steps.map((rawName) => ({ family: rawName, rawName })), say, ", ");
  assert.equal(workRunTitle([{ family: "delegate", rawName: "Task" }, { family: "delegate", rawName: "spawn_agent" }, { family: "wait", rawName: "wait" }], say, ", "), "Ran 2 agents, waited for an agent");
  assert.equal(title(["TaskOutput"]), "Used TaskOutput");
  assert.equal(title(["lint_check", "lint_check"]), "Used lint check 2 times");
  assert.equal(title(["one_tool", "other_tool"]), "Took 2 steps", "several different unknown tools are still counted");
});

test("a chat on this Mac asking to run a command reads as waiting for the person, in the rail and in its live line", () => {
  const approvals = read("local-approvals.mjs");
  assert.match(approvals, /bridge\.on\("remoteControl:changed", take\)/, "the waiting commands are the shell's open prompts");
  const transcript = read("transcript.mjs");
  assert.match(transcript, /const waitingFor = working && chat\?\.local \? approvals\.get\(chat\.id\) : undefined;/);
  assert.match(transcript, /waitingFor !== undefined \? t\("Waiting for you"\)/, "the live line says it waits on the person, not the running step");
  assert.match(transcript, /waitingFor !== undefined \? null : working \? html`<\$\{WorkTime\}/, "a wait shows no running timer");
  assert.match(transcript, /waitingFor !== undefined \? html`<\$\{LocalApprovalCard\} chatId=\$\{chat\.id\} \/>`/, "the question is the Ask card in the transcript");
  assert.match(approvals, /<\$\{AskCard\} form="confirm"/, "the one Ask card, in its confirm form");
  assert.match(approvals, /bridge\.remoteControl\.answerHere/, "Allow and Deny answer the shell's open prompt");
});

test("a waiting command's Ask card asks once, shows the command once in monospace, says what it does in plain words, and puts Deny before the filled Allow", async () => {
  const { approvalCardWords } = await import("../src/local-approval-model.mjs");
  const deletes = approvalCardWords({ command: "rm -rf dist && npm test", reaches: null, undoable: false, mode: "manual" }, say);
  assert.equal(deletes.title, "Allow this command?");
  assert.deepEqual(deletes.summary, [{ label: "Command", value: "rm -rf dist && npm test", code: true }, { label: "What it does", value: "It deletes or overwrites files or git history that may not come back." }]);
  assert.equal(deletes.status, "It runs once. This chat is on Ask each time, so commands that delete files ask first.", "the card names the chat's mode in the picker's words");
  assert.doesNotMatch(deletes.status, /\bAuto\b|\bManual\b|\bBypass\b/);
  assert.equal(approvalCardWords({ command: "rm -rf dist", reaches: null, undoable: false }, say).status, "It runs once. The agent asks again for every command like it.", "an unknown mode is not guessed");
  const controls = approvalCardWords({ command: "osascript -e x", reaches: ["control other apps on your Mac", "read or change your clipboard"], undoable: true }, say);
  assert.equal(controls.summary[1].value, "It can control other apps on your Mac, read or change your clipboard, outside the apps you allowed for computer use.");
  assert.match(controls.status, /Touch ID/);
  assert.deepEqual([controls.deny, controls.allow], ["Deny", "Allow"]);
});

test("the palette opens its first chats with ⌘1–⌘9 and lists each chat by its title alone", () => {
  const palette = read("palette.mjs");
  assert.match(palette, /if \(!event\.metaKey \|\| event\.ctrlKey \|\| event\.altKey \|\| event\.shiftKey\) return null;/);
  assert.doesNotMatch(palette, /⌃\$\{/, "no ⌃ glyphs are drawn");
  assert.doesNotMatch(palette, /label\(row\)|age\(row\)/, "no agent or age beside a chat");
});

test("an update waiting in the rail is a neutral line with Restart; its version is in the tooltip", () => {
  const update = read("rail-update.mjs");
  const ready = update.slice(update.indexOf("data-update-ready"));
  assert.doesNotMatch(update.slice(update.lastIndexOf("<${StatusBar}")), /tone="info"/);
  assert.match(ready, /data-update-restart onClick=\$\{\(\) => void bridge\.app\.restartToUpdate\(\)\}>\$\{t\("Restart"\)\}/);
  assert.doesNotMatch(update.slice(update.lastIndexOf("<${StatusBar}")), /detail=/, "the version is not a second line");
});

test("runs are named, and offered Stop, only once the platform says who started them", () => {
  const runs = read("run-streams.mjs");
  assert.match(runs, /known: settled \|\| !sessionId \|\| !read,/);
  assert.match(runs, /if \(shown\.length === 0 \|\| !known\) return null;/);
  assert.match(read("views.mjs"), /sessionRuns\.runs\.length < 2 \|\| !sessionRuns\.known \? null/);
  assert.match(read("request-cards.mjs"), /if \(open && question\.requiredUserId && runs && !runs\.known\)/, "who may answer is not guessed either");
});

test("a hover card's title wraps to four lines instead of cutting off", () => {
  const css = read("styles/tooltip.css");
  assert.match(css, /\.ui-hover-card-title strong \{[^}]*-webkit-line-clamp: 4;/);
});

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { RemoteControl, chatReport } = require("../src/main/remote-control");
const { macPromptOf } = require("../src/main/library");

function control(answer) {
  let stored = {};
  return new RemoteControl({
    settings: { read: () => stored, write: (patch) => { stored = { ...stored, ...patch }; } },
    askPerson: async () => answer,
  });
}

test("a chat app answers a command only when the person ticked Can also approve commands at pairing", async () => {
  const unticked = control({ allowed: true, canApprove: false });
  assert.deepEqual(await unticked.pair({ controllerId: "dctl_slack", label: "Slack", code: "123456", kind: "channel" }), { accepted: true });
  assert.equal(unticked.state().controllers[0].kind, "channel");
  const waiting = unticked.openPrompt({ chatId: "c1", command: "osascript -e 1" });
  assert.deepEqual(unticked.answerPrompt({ promptId: waiting.id, decision: "allow", controllerId: "dctl_slack", chatId: "c1" }), { accepted: false, reason: "not_allowed_to_approve" });

  const ticked = control({ allowed: true, canApprove: true });
  await ticked.pair({ controllerId: "dctl_lark", label: "Lark", code: "654321", kind: "channel" });
  const prompt = ticked.openPrompt({ chatId: "c1", command: "osascript -e 1" });
  assert.deepEqual(ticked.answerPrompt({ promptId: prompt.id, decision: "deny", controllerId: "dctl_lark", chatId: "c1" }), { accepted: true });
  assert.equal(await prompt.answered, false);
});

test("the person at the Mac answers a waiting command from the Ask list as from its card", async () => {
  const remote = control(true);
  const prompt = remote.openPrompt({ chatId: "c1", command: "osascript -e 1" });
  assert.deepEqual(remote.answerHere({ promptId: prompt.id, decision: "allow", chatId: "c1" }), { accepted: true });
  assert.equal(await prompt.answeredHere, true);
  assert.deepEqual(remote.answerHere({ promptId: prompt.id, decision: "allow", chatId: "c1" }), { accepted: false, reason: "prompt_gone" });
  assert.deepEqual(remote.openPrompts(), []);
});

test("the Mac tells the relay it can pair a chat app", () => {
  assert.equal(chatReport({ enabled: true, chats: [], sessionFor: () => null, running: () => false }).channel_controllers, true);
});

test("an Ask that is a command waiting on this Mac names its prompt", () => {
  const id = (ref) => `ai_${Buffer.from(JSON.stringify(ref)).toString("base64url")}`;
  assert.equal(macPromptOf(id({ type: "request", taskId: "t", requestId: "prm_abc" })), "prm_abc");
  assert.equal(macPromptOf(id({ type: "request", taskId: "t", requestId: "toolu_1" })), null);
  assert.equal(macPromptOf("ai_not-json"), null);
  assert.equal(macPromptOf(42), null);
});

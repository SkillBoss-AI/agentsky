"use strict";

// An agent-set goal runs turns in the chat's folder without asking again, so set_local_chat_goal is scoped like
// continuing that chat: the captured permit must cover the chat's folder, and a permit that does not changes nothing.
// Moved here from this-mac-host.test.js when the test diet removed that file (#5316's fix, kept as permission coverage).
const test = require("node:test");
const assert = require("node:assert/strict");
const hostTools = require("../src/main/local-tools/host-tools");

function goalHost() {
  const calls = [];
  const record = (name, value) => (...args) => { calls.push([name, ...args]); return typeof value === "function" ? value(...args) : value; };
  const chats = [{ chatId: "c1", agent: "claude_code", folder: "/Users/me/site", title: "Fix the build", updatedAt: 1_760_000_000_000, cliSessionId: "s-1" }];
  const goal = { objective: "Ship it", status: "active", iteration: 0, max_iterations: 20 };
  const host = {
    listChats: () => chats,
    running: () => false,
    chatGoal: {
      read: record("readGoal", goal),
      set: record("setGoal", async (_chatId, objective) => ({ ...goal, objective })),
      pause: record("pauseGoal", { ...goal, status: "paused" }),
      resume: record("resumeGoal", async () => goal),
      clear: record("clearGoal", null),
    },
  };
  return { host, calls, chat: chats[0] };
}

const permit = (chat, allowed) => ({
  current: () => true,
  authorization: { workspace: chat.workspace ?? null, ownerId: chat.ownerUserId },
  pathAllowed: () => allowed,
  destinationAllowed: () => true,
  folderRoots: [chat.folder],
  hasAuthority: () => true,
});

test("a goal set under a captured permit is bound to the chat folder and refused outside it", async () => {
  const { host, calls, chat } = goalHost();
  const scopes = [];
  const granted = await hostTools.callTool("set_local_chat_goal", { chat_id: chat.chatId, action: "set", objective: "Ship it" }, {
    host, confirm: () => assert.fail("captured permit must not prompt"), authorize: async (scope) => { scopes.push(scope); return permit(chat, true); },
  });
  assert.equal(granted.isError, undefined);
  assert.deepEqual(scopes[0].folders, [chat.folder]);
  const before = calls.length;
  const outside = await hostTools.callTool("set_local_chat_goal", { chat_id: chat.chatId, action: "resume" }, {
    host, confirm: () => assert.fail("captured permit must not prompt"), authorize: async () => permit(chat, false),
  });
  assert.equal(outside.isError, true);
  assert.match(outside.content[0].text, /outside what Settings/);
  assert.equal(calls.length, before, "no goal change outside the granted folders");
});

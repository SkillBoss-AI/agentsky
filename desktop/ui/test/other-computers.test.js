"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");

test("another computer's line says how many of its chats are here and how many have files in the cloud", async () => {
  const { otherComputerLine } = await import("../src/settings-sync-model.mjs");
  assert.equal(otherComputerLine({ machine: "Work", chats: 1, with_files: 0 }), "1 chat, none with files in the cloud");
  assert.equal(otherComputerLine({ machine: "Work", chats: 4, with_files: 4 }), "4 chats, all with files in the cloud");
  assert.equal(otherComputerLine({ machine: "Work", chats: 12, with_files: 5 }), "12 chats, 5 with files in the cloud");
});

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { lastGoodRead } = require("../src/main/local-gateway");

const stall = () => Promise.reject(Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" }));

test("a stalled read retries once before failing", async () => {
  let calls = 0;
  const value = await lastGoodRead(() => (calls += 1) === 1 ? stall() : Promise.resolve({ models: ["opus"] }), "1:claude_code", new Map());
  assert.deepEqual(value, { models: ["opus"] });
  assert.equal(calls, 2);
});

test("the picker keeps the last list when the API stalls twice", async () => {
  const kept = new Map();
  await lastGoodRead(() => Promise.resolve({ models: ["opus", "sonnet"] }), "1:claude_code", kept);
  assert.deepEqual(await lastGoodRead(stall, "1:claude_code", kept), { models: ["opus", "sonnet"] });
});

test("nothing kept for this account and agent still fails, so the composer offers Try again", async () => {
  const kept = new Map([["1:codex", { models: ["gpt"] }]]);
  await assert.rejects(lastGoodRead(stall, "2:codex", kept), /timeout/);
  await assert.rejects(lastGoodRead(stall, "1:claude_code", kept), /timeout/);
});

"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");

const words = (word, values = {}) => word.replace(/\{(\w+)\}/g, (_, name) => values[name] ?? "");
const age = (at) => `age(${at})`;

test("the ask says what of the working folder comes along once that is known", async () => {
  const { askStatus } = await import("../src/mac-unavailable-ask-model.mjs");
  assert.equal(askStatus({ question: "?" }, "Costs", words, age), "Costs");
  assert.equal(askStatus({ question: "?", folder: null }, "Costs", words, age), "Costs · Starts from the conversation. Files on the Mac stay there.");
  assert.equal(askStatus({ question: "?", folder: { storedAt: "2026-11-13T08:00:00.000Z" } }, "Costs", words, age), "Costs · Brings your Mac's files as of age(2026-11-13T08:00:00.000Z)");
});

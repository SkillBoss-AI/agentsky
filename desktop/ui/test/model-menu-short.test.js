"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

test("a long grouped model menu shows the recommended models and the chosen one, with the rest behind More", async () => {
  const { shortList } = await import(pathToFileURL(path.join(__dirname, "..", "src", "composer-state.mjs")).href);
  const entry = (value, group) => ({ value, name: value, group });
  const recommended = ["opus", "sonnet", "haiku"].map((v) => entry(v, "Recommended"));
  const rest = Array.from({ length: 40 }, (_, i) => entry(`m${i}`, i % 2 ? "OpenAI" : "DeepSeek"));
  const all = [...recommended, ...rest];
  assert.deepEqual(shortList(all, "opus", 8).map((e) => e.value), ["opus", "sonnet", "haiku"]);
  assert.deepEqual(shortList(all, "m7", 8).map((e) => e.value), ["opus", "sonnet", "haiku", "m7"]);
  assert.equal(shortList(recommended, "opus", 8), recommended, "a short list is left whole");
  assert.equal(shortList(all, "opus", 0), all, "no limit, no change");
});

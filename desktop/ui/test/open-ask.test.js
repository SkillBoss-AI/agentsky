"use strict";

// "Did this do the job?" asks about a finished turn, so it waits while the turn's own Ask is still open: a question,
// a browser hand-off or a credential request the person has not answered.

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const load = () => import(pathToFileURL(path.join(__dirname, "..", "src", "thread.mjs")).href);
const scenarios = () => import(pathToFileURL(path.join(__dirname, "..", "scripts", "preview-scenarios.mjs")).href);

const rowsOf = async (name) => {
  const { mergeHistory, emptyThread, layout } = await load();
  const { SCENARIOS } = await scenarios();
  const history = SCENARIOS[name].answers["sessions.history"];
  return layout(mergeHistory(emptyThread(), history.events, history.session).items);
};

test("a browser hand-off the person has not finished is an open Ask", async () => {
  const { isOpenAsk } = await load();
  const rows = await rowsOf("browser-handoff");
  assert.ok(rows.some((row) => row.kind === "agent"), "the turn has a reply");
  assert.ok(rows.some(isOpenAsk), "the hand-off still waits on the person");
});

test("a credential request with no answer is an open Ask", async () => {
  const { isOpenAsk } = await load();
  const rows = await rowsOf("ask-fill-secret");
  assert.ok(rows.some(isOpenAsk));
});

test("an answered, cancelled or expired question is not open", async () => {
  const { isOpenAsk } = await load();
  assert.equal(isOpenAsk({ kind: "question", question: {}, answer: "Publish" }), false);
  assert.equal(isOpenAsk({ kind: "question", question: {}, cancelled: true }), false);
  assert.equal(isOpenAsk({ kind: "question", question: { expired: true } }), false);
  assert.equal(isOpenAsk({ kind: "question", question: {} }), true);
  assert.equal(isOpenAsk({ kind: "secret", answered: true }), false);
  assert.equal(isOpenAsk({ kind: "agent" }), false);
});

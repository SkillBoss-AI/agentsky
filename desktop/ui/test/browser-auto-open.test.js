"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const load = () => import(pathToFileURL(path.join(__dirname, "..", "src", "panel-model.mjs")).href);

test("the browser view opens by itself once, when a live turn starts browsing, never for history", async () => {
  const { browserAutoOpen, browserSteps } = await load();
  const opened = new Set();
  const step = (name) => ({ kind: "tool", name });
  assert.equal(browserSteps([step("browser_navigate"), step("Bash"), { kind: "message" }, step("browser-click")]), 2);
  // Opening a chat whose history already browsed: nothing opens.
  let reading = browserAutoOpen(null, { chatId: "c1", steps: 3, running: false }, opened);
  assert.equal(reading.open, false);
  // A new browser step while the turn runs: opens once.
  reading = browserAutoOpen(reading.seen, { chatId: "c1", steps: 4, running: true }, opened);
  assert.equal(reading.open, true);
  opened.add("c1");
  reading = browserAutoOpen(reading.seen, { chatId: "c1", steps: 5, running: true }, opened);
  assert.equal(reading.open, false, "not a second time");
  // Another chat, history only, then a step that arrives after the turn ended: nothing.
  reading = browserAutoOpen(reading.seen, { chatId: "c2", steps: 0, running: false }, opened);
  reading = browserAutoOpen(reading.seen, { chatId: "c2", steps: 1, running: false }, opened);
  assert.equal(reading.open, false);
  assert.deepEqual(browserAutoOpen(reading.seen, { chatId: null, steps: 0, running: true }, opened), { seen: null, open: false });
});

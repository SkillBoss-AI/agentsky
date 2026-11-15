"use strict";
// The view contract on the Mac, generated from the web's (web-view-contract.mjs): a view meant for another app is not
// listed in the panel, and closing a document that holds an unsaved draft asks first, with the web's words, and
// forgets the draft only when the person chooses to close it anyway.
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

test("a view not for the Mac is not listed; one for the Mac, or for every app, is", async () => {
  const { launcherViews } = await import("../src/dock-model.mjs");
  const tools = [
    { id: "web-only", optIn: true, hosts: ["web"] },
    { id: "everywhere", optIn: true },
    { id: "mac-only", optIn: true, hosts: ["mac"] },
  ];
  assert.deepEqual(launcherViews(tools, { chat: { id: "chat-1" } }).map((view) => view.id), ["everywhere", "mac-only"]);
});

test("closing a document with an unsaved draft asks; Cancel keeps it, closing anyway forgets the draft, a saved one closes at once", () => {
  const run = spawnSync(process.execPath, [path.join(__dirname, "support", "render-dock-close.mjs")], { encoding: "utf8", timeout: 60_000 });
  assert.equal(run.status, 0, run.stderr);
  const out = JSON.parse(run.stdout.slice(run.stdout.indexOf("{")));
  assert.equal(out.asked.shown, "draft", "the document stays while the question is open");
  assert.match(out.asked.question, /Discard unsaved changes\?/);
  assert.deepEqual(out.asked.discarded, []);
  assert.equal(out.kept.shown, "draft");
  assert.equal(out.kept.question, null);
  assert.match(out.askedOnEscape.question ?? "", /Discard unsaved changes\?/, "Esc asks the same question");
  assert.deepEqual(out.discardedAndClosed.discarded, ["artifact:draft"]);
  assert.equal(out.discardedAndClosed.question, null);
  assert.notEqual(out.discardedAndClosed.shown, "draft");
  assert.equal(out.savedClosed.question, null, "a saved document closes without a question");
  assert.notEqual(out.savedClosed.shown, "saved");
});

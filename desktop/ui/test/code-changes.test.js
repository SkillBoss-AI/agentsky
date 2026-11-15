"use strict";

// The Mac's changed files (diff-model.mjs over the model generated from the web's,
// web-code-changes.mjs) for the fixture turn the web's tests read: the same paths,
// +N −M and hunks as the web's Code panel.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const FIXTURE = path.join(__dirname, "..", "..", "..", "ts", "packages", "uikit-components", "src", "code-changes-fixture.json");
const noWeb = fs.existsSync(FIXTURE) ? false : "the shared fixture is not beside this checkout";
const load = () => import(pathToFileURL(path.join(__dirname, "..", "src", "diff-model.mjs")).href);
const item = (call, outcome = "ok") => ({ kind: "tool", key: `tool:${call.callId}`, name: call.name, args: call.args, outcome });

test("the Mac lists the fixture turn's paths, +N −M and hunks, the same as the web", { skip: noWeb }, async () => {
  const { changedFiles } = await load();
  const fixture = JSON.parse(fs.readFileSync(FIXTURE, "utf8"));
  assert.deepEqual(changedFiles(fixture.calls.map((call) => item(call))), fixture.files);
});

test("the Mac leaves out a failed edit", { skip: noWeb }, async () => {
  const { changedFiles } = await load();
  const fixture = JSON.parse(fs.readFileSync(FIXTURE, "utf8"));
  const edit = fixture.calls.find((call) => call.callId === "call-edit");
  assert.deepEqual(changedFiles([item(edit, "error")]), []);
});

"use strict";

// The Mac app's local core suite: the shell tests for the everyday journeys
// (sign-in, chats, local Claude Code and Codex, their recorded traces, sync and
// continuity, lending this Mac, settings, the shell), grouped in
// test/core-suite.json. It needs no install, helper, Electron, macOS or network.
//
//   node scripts/core-suite.js                 every group
//   node scripts/core-suite.js traces sign-in  only these groups
//   node scripts/core-suite.js --list          the groups and their files

const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const desktop = path.join(__dirname, "..");
const groups = JSON.parse(fs.readFileSync(path.join(desktop, "test", "core-suite.json"), "utf8"));
const args = process.argv.slice(2);

const unknown = args.filter((name) => name !== "--list" && !groups[name]);
if (unknown.length) {
  console.error(`Unknown group: ${unknown.join(", ")}. Groups: ${Object.keys(groups).join(", ")}`);
  process.exit(2);
}
const chosen = args.filter((name) => groups[name]);
const names = chosen.length ? chosen : Object.keys(groups);
const files = names.flatMap((name) => groups[name].map((test) => `test/${test}.test.js`));

const missing = files.filter((file) => !fs.existsSync(path.join(desktop, file)));
const repeated = files.filter((file, index) => files.indexOf(file) !== index);
if (missing.length || repeated.length) {
  for (const file of missing) console.error(`core-suite.json names a test that does not exist: ${file}`);
  for (const file of repeated) console.error(`core-suite.json names a test twice: ${file}`);
  process.exit(2);
}

if (args.includes("--list")) {
  for (const name of names) console.log(`${name}\n  ${groups[name].join("\n  ")}`);
  process.exit(0);
}

const run = spawnSync(process.execPath, [path.join(__dirname, "node-test.js"), ...files], { cwd: desktop, stdio: "inherit" });
process.exit(run.status ?? 1);

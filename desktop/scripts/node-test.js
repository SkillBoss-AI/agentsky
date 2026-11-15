"use strict";

// Runs `node --test` with every temporary directory the tests make kept under
// one root that is removed when the run ends. Tests call os.tmpdir() freely and
// rarely clean up; on a machine where agents run the suite all day that left
// thousands of fixture folders in the user's temp directory.
//
// The root sits in /tmp, not os.tmpdir(): tests open Unix sockets under their
// temp folders, and the macOS per-user temp directory leaves too few of the 103
// path bytes a socket may use once another folder is nested inside it.
//
//   node scripts/node-test.js "test/*.test.js"   any `node --test` arguments

const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const root = fs.mkdtempSync(path.join(fs.realpathSync("/tmp"), "agentsky-test-"));
let status = 1;
try {
  const env = { ...process.env, TMPDIR: root, TMP: root, TEMP: root };
  const run = spawnSync(process.execPath, ["--test", ...process.argv.slice(2)], { stdio: "inherit", env });
  if (run.error) throw run.error;
  status = run.status ?? 1;
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
process.exit(status);

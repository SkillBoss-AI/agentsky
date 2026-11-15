"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const repo = path.resolve(__dirname, "../..");
const sources = [
  "desktop/scripts/sync-subscription-adapter.js",
  "desktop/src/main/subscription-adapter.cjs",
  "desktop/src/shared/subscription-models.json",
  "desktop/resources/subscription-adapter-source.json",
  "desktop/resources/subscription-adapter-LICENSE",
  "py/agent/core/src/agent/core/subscription-adapter.cjs",
  "py/agent/core/src/agent/core/CLIProxyAPI-LICENSE",
  "ts/packages/spec/src/index.ts",
];

// The open-source export has no py/agent (the harness runtime is closed): the desktop's committed adapter copy is
// then the source, and the sync check only requires it to be present.
const closedSource = "py/agent/core/src/agent/core/subscription-adapter.cjs";
const exported = !fs.existsSync(path.join(repo, closedSource));

test("an export without the closed harness runtime keeps the committed adapter and refuses one that is missing", { skip: !exported && "py/agent is in this checkout" }, t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "adapter-open-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const source of sources.filter(file => !file.startsWith("py/agent/"))) {
    fs.mkdirSync(path.dirname(path.join(root, source)), { recursive: true });
    fs.copyFileSync(path.join(repo, source), path.join(root, source));
  }
  const run = () => spawnSync(process.execPath, [path.join(root, sources[0]), "--check"], { encoding: "utf8" });
  assert.equal(run().status, 0, run().stderr);
  fs.rmSync(path.join(root, "desktop/src/main/subscription-adapter.cjs"));
  const refused = run();
  assert.notEqual(refused.status, 0);
  assert.match(refused.stderr, /Missing committed subscription resource: src\/main\/subscription-adapter\.cjs/);
});

test("the exported source rebuilds its adapter from the public revision pin without a deployment workflow", { skip: exported && "the export has no py/agent" }, t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "adapter-export-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const source of sources) {
    fs.mkdirSync(path.dirname(path.join(root, source)), { recursive: true });
    fs.copyFileSync(path.join(repo, source), path.join(root, source));
  }
  const run = () => spawnSync(process.execPath, [path.join(root, sources[0]), "--check"], { encoding: "utf8" });
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  const pin = path.join(root, "desktop/resources/subscription-adapter-source.json");
  fs.writeFileSync(pin, JSON.stringify({ revision: "unversioned" }));
  const refused = run();
  assert.notEqual(refused.status, 0);
  assert.match(refused.stderr, /Missing pinned subscription executor revision/);
});

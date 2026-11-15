"use strict";

// Fails when a copy desktop/ keeps of web code no longer matches its source under ts/ (and brand/brand.json).
//
// Every scripts/sync-*.js here and in ui/scripts writes one such copy and takes --check. This runs each of them with
// --check and lists every stale copy at once, instead of letting `build:ui` regenerate them silently before the tests
// (which is how a stale commit used to pass). desktop-tests runs it before it builds; desktop-copies regenerates and
// pushes the copies on a PR from this repository.
//
//   node scripts/check-copies.js

const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const DESKTOP = path.join(__dirname, "..");
const FOLDERS = [path.join(DESKTOP, "scripts"), path.join(DESKTOP, "ui", "scripts")];

/** Every sync script, as its folder and file name, in a stable order. */
function syncScripts(folders = FOLDERS) {
  return folders.flatMap((folder) => fs.readdirSync(folder).filter((name) => /^sync-[\w-]+\.js$/.test(name)).sort().map((name) => ({ folder, name })));
}

/** Runs each script's --check with `run(script) → { status, output }` and returns the ones that failed. */
function staleCopies(scripts, run) {
  const stale = [];
  for (const script of scripts) {
    const { status, output } = run(script);
    if (status !== 0) stale.push({ ...script, output: String(output ?? "").trim() });
  }
  return stale;
}

function runNode({ folder, name }) {
  const result = spawnSync(process.execPath, [path.join(folder, name), "--check"], { cwd: path.dirname(folder), encoding: "utf8", env: { ...process.env, NODE_NO_WARNINGS: "1" } });
  return { status: result.status, output: `${result.stdout ?? ""}${result.stderr ?? ""}` };
}

function main() {
  const scripts = syncScripts();
  const stale = staleCopies(scripts, runNode);
  for (const { folder, name, output } of stale) {
    console.log(`::error::${path.relative(DESKTOP, path.join(folder, name))} --check failed${output ? `: ${output.split("\n").slice(-3).join(" ")}` : ""}`);
  }
  if (stale.length) {
    console.log(`${stale.length} of ${scripts.length} synced copies are stale. Run: cd desktop && npm run sync:web (and node scripts/sync-brand.js, node scripts/sync-plugin-manifests.js)`);
    return 1;
  }
  console.log(`All ${scripts.length} synced copies match their sources.`);
  return 0;
}

if (require.main === module) process.exit(main());

module.exports = { syncScripts, staleCopies, FOLDERS };

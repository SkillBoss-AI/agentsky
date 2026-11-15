"use strict";

// Stages the closed device plugins this checkout has (../device-plugins/<id>) into build/device-plugins/, which
// electron-builder bundles as Contents/Resources/plugins/ (electron-builder.yml). Only what a plugin runs is
// copied: plugin.json, its entry, src/, bin/ and the upstream licence of its native code; never its tests or
// native sources. With no closed tree (the
// open-source export) the folder is left empty and the app shows each plugin as installable.

const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const SOURCE = path.join(ROOT, "..", "device-plugins");
const STAGED = path.join(ROOT, "build", "device-plugins");
const SHIPPED = ["plugin.json", "index.js", "src", "bin", "chrome-extension", "native/LICENSE", "native/NOTICE"];

function stage({ source = SOURCE, staged = STAGED } = {}) {
  fs.rmSync(staged, { recursive: true, force: true });
  fs.mkdirSync(staged, { recursive: true });
  const ids = [];
  let entries = [];
  try { entries = fs.readdirSync(source, { withFileTypes: true }); } catch {}
  for (const entry of entries) {
    if (!entry.isDirectory() || !fs.existsSync(path.join(source, entry.name, "plugin.json"))) continue;
    for (const part of SHIPPED) {
      const from = path.join(source, entry.name, part);
      if (fs.existsSync(from)) fs.cpSync(from, path.join(staged, entry.name, part), { recursive: true });
    }
    ids.push(entry.name);
  }
  return ids;
}

if (require.main === module) console.log(`Staged device plugins: ${stage().join(", ") || "none"}.`);

module.exports = { stage, SHIPPED };

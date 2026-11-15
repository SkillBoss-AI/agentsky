"use strict";

// The closed Meetings device plugin as a test of the open app sees it: loaded from this checkout's
// ../device-plugins/meetings and bound to the app's real host modules, as src/main/device-plugins.js binds it. In a
// checkout without it (the open-source export) `available` is false and a test that needs it skips with SKIP_WITHOUT.

const fs = require("node:fs");
const path = require("node:path");
const { ROOT, SKIP_WITHOUT } = require("./device-plugins");
const { HOST_MODULES } = require("../../src/main/device-plugin-host");

const DIR = path.join(ROOT, "meetings");
const available = fs.existsSync(path.join(DIR, "plugin.json"));
if (available) require(path.join(DIR, "src", "host")).bind({ contract: 1, module: (name) => HOST_MODULES[name] });

module.exports = {
  available,
  SKIP_WITHOUT,
  /** One of the plugin's modules (`""` its register entry), required as the plugin's own tests require it. */
  meetingsModule: (name = "") => require(path.join(DIR, "src", name)),
  /** A file of the plugin's source, for a test that reads it. */
  meetingsFile: (name) => path.join(DIR, "src", name),
};

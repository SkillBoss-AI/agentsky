"use strict";

// The closed device plugins as a test of the open app sees them: loaded from this checkout's ../device-plugins
// through the same contract the app uses (src/main/device-plugins.js), or null in a checkout without them (the
// open-source export). A test that needs a plugin's real behaviour skips with SKIP_WITHOUT when it is null.

const path = require("node:path");
const { DevicePlugins } = require("../../src/main/device-plugins");
const { HOST_MODULES } = require("../../src/main/device-plugin-host");

// AGENTSKY_DEVICE_PLUGINS_ROOT=<empty dir> runs the suite as the open-source build sees it, without the plugins.
const ROOT = process.env.AGENTSKY_DEVICE_PLUGINS_ROOT || path.join(__dirname, "..", "..", "..", "device-plugins");

function plugins() {
  return new DevicePlugins({ roots: [{ dir: ROOT, source: "checkout" }], platform: "darwin", hostModules: HOST_MODULES });
}

const shared = plugins();

module.exports = {
  ROOT,
  plugins,
  computerUse: shared.capability("computer-use", "computer-use.reach@1"),
  browserUse: shared.capability("browser-use", "browser-use.logins@1"),
  browserReaches: shared.capability("browser-use", "browser-use.reach@1"),
  meetings: shared.capability("meetings", "meetings.notes@1"),
  SKIP_WITHOUT: "the closed device plugin is not in this checkout",
};

"use strict";

const { execFile } = require("node:child_process");

/** The `com.apple.quarantine` record the app stamps on what it saves from the network, so Gatekeeper checks it before it runs. */
function quarantineRecord(now = Date.now()) {
  return `0081;${Math.floor(now / 1000).toString(16).padStart(8, "0")};AgentSky;`;
}

/** Marks a file the app just saved from the network as downloaded, the way the native writer marks its own saves. */
function markDownloaded(file, { platform = process.platform, run = execFile, now = Date.now() } = {}) {
  if (platform !== "darwin") return Promise.resolve();
  return new Promise((resolve, reject) => {
    run("/usr/bin/xattr", ["-w", "com.apple.quarantine", quarantineRecord(now), file], { timeout: 10_000 }, (error) => error ? reject(new Error("The saved file could not be marked as downloaded.")) : resolve());
  });
}

module.exports = { markDownloaded, quarantineRecord };

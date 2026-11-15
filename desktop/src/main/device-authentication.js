"use strict";

const { spawn } = require("node:child_process");
const { helperPath } = require("./helper-path");

/** Uses macOS's login-password fallback when biometric authentication is unavailable; no password enters Electron. */
function passwordAuthentication(reason, { spawnImpl = spawn, binary = helperPath() } = {}) {
  return new Promise((resolve) => {
    let done = false;
    let child;
    const finish = (allowed) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(allowed);
    };
    const timer = setTimeout(() => { child?.kill(); finish(false); }, 120000);
    try {
      child = spawnImpl(binary, ["authenticate", "--reason", reason], { stdio: "ignore" });
      child.once("error", () => finish(false));
      child.once("exit", (code) => finish(code === 0));
    } catch { finish(false); }
  });
}

/** Denies on cancellation or failure. A rejected Touch ID prompt never downgrades to a second authentication route. */
function createDeviceAuthentication({ systemPreferences, platform = process.platform, fallback = passwordAuthentication }) {
  return async (reason) => {
    if (platform !== "darwin") return false;
    try {
      if (systemPreferences.canPromptTouchID()) {
        await systemPreferences.promptTouchID(String(reason));
        return true;
      }
      return await fallback(String(reason));
    } catch { return false; }
  };
}

module.exports = { createDeviceAuthentication, passwordAuthentication };

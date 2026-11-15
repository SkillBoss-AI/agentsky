"use strict";

const { execFileSync } = require("node:child_process");
const os = require("node:os");

/** The name this Mac goes by in System Settings, "Ana's MacBook Pro". Its network name drops the apostrophe, so it is only the fallback. */
function macName({ read = () => execFileSync("/usr/sbin/scutil", ["--get", "ComputerName"], { encoding: "utf8", timeout: 1000 }), hostname = os.hostname() } = {}) {
  try {
    const name = read().trim();
    if (name) return name;
  } catch {}
  return hostname.replace(/\.local$/, "");
}

module.exports = { macName };

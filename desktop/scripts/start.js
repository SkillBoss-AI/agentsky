"use strict";

const { execFileSync } = require("node:child_process");
const path = require("node:path");

const root = path.join(__dirname, "..");
require("./prepare-dev-electron");
const electronApp = path.join(path.dirname(require.resolve("electron")), "dist", "Electron.app");
execFileSync("open", ["-n", "-W", electronApp, "--args", root, ...process.argv.slice(2)], { stdio: "inherit" });

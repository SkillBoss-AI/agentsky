"use strict";

const { execFileSync } = require("node:child_process");
const path = require("node:path");
const BRAND = require("../brand");

const electronApp = path.join(path.dirname(require.resolve("electron")), "dist", "Electron.app");
const plist = path.join(electronApp, "Contents", "Info.plist");

const descriptions = BRAND.macUsageDescriptions;

const current = JSON.parse(execFileSync("plutil", ["-convert", "json", "-o", "-", plist], { encoding: "utf8" }));
const missing = Object.entries(descriptions).filter(([key, value]) => current[key] !== value);
if (missing.length > 0) {
  for (const [key, value] of missing) execFileSync("plutil", ["-replace", key, "-string", value, plist]);
  execFileSync("codesign", ["--force", "--deep", "--sign", "-", electronApp], { stdio: "ignore" });
  console.log(`Added ${missing.map(([key]) => key).join(", ")} to the dev Electron app.`);
}

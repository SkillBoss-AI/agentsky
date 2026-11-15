"use strict";

const childProcess = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const BRAND = require("../../brand");

const BUNDLE_ID = BRAND.bundleId;
const INSTALLED = `/Applications/${BRAND.productName}.app`;

/** The .app bundle that holds `executable` (…/AgentSky.app/Contents/MacOS/AgentSky). */
function bundlePath(executable) {
  return path.resolve(executable, "..", "..", "..");
}

/** Where a copy outside Applications was opened from: "disk-image", "translocated" (macOS ran a quarantined
 *  download from a random read-only path) or "folder" (Downloads, the Desktop and the like). */
function launchedFrom(appPath) {
  if (appPath.startsWith("/Volumes/")) return "disk-image";
  if (appPath.includes("/AppTranslocation/")) return "translocated";
  return "folder";
}

function bundleInfo(appPath, readFile = fs.readFileSync) {
  try {
    const plist = readFile(path.join(appPath, "Contents", "Info.plist"), "utf8");
    const value = (key) => plist.match(new RegExp(`<key>${key}</key>\\s*<string>([^<]*)</string>`))?.[1] ?? null;
    return { id: value("CFBundleIdentifier"), version: value("CFBundleShortVersionString") };
  } catch {
    return null;
  }
}

function compareVersions(left, right) {
  const parts = (version) => String(version).split(/[.-]/).map((part) => Number.parseInt(part, 10) || 0);
  const [a, b] = [parts(left), parts(right)];
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    if ((a[index] ?? 0) !== (b[index] ?? 0)) return (a[index] ?? 0) - (b[index] ?? 0);
  }
  return 0;
}

/** Mounted installer disks that carry this app, so they can be ejected once it runs from Applications. */
function installerVolumes({ root = "/Volumes", readdir = fs.readdirSync, readFile = fs.readFileSync } = {}) {
  let names = [];
  try {
    names = readdir(root);
  } catch {
    return [];
  }
  return names
    .map((name) => path.join(root, name))
    .filter((volume) => bundleInfo(path.join(volume, `${BRAND.productName}.app`), readFile)?.id === BUNDLE_ID);
}

function quote(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

/** A shell script that waits for process `pid` to exit, optionally opens `open`, then ejects `volumes`. */
function afterExitScript({ pid, open = null, volumes = [] }) {
  return [
    `while kill -0 ${Number(pid)} 2>/dev/null; do sleep 0.3; done`,
    ...(open ? [`open ${quote(open)}`, "sleep 2"] : []),
    ...volumes.map((volume) => `hdiutil detach -quiet ${quote(volume)} || true`),
  ].join("; ");
}

function runAfterExit(options, spawn = childProcess.spawn) {
  const child = spawn("/bin/sh", ["-c", afterExitScript(options)], { detached: true, stdio: "ignore" });
  child.unref();
  return child;
}

/** On a packaged copy running outside Applications, moves it there, relaunches and ejects the installer disk without
 *  asking; when Applications already holds this version or newer, opens that copy instead. Resolves true when this
 *  process is on its way out, so start-up should stop. Only a failed move says anything, with the way to do it by hand. */
async function offerMove({ app, dialog, settings, localBuild = false, spawn, installed = INSTALLED, volumes = installerVolumes, readFile = fs.readFileSync, t = (text) => text }) {
  if (!app.isPackaged || localBuild || app.isInApplicationsFolder()) return false;
  if (settings.read().moveToApplicationsDeclined === true) return false;
  const existing = bundleInfo(installed, readFile);

  if (existing?.id === BUNDLE_ID && compareVersions(existing.version, app.getVersion()) >= 0) {
    app.releaseSingleInstanceLock();
    runAfterExit({ pid: process.pid, open: installed, volumes: volumes() }, spawn);
    app.exit(0);
    return true;
  }

  const ejector = runAfterExit({ pid: process.pid, volumes: volumes() }, spawn);
  try {
    if (app.moveToApplicationsFolder()) return true;
  } catch (error) {
    ejector.kill();
    await dialog.showMessageBox({
      type: "warning",
      message: t("AgentSky could not move itself to Applications."),
      detail: t("Drag AgentSky into the Applications folder in Finder, then open it from there."),
    });
    return false;
  }
  ejector.kill();
  return false;
}

function dockFileUrl(appPath) {
  return `${pathToFileURL(appPath).href}/`;
}

/** Whether the Dock's pinned apps already include `appPath`. */
function keptInDock(appPath, execFileSync = childProcess.execFileSync) {
  try {
    const pinned = execFileSync("defaults", ["read", "com.apple.dock", "persistent-apps"], { encoding: "utf8" });
    return pinned.includes(dockFileUrl(appPath));
  } catch {
    return false;
  }
}

/** Pins `appPath` to the end of the Dock's apps and restarts the Dock so it shows. */
function keepInDock(appPath, execFileSync = childProcess.execFileSync) {
  const tile = `<dict><key>tile-data</key><dict><key>file-data</key><dict><key>_CFURLString</key><string>${dockFileUrl(appPath)}</string><key>_CFURLStringType</key><integer>15</integer></dict></dict></dict>`;
  execFileSync("defaults", ["write", "com.apple.dock", "persistent-apps", "-array-add", tile]);
  execFileSync("killall", ["Dock"]);
}

/** The first time an installed copy runs, keeps it in the Dock without asking; once only, so removing it from the Dock sticks. */
async function offerDock({ app, settings, localBuild = false, isKept = keptInDock, keep = keepInDock }) {
  if (!app.isPackaged || localBuild || !app.isInApplicationsFolder()) return false;
  if (settings.read().dockOffered === true) return false;
  const appPath = bundlePath(app.getPath("exe"));
  settings.write({ dockOffered: true });
  if (isKept(appPath)) return false;
  try {
    keep(appPath);
    return true;
  } catch {
    return false;
  }
}

module.exports = {
  afterExitScript,
  bundleInfo,
  bundlePath,
  compareVersions,
  installerVolumes,
  keepInDock,
  keptInDock,
  launchedFrom,
  offerDock,
  offerMove,
};

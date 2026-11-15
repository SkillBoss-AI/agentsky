"use strict";

const fs = require("node:fs");
const { app, dialog } = require("electron");
const { autoUpdater } = require("electron-updater");

const CHECK_EVERY_MS = 30 * 60 * 1000;
const STILL_RUNNING_MS = 3 * 60 * 1000;
const NO_SPACE = /ENOSPC|no space left|disk (?:is )?full|not enough (?:disk )?space/i;

let interactive = false;
let readyVersion = null;
let phase = "idle";
let failure = null;
let required = null;
let started = false;
let installWhenReady = false;
let marker = null;
let restartWait = null;
let tell = () => {};
let t = (text, values) => (values ? text.replace(/\{(\w+)\}/g, (match, name) => (name in values ? String(values[name]) : match)) : text);

/** The update as the rail and the device tools read it: the version waiting for a restart, whether a restart is under way, why the last download or install failed (`{ reason: "disk" | "install" | "none" }`), else null, and the oldest version the platform still serves when this one is below it, else null. */
function state() {
  return { ready: readyVersion, restarting: phase === "restarting" || installWhenReady, failure, required };
}

function settle(next, failed = null) {
  clearTimeout(restartWait);
  phase = next;
  failure = failed;
  tell(state());
}

const failed = (error) => ({ reason: NO_SPACE.test(String(error?.message ?? error)) ? "disk" : "install" });

function check() {
  if (phase === "restarting") return;
  autoUpdater.checkForUpdates().catch(() => {});
}

function readMarker() {
  if (!marker) return null;
  try {
    const read = JSON.parse(fs.readFileSync(marker, "utf8"));
    return read && typeof read.version === "string" ? read : null;
  } catch {
    return null;
  }
}

function writeMarker(version) {
  if (!marker) return;
  try { fs.writeFileSync(marker, JSON.stringify({ version, from: app.getVersion(), at: new Date().toISOString() })); } catch {}
}

function clearMarker() {
  if (!marker) return;
  try { fs.rmSync(marker, { force: true }); } catch {}
}

/** What became of the last restart into an update, read once at launch from the record `restartToInstall` leaves:
 *  "installed" when this copy is that version or newer, "interrupted" when it is still older (the installer was
 *  stopped, for instance because the app was opened again before it finished), else null. The record is removed. */
function lastInstall() {
  const pending = readMarker();
  if (!pending) return null;
  clearMarker();
  return older(app.getVersion(), pending.version) ? { outcome: "interrupted", version: pending.version } : { outcome: "installed", version: pending.version };
}

/** Checks for updates now and every thirty minutes, downloading them in the background; a downloaded update installs
 *  the next time the app quits. `onReady(version)` runs once an update has downloaded, so the app can offer to restart
 *  into it instead of waiting for the person to quit, and `onState(state)` on every change. `installMarker` is a file
 *  where a restart into an update is recorded, so the next launch can tell whether it installed: one that did not is
 *  reported as a failed install with a Retry, and installs on the next quit. A check that fails retries by itself; a
 *  download or install that fails stays in `state()` until it is retried or a later update lands. */
function start({ enabled = true, onReady = () => {}, onState = () => {}, translate = t, installMarker = null } = {}) {
  if (!enabled || !app.isPackaged) return;
  started = true;
  tell = onState;
  t = translate;
  marker = installMarker;
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  if (lastInstall()?.outcome === "interrupted") failure = { reason: "install" };
  autoUpdater.on("update-available", () => { if (phase !== "restarting") settle("downloading", failure?.reason === "install" ? failure : null); });
  autoUpdater.on("update-not-available", () => {
    if (phase === "downloading") phase = "idle";
    if (failure?.reason === "install" && !readyVersion) settle("idle");
    installWhenReady = false;
    if (!interactive) return;
    interactive = false;
    dialog.showMessageBox({ type: "info", message: t("AgentSky is up to date."), detail: t("Version {version}.", { version: app.getVersion() }) });
  });
  autoUpdater.on("update-downloaded", (info) => {
    readyVersion = info?.version ?? readyVersion ?? "";
    if (phase === "restarting") return;
    settle("idle", installWhenReady ? null : failure?.reason === "install" ? failure : null);
    onReady(readyVersion);
    if (installWhenReady) {
      installWhenReady = false;
      restartToInstall();
      return;
    }
    if (!interactive) return;
    interactive = false;
    dialog.showMessageBox({
      type: "info",
      message: t("AgentSky {version} is ready.", { version: info.version }),
      detail: t("It installs the next time you quit AgentSky."),
      buttons: [t("Restart and update"), t("Not now")],
      defaultId: 1,
    }).then(({ response }) => {
      if (response === 0) restartToInstall();
    });
  });
  autoUpdater.on("error", (error) => {
    if (phase === "downloading" || phase === "restarting" || installWhenReady) {
      installWhenReady = false;
      settle("idle", failed(error));
    }
    if (!interactive) return;
    interactive = false;
    dialog.showMessageBox({ type: "warning", message: t("Could not check for updates."), detail: t("Check your internet connection and try again.") });
  });
  check();
  setInterval(check, CHECK_EVERY_MS).unref();
}

function checkNow() {
  interactive = true;
  check();
}

const SEMVER = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;

/** True when version `a` sorts before `b` as semver orders them; false when either is not a version. */
function older(a, b) {
  const left = SEMVER.exec(String(a ?? "").trim());
  const right = SEMVER.exec(String(b ?? "").trim());
  if (!left || !right) return false;
  for (let index = 1; index <= 3; index++) if (Number(left[index]) !== Number(right[index])) return Number(left[index]) < Number(right[index]);
  if (left[4] === right[4] || !left[4]) return false;
  return !right[4] || left[4] < right[4];
}

/** The platform refused this version (426 client_upgrade_required, floor `minimum`): say so in the rail and look for the update now. A floor this version meets, or that is not a version, changes nothing. */
function requireUpgrade(minimum) {
  if (!older(app.getVersion(), minimum) || (required && !older(required, minimum))) return false;
  required = String(minimum).trim();
  tell(state());
  if (started && phase !== "restarting") check();
  return true;
}

/** The version that has downloaded and waits for a restart, or null. */
function ready() {
  return readyVersion;
}

/** True while the app is quitting to install an update: what holds a quit keeps it short. */
function installing() {
  return phase === "restarting";
}

/** The quit for an update was called off (a window kept a draft the person still has to save): the update stays ready
 *  and installs on the next quit, and Restart to update is offered again. Not a failure. */
function quitCancelled() {
  if (phase !== "restarting") return;
  clearMarker();
  settle("idle");
}

/** Restarts into the downloaded update. With none downloaded but a failure or a required version to recover from, it
 *  fetches the update again and restarts into it once it has downloaded. An install that throws lands in `state()` as
 *  a failure; one the app is still quitting for stays "restarting", and whether it installed is read at the next
 *  launch. False when there is neither an update nor a failure to retry, which is reported the same way. */
function restartToInstall() {
  if (readyVersion === null) {
    if (!failure && !required) { settle("idle", { reason: "none" }); return false; }
    installWhenReady = true;
    settle("downloading");
    check();
    return true;
  }
  settle("restarting");
  writeMarker(readyVersion);
  restartWait = setTimeout(() => { clearMarker(); settle("idle"); }, STILL_RUNNING_MS);
  restartWait.unref?.();
  try {
    autoUpdater.quitAndInstall();
  } catch (error) {
    clearMarker();
    settle("idle", failed(error));
    return false;
  }
  return true;
}

module.exports = { start, checkNow, ready, state, installing, quitCancelled, restartToInstall, requireUpgrade, older, lastInstall };

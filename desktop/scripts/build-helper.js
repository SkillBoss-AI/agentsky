"use strict";

const { existsSync, mkdtempSync, rmSync } = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const ROOT = path.join(__dirname, "..");
const NATIVE = path.join(ROOT, "native");
const INFO_PLIST = path.join(NATIVE, "helper-info.plist");
const OUTPUT = path.join(NATIVE, "agentsky-helper");
const PLUGIN_SOURCE = path.join(NATIVE, "private", "main.swift");
const PLUGIN_OUTPUT = path.join(NATIVE, "agentsky-private-helper");
/** What the open helper is built from: dispatch, output, device authentication, secure files and on-device speech. */
const OPEN_SOURCES = ["main.swift", "helper-output.swift", "speech.swift", "device-authentication.swift", "secure-files.swift", "brand.swift"];
/** What the closed plugin helper adds to the shared output and brand files; absent from the open-source export. */
const PLUGIN_SOURCES = ["private/main.swift", "mac-apps.swift", "screen-control.swift", "activity-history.swift", "call-recorder.swift", "diarize.swift", "call-transcript.swift", "wechat.swift", "meeting-capture.swift"];
const SHARED_SOURCES = ["helper-output.swift", "speech.swift", "brand.swift"];
const FRAMEWORKS = ["LocalAuthentication", "EventKit", "Contacts", "Speech", "AVFoundation", "AppKit", "ApplicationServices", "Carbon", "CoreAudio", "AudioToolbox", "Accelerate", "ScreenCaptureKit", "CoreMedia"];
const TARGETS = ["arm64-apple-macos13.0", "x86_64-apple-macos13.0"];

function run(command, args) {
  const result = spawnSync(command, args, { stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} exited with status ${result.status}`);
}

function buildUniversal(sources, output) {
  const temporary = mkdtempSync(path.join(os.tmpdir(), "agentsky-helper-"));
  try {
    const binaries = TARGETS.map((target) => {
      const binary = path.join(temporary, target.split("-")[0]);
      run("swiftc", [
        "-O", "-target", target,
        ...FRAMEWORKS.flatMap((framework) => ["-framework", framework]),
        "-Xlinker", "-sectcreate", "-Xlinker", "__TEXT", "-Xlinker", "__info_plist", "-Xlinker", INFO_PLIST,
        "-o", binary, ...sources.map((source) => path.join(NATIVE, source)),
      ]);
      return binary;
    });
    run("lipo", ["-create", ...binaries, "-output", output]);
    for (const target of TARGETS) run("lipo", [output, "-verify_arch", target.split("-")[0]]);
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
}

/**
 * The open `agentsky-helper`, and beside it the closed `agentsky-private-helper` when this checkout has the plugin
 * sources. The open helper hands each plugin command to the closed one, or answers that it is not installed.
 */
function buildUniversalHelper() {
  if (process.platform !== "darwin") throw new Error("The native helper can only be built on macOS.");
  buildUniversal(OPEN_SOURCES, OUTPUT);
  if (existsSync(PLUGIN_SOURCE)) buildUniversal([...PLUGIN_SOURCES, ...SHARED_SOURCES], PLUGIN_OUTPUT);
  else rmSync(PLUGIN_OUTPUT, { force: true });
}

/**
 * The closed device plugins (../device-plugins), when this checkout has them: their native products, then a
 * staged copy for electron-builder to bundle (scripts/stage-device-plugins.js). An open-source checkout has
 * none, and the app it builds offers those capabilities as installable instead.
 */
function buildDevicePlugins() {
  const closed = path.join(ROOT, "..", "device-plugins", "scripts", "build-native.js");
  if (existsSync(closed)) require(closed).buildNative("computer-use");
  require("./stage-device-plugins").stage();
}

if (require.main === module && (process.platform === "darwin" || !process.argv.includes("--if-supported"))) {
  buildUniversalHelper();
  buildDevicePlugins();
  // Tests run without the network; a build fetches the local speech runtime once.
  if (!process.argv.includes("--if-supported")) {
    run(process.execPath, [path.join(__dirname, "build-subscription-adapter.js")]);
    require("./fetch-speech-runtime").fetchAll().then(() => require("./build-sqlcipher").buildSqlcipher()).catch((error) => {
      console.error(error.message);
      process.exit(1);
    });
  }
}

module.exports = { TARGETS, OPEN_SOURCES, PLUGIN_SOURCES, buildUniversalHelper, buildDevicePlugins };

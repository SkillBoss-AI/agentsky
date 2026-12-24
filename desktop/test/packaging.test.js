"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const BRAND = require("../brand");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const { applicationResource } = require("../src/main/resources");

test("packaged resources resolve from the app Resources directory", () => {
  const packaged = "/Applications/AgentSky.app/Contents/Resources";
  assert.equal(applicationResource({ isPackaged: true }, "tray-icon.png", packaged), path.join(packaged, "tray-icon.png"));
  assert.equal(applicationResource({ isPackaged: false }, "tray-icon.png", packaged), path.join(__dirname, "..", "resources", "tray-icon.png"));
});

test("the setup command and everything it loads at run time stay on disk, outside the archive", () => {
  const config = fs.readFileSync(path.join(__dirname, "..", "electron-builder.yml"), "utf8");
  const sky = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "node_modules", "@xiaoyinqu", "sky", "package.json"), "utf8"));
  const pinned = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "package.json"), "utf8")).dependencies["@xiaoyinqu/sky"];
  assert.match(pinned, /^\d+\.\d+\.\d+$/, "the command is pinned to one exact version");
  assert.equal(sky.version, pinned);
  for (const name of ["@xiaoyinqu/sky", ...Object.keys(sky.dependencies)]) {
    assert.ok(config.includes(`- node_modules/${name}/**`), `${name} is unpacked`);
  }
});

test("the package includes both tray scales and signs DMG containers", () => {
  const config = fs.readFileSync(path.join(__dirname, "..", "electron-builder.yml"), "utf8");
  assert.match(config, /from: resources\/tray-icon\.png\s+to: tray-icon\.png/);
  assert.match(config, /from: resources\/tray-icon@2x\.png\s+to: tray-icon@2x\.png/);
  assert.match(config, /dmg:\s+sign: true/);
});

test("a local pack names itself apart from the shipped app, a release does not", () => {
  const scripts = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "package.json"), "utf8")).scripts;
  assert.match(scripts.pack, /-c\.extraMetadata\.localBuild=true/);
  assert.doesNotMatch(scripts.dist, /localBuild/);
  const main = fs.readFileSync(path.join(__dirname, "..", "src", "main", "index.js"), "utf8");
  assert.match(main, /LOCAL_BUILD \? BRAND\.localProductName : BRAND\.productName/);
  assert.equal(BRAND.localProductName, "AgentSky Local");
  assert.equal(BRAND.productName, "AgentSky");
});

test("only release builds carry the production bundle id; a local pack is a separate app", () => {
  const config = fs.readFileSync(path.join(__dirname, "..", "electron-builder.yml"), "utf8");
  assert.match(config, /^appId: dev\.agentsky\.desktop$/m, "the signed release (tyny-desktop runs electron-builder on this file) keeps its id");
  assert.match(config, /^productName: AgentSky$/m);
  const scripts = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "package.json"), "utf8")).scripts;
  assert.match(scripts.pack, /-c\.appId=dev\.agentsky\.desktop\.local(\s|$)/);
  assert.match(scripts.pack, /-c\.productName="AgentSky Local"/);
  assert.doesNotMatch(scripts.dist, /-c\.(appId|productName)/);
});

// Exercise the installed dependency, not the monorepo CLI source: setup runs this package.
test("the bundled CLI exposes Library links and teaches exact DesignSystem file identity", () => {
  const desktop = path.join(__dirname, "..");
  const entry = path.join(desktop, "node_modules", "@xiaoyinqu", "sky", "dist", "index.js");
  const scripts = [];
  function readScripts(directory) {
    for (const file of fs.readdirSync(directory, { withFileTypes: true })) {
      const filename = path.join(directory, file.name);
      if (file.isDirectory()) readScripts(filename);
      else if (file.isFile() && file.name.endsWith(".js")) scripts.push(fs.readFileSync(filename, "utf8"));
    }
  }
  readScripts(path.dirname(entry));
  const skill = scripts.join("\n");
  for (const instruction of ["read_library_file_links", "share_library_file", "publish_library_file", "revoke_library_file_links", "read_shared_library_file", "save_shared_library_file", "editable_files", "libraryRef", "platform_artifact"]) {
    assert.ok(skill.includes(instruction), `bundled skill includes ${instruction}`);
  }
  for (const command of ["show", "share", "publish", "revoke", "read", "save"]) {
    const result = spawnSync(process.execPath, ["--permission", `--allow-fs-read=${path.join(desktop, "node_modules")}`, entry, "library", "links", command, "--help"], {
      encoding: "utf8",
      timeout: 10_000,
      // No credentials, user configuration access, writes or network permission.
      env: { PATH: process.env.PATH, NMS_DISABLE: "1" },
    });
    assert.equal(result.status, 0, `${command}: ${result.error?.message || result.stderr}`);
    assert.match(result.stdout, new RegExp(`Usage: sky library links ${command}\\b`));
  }
});

test("the Mac bundle declares the alert style required for notification actions", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "electron-builder.yml"), "utf8");
  assert.match(source, /extendInfo:\n\s+NSUserNotificationAlertStyle: alert/);
});

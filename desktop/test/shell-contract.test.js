"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const { render, CONTRACT, loadPreload, bridgeCalls, handlerParameters } = require("../scripts/shell-contract.js");
const { SHELL_CONTRACT } = require("../src/main/ui-package");
const { CONTENT_SECURITY_POLICY, ORIGIN } = require("../src/main/app-protocol");

// The interface's sources sit beside the shell only in the monorepo; a shell checkout that
// installs the published package has no ui/, and the checks that read those sources skip.
const UI_SRC = path.join(__dirname, "..", "ui", "src");
const sourceMissing = !fs.existsSync(UI_SRC) && "no ui/ beside this shell: the interface is the installed package";

test("docs/shell-contract.md states this shell's version, origin and content security policy", () => {
  const contract = fs.readFileSync(CONTRACT, "utf8");
  assert.match(contract, new RegExp(`^# Shell contract, version ${SHELL_CONTRACT}\\n`));
  assert.ok(contract.includes(`\`${ORIGIN}/\``), `docs/shell-contract.md does not name the origin ${ORIGIN}/`);
  assert.ok(contract.includes(`\`${CONTENT_SECURITY_POLICY}\``), "docs/shell-contract.md does not state the content security policy the shell sends");
});

test("docs/shell-contract.md carries no generated inventory, which two merged changes could not both keep true", () => {
  const contract = fs.readFileSync(CONTRACT, "utf8");
  const listed = bridgeCalls().filter(({ namespace, name }) => contract.includes(`| \`${namespace}.${name}\` |`));
  assert.deepEqual(listed, [], "list calls in the generated inventory (node scripts/shell-contract.js), not in the committed contract");
});

test("the generated inventory lists every call the main bridge exposes", () => {
  const inventory = render();
  assert.match(inventory, new RegExp(`^# Shell calls, version ${SHELL_CONTRACT}\\n`));
  const missing = bridgeCalls().filter(({ namespace, name, channel }) => !inventory.includes(`| \`${namespace}.${name}\` | \`${channel}\``));
  assert.deepEqual(missing, []);
});

test("every call the main bridge exposes has a handler", () => {
  const { exposed } = loadPreload(path.join(__dirname, "..", "src", "preload.js"));
  const params = handlerParameters();
  const dead = [];
  for (const [namespace, members] of Object.entries(exposed.agentsky)) {
    if (typeof members === "function") continue;
    for (const [name, fn] of Object.entries(members)) {
      const probe = fn({});
      if (probe.kind === "webUtils") continue;
      if (!params.has(probe.channel)) dead.push(`${namespace}.${name}`);
    }
  }
  assert.deepEqual(dead, [], "a bridge call without a handler is a contract hole: register it or drop it from the preload");
});

test("the interface reaches the shell only through the documented bridges", { skip: sourceMissing }, () => {
  const sources = fs.readdirSync(UI_SRC).filter((name) => name.endsWith(".mjs"));
  const bridges = new Map([["bridge.mjs", "window.agentsky"], ["quick-ask.mjs", "window.agentskyQuickAsk"]]);
  for (const name of sources) {
    const text = fs.readFileSync(path.join(UI_SRC, name), "utf8").replace(/`(?:[^`\\]|\\.)*`/gs, "``");
    for (const [bridge, global] of bridges) {
      if (name === bridge) continue;
      assert.doesNotMatch(text, new RegExp(`${global.replace(/\./g, "\\.")}\\b`), `${name} reaches ${global} directly; go through ${bridge}`);
    }
    assert.doesNotMatch(text, /\brequire\(|\bprocess\.|\bipcRenderer\b|\belectron\b/, `${name} uses Node or Electron directly`);
    if (name === "web-dom-picture.mjs") {
      const { render, SOURCE } = require("../ui/scripts/sync-web-dom-picture");
      if (fs.existsSync(SOURCE)) assert.equal(fs.readFileSync(path.join(UI_SRC, name), "utf8"), render());
      const { CONTENT_SECURITY_POLICY, resolveAsset } = require("../src/main/app-protocol");
      assert.equal(CONTENT_SECURITY_POLICY.split("; ").find(part => part.startsWith("connect-src")), "connect-src 'self'");
      const rendererDir = path.resolve(UI_SRC);
      assert.equal(resolveAsset("https://agentsky.dev/api/v1/threads", { rendererDir }), null);
      assert.equal(resolveAsset("app://agentsky/api/v1/threads", { rendererDir }), null);
      assert.equal(resolveAsset("app://agentsky/data.json", { rendererDir }), null);
      assert.equal(resolveAsset("app://agentsky/../outside.ttf", { rendererDir }).file, path.join(rendererDir, "outside.ttf"));
      assert.equal(resolveAsset("app://agentsky/assets/font.ttf", { rendererDir }).file, path.join(rendererDir, "assets/font.ttf"));
      assert.doesNotMatch(text, /\bnew WebSocket\(|\bXMLHttpRequest\b|\bnavigator\.sendBeacon\b/);
    } else assert.doesNotMatch(text, /\bfetch\(|\bnew WebSocket\(|\bXMLHttpRequest\b|\bnavigator\.sendBeacon\b/, `${name} opens a connection; the shell does the network`);
    assert.doesNotMatch(text, /\bwindow\.open\(/, `${name} opens a window; links go through app.openExternal`);
  }
  const bridgeModule = fs.readFileSync(path.join(UI_SRC, "bridge.mjs"), "utf8");
  assert.match(bridgeModule, /^const bridge = window\.agentsky;/m);
  assert.equal([...bridgeModule.matchAll(/window\.agentsky\b/g)].length, 1, "bridge.mjs takes the bridge once and re-exports it");
});

test("every namespace bridge.mjs re-exports is one the preload exposes, and the other way round", { skip: sourceMissing }, () => {
  const { exposed } = loadPreload(path.join(__dirname, "..", "src", "preload.js"));
  const bridgeModule = fs.readFileSync(path.join(UI_SRC, "bridge.mjs"), "utf8");
  const used = new Set([...bridgeModule.matchAll(/bridge\.([a-zA-Z]+)/g)].map((match) => match[1]));
  const offered = new Set(Object.keys(exposed.agentsky));
  assert.deepEqual([...used].filter((name) => !offered.has(name)), [], "bridge.mjs names a namespace the preload does not expose");
  assert.deepEqual([...offered].filter((name) => !used.has(name)), [], "the preload exposes a namespace the interface never takes");
});

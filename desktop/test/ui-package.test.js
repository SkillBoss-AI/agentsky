"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const { SHELL_CONTRACT, loadUiPackage } = require("../src/main/ui-package");

// The interface's sources sit beside the shell only in the monorepo; a shell checkout that
// installs the published package has no ui/, and the assertions about those sources skip.
const UI_SOURCE = path.join(__dirname, "..", "ui");
const sourceMissing = !fs.existsSync(UI_SOURCE) && "no ui/ beside this shell: the interface is the installed package";
const shell = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "package.json"), "utf8"));
const installed = () => JSON.parse(fs.readFileSync(require.resolve("@agentsky/desktop-ui/package.json"), "utf8"));

test("the installed interface package speaks this shell's contract, is pinned exactly, and has been built", () => {
  const ui = loadUiPackage();
  const pkg = installed();
  assert.equal(ui.shellContract, SHELL_CONTRACT);
  assert.equal(pkg.agentsky.shellContract, SHELL_CONTRACT);
  assert.equal(pkg.name, "@agentsky/desktop-ui");
  assert.equal(ui.version, pkg.version);
  assert.equal(shell.dependencies["@agentsky/desktop-ui"], pkg.version, "the shell depends on the package at its exact version, so electron-builder ships it and the two are released together");
  for (const page of ["index.html", "quick-ask.html"]) assert.ok(fs.existsSync(path.join(ui.dist, page)), `${page} built`);
});

test("the installed interface package is self-contained, under its own license, and the shell carries none of its libraries", () => {
  const pkg = installed();
  assert.equal(pkg.private, false);
  assert.equal(pkg.license, "Apache-2.0");
  assert.ok(fs.existsSync(path.join(path.dirname(require.resolve("@agentsky/desktop-ui/package.json")), "LICENSE")));
  assert.equal(pkg.dependencies, undefined, "everything the pages need is bundled; the shell installs nothing for them");
  for (const name of ["htm", "marked", "katex", "dompurify", "mermaid"]) {
    assert.equal(shell.dependencies[name], undefined, `${name} is the interface's, not the shell's`);
    assert.equal(shell.devDependencies[name], undefined, `${name} is the interface's, not the shell's`);
  }
});

test("a package built against another contract is refused with the two versions named", () => {
  assert.throws(() => loadUiPackage(() => ({ version: "9.9.9", shellContract: SHELL_CONTRACT + 1, dist: "/nowhere" })), new RegExp(`9\\.9\\.9 speaks shell contract ${SHELL_CONTRACT + 1}; this app speaks ${SHELL_CONTRACT}`));
});

test("in the monorepo the installed package is the pinned ui/ workspace and publishes only its built pages", { skip: sourceMissing }, () => {
  const ui = loadUiPackage();
  assert.equal(fs.realpathSync(path.dirname(ui.dist)), fs.realpathSync(UI_SOURCE), "the package is the ui/ workspace");
  assert.deepEqual(shell.workspaces, ["ui"]);
  const pkg = JSON.parse(fs.readFileSync(path.join(UI_SOURCE, "package.json"), "utf8"));
  assert.equal(pkg.version, shell.dependencies["@agentsky/desktop-ui"], "the interface has its own version, pinned exactly by the shell");
  assert.deepEqual(pkg.files, ["index.js", "dist", "LICENSE", "NOTICE", "README.md"]);
});

test("the packaged app ships the package's dist and nothing else of it", () => {
  const config = fs.readFileSync(path.join(__dirname, "..", "electron-builder.yml"), "utf8");
  assert.match(config, /!node_modules\/@agentsky\/desktop-ui\/\{src,test,scripts,editors,node_modules\}/);
  assert.doesNotMatch(config, /mermaid/, "the diagram library ships inside the package's dist/vendor");
});

test("contract 9 shells refuse the interface without Sky's watching list while contract 10 accepts it", () => {
  const vm = require("node:vm");
  const source = fs.readFileSync(path.join(__dirname, "../src/main/ui-package.js"), "utf8");
  const oldShell = { exports: {} };
  vm.runInNewContext(source.replace(/const SHELL_CONTRACT = \d+;/, "const SHELL_CONTRACT = 9;"), { module: oldShell });
  const ui = { version: "test", shellContract: 10, dist: "/fixture" };
  assert.equal(SHELL_CONTRACT, 10);
  assert.throws(() => oldShell.exports.loadUiPackage(() => ui), /speaks shell contract 10; this app speaks 9/);
  assert.equal(loadUiPackage(() => ui), ui);
  assert.throws(() => loadUiPackage(() => ({ ...ui, shellContract: 9 })), /speaks shell contract 9; this app speaks 10/);
});

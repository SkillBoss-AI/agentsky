#!/usr/bin/env node
"use strict";
const fs = require("node:fs");
const path = require("node:path");

const desktop = path.resolve(__dirname, "../..");
const files = {
  ui: path.join(desktop, "ui/package.json"),
  shell: path.join(desktop, "package.json"),
  lock: path.join(desktop, "package-lock.json"),
};
const read = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
const write = (file, value) => fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);

function nextPatch(version) {
  const parts = version.split(".").map(Number);
  if (parts.length !== 3 || parts.some((part) => !Number.isInteger(part) || part < 0)) throw new Error(`not a version: ${version}`);
  return `${parts[0]}.${parts[1]}.${parts[2] + 1}`;
}

const ui = read(files.ui);
const target = process.argv[2] ?? nextPatch(ui.version);
if (!/^\d+\.\d+\.\d+$/.test(target)) throw new Error(`not a version: ${target}`);

ui.version = target;
const shell = read(files.shell);
if (!shell.dependencies?.[ui.name]) throw new Error(`${files.shell} does not depend on ${ui.name}`);
shell.dependencies[ui.name] = target;
const lock = read(files.lock);
lock.packages[""].dependencies[ui.name] = target;
if (lock.packages.ui?.name !== ui.name) throw new Error(`${files.lock} has no ui workspace entry`);
lock.packages.ui.version = target;

write(files.ui, ui);
write(files.shell, shell);
write(files.lock, lock);
process.stdout.write(`${target}\n`);

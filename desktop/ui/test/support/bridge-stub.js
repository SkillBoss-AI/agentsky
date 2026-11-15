"use strict";

// A stand-in for the Electron preload, with the real preload's groups and methods, so the renderer's modules can be
// imported and rendered in a test: every call answers `{ ok: true, value }` from `answers["group.method"]`, else null.
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function preloadShape() {
  const source = fs.readFileSync(path.join(__dirname, "..", "..", "..", "src", "preload.js"), "utf8");
  let api = {};
  const electron = { contextBridge: { exposeInMainWorld: (_name, exposed) => (api = exposed) }, ipcRenderer: {}, webUtils: {} };
  vm.runInNewContext(source, { require: () => electron, process: { argv: [], platform: "darwin", env: {} }, console });
  const shape = {};
  for (const [name, value] of Object.entries(api)) if (value && typeof value === "object") shape[name] = Object.keys(value);
  return shape;
}

const DEFAULTS = {
  "auth.state": { signedIn: true, email: "person@journeys.test", name: "A person", generation: 1, status: "signed-in" },
  "app.info": { version: "0.0.0", platform: "darwin", arch: "arm64", packaged: false },
  "app.takePrefill": { view: null, prefill: "", grant: null, files: [] },
  "sky.thread": null,
  "settings.macOnlyMode": false,
  "local.detect": {},
  "local.list": [],
  "composer.options": [],
  "composer.plans": [],
};

function bridgeStub(answers = {}, calls = []) {
  answers = { ...DEFAULTS, ...answers };
  const listeners = new Map();
  const api = { bootstrap: () => null, on: (channel, listener) => { const set = listeners.get(channel) ?? new Set(); set.add(listener); listeners.set(channel, set); return () => set.delete(listener); } };
  for (const [name, methods] of Object.entries(preloadShape())) {
    api[name] = Object.fromEntries(methods.map((method) => [method, async (payload) => {
      const key = `${name}.${method}`;
      calls.push({ method: key, payload });
      const answer = answers[key];
      return { ok: true, value: typeof answer === "function" ? await answer(payload) : answer ?? null };
    }]));
  }
  api.emit = (channel, payload) => listeners.get(channel)?.forEach((listener) => listener(payload));
  return api;
}

module.exports = { preloadShape, bridgeStub };

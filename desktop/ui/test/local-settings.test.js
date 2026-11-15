"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { englishText } = require("./i18n-stub");
const { register } = require("../../src/main/settings-handlers");

const source = fs.readFileSync(path.join(__dirname, "../src/local-settings.mjs"), "utf8");
const settingsSource = fs.readFileSync(path.join(__dirname, "../src/settings.mjs"), "utf8");
const flush = () => new Promise(resolve => setImmediate(resolve));
/** parts.mjs's Select, Checkbox, Section and SettingRow, run without their imports, so a page renders the markup they draw. */
const partsSource = fs.readFileSync(path.join(__dirname, "../src/parts.mjs"), "utf8").replace(/^import .*;$/gm, "").replace(/\bexport (?=(?:async )?function|const|let)/g, "");
const realParts = html => {
  const parts = vm.runInNewContext(`${partsSource}\n;({ Select, Checkbox, Section, SettingRow })`, { html, t: text => text });
  return { ...parts, SectionCard: parts.Section };
};
/** Every element of a rendered tree, with parts.mjs components drawn into their markup. */
const nodes = node => Array.isArray(node) ? node.flatMap(nodes) : !node || typeof node !== "object" ? []
  : typeof node.type === "function" ? nodes(node.type(node.props)) : [node, ...nodes(node.props?.children)];

function fixture({ oldShell = false } = {}) {
  const windows = [], accents = [], runtime = [], saved = {};
  const channels = {};
  const owner = register({ handle: (key, fn) => { channels[key] = fn; }, api: { token: () => "synthetic" },
    nativeTheme: {}, store: () => ({ read: () => saved, write: patch => Object.assign(saved, patch) }),
    onChanged: patch => windows.forEach(window => window.emit("settings:changed", patch)),
    onAccent: accent => accents.push(accent), onMacOnlyMode: on => runtime.push(on),
  });
  function window() {
    const events = new Map(); let current;
    const bridge = { settings: {
      macOnlyMode: () => Promise.resolve(owner.getMacOnlyMode()),
      cloudWhenNeeded: () => Promise.resolve(owner.getCloudWhenNeeded()),
      accent: () => Promise.resolve(owner.getAccent()), appearance: () => Promise.resolve(owner.getAppearance()),
    }, on: (key, listener) => {
      if (oldShell && key === "settings:changed") throw Error("unknown event");
      if (!events.has(key)) events.set(key, new Set());
      events.get(key).add(listener); return () => events.get(key).delete(listener);
    } };
    const context = { t: englishText, bridge, Promise, Object, Map, Set,
      useState: initial => { const index = current.cursor++; if (!(index in current.states)) current.states[index] = initial; const target = current; return [target.states[index], value => { target.states[index] = value; }]; },
      useEffect: (effect, deps) => { const index = current.cursor++; if (!current.effects[index] || deps.some((dep, i) => dep !== current.effects[index].deps[i])) {
        current.effects[index]?.off?.(); current.effects[index] = { deps, effect, pending: true };
      } },
    };
    vm.createContext(context);
    vm.runInContext(source.replace(/^import .*;\n/gm, "").replace(/export /g, "") + "\nglobalThis.subject = { useLocalSetting, saveLocalSetting };", context);
    const result = { context, bridge, emit: (key, patch) => events.get(key)?.forEach(fn => fn(patch)), listeners: () => [...events.values()].reduce((n, group) => n + group.size, 0),
      mount(component) {
        const instance = { states: [], effects: [], cursor: 0 };
        return { render() { current = instance; instance.cursor = 0; const value = component(); for (const effect of instance.effects) if (effect?.pending) { effect.pending = false; effect.off = effect.effect(); } return value; },
          unmount() { instance.effects.forEach(effect => effect?.off?.()); } };
      },
    };
    windows.push(result); return result;
  }
  return { owner, channels, window, accents, runtime, saved };
}

for (const [key, setter, input, expected] of [
  ["macOnlyMode", "setMacOnlyMode", { on: true }, true],
  ["cloudWhenNeeded", "setCloudWhenNeeded", { on: false }, false],
  ["accent", "setAccent", { accent: "blue" }, "blue"],
  ["appearance", "setAppearance", { appearance: "dark" }, "dark"],
]) test(`${key}: actual external owner changes reach two mounted windows without write-back`, async () => {
  const f = fixture();
  const clients = [f.window(), f.window()];
  const mounted = clients.map(client => client.mount(() => client.context.subject.useLocalSetting(key)));
  mounted.forEach(instance => instance.render()); await flush();
  f.owner[setter](input);
  mounted.forEach(instance => assert.equal(instance.render(), expected));
  assert.equal(f.saved[key], expected);
  if (key === "accent") assert.deepEqual(f.accents, [expected]);
  if (key === "macOnlyMode") assert.deepEqual(f.runtime, [expected]);
  mounted.forEach(instance => instance.unmount());
  clients.forEach(client => assert.equal(client.listeners(), 0));
});

test("one window shares subscriptions across composer/settings and ignores obsolete reads", async () => {
  const f = fixture(), client = f.window(); let release;
  client.bridge.settings.macOnlyMode = () => new Promise(resolve => { release = resolve; });
  const a = client.mount(() => client.context.subject.useLocalSetting("macOnlyMode"));
  const b = client.mount(() => client.context.subject.useLocalSetting("macOnlyMode"));
  a.render(); b.render(); await flush();
  assert.equal(client.listeners(), 2);
  f.owner.setMacOnlyMode({ on: true }); release(false); await flush();
  assert.equal(a.render(), true); assert.equal(b.render(), true);
  a.unmount(); assert.equal(client.listeners(), 2);
  b.unmount(); assert.equal(client.listeners(), 0);
});

test("account changes retire pending reads, reread local preferences and do not leak unmounted updates", async () => {
  const f = fixture(), client = f.window(), pending = [];
  client.bridge.settings.accent = () => new Promise(resolve => pending.push(resolve));
  const a = client.mount(() => client.context.subject.useLocalSetting("accent"));
  a.render(); await flush(); client.emit("auth:changed", { generation: 2 }); await flush();
  pending[1]("blue"); await flush(); pending[0]("emerald"); await flush();
  assert.equal(a.render(), "blue"); a.unmount();
  client.emit("settings:changed", { accent: "emerald" });
  assert.equal(client.listeners(), 0);
});

test("unknown/malformed preference events cannot change a confirmed setting", async () => {
  const f = fixture(), client = f.window();
  const a = client.mount(() => client.context.subject.useLocalSetting("macOnlyMode"));
  a.render(); await flush();
  for (const patch of [null, [], { macOnlyMode: "false" }, { token: "never accepted" }, { __proto__: { macOnlyMode: true } }]) client.emit("settings:changed", patch);
  assert.equal(a.render(), false); a.unmount();
});

test("ordinary settings saves use the same owner once, including an older shell without the new event", async () => {
  for (const oldShell of [false, true]) {
    const f = fixture({ oldShell }), client = f.window();
    const a = client.mount(() => client.context.subject.useLocalSetting("macOnlyMode"));
    a.render(); await flush(); let writes = 0;
    await client.context.subject.saveLocalSetting("macOnlyMode", payload => { writes++; return Promise.resolve(f.channels["settings:set-mac-only-mode"](payload)); }, { on: true });
    assert.equal(a.render(), true); assert.equal(writes, 1); assert.deepEqual(f.runtime, [true]); a.unmount();
  }
});

test("late save receipts and rejected writes cannot overwrite a newer actual owner update", async () => {
  const f = fixture(), client = f.window();
  const a = client.mount(() => client.context.subject.useLocalSetting("accent"));
  a.render(); await flush(); let release;
  const pending = client.context.subject.saveLocalSetting("accent", () => new Promise(resolve => { release = resolve; }), {});
  f.owner.setAccent({ accent: "blue" }); release("emerald"); await pending;
  assert.equal(a.render(), "blue");
  await assert.rejects(client.context.subject.saveLocalSetting("accent", async () => { throw Error("refused"); }, {}), /refused/);
  assert.equal(a.render(), "blue"); a.unmount();
});

test("the actual root accent hook applies changes with Settings closed and unsubscribes", async () => {
  const f = fixture(), client = f.window(), painted = [];
  client.context.applyAccent = value => painted.push(value);
  const start = settingsSource.indexOf("export function useLocalAccent()");
  const end = settingsSource.indexOf("\nfunction AccentPicker", start);
  vm.runInContext(settingsSource.slice(start, end).replace("export ", "") + "\nglobalThis.accentHook = useLocalAccent;", client.context);
  const a = client.mount(() => client.context.accentHook());
  a.render(); await flush(); a.render();
  f.owner.setAccent({ accent: "blue" }); a.render();
  assert.equal(painted.at(-1), "blue"); assert.deepEqual(f.accents, ["blue"]);
  a.unmount(); assert.equal(client.listeners(), 0);
});

test("actual CloudModeChoice keeps the cloud's three choices on the two existing shared settings", async () => {
  const { html } = await import("htm/preact/standalone");
  const cloudSource = fs.readFileSync(path.join(__dirname, "../src/settings-cloud.mjs"), "utf8");
  for (const [stored, choice, expected, shownBefore] of [
    [{}, "mac", { macOnlyMode: true }, "needed"],
    [{}, "cloud", { cloudWhenNeeded: false }, "needed"],
    [{ cloudWhenNeeded: false }, "needed", { cloudWhenNeeded: true }, "cloud"],
    [{ macOnlyMode: true }, "needed", { macOnlyMode: false }, "mac"],
    [{ macOnlyMode: true, cloudWhenNeeded: true }, "cloud", { macOnlyMode: false, cloudWhenNeeded: false }, "mac"],
  ]) {
    const f = fixture(); Object.assign(f.saved, stored);
    const client = f.window(), scope = client.context;
    Object.assign(scope, { html, ...realParts(html), t: text => text, useMacOnlyMode: () => scope.subject.useLocalSetting("macOnlyMode", null, false),
      useLocalSetting: scope.subject.useLocalSetting, saveLocalSetting: scope.subject.saveLocalSetting });
    scope.bridge.settings.setMacOnlyMode = async value => f.owner.setMacOnlyMode(value);
    scope.bridge.settings.setCloudWhenNeeded = async value => f.owner.setCloudWhenNeeded(value);
    vm.runInContext(cloudSource.replace(/^import .*;\n/gm, "").replace(/export /g, "") + "\nglobalThis.component = CloudModeChoice;", scope);
    const a = client.mount(() => scope.component());
    a.render(); await flush();
    let select = nodes(a.render()).find(node => node.type === "select");
    assert.equal(select.props.value, shownBefore, JSON.stringify(stored));
    assert.equal(select.props.disabled, false);
    await select.props.onChange({ target: { value: choice } }); await flush();
    for (const [key, value] of Object.entries(expected)) assert.equal(f.saved[key], value, `${choice}: ${key}`);
    if (!("cloudWhenNeeded" in expected)) assert.equal(f.saved.cloudWhenNeeded, stored.cloudWhenNeeded, "the other setting is left as it was");
    select = nodes(a.render()).find(node => node.type === "select");
    assert.equal(select.props.value, choice);
    a.unmount(); assert.equal(client.listeners(), 0);
  }
});

test("the cloud choice reads as one of three and waits for the settings it depends on", async () => {
  const cloudSource = fs.readFileSync(path.join(__dirname, "../src/settings-cloud.mjs"), "utf8");
  const exported = vm.runInNewContext(cloudSource.replace(/^import .*;\n/gm, "").replace(/export /g, "") + "\n;({ cloudMode, cloudModeWrites, CLOUD_MODES })", { t: englishText,});
  const { cloudMode, CLOUD_MODES } = exported;
  const cloudModeWrites = (...args) => JSON.parse(JSON.stringify(exported.cloudModeWrites(...args)));
  assert.deepEqual(CLOUD_MODES.map(entry => entry.value).join(), "needed,cloud,mac", "Cloud when needed is the first and default choice");
  assert.equal(cloudMode(null, true), null);
  assert.equal(cloudMode(false, null), null);
  assert.equal(cloudMode(true, null), "mac");
  assert.equal(cloudMode(false, true), "needed");
  assert.equal(cloudMode(false, false), "cloud");
  assert.deepEqual(cloudModeWrites("mac", true, false), []);
  assert.deepEqual(cloudModeWrites("needed", false, true), []);
  assert.deepEqual(cloudModeWrites("cloud", true, true), [["cloudWhenNeeded", false], ["macOnlyMode", false]], "the cloud comes back on already in the chosen mode");
});

for (const [name, key, target, expected] of [
  ["AccentPicker", "accent", "button", "blue"],
  ["YouPage", "appearance", "select", "dark"],
]) test(`actual ${name} keeps ordinary manual controls connected to the shared setting`, async () => {
  const { html } = await import("htm/preact/standalone");
  const f = fixture(), client = f.window();
  const scope = client.context;
  Object.assign(scope, { html, ...realParts(html), t: text => text, Spinner: "Spinner", LanguageRow: "LanguageRow", AccentPicker: "AccentPicker", SignInMethods: "SignInMethods",
    useMacOnlyMode: () => scope.subject.useLocalSetting("macOnlyMode", null, false),
    DEFAULT_ACCENT: "default", ACCENTS: [{ value: "blue", label: "Blue" }],
    document: { documentElement: { dataset: {} } }, Button: "Button", StatePanel: "StatePanel", TASK_EMAIL_COPY: { kinds: [] },
  });
  for (const [key, method] of [["setMacOnlyMode", "setMacOnlyMode"], ["setCloudWhenNeeded", "setCloudWhenNeeded"], ["setAccent", "setAccent"], ["setAppearance", "setAppearance"]]) scope.bridge.settings[key] = async value => f.owner[method](value);
  const start = settingsSource.indexOf(`function ${name}(`);
  const body = settingsSource.slice(start);
  const next = body.search(/\n(?:\/\*\*[\s\S]*?\*\/\n)?function [A-Z]/);
  const componentSource = next < 0 ? body : body.slice(0, next);
  vm.runInContext(componentSource + `\nglobalThis.component = ${name};`, scope);
  const a = client.mount(() => scope.component({ auth: {}, settings: { account: {} } }));
  a.render(); await flush();
  let control = nodes(a.render()).find(node => node.type === target && (target !== "select" || node.props["aria-label"] === "Appearance"));
  assert.ok(control, name);
  if (name === "AccentPicker") control.props.onClick();
  else await control.props.onChange({ target: { checked: expected, value: expected } });
  await flush();
  assert.equal(f.saved[key], expected);
  control = nodes(a.render()).find(node => node.type === target && (target !== "select" || node.props["aria-label"] === "Appearance"));
  assert.equal(target === "input" ? control.props.checked : target === "select" ? control.props.value : control.props["aria-checked"], target === "button" ? true : expected);
  a.unmount(); assert.equal(client.listeners(), 0);
});

test("failed initial cloud reads retain the existing fallback and cannot replace a newer notification", async () => {
  const f = fixture(), client = f.window(); let fail;
  client.bridge.settings.macOnlyMode = () => new Promise((_resolve, reject) => { fail = reject; });
  const a = client.mount(() => client.context.subject.useLocalSetting("macOnlyMode", null, false));
  assert.equal(a.render(), null); await flush(); fail(Error("unavailable")); await flush();
  assert.equal(a.render(), false);
  client.emit("auth:changed", {}); await flush();
  f.owner.setMacOnlyMode({ on: true }); fail(Error("late unavailable")); await flush();
  assert.equal(a.render(), true); a.unmount();
});

test("unmounted read results do not populate the next mount's preference", async () => {
  const f = fixture(), client = f.window(); let release;
  client.bridge.settings.accent = () => new Promise(resolve => { release = resolve; });
  const a = client.mount(() => client.context.subject.useLocalSetting("accent"));
  a.render(); await flush(); a.unmount(); release("emerald"); await flush();
  const b = client.mount(() => client.context.subject.useLocalSetting("accent"));
  assert.equal(b.render(), null); b.unmount();
});

test("an older shell's pending initial read cannot suppress a later ordinary save receipt", async () => {
  const f = fixture({ oldShell: true }), client = f.window(); let release;
  client.bridge.settings.macOnlyMode = () => new Promise(resolve => { release = resolve; });
  const a = client.mount(() => client.context.subject.useLocalSetting("macOnlyMode"));
  a.render(); await flush();
  const save = client.context.subject.saveLocalSetting("macOnlyMode", async payload => { f.owner.setMacOnlyMode(payload); release(false); await flush(); return true; }, { on: true });
  await save;
  assert.equal(a.render(), true); a.unmount();
});

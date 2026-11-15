"use strict";

// Writes docs/generated/shell-calls.md, the inventory of every call, event
// and relay the interface package (@agentsky/desktop-ui, ui/) may reach in
// this shell, read from the shell itself. The rules those calls follow are
// the hand-written docs/shell-contract.md. The inventory is never committed:
// two changes that each add a call would each carry their own copy, and a
// merge of both would match neither. The bridge is read by loading
// src/preload.js and the other preloads against a fake `electron`; each
// call's payload is read from the handler the main process registers for
// its channel.
//
//   node scripts/shell-contract.js           write the inventory
//   node scripts/shell-contract.js --stdout  print it instead

const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");

const desktop = path.join(__dirname, "..");
const SRC = path.join(desktop, "src");
const CONTRACT = path.join(desktop, "docs", "shell-contract.md");
const OUTPUT = path.join(desktop, "docs", "generated", "shell-calls.md");

/** Loads a preload against a fake `electron`, returning the bridges it exposed and the window/ipc listeners it set. */
function loadPreload(file) {
  const exposed = {};
  const invoke = (channel, payload) => ({ kind: "invoke", channel, payload });
  const send = (channel, payload) => ({ kind: "send", channel, payload });
  const ipcListeners = [];
  const fake = {
    contextBridge: { exposeInMainWorld: (name, api) => { exposed[name] = api; } },
    ipcRenderer: { invoke, send, on: (channel, listener) => { ipcListeners.push(channel); return listener; }, removeListener() {} },
    webUtils: { getPathForFile: (file) => ({ kind: "webUtils", channel: "getPathForFile", payload: file }) },
  };
  const windowListeners = [];
  const originalLoad = Module._load;
  const originalWindow = globalThis.window;
  globalThis.window = { addEventListener: (type) => windowListeners.push(type), postMessage() {} };
  Module._load = function patched(request, ...rest) {
    if (request === "electron") return fake;
    return originalLoad.call(this, request, ...rest);
  };
  try {
    delete require.cache[require.resolve(file)];
    require(file);
  } finally {
    Module._load = originalLoad;
    globalThis.window = originalWindow;
  }
  return { exposed, ipcListeners, windowListeners, source: fs.readFileSync(file, "utf8") };
}

/** The device plugins beside this checkout (../device-plugins/<id>/src), whose handlers answer calls the open app
 *  leaves to them (call notes are the Meetings plugin's). */
const DEVICE_PLUGINS = path.join(desktop, "..", "device-plugins");

/** The `handle("channel", <params> =>` registrations across src/main and the device plugins' src, channel → the
 *  handler's parameter text (a device plugin's carries `plugin`, its id). */
function handlerParameters() {
  const found = new Map();
  const files = [];
  const walk = (dir, plugin = null) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) walk(path.join(dir, entry.name), plugin);
      else if (entry.name.endsWith(".js")) files.push({ file: path.join(dir, entry.name), plugin });
    }
  };
  walk(path.join(SRC, "main"));
  const plugins = fs.existsSync(DEVICE_PLUGINS) ? fs.readdirSync(DEVICE_PLUGINS).filter((id) => fs.existsSync(path.join(DEVICE_PLUGINS, id, "plugin.json")) && fs.existsSync(path.join(DEVICE_PLUGINS, id, "src"))).sort() : [];
  for (const id of plugins) walk(path.join(DEVICE_PLUGINS, id, "src"), id);
  for (const { file, plugin } of files) {
    const text = fs.readFileSync(file, "utf8");
    // `handle("channel", …)` answers a call; `ipcMain.on("channel", (event, …) =>` takes a fire-and-forget send.
    const pattern = /\b(handle|ipcMain\.on)\(\s*"([a-zA-Z:-]+)"\s*,\s*/g;
    let match;
    while ((match = pattern.exec(text))) {
      const channel = match[2];
      const fireAndForget = match[1] === "ipcMain.on";
      let at = pattern.lastIndex;
      if (text.startsWith("async ", at)) at += 6;
      let params;
      if (text[at] === "(") {
        let depth = 0;
        let end = at;
        for (; end < text.length; end += 1) {
          if (text[end] === "(") depth += 1;
          else if (text[end] === ")") { depth -= 1; if (depth === 0) break; }
        }
        params = text.slice(at + 1, end);
      } else {
        const name = /^[A-Za-z_$][\w$.]*/.exec(text.slice(at))?.[0];
        const declared = name && new RegExp(`(?:function\\s+${name.replace(/\./g, "\\.")}\\s*\\(([^)]*)\\)|(?:const|let)\\s+${name}\\s*=\\s*(?:async\\s*)?\\(([^)]*)\\)\\s*=>)`).exec(text);
        params = declared ? (declared[1] ?? declared[2] ?? "") : (name ? `${name}(…)` : "");
      }
      params = params.replace(/\s+/g, " ").trim();
      if (fireAndForget) params = params.replace(/^_?event\s*,\s*/, "");
      if (!found.has(channel)) found.set(channel, plugin ? { params, plugin } : params);
    }
  }
  return found;
}

function describePayload(found) {
  if (found && typeof found === "object") return `${describePayload(found.params)} (the ${found.plugin} device plugin; without it the call fails)`;
  const params = found;
  if (params === undefined) return "_no handler in `src/main`: the call always fails_";
  if (params === "" || params === "_event") return "none";
  if (/^(payload|_?event, ?payload)$/.test(params)) return "an object the handler reads as a whole";
  return `\`${params.replace(/\|/g, "\\|")}\``;
}

/** The event names a preload's `on()` accepts, read from its `EVENTS` set. */
function eventsOf(source) {
  const match = /const EVENTS = new Set\(\[([^\]]*)\]\)/.exec(source);
  return match ? [...match[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]) : [];
}

/** The channels the main process pushes to the main page (`sendToPage`) and to the other windows. */
function pushedChannels() {
  const channels = new Map();
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(file);
      else if (entry.name.endsWith(".js")) {
        const text = fs.readFileSync(file, "utf8");
        for (const match of text.matchAll(/\b(?:sendToPage|send|notify|webContents\.send)\(\s*"([a-zA-Z:-]+)"/g)) {
          const where = path.relative(desktop, file);
          if (!channels.has(match[1])) channels.set(match[1], new Set());
          channels.get(match[1]).add(where);
        }
      }
    }
  };
  walk(path.join(SRC, "main"));
  return channels;
}

/** Every `<namespace>.<name>` call the main window's bridge (`window.agentsky`) exposes, with its channel and kind
 *  (`invoke`, `send` or `webUtils`), read by loading the preload. Needs nothing installed. */
function bridgeCalls(preloadFile = path.join(SRC, "preload.js")) {
  const rows = [];
  for (const [namespace, members] of Object.entries(loadPreload(preloadFile).exposed.agentsky ?? {})) {
    if (typeof members === "function") continue;
    for (const [name, fn] of Object.entries(members)) {
      const probe = fn({ "…": true });
      rows.push({ namespace, name, kind: probe.kind, channel: probe.channel });
    }
  }
  return rows;
}

function mainBridgeTable(params) {
  return bridgeCalls().map((row) => ({ ...row, payload: row.kind === "webUtils" ? "a `File` from a drop or a file input" : describePayload(params.get(row.channel)) }));
}

/** The inventory: every call, event and relay the interface may reach, as the code says today. */
function render() {
  const { SHELL_CONTRACT } = require("../src/main/ui-package");
  const { PAGE_EVENTS } = require("../src/main/meeting-events");
  const main = loadPreload(path.join(SRC, "preload.js"));
  const quickAsk = loadPreload(path.join(SRC, "preload-quick-ask.js"));
  const annotate = loadPreload(path.join(SRC, "preload-artifact-annotate.js"));
  const edit = loadPreload(path.join(SRC, "preload-artifact-edit.js"));
  const params = handlerParameters();
  const pushed = pushedChannels();
  const rows = mainBridgeTable(params);
  const events = eventsOf(main.source);
  const byNamespace = new Map();
  for (const row of rows) {
    if (!byNamespace.has(row.namespace)) byNamespace.set(row.namespace, []);
    byNamespace.get(row.namespace).push(row);
  }
  const sets = (source, name) => [...(new RegExp(`const ${name} = new Set\\(\\[([^\\]]*)\\]\\)`).exec(source)?.[1] ?? "").matchAll(/"([^"]+)"/g)].map((m) => `\`${m[1]}\``).join(", ");
  const code = (value) => `\`${value}\``;
  const out = [];
  out.push(`# Shell calls, version ${SHELL_CONTRACT}`);
  out.push("");
  out.push("<!-- Generated by scripts/shell-contract.js from src/preload*.js and the handlers in src/main. Not committed; run `node scripts/shell-contract.js` to refresh it. -->");
  out.push("");
  out.push("Every call, event and relay the interface may reach today, under the rules of [the shell contract](../shell-contract.md).");
  out.push("");
  out.push("## `window.agentsky`: the main window's bridge");
  out.push("");
  out.push(`${rows.length} calls in ${byNamespace.size} namespaces, each answered by the handler registered for its channel. The payload column is that handler's parameter as written in \`src/main\`: destructured names are the fields the call may carry (a default marks an optional one).`);
  out.push("");
  for (const [namespace, members] of byNamespace) {
    out.push(`### \`${namespace}\``);
    out.push("");
    out.push("| Call | Channel | Payload |");
    out.push("|---|---|---|");
    for (const row of members) out.push(`| ${code(`${namespace}.${row.name}`)} | ${code(row.channel)}${row.kind === "send" ? " (send)" : ""} | ${row.payload} |`);
    out.push("");
  }
  out.push("### Events the main process pushes to the main page");
  out.push("");
  out.push(`The ${events.length} names \`window.agentsky.on\` accepts (\`EVENTS\` in \`src/preload.js\`). The listener gets the event's payload as its one argument. A name without a sender today is reserved for the page's own use or a sender that is behind another module's \`send\`.`);
  out.push("");
  out.push("| Event | Sent from |");
  out.push("|---|---|");
  for (const event of events) out.push(`| ${code(event)} | ${pushed.has(event) ? [...pushed.get(event)].sort().map(code).join(", ") : "—"} |`);
  out.push("");
  out.push("#### `meeting-notes:event`");
  out.push("");
  out.push("Every call-notes event is one object with a `type`; the other fields by type (`PAGE_EVENTS` in `src/main/meeting-events.js`, the contract the Meetings device plugin sends by):");
  out.push("");
  out.push("| `type` | Fields |");
  out.push("|---|---|");
  for (const [type, fields] of Object.entries(PAGE_EVENTS)) out.push(`| ${code(type)} | ${fields} |`);
  out.push("");
  out.push("## `window.agentskyQuickAsk`: the Quick Ask panel");
  out.push("");
  out.push("| Call | Channel | Payload |");
  out.push("|---|---|---|");
  for (const [name, fn] of Object.entries(quickAsk.exposed.agentskyQuickAsk)) {
    if (name === "onLanguage") { out.push(`| ${code("onLanguage(listener)")} | ${code("settings:changed")} (event) | the listener gets only a validated interface language; returns an unsubscribe function |`); continue; }
    if (name === "onAccent") { out.push(`| ${code("onAccent(listener)")} | ${code("quick-ask:accent")} (event) | the listener gets the accent name |`); continue; }
    const probe = fn("…");
    out.push(`| ${code(`${name}(…)`)} | ${code(probe.channel)} | ${JSON.stringify(probe.payload ?? null).replace(/"…"/g, "<text or view>")} |`);
  }
  out.push("");
  out.push("## Artifact views: the message types relayed");
  out.push("");
  out.push(`- **Editing** (\`src/preload-artifact-edit.js\`), page to main process on \`artifacts:edit-message\`: ${sets(edit.source, "RELAYED")}.`);
  out.push(`- **Annotating** (\`src/preload-artifact-annotate.js\`), page to main process on \`artifacts:annotation-from-page\`: ${sets(annotate.source, "FROM_PAGE")}; main process to page on \`artifacts:annotation-to-page\`: ${sets(annotate.source, "TO_PAGE")}.`);
  out.push("");
  return `${out.join("\n")}`;
}

function main() {
  const next = render();
  if (process.argv.includes("--stdout")) {
    process.stdout.write(next);
    return;
  }
  fs.mkdirSync(path.dirname(OUTPUT), { recursive: true });
  fs.writeFileSync(OUTPUT, next);
  console.log(`shell-contract: wrote ${path.relative(desktop, OUTPUT)} (not committed; the rules are ${path.relative(desktop, CONTRACT)})`);
}

if (require.main === module) main();

module.exports = { render, CONTRACT, OUTPUT, loadPreload, bridgeCalls, handlerParameters, eventsOf };

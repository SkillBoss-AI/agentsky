"use strict";

// A failure bar in the composer says what happened in plain words and offers one action: "Try again" for a retry,
// "Dismiss" for a bar that can only be closed. A person never reads an exception's own message.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const htm = require("htm");
const { englishText } = require("./i18n-stub");

const SRC = path.join(__dirname, "..", "src");
const read = (name) => fs.readFileSync(path.join(SRC, name), "utf8");

function element(type, props, ...children) {
  if (typeof type === "function") return type({ ...props, children: children.length > 1 ? children : children[0] });
  return { type, props: props ?? {}, children };
}
const html = htm.bind(element);
const parts = {
  IconButton: ({ label, ...props }) => ({ type: "button", props: { ...props, "aria-label": label }, children: [] }),
  Icon: ({ name }) => ({ type: "svg", props: { name }, children: [] }),
  Spinner: () => ({ type: "spinner", props: {}, children: [] }),
};
const strip = (code) => code.replace(/^import [\s\S]*?;$/gm, "").replace(/\bexport (?=(?:async )?function|const|let)/g, "");
const words = (tree) => (tree == null || typeof tree === "boolean" ? "" : typeof tree !== "object" ? String(tree) : Array.isArray(tree) ? tree.map(words).join(" ") : words(tree.children));
const nodes = (tree, found = []) => {
  if (Array.isArray(tree)) tree.forEach((child) => nodes(child, found));
  else if (tree && typeof tree === "object") { found.push(tree); nodes(tree.children, found); }
  return found;
};

async function composerParts() {
  const copy = await import("../src/web-failure-copy.mjs");
  const StatusBar = vm.runInNewContext(`${strip(read("status-bar.mjs"))}\n;StatusBar`, { html, t: englishText, ...parts }, { filename: "status-bar.mjs" });
  const source = read("composer.mjs");
  const begin = source.indexOf("/**\n * Every failure in or under a composer");
  const end = source.indexOf("\n}\n", source.indexOf("function LocalModelNotice(")) + 3;
  assert.ok(begin > 0 && end > begin, "ComposerFailure and LocalModelNotice are in composer.mjs");
  const ui = vm.runInNewContext(`${source.slice(begin, end)}\n;({ ComposerFailure, LocalModelNotice })`, { html, t: englishText, StatusBar, ...copy }, { filename: "composer.mjs" });
  return { ...ui, ...copy };
}

const RAW = [
  Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" }),
  new TypeError("Failed to fetch"),
  new Error("Error invoking remote method 'local:models': spawn codex ENOENT at /usr/local/bin"),
  { code: "internal", message: "{\"error\":\"upstream 502 from gateway-7\"}" },
];

test("the mapping: a timeout or abort is too long, a lost connection is the network, anything else the context's line", async () => {
  const { failureCopy } = await composerParts();
  assert.equal(failureCopy(RAW[0], "models"), "This took too long. Try again.");
  assert.equal(failureCopy({ name: "AbortError", message: "This operation was aborted" }), "This took too long. Try again.");
  assert.equal(failureCopy(RAW[1]), "Can't reach AgentSky. Check your connection and try again.");
  assert.equal(failureCopy(RAW[2], "models"), "Couldn't load models. Try again.");
  assert.equal(failureCopy(RAW[3]), "Something went wrong. Try again.");
});

test("a composer failure bar never draws an exception's message, in any context", async () => {
  const { ComposerFailure, FAILURE_COPY, failureCopy } = await composerParts();
  for (const context of Object.keys(FAILURE_COPY)) {
    for (const error of RAW) {
      const bar = ComposerFailure({ error, context, actionLabel: "Dismiss", onAction() {} });
      const drawn = `${words(bar)} ${bar.props.label ?? ""} ${nodes(bar).map((node) => node.props?.["aria-label"] ?? "").join(" ")}`;
      assert.doesNotMatch(drawn, /aborted due to timeout|Failed to fetch|ENOENT|remote method|upstream 502|gateway-7/, `${context}: ${error.message}`);
      assert.match(drawn, new RegExp(failureCopy(error, context).replace(/[.?*+()[\]]/g, "\\$&")));
    }
  }
  assert.match(words(ComposerFailure({ label: "Choose one agent first." })), /Choose one agent first\./, "the composer's own sentence is drawn as written");
});

test("the local models bar the owner saw reads plainly, leaves Try again to its one action, and says it once", async () => {
  const { LocalModelNotice } = await composerParts();
  let retried = 0;
  const bar = LocalModelNotice({ state: { error: RAW[0], retry: () => { retried += 1; } } });
  assert.match(words(bar), /This took too long\./);
  assert.equal(words(bar).match(/Try again/g)?.length, 1, "the sentence leaves the retry to the button");
  assert.doesNotMatch(words(bar), /aborted due to timeout/);
  const buttons = nodes(bar).filter((node) => node.type === "button");
  assert.deepEqual(buttons.map((node) => words(node).trim()), ["Try again"]);
  buttons[0].props.onClick();
  assert.equal(retried, 1);
  assert.equal(LocalModelNotice({ state: { error: null } }), null);
});

test("every composer failure bar takes caught failures as `error`, and its action is Try again or Dismiss", () => {
  const source = read("composer.mjs");
  const uses = [...source.matchAll(/<\$\{ComposerFailure\}(.*?)\/>/g)].map((match) => match[1]);
  assert.ok(uses.length >= 9, `found ${uses.length} bars`);
  for (const use of uses) {
    // The attachment queue words its own failures through failureCopy before they reach `error` (checked below).
    const label = (use.match(/\blabel=\$\{([^}]*)\}/)?.[1] ?? "").replace("attachments?.error", "");
    assert.doesNotMatch(label, /rror|notice|message|cause/i, `a caught failure goes in error=, not label=: ${use.trim()}`);
    const action = use.match(/\bactionLabel=\$\{(.*?)\}\s+(?:actionName|onAction)=/)?.[1];
    if (action) assert.match(action, /t\(TRY_AGAIN\)|t\("Dismiss"\)/, use.trim());
  }
  assert.doesNotMatch(source, /"Retry models"|"Fork again"/);
});

test("no composer failure stores an exception's message for a person to read", () => {
  const composer = read("composer.mjs");
  for (const setter of ["setSecretError", "setEngineError", "setReachError"]) assert.doesNotMatch(composer, new RegExp(`${setter}\\([^;]*\\.message`), setter);
  const local = composer.slice(composer.indexOf("function useLocalEngine("), composer.indexOf("function LocalModelNotice("));
  assert.doesNotMatch(local, /error: cause\.message/);
  for (const hook of ["function usePermissionMode(", "function useCloudPermissionMode(", "function useEngine(", "function useGoal("]) {
    const at = composer.indexOf(hook);
    assert.ok(at > 0, hook);
    assert.doesNotMatch(composer.slice(at, composer.indexOf("\n}\n", at)), /setError\([^;]*\.message/, hook);
  }
  assert.doesNotMatch(read("attachment-queue.mjs"), /setError\(cause\.message\)|error: cause\.message/);
  assert.doesNotMatch(read("app.mjs"), /setOptionsError\(cause\.message\)/);
});

test("a known refusal keeps its sentence on a composer bar", async () => {
  const { ComposerFailure } = await composerParts();
  const drawn = (error) => words(ComposerFailure({ error, context: "start" }));
  assert.match(drawn({ code: "session_busy", message: "409 busy" }), /This chat is busy\. Wait for it to finish, then try again\./);
  assert.match(drawn({ code: "insufficient_credits", message: "You're out of credits. Add credits to keep going." }), /You're out of credits\./);
  assert.match(drawn({ code: "forbidden", message: "Forbidden: scope" }), /You don't have access to do this\./);
  assert.match(drawn("The draft could not be saved. Try again."), /The draft could not be saved\. Try again\./);
  assert.match(drawn(new Error("Codex exited with signal SIGTERM.")), /Couldn't start the chat\. Try again\./);
});

test("every failure from the shell reaches the page as words for a person, keeping the shell's own sentence", async () => {
  const copy = await import("../src/web-failure-copy.mjs");
  const source = read("bridge.mjs");
  const body = source.slice(source.indexOf("export class BridgeError"), source.indexOf("\nconst unwrap"));
  const BridgeError = vm.runInNewContext(`${body.replace("export class", "class")}\n;BridgeError`, { ...copy, Error });
  const from = (error) => new BridgeError(error);
  assert.equal(from({ code: "failed", message: "The operation was aborted due to timeout" }).message, "This took too long. Try again.");
  assert.equal(from({ code: "failed", message: "fetch failed" }).message, "Can't reach AgentSky. Check your connection and try again.");
  assert.equal(from({ code: "failed", message: "Cannot read properties of undefined (reading 'id')" }).message, "Something went wrong. Try again.");
  assert.equal(from({ code: "ENOENT", message: "spawn codex ENOENT" }).message, "Something went wrong. Try again.");
  const shell = from({ code: "required_action", message: "Turn on Screen Recording for AgentSky, then try again." });
  assert.equal(shell.message, "Turn on Screen Recording for AgentSky, then try again.");
  assert.equal(shell.worded, true);
  assert.equal(from({ code: "session_busy", message: "busy" }).message, "This chat is busy. Wait for it to finish, then try again.");
  const timeout = from({ code: "failed", message: "The operation was aborted due to timeout" });
  assert.equal(copy.failureCopy(timeout, "models"), "This took too long. Try again.", "the shell's own words stay on cause for telling a timeout");
  assert.equal(copy.failureCopy(from({ code: "failed", message: "boom at x.js:1" }), "models"), "Couldn't load models. Try again.");
  assert.equal(from({ code: "mcp_token_rejected", message: "The server refused this token." }).code, "mcp_token_rejected");
});

test("the thread's error banner and the folder picker word their failures through failureCopy", () => {
  assert.match(read("views.mjs"), /t\(failureCopy\(error\)\)/);
  assert.match(read("composer.mjs"), /t\(failureCopy\(folderError, /);
  assert.match(read("composer.mjs"), /t\(failureCopy\(reason\.message, /);
});

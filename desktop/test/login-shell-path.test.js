"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const { loginShellPath, mergePath } = require("../src/main/cli-search-dirs");

function fakeShell(script) {
  let asked;
  const spawnShell = (shell, args, options) => {
    asked = { shell, args, options };
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.kill = () => {};
    setImmediate(() => script(child));
    return child;
  };
  return { spawnShell, asked: () => asked };
}

test("the login shell's PATH is read between markers, ignoring what its profile prints", async () => {
  const shell = fakeShell((child) => { child.stdout.write("Welcome back!\n__AGENTSKY_PATH__/Users/me/.nvm/versions/node/v22/bin:/opt/homebrew/bin:/usr/bin__AGENTSKY_PATH__"); child.emit("exit", 0); });
  assert.equal(await loginShellPath({ shell: "/bin/zsh", spawnShell: shell.spawnShell }), "/Users/me/.nvm/versions/node/v22/bin:/opt/homebrew/bin:/usr/bin");
  assert.equal(shell.asked().shell, "/bin/zsh");
  assert.equal(shell.asked().args[0], "-ilc", "an interactive login shell reads .zshrc, where nvm and most tools are set up");
});

test("a shell that fails, prints no PATH or never answers changes nothing", async () => {
  assert.equal(await loginShellPath({ spawnShell: fakeShell((child) => child.emit("error", new Error("ENOENT"))).spawnShell }), null);
  assert.equal(await loginShellPath({ spawnShell: fakeShell((child) => { child.stdout.write("no markers here"); child.emit("exit", 0); }).spawnShell }), null);
  assert.equal(await loginShellPath({ spawnShell: fakeShell((child) => { child.stdout.write("__AGENTSKY_PATH____AGENTSKY_PATH__"); child.emit("exit", 0); }).spawnShell }), null);
  const started = Date.now();
  assert.equal(await loginShellPath({ timeoutMs: 200, spawnShell: fakeShell(() => {}).spawnShell }), null);
  assert.ok(Date.now() - started < 1000, "a silent shell is given up on at the timeout");
});

test("the PATH is answered as soon as it is printed, even while the profile's background process keeps the output open", async () => {
  const started = Date.now();
  const found = await loginShellPath({ shell: "/bin/sh", timeoutMs: 5_000, spawnShell: (_shell, _args, options) => require("node:child_process").spawn("/bin/sh", ["-c", "printf '__AGENTSKY_PATH__/x/bin__AGENTSKY_PATH__'; sleep 30 &  sleep 30"], options) });
  assert.equal(found, "/x/bin");
  assert.ok(Date.now() - started < 2000, `took ${Date.now() - started} ms`);
});

test("the person's PATH comes first and the app's own directories stay, each once", () => {
  assert.equal(mergePath("/Users/me/.nvm/bin:/usr/bin", "/usr/bin:/bin:/usr/sbin"), "/Users/me/.nvm/bin:/usr/bin:/bin:/usr/sbin");
  assert.equal(mergePath(null, "/usr/bin:/bin"), "/usr/bin:/bin");
});

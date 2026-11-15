"use strict";

const { EventEmitter } = require("node:events");
const { spawn } = require("node:child_process");

/** Codex snapshots the login shell's environment into CODEX_HOME/shell_snapshots. A launch's environment can
 *  carry a provider key (a custom provider's env_key) and CODEX_HOME is app-owned private state, so every launch
 *  turns the snapshot off and runs each command in a fresh shell instead. The flags come after the caller's
 *  arguments: `--disable` outranks `--enable`, `-c features.shell_snapshot=true` and a `features` table in any
 *  position, and the final `-c` outranks every earlier `-c`. */
const NO_SHELL_SNAPSHOT = ["--disable", "shell_snapshot", "-c", "features.shell_snapshot=false"];

/** The native stdio transport used by LocalRun and its original-home credential reader. */
class CodexServer extends EventEmitter {
  constructor({ binary, cwd, env, args = [], spawnProcess = spawn, requestTimeout = 30_000, onRequest = null }) {
    super();
    this.pending = new Map();
    this.sequence = 0;
    this.closed = false;
    this.requestTimeout = requestTimeout;
    this.onRequest = onRequest;
    this.proc = spawnProcess(binary, ["app-server", "--listen", "stdio://", ...args, ...NO_SHELL_SNAPSHOT], { cwd, env, detached: true, stdio: ["pipe", "pipe", "pipe"] });
    this.proc.stdout.setEncoding("utf8");
    let buffer = "";
    this.proc.stdout.on("data", chunk => {
      buffer += chunk.toString("utf8");
      let newline;
      while ((newline = buffer.indexOf("\n")) !== -1) {
        const line = buffer.slice(0, newline);
        buffer = buffer.slice(newline + 1);
        let message;
        try { message = JSON.parse(line); } catch { continue; }
        this.receive(message);
      }
    });
    this.proc.stderr.on("data", () => {});
    this.proc.stdin.on("error", () => {});
    this.proc.on("error", () => this.finish());
    this.proc.on("close", (code, signal) => this.finish(code, signal));
  }

  async initialize() {
    await this.request("initialize", { clientInfo: { name: "agentsky_mac", title: "AgentSky", version: require("../../package.json").version }, capabilities: { experimentalApi: true } });
    this.write({ method: "initialized", params: {} });
    return this;
  }

  write(message) {
    if (this.closed || this.proc.stdin.destroyed) throw new Error("Codex stopped before finishing.");
    this.proc.stdin.write(`${JSON.stringify(message)}\n`);
  }

  request(method, params) {
    return new Promise((resolve, reject) => {
      const id = ++this.sequence;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(Object.assign(new Error(`Codex did not answer ${method}.`), { code: "native_timeout" }));
      }, this.requestTimeout);
      this.pending.set(id, { resolve, reject, timer, method });
      try { this.write({ id, method, params }); }
      catch (error) { clearTimeout(timer); this.pending.delete(id); reject(error); }
    });
  }

  receive(message) {
    if (message.id !== undefined && message.method) {
      Promise.resolve().then(() => {
        if (!this.onRequest) throw new Error("This native request is unavailable.");
        return this.onRequest(message.method, message.params);
      }).then(result => this.write({ id: message.id, result }), () => {
        if (!this.closed) this.write({ id: message.id, error: { code: -32000, message: "The request could not be authorized. Try again." } });
      }).catch(() => {});
      return;
    }
    const pending = this.pending.get(message.id);
    if (pending) {
      this.pending.delete(message.id);
      clearTimeout(pending.timer);
      if (message.error) pending.reject(Object.assign(new Error(`Codex could not complete ${pending.method}.`), { code: "native_request_failed", nativeCode: message.error.code }));
      else pending.resolve(message.result);
    } else if (typeof message.method === "string") this.emit("notification", message);
  }

  finish(code = null, signal = null) {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.killTimer);
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(new Error("Codex stopped before finishing."));
    }
    this.pending.clear();
    this.emit("close", code, signal);
  }

  async close() {
    if (this.closed) return;
    const done = new Promise(resolve => this.once("close", resolve));
    this.proc.stdin.end();
    this.killTimer = setTimeout(() => this.stop("SIGKILL"), 1500);
    await done;
  }

  stop(signal = "SIGTERM") {
    if (this.closed) return;
    try { process.kill(-this.proc.pid, signal); }
    catch { this.proc.kill(signal); }
  }
}

/** The Terminal command that signs in the Codex CLI at `binary`. It names that file, because the `codex` a login
 *  shell finds can be another program or none at all (a copy inside ChatGPT.app is on no PATH). */
function codexSignInCommand(binary) {
  const word = /^[\w@%+=:,./-]+$/.test(binary) ? binary : `'${binary.replaceAll("'", "'\\''")}'`;
  return `${word} login`;
}

module.exports = { CodexServer, codexSignInCommand };

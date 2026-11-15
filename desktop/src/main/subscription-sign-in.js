"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn: spawnProcess } = require("node:child_process");
const { cliSearchDirs } = require("./cli-search-dirs");

const SIGN_IN_TIMEOUT_MS = 10 * 60 * 1000;

const SEARCH_DIRS = cliSearchDirs();

const ANSI = /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[[0-9;?]*[ -/]*[@-~]/g;

/** The token `claude setup-token` prints, rejoined if the terminal wrapped it. */
function claudeTokenFrom(output) {
  const text = output.replace(ANSI, "");
  const start = text.lastIndexOf("sk-ant-oat");
  if (start < 0) return null;
  const [firstLine, ...continuation] = text.slice(start).split(/\r\n|[\r\n]/);
  let token = firstLine.match(/^[A-Za-z0-9_-]+/)[0];
  if (firstLine.trimEnd() === token) {
    for (const line of continuation) {
      const fragment = line.trim();
      if (!/^[A-Za-z0-9_-]+$/.test(fragment)) break;
      token += fragment;
      if (token.length > 400) return null;
    }
  }
  return token.length > 30 && token.length <= 400 ? token : null;
}

const PROVIDERS = {
  anthropic: {
    agent: "claude_code",
    command: (bin) => ["/bin/sh", ["-c", 'cat | /usr/bin/script -q /dev/null /bin/sh -c "$1" "$0"', bin,
      'echo $$ > "$CLAUDE_CONFIG_DIR/.pid"; stty cols 1000 rows 50 2>/dev/null; exec "$0" setup-token']],
    env: (dir) => ({ CLAUDE_CONFIG_DIR: dir }),
    credential: (_dir, output) => claudeTokenFrom(output),
  },
  openai: {
    agent: "codex",
    prepare: (dir) => fs.writeFileSync(path.join(dir, "config.toml"), 'cli_auth_credentials_store = "file"\n'),
    command: (bin) => [bin, ["login"]],
    env: (dir) => ({ CODEX_HOME: dir }),
    credential: (dir) => {
      try {
        return fs.readFileSync(path.join(dir, "auth.json"), "utf8");
      } catch {
        return null;
      }
    },
  },
};

/**
 * Connects a Claude or ChatGPT plan with the provider's own CLI on this Mac:
 * the CLI signs in through the browser (localhost callback, nothing to paste)
 * into a throwaway directory, so the credential is a new, independent login
 * rather than a copy of the one the person's own CLI keeps refreshing. The
 * credential goes straight from here to `save`, which stores it on the
 * platform under the app's own sign-in; the page never sees it.
 */
class LocalSubscriptionSignIn {
  constructor({ save, spawn = spawnProcess, resolveBinary, tmpRoot = os.tmpdir(), timeoutMs = SIGN_IN_TIMEOUT_MS }) {
    this.save = save;
    this.spawn = spawn;
    this.resolveBinary = resolveBinary;
    this.resolving = new Map();
    this.tmpRoot = tmpRoot;
    this.timeoutMs = timeoutMs;
    this.running = new Map();
  }

  /** The provider's CLI on this Mac, found the way local chats find it, so a program that only shares its name is not used. */
  async binary(provider) {
    const agent = PROVIDERS[provider]?.agent;
    return agent ? this.resolveBinary(agent) : null;
  }

  /** Providers this Mac can sign in to locally. */
  async available() {
    const providers = Object.keys(PROVIDERS);
    const binaries = await Promise.all(providers.map((provider) => this.binary(provider)));
    return providers.filter((_, index) => binaries[index]);
  }

  /** Runs the sign-in; resolves once the plan is connected, or with the reason it was not. */
  async signIn(provider) {
    const def = PROVIDERS[provider];
    if (!def) return { ok: false, error: "not_installed" };
    if (this.resolving.has(provider) || this.running.has(provider)) return { ok: false, error: "in_progress" };
    const attempt = Symbol(provider);
    this.resolving.set(provider, attempt);
    let bin;
    try {
      bin = await this.binary(provider);
      if (this.resolving.get(provider) !== attempt) return { ok: false, error: "cancelled" };
    } finally {
      if (this.resolving.get(provider) === attempt) this.resolving.delete(provider);
    }
    if (!bin) return { ok: false, error: "not_installed" };
    const dir = fs.mkdtempSync(path.join(this.tmpRoot, "agentsky-sign-in-"));
    fs.chmodSync(dir, 0o700);
    try {
      def.prepare?.(dir);
      const output = await this.run(provider, def, bin, dir);
      if (output === null) return { ok: false, error: "cancelled" };
      const credential = def.credential(dir, output);
      if (!credential) return { ok: false, error: "not_signed_in" };
      try {
        const saved = await this.save(provider, credential);
        return { ok: true, label: typeof saved?.label === "string" ? saved.label : null };
      } catch (error) {
        return { ok: false, error: error?.status === 401 ? "signed_out" : "save_failed", ...(typeof error?.message === "string" ? { message: error.message } : {}) };
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }

  run(provider, def, bin, dir) {
    return new Promise((resolve) => {
      const [command, args] = def.command(bin);
      const pathDirs = [path.dirname(bin), ...SEARCH_DIRS, process.env.PATH ?? ""].join(":");
      const child = this.spawn(command, args, {
        env: { ...process.env, ...def.env(dir), PATH: pathDirs, TERM: "xterm-256color" },
        stdio: ["pipe", "pipe", "pipe"],
        detached: true,
      });
      const stop = () => {
        let inner = NaN;
        try {
          inner = Number(fs.readFileSync(path.join(dir, ".pid"), "utf8").trim());
        } catch {}
        for (const target of [inner, -inner, -child.pid]) {
          if (!Number.isInteger(target) || target === 0) continue;
          try {
            process.kill(target, "SIGTERM");
          } catch {}
        }
        child.kill("SIGTERM");
      };
      let output = "";
      let cancelled = false;
      const collect = (chunk) => {
        output += chunk.toString();
        if (output.length > 200_000) output = output.slice(-100_000);
      };
      child.stdout?.on("data", collect);
      child.stderr?.on("data", collect);
      const timer = setTimeout(stop, this.timeoutMs);
      this.running.set(provider, {
        dir,
        cancel: () => {
          cancelled = true;
          stop();
        },
        // Claude may show a code on its page instead of finishing on localhost.
        write: (text) => {
          if (!child.stdin || child.stdin.destroyed) return false;
          child.stdin.write(`${text}\r`);
          return true;
        },
      });
      child.on("close", () => {
        clearTimeout(timer);
        this.running.delete(provider);
        resolve(cancelled ? null : output);
      });
      child.on("error", () => {
        clearTimeout(timer);
        this.running.delete(provider);
        resolve(cancelled ? null : output);
      });
    });
  }

  cancel(provider) {
    this.resolving.delete(provider);
    this.running.get(provider)?.cancel();
  }

  /** Stops every sign-in and removes its directory now; for application exit,
   *  when the asynchronous cleanup after each CLI exits would not get to run. */
  cancelAll() {
    this.resolving.clear();
    for (const [provider, active] of this.running) {
      active.cancel();
      fs.rmSync(active.dir, { recursive: true, force: true });
      this.running.delete(provider);
    }
  }

  /** Hands the code Claude's page shows to the waiting CLI. */
  submitCode(provider, code) {
    const value = typeof code === "string" ? code.trim() : "";
    if (!/^[A-Za-z0-9_#.~-]{8,1024}$/.test(value)) return { ok: false, error: "invalid_code" };
    return this.running.get(provider)?.write(value) ? { ok: true } : { ok: false, error: "not_waiting" };
  }
}

module.exports = { LocalSubscriptionSignIn, claudeTokenFrom };

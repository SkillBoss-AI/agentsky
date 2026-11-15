"use strict";

const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");

/**
 * Where an agent CLI such as `claude` or `codex` is usually installed on a Mac, searched after the login shell's
 * PATH. An app opened from the Dock gets only the system PATH, so a CLI installed by Anthropic's or OpenAI's
 * installer, npm, Bun, Volta or Homebrew would otherwise not be found.
 * @param {string} [home]
 * @returns {string[]}
 */
function cliSearchDirs(home = os.homedir()) {
  return [
    path.join(home, ".local", "bin"),
    path.join(home, ".npm-global", "bin"),
    path.join(home, ".bun", "bin"),
    path.join(home, ".volta", "bin"),
    "/opt/homebrew/bin",
    "/usr/local/bin",
    "/usr/bin",
  ];
}

const MARK = "__AGENTSKY_PATH__";

/**
 * The PATH the person's own terminal has, read once from their login shell (`$SHELL -ilc`), or null when the shell
 * does not answer in time. It answers as soon as the PATH is printed and never waits past `timeoutMs`: a profile that
 * leaves a background process holding the shell's output open once kept the app's first local turn waiting minutes. An app opened from the Dock gets only the system PATH, so without it the agents it runs
 * would not find tools the person set up in their shell profile, such as Node from nvm.
 * @param {{ shell?: string, timeoutMs?: number, spawnShell?: typeof spawn }} [options]
 * @returns {Promise<string|null>}
 */
function loginShellPath({ shell = process.env.SHELL || "/bin/zsh", timeoutMs = 5_000, spawnShell = spawn } = {}) {
  return new Promise((resolve) => {
    const between = new RegExp(`${MARK}(.*?)${MARK}`, "s");
    let out = "";
    let settled = false;
    let child = null;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { if (child?.pid) process.kill(-child.pid, "SIGKILL"); } catch {}
      try { child?.kill("SIGKILL"); } catch {}
      child?.stdout?.destroy();
      resolve(value && value.trim() ? value.trim() : null);
    };
    const timer = setTimeout(() => finish(null), timeoutMs);
    try {
      child = spawnShell(shell, ["-ilc", `printf '%s%s%s' ${MARK} "$PATH" ${MARK}`], { env: { ...process.env, TERM: "dumb" }, stdio: ["ignore", "pipe", "ignore"], detached: true });
    } catch {
      finish(null);
      return;
    }
    child.stdout?.on("data", (chunk) => {
      out += chunk;
      const match = between.exec(out);
      if (match) finish(match[1]);
    });
    child.on("error", () => finish(null));
    child.on("exit", () => finish(between.exec(out)?.[1] ?? null));
  });
}

/**
 * The directories of `first`, then those of `second` it lacks, each directory once.
 * @param {string|null|undefined} first
 * @param {string|null|undefined} second
 * @returns {string}
 */
function mergePath(first, second) {
  return [...new Set([...(first ?? "").split(":"), ...(second ?? "").split(":")].filter(Boolean))].join(":");
}

module.exports = { cliSearchDirs, loginShellPath, mergePath };

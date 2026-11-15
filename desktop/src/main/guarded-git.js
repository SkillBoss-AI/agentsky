"use strict";

/**
 * Keeps a folder copied from the cloud from running programs through git. Such a folder brings a `.git/config` the
 * cloud agent could write, and git runs the programs that file names: a file-system monitor or a filter on `status`,
 * hooks on a commit, the ssh command or a credential helper on a fetch, an `ext::` remote. So the copy keeps only the
 * settings that say what the repository is and where its remotes are (`keepPlainGitConfig`), and every git the app
 * itself starts in a chat's folder also turns the monitor and `ext::` remotes off (`guardedGit`), for folders that
 * landed before the copy was cleaned.
 */

const fs = require("node:fs");
const path = require("node:path");
const { execFile } = require("node:child_process");

const FIXED = ["core.fsmonitor=false", "protocol.ext.allow=never"];
const KEPT = [
  /^core\.(repositoryformatversion|filemode|bare|logallrefupdates|ignorecase|precomposeunicode|symlinks|autocrlf|eol)$/,
  /^extensions\.objectformat$/,
  /^(remote|submodule)\..+\.url$/,
  /^remote\..+\.fetch$/,
  /^branch\..+\.(remote|merge|rebase)$/,
  /^submodule\..+\.active$/,
  /^user\.(name|email)$/,
];
const PLAIN_URL = /^(https:\/\/|ssh:\/\/|git@[A-Za-z0-9.-]+:)[^\s]*$/;
const WALK_DEPTH = 6;
const WALK_ENTRIES = 20_000;
const GIT_TIMEOUT_MS = 10_000;

/** The arguments for a `git` the app starts in a chat's folder: `args` behind the settings that keep the folder's own configuration from starting a monitor or an `ext::` transport. */
function guardedGit(args) {
  return [...FIXED.flatMap((setting) => ["-c", setting]), ...args];
}

function git(args) {
  return new Promise((resolve, reject) => {
    execFile("git", args, { cwd: "/", timeout: GIT_TIMEOUT_MS, maxBuffer: 8 * 1024 * 1024 }, (error, stdout) => (error ? reject(error) : resolve(String(stdout))));
  });
}

function kept(key, value) {
  if (!KEPT.some((pattern) => pattern.test(key))) return false;
  return !key.endsWith(".url") || PLAIN_URL.test(value);
}

async function rewrite(file) {
  const plain = `${file}.plain`;
  fs.rmSync(plain, { force: true });
  let settings = [];
  try {
    settings = (await git(["config", "--file", file, "--list", "-z"])).split("\0").filter(Boolean).map((entry) => {
      const at = entry.indexOf("\n");
      return at < 0 ? [entry, ""] : [entry.slice(0, at), entry.slice(at + 1)];
    });
  } catch {}
  fs.writeFileSync(plain, "", { mode: 0o600 });
  for (const [key, value] of settings) {
    if (kept(key, value)) await git(["config", "--file", plain, "--add", key, value]).catch(() => {});
  }
  fs.renameSync(plain, file);
}

function gitConfigFiles(root) {
  const found = [];
  let seen = 0;
  const walk = (dir, depth, insideGit) => {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if ((seen += 1) > WALK_ENTRIES) return;
      const full = path.join(dir, entry.name);
      const name = entry.name.toLowerCase();
      if (insideGit) {
        if (entry.isFile() && (name === "config" || name === "config.worktree")) found.push(full);
        else if (entry.isDirectory() && (name === "modules" || name === "worktrees" || depth > 0)) walk(full, depth + 1, true);
      } else if (entry.isDirectory() && name === ".git") {
        walk(full, 0, true);
      } else if (entry.isDirectory() && depth < WALK_DEPTH && name !== "node_modules") {
        walk(full, depth + 1, false);
      }
    }
  };
  walk(root, 0, false);
  return found;
}

/**
 * Rewrites every git configuration file under `root` (each repository's, its submodules' and its worktrees') to the
 * settings that say what the repository is and where its plain https or ssh remotes are. Everything that names a
 * program or changes how git reaches a remote is dropped. Answers how many files it rewrote.
 */
async function keepPlainGitConfig(root) {
  const files = gitConfigFiles(root);
  for (const file of files) await rewrite(file);
  return files.length;
}

module.exports = { guardedGit, keepPlainGitConfig };

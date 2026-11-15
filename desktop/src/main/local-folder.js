"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFile } = require("node:child_process");

const SKIP = new Set(["Library", "Applications", "node_modules", "Pictures", "Movies", "Music", "Public"]);
const MAX_DEPTH = 4;
const MAX_DIRS = 20000;
const LOCAL_TTL_MS = 10 * 60 * 1000;
const GITHUB_TTL_MS = 24 * 60 * 60 * 1000;
const GH_ENV = { ...process.env, PATH: [process.env.PATH, "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"].filter(Boolean).join(":"), GH_PROMPT_DISABLED: "1", GIT_TERMINAL_PROMPT: "0" };

function repoOf(dir) {
  let remote = null;
  try {
    const config = fs.readFileSync(path.join(dir, ".git", "config"), "utf8");
    const match = /url\s*=\s*\S*github\.com[:/]([\w.-]+\/[\w.-]+?)(?:\.git)?\s*$/m.exec(config);
    remote = match ? match[1].toLowerCase() : null;
  } catch {}
  let touched = 0;
  try { touched = fs.statSync(path.join(dir, ".git")).mtimeMs; } catch {}
  return { folder: dir, name: path.basename(dir).toLowerCase(), remote, touched };
}

/** Every git checkout under `home`, a few levels deep, skipping hidden folders and the system ones. */
async function scanLocalRepos(home = os.homedir()) {
  const found = [];
  let seen = 0;
  const walk = async (dir, depth) => {
    if (depth > MAX_DEPTH || seen > MAX_DIRS) return;
    let entries;
    try { entries = await fs.promises.readdir(dir, { withFileTypes: true }); } catch { return; }
    if (entries.some((entry) => entry.name === ".git")) { found.push(repoOf(dir)); return; }
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith(".") || SKIP.has(entry.name)) continue;
      seen += 1;
      await walk(path.join(dir, entry.name), depth + 1);
    }
  };
  await walk(home, 0);
  return found;
}

function gh(args) {
  return new Promise((resolve) => {
    execFile("gh", args, { timeout: 20000, env: GH_ENV }, (error, stdout) => resolve(error ? [] : stdout.split("\n").map((line) => line.trim().toLowerCase()).filter(Boolean)));
  });
}

async function listGithubRepos() {
  const owners = ["", ...await gh(["api", "user/orgs", "--jq", ".[].login"])];
  const lists = await Promise.all(owners.map((owner) => gh(["repo", "list", ...(owner ? [owner] : []), "--limit", "1000", "--json", "nameWithOwner", "--jq", ".[].nameWithOwner"])));
  return [...new Set(lists.flat())];
}

const words = (text) => new Set(String(text).toLowerCase().split(/[^\w.\/-]+/).flatMap((word) => [word, word.replace(/[.,;:!?]+$/, "")]).filter((word) => word.length >= 3));

/**
 * Where a task should run, from what it says: a local checkout it names (by
 * folder name or GitHub `owner/name`), else a GitHub repository it names
 * (to be cloned), else nothing.
 */
function matchFolder(text, { local = [], github = [] } = {}) {
  const said = words(text);
  const named = local
    .filter((repo) => said.has(repo.name) || (repo.remote && (said.has(repo.remote) || said.has(repo.remote.split("/")[1]))))
    .sort((a, b) => b.touched - a.touched);
  if (named.length) return { folder: named[0].folder };
  const remote = github.find((full) => said.has(full)) ?? github.find((full) => said.has(full.split("/")[1]));
  return remote ? { clone: remote } : null;
}

function cloneRepo(repo, target) {
  return new Promise((resolve, reject) => {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    execFile("gh", ["repo", "clone", repo, target], { timeout: 300000, env: GH_ENV }, (error) => (error ? reject(error) : resolve()));
  });
}

/** Finds the folder a local agent's task belongs in, so the person never has to pick one. */
function createFolderFinder({ home = os.homedir(), scan = scanLocalRepos, github = listGithubRepos, clone = cloneRepo } = {}) {
  let local = null;
  let remote = null;
  const localRepos = async () => {
    if (!local || Date.now() - local.at > LOCAL_TTL_MS) local = { at: Date.now(), repos: await scan(home) };
    return local.repos;
  };
  const githubRepos = async () => {
    if (!remote || Date.now() - remote.at > GITHUB_TTL_MS) remote = { at: Date.now(), repos: await github() };
    return remote.repos;
  };
  return {
    /** Warm both indexes in the background. */
    warm() { void localRepos().catch(() => {}); void githubRepos().catch(() => {}); },
    /** The folder for `text`, or `fallback` when it names no project. */
    async resolve(text, fallback) {
      const match = matchFolder(text, { local: await localRepos().catch(() => []), github: await githubRepos().catch(() => []) });
      if (match?.folder) return match.folder;
      if (match?.clone) {
        const target = path.join(home, "AgentSky", match.clone.split("/")[1]);
        if (fs.existsSync(path.join(target, ".git"))) return target;
        try { await clone(match.clone, target); local = null; return target; } catch {}
      }
      return fallback;
    },
  };
}

module.exports = { createFolderFinder, matchFolder, scanLocalRepos };

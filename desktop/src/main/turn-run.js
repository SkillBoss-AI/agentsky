"use strict";

/**
 * The run record of one local turn (`run` on the person's message): who sent it from where, which Mac ran it and
 * the workspace it ran in. Its shape is the platform's `TurnRun` (ts/packages/trace-store/src/turn-run.ts). It is
 * read once when the turn starts, from the chat's own choices and a few quick `git` reads, and never fails or holds
 * up the turn: whatever is not known in time is left out.
 */

const { execFile } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { guardedGit } = require("./guarded-git");

const GIT_TIMEOUT_MS = 1_500;
const VERSION_TIMEOUT_MS = 3_000;
const BUDGET_MS = 2_000;
const SEARCH_PATH = ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"];

const versions = new Map();

function command(file, args, { cwd, timeout }) {
  return new Promise((resolve) => {
    try {
      execFile(file, args, {
        cwd,
        timeout,
        maxBuffer: 1024 * 1024,
        env: { ...process.env, PATH: [process.env.PATH, ...SEARCH_PATH].filter(Boolean).join(":"), GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0" },
      }, (error, stdout) => resolve(error ? null : String(stdout ?? "").trim()));
    } catch {
      resolve(null);
    }
  });
}

function isFolder(folder) {
  try {
    return typeof folder === "string" && folder !== "" && fs.statSync(folder).isDirectory();
  } catch {
    return false;
  }
}

function insideRepository(folder) {
  for (let current = folder; ; current = path.dirname(current)) {
    if (fs.existsSync(path.join(current, ".git"))) return true;
    if (path.dirname(current) === current) return false;
  }
}

/** A repository's name from its remote URL (`owner/name`), with any credentials and `.git` left off. */
function repositoryName(remote) {
  if (typeof remote !== "string" || !remote.trim()) return null;
  const raw = remote.trim();
  let pathname;
  try {
    pathname = new URL(raw).pathname;
  } catch {
    pathname = /^[^@/:]+@[^/:]+:(.+)$/.exec(raw)?.[1] ?? null;
  }
  const name = pathname?.replace(/^\/+|\/+$/g, "").replace(/\.git$/, "").split("/").filter(Boolean).slice(-2).join("/");
  return name || null;
}

/** The git state of `folder` when it is in a repository: its name, branch, short commit and whether it has uncommitted changes. */
async function gitState(folder, run = command) {
  if (!isFolder(folder) || !insideRepository(folder)) return {};
  const git = async (...args) => run("git", await guardedGit(args), { cwd: folder, timeout: GIT_TIMEOUT_MS });
  const [top, remote, branch, commit, status] = await Promise.all([
    git("rev-parse", "--show-toplevel"),
    git("config", "--get", "remote.origin.url"),
    git("symbolic-ref", "--short", "-q", "HEAD"),
    git("rev-parse", "--short", "HEAD"),
    git("status", "--porcelain"),
  ]);
  if (top === null) return {};
  return {
    repo: repositoryName(remote) ?? path.basename(top),
    ...(branch ? { branch } : {}),
    ...(commit ? { commit } : {}),
    ...(status !== null ? { dirty: status !== "" } : {}),
  };
}

/** The version a CLI reports for itself, asked once per binary for the life of the app. */
function agentVersion(bin, run = command) {
  if (typeof bin !== "string" || !bin) return Promise.resolve(null);
  if (!versions.has(bin)) {
    versions.set(bin, run(bin, ["--version"], { timeout: VERSION_TIMEOUT_MS }).then((out) => /\d+\.\d+\.\d+[\w.+-]*/.exec(out ?? "")?.[0] ?? null));
  }
  return versions.get(bin);
}

function within(promise, ms, fallback) {
  let timer;
  return Promise.race([promise.catch(() => fallback), new Promise((resolve) => { timer = setTimeout(() => resolve(fallback), ms); })]).finally(() => clearTimeout(timer));
}

/**
 * The run record for a local turn starting now. `origin` is where it was sent from (`{surface: "mac"}` when typed
 * here), `machine` this Mac's name, `bin` the CLI that runs it (or a promise of it), `reach` what the chat can reach
 * beyond its folder.
 * The folder is kept as it is on this Mac; `redactRun` is applied before it leaves.
 */
async function captureTurnRun({ origin, machine, agent, bin = null, model = null, effort = null, folder, reach = [], run = command, budgetMs = BUDGET_MS }) {
  const [git, version] = await within(Promise.all([gitState(folder, run), Promise.resolve(bin).then((file) => agentVersion(file, run))]), budgetMs, [{}, null]);
  const environment = {
    ...(agent ? { agent } : {}),
    ...(version ? { agentVersion: version } : {}),
    ...(model ? { model } : {}),
    ...(effort ? { effort } : {}),
    ...(folder ? { folder } : {}),
    ...git,
    ...(reach.length ? { reach: [...reach] } : {}),
  };
  const surface = typeof origin?.surface === "string" && origin.surface ? origin.surface : "mac";
  return {
    origin: { surface, ...(typeof origin?.actorId === "string" && origin.actorId ? { actorId: origin.actorId } : {}) },
    ...(machine ? { runner: { kind: "mac", machine } } : {}),
    environment,
  };
}

/** A home directory path with the home folder replaced by `~`; the same rule as the platform's `redactHome`. */
function redactHome(folder) {
  return folder.replace(/^\/(?:Users|home)\/[^/]+(?=\/|$)/, "~").replace(/^[A-Za-z]:\\Users\\[^\\]+(?=\\|$)/, "~");
}

/** A run record as it leaves this Mac: the folder no longer names the person's account. */
function redactRun(run) {
  if (!run || typeof run !== "object") return null;
  const folder = run.environment?.folder;
  return typeof folder === "string" ? { ...run, environment: { ...run.environment, folder: redactHome(folder) } } : run;
}

function matchKey(text) {
  return String(text ?? "").replace(/\s+/g, " ").trim();
}

function userText(event) {
  const blocks = Array.isArray(event?.content) ? event.content : Array.isArray(event?.parts) ? event.parts : [];
  return blocks.find((block) => block?.type === "text" && block.text)?.text ?? event?.text ?? "";
}

const COMPUTER_USE_EVENT = "turn.computer_use";

/**
 * The event a local chat's history keeps when a turn that used the Mac's screen ends: what the reach did
 * (`ScreenReach.summary()`), for the run record of the person's message `messageId`.
 */
function computerUseEvent(messageId, computerUse) {
  return { type: COMPUTER_USE_EVENT, id: `computer-use:${messageId}`, messageId, computerUse };
}

/**
 * A local chat's history (`[{ event, at }]`) with each turn's computer use counted on its person's message's run
 * record (`run.computerUse`), and the events that carried it left out.
 */
function withComputerUse(history) {
  const counted = new Map();
  for (const { event } of history ?? []) {
    if (event?.type === COMPUTER_USE_EVENT && event.messageId && event.computerUse) counted.set(event.messageId, event.computerUse);
  }
  return (history ?? []).flatMap((entry) => {
    const event = entry?.event;
    if (event?.type === COMPUTER_USE_EVENT) return [];
    if (event?.type === "user.message" && event.run && counted.has(event.id)) return [{ ...entry, event: { ...event, run: { ...event.run, computerUse: counted.get(event.id) } } }];
    return [entry];
  });
}

/** The person's messages of a local chat's history that carry a run record, in order: `[{ text, run }]`. */
function recordedRuns(history) {
  return withComputerUse(history).flatMap(({ event } = {}) => (event?.type === "user.message" && event.run ? [{ text: userText(event), run: event.run }] : []));
}

/**
 * The run record of one person's message in a CLI transcript, from the app's recorded runs: the n-th message with
 * the same complete words takes the n-th recorded run with those words. Counts must agree; a turn also sent outside
 * the app cannot acquire another turn's actor or environment. `messages` is the whole conversation in order.
 */
function runForMessage(message, messages, runs) {
  if (message?.role !== "user" || !runs?.length) return null;
  const key = matchKey(message.parts?.find((part) => part?.type === "text")?.text);
  if (!key) return null;
  const same = messages.filter((entry) => entry.role === "user" && matchKey(entry.parts?.find((part) => part?.type === "text")?.text) === key);
  const nth = same.findIndex((entry) => entry.id === message.id);
  const recorded = runs.filter((entry) => matchKey(entry.text) === key);
  return nth >= 0 && same.length === recorded.length ? recorded[nth]?.run ?? null : null;
}

module.exports = { captureTurnRun, gitState, agentVersion, repositoryName, redactHome, redactRun, recordedRuns, runForMessage, computerUseEvent, withComputerUse, COMPUTER_USE_EVENT };

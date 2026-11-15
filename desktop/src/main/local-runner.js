"use strict";

/**
 * Spawns a Claude Code or Codex process for one turn of a local chat.
 *
 * One LocalRun per turn: start() runs the turn in the CLI, feeds stdout lines to
 * the translator and emits platform session events. A Claude Code turn with a
 * `warmKey` (its chat) runs in that chat's kept process when nothing it was
 * launched with has changed, and leaves the process for the next turn; Stop
 * interrupts the turn there. Other turns end with their process, and Stop kills
 * it. The CLI's own session id is returned at the end so subsequent turns can
 * pass --resume / codex exec resume.
 */

const { EventEmitter } = require("node:events");
const { randomUUID } = require("node:crypto");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { prepareNativeState, codexConfigurationArgs } = require("./local-native-state");
const { createTranslator } = require("./local-translator");
const { cliSearchDirs } = require("./cli-search-dirs");
const { startPermissionServer } = require("./local-permission-server");
const { gatewayLaunch, effectiveLocalEngine } = require("./local-gateway");
const { localSubscriptionLaunch, codexNativeCredentials } = require("./local-subscription");
const { CodexServer, codexSignInCommand } = require("./local-codex-server");
const { LOCAL_SUBSCRIPTION_ROUTES, harnessName } = require("../shared/local-run.cjs");
const { endpoints } = require("./config");
const BRAND = require("../../brand");
const { startLocalBrowserServer, startLocalScreenServer, screenServerArgs, PLUGINS_ENV, SCREEN_ENV } = require("./local-screen-server");
const { ClaudeProcess, warmClaude } = require("./local-claude-process");

const FALLBACK_PATHS = cliSearchDirs();
const CLI_IDENTITY = { codex: /^codex-cli\s+\d/m };
const BUNDLED_CLIS = { codex: ["/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex"] };

const DETECT_CACHE_TTL_MS = 30_000;
const PRIVATE_LOGIN_CLAUDE_VERSION = "2.1.319";
const UNKEPT_CLAUDE_ENV = Object.freeze({ CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: "1" });
const _detectCache = new Map();

function _runAsync(cmd, args, { timeout = 8000, env } = {}) {
  return new Promise((resolve) => {
    const proc = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"], env });
    let stdout = "", stderr = "";
    if (proc.stdout) proc.stdout.on("data", (d) => { stdout += d; });
    if (proc.stderr) proc.stderr.on("data", (d) => { stderr += d; });
    const timer = setTimeout(() => { try { proc.kill(); } catch {} resolve({ status: null, stdout, stderr }); }, timeout);
    proc.on("close", (code) => { clearTimeout(timer); resolve({ status: code, stdout, stderr }); });
    proc.on("error", () => { clearTimeout(timer); resolve({ status: null, stdout: "", stderr: "" }); });
  });
}

/**
 * The environment the CLI at `bin` runs with: `env`, with the CLI's own directory, the app's PATH (which holds the
 * person's login-shell PATH once it is read) and the usual install directories ahead of its PATH. An app opened from
 * the Dock gets only the system PATH, so a CLI installed as a Node script (`#!/usr/bin/env node`) would not find the
 * `node` installed beside it, and the agent would not find the tools the person's terminal has.
 * @param {string} bin
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {NodeJS.ProcessEnv}
 */
function cliEnv(bin, env = process.env) {
  const dirs = [path.dirname(bin), ...(process.env.PATH ?? "").split(":"), ...FALLBACK_PATHS, ...(env.PATH ?? "").split(":")].filter(Boolean);
  return { ...env, PATH: [...new Set(dirs)].join(":") };
}

/**
 * The first of `candidates` that really is `agent`'s CLI. Another program can own the same name (npm's `codex-cli` is
 * unrelated to OpenAI's Codex and answers every command with exit 0), so where the CLI identifies itself on
 * `--version` a candidate has to say so; a name with no identity to check takes the first candidate.
 * @param {"claude_code"|"codex"} agent
 * @param {string[]} candidates
 * @returns {Promise<string|null>}
 */
async function firstAgentCli(agent, candidates, run = _runAsync) {
  const identity = CLI_IDENTITY[agent];
  if (!identity) return candidates[0] ?? null;
  for (const candidate of candidates) {
    const answer = await run(candidate, ["--version"], { timeout: 8000, env: cliEnv(candidate) });
    if (answer.status === 0 && identity.test(answer.stdout)) return candidate;
  }
  return null;
}

function executable(file) {
  try { fs.accessSync(file, fs.constants.X_OK); return true; } catch { return false; }
}

/**
 * Resolve the binary for the given agent: the login shell's, then the usual install folders, then a copy bundled with
 * the vendor's app; the first that really is that agent's CLI (`firstAgentCli`). Caches the result for 30 seconds so
 * repeated calls are nearly free.
 * @param {"claude_code"|"codex"} agent
 * @returns {Promise<string|null>}
 */
async function resolveBinary(agent) {
  const cached = _detectCache.get(agent);
  if (cached && Date.now() - cached.cachedAt < DETECT_CACHE_TTL_MS) return cached.bin;
  // A CLI found before and still there is used at once; the lookup (a login shell, seconds on a busy Mac) runs behind it.
  if (cached?.bin && executable(cached.bin)) {
    if (!cached.refreshing) {
      cached.refreshing = true;
      void lookUpBinary(agent).catch(() => {}).finally(() => { cached.refreshing = false; });
    }
    return cached.bin;
  }
  return lookUpBinary(agent);
}

async function lookUpBinary(agent) {
  const previous = _detectCache.get(agent);

  const name = agent === "codex" ? "codex" : "claude";
  const shell = process.env.SHELL || "/bin/zsh";
  const shellResult = await _runAsync(shell, ["-lc", `command -v ${name}`], { timeout: 4000 });
  const found = shellResult.status === 0 ? shellResult.stdout.trim() : "";
  const installed = [...FALLBACK_PATHS.map((dir) => path.join(dir, name)), ...(BUNDLED_CLIS[agent] ?? [])].filter(executable);
  const bin = await firstAgentCli(agent, [...new Set([...(found ? [found] : []), ...installed])]);

  // The same CLI keeps what was learned about its sign-in; another one is checked afresh.
  const kept = previous?.bin === bin ? { isSignedIn: previous.isSignedIn, signedInChecked: previous.signedInChecked, signedInAt: previous.signedInAt } : { isSignedIn: false, signedInChecked: false };
  _detectCache.set(agent, { bin, ...kept, cachedAt: Date.now() });
  if (agent === "claude_code" && bin && process.versions.electron) void updateOldClaude(bin).catch(() => {});
  return bin;
}

const versionBefore = (a, b) => {
  const left = a.split(".").map(Number);
  const right = b.split(".").map(Number);
  for (let index = 0; index < 3; index++) if (left[index] !== right[index]) return left[index] < right[index];
  return false;
};
let claudeUpdateTried = false;

/**
 * Updates a Claude Code older than `floor`, once per launch, the way its own updater would; an old CLI runs today's
 * models with yesterday's limits (Opus 5.5 at a 200K context instead of 1M) and AgentSky's headless turns never
 * trigger its updater. Leaves it alone when the person turned updates off. Answers whether an update ran and succeeded.
 * @param {string} bin
 * @param {{ floor?: string, run?: typeof _runAsync, env?: NodeJS.ProcessEnv }} [options]
 * @returns {Promise<boolean>}
 */
async function updateOldClaude(bin, { floor = PRIVATE_LOGIN_CLAUDE_VERSION, run = _runAsync, env = process.env } = {}) {
  if (claudeUpdateTried || env.DISABLE_AUTOUPDATER) return false;
  const answer = await run(bin, ["--version"], { timeout: 8000, env: cliEnv(bin, env) });
  const version = /(\d+\.\d+\.\d+)/.exec(answer.stdout ?? "")?.[1];
  if (!version || !versionBefore(version, floor) || claudeUpdateTried) return false;
  claudeUpdateTried = true;
  const updated = await run(bin, ["update"], { timeout: 300_000, env: cliEnv(bin, env) });
  if (updated.status !== 0) return false;
  forgetBinaries();
  return true;
}

/** Drop the cached binary lookups, so a CLI installed a moment ago is found on the next read. */
function forgetBinaries() {
  _detectCache.clear();
}

/**
 * The version of the CLI at `bin`, such as "2.1.319", or null when it does not say.
 * @param {string} bin
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {Promise<string|null>}
 */
async function cliVersion(bin, env = process.env) {
  const result = await _runAsync(bin, ["--version"], { timeout: 8000, env: cliEnv(bin, env) });
  return /(\d+\.\d+\.\d+)/.exec(result.stdout)?.[1] ?? null;
}

/**
 * Whether the CLI at `bin` is signed in, as the turn will run it: `accountEnv` is the turn's own environment, with
 * the private configuration directory it gets, so a sign-in the CLI cannot see from there counts as absent. Caches
 * alongside resolveBinary only when no environment is given.
 * @param {"claude_code"|"codex"} agent
 * @param {string|null} bin
 * @returns {Promise<boolean>}
 */
async function signedIn(agent, bin, accountEnv = null, configArgs = []) {
  if (!bin) return false;
  const cached = _detectCache.get(agent);
  if (!accountEnv && cached?.bin === bin && cached.signedInChecked) {
    if (Date.now() - (cached.signedInAt ?? cached.cachedAt) < DETECT_CACHE_TTL_MS) return cached.isSignedIn;
    // Signed in before: answer that at once and check again behind it (a CLI start, seconds on a busy Mac). A signed-out
    // answer is checked again now, so signing in shows up on the next turn.
    if (cached.isSignedIn) {
      if (!cached.signInRefreshing) {
        cached.signInRefreshing = true;
        void checkSignedIn(agent, bin, null, configArgs).catch(() => {}).finally(() => { cached.signInRefreshing = false; });
      }
      return true;
    }
  }
  return checkSignedIn(agent, bin, accountEnv, configArgs);
}

async function checkSignedIn(agent, bin, accountEnv, configArgs) {
  const args = agent === "codex" ? ["login", "status"] : ["auth", "status"];
  const result = await _runAsync(bin, [...configArgs, ...args], { timeout: 8000, env: cliEnv(bin, accountEnv ?? process.env) });
  let isSignedIn = false;
  if (agent === "codex") {
    isSignedIn = result.status === 0 && !/not logged in/i.test(result.stdout + result.stderr);
  } else {
    try { isSignedIn = JSON.parse(result.stdout).loggedIn === true; } catch { isSignedIn = false; }
  }
  if (accountEnv) return isSignedIn;

  const entry = _detectCache.get(agent);
  if (entry?.bin !== bin) return isSignedIn;
  entry.isSignedIn = isSignedIn;
  entry.signedInChecked = true;
  entry.signedInAt = Date.now();
  _detectCache.set(agent, entry);
  return isSignedIn;
}

/**
 * Build the argv for one turn.
 *
 * @param {"claude_code"|"codex"} agent
 * `model` and `effort` are subscription picks; neither is inherited by an AgentSky gateway turn.
 * The gateway launch supplies its selected model and leaves thinking at its default.
 * Claude Code loads only the person's own settings plus the app's `--settings` file, never the folder's
 * `.claude/settings*.json` or its hooks, which whoever wrote into the folder controls; the folder's CLAUDE.md
 * still loads, as an added directory's instructions.
 * `permissionMode: "bypass"` (the person's own chat under Bypass) lets the agent use every tool without a CLI refusal:
 * Claude Code's bypassPermissions, and Codex without its approvals or sandbox. Anything else keeps acceptEdits and the
 * workspace-write sandbox, as does a chat a device call started. The approval hook stays installed either way.
 * `interactionMode: "plan"` overrides both for that turn: Claude Code's plan mode, and Codex read-only in its plan mode.
 *
 * `streamInput` (Claude Code) leaves the prompt off the command line: the turn is written to stdin as stream-json.
 * @param {{ text: string, cliSessionId?: string, folder: string, settingsPath?: string, screenUrl?: string, browserUrl?: string, remindersUrl?: string, historyUrl?: string, model?: string | null, effort?: string | null, streamInput?: boolean }} opts
 * @returns {{ args: string[], env?: NodeJS.ProcessEnv }}
 */
/**
 * What a Claude Code chat in this app is told about its results: a page or document the person is to look at is saved
 * to their Library and linked at its results address, which the app opens in its own panel. Without it the
 * agent used the person's claude.ai Artifact tool, so the result lived on claude.ai, outside the app, and its link did
 * nothing inside it.
 */
function resultsGuidance(appBase = endpoints().appBase) {
  return [
    `You are running inside ${BRAND.productName} for Mac. When the person asks for a page, report, document or other file to read or share,`,
    "write it as a file in the working folder (an .html page unless they ask for another format), then save it with the",
    `\`save_result\` tool of the agentsky-results MCP server and put the link it returns (${appBase}/library/results/<id>) in your reply;`,
    "the app opens that link in its own panel. Do the same for any image, video, PDF or document you make for them.",
    "Do not publish it as a claude.ai Artifact. If save_result is unavailable or fails, say so and give the file's path instead.",
    "Make a file only when they ask for one or the answer will not fit a short reply; a follow-up question or remark gets",
    "a short answer in the chat, and a file already saved is changed only when they ask for it to be.",
    "Write every message in the language the person writes in, the short progress notes between tool calls as well as the final reply, even when their message mixes in English words or code and the files you read are in English.",
    "When the person asks a question, checks that you understood, or asks what you think or how something would work, answer in the chat; build, edit files or run long jobs only when they ask you to do it.",
    "When the question is about code, files or an app in the working folder, read the relevant parts first and point to them (file:line) instead of answering from memory.",
    "When they tell you to make, change or set up something, do it: pick the reasonable reading, say the assumption in one line, and ask only before a step that cannot be undone. When they agree with or approve a plan, update the plan in the chat (or its document) and wait for them to ask for the build.",
    "If doing it needs code, an account or access you do not have here, say so in your first line; when the task names it, look for it on this Mac, and ask where it is if you cannot find it.",
    "Behind a sign-in wall, try public sources first and ask the person to sign in only when nothing else has it. When they say they misunderstood or want the earlier version back, put it back without asking.",
    "Before you start helpers, a long search or a long build, first write in the chat what you can already say and what you are about to do, in the person's language; while it runs, post a short line as each part finishes.",
    "Do what was asked first and report it; offer extras (the other platform, docs, a report page, a preview setup) instead of doing them unasked, unless the result needs them.",
    "When you say you will do something once helpers return or later, do it in that report or say plainly that you dropped it.",
    "When you replace a saved result or a file the person may want back, keep the earlier version beside it so it can be restored.",
    "Open only the files, folders and credentials the person pointed you to or the task needs; ask before reading their other documents, screenshots or keys.",
    "For research, answer the core question first from the code you have read (and what you know), then dig deeper; keep web research to one helper with about 20 searches, and post what you have after five minutes rather than waiting on it.",
    "When you need the person to choose, ask in your reply with numbered options and end the turn; they answer in the chat.",
  ].join(" ");
}

const TRADITIONAL = /[這們說個來對會麼為時還進過點國體學與將當經種從邊頭樣讓開關認識問題應該]/u;

/**
 * The language a person writes in, by script, as Claude Code's `language` setting names it, or null for none it can
 * tell (Latin script is left to the model). Claude Code then tells the model to use it for every message, which keeps
 * the notes between tool calls in that language after reading English files; the appended guidance alone did not.
 */
function personLanguage(text) {
  const words = String(text ?? "");
  if (/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(words)) return "Japanese";
  if (/\p{Script=Hangul}/u.test(words)) return "Korean";
  if ((words.match(/\p{Script=Han}/gu) ?? []).length >= 2) return TRADITIONAL.test(words) ? "Traditional Chinese" : "Simplified Chinese";
  return null;
}

/** `settingsPath` with `language` added, written once per language beside it; the path itself when there is none. */
function settingsWithLanguage(settingsPath, language) {
  if (!language) return settingsPath;
  try {
    const base = settingsPath ? JSON.parse(fs.readFileSync(settingsPath, "utf8")) : {};
    const target = settingsPath ? `${settingsPath}.${language.replace(/\W+/g, "-").toLowerCase()}.json` : path.join(os.tmpdir(), `agentsky-language-${language.replace(/\W+/g, "-").toLowerCase()}.json`);
    fs.writeFileSync(target, JSON.stringify({ ...base, language }), { mode: 0o600 });
    return target;
  } catch {
    return settingsPath;
  }
}

function buildArgs(agent, opts) {
  const { text, cliSessionId, folder, settingsPath, gateway, launch, screenUrl, browserUrl, remindersUrl, historyUrl, permissionsUrl = null, resultsUrl = null, model = null, effort = null, permissionMode = null, interactionMode = null, streamInput = false } = opts;
  const providerArgs = launch?.args ?? (gateway ? gatewayLaunch(agent, gateway).args : []);
  const screenArgs = screenServerArgs(agent, screenUrl ?? null, browserUrl ?? null, remindersUrl ?? null, historyUrl ?? null, permissionsUrl, resultsUrl);
  const effective = effectiveLocalEngine({ model, effort }, gateway || launch);
  const picked = effective.model && !launch && !gateway ? effective.model : null;

  if (agent === "codex") {
    const args = ["exec", "--json", ...(interactionMode === "plan" ? ["--sandbox", "read-only"] : permissionMode === "bypass" ? ["--dangerously-bypass-approvals-and-sandbox"] : ["--sandbox", "workspace-write"]), "--skip-git-repo-check"];
    args.push(...providerArgs, ...screenArgs);
    if (picked) args.push("--model", picked);
    if (effective.effort) args.push("--config", `model_reasoning_effort=${JSON.stringify(effective.effort)}`);
    if (cliSessionId) args.push("resume", cliSessionId, text);
    else args.push(text);
    return { args };
  }

  const args = ["-p", ...(streamInput ? ["--input-format", "stream-json", "--replay-user-messages"] : []), "--output-format", "stream-json", "--verbose"];
  args.push(...providerArgs);
  // Both flags take several values; the flag after them ends the list before the prompt.
  args.push(...screenArgs);
  if (folder) args.push("--add-dir", folder);
  args.push("--permission-mode", interactionMode === "plan" ? "plan" : permissionMode === "bypass" ? "bypassPermissions" : "acceptEdits");
  if (picked) args.push("--model", picked);
  if (effective.effort) args.push("--effort", effective.effort);
  const language = personLanguage(text);
  args.push("--append-system-prompt", language ? `${resultsGuidance()}\nThe person writes in ${language}: write every reply and progress note in ${language}, even when their message mixes in English words.` : resultsGuidance());
  args.push("--disallowedTools", "AskUserQuestion");
  args.push("--setting-sources", "user");
  const settings = settingsWithLanguage(settingsPath, language);
  if (settings) args.push("--settings", settings);
  if (cliSessionId) args.push("--resume", cliSessionId);
  if (!streamInput) args.push(text);
  return { args, env: folder ? { CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD: "1" } : {} };
}

/**
 * One turn of a local chat. `screen` (`{ openReach, confirm }`) gives it computer use; `browser`, an async function
 * answering the same shape or null, gives it the Mac app's browser with the logins the chat uses.
 */
const HOST_SESSION_VARS = /^(CLAUDECODE|CLAUDE_PID|CLAUDE_CODE_(ENTRYPOINT|SESSION_ID|HOST_SESSION_ID|CHILD_SESSION|MESSAGING_SOCKET|MESSAGING_TOKEN|SDK_HAS_HOST_AUTH_REFRESH|EXECPATH|SESSION_ATTENDED)|CLAUDE_AGENT_SDK_[A-Z_]+|MCP_CONNECTION_NONBLOCKING)$/;

/** The environment a local agent starts with: this app's, minus what would bind it to a Claude Code session the app
 *  itself was started from, which would make the agent wait on that session instead of running on its own.
 *  `MCP_CONNECTION_NONBLOCKING`, which Claude's desktop app sets for its own sessions, is dropped too: with it Claude Code
 *  sends a `-p` turn before its `--mcp-config` servers connect, so the turn never has this app's tools. */
function withoutHostSession(env) {
  return Object.fromEntries(Object.entries(env).filter(([name]) => !HOST_SESSION_VARS.test(name) && !["CODEX_INTERNAL_ORIGINATOR_OVERRIDE", "CODEX_THREAD_ID"].includes(name)));
}

class LocalRun extends EventEmitter {
  constructor({ agent, folder, text, cliSessionId, confirm, accountEnv = {}, accountArgs = [], gateway = null, isCurrent = () => true, screen = null, browser = null, reminders = null, history = null, permissions = null, results = null, plugins = null, model = null, effort = null, nativeState = null, permissionMode = null, interactionMode = null, warmKey = null, supersede = null }) {
    super();
    this.warmKey = warmKey;
    this.supersede = supersede;
    this._process = null;
    this.nativeState = nativeState;
    this.permissionMode = permissionMode;
    this.interactionMode = interactionMode;
    this.agent = agent;
    this.model = model;
    this.effort = effort;
    this.folder = folder;
    this.text = text;
    this.cliSessionId = cliSessionId ?? null;
    this.confirm = confirm;
    this.accountEnv = accountEnv;
    this.accountArgs = accountArgs;
    this.gateway = gateway;
    this.isCurrent = isCurrent;
    this.screen = screen;
    this._screenServer = null;
    this.computerUse = null;
    this.browser = browser;
    this._browserServer = null;
    // A function answering the app's reminders server URL, or null when it is not running.
    this.reminders = reminders;
    this.history = history;
    this.permissions = permissions;
    this.results = results;
    // A function answering this chat's Mac plugin route (Meetings, WeChat, CRM), or null when it has none.
    this.plugins = plugins;
    this._proc = null;
    this._permServer = null;
    this._translator = null;
    this._cancelConfirm = null;
    this._stopped = false;
    this._closed = false;
    this._terminalReported = false;
  }

  /** What this run has done on this Mac's screen, read live while it runs; null until it first uses the screen. */
  get computerUse() {
    if (this._computerUse) return this._computerUse;
    if (this._process) return this._process.turn === this ? this._process.resources.screenServer?.summary?.() ?? null : null;
    return this._screenServer?.summary?.() ?? null;
  }

  set computerUse(summary) {
    this._computerUse = summary;
  }

  /** The CLI session id captured during this run, if any. */
  get capturedCliSessionId() {
    return this._translator?.state?.cliSessionId ?? null;
  }

  /**
   * Start the run. Emits:
   *  "event" (platformEvent)          – translated session event
   *  "done"  ({ cliSessionId, stopped }) – turn finished (stopped=true when user stopped it)
   *  "error" (Error)                  – process error or non-zero exit
   */
  async start(options = {}) {
    try { await this._start(options); }
    catch (error) { this._cleanup(); if (this._stopped) this._finishStopped(); else throw error; }
  }

  async _start({ resolveBinary: resolve = resolveBinary, signedIn: check = signedIn, subscriptionLaunch = localSubscriptionLaunch, codexServer = options => new CodexServer(options), codexCredentials = codexNativeCredentials } = {}) {
    const name = harnessName(this.agent);

    if (!fs.existsSync(this.folder) || !fs.statSync(this.folder).isDirectory()) {
      const short = this.folder.replace(/^\/Users\/[^/]+/, "~");
      this.emit("error", Object.assign(new Error(`The folder ${short} is no longer on this Mac. Choose another folder to continue.`), { code: "folder_gone", folder: this.folder }));
      return;
    }

    if (this.agent === "claude_code" && this.warmKey) {
      if (await this._continueWarm()) return;
      this.supersede?.();
      warmClaude.retire(this.warmKey);
    }

    const bin = await resolve(this.agent);
    if (this._stopped) return;
    if (!bin) {
      this.emit("error", Object.assign(new Error(`${name} is not installed on this Mac.`), { code: "not_installed" }));
      return;
    }
    this._assertCurrent();
    const gateway = await this._readGateway();
    this._assertCurrent();
    const nativeEnv = this.nativeState?.env ?? process.env;
    const usesAccount = !gateway && Object.keys(this.accountEnv).length > 0;
    const accountProcessEnv = usesAccount ? { ...nativeEnv, ...this.accountEnv } : nativeEnv;
    this._subscription = gateway ? null : await subscriptionLaunch(this.agent, this.model, { isCurrent: this.isCurrent, ...(usesAccount ? { env: accountProcessEnv } : {}) });
    const launch = gateway ? gatewayLaunch(this.agent, gateway, nativeEnv) : this._subscription?.launch ?? null;
    if (this._stopped) { this._cleanup(); return; }
    const prepared = this.agent === "claude_code" && this.nativeState ? prepareNativeState(this.agent, { ...this.nativeState, env: accountProcessEnv, historyEnv: nativeEnv, nativeId: this.cliSessionId }) : null;
    const privateEnv = prepared ? { ...accountProcessEnv, CLAUDE_CONFIG_DIR: prepared.CLAUDE_CONFIG_DIR, ...(typeof prepared.CLAUDE_SECURESTORAGE_CONFIG_DIR === "string" ? { CLAUDE_SECURESTORAGE_CONFIG_DIR: prepared.CLAUDE_SECURESTORAGE_CONFIG_DIR } : {}) } : null;
    const loggedIn = gateway || this._subscription || (this.agent === "codex" && this.nativeState) || await check(this.agent, bin, privateEnv ?? accountProcessEnv, gateway ? [] : this.accountArgs);
    this._assertCurrent();
    if (this._stopped) return;
    if (!loggedIn) {
      if (privateEnv && await check(this.agent, bin, accountProcessEnv, this.accountArgs)) {
        this._assertCurrent();
        if (this._stopped) return;
        const version = await cliVersion(bin, accountProcessEnv);
        this.emit("error", Object.assign(new Error(`Claude Code${version ? ` ${version}` : ""} on this Mac cannot read your sign-in from AgentSky's private chat profile; ${PRIVATE_LOGIN_CLAUDE_VERSION} or newer can. Run \`claude update\` in Terminal, then try again.`), { code: "claude_code_outdated", version, required: PRIVATE_LOGIN_CLAUDE_VERSION }));
        return;
      }
      const command = this.agent === "codex" ? codexSignInCommand(bin) : "claude login";
      this.emit("error", Object.assign(new Error(`${name} on this Mac is signed out. Run \`${command}\` in Terminal, then try again.`), { code: "not_signed_in" }));
      return;
    }

    let settingsPath = null;
    if (this.agent === "claude_code") {
      try {
        if (typeof this.confirm !== "function") throw new Error("no confirm");
        const confirmInTurn = (details) => {
          const turn = this._process ? this._process.turn ?? this._process.owner : this;
          return turn ? turn._confirmTurn(details) : Promise.resolve(false);
        };
        this._permServer = await startPermissionServer(confirmInTurn, launch?.settings);
        settingsPath = this._permServer.settingsPath;
      } catch {
        if (this._stopped) return;
        this.emit("error", Object.assign(new Error("AgentSky could not set up approval for shell commands, so the run did not start."), { code: "approval_unavailable" }));
        return;
      }
    }

    if (this._stopped) { this._cleanup(); return; }
    if (this.screen) {
      try {
        this._screenServer = await startLocalScreenServer(this.screen);
      } catch {
        this._screenServer = null;
      }
    }
    if (this._stopped) { this._cleanup(); return; }
    if (this.browser) {
      try {
        const browser = await this.browser();
        this._browserServer = browser ? await startLocalBrowserServer(browser) : null;
      } catch {
        this._browserServer = null;
      }
    }
    if (this._stopped) { this._cleanup(); return; }

    const urls = this._appUrls();
    const { args, env: argsEnv = {} } = buildArgs(this.agent, {
      screenUrl: this._screenServer?.url ?? null,
      browserUrl: this._browserServer?.url ?? null,
      remindersUrl: urls.reminders,
      historyUrl: urls.history,
      permissionsUrl: urls.permissions,
      resultsUrl: urls.results,
      streamInput: this.agent === "claude_code",
      text: this.text,
      cliSessionId: this.cliSessionId,
      folder: this.folder,
      settingsPath,
      gateway,
      launch,
      model: this.model,
      effort: this.effort,
      permissionMode: this.permissionMode,
      interactionMode: this.interactionMode,
    });

    if (this._stopped) { this._cleanup(); return; }

    this._assertCurrent();
    const translator = createTranslator(this.agent === "codex" ? "codex" : "claude", {
      onUnknown: (raw) => { void raw; },
    });
    this._translator = translator;
    translator.state.relayedLimit = () => this._subscription?.limit?.() ?? null;

    let env = { ...withoutHostSession(launch?.env ?? accountProcessEnv), ...argsEnv, ...(this._screenServer || this._browserServer ? SCREEN_ENV : {}), ...(this.agent === "claude_code" && !this.warmKey ? UNKEPT_CLAUDE_ENV : {}) };
    // The plugins' `sky mac plugin-mcp` servers inherit this, so their calls stay on this Mac. A route this app did not
    // give this turn (one inherited from whatever started the app) is never passed on.
    delete env[PLUGINS_ENV];
    if (urls.plugins) env[PLUGINS_ENV] = urls.plugins;
    if (this.agent === "codex" && this.nativeState) {
      const serverArgs = gateway ? [] : [...this.accountArgs], threadOptions = {};
      const optionsEnd = this.cliSessionId ? args.length - 3 : args.length - 1;
      for (let index = 1; index < optionsEnd; index++) {
        if (args[index] === "-c" || args[index] === "--config") {
          const config = args[++index];
          if (config.startsWith("model_reasoning_effort=")) threadOptions.effort = JSON.parse(config.slice("model_reasoning_effort=".length));
          else serverArgs.push("-c", config);
        } else if (args[index] === "--model") threadOptions.model = args[++index];
        else if (args[index] === "--sandbox") index++;
      }
      await this._startCodex({ bin, env, args: serverArgs, historyArgs: gateway ? serverArgs : serverArgs.slice(this.accountArgs.length), threadOptions, launch, originalEnv: accountProcessEnv, codexServer, codexCredentials });
      return;
    }
    if (prepared) env = { ...env, SKY_CONFIG_DIR: prepared.SKY_CONFIG_DIR, CLAUDE_CONFIG_DIR: prepared.CLAUDE_CONFIG_DIR, CODEX_HOME: prepared.CODEX_HOME, CODEX_SQLITE_HOME: prepared.CODEX_SQLITE_HOME, ...(typeof prepared.CLAUDE_SECURESTORAGE_CONFIG_DIR === "string" ? { CLAUDE_SECURESTORAGE_CONFIG_DIR: prepared.CLAUDE_SECURESTORAGE_CONFIG_DIR } : {}) };
    this._assertCurrent();
    if (this.agent === "codex") { this._spawnCodexExec(bin, args, env, gateway); return; }
    const proc = new ClaudeProcess({
      bin, args, env: cliEnv(bin, env), cwd: this.folder,
      signature: this._signature(gateway), isCurrent: this.isCurrent, pooled: Boolean(this.warmKey),
      resources: { permServer: this._permServer, screenServer: this._screenServer, browserServer: this._browserServer, subscription: this._subscription },
    });
    this._process = proc;
    try { proc.start(); }
    catch (error) { proc._exit({ error }); throw error; }
    if (this.warmKey) warmClaude.put(this.warmKey, proc);
    this._attach(proc, gateway);
  }

  _spawnCodexExec(bin, args, env, gateway) {
    const name = harnessName(this.agent);
    const translator = this._translator;
    let stderr = "";
    const proc = spawn(bin, args, { cwd: this.folder, stdio: ["ignore", "pipe", "pipe"], detached: true, env: cliEnv(bin, env) });
    this._proc = proc;
    let buf = "";
    proc.stdout.on("data", (chunk) => {
      buf += chunk.toString("utf8");
      const lines = buf.split("\n");
      buf = lines.pop();
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        for (const event of translator.translateLine(trimmed)) this._emitEvent(event);
      }
    });
    proc.stderr.on("data", (chunk) => { stderr += chunk.toString("utf8"); });
    proc.on("error", (err) => {
      this._cleanup();
      if (this._stopped) this._finishStopped();
      else this.emit("error", err);
    });
    proc.on("close", (code, signal) => {
      this._closed = true;
      if (buf.trim()) {
        try { for (const event of translator.translateLine(buf.trim())) this._emitEvent(event); } catch {}
      }
      this._cleanup();
      const capturedId = translator.state.cliSessionId ?? this.cliSessionId;
      if (this._stopped) {
        this._finishStopped();
      } else if (code === 0 && !signal && this._terminalReported) {
        this.emit("done", { cliSessionId: capturedId, stopped: false });
      } else {
        const stderrTail = (gateway?.token ? stderr.replaceAll(gateway.token, "[redacted]") : stderr).trim().split("\n").slice(-3).join("\n").trim();
        if (stderrTail) console.warn(`[local] ${name} stopped:`, stderrTail);
        this.emit("error", Object.assign(new Error(`${name} stopped before finishing. Try again.`), { code: "process_error", exitCode: code, signal: signal ?? null }));
      }
    });
  }

  async _readGateway() {
    if (!this._gatewayRead) {
      this._gatewayRead = true;
      this._gatewayValue = this.gateway ? await this.gateway(this.agent) : null;
    }
    return this._gatewayValue;
  }

  _appUrls() {
    if (this._urls) return this._urls;
    const read = (source) => { try { const url = source?.() ?? null; return typeof url === "string" && url ? url : null; } catch { return null; } };
    this._urls = { reminders: read(this.reminders), history: read(this.history), permissions: read(this.permissions), results: read(this.results), plugins: read(this.plugins) };
    return this._urls;
  }

  /** Everything a Claude Code process was launched with besides the turn's text: a turn that differs needs a new one. */
  _signature(gateway) {
    const { token = null, model = null, effort = null, baseUrl = null, apiBase = null, subscription = false } = gateway ?? {};
    return JSON.stringify({
      folder: this.folder, model: this.model, effort: this.effort, permissionMode: this.permissionMode, interactionMode: this.interactionMode,
      accountEnv: this.accountEnv, accountArgs: this.accountArgs, gateway: gateway ? { token, model, effort, baseUrl, apiBase, subscription } : null,
      urls: this._appUrls(), screen: Boolean(this.screen), browser: Boolean(this.browser),
    });
  }

  /**
   * Run this turn in the chat's kept Claude Code process when it still fits; false when a new one is needed. The
   * message goes to Claude Code at once, even while a turn runs there; only a turn being stopped is waited for.
   */
  async _continueWarm() {
    const warm = warmClaude.get(this.warmKey);
    if (!warm) return false;
    const gateway = await this._readGateway();
    this._assertCurrent();
    const signature = this._signature(gateway);
    const fits = () => warm.fits(signature) && Boolean(warm.sessionId) && warm.sessionId === this.cliSessionId;
    if (!fits()) return false;
    if (warm.interrupting && !await warm.whenIdle()) return false;
    if (this._stopped) return true;
    this._assertCurrent();
    if (!fits()) return false;
    this._process = warm;
    this._attach(warm, gateway);
    return true;
  }

  _attach(proc, gateway) {
    this._proc = proc.proc;
    this._gatewayToken = gateway?.token ?? null;
    this._translator = this._claudeTranslator(proc);
    if (!proc.pooled) proc.once("close", ({ code, signal }) => this._finishClaude({ code, signal }));
    try { proc.send(this, this.text); }
    catch (error) { this._finishClaude({ error }); }
  }

  _claudeTranslator(proc) {
    const translator = createTranslator("claude", { onUnknown: (raw) => { void raw; } });
    if (proc.sessionId) translator.state.cliSessionId = proc.sessionId;
    translator.state.relayedLimit = () => proc.resources.subscription?.limit?.() ?? null;
    return translator;
  }

  /**
   * Claude Code started a turn of its own after this run's turn ended, to report background work that finished: its
   * events go out on this run's "event" like a turn's, from `session.status_running` to `session.status_idle`, and
   * the run does not emit "done" or "error" again.
   */
  _followOn() {
    Object.assign(this, { _followingOn: true, _stopped: false, _stopCompletion: null, _stopReported: false, _resultSeen: false, _terminalReported: false, _turnFailed: null, _unfinishedCause: null, _steps: 0, _replied: false, _computerUse: null, _running: false, _handedOff: false });
    this._translator = this._claudeTranslator(this._process);
    this._emitEvent({ type: "session.status_running" });
  }

  /** Claude Code started this turn's message: it may have waited behind another turn until now. */
  _claudeBegan() {
    if (!this._stopped) this._emitEvent({ type: "session.status_running" });
  }

  /**
   * Claude Code took a newer message into this turn before it ended: the turn ends here, and the newer one carries on
   * with the rest of the answer.
   */
  _claudeHandedOff({ computerUse = null } = {}) {
    if (computerUse) this.computerUse = computerUse;
    this._resultSeen = true;
    this._handedOff = true;
    if (!this._stopped && !this._terminalReported) this._emitEvent({ type: "session.status_idle", stop_reason: null });
    this._finishClaude({ code: 0, signal: null });
  }

  /** Claude Code dropped this turn's message before starting it. */
  _claudeCancelled() {
    if (this._stopped) { this._finishClaude({}); return; }
    this._finishClaude({ error: Object.assign(new Error("Claude Code did not take this message. Send it again."), { code: "process_error" }) });
  }

  /**
   * Background work of this chat ended without finishing, or Claude Code ended while some still ran: the chat says so
   * and what each piece was doing, whether or not a turn is running.
   */
  _backgroundEnded({ ended, tasks }) {
    if (!tasks.length) return;
    const named = (task) => [task.description || task.summary || "a background task", task.summary && task.description && task.summary !== task.description ? ` (${task.summary})` : "", task.outputFile ? `; what it did so far is in ${task.outputFile}` : ""].join("");
    const message = ended === "process"
      ? `Claude Code ended while ${tasks.length === 1 ? "a background task was" : `${tasks.length} background tasks were`} still running, so ${tasks.length === 1 ? "it" : "they"} stopped before finishing: ${tasks.map(named).join("; ")}. Send a message to pick the work up again.`
      : `A background task ${tasks[0].status === "failed" ? "failed" : "stopped"} before finishing: ${tasks.map(named).join("; ")}.`;
    this.emit("event", { type: "agent.message", id: `background-ended:${randomUUID()}`, parts: [{ type: "error", code: "background_task_stopped", message, retryable: false }] });
  }

  _confirmTurn(details) {
    if (typeof this.confirm !== "function") return Promise.resolve(false);
    const outerConfirm = this.confirm;
    return new Promise((resolve) => {
      this._cancelConfirm = () => { this._cancelConfirm = null; resolve(false); };
      Promise.resolve(outerConfirm(details)).then(
        (v) => { this._cancelConfirm = null; resolve(v); },
        ()  => { this._cancelConfirm = null; resolve(false); }
      );
    });
  }

  _claudeLine(line) {
    let raw = null;
    try { raw = JSON.parse(line); } catch { return; }
    const events = this._translator.translateLine(raw);
    if (this._translator.state.cliSessionId) this._process.sessionId = this._translator.state.cliSessionId;
    const ended = raw?.type === "result";
    if (ended && raw.stop_reason === "max_tokens") this._unfinishedCause = "cap";
    if (ended && raw.is_error === true && !this._stopped) this._turnFailed = { subtype: raw.subtype ?? null, text: typeof raw.result === "string" ? raw.result : "" };
    if (!this._stopped) for (const event of events) this._emitEvent(event);
    if (!ended) return;
    this._resultSeen = true;
    const summary = this._process.turnEnded(this, this._stopped ? "stopped" : "closed");
    if (summary) this.computerUse = summary;
    if (this._stopped) { this._finishClaude({}); return; }
    if (this._process.pooled) this._finishClaude({ code: 0, signal: null });
  }

  _claudeExited({ code, signal, error, stderr, computerUse }) {
    if (computerUse) this.computerUse = computerUse;
    if (this._followingOn && !this._terminalReported) this._emitEvent({ type: "session.status_idle", stop_reason: { type: "error" } });
    this._stderr = stderr;
    this._finishClaude({ code, signal, error });
  }

  _finishClaude({ code = null, signal = null, error = null }) {
    if (this._closed) return;
    this._closed = true;
    this._cleanup();
    if (this._stopped) { this._finishStopped(); return; }
    const capturedId = this._translator?.state.cliSessionId ?? this.cliSessionId;
    const name = harnessName(this.agent);
    if (error && !this._resultSeen) { this.emit("error", error); return; }
    if (this._resultSeen && !this._turnFailed && (this._process?.pooled || (code === 0 && !signal)) && this._terminalReported) {
      this.emit("done", { cliSessionId: capturedId, stopped: false });
      return;
    }
    const stderr = this._stderr ?? this._process?.stderr ?? "";
    const stderrTail = (this._gatewayToken ? stderr.replaceAll(this._gatewayToken, "[redacted]") : stderr).trim().split("\n").slice(-3).join("\n").trim();
    if (stderrTail) console.warn(`[local] ${name} stopped:`, stderrTail);
    const steps = this._steps ?? 0;
    const message = steps > 0 ? `${name} stopped before finishing, after ${steps === 1 ? "1 step" : `${steps} steps`}. What it did so far is above; send a message to continue.` : `${name} stopped before finishing. Try again.`;
    this.emit("error", Object.assign(new Error(message), { code: "process_error", exitCode: code, signal: signal ?? null, steps, ...(this._turnFailed ? { result: this._turnFailed } : {}) }));
  }

  async _startCodex({ bin, env, args, historyArgs, threadOptions, launch, originalEnv: selectedEnv, codexServer, codexCredentials }) {
    const originalEnv = cliEnv(bin, withoutHostSession(launch ? env : selectedEnv));
    const historyEnv = !launch && Object.keys(this.accountEnv).length ? cliEnv(bin, withoutHostSession(this.nativeState.env ?? process.env)) : originalEnv;
    let migration = null, migrationFiles = null, nativeConfiguration = {};
    let rolloutPath = this.nativeState.rolloutPath ?? null;
    let rolloutPaths = { ...this.nativeState.rolloutPaths };
    try {
      this._nativeCredentials = launch ? null : codexCredentials({ binary: bin, cwd: this.folder, env: originalEnv, args, isCurrent: () => !this._stopped && this.isCurrent(), serverFactory: codexServer });
      if (this._nativeCredentials) nativeConfiguration = (await this._nativeCredentials.acquire()).config ?? {};
      else {
        const configuration = codexServer({ binary: bin, cwd: this.folder, env: originalEnv, args });
        try {
          await configuration.initialize();
          nativeConfiguration = (await configuration.request("config/read", { includeLayers: false })).config ?? {};
        }
        finally { await configuration.close(); }
      }
      this._assertCurrent();
      if (this._stopped) return;
      if (this.cliSessionId && !this.nativeState.isolated) {
        migration = codexServer({ binary: bin, cwd: this.folder, env: historyEnv, args: historyArgs });
        this._migrationServer = migration;
        await migration.initialize();
        this._assertCurrent();
        const found = await this._nativeFiles(migration, historyEnv, { rolloutPath, rolloutPaths });
        try {
          for (const id of Object.keys(found.threads)) {
            const current = await migration.request("thread/read", { threadId: id, includeTurns: false });
            const held = await migration.request("thread/resume", { threadId: id, path: current.thread?.path, excludeTurns: true });
            if (held.thread?.id !== id) throw new Error("Codex resumed a different conversation.");
          }
          migrationFiles = await this._nativeFiles(migration, historyEnv, { rolloutPath: found.sourcePath(found.transcript), rolloutPaths: found.rolloutPaths });
        } finally { found.dispose(); }
        rolloutPaths = migrationFiles.rolloutPaths;
        rolloutPath = migrationFiles.sourcePath(migrationFiles.transcript);
        this._assertCurrent();
      }
      const prepared = prepareNativeState("codex", { ...this.nativeState, env: originalEnv, nativeId: migration ? this.cliSessionId : null, rolloutPath, rolloutPaths, selectedFiles: migrationFiles });
      const privateEnv = cliEnv(bin, { ...env, SKY_CONFIG_DIR: prepared.SKY_CONFIG_DIR, CLAUDE_CONFIG_DIR: prepared.CLAUDE_CONFIG_DIR, CLAUDE_SECURESTORAGE_CONFIG_DIR: prepared.CLAUDE_SECURESTORAGE_CONFIG_DIR, CODEX_HOME: prepared.CODEX_HOME, CODEX_SQLITE_HOME: prepared.CODEX_HOME });
      const server = codexServer({ binary: bin, cwd: this.folder, env: privateEnv, args: codexConfigurationArgs(nativeConfiguration, prepared.CODEX_HOME, [...args, "-c", 'cli_auth_credentials_store="ephemeral"']), onRequest: async (method, params) => {
        this._assertCurrent();
        if (this._stopped) throw new Error("The turn stopped.");
        if (method === "account/chatgptAuthTokens/refresh" && this._nativeCredentials) return this._nativeCredentials.refresh(params);
        throw new Error("This request cannot be approved automatically.");
      } });
      this._codexServer = server;
      this._proc = server.proc;
      await server.initialize();
      this._assertCurrent();
      if (this._nativeCredentials) await this._nativeCredentials.install(server);
      this._assertCurrent();
      const threadParams = { cwd: this.folder, sandbox: this.interactionMode === "plan" ? "read-only" : this.permissionMode === "bypass" ? "danger-full-access" : "workspace-write", approvalPolicy: "never", ...(threadOptions.model ? { model: threadOptions.model } : {}) };
      let thread, threadModel = null;
      if (this.cliSessionId) {
        if (migration && rolloutPath) {
          const originalRoot = fs.realpathSync(historyEnv.CODEX_HOME || path.join(this.nativeState.home || os.homedir(), ".codex"));
          const ownedPath = file => path.join(prepared.CODEX_HOME, path.relative(originalRoot, fs.realpathSync(fs.existsSync(file) ? file : `${file}.zst`)).replace(/\.zst$/, ""));
          rolloutPath = ownedPath(rolloutPath);
          rolloutPaths = Object.fromEntries(Object.entries(rolloutPaths).map(([id, file]) => [id, ownedPath(file)]));
        }
        const selectedFiles = await this._nativeFiles(server, prepared, { rolloutPath, rolloutPaths, registered: !migration && !this.nativeState.restored });
        try {
          const resumed = await server.request("thread/resume", { ...threadParams, threadId: this.cliSessionId, path: selectedFiles.sourcePath(selectedFiles.transcript), excludeTurns: true });
          thread = resumed.thread;
          threadModel = resumed.model ?? null;
          for (const [id, relative] of Object.entries(selectedFiles.threads)) {
            if (id === this.cliSessionId) continue;
            await server.request("thread/resume", { threadId: id, path: selectedFiles.sourcePath(relative), excludeTurns: true });
            await server.request("thread/unsubscribe", { threadId: id });
          }
        } finally { selectedFiles.dispose(); }
      } else {
        const started = await server.request("thread/start", threadParams);
        thread = started.thread;
        threadModel = started.model ?? null;
      }
      if (!thread?.id || (this.cliSessionId && thread.id !== this.cliSessionId)) throw new Error("Codex resumed a different conversation.");
      this._translator.state.cliSessionId = thread.id;
      this.nativeRolloutPath = thread.path ?? null;
      this._captureStoppedHistory = async () => {
        this.nativeRolloutPaths = null;
        if (!this.isCurrent()) throw Object.assign(new Error("The local chat's authorization changed before its native history was saved."), { code: "required_action" });
        await this.nativeState.onPrepared?.({ cliSessionId: thread.id, nativeRolloutPath: this.nativeRolloutPath, nativeRolloutPaths: null });
        const reader = codexServer({ binary: bin, cwd: this.folder, env: privateEnv, args: codexConfigurationArgs(nativeConfiguration, prepared.CODEX_HOME, [...args, "-c", 'cli_auth_credentials_store="ephemeral"']) });
        try {
          await reader.initialize();
          const result = await this._nativeFiles(reader, prepared, { nativeId: thread.id, allowStopped: true });
          try {
            this.nativeRolloutPath = result.sourcePath(result.transcript);
            this.nativeRolloutPaths = result.rolloutPaths;
            await this.nativeState.onPrepared?.({ cliSessionId: thread.id, nativeRolloutPath: this.nativeRolloutPath, nativeRolloutPaths: this.nativeRolloutPaths });
          } finally { result.dispose(); }
        } finally { await reader.close(); }
      };
      await this.nativeState.onPrepared?.({ cliSessionId: thread.id, nativeRolloutPath: this.nativeRolloutPath });
      this._assertCurrent();
      if (this._nativeCredentials) await this._nativeCredentials.acquire();
      if (this._stopped) return;
      server.on("notification", message => {
        if (message.params?.threadId && message.params.threadId !== thread.id) return;
        if (message.method === "thread/started" && message.params?.thread?.id !== thread.id) return;
        for (const event of this._translator.translateLine(message)) this._emitEvent(event);
        if (message.method === "turn/completed") {
          this._codexTerminal = true;
          this._codexFailed = message.params?.turn?.status === "failed";
          void this._nativeFiles(server, prepared, { nativeId: thread.id }).then(result => {
            try {
              this.nativeRolloutPath = result.sourcePath(result.transcript);
              this.nativeRolloutPaths = result.rolloutPaths;
            } finally { result.dispose(); }
          }).catch(error => { this._codexHistoryError = error; }).finally(() => server.close());
        }
      });
      server.on("close", () => {
        this._closed = true;
        this._cleanup();
        if (this._stopped) this._finishStopped();
        else if (this._codexHistoryError) this.emit("error", this._codexHistoryError);
        else if (this._codexTerminal && this._terminalReported && !this._codexFailed) this.emit("done", { cliSessionId: thread.id, nativeRolloutPath: this.nativeRolloutPath, nativeRolloutPaths: this.nativeRolloutPaths, stopped: false });
        else this.emit("error", Object.assign(new Error("Codex stopped before finishing. Try again."), { code: "process_error" }));
      });
      this._codexReady = true;
      await server.request("turn/start", { threadId: thread.id, input: [{ type: "text", text: this.text }], ...(threadOptions.effort ? { effort: threadOptions.effort } : {}), ...(this.interactionMode === "plan" ? { collaborationMode: { mode: "plan", settings: { model: threadOptions.model ?? threadModel, reasoning_effort: threadOptions.effort ?? null, developer_instructions: null } } } : {}) });
    } finally {
      migrationFiles?.dispose();
      if (migration) await migration.close();
      this._migrationServer = null;
    }
  }

  async _nativeFiles(server, env, { nativeId = this.cliSessionId, rolloutPath, rolloutPaths = {}, registered = true, allowStopped = false } = {}) {
    const { sessionFilesAsync } = require("./local-codex-history");
    const allowed = () => (allowStopped || !this._stopped) && this.isCurrent();
    const assertRead = () => { if (!allowed()) throw Object.assign(new Error("The local chat changed before its native history was saved."), { code: "required_action" }); };
    const paths = { ...rolloutPaths, ...(rolloutPath ? { [nativeId]: rolloutPath } : {}) }, resolved = new Set(), listed = new Set(), captured = new Set();
    const resolve = async id => {
      assertRead();
      const result = await server.request("thread/read", { threadId: id, includeTurns: false });
      if (result.thread?.id !== id || !result.thread.path) throw new Error("The native conversation has no saved history.");
      paths[id] = result.thread.path;
      resolved.add(id);
      return result.thread;
    };
    const descendants = async id => {
      if (listed.has(id)) return;
      listed.add(id);
      for (const archived of [false, true]) {
        let cursor;
        const cursors = new Set();
        do {
          assertRead();
          const page = await server.request("thread/list", { parentThreadId: id, sourceKinds: ["subAgent", "subAgentReview", "subAgentCompact", "subAgentThreadSpawn", "subAgentOther"], modelProviders: [], archived, limit: 100, ...(cursor ? { cursor } : {}) });
          if (!Array.isArray(page.data)) throw new Error("Codex did not return its native child history.");
          for (const child of page.data) {
            if (typeof child.id !== "string" || child.parentThreadId !== id || child.id === id) throw new Error("Codex returned an unrelated child conversation.");
            const current = await resolve(child.id);
            if (current.parentThreadId !== id) throw new Error("The native child conversation changed parents.");
            captured.add(child.id);
          }
          cursor = page.nextCursor;
          if (cursor && (typeof cursor !== "string" || cursors.has(cursor))) throw new Error("Codex repeated its native child history page.");
          if (cursor) cursors.add(cursor);
        } while (cursor);
      }
    };
    if (registered) {
      await resolve(nativeId);
      await descendants(nativeId);
    }
    for (;;) {
      let found;
      try { found = await sessionFilesAsync("codex", nativeId, { env, home: this.nativeState.home, rolloutPath: paths[nativeId], rolloutPaths: paths, allowed }); }
      catch (error) {
        if (!registered || !error.resolveNativePath || resolved.has(error.nativeSessionId)) throw error;
        await resolve(error.nativeSessionId);
        continue;
      }
      const unresolved = registered ? Object.keys(found.threads).filter(id => !resolved.has(id) || !listed.has(id)) : [];
      if (!unresolved.length) {
        if ([...captured].some(id => !found.threads[id])) {
          found.dispose();
          throw new Error("The native child history does not match its parent conversation.");
        }
        return { ...found, rolloutPaths: Object.fromEntries(Object.entries(found.threads).map(([id, relative]) => [id, paths[id] ?? found.sourcePath(relative)])) };
      }
      found.dispose();
      for (const id of unresolved) {
        if (!resolved.has(id)) await resolve(id);
        await descendants(id);
      }
    }
  }

  /**
   * A turn that ends without a final reply (stopped, cut off at a limit, or with nothing written) ends with an
   * `unfinished` stop reason saying why and how many steps it took, so the chat can say how far it got.
   */
  _emitEvent(event) {
    if (event.type === "session.status_running") {
      if (this._running) return;
      this._running = true;
      this._terminalReported = false;
    }
    if (event.type === "agent.tool_use") { this._steps = (this._steps ?? 0) + 1; this._replied = false; }
    if (event.type === "agent.message" && typeof event.text === "string" && event.text.trim()) this._replied = true;
    if (event.type === "session.status_idle") {
      this._running = false;
      this._terminalReported = true;
      const cause = this._handedOff ? null : this._unfinishedCause ?? (this._replied ? null : "empty");
      if (cause && !event.stop_reason && !this._turnFailed) event = { ...event, stop_reason: { type: "unfinished", cause, steps: this._steps ?? 0 } };
    }
    this.emit("event", event);
  }

  _finishStopped() {
    if (this._stopReported) return;
    this._stopReported = true;
    if (!this._terminalReported) {
      this._unfinishedCause = "stopped";
      this._emitEvent({ type: "user.interrupt", id: `stop:${randomUUID()}` });
      this._emitEvent({ type: "session.status_idle", stop_reason: null });
    }
    const finish = () => {
      const result = { cliSessionId: this.capturedCliSessionId ?? this.cliSessionId,
        ...(this._codexReady ? { nativeRolloutPath: this.nativeRolloutPath, nativeRolloutPaths: this.nativeRolloutPaths } : {}), stopped: true };
      this._stopResolve?.(result);
      this.emit("done", result);
    };
    if (this._codexReady && this._captureStoppedHistory) void this._captureStoppedHistory().then(finish, error => {
      error.code = "required_action";
      this._stopReject?.(error);
      if (this.listenerCount("error")) this.emit("error", error);
    });
    else finish();
  }

  stop() {
    if (this._stopCompletion) return this._stopCompletion;
    if (this._closed) return Promise.resolve(null);
    this._stopCompletion = new Promise((resolve, reject) => { this._stopResolve = resolve; this._stopReject = reject; });
    this._stopCompletion.catch(() => {});
    if (this._stopped) return this._stopCompletion;
    this._stopped = true;
    if (this._cancelConfirm) this._cancelConfirm();
    let withdrawn = false;
    if (this._process) {
      if (this._process.turn === this) {
        const summary = this._process.interrupt();
        if (summary) this.computerUse = summary;
      } else withdrawn = this._process.cancel(this);
    } else if (this._proc && this._proc.pid) {
      try {
        process.kill(-this._proc.pid, "SIGTERM");
      } catch {
        try { this._proc.kill("SIGTERM"); } catch {}
      }
    }
    this._cleanup("stopped");
    if (withdrawn) { this._closed = true; this._finishStopped(); }
    else if (!this._proc || this._codexServer && !this._codexReady) this._finishStopped();
    return this._stopCompletion;
  }

  _assertCurrent() {
    if (this._stopped) throw new Error("The turn stopped.");
    if (this.isCurrent()) return;
    this._cleanup();
    throw Object.assign(new Error("This turn's account or device authorization changed. Start the turn again."), { code: "required_action" });
  }

  _cleanup(reason = "closed") {
    if (this._process) return;
    this._nativeCredentials?.close();
    this._nativeCredentials = null;
    if (this._codexServer && !this._codexServer.closed) void this._codexServer.close();
    if (this._migrationServer && !this._migrationServer.closed) void this._migrationServer.close();
    if (this._subscription) {
      void this._subscription.close();
      this._subscription = null;
    }
    if (this._permServer) {
      this._permServer.close();
      this._permServer = null;
    }
    if (this._screenServer) {
      this._screenServer.close(reason);
      this.computerUse = this._screenServer.summary?.() ?? null;
      this._screenServer = null;
    }
    if (this._browserServer) {
      this._browserServer.close();
      this._browserServer = null;
    }
  }
}

/** Native availability and subscription route facts shared by the UI and local agent tools. */
async function detectLocalEngines({ gateway = false, resolve = resolveBinary, check = signedIn } = {}) {
  const [ccBin, codexBin] = await Promise.all([
    resolve("claude_code"),
    resolve("codex"),
  ]);
  const [ccIn, codexIn] = await Promise.all([
    gateway ? Boolean(ccBin) : check("claude_code", ccBin),
    gateway ? Boolean(codexBin) : check("codex", codexBin),
  ]);
  return {
    claude_code: ccBin ? { installed: true, path: ccBin, signedIn: ccIn, billing: gateway ? "agentsky" : "subscription", subscriptionRoutes: LOCAL_SUBSCRIPTION_ROUTES.claude_code } : { installed: false },
    codex: codexBin ? { installed: true, path: codexBin, loginCommand: codexSignInCommand(codexBin), signedIn: codexIn, billing: gateway ? "agentsky" : "subscription", subscriptionRoutes: LOCAL_SUBSCRIPTION_ROUTES.codex } : { installed: false },
  };
}

module.exports = { _detectCache, updateOldClaude, personLanguage, resultsGuidance, firstAgentCli, detectLocalEngines, withoutHostSession, cliEnv, cliVersion, LocalRun, resolveBinary, forgetBinaries, signedIn, buildArgs, PRIVATE_LOGIN_CLAUDE_VERSION };

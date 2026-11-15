"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");

const DEFAULT_ACCOUNT = "default";
const SIGN_IN_TIMEOUT_MS = 10 * 60 * 1000;
const UNKNOWN_RESET_MS = 60 * 60 * 1000;
const ID = /^acct_[0-9a-f]{16}$/;
const WINDOW_MINUTES = { five_hour: 5 * 60, seven_day: 7 * 24 * 60, seven_day_opus: 7 * 24 * 60, seven_day_sonnet: 7 * 24 * 60 };

const instant = (resetsAt) => resetsAt ? new Date(typeof resetsAt === "number" && resetsAt < 1e12 ? resetsAt * 1000 : resetsAt).getTime() : NaN;

/** What every account of an agent shares with its default home, so a chat resumes under any account. */
const SHARED = {
  claude_code: ["projects", "todos", "file-history", "shell-snapshots", "session-env", "tasks", "plans", "transcripts", "paste-cache", "skills", "agents", "commands", "plugins", "hooks", "settings.json", "CLAUDE.md"],
  codex: ["sessions", "archived_sessions", "skills", "plugins", "rules", "config.toml", "AGENTS.md", "AGENTS.override.md"],
};
const SHARED_DIRECTORIES = { claude_code: ["projects", "todos", "file-history", "shell-snapshots", "session-env", "tasks", "plans", "transcripts", "paste-cache", "skills", "agents", "commands", "plugins", "hooks"], codex: ["sessions", "archived_sessions", "skills", "plugins", "rules"] };
const { harnessName } = require("../shared/local-run.cjs");
const { rankSubscriptionCandidates } = require("../shared/subscription-ranking.cjs");
const HOME_ENV = { claude_code: "CLAUDE_CONFIG_DIR", codex: "CODEX_HOME" };

const defaultHome = (agent, env, home) => env[HOME_ENV[agent]] || path.join(home, agent === "codex" ? ".codex" : ".claude");

function loginCommand(agent, bin) {
  if (agent === "codex") return [bin, ["login"]];
  return ["/bin/sh", ["-c", 'cat | /usr/bin/script -q /dev/null "$0" auth login', bin]];
}

/**
 * The accounts of each local agent on this Mac. A record holds a label and a folder, never a token: each extra account
 * is the agent's own config folder, signed in through the agent's own login, and the CLI keeps and refreshes its
 * credentials there. The account named `default` is whatever `claude login` or `codex login` already signed in.
 */
class LocalAccounts {
  constructor({ dataDir, spawn, resolveBinary, isSignedIn, env = process.env, home = os.homedir(), now = () => Date.now() }) {
    this.root = path.join(dataDir, "local-accounts");
    this.file = path.join(this.root, "accounts.json");
    this.spawn = spawn;
    this.resolveBinary = resolveBinary;
    this.isSignedIn = isSignedIn;
    this.env = env;
    this.home = home;
    this.now = now;
    this.signIns = new Map();
    this.removals = new Map();
  }

  read() {
    try {
      const saved = JSON.parse(fs.readFileSync(this.file, "utf8"));
      const record = (value) => value && typeof value === "object" ? value : {};
      return { mode: saved.mode === "ask" ? "ask" : "auto", accounts: Array.isArray(saved.accounts) ? saved.accounts : [], limits: record(saved.limits), observed: record(saved.observed) };
    } catch {
      return { mode: "auto", accounts: [], limits: {}, observed: {} };
    }
  }

  write(state) {
    fs.mkdirSync(this.root, { recursive: true, mode: 0o700 });
    const temporary = `${this.file}.${process.pid}.tmp`;
    fs.writeFileSync(temporary, JSON.stringify(state, null, 2), { mode: 0o600 });
    fs.renameSync(temporary, this.file);
  }

  folder(agent, id) {
    if (!HOME_ENV[agent] || !ID.test(id)) throw new Error("Unknown account.");
    return path.join(this.root, agent, id);
  }

  /** Every account of `agent` with the limit it last hit, the default login first. */
  list(agent) {
    if (!HOME_ENV[agent]) throw new Error("Unknown agent.");
    const state = this.read();
    const describe = (id, label, removal) => {
      const until = state.limits[`${agent}:${id}`];
      return { id, agent, label, ...(removal ? { removing: true } : {}), limited: typeof until === "number" && until > this.now(), limitedUntil: typeof until === "number" && until > this.now() ? new Date(until).toISOString() : null };
    };
    return [describe(DEFAULT_ACCOUNT, `${harnessName(agent)} login on this Mac`), ...state.accounts.filter((account) => account.agent === agent).map((account) => describe(account.id, account.label, account.removal))];
  }

  mode() {
    return this.read().mode;
  }

  setMode(mode) {
    if (mode !== "auto" && mode !== "ask") throw new Error("Choose auto or ask.");
    const state = this.read();
    this.write({ ...state, mode });
    return { mode };
  }

  /** What a run under `id` adds to its environment. Empty for the default login; a removed account cannot fall back to another login. */
  envFor(agent, id) {
    if (!id || id === DEFAULT_ACCOUNT) return {};
    if (!this.read().accounts.some((account) => account.agent === agent && account.id === id && !account.removal)) throw Object.assign(new Error("That local account was removed. Choose an account for this chat."), { code: "required_action" });
    return { [HOME_ENV[agent]]: this.folder(agent, id) };
  }

  /** Native input-path overrides for a selected account's shared configuration, without changing its login or provider. */
  async argsFor(agent, id, { isCurrent = () => true } = {}) {
    if (!id || id === DEFAULT_ACCOUNT) return [];
    this.envFor(agent, id);
    if (agent !== "codex") return [];
    const current = () => isCurrent() && this.read().accounts.some(account => account.agent === agent && account.id === id && !account.removal);
    const bin = await this.resolveBinary(agent);
    if (!bin) throw new Error("Codex is not installed on this Mac.");
    return this.configurationArgs(agent, this.folder(agent, id), bin, current);
  }

  async configurationArgs(agent, folder, bin, isCurrent = () => true) {
    if (agent !== "codex") return [];
    const source = defaultHome(agent, this.env, this.home);
    const config = path.join(source, "config.toml"), selected = path.join(folder, "config.toml");
    const check = () => {
      if (!isCurrent()) throw Object.assign(new Error("That local account changed before its configuration was read."), { code: "required_action" });
      if (fs.existsSync(config) !== fs.existsSync(selected) || fs.existsSync(config) && fs.realpathSync(config) !== fs.realpathSync(selected)) throw new Error("The local account's shared configuration changed.");
    };
    check();
    if (!fs.existsSync(config)) return [];
    const { cliEnv, withoutHostSession } = require("./local-runner");
    const { CodexServer } = require("./local-codex-server");
    const server = new CodexServer({ binary: bin, cwd: this.home, env: cliEnv(bin, withoutHostSession({ ...this.env, CODEX_HOME: source })) });
    try {
      await server.initialize();
      check();
      const result = await server.request("config/read", { includeLayers: false });
      check();
      return require("./local-native-state").codexConfigurationArgs(result.config ?? {}, folder);
    } finally { await server.close(); }
  }

  /** The account a turn uses: the chat's own while it has allowance, otherwise the best ranked that has some (`ranked`), otherwise the chat's own. */
  choose(agent, id) {
    const accounts = this.list(agent);
    const own = accounts.find((account) => account.id === (id || DEFAULT_ACCOUNT));
    if (!own || own.removing) throw Object.assign(new Error("That local account was removed. Choose an account for this chat."), { code: "required_action" });
    return own.limited && this.mode() === "auto" ? this.ranked(agent)[0] ?? own : own;
  }

  /**
   * The accounts of `agent` worth trying, best first, by the cloud's own rule (`rankSubscriptionCandidates`): one that
   * hit its limit is left out until it resets, the rest go by the allowance their runs last reported, and an account
   * never seen ranks as half full. `except` leaves one account out.
   */
  ranked(agent, except = null) {
    const observed = this.read().observed;
    const candidates = this.list(agent).filter((account) => account.id !== except && !account.limited && !account.removing);
    return rankSubscriptionCandidates(candidates.map((account) => ({ account, observedLimits: observed[`${agent}:${account.id}`] ?? null })), new Date(this.now())).map(({ account }) => account);
  }

  /**
   * Keeps what a run under `id` last reported of its plan's allowance (a `planLevel` reading of `local.plan_limit`),
   * one entry per window, so `ranked` can order the accounts. A reading without a number says nothing to rank by.
   */
  observe(agent, id, reading) {
    if (!HOME_ENV[agent] || typeof reading?.utilization !== "number") return;
    const key = `${agent}:${id || DEFAULT_ACCOUNT}`;
    const observedAt = new Date(this.now()).toISOString();
    const reset = instant(reading.resetsAt);
    const name = typeof reading.window === "string" && reading.window ? reading.window.slice(0, 64) : "limit";
    const window = {
      window: name,
      usedPercent: Math.max(0, Math.min(100, reading.utilization * 100)),
      resetsAt: Number.isFinite(reset) ? new Date(reset).toISOString() : null,
      windowMinutes: WINDOW_MINUTES[name] ?? null,
      observedAt,
    };
    const state = this.read();
    const before = state.observed[key]?.windows;
    const windows = [...(Array.isArray(before) ? before : []).filter((entry) => entry?.window !== name), window].slice(-16);
    this.write({ ...state, observed: { ...state.observed, [key]: { observedAt, windows } } });
  }

  /** Records that `id` hit its limit and answers the best ranked other account with allowance, or null when none has any. */
  limitReached(agent, id, resetsAt) {
    const state = this.read();
    const reset = instant(resetsAt);
    const account = id || DEFAULT_ACCOUNT;
    this.write({ ...state, limits: { ...state.limits, [`${agent}:${account}`]: Number.isFinite(reset) && reset > this.now() ? reset : this.now() + UNKNOWN_RESET_MS } });
    return this.ranked(agent, account)[0] ?? null;
  }

  shareHome(agent, folder) {
    const source = defaultHome(agent, this.env, this.home);
    for (const name of SHARED_DIRECTORIES[agent]) fs.mkdirSync(path.join(source, name), { recursive: true });
    for (const name of SHARED[agent]) {
      const target = path.join(source, name);
      if (fs.existsSync(target)) fs.symlinkSync(target, path.join(folder, name));
    }
  }

  /** Adds an account: makes its folder, runs the agent's own login, and keeps the account only if it ends signed in. */
  async add(agent, label) {
    const name = typeof label === "string" ? label.trim().slice(0, 60) : "";
    if (!HOME_ENV[agent]) throw new Error("Unknown agent.");
    if (!name) throw new Error("Name this account.");
    if (this.signIns.has(agent)) throw Object.assign(new Error("A sign-in for this agent is already open."), { code: "sign_in_open" });
    const bin = await this.resolveBinary(agent);
    if (!bin) throw Object.assign(new Error(`${harnessName(agent)} is not installed on this Mac.`), { code: "not_installed" });
    const id = `acct_${crypto.randomBytes(8).toString("hex")}`;
    const folder = this.folder(agent, id);
    fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
    try {
      this.shareHome(agent, folder);
      const childEnv = { ...this.env, [HOME_ENV[agent]]: folder };
      const args = await this.configurationArgs(agent, folder, bin);
      await this.runLogin(agent, bin, childEnv, args);
      if (!await this.isSignedIn(agent, bin, childEnv, args)) throw Object.assign(new Error("That sign-in did not finish, so the account was not added."), { code: "sign_in_incomplete" });
      const state = this.read();
      this.write({ ...state, accounts: [...state.accounts, { id, agent, label: name, addedAt: new Date(this.now()).toISOString() }] });
      return { id, agent, label: name };
    } catch (error) {
      fs.rmSync(folder, { recursive: true, force: true });
      throw error;
    }
  }

  runLogin(agent, bin, env, configArgs = []) {
    return new Promise((resolve, reject) => {
      const [command, args] = loginCommand(agent, bin);
      const child = this.spawn(command, [...configArgs, ...args], { stdio: ["pipe", "ignore", "ignore"], env });
      const timer = setTimeout(() => child.kill("SIGTERM"), SIGN_IN_TIMEOUT_MS);
      this.signIns.set(agent, child);
      const settle = (finish) => { clearTimeout(timer); this.signIns.delete(agent); finish(); };
      child.once("error", (error) => settle(() => reject(error)));
      child.once("exit", () => settle(resolve));
    });
  }

  cancelAdd(agent) {
    const child = this.signIns.get(agent);
    if (!child) return { cancelled: false };
    child.kill("SIGTERM");
    return { cancelled: true };
  }

  /** Revoke an account immediately and retain its removal record until native logout and folder cleanup both finish. */
  async remove(agent, id) {
    const folder = this.folder(agent, id), key = `${agent}:${id}`;
    if (this.removals.has(key)) return this.removals.get(key);
    const state = this.read();
    const account = state.accounts.find(account => account.agent === agent && account.id === id);
    if (!account) throw new Error("Unknown account.");
    if (!account.removal) this.write({ ...state, accounts: state.accounts.map(value => value.id === id ? { ...value, removal: "pending" } : value) });
    const attempt = this.finishRemoval(agent, id, folder).finally(() => this.removals.delete(key));
    this.removals.set(key, attempt);
    return attempt;
  }

  async finishRemoval(agent, id, folder) {
    if (this.read().accounts.find(account => account.id === id)?.removal !== "signed_out") {
      const bin = await this.resolveBinary(agent);
      if (!bin) throw Object.assign(new Error(`Install ${harnessName(agent)} to finish removing this account, then retry Remove.`), { code: "required_action" });
      const args = await this.configurationArgs(agent, folder, bin);
      await new Promise((resolve, reject) => {
        const child = this.spawn(bin, agent === "codex" ? [...args, "logout"] : ["auth", "logout"], { stdio: "ignore", env: { ...this.env, [HOME_ENV[agent]]: folder } });
        let settled = false;
        const finish = ok => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          if (ok) resolve();
          else reject(Object.assign(new Error("Sign-out did not finish. Retry removing this account."), { code: "required_action" }));
        };
        const timer = setTimeout(() => {
          finish(false);
          try { child.kill("SIGKILL"); } catch {}
        }, 30_000);
        child.once("error", () => finish(false));
        child.once("exit", code => finish(code === 0));
      });
      const state = this.read();
      this.write({ ...state, accounts: state.accounts.map(account => account.id === id ? { ...account, removal: "signed_out" } : account) });
    }
    fs.rmSync(folder, { recursive: true, force: true });
    const state = this.read(), limits = { ...state.limits }, observed = { ...state.observed };
    delete limits[`${agent}:${id}`];
    delete observed[`${agent}:${id}`];
    this.write({ ...state, accounts: state.accounts.filter(account => account.id !== id), limits, observed });
    return { removed: true };
  }

}

module.exports = { LocalAccounts, DEFAULT_ACCOUNT };

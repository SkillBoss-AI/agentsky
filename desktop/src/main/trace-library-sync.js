"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const SWEEP_MS = 15 * 60_000;
const FIRST_SWEEP_DELAY_MS = 20_000;
const RUN_TIMEOUT_MS = 60 * 60_000;
const DISCLOSURE_TIMEOUT_MS = 60_000;
const KEEP_OUTPUT = 8_000;

/** The person's own agent folders, and the app's own copies of them where its chats run. */
const PASSES = ["shared", "app"];

/** The disclosure `sky trace sync --enable` prints: the folders it reads and where each session goes. */
function disclosureFrom(output) {
  const lines = String(output).split("\n").map((line) => line.replace(/\s+$/, "")).filter(Boolean);
  const start = lines.findIndex((line) => /It reads only:$/.test(line));
  if (start < 0) return null;
  const sends = lines.findIndex((line, index) => index > start && /^and sends each session/.test(line));
  if (sends < 0) return null;
  return {
    folders: lines.slice(start + 1, sends).map((line) => line.trim()),
    routes: lines.slice(sends + 1).map((line) => line.trim()).filter((line) => line.includes("→") || /agentsky\.json/.test(line)),
  };
}

/** What one `sky trace sync` run reported on its last summary line, or null when it printed none. */
function summaryFrom(output) {
  const line = String(output).split("\n").reverse().find((entry) => /^(Uploaded|Would upload) \d+/.test(entry.trim()));
  if (!line) return null;
  const count = (label) => Number(new RegExp(`${label} (\\d+)`).exec(line)?.[1] ?? 0);
  return { uploaded: count("Uploaded"), unchanged: count("unchanged"), local: count("kept local"), failed: count("failed"), scanned: count("Scanned") };
}

/** The settings `sky trace sync` reads for one pass: on, everything to the one workspace, labelled with this Mac, and
 *  into the trace library only, since LocalSync writes this Mac's conversations as sessions under its own exclusions. */
function syncConfig(workspace, device, enabledAt) {
  return workspace
    ? { enabled: true, enabledAt, rules: [], fallback: workspace, device, sessions: false }
    : { enabled: false, rules: [] };
}

function previousWorkspace(configDir) {
  try { return JSON.parse(fs.readFileSync(path.join(configDir, "trace-sync.json"), "utf8")).fallback ?? null; } catch { return null; }
}

function writePrivate(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const temporary = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(temporary, file);
}

/**
 * Adds this Mac's local agent sessions to one workspace's trace library, when
 * the person has said so. The platform keeps that choice
 * (`/trace-library/devices/{machine}`), so the web and agents see and change
 * the same switch; it is off until the person turns it on, and every run reads
 * it first. A run is the bundled `sky trace sync`, the same uploader, redaction
 * and pending queue as the CLI, started as its own process with the app's
 * sign-in and a configuration directory of its own: once over the person's own
 * Claude Code and Codex folders, once over the app's copies its chats run in.
 * It runs when turned on, a short while after launch, and every 15 minutes.
 *
 * `fork(entry, args, { env })` starts the process (`forkUtility`), `entry` is the
 * bundled `sky`, `environment()` its sign-in variables, `machineId()` this Mac's
 * registration (null before it has one), `appProfile()` the app's own agent
 * folders as `CLAUDE_CONFIG_DIR`/`CODEX_HOME`, and `onChange(status)` hears
 * every change of state.
 */
class TraceLibrarySync {
  constructor({ api, entry, fork, exists = fs.existsSync, environment, machineId, appProfile, deviceName = () => os.hostname().replace(/\.local$/, ""), dataDir, signedIn, macOnly = () => false, onChange = () => {}, sweepMs = SWEEP_MS, firstSweepMs = FIRST_SWEEP_DELAY_MS, timeoutMs = RUN_TIMEOUT_MS }) {
    Object.assign(this, { api, entry, fork, exists, environment, machineId, appProfile, deviceName, dataDir, signedIn, macOnly, onChange, sweepMs, firstSweepMs, timeoutMs });
    this.choice = null;
    this.defaultWorkspace = null;
    this.running = null;
    this.lastRun = null;
    this.timer = null;
    this.child = null;
  }

  root() {
    return path.join(this.dataDir, "trace-library");
  }

  allowed() {
    return Boolean(this.signedIn()) && !this.macOnly() && this.exists(this.entry);
  }

  start() {
    this.stop();
    if (!this.allowed()) return;
    this.timer = setTimeout(() => this.tick(), this.firstSweepMs);
    this.timer.unref?.();
  }

  stop() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  signedOut() {
    this.stop();
    this.child?.kill();
    this.choice = null;
    this.defaultWorkspace = null;
    this.lastRun = null;
    for (const pass of PASSES) {
      try { writePrivate(path.join(this.root(), pass, "trace-sync.json"), syncConfig(null)); } catch {}
    }
    this.onChange(this.snapshot());
  }

  async tick() {
    this.timer = null;
    try { await this.syncNow(); } catch {}
    if (this.allowed()) {
      this.timer = setTimeout(() => this.tick(), this.sweepMs);
      this.timer.unref?.();
    }
  }

  snapshot() {
    const machine = this.machineId();
    return {
      available: this.allowed() && Boolean(machine),
      reason: !this.exists(this.entry) ? "unavailable" : !machine ? "not_registered" : null,
      machineId: machine ?? null,
      workspace: this.choice?.workspace ?? null,
      defaultWorkspace: this.defaultWorkspace,
      enabledAt: this.choice?.enabled_at ?? null,
      running: Boolean(this.running),
      lastRun: this.lastRun,
    };
  }

  /** The slug of `workspace`, or of the person's default workspace for an empty one. */
  async slugOf(workspace) {
    if (workspace) return workspace;
    this.defaultWorkspace ??= (await this.api.request("GET", "/whoami", undefined, { workspace: null }))?.universe?.slug ?? null;
    if (!this.defaultWorkspace) throw new Error("Could not read your default workspace.");
    return this.defaultWorkspace;
  }

  /** The platform's answer for this Mac, read fresh. */
  async refresh() {
    const machine = this.machineId();
    if (!machine || !this.allowed()) { this.choice = null; return this.snapshot(); }
    this.choice = await this.api.request("GET", `/trace-library/devices/${encodeURIComponent(machine)}`);
    await this.slugOf("").catch(() => null);
    return this.snapshot();
  }

  async status() {
    try { return await this.refresh(); } catch (error) { return { ...this.snapshot(), error: error.message }; }
  }

  /** What turning it on for `workspace` reads and sends, as the bundled `sky` prints it, without uploading anything. */
  async disclosure(workspace) {
    if (!this.allowed()) throw Object.assign(new Error("This version of the app cannot add to the trace library. Update it first."), { code: "unavailable" });
    const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "agentsky-trace-disclosure-"));
    try {
      const result = await this.run(["trace", "sync", "--enable", "--default", await this.slugOf(workspace)], { SKY_CONFIG_DIR: scratch }, DISCLOSURE_TIMEOUT_MS);
      const disclosure = disclosureFrom(result.output);
      if (!disclosure) throw new Error(result.output.trim().split("\n").pop() || "The uploader did not say what it would read.");
      const app = this.appProfile();
      if (app) disclosure.folders.push(path.join(app.CLAUDE_CONFIG_DIR, "projects"), path.join(app.CODEX_HOME, "sessions"));
      return disclosure;
    } finally {
      fs.rmSync(scratch, { recursive: true, force: true });
    }
  }

  /** Turn this Mac's uploads into `workspace` on or off, then run at once when on. */
  async configure({ workspace, enabled }) {
    const machine = this.machineId();
    if (!machine) throw Object.assign(new Error("This Mac is not registered yet. Try again in a minute."), { code: "not_registered" });
    this.choice = await this.api.request("PUT", `/trace-library/devices/${encodeURIComponent(machine)}`, { enabled: Boolean(enabled) }, { workspace: await this.slugOf(workspace) });
    if (!this.choice?.workspace) {
      this.child?.kill();
      for (const pass of PASSES) writePrivate(path.join(this.root(), pass, "trace-sync.json"), syncConfig(null));
    } else void this.syncNow().catch(() => {});
    this.onChange(this.snapshot());
    return this.snapshot();
  }

  /** One sweep: read the choice, then run the uploader once per folder set while it still names a workspace. */
  async syncNow() {
    if (this.running) return this.running;
    this.running = (async () => {
      const report = { at: new Date().toISOString(), uploaded: 0, unchanged: 0, local: 0, failed: 0, scanned: 0, errors: [] };
      let ran = false;
      for (const pass of PASSES) {
        const choice = await this.refresh().then(() => this.choice);
        const workspace = choice?.workspace?.slug;
        const configDir = path.join(this.root(), pass);
        if (workspace && previousWorkspace(configDir) !== workspace) fs.rmSync(configDir, { recursive: true, force: true });
        writePrivate(path.join(configDir, "trace-sync.json"), syncConfig(workspace, this.deviceName(), choice?.enabled_at ?? undefined));
        if (!workspace) break;
        const app = pass === "app" ? this.appProfile() : null;
        if (pass === "app" && !app) continue;
        const result = await this.run(["trace", "sync"], { SKY_CONFIG_DIR: configDir, ...(app ? { CLAUDE_CONFIG_DIR: app.CLAUDE_CONFIG_DIR, CODEX_HOME: app.CODEX_HOME } : {}) }, this.timeoutMs);
        ran = true;
        const summary = summaryFrom(result.output);
        if (summary) for (const key of Object.keys(summary)) report[key] += summary[key];
        if (!result.ok) report.errors.push(...result.output.split("\n").filter((line) => /^\s{2}\S/.test(line) || /^error|failed|not logged in/i.test(line)).map((line) => line.trim()).slice(0, 5));
        if (!result.ok && !summary) report.failed += 1;
        report.workspace = workspace;
      }
      if (ran) this.lastRun = report;
      return report;
    })();
    this.onChange(this.snapshot());
    try { return await this.running; } finally { this.running = null; this.onChange(this.snapshot()); }
  }

  run(args, extraEnv, timeoutMs) {
    return new Promise((resolve) => {
      const child = this.fork(this.entry, args, { env: { ...process.env, ...this.environment(), ...extraEnv } });
      this.child = child;
      let output = "";
      const keep = (chunk) => { output = (output + chunk.toString()).slice(-KEEP_OUTPUT); };
      child.stdout?.on("data", keep);
      child.stderr?.on("data", keep);
      const timer = setTimeout(() => child.kill(), timeoutMs);
      let settled = false;
      const finish = (code) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (this.child === child) this.child = null;
        resolve({ ok: code === 0, output });
      };
      child.on("close", finish);
      child.on("error", () => finish(1));
    });
  }
}

module.exports = { TraceLibrarySync, disclosureFrom, summaryFrom, syncConfig };

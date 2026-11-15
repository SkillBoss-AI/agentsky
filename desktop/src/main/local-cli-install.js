"use strict";

/**
 * Installs missing local agent CLIs for connected model subscriptions, or Codex when none are connected.
 *
 * Each connected subscription names the CLI that serves it (Claude plan → Claude Code, ChatGPT plan → Codex); every
 * one of those this Mac does not have yet is installed, at the same time. A CLI already on this Mac, wherever it was
 * installed from, is left as it is. Without a connected subscription, Codex provides the AgentSky gateway path.
 * Each CLI comes from its maker's own release: Claude Code through
 * Anthropic's installer (`claude.ai/install.sh`, into `~/.local/bin`), Codex as the GitHub release binary for this
 * Mac's architecture, checked against the release's published sha256 before it is put in `~/.local/bin`. Nothing is
 * signed in here; subscription use still needs its own sign-in, while AgentSky gateway use does not.
 */

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { spawn } = require("node:child_process");
const { Readable, Transform } = require("node:stream");
const { pipeline } = require("node:stream/promises");

const { harnessForProvider, harnessName, LOCAL_HARNESSES, LOCAL_HARNESS_IDS, DEFAULT_LOCAL_HARNESS } = require("../shared/local-run.cjs");
const ENGINE_FOR_PROVIDER = Object.fromEntries(Object.entries(LOCAL_HARNESSES).map(([id, harness]) => [harness.provider, id]));
const CLAUDE_INSTALLER = "https://claude.ai/install.sh";
const CODEX_RELEASE = "https://api.github.com/repos/openai/codex/releases/latest";
const INSTALL_TIMEOUT_MS = 10 * 60 * 1000;
const SYSTEM_PATH = "/usr/bin:/bin:/usr/sbin:/sbin";

/** Missing subscription engines, or Codex for AgentSky gateway use when no subscriptions are connected. */
function enginesToInstall({ detected, providers }) {
  const connected = providers ?? [];
  const wanted = connected.length ? connected.map((provider) => harnessForProvider(provider)) : [DEFAULT_LOCAL_HARNESS];
  return [...new Set(wanted.filter((engine) => engine && !detected?.[engine]?.installed))];
}

function run(command, args, { env, signal, timeout = INSTALL_TIMEOUT_MS, spawnProcess = spawn } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawnProcess(command, args, { stdio: ["ignore", "pipe", "pipe"], env, detached: true });
    const stop = () => {
      try { process.kill(-child.pid, "SIGTERM"); }
      catch { try { child.kill("SIGTERM"); } catch {} }
    };
    signal?.addEventListener("abort", stop, { once: true });
    if (signal?.aborted) stop();
    let output = "";
    const keep = (chunk) => { output = (output + chunk).slice(-4000); };
    child.stdout?.on("data", keep);
    child.stderr?.on("data", keep);
    const timer = setTimeout(stop, timeout);
    const cleanup = () => { clearTimeout(timer); signal?.removeEventListener("abort", stop); };
    child.on("error", (error) => { cleanup(); reject(error); });
    child.on("close", (code) => {
      cleanup();
      if (code === 0) resolve(output);
      else reject(new Error(output.trim().split("\n").slice(-3).join("\n") || `${command} exited with ${code}`));
    });
  });
}

function executable(file) {
  try { fs.accessSync(file, fs.constants.X_OK); return true; } catch { return false; }
}

function assertCurrent(isCurrent) {
  if (!isCurrent()) throw Object.assign(new Error("Local agent preparation authorization changed."), { code: "required_action" });
}

function downloadSignal(signal, timeout) {
  return signal ? AbortSignal.any([signal, AbortSignal.timeout(timeout)]) : AbortSignal.timeout(timeout);
}

/** Download the official installer, then recheck admission before executing it. */
async function installClaudeCode({ home = os.homedir(), env = process.env, runCommand = run, fetchImpl = fetch, tmpRoot = os.tmpdir(), isCurrent = () => true, signal } = {}) {
  assertCurrent(isCurrent);
  const response = await fetchImpl(CLAUDE_INSTALLER, { signal: downloadSignal(signal, INSTALL_TIMEOUT_MS) });
  if (!response.ok) throw new Error(`Could not download the Claude Code installer (${response.status}).`);
  const script = await response.text();
  assertCurrent(isCurrent);
  const directory = fs.mkdtempSync(path.join(tmpRoot, "agentsky-claude-"));
  try {
    const installer = path.join(directory, "install.sh");
    fs.writeFileSync(installer, script, { mode: 0o600 });
    const installEnv = { ...env, HOME: home, PATH: `${path.join(home, ".local", "bin")}:${SYSTEM_PATH}` };
    assertCurrent(isCurrent);
    await runCommand("/bin/bash", [installer], { env: installEnv, signal });
    assertCurrent(isCurrent);
    const bin = path.join(home, ".local", "bin", "claude");
    if (!executable(bin)) throw new Error("The Claude Code installer finished without installing claude.");
    return bin;
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
}

function codexTarget(arch) {
  if (arch === "arm64") return "aarch64-apple-darwin";
  if (arch === "x64") return "x86_64-apple-darwin";
  throw new Error(`Codex has no macOS release for ${arch}.`);
}

/** Codex as its GitHub release binary, verified against the release's sha256 digest, into `~/.local/bin/codex`. */
async function installCodex({ home = os.homedir(), arch = process.arch, fetchImpl = fetch, runCommand = run, tmpRoot = os.tmpdir(), isCurrent = () => true, signal } = {}) {
  assertCurrent(isCurrent);
  const target = codexTarget(arch);
  const headers = { accept: "application/vnd.github+json", "user-agent": "AgentSky-Desktop" };
  const releaseResponse = await fetchImpl(CODEX_RELEASE, { headers, signal: downloadSignal(signal, 30_000) });
  if (!releaseResponse.ok) throw new Error(`Could not read the Codex release (${releaseResponse.status}).`);
  const release = await releaseResponse.json();
  assertCurrent(isCurrent);
  const asset = release?.assets?.find((entry) => entry?.name === `codex-${target}.tar.gz`);
  const digest = /^sha256:([0-9a-f]{64})$/.exec(asset?.digest ?? "")?.[1];
  if (!asset?.browser_download_url || !digest) throw new Error("The Codex release has no verifiable macOS download.");

  const dir = fs.mkdtempSync(path.join(tmpRoot, "agentsky-codex-"));
  try {
    const archive = path.join(dir, "codex.tar.gz");
    const download = await fetchImpl(asset.browser_download_url, { headers: { "user-agent": headers["user-agent"] }, signal: downloadSignal(signal, INSTALL_TIMEOUT_MS) });
    if (!download.ok || !download.body) throw new Error(`Could not download Codex (${download.status}).`);
    const hash = crypto.createHash("sha256");
    const tap = new Transform({ transform(chunk, _encoding, done) { hash.update(chunk); done(null, chunk); } });
    await pipeline(Readable.fromWeb(download.body), tap, fs.createWriteStream(archive));
    if (hash.digest("hex") !== digest) throw new Error("The Codex download did not match its published checksum.");
    assertCurrent(isCurrent);
    await runCommand("/usr/bin/tar", ["-xzf", archive, "-C", dir], { env: { PATH: SYSTEM_PATH }, signal });
    assertCurrent(isCurrent);
    const extracted = path.join(dir, `codex-${target}`);
    if (!fs.existsSync(extracted)) throw new Error("The Codex download did not contain the codex binary.");
    const binDir = path.join(home, ".local", "bin");
    fs.mkdirSync(binDir, { recursive: true });
    const bin = path.join(binDir, "codex");
    const staged = `${bin}.${process.pid}.tmp`;
    fs.copyFileSync(extracted, staged);
    fs.chmodSync(staged, 0o755);
    assertCurrent(isCurrent);
    fs.renameSync(staged, bin);
    return bin;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const INSTALLERS = { claude_code: installClaudeCode, codex: installCodex };

/**
 * `detect()` answers the local engines as `detectLocalEngines` does; `providers()` the connected subscription
 * providers. `onChange({ engine, name, status, message })` hears each engine start installing, finish or fail; `forget()`
 * drops cached binary lookups once something was installed. One check runs at a time; a later call joins it.
 */
class LocalCliInstaller {
  constructor({ detect, providers, onChange = () => {}, forget = () => {}, installers = INSTALLERS, platform = process.platform }) {
    this.detect = detect;
    this.providers = providers;
    this.onChange = onChange;
    this.forget = forget;
    this.installers = installers;
    this.platform = platform;
    this.pending = null;
    this.status = "idle";
    this.states = {};
  }

  snapshot() {
    return { status: this.status, engines: LOCAL_HARNESS_IDS.map(engine => ({ engine, name: harnessName(engine),
      ...(this.states[engine] ?? { status: "unknown", installed: null }) })) };
  }

  prepare(options = {}) {
    void this.ensure(options).catch(() => {});
    return this.snapshot();
  }

  ensure({ isCurrent = () => true } = {}) {
    assertCurrent(isCurrent);
    if (this.platform !== "darwin") return Promise.resolve({ installed: [], failed: [] });
    this.pending ??= this.check(isCurrent).finally(() => { this.pending = null; });
    return this.pending;
  }

  async check(isCurrent) {
    this.status = "checking";
    const controller = new AbortController();
    const watch = setInterval(() => { if (!isCurrent()) controller.abort(); }, 100);
    const signal = controller.signal;
    try {
      const detected = await this.detect();
      assertCurrent(isCurrent);
      for (const engine of LOCAL_HARNESS_IDS) this.states[engine] = {
        status: detected?.[engine]?.installed ? "installed" : "missing", installed: Boolean(detected?.[engine]?.installed),
      };
      const providers = LOCAL_HARNESS_IDS.every(engine => detected?.[engine]?.installed) ? [] : await this.providers();
      assertCurrent(isCurrent);
      const engines = enginesToInstall({ detected, providers });
      const results = await Promise.all(engines.map(async engine => {
        const name = harnessName(engine);
        assertCurrent(isCurrent);
        this.status = "installing";
        this.states[engine] = { status: "installing", installed: false };
        this.onChange({ engine, name, status: "installing" });
        try {
          await this.installers[engine]({ isCurrent, signal });
          assertCurrent(isCurrent);
          this.states[engine] = { status: "installed", installed: true };
          return { engine, name };
        } catch (error) {
          const message = String(error?.message ?? error).slice(-4000);
          this.states[engine] = isCurrent()
            ? { status: "failed", installed: null, message }
            : { status: "cancelled", installed: null };
          if (isCurrent()) this.onChange({ engine, name, status: "failed", message });
          return { engine, name, error: true };
        }
      }));
      assertCurrent(isCurrent);
      const installed = results.filter(result => !result.error);
      if (installed.length) this.forget();
      for (const { engine, name } of installed) this.onChange({ engine, name, status: "installed" });
      this.status = results.some(result => result.error) ? "failed" : "completed";
      return { installed: installed.map(result => result.engine), failed: results.filter(result => result.error).map(result => result.engine) };
    } catch (error) {
      this.status = isCurrent() ? "failed" : "cancelled";
      throw error;
    } finally { clearInterval(watch); }
  }

}

module.exports = { LocalCliInstaller, enginesToInstall, installClaudeCode, installCodex, ENGINE_FOR_PROVIDER };

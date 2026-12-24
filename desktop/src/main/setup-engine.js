"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const { LOCAL_HARNESS_IDS } = require("../shared/local-run.cjs");

const RUN_TIMEOUT_MS = 5 * 60 * 1000;
const STEPS = new Set(["skill", "logins", "import", "secrets"]);
/** Source agents `sky setup --agents` can import from: the local harnesses, plus the other agents it reads. */
const AGENTS = new Set([...LOCAL_HARNESS_IDS, "cursor", "grok", "hermes"]);
const PLANS = new Set(["claude", "chatgpt", "cursor"]);

/** Where the bundled `sky` command's entry is: beside the app's code, outside
 *  the archive in a packaged app so another process can run it. */
function engineEntry(appPath) {
  return path.join(appPath.replace(/app\.asar$/, "app.asar.unpacked"), "node_modules", "@xiaoyinqu", "sky", "dist", "index.js");
}

/** The arguments for one setup run. Only known steps and plan names pass; a
 *  secret is named by what the scan called it, never by its value, and a name
 *  that could be read as an option is refused. */
function setupArguments({ steps = [], plans = [], secrets = [], dryRun = false, keepInstructions = false, syncAs = null, agents }) {
  const args = ["setup"];
  for (const step of steps) {
    if (!STEPS.has(step)) throw new Error(`unknown setup step: ${step}`);
    args.push(step);
  }
  args.push("--json");
  if (dryRun) args.push("--dry-run");
  if (keepInstructions) args.push("--keep-instructions");
  if (agents !== undefined) {
    if (!Array.isArray(agents) || agents.length === 0 || agents.some((id) => !AGENTS.has(id))) throw new Error("Choose at least one supported source agent.");
    args.push("--agent", ...new Set(agents));
  }
  if (syncAs) args.push("--sync", String(syncAs));
  const chosenPlans = plans.filter((plan) => PLANS.has(plan));
  if (chosenPlans.length !== plans.length) throw new Error("unknown plan");
  if (chosenPlans.length) args.push("--plan", ...chosenPlans);
  const chosenSecrets = secrets.map(String).filter((name) => name.length > 0 && name.length <= 128 && !name.startsWith("-"));
  if (chosenSecrets.length !== secrets.length) throw new Error("invalid secret name");
  if (chosenSecrets.length) args.push("--secret", ...chosenSecrets);
  return args;
}

/** What a dry run found, as the setup screens show it: the agents on this
 *  Mac, what could be done about each plan, and what would be sent. */
function scanFrom(events) {
  const found = events.find((event) => event.type === "found") ?? {};
  return {
    agents: events.find((event) => event.type === "agents")?.agents ?? [],
    plans: events.filter((event) => event.type === "plan").map((event) => ({ provider: event.provider, outcome: event.outcome, detail: event.detail ?? null })),
    skills: found.skills ?? [],
    ignored: found.ignored ?? [],
    instructions: found.instructions ?? [],
    secrets: found.secrets ?? [],
  };
}

/** Runs a script as a Node.js child of this app through Electron's utility
 *  process, which needs no "run as Node" switch in the app's binary. The
 *  handle reads like a child process: `stdout`, `stderr`, `kill()`, and one
 *  `close` with the exit code (null after `kill()`) once the process has
 *  ended and both streams are drained. */
function forkUtility(entry, args, { env }) {
  const { utilityProcess } = require("electron");
  const child = utilityProcess.fork(entry, args, { env, stdio: "pipe", serviceName: "AgentSky setup" });
  const handle = new EventEmitter();
  handle.stdout = child.stdout;
  handle.stderr = child.stderr;
  let killed = false;
  handle.kill = () => {
    killed = true;
    return child.kill();
  };
  let open = 0;
  let exited = false;
  let exit = null;
  const settle = () => {
    if (exited && open === 0) handle.emit("close", exit);
  };
  for (const stream of [child.stdout, child.stderr]) {
    if (!stream) continue;
    open += 1;
    stream.once("end", () => { open -= 1; settle(); });
    stream.once("error", () => { open -= 1; settle(); });
  }
  child.once("exit", (code) => { exited = true; exit = killed ? null : code ?? 1; settle(); });
  child.once("error", (error) => handle.emit("error", error));
  return handle;
}

/**
 * Runs the bundled `sky setup` as its own process and hands back what it
 * reports, one event per line. The command does every read of the person's
 * agent folders and every upload; this class only starts it with the app's
 * own sign-in and a configuration directory of its own, so nothing it writes
 * lands in the person's own `sky` configuration.
 */
class SetupEngine {
  constructor({ entry, fork = forkUtility, exists = fs.existsSync, environment, timeoutMs = RUN_TIMEOUT_MS }) {
    this.entry = entry;
    this.fork = fork;
    this.exists = exists;
    this.environment = environment;
    this.timeoutMs = timeoutMs;
    this.active = null;
  }

  available() {
    return this.exists(this.entry);
  }

  /** One run at a time. Resolves with every event the run printed and whether it finished. */
  run(options, onEvent = () => {}) {
    if (this.active) return Promise.reject(Object.assign(new Error("Setup is already running."), { code: "busy" }));
    if (!this.available()) return Promise.reject(Object.assign(new Error("This copy of AgentSky cannot run setup."), { code: "unavailable" }));
    const args = setupArguments(options);
    return new Promise((resolve) => {
      const child = this.fork(this.entry, args, { env: { ...process.env, ...this.environment() } });
      this.active = child;
      const events = [];
      let pending = "";
      let diagnostics = "";
      const take = (line) => {
        if (!line.trim()) return;
        let event;
        try {
          event = JSON.parse(line);
        } catch {
          return;
        }
        if (!event || typeof event.type !== "string") return;
        events.push(event);
        onEvent(event);
      };
      child.stdout?.on("data", (chunk) => {
        pending += chunk.toString();
        const lines = pending.split("\n");
        pending = lines.pop();
        lines.forEach(take);
      });
      child.stderr?.on("data", (chunk) => {
        diagnostics = (diagnostics + chunk.toString()).slice(-2000);
      });
      const timer = setTimeout(() => child.kill(), this.timeoutMs);
      const finish = (code) => {
        clearTimeout(timer);
        if (this.active !== child) return;
        this.active = null;
        take(pending);
        const failure = events.find((event) => event.type === "error");
        resolve({
          ok: code === 0,
          events,
          ...(code === 0 ? {} : { error: { code: failure?.code ?? "failed", message: failure?.message ?? (diagnostics.trim().split("\n").pop() || "Setup stopped before it finished.") } }),
        });
      };
      child.on("close", finish);
      child.on("error", () => finish(1));
    });
  }

  cancel() {
    this.active?.kill();
  }
}

module.exports = { SetupEngine, engineEntry, forkUtility, scanFrom, setupArguments };

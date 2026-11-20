import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync, readdirSync, rmSync, existsSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import type { ComputeProvider, GuestExec, MachineStatus, ToolExecResult } from "../backend";
import { safeRelative, slug } from "../ids";

interface LocalMachine {
  state: "running" | "stopped";
  browser: Record<string, { url: string | null }>;
}

/**
 * A persistent directory per workspace machine. Stop keeps the files.
 * Commands run with the agent's display and namespace in the environment, and a
 * cgroup record is written beside the disk. Applying a real cgroup is best-effort:
 * the backend's concurrency cap is what always holds.
 */
export class LocalComputeProvider implements ComputeProvider {
  readonly id = "local";

  constructor(private readonly root: string, private readonly cgroupRoot = process.env.AGENTSKY_CGROUP_ROOT) {}

  async ensureRunning(machineKey: string): Promise<MachineStatus> {
    const machine = this.read(machineKey);
    machine.state = "running";
    this.write(machineKey, machine);
    mkdirSync(this.disk(machineKey), { recursive: true });
    return { machineKey, state: "running", persistent: true };
  }

  async stop(machineKey: string): Promise<MachineStatus> {
    if (!existsSync(this.metaPath(machineKey))) return { machineKey, state: "absent", persistent: true };
    const machine = this.read(machineKey);
    machine.state = "stopped";
    this.write(machineKey, machine);
    return { machineKey, state: "stopped", persistent: true };
  }

  async destroy(machineKey: string): Promise<void> {
    rmSync(this.dir(machineKey), { recursive: true, force: true });
  }

  async exec(machineKey: string, request: GuestExec): Promise<ToolExecResult> {
    this.requireRunning(machineKey);
    const cwdRel = safeRelative(request.cwd);
    const cwd = this.contained(machineKey, cwdRel);
    mkdirSync(cwd, { recursive: true });
    this.recordCgroup(machineKey, request);
    return runShell(cwd, request);
  }

  async writeFile(machineKey: string, relativePath: string, content: string): Promise<void> {
    this.requireRunning(machineKey);
    const file = this.contained(machineKey, safeRelative(relativePath));
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, content);
  }

  async readFile(machineKey: string, relativePath: string): Promise<string | null> {
    this.requireRunning(machineKey);
    const file = this.contained(machineKey, safeRelative(relativePath));
    if (!existsSync(file)) return null;
    return readFileSync(file, "utf8");
  }

  async listDir(machineKey: string, relativePath: string): Promise<string[]> {
    this.requireRunning(machineKey);
    const dir = this.contained(machineKey, relativePath ? safeRelative(relativePath) : ".");
    if (!existsSync(dir)) return [];
    return readdirSync(dir).sort();
  }

  async browser(machineKey: string, request: { agentId: string; display: string; profilePath: string; url?: string }): Promise<{ display: string; url: string | null }> {
    const machine = this.requireRunning(machineKey);
    const profile = this.contained(machineKey, safeRelative(request.profilePath));
    mkdirSync(profile, { recursive: true });
    const current = machine.browser[request.display] ?? { url: null };
    if (request.url) current.url = request.url;
    machine.browser[request.display] = current;
    writeFileSync(join(profile, "session.json"), JSON.stringify({ display: request.display, url: current.url, agentId: request.agentId }));
    this.write(machineKey, machine);
    return { display: request.display, url: current.url };
  }

  exportState(): unknown {
    return { root: this.root };
  }

  importState(): void {
    // The disk is the directory. Nothing else is loaded.
  }

  private recordCgroup(machineKey: string, request: GuestExec): void {
    const dir = join(this.dir(machineKey), "cgroup", request.namespace);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "cpu.weight"), String(request.cpuShares));
    writeFileSync(join(dir, "memory.max"), String(request.memoryMb * 1024 * 1024));
    if (!this.cgroupRoot) return;
    try {
      const system = join(this.cgroupRoot, request.namespace);
      mkdirSync(system, { recursive: true });
      writeFileSync(join(system, "memory.max"), String(request.memoryMb * 1024 * 1024));
      writeFileSync(join(system, "cpu.weight"), String(request.cpuShares));
    } catch {
      // The process cap in DedicatedVmBackend still applies when the host cgroup is not writable.
    }
  }

  private requireRunning(machineKey: string): LocalMachine {
    const machine = this.read(machineKey);
    if (machine.state !== "running") throw new Error("machine_stopped");
    return machine;
  }

  private read(machineKey: string): LocalMachine {
    const file = this.metaPath(machineKey);
    if (!existsSync(file)) return { state: "stopped", browser: {} };
    const parsed = JSON.parse(readFileSync(file, "utf8")) as LocalMachine;
    return { state: parsed.state === "running" ? "running" : "stopped", browser: parsed.browser ?? {} };
  }

  private write(machineKey: string, machine: LocalMachine): void {
    mkdirSync(this.dir(machineKey), { recursive: true });
    writeFileSync(this.metaPath(machineKey), JSON.stringify(machine));
  }

  private dir(machineKey: string): string {
    return join(this.root, slug(machineKey));
  }

  private disk(machineKey: string): string {
    return join(this.dir(machineKey), "disk");
  }

  private metaPath(machineKey: string): string {
    return join(this.dir(machineKey), "machine.json");
  }

  private contained(machineKey: string, relative: string): string {
    const root = this.disk(machineKey);
    const abs = resolve(root, relative);
    const prefix = root.endsWith(sep) ? root : root + sep;
    if (abs !== root && !abs.startsWith(prefix)) throw new Error("invalid_path");
    return abs;
  }
}

function runShell(cwd: string, request: GuestExec): Promise<ToolExecResult> {
  return new Promise((resolvePromise) => {
    const child = spawn("sh", ["-c", request.command], {
      cwd,
      env: {
        PATH: process.env.PATH ?? "/usr/bin:/bin",
        HOME: cwd,
        TMPDIR: process.env.TMPDIR,
        DISPLAY: request.display,
        AGENTSKY_NAMESPACE: request.namespace,
        AGENTSKY_AGENT: request.agentId,
        AGENTSKY_SESSION: request.sessionId,
        AGENTSKY_CPU_SHARES: String(request.cpuShares),
        AGENTSKY_MEMORY_MB: String(request.memoryMb),
      },
    });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    const cap = (chunk: Buffer, current: string) => (current + chunk.toString("utf8")).slice(-200_000);
    child.stdout.on("data", (chunk: Buffer) => { stdout = cap(chunk, stdout); });
    child.stderr.on("data", (chunk: Buffer) => { stderr = cap(chunk, stderr); });
    const timer = setTimeout(() => { timedOut = true; child.kill("SIGKILL"); }, request.timeoutMs);
    child.on("close", (code) => {
      clearTimeout(timer);
      resolvePromise({ exitCode: timedOut ? 124 : code ?? 1, stdout, stderr, timedOut });
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      resolvePromise({ exitCode: 127, stdout, stderr: `${stderr}${error.message}\n`, timedOut });
    });
  });
}

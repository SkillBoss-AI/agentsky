import type { ComputeProvider, GuestExec, MachineStatus, ToolExecResult } from "../backend";
import { safeRelative } from "../ids";
import { diskList, diskRead, diskRemoveTree, diskWrite, runVirtualCommand, type VirtualDisk } from "./virtual-disk";

interface MemoryMachine {
  state: "running" | "stopped";
  disk: VirtualDisk;
  browser: Record<string, { url: string | null }>;
}

/**
 * One shared machine per key, held in memory. Files survive stop/start.
 * The browser and Node tests use this when no local disk or GCP project is configured.
 */
export class MemoryComputeProvider implements ComputeProvider {
  readonly id = "memory";
  private machines = new Map<string, MemoryMachine>();

  async ensureRunning(machineKey: string): Promise<MachineStatus> {
    const machine = this.machine(machineKey);
    machine.state = "running";
    return { machineKey, state: "running", persistent: true };
  }

  async stop(machineKey: string): Promise<MachineStatus> {
    const machine = this.machines.get(machineKey);
    if (!machine) return { machineKey, state: "absent", persistent: true };
    machine.state = "stopped";
    return { machineKey, state: "stopped", persistent: true };
  }

  async destroy(machineKey: string): Promise<void> {
    this.machines.delete(machineKey);
  }

  async exec(machineKey: string, request: GuestExec): Promise<ToolExecResult> {
    const machine = this.requireRunning(machineKey);
    const cwd = safeRelative(request.cwd);
    const started = Date.now();
    const result = runVirtualCommand(machine.disk, cwd, request.command);
    const timedOut = Date.now() - started > request.timeoutMs;
    return { ...result, timedOut };
  }

  async writeFile(machineKey: string, relativePath: string, content: string): Promise<void> {
    const machine = this.requireRunning(machineKey);
    diskWrite(machine.disk, safeRelative(relativePath), content);
  }

  async readFile(machineKey: string, relativePath: string): Promise<string | null> {
    const machine = this.requireRunning(machineKey);
    return diskRead(machine.disk, safeRelative(relativePath));
  }

  async listDir(machineKey: string, relativePath: string): Promise<string[]> {
    const machine = this.requireRunning(machineKey);
    const dir = relativePath ? safeRelative(relativePath) : "";
    return diskList(machine.disk, dir);
  }

  async browser(machineKey: string, request: { agentId: string; display: string; profilePath: string; url?: string }): Promise<{ display: string; url: string | null }> {
    const machine = this.requireRunning(machineKey);
    const profile = safeRelative(request.profilePath);
    const current = machine.browser[request.display] ?? { url: null };
    if (request.url) {
      current.url = request.url;
      diskWrite(machine.disk, `${profile}/session.json`, JSON.stringify({ display: request.display, url: request.url, agentId: request.agentId }));
    }
    machine.browser[request.display] = current;
    return { display: request.display, url: current.url };
  }

  exportState(): unknown {
    return {
      machines: [...this.machines.entries()].map(([key, machine]) => ({
        key,
        state: machine.state,
        files: machine.disk.files,
        browser: machine.browser,
      })),
    };
  }

  importState(state: unknown): void {
    this.machines.clear();
    if (!state || typeof state !== "object") return;
    const rows = (state as { machines?: Array<{ key: string; state: "running" | "stopped"; files: Record<string, string>; browser: MemoryMachine["browser"] }> }).machines;
    if (!Array.isArray(rows)) return;
    for (const row of rows) {
      this.machines.set(row.key, { state: row.state === "stopped" ? "stopped" : "running", disk: { files: { ...row.files } }, browser: { ...row.browser } });
    }
  }

  private machine(machineKey: string): MemoryMachine {
    let machine = this.machines.get(machineKey);
    if (!machine) {
      machine = { state: "stopped", disk: { files: {} }, browser: {} };
      this.machines.set(machineKey, machine);
    }
    return machine;
  }

  private requireRunning(machineKey: string): MemoryMachine {
    const machine = this.machines.get(machineKey);
    if (!machine || machine.state !== "running") throw new Error("machine_stopped");
    return machine;
  }
}

export interface ToolExecResult {
  exitCode: number;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

export interface GuestExec {
  agentId: string;
  sessionId: string;
  namespace: string;
  display: string;
  /** Directory relative to the machine disk root. */
  cwd: string;
  command: string;
  timeoutMs: number;
  cpuShares: number;
  memoryMb: number;
}

export type MachinePhase = "absent" | "provisioning" | "running" | "stopped";

export interface MachineStatus {
  machineKey: string;
  state: MachinePhase;
  /** A dedicated machine keeps its disk across stop and start. */
  persistent: true;
}

/**
 * One computer the dedicated-VM backend can start, stop and run tools on.
 * The agent-facing backend does not depend on which class this is.
 */
export interface ComputeProvider {
  readonly id: string;
  ensureRunning(machineKey: string): Promise<MachineStatus>;
  stop(machineKey: string): Promise<MachineStatus>;
  destroy(machineKey: string): Promise<void>;
  exec(machineKey: string, request: GuestExec): Promise<ToolExecResult>;
  writeFile(machineKey: string, relativePath: string, content: string): Promise<void>;
  readFile(machineKey: string, relativePath: string): Promise<string | null>;
  listDir(machineKey: string, relativePath: string): Promise<string[]>;
  browser(machineKey: string, request: { agentId: string; display: string; profilePath: string; url?: string }): Promise<{ display: string; url: string | null }>;
  exportState(): unknown;
  importState(state: unknown): void;
}

export interface ExecutionBackend {
  readonly mode: "sandbox" | "dedicated-vm";
  exec(request: {
    workspaceId: string;
    agentId: string;
    sessionId: string;
    command: string;
    timeoutMs?: number;
  }): Promise<ToolExecResult>;
  writeFile(request: { workspaceId: string; agentId: string; sessionId: string; path: string; content: string }): Promise<void>;
  readFile(request: { workspaceId: string; agentId: string; sessionId: string; path: string }): Promise<string | null>;
  listFiles(request: { workspaceId: string; agentId: string; sessionId: string; path?: string }): Promise<string[]>;
  browser(request: { workspaceId: string; agentId: string; sessionId: string; url?: string }): Promise<{ display: string; url: string | null; profile: string }>;
  /** Sandbox deletes the session computer. Dedicated VM keeps the disk and only drops session scratch. */
  releaseSession(workspaceId: string, agentId: string, sessionId: string): Promise<void>;
  hibernate(workspaceId: string): Promise<void>;
  placement(workspaceId: string, agentId: string): Promise<{ machineKey: string; display: string; workspaceDir: string; namespace: string }>;
}

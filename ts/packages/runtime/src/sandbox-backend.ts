import type { ExecutionBackend, ToolExecResult } from "./backend";
import { safeRelative } from "./ids";
import { diskList, diskRead, diskRemoveTree, diskWrite, runVirtualCommand, type VirtualDisk } from "./providers/virtual-disk";

interface SandboxComputer {
  disk: VirtualDisk;
  browserUrl: string | null;
  display: string;
}

/**
 * Today's computer: a fresh workspace for one session. Nothing in it is kept after
 * `releaseSession`, and a later session of the same agent does not see it.
 * Stopping or "hibernating" is a no-op because there is no machine to resume.
 */
export class SandboxBackend implements ExecutionBackend {
  readonly mode = "sandbox" as const;
  private computers = new Map<string, SandboxComputer>();
  private displays = 0;

  async exec(request: { workspaceId: string; agentId: string; sessionId: string; command: string; timeoutMs?: number }): Promise<ToolExecResult> {
    const computer = this.computer(request);
    const result = runVirtualCommand(computer.disk, "workspace", request.command);
    return { ...result, timedOut: false };
  }

  async writeFile(request: { workspaceId: string; agentId: string; sessionId: string; path: string; content: string }): Promise<void> {
    const computer = this.computer(request);
    diskWrite(computer.disk, `workspace/${safeRelative(request.path)}`, request.content);
  }

  async readFile(request: { workspaceId: string; agentId: string; sessionId: string; path: string }): Promise<string | null> {
    const computer = this.computer(request);
    return diskRead(computer.disk, `workspace/${safeRelative(request.path)}`);
  }

  async listFiles(request: { workspaceId: string; agentId: string; sessionId: string; path?: string }): Promise<string[]> {
    const computer = this.computer(request);
    const dir = request.path ? `workspace/${safeRelative(request.path)}` : "workspace";
    return diskList(computer.disk, dir);
  }

  async browser(request: { workspaceId: string; agentId: string; sessionId: string; url?: string }): Promise<{ display: string; url: string | null; profile: string }> {
    const computer = this.computer(request);
    if (request.url) computer.browserUrl = request.url;
    return { display: computer.display, url: computer.browserUrl, profile: "ephemeral" };
  }

  async releaseSession(workspaceId: string, agentId: string, sessionId: string): Promise<void> {
    const key = this.key(workspaceId, agentId, sessionId);
    const computer = this.computers.get(key);
    if (computer) diskRemoveTree(computer.disk, "workspace");
    this.computers.delete(key);
  }

  async hibernate(): Promise<void> {
    // The sandbox has no machine to stop.
  }

  async placement(workspaceId: string, agentId: string): Promise<{ machineKey: string; display: string; workspaceDir: string; namespace: string }> {
    return { machineKey: "sandbox", display: ":0", workspaceDir: "workspace", namespace: `sandbox-${agentId}` };
  }

  private key(workspaceId: string, agentId: string, sessionId: string): string {
    return `${workspaceId}\n${agentId}\n${sessionId}`;
  }

  private computer(request: { workspaceId: string; agentId: string; sessionId: string }): SandboxComputer {
    const key = this.key(request.workspaceId, request.agentId, request.sessionId);
    let computer = this.computers.get(key);
    if (!computer) {
      this.displays += 1;
      computer = { disk: { files: {} }, browserUrl: null, display: `:${this.displays}` };
      this.computers.set(key, computer);
    }
    return computer;
  }
}

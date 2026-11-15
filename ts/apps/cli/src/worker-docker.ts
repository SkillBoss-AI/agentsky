import { closeSync, mkdirSync, openSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createHash, randomBytes } from "node:crypto";
import { parseWorkerLease, sameWorkerLeaseIdentity, type WorkerLease } from "@agent/spec/worker-lease";
import type { DockerRunner } from "./worker";
import { dockerCommand } from "./worker-docker-command";
import { connectWorkerVm, ensureWorkerVmImage, recoverWorkerVms, removeOperationContainers, workerRootLabel, type WorkerVm } from "./worker-vm";
import { writeWorkerJson } from "./worker-watchdog";
import { workerDeadlineProgram } from "./worker-vm-program";

export class WorkerProcessError extends Error {
  readonly cleanupConfirmed = true;
}

/** The target has no Docker socket. Its separate VM supervisor owns lease expiry. */
export class RealDockerRunner implements DockerRunner {
  readonly independentLease = true;
  private readonly supervisors = new Map<string, WorkerVm>();

  async recover(root: string): Promise<{ directory: string; lease: WorkerLease } | null> {
    const recovered = await recoverWorkerVms(root);
    if (!recovered) return null;
    this.supervisors.set(join(recovered.directory, "lease.json"), recovered.vm);
    return { directory: recovered.directory, lease: recovered.lease };
  }

  async renewLease(deadlineFile: string, lease: WorkerLease): Promise<void> {
    const supervisor = this.supervisors.get(deadlineFile);
    if (!supervisor) throw new Error("Worker supervisor is unavailable");
    const state = await supervisor.request("/renew", { lease });
    if (state.phase === "stopping" || state.phase === "stopped" || state.lease.expiresAt !== lease.expiresAt || !sameWorkerLeaseIdentity(state.lease, lease)) throw new Error("Worker lease was not accepted");
  }

  /** Resumes supervision of an execution that a previous worker process accepted. */
  async adopt(directory: string, signal: AbortSignal): Promise<void> {
    const leasePath = join(directory, "lease.json");
    const supervisor = this.supervisors.get(leasePath) ?? await connectWorkerVm(directory);
    this.supervisors.set(leasePath, supervisor);
    await this.supervise(supervisor, leasePath, signal, true, async () => {});
  }

  async run({ image, envFile, port, signal, deadlineFile, onReady }: Parameters<DockerRunner["run"]>[0]): Promise<void> {
    const directory = dirname(envFile), nonce = randomBytes(16).toString("hex"), name = `sky-worker-${nonce}`;
    const leasePath = deadlineFile ?? join(directory, "lease.json");
    const lease = deadlineFile ? parseWorkerLease(JSON.parse(readFileSync(deadlineFile, "utf8"))) : {
      runId: name, bindingId: name, podId: name, executorId: name, fence: 1, generation: 1, expiresAt: new Date(Date.now() + 30000).toISOString(),
    };
    writeWorkerJson(join(directory, "supervisor-config.json"), { nonce, name, token: randomBytes(32).toString("hex"), lease,
      uid: process.getuid?.() ?? 0, gid: process.getgid?.() ?? 0 });
    mkdirSync(join(directory, "deadline"), { recursive: true, mode: 0o755 });
    const supervisor = await connectWorkerVm(directory, await ensureWorkerVmImage());
    this.supervisors.set(leasePath, supervisor);
    await this.supervise(supervisor, leasePath, signal, !!deadlineFile, async () => {
      onReady?.();
      if (!/^sha256:[a-f0-9]{64}$/.test(image)) await dockerCommand(["pull", image], { signal });
      if (signal.aborted || (await supervisor.request("/status")).phase === "stopped") return false;
      await supervisor.request("/begin");
      // The target joins this holder's PID namespace and dies with it at the absolute deadline.
      await dockerCommand(["create", "--name", `${name}-deadline`, "--restart=no", "--label", `agentsky.worker.deadline=${nonce}`,
        "--label", workerRootLabel(dirname(directory)), "--network", "none", "--read-only", "--cap-drop", "ALL", "--security-opt", "no-new-privileges",
        "--mount", `type=bind,source=${join(directory, "deadline")},target=/deadline,readonly`,
        "--entrypoint", "node", await ensureWorkerVmImage(), "-e", workerDeadlineProgram()], { timeoutMs: 15000 });
      await dockerCommand(["start", `${name}-deadline`]);
      const cidFile = openSync(join(directory, "container.id"), "w", 0o600);
      try {
        const volume = deadlineFile ? `sky-worker-${createHash("sha256").update(lease.podId).digest("hex")}` : undefined;
        await dockerCommand(["create", "--name", name, "--restart=no", "--pid", `container:${name}-deadline`, "--label", `agentsky.worker.operation=${nonce}`,
          "--label", workerRootLabel(dirname(directory)),
          `--env-file=${envFile}`, "--publish", `127.0.0.1:${port}:8080`, ...(volume ? ["--mount", `type=volume,source=${volume},target=/data`] : []), image],
        { stdoutFile: cidFile, timeoutMs: 15000 });
      } finally { closeSync(cidFile); }
      const cid = readFileSync(join(directory, "container.id"), "utf8").trim();
      await supervisor.request("/created", { cid });
      if (signal.aborted) return true;
      await dockerCommand(["start", name]);
      await supervisor.request("/started");
      return true;
    });
  }

  /**
   * One loop for new and adopted executions. While the VM supervisor answers, it alone
   * decides expiry. If it is lost, this host process removes the target itself and only
   * reports a confirmed cleanup when Docker no longer lists any container of the operation.
   */
  private async supervise(supervisor: WorkerVm, leasePath: string, signal: AbortSignal, leased: boolean, launch: () => Promise<boolean | void>): Promise<void> {
    const abort = () => { void supervisor.stop().catch(() => {}); };
    signal.addEventListener("abort", abort, { once: true });
    let failure: unknown;
    let createIssued = false;
    try {
      const outcome = await launch().then(value => { createIssued = value !== false; return value; }, error => { createIssued = true; throw error; });
      if (outcome === false) createIssued = false;
      if (!signal.aborted) {
        let renewedAt = Date.now();
        for (;;) {
          const state = await supervisor.request("/status");
          if (state.phase === "stopped") break;
          if (signal.aborted) { await supervisor.stop(); break; }
          if (!leased && Date.now() - renewedAt >= 5000) {
            await supervisor.request("/renew", { lease: { ...state.lease, expiresAt: new Date(Date.now() + 30000).toISOString() } });
            renewedAt = Date.now();
          }
          await new Promise(resolve => setTimeout(resolve, 200));
        }
      }
    } catch (error) { failure = error; }
    finally {
      signal.removeEventListener("abort", abort);
      try {
        if (!createIssued) await supervisor.request("/not-created").catch(() => {});
        await supervisor.stop();
        await supervisor.remove();
      } catch (error) {
        // The VM supervisor is unreachable or cannot prove cleanup: remove the target here.
        await removeOperationContainers(supervisor.config.nonce);
        failure ??= error;
      }
      this.supervisors.delete(leasePath);
    }
    if (failure && !signal.aborted) throw new WorkerProcessError("Worker container process failed", { cause: failure });
  }
}

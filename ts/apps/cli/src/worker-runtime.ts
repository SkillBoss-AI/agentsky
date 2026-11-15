import { recordRetiredWorkerLease, retiredWorkerLease, writeWorkerJson } from "./worker-watchdog";
import { configPath } from "./config";
import { WorkerProcessError } from "./worker-docker";
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { canRenewWorkerLease, workerLeaseIdentityFollows, parseWorkerLease, sameWorkerLeaseIdentity, type WorkerLease } from "@agent/spec/worker-lease";
import type { DockerRunner } from "./worker";

function processAlive(pid: number): boolean {
  try { process.kill(pid, 0); return true; }
  catch (error) { return (error as NodeJS.ErrnoException).code === "EPERM"; }
}

export interface WorkerContainerSpec {
  sessionId: string;
  image: string;
  env: Record<string, string>;
  lease?: WorkerLease;
}

interface RunningContainer {
  spec: WorkerContainerSpec;
  fingerprint: string;
  controller: AbortController;
  completion: Promise<void>;
  directory: string;
  deadlineTimer?: ReturnType<typeof setTimeout>;
  stopping: boolean;
}

/** The execution survives a transport interruption only for its already accepted lease. */
export class WorkerRuntime {
  private current: RunningContainer | null = null;

  constructor(private readonly docker: DockerRunner, private readonly port: number, private readonly stateDirectory = join(dirname(configPath()), "worker-runtimes")) {}

  private locked = false;

  /**
   * Takes the state directory for this process and resumes any retained execution.
   * Capacity is only advertised after this returns.
   */
  async recover(): Promise<void> {
    this.lock();
    const recovered = await this.docker.recover?.(this.stateDirectory);
    if (!recovered) return;
    if (!this.docker.adopt) throw new Error("Worker runner cannot resume a retained execution");
    const metadata = JSON.parse(readFileSync(join(recovered.directory, "runtime.json"), "utf8")) as { sessionId: string; image: string; fingerprint: string };
    const lease = parseWorkerLease(recovered.lease);
    const running: RunningContainer = { spec: { sessionId: metadata.sessionId, image: metadata.image, env: {}, lease }, fingerprint: metadata.fingerprint,
      controller: new AbortController(), completion: Promise.resolve(), directory: recovered.directory, stopping: false };
    this.current = running;
    running.completion = this.docker.adopt(recovered.directory, running.controller.signal).then(() => this.finished(running), error => {
      if (error instanceof WorkerProcessError) this.finished(running);
      throw error;
    });
    void running.completion.catch(() => {});
    this.scheduleDeadline(running);
  }

  /** Releases the state directory; a later process may recover what remains in it. */
  release(): void {
    if (!this.locked) return;
    const path = join(this.stateDirectory, "worker.lock");
    try { if (JSON.parse(readFileSync(path, "utf8")).pid === process.pid) rmSync(path, { force: true }); } catch {}
    this.locked = false;
  }

  private lock(): void {
    if (this.locked) return;
    mkdirSync(this.stateDirectory, { recursive: true, mode: 0o700 });
    const path = join(this.stateDirectory, "worker.lock");
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        writeFileSync(path, JSON.stringify({ pid: process.pid }), { flag: "wx", mode: 0o600 });
        this.locked = true;
        return;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
        let owner = 0;
        try { owner = Number(JSON.parse(readFileSync(path, "utf8")).pid); } catch {}
        if (owner > 0 && owner !== process.pid && processAlive(owner)) throw new Error("Another sky worker owns this state directory");
        rmSync(path, { force: true });
      }
    }
    throw new Error("Worker state directory lock is contended");
  }

  /** The private state directory this runtime owns while it holds the worker lock. */
  get root(): string { return this.stateDirectory; }
  get lease(): WorkerLease | undefined { return this.current?.spec.lease; }
  get active(): boolean { return this.current !== null; }

  async start(spec: WorkerContainerSpec): Promise<void> {
    if (spec.lease) {
      spec = { ...spec, lease: parseWorkerLease(spec.lease) };
      const retired = retiredWorkerLease(this.stateDirectory, spec.lease!.podId);
      const newer = retired && workerLeaseIdentityFollows(retired, spec.lease!) && (spec.lease!.fence > retired.fence || spec.lease!.generation > retired.generation);
      if (Date.parse(spec.lease!.expiresAt) <= Date.now() || (retired && !newer)) throw new Error("Worker start lease is expired or retired");
    }
    const fingerprint = createHash("sha256").update(JSON.stringify([spec.sessionId, spec.image, Object.entries(spec.env).sort()])).digest("hex");
    if (this.current) {
      if (spec.lease && this.current.spec.lease && sameWorkerLeaseIdentity(spec.lease, this.current.spec.lease)
          && spec.lease.expiresAt === this.current.spec.lease.expiresAt && fingerprint === this.current.fingerprint && !this.current.stopping) return;
      if (spec.lease || this.current.spec.lease) throw new Error("Worker already owns another execution");
      await this.stop();
    }
    for (const [key, value] of Object.entries(spec.env)) {
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key) || typeof value !== "string" || value.includes("\0")) throw new Error("Invalid worker environment");
    }
    const directory = join(this.stateDirectory, `sky-worker-${randomBytes(12).toString("hex")}`);
    const envFile = join(directory, "pod.env");
    const running: RunningContainer = { spec, fingerprint, controller: new AbortController(), completion: Promise.resolve(), directory, stopping: false };
    try {
      mkdirSync(directory, { mode: 0o700, recursive: true });
      writeFileSync(envFile, Object.entries(spec.env).map(([key, value]) => `${key}=${value.replace(/\n/g, "\\n")}`).join("\n"), { mode: 0o600 });
      this.persistDeadline(running);
      writeWorkerJson(join(directory, "runtime.json"), { sessionId: spec.sessionId, image: spec.image, fingerprint });
    } catch (error) {
      rmSync(directory, { recursive: true, force: true });
      throw error;
    }
    this.current = running;
    let accepted!: () => void;
    const ready = new Promise<void>(resolve => { accepted = resolve; });
    const finished = () => this.finished(running);
    running.completion = Promise.resolve().then(() => running.controller.signal.aborted ? undefined : this.docker.run({
      image: spec.image, envFile, port: this.port, signal: running.controller.signal, onReady: accepted,
      ...(spec.lease ? { deadlineFile: join(directory, "lease.json") } : {}),
    })).then(finished, error => {
      if (error instanceof WorkerProcessError) finished();
      throw error;
    }).finally(() => {
      clearTimeout(running.deadlineTimer);
      rmSync(envFile, { force: true });
    });
    void running.completion.catch(() => {});
    this.scheduleDeadline(running);
    await Promise.race([ready, running.completion.then(() => { throw new Error("Worker ended before accepting its container"); })]);
  }

  async renew(value: WorkerLease): Promise<void> {
    const next = parseWorkerLease(value), running = this.current;
    if (!running?.spec.lease || running.stopping || !canRenewWorkerLease(running.spec.lease, next)) throw new Error("Worker lease cannot be renewed");
    try {
      if (this.docker.renewLease) await this.docker.renewLease(join(running.directory, "lease.json"), next);
      else throw new Error("Worker runner cannot enforce execution leases");
    } catch (error) { void this.stop(running.spec.lease).catch(() => {}); throw error; }
    if (this.current !== running || running.stopping || Date.parse(next.expiresAt) <= Date.now()) throw new Error("Runtime ended before renewal acknowledgement");
    running.spec = { ...running.spec, lease: next };
    this.scheduleDeadline(running);
  }

  async stop(expected?: WorkerLease): Promise<void> {
    const running = this.current;
    if (!running) return;
    if ((expected && !running.spec.lease) || (running.spec.lease && (!expected || !sameWorkerLeaseIdentity(running.spec.lease, expected)))) throw new Error("Worker stop targets another execution");
    running.stopping = true;
    clearTimeout(running.deadlineTimer);
    running.controller.abort();
    try { await running.completion; } catch (error) { if (!(error instanceof WorkerProcessError)) throw error; }
  }

  async shutdown(): Promise<void> { await this.stop(this.current?.spec.lease); }

  async disconnected(): Promise<void> {
    if (!this.current?.spec.lease) await this.stop();
  }

  async completed(): Promise<void> { await this.current?.completion; }

  accepts(lease?: WorkerLease): boolean {
    if (!this.current) return false;
    if (!this.current.spec.lease) return lease === undefined;
    return !this.current.stopping && !!lease && sameWorkerLeaseIdentity(this.current.spec.lease, lease)
      && Date.parse(this.current.spec.lease.expiresAt) > Date.now();
  }

  private finished(running: RunningContainer): void {
    if (running.spec.lease) recordRetiredWorkerLease(this.stateDirectory, running.spec.lease);
    if (this.current === running) this.current = null;
    rmSync(running.directory, { recursive: true, force: true });
  }

  private persistDeadline(running: RunningContainer): void {
    if (running.spec.lease) writeWorkerJson(join(running.directory, "lease.json"), running.spec.lease);
  }

  private scheduleDeadline(running: RunningContainer): void {
    clearTimeout(running.deadlineTimer);
    if (!running.spec.lease || this.docker.independentLease) return;
    const expiresAt = running.spec.lease.expiresAt;
    running.deadlineTimer = setTimeout(() => {
      if (this.current !== running || running.spec.lease?.expiresAt !== expiresAt) return;
      if (Date.parse(expiresAt) > Date.now()) { this.scheduleDeadline(running); return; }
      void this.stop(running.spec.lease).catch(error => console.error("[sky worker] expired runtime cleanup remains unconfirmed", error));
    }, Math.min(2_147_483_647, Math.max(0, Date.parse(expiresAt) - Date.now())));
  }
}

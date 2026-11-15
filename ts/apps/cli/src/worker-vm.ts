import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { parseWorkerLease, type WorkerLease } from "@agent/spec/worker-lease";
import { dockerCommand, removeContainers } from "./worker-docker-command";
import { workerVmProgram } from "./worker-vm-program";
import { recordRetiredWorkerLease } from "./worker-watchdog";

export interface WorkerVmConfiguration {
  nonce: string;
  name: string;
  token: string;
  lease: WorkerLease;
  uid: number;
  gid: number;
}
export interface WorkerVmState {
  nonce: string;
  name: string;
  phase: "pending" | "creating" | "prepared" | "running" | "stopping" | "stopped";
  lease: WorkerLease;
  cid?: string;
  stoppedAt?: string;
}
const BASE_IMAGE = "node:22.22.0-alpine";

/** Every container this worker creates carries the identity of its private state root. */
export function workerRootLabel(root: string): string {
  return `agentsky.worker.root=${createHash("sha256").update(root).digest("hex").slice(0, 32)}`;
}

async function labelledContainers(label: string): Promise<string[]> {
  const output = await dockerCommand(["ps", "--all", "--quiet", "--no-trunc", "--filter", `label=${label}`]);
  return output.split("\n").map(line => line.trim()).filter(Boolean);
}

/** Removes every container of one operation and proves Docker no longer has any of them. */
export async function removeOperationContainers(nonce: string): Promise<void> {
  for (const label of [`agentsky.worker.operation=${nonce}`, `agentsky.worker.deadline=${nonce}`, `agentsky.worker.supervisor=${nonce}`]) {
    const ids = await labelledContainers(label);
    await removeContainers(ids);
    if ((await labelledContainers(label)).length) throw new Error("Docker still owns a worker container");
  }
}

export async function ensureWorkerVmImage(): Promise<string> {
  const program = workerVmProgram();
  const hash = createHash("sha256").update(BASE_IMAGE + program).digest("hex");
  const image = `agentsky-worker-watchdog:${hash}`;
  try { await dockerCommand(["image", "inspect", image]); return image; } catch {}
  const directory = mkdtempSync(join(tmpdir(), "sky-watchdog-build-"));
  try {
    writeFileSync(join(directory, "watchdog.cjs"), program);
    writeFileSync(join(directory, "Dockerfile"), `FROM ${BASE_IMAGE}\nCOPY watchdog.cjs /watchdog.cjs\nENTRYPOINT ["node", "/watchdog.cjs"]\n`);
    await dockerCommand(["build", "--tag", image, directory]);
    return image;
  } finally { rmSync(directory, { recursive: true, force: true }); }
}

export class WorkerVm {
  constructor(readonly directory: string, readonly config: WorkerVmConfiguration, private readonly port: number) {}

  async request(action: string, body: unknown = {}): Promise<WorkerVmState> {
    const until = Date.now() + 5000;
    let response: Response;
    for (;;) {
      try {
        response = await fetch(`http://127.0.0.1:${this.port}${action}`, {
          method: "POST", headers: { authorization: `Bearer ${this.config.token}`, "content-type": "application/json" },
          body: JSON.stringify(body), signal: AbortSignal.timeout(1000),
        });
        break;
      } catch (error) {
        if (Date.now() >= until) throw error;
        await new Promise(resolve => setTimeout(resolve, 100));
      }
    }
    if (!response.ok) throw new Error("VM watchdog did not confirm the requested operation");
    const state = await response.json() as WorkerVmState;
    if (state.nonce !== this.config.nonce || state.name !== this.config.name) throw new Error("VM watchdog identity changed");
    parseWorkerLease(state.lease);
    return state;
  }

  async stop(): Promise<WorkerVmState> {
    let state = await this.request("/status");
    const until = Date.now() + 15000;
    while (state.phase !== "stopped") {
      state = await this.request("/stop", { lease: state.lease });
      if (state.phase === "stopped") break;
      if (Date.now() >= until) throw new Error("VM watchdog retains an unconfirmed Docker operation");
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    return state;
  }

  async remove(): Promise<void> {
    const state = await this.request("/status");
    if (state.phase !== "stopped" || !state.stoppedAt) throw new Error("Cannot remove an active VM watchdog");
    recordRetiredWorkerLease(dirname(this.directory), state.lease);
    await removeContainers([`${this.config.name}-watchdog`]);
  }
}

export async function connectWorkerVm(directory: string, image?: string): Promise<WorkerVm> {
  const config = JSON.parse(readFileSync(join(directory, "supervisor-config.json"), "utf8")) as WorkerVmConfiguration;
  if (!/^[a-f0-9]{32}$/.test(config.nonce) || config.name !== `sky-worker-${config.nonce}` || !/^[a-f0-9]{64}$/.test(config.token)) throw new Error("Invalid worker VM identity");
  const name = `${config.name}-watchdog`;
  try { await dockerCommand(["inspect", name]); }
  catch {
    // Docker names are unique, so no previous writer of this journal can still exist.
    rmSync(join(directory, "writer.lock"), { force: true });
    await dockerCommand(["create", "--name", name, "--restart=always", "--label", `agentsky.worker.supervisor=${config.nonce}`,
      "--label", workerRootLabel(dirname(directory)),
      "--mount", "type=bind,source=/var/run/docker.sock,target=/var/run/docker.sock",
      "--mount", `type=bind,source=${directory},target=/state`, "--publish", "127.0.0.1::8787", image ?? await ensureWorkerVmImage()]);
  }
  await dockerCommand(["start", name]);
  const raw = await dockerCommand(["inspect", "--format", '{{(index (index .NetworkSettings.Ports "8787/tcp") 0).HostPort}}', name]);
  const port = Number(raw);
  if (!Number.isSafeInteger(port) || port < 1 || port > 65535) throw new Error("VM watchdog has no loopback control port");
  const vm = new WorkerVm(directory, config, port);
  const until = Date.now() + 10000;
  for (;;) {
    try { await vm.request("/status"); return vm; }
    catch (error) {
      if (Date.now() >= until) throw error;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
  }
}

export interface RecoveredWorkerVm {
  directory: string;
  lease: WorkerLease;
  vm: WorkerVm;
}

/**
 * Before the worker advertises capacity, every retained execution is either adopted
 * (still leased, at most one) or stopped with proof, and no unknown container of this
 * state root remains in Docker.
 */
export async function recoverWorkerVms(root: string): Promise<RecoveredWorkerVm | null> {
  const image = await ensureWorkerVmImage();
  let adopted: RecoveredWorkerVm | null = null;
  const known = new Set<string>();
  if (existsSync(root)) for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const directory = join(root, entry.name);
    if (!existsSync(join(directory, "supervisor-config.json"))) continue;
    const vm = await connectWorkerVm(directory, image);
    const state = await vm.request("/status");
    if (state.phase !== "stopped" && Date.parse(state.lease.expiresAt) > Date.now() && !adopted) {
      adopted = { directory, lease: parseWorkerLease(state.lease), vm };
      known.add(vm.config.nonce);
      continue;
    }
    await vm.stop(); await vm.remove();
    await removeOperationContainers(vm.config.nonce);
    rmSync(directory, { recursive: true, force: true });
  }
  for (const id of await labelledContainers(workerRootLabel(root))) {
    const [detail] = JSON.parse(await dockerCommand(["inspect", id])) as Array<{ Config?: { Labels?: Record<string, string> } }>;
    const labels = detail?.Config?.Labels ?? {};
    const nonce = labels["agentsky.worker.operation"] ?? labels["agentsky.worker.deadline"] ?? labels["agentsky.worker.supervisor"];
    if (nonce && known.has(nonce)) continue;
    await removeContainers([id]);
  }
  const remaining = await labelledContainers(workerRootLabel(root));
  for (const id of remaining) {
    const [detail] = JSON.parse(await dockerCommand(["inspect", id])) as Array<{ Config?: { Labels?: Record<string, string> } }>;
    const labels = detail?.Config?.Labels ?? {};
    if (!known.has(labels["agentsky.worker.operation"] ?? labels["agentsky.worker.deadline"] ?? labels["agentsky.worker.supervisor"] ?? "")) throw new Error("An unknown worker container still occupies this machine");
  }
  return adopted;
}

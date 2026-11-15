import { afterEach, beforeAll, expect, test } from "vitest";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { RealDockerRunner } from "./worker-docker";
import { dockerCommand } from "./worker-docker-command";
import { connectWorkerVm, ensureWorkerVmImage, workerRootLabel } from "./worker-vm";
import { writeWorkerJson } from "./worker-watchdog";

const enabled = process.env.WORKER_DOCKER_TEST === "1";
const roots: string[] = [];
let image: string;
beforeAll(async () => {
  if (!enabled) return;
  // CI must fail if the real daemon is unavailable.
  await dockerCommand(["info"], { timeoutMs: 15000 });
  await ensureWorkerVmImage();
  const context = mkdtempSync(join(tmpdir(), "worker-fixture-build-"));
  try {
    writeFileSync(join(context, "Dockerfile"), 'FROM node:22.22.0-alpine\nCMD ["node", "-e", "require(\'http\').createServer((q,s)=>s.end(\'ready\')).listen(8080)"]\n');
    const tag = `agentsky-worker-fixture:${Date.now()}`;
    await dockerCommand(["build", "--tag", tag, context]);
    image = await dockerCommand(["image", "inspect", "--format", "{{.Id}}", tag]);
  } finally { rmSync(context, { recursive: true, force: true }); }
}, 180000);
afterEach(async () => {
  for (const root of roots.splice(0)) {
    const config = join(root, "runtime", "supervisor-config.json");
    if (existsSync(config)) {
      const value = JSON.parse(readFileSync(config, "utf8"));
      await dockerCommand(["rm", "--force", value.name, `${value.name}-watchdog`]).catch(() => {});
    }
    const ids = (await dockerCommand(["ps", "--all", "--quiet", "--filter", `label=${workerRootLabel(root)}`]).catch(() => "")).split("\n").filter(Boolean);
    if (ids.length) await dockerCommand(["rm", "--force", ...ids]).catch(() => {});
    rmSync(root, { recursive: true, force: true });
  }
});
async function fixture(durationMs: number) {
  const root = mkdtempSync(join(tmpdir(), "worker-real-docker-")); roots.push(root);
  const directory = join(root, "runtime"); mkdirSync(directory, { mode: 0o700 });
  const envFile = join(directory, "pod.env"), deadlineFile = join(directory, "lease.json");
  writeFileSync(envFile, "FIXTURE=1", { mode: 0o600 });
  const lease = { runId: "run", bindingId: "binding", podId: `pod-${Date.now()}`, executorId: "executor", fence: 1, generation: 1, expiresAt: new Date(Date.now() + durationMs).toISOString() };
  writeWorkerJson(deadlineFile, lease);
  const socket = createServer();
  await new Promise<void>(resolve => socket.listen(0, "127.0.0.1", resolve));
  const port = (socket.address() as { port: number }).port;
  await new Promise<void>(resolve => socket.close(() => resolve()));
  return { root, directory, envFile, deadlineFile, lease, port };
}
async function running(directory: string) {
  const until = Date.now() + 15000;
  for (;;) {
    if (existsSync(join(directory, "supervisor-state.json"))) {
      const state = JSON.parse(readFileSync(join(directory, "supervisor-state.json"), "utf8"));
      if (state.phase === "running") return state;
    }
    if (Date.now() >= until) throw new Error("Real target did not become running");
    await new Promise(resolve => setTimeout(resolve, 100));
  }
}

test.skipIf(!enabled)("real Docker expires the target with an independent VM supervisor", async () => {
  const f = await fixture(12000);
  const runner = new RealDockerRunner();
  const completion = runner.run({ image, envFile: f.envFile, port: f.port, signal: new AbortController().signal, deadlineFile: f.deadlineFile });
  void completion.catch(() => {});
  const state = await running(f.directory);
  const [target] = JSON.parse(await dockerCommand(["inspect", state.cid]));
  expect(target.HostConfig.RestartPolicy.Name).toBe("no");
  expect(target.Mounts.some((mount: { Destination: string }) => mount.Destination === "/var/run/docker.sock")).toBe(false);
  const [supervisor] = JSON.parse(await dockerCommand(["inspect", `${state.name}-watchdog`]));
  expect(supervisor.HostConfig.RestartPolicy.Name).toBe("always");
  const [holder] = JSON.parse(await dockerCommand(["inspect", `${state.name}-deadline`]));
  expect(target.HostConfig.PidMode).toMatch(new RegExp(`^container:(${holder.Id}|${state.name}-deadline)$`));
  expect(holder.Mounts.some((mount: { Destination: string }) => mount.Destination === "/var/run/docker.sock")).toBe(false);
  expect(holder.HostConfig.RestartPolicy.Name).toBe("no");
  await completion;
  await expect(dockerCommand(["inspect", state.cid])).rejects.toThrow();
}, 30000);

test.skipIf(!enabled)("real Docker stops work after every host CLI process is killed", async () => {
  const f = await fixture(12000);
  const module = join(dirname(fileURLToPath(import.meta.url)), "worker-docker.ts");
  const options = { image, envFile: f.envFile, port: f.port, deadlineFile: f.deadlineFile };
  const source = `import { RealDockerRunner } from ${JSON.stringify(module)}; await new RealDockerRunner().run({...${JSON.stringify(options)},signal:new AbortController().signal});`;
  const child = spawn(process.execPath, ["--import", "tsx", "--input-type=module", "-e", source], { stdio: "ignore" });
  try {
    const state = await running(f.directory);
    child.kill("SIGKILL");
    const vm = await connectWorkerVm(f.directory);
    await new Promise(resolve => setTimeout(resolve, Math.max(0, Date.parse(f.lease.expiresAt) - Date.now()) + 1000));
    expect((await vm.request("/status")).phase).toBe("stopped");
    await expect(dockerCommand(["inspect", state.cid])).rejects.toThrow();
  } finally { child.kill("SIGKILL"); }
}, 30000);

test.skipIf(!enabled)("real supervisor restart preserves lease fencing and rejects a wrong CID", async () => {
  const f = await fixture(20000);
  const runner = new RealDockerRunner(), stop = new AbortController();
  const completion = runner.run({ image, envFile: f.envFile, port: f.port, signal: stop.signal, deadlineFile: f.deadlineFile });
  void completion.catch(() => {});
  const state = await running(f.directory);
  await dockerCommand(["restart", `${state.name}-watchdog`]);
  const vm = await connectWorkerVm(f.directory);
  await expect(vm.request("/created", { cid: "f".repeat(64) })).rejects.toThrow();
  await expect(vm.request("/renew", { lease: { ...f.lease, fence: 0 } })).rejects.toThrow();
  const next = { ...f.lease, expiresAt: new Date(Date.now() + 22000).toISOString() };
  expect((await vm.request("/renew", { lease: next })).lease.expiresAt).toBe(next.expiresAt);
  stop.abort(); await completion;
}, 45000);

/** Crashes the watchdog's process from the host, so Docker applies its restart policy. */
async function crashSupervisor(name: string): Promise<void> {
  const pid = Number(await dockerCommand(["inspect", "--format", "{{.State.Pid}}", `${name}-watchdog`]));
  expect(pid).toBeGreaterThan(1);
  await new Promise<void>((resolve, reject) => {
    const child = spawn("sudo", ["-n", "kill", "-9", String(pid)], { stdio: "inherit" });
    child.once("error", reject);
    child.once("exit", code => code === 0 ? resolve() : reject(new Error(`kill exited ${code}`)));
  });
  const until = Date.now() + 15000;
  for (;;) {
    const [detail] = JSON.parse(await dockerCommand(["inspect", `${name}-watchdog`]));
    if (detail.RestartCount >= 1 && detail.State.Running && detail.State.Pid !== pid) return;
    if (Date.now() >= until) throw new Error("Docker did not restart the crashed watchdog");
    await new Promise(resolve => setTimeout(resolve, 100));
  }
}

test.skipIf(!enabled)("real Docker expires work when the host CLI is killed and the watchdog crashes", async () => {
  const f = await fixture(12000);
  const module = join(dirname(fileURLToPath(import.meta.url)), "worker-docker.ts");
  const options = { image, envFile: f.envFile, port: f.port, deadlineFile: f.deadlineFile };
  const source = `import { RealDockerRunner } from ${JSON.stringify(module)}; await new RealDockerRunner().run({...${JSON.stringify(options)},signal:new AbortController().signal});`;
  const child = spawn(process.execPath, ["--import", "tsx", "--input-type=module", "-e", source], { stdio: "ignore" });
  try {
    const state = await running(f.directory);
    child.kill("SIGKILL");
    await crashSupervisor(state.name);
    // Docker restarts the watchdog; it reloads the fsync'd journal and still owns the deadline.
    const vm = await connectWorkerVm(f.directory);
    const [target] = JSON.parse(await dockerCommand(["inspect", state.cid]));
    expect(target.State.Running).toBe(true);
    await new Promise(resolve => setTimeout(resolve, Math.max(0, Date.parse(f.lease.expiresAt) - Date.now()) + 1500));
    expect((await vm.request("/status")).phase).toBe("stopped");
    await expect(dockerCommand(["inspect", state.cid])).rejects.toThrow();
  } finally { child.kill("SIGKILL"); }
}, 45000);

test.skipIf(!enabled)("real Docker refuses a renewal that arrives after the deadline and removes the target", async () => {
  const f = await fixture(4000);
  const runner = new RealDockerRunner();
  const completion = runner.run({ image, envFile: f.envFile, port: f.port, signal: new AbortController().signal, deadlineFile: f.deadlineFile });
  void completion.catch(() => {});
  const state = await running(f.directory);
  const vm = await connectWorkerVm(f.directory);
  await new Promise(resolve => setTimeout(resolve, Math.max(0, Date.parse(f.lease.expiresAt) - Date.now()) + 500));
  await expect(runner.renewLease(f.deadlineFile, { ...f.lease, expiresAt: new Date(Date.now() + 30000).toISOString() })).rejects.toThrow();
  await expect(vm.request("/renew", { lease: { ...f.lease, expiresAt: new Date(Date.now() + 30000).toISOString() } })).rejects.toThrow();
  await completion;
  await expect(dockerCommand(["inspect", state.cid])).rejects.toThrow();
}, 30000);

test.skipIf(!enabled)("real Docker removes the target itself when its watchdog is lost", async () => {
  const f = await fixture(60000);
  const runner = new RealDockerRunner();
  const completion = runner.run({ image, envFile: f.envFile, port: f.port, signal: new AbortController().signal, deadlineFile: f.deadlineFile });
  const outcome = completion.then(() => "resolved", (error: Error) => error.constructor.name);
  const state = await running(f.directory);
  // A manual removal is never restarted by Docker: the watchdog is gone for good.
  await dockerCommand(["rm", "--force", `${state.name}-watchdog`]);
  expect(await outcome).toBe("WorkerProcessError");
  await expect(dockerCommand(["inspect", state.cid])).rejects.toThrow();
}, 45000);

test.skipIf(!enabled)("real Docker recovery adopts one leased execution and removes unknown containers first", async () => {
  const f = await fixture(30000);
  const module = join(dirname(fileURLToPath(import.meta.url)), "worker-docker.ts");
  const options = { image, envFile: f.envFile, port: f.port, deadlineFile: f.deadlineFile };
  const source = `import { RealDockerRunner } from ${JSON.stringify(module)}; await new RealDockerRunner().run({...${JSON.stringify(options)},signal:new AbortController().signal});`;
  const child = spawn(process.execPath, ["--import", "tsx", "--input-type=module", "-e", source], { stdio: "ignore" });
  try {
    const state = await running(f.directory);
    child.kill("SIGKILL");
    const decoy = await dockerCommand(["create", "--label", workerRootLabel(f.root), "--label", `agentsky.worker.operation=${"0".repeat(32)}`, image]);
    const runner = new RealDockerRunner();
    const recovered = await runner.recover(f.root);
    expect(recovered).toMatchObject({ directory: f.directory, lease: { podId: f.lease.podId } });
    await expect(dockerCommand(["inspect", decoy])).rejects.toThrow();
    const [target] = JSON.parse(await dockerCommand(["inspect", state.cid]));
    expect(target.State.Running).toBe(true);
    const stop = new AbortController();
    const adopted = runner.adopt(f.directory, stop.signal);
    stop.abort(); await adopted;
    await expect(dockerCommand(["inspect", state.cid])).rejects.toThrow();
  } finally { child.kill("SIGKILL"); }
}, 45000);

test.skipIf(!enabled)("real Docker stops the target at its absolute deadline when the watchdog is removed and no CLI restarts", async () => {
  const f = await fixture(15000);
  const module = join(dirname(fileURLToPath(import.meta.url)), "worker-docker.ts");
  const options = { image, envFile: f.envFile, port: f.port, deadlineFile: f.deadlineFile };
  const source = `import { RealDockerRunner } from ${JSON.stringify(module)}; await new RealDockerRunner().run({...${JSON.stringify(options)},signal:new AbortController().signal});`;
  const child = spawn(process.execPath, ["--import", "tsx", "--input-type=module", "-e", source], { stdio: "ignore" });
  try {
    const state = await running(f.directory);
    // Every enforcer outside the VM is gone: the CLI is killed and never restarts, and the
    // watchdog is removed for good (Docker never restarts a removed container).
    child.kill("SIGKILL");
    await new Promise(resolve => child.once("exit", resolve));
    await dockerCommand(["rm", "--force", `${state.name}-watchdog`]);
    await expect(dockerCommand(["inspect", `${state.name}-watchdog`])).rejects.toThrow();
    const runningNow = async () => JSON.parse(await dockerCommand(["inspect", state.cid]))[0].State.Running as boolean;
    expect(await runningNow()).toBe(true);
    // Still running shortly before the deadline: the stop below comes from the deadline, not the removal.
    await new Promise(resolve => setTimeout(resolve, Math.max(0, Date.parse(f.lease.expiresAt) - Date.now() - 2000)));
    expect(await runningNow()).toBe(true);
    const deadline = Date.parse(f.lease.expiresAt);
    for (;;) {
      if (!(await runningNow())) break;
      if (Date.now() > deadline + 5000) throw new Error("Target outlived its absolute deadline");
      await new Promise(resolve => setTimeout(resolve, 200));
    }
    expect(Date.now()).toBeGreaterThanOrEqual(deadline - 250);
    const [holder] = JSON.parse(await dockerCommand(["inspect", `${state.name}-deadline`]));
    expect(holder.State.Running).toBe(false);
  } finally { child.kill("SIGKILL"); }
}, 60000);

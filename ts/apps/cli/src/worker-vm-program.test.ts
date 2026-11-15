import { afterEach, expect, test, vi } from "vitest";

// Each case spawns real Node processes; give them room on a loaded machine.
vi.setConfig({ testTimeout: 30000 });
import { spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { workerVmProgram } from "./worker-vm-program";
import { writeWorkerJson } from "./worker-watchdog";

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0).reverse()) await cleanup(); });
// Test-only lease lengths: each journal commit fsyncs, which is slow on a loaded machine,
// so the lease must outlast the owner's own creation steps. Expiry is still asserted.
async function fixture(duration = 20000) {
  const directory = mkdtempSync(join(tmpdir(), "vm-owner-test-"));
  const nonce = "ab".repeat(16), name = `sky-worker-${nonce}`, token = "cd".repeat(32), id = "ef".repeat(32);
  const containers = new Map<string, { Id: string; Name: string; Config: { Labels: Record<string, string> }; State: { Running: boolean } }>();
  const engine = createServer((request, response) => {
    const path = new URL(request.url!, "http://engine").pathname;
    response.setHeader("content-type", "application/json");
    if (path === "/containers/json") return response.end(JSON.stringify([...containers.values()].map(value => ({ Id: value.Id }))));
    const match = /^\/containers\/([a-f0-9]+)(?:\/json)?$/.exec(path);
    const found = match ? containers.get(match[1]) : undefined;
    if (!found) { response.writeHead(404).end(); return; }
    if (request.method === "DELETE") { containers.delete(found.Id); response.writeHead(204).end(); return; }
    response.end(JSON.stringify(found));
  });
  const socket = join(directory, "engine.sock");
  await new Promise<void>(resolve => engine.listen(socket, resolve));
  const reserve = createServer();
  await new Promise<void>(resolve => reserve.listen(0, "127.0.0.1", resolve));
  const port = (reserve.address() as { port: number }).port;
  await new Promise<void>(resolve => reserve.close(() => resolve()));
  writeFileSync(join(directory, "program.cjs"), workerVmProgram());
  // Node boots behind a gate first, so slow process startup on a loaded machine cannot
  // consume the lease: as in production, the lease is issued to an owner that is ready.
  const gate = `process.stdout.write("booted\\n"); process.stdin.once("data", () => { process.stdin.pause(); require(${JSON.stringify(join(directory, "program.cjs"))}); });`;
  let child: ChildProcess;
  const spawnOwner = async () => {
    child = spawn(process.execPath, ["-e", gate], { stdio: "pipe", env: {
      ...process.env, WORKER_STATE_DIRECTORY: directory, WORKER_CONTROL_PORT: String(port), WORKER_CONTROL_HOST: "127.0.0.1", DOCKER_SOCKET: socket,
    } });
    await new Promise<void>((resolve, reject) => {
      child.stdout!.once("data", () => resolve());
      child.once("exit", code => reject(new Error(`VM owner exited before booting: ${code}`)));
    });
  };
  await spawnOwner();
  const lease = { runId: "run", bindingId: "binding", podId: "pod", executorId: "executor", fence: 1, generation: 1, expiresAt: new Date(Date.now() + duration).toISOString() };
  writeWorkerJson(join(directory, "supervisor-config.json"), { nonce, name, token, lease, uid: process.getuid?.(), gid: process.getgid?.() });
  child!.stdin!.write("go\n");
  /** A restart reloads the durable lease the owner already holds; it is never reissued. */
  const start = async () => { await spawnOwner(); child.stdin!.write("go\n"); };
  cleanups.push(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      const exited = new Promise(resolve => child.once("exit", resolve));
      child.kill("SIGKILL");
      await exited;
    }
    engine.closeAllConnections();
    await new Promise<void>(resolve => engine.close(() => resolve()));
    rmSync(directory, { recursive: true, force: true });
  });
  const call = async (action: string, body: unknown = {}) => {
    const response = await fetch(`http://127.0.0.1:${port}${action}`, { method: "POST", headers: { authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
    return { status: response.status, body: await response.json() as { phase?: string; stoppedAt?: string } };
  };
  await vi.waitFor(async () => expect((await call("/status")).status).toBe(200), { timeout: 15000, interval: 100 });
  const create = async () => {
    expect((await call("/begin")).status).toBe(200);
    containers.set(id, { Id: id, Name: `/${name}`, Config: { Labels: { "agentsky.worker.operation": nonce } }, State: { Running: true } });
    writeFileSync(join(directory, "container.id"), id);
    expect((await call("/created", { cid: id })).status).toBe(200);
    expect((await call("/started")).status).toBe(200);
  };
  const contender = (writer: string) => new Promise<number | null>(resolve => {
    const other = spawn(process.execPath, [join(directory, "program.cjs")], { stdio: "ignore", env: {
      ...process.env, WORKER_STATE_DIRECTORY: directory, WORKER_CONTROL_PORT: "0", WORKER_CONTROL_HOST: "127.0.0.1", DOCKER_SOCKET: socket, WORKER_WRITER_ID: writer,
    } });
    const timer = setTimeout(() => { other.kill("SIGKILL"); resolve(null); }, 5000);
    other.once("exit", code => { clearTimeout(timer); resolve(code); });
  });
  return { directory, containers, lease, call, create, id, name, nonce, contender,
    restart: async () => { child.kill("SIGKILL"); await new Promise(resolve => child.once("exit", resolve)); await start(); await vi.waitFor(async () => expect((await call("/status")).status).toBe(200), { timeout: 15000, interval: 100 }); },
  };
}

test("VM lease owner serializes renewal and stop and cannot resurrect stopped work", async () => {
  const f = await fixture(); await f.create();
  const next = { ...f.lease, expiresAt: new Date(Date.parse(f.lease.expiresAt) + 1000).toISOString() };
  await Promise.all([f.call("/renew", { lease: next }), f.call("/stop", { lease: f.lease })]);
  expect((await f.call("/status")).body.phase).toBe("stopped");
  expect(f.containers.size).toBe(0);
  expect((await f.call("/renew", { lease: next })).status).toBe(409);
});

test("VM owner reloads the durable lease and expires work after its own restart", async () => {
  const f = await fixture(6000); await f.create(); await f.restart();
  // It stops on its own once its reloaded deadline passes, within the same 3 s margin.
  await vi.waitFor(async () => expect((await f.call("/status")).body.phase).toBe("stopped"),
    { timeout: Math.max(0, Date.parse(f.lease.expiresAt) - Date.now()) + 3000 });
  expect(f.containers.size).toBe(0);
  expect(JSON.parse(readFileSync(join(f.directory, "supervisor-state.json"), "utf8")).stoppedAt).toBeTypeOf("string");
});

test("wrong CID never supplies cleanup proof for an unknown create", async () => {
  const f = await fixture();
  expect((await f.call("/begin")).status).toBe(200);
  writeFileSync(join(f.directory, "container.id"), "1".repeat(64));
  expect((await f.call("/created", { cid: "1".repeat(64) })).status).toBe(409);
  expect((await f.call("/stop", { lease: f.lease })).body.phase).toBe("stopping");
  expect((await f.call("/status")).body.stoppedAt).toBeUndefined();
});

test("a second lease writer on the same journal is refused before it touches state", async () => {
  const f = await fixture(); await f.create();
  const before = readFileSync(join(f.directory, "supervisor-state.json"), "utf8");
  expect(await f.contender("another-container")).toBe(1);
  expect(readFileSync(join(f.directory, "supervisor-state.json"), "utf8")).toBe(before);
  expect((await f.call("/status")).body.phase).toBe("running");
});

test("the published absolute deadline follows only committed leases and drops to zero on stop", async () => {
  const f = await fixture(); await f.create();
  const deadline = () => Number(readFileSync(join(f.directory, "deadline", "at"), "utf8"));
  expect(deadline()).toBe(Date.parse(f.lease.expiresAt));
  const next = { ...f.lease, expiresAt: new Date(Date.parse(f.lease.expiresAt) + 3000).toISOString() };
  expect((await f.call("/renew", { lease: next })).status).toBe(200);
  expect(deadline()).toBe(Date.parse(next.expiresAt));
  expect((await f.call("/renew", { lease: { ...next, fence: 0 } })).status).toBe(409);
  expect(deadline()).toBe(Date.parse(next.expiresAt));
  expect((await f.call("/stop", { lease: next })).body.phase).toBe("stopped");
  expect(deadline()).toBe(0);
  expect((await f.call("/renew", { lease: { ...next, expiresAt: new Date(Date.now() + 60000).toISOString() } })).status).toBe(409);
  expect(deadline()).toBe(0);
});

test("the deadline holder exits at the absolute deadline and when the deadline is unreadable", async () => {
  const { workerDeadlineProgram } = await import("./worker-vm-program");
  const directory = mkdtempSync(join(tmpdir(), "deadline-holder-"));
  cleanups.push(async () => rmSync(directory, { recursive: true, force: true }));
  const program = workerDeadlineProgram().replaceAll("/deadline/at", join(directory, "at"));
  const run = () => new Promise<{ code: number | null; elapsed: number }>(resolve => {
    const started = Date.now();
    const child = spawn(process.execPath, ["-e", program], { stdio: "ignore" });
    child.once("exit", code => resolve({ code, elapsed: Date.now() - started }));
  });
  writeFileSync(join(directory, "at"), String(Date.now() + 1500));
  const timed = await run();
  expect(timed.code).toBe(0);
  expect(timed.elapsed).toBeGreaterThanOrEqual(1200);
  expect(timed.elapsed).toBeLessThan(4000);
  rmSync(join(directory, "at"));
  expect((await run()).elapsed).toBeLessThan(1000);
});

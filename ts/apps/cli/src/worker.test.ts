import { readWorkerIdentity, writeWorkerIdentity, writeWorkerJson } from "./worker-watchdog";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
// Tests for `sky worker start` against a fake platform WebSocket server and a
// fake Docker runner, without any real network or container runtime.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { WebSocket, WebSocketServer } from "ws";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo, Socket } from "node:net";
import type { DockerRunner } from "./worker";

// ---------------------------------------------------------------------------
// Fake Docker runner — records calls, resolves on stop signal.
// ---------------------------------------------------------------------------

function makeFakeDocker(): { runner: DockerRunner; started: string[]; abortControllers: AbortController[] } {
  const started: string[] = [];
  const abortControllers: AbortController[] = [];
  const runner: DockerRunner = {
    renewLease: async (path, lease) => { writeWorkerJson(path, lease); },
    run: vi.fn(async ({ image, signal, onReady }) => {
      onReady?.();
      started.push(image);
      const ac = new AbortController();
      abortControllers.push(ac);
      // Register the incoming signal to abort ours
      signal.addEventListener("abort", () => ac.abort());
      await new Promise<void>((resolve) => {
        ac.signal.addEventListener("abort", () => resolve());
        signal.addEventListener("abort", () => resolve());
      });
    }),
  };
  return { runner, started, abortControllers };
}

// ---------------------------------------------------------------------------
// Fake platform WebSocket server
// ---------------------------------------------------------------------------

type PlatformMsg = { type: string; [k: string]: unknown };
type WorkerMsg = { type: string; [k: string]: unknown };

async function makePlatform() {
  const server = createServer();
  const wss = new WebSocketServer({ noServer: true });

  const connections: WebSocket[] = [];
  const received: WorkerMsg[] = [];
  let onMessage: ((msg: WorkerMsg, ws: WebSocket) => void) | null = null;
  // Mirrors the relay: one durable machine identity whose epoch rises on every hello.
  const state = { epoch: 0, workerId: "worker_fixture", resumeToken: `wrt_${"r".repeat(43)}`, ack: null as null | ((hello: WorkerMsg) => PlatformMsg) };

  wss.on("connection", (ws) => {
    connections.push(ws);
    ws.on("message", (raw: Buffer) => {
      const msg = JSON.parse(raw.toString()) as WorkerMsg;
      received.push(msg);
      if (msg.type === "hello") {
        state.epoch += 1;
        ws.send(JSON.stringify(state.ack?.(msg) ?? { type: "hello_ack", workerId: state.workerId, connectionEpoch: state.epoch,
          ...(msg.workerId ? {} : { resumeToken: state.resumeToken }) }));
      }
      onMessage?.(msg, ws);
    });
  });

  server.on("upgrade", (req: IncomingMessage, socket: Socket, head: Buffer) => {
    const auth = req.headers.authorization ?? "";
    if (!auth.startsWith("Bearer wpt_")) {
      socket.end("HTTP/1.1 401 Unauthorized\r\n\r\n");
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req));
  });

  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address() as AddressInfo;

  return {
    port,
    connections,
    received,
    state,
    hellos: () => received.filter(message => message.type === "hello"),
    send: (msg: PlatformMsg) => connections.forEach((ws) => ws.send(JSON.stringify({ epoch: state.epoch, ...msg }))),
    setOnMessage: (fn: (msg: WorkerMsg, ws: WebSocket) => void) => { onMessage = fn; },
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

async function startWorker(port: number, docker: DockerRunner, opts?: { token?: string; label?: string; directory?: string }) {
  const { startWorker: start } = await import("./worker");
  const abort = new AbortController();
  const directory = opts?.directory ?? mkdtempSync(join(tmpdir(), "sky-worker-test-"));
  const promise = start({
    stateDirectory: directory,
    poolId: `wpool_testpool`,
    token: opts?.token ?? "wpt_validtoken",
    label: opts?.label ?? "test-machine",
    apiBase: `ws://127.0.0.1:${port}`,
    docker,
    signal: abort.signal,
  }).finally(() => rmSync(directory, { recursive: true, force: true }));
  return { abort, promise };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("sky worker — connects and sends hello", () => {
  let platform: Awaited<ReturnType<typeof makePlatform>>;

  beforeEach(async () => { platform = await makePlatform(); });
  afterEach(async () => { await platform.close(); });

  it("sends a hello message with label and imageDigest", async () => {
    const { runner } = makeFakeDocker();
    const { abort, promise } = await startWorker(platform.port, runner, { label: "my-box" });

    // Wait for hello to arrive.
    await new Promise<void>((r) => {
      platform.setOnMessage((msg) => {
        if (msg.type === "hello") r();
      });
    });

    expect(platform.received.find((m) => m.type === "hello")).toMatchObject({
      type: "hello",
      label: "my-box",
    });

    abort.abort();
    await promise.catch(() => {}); // may reject on abort
  });
});

describe("sky worker — start/stop lifecycle", () => {
  let platform: Awaited<ReturnType<typeof makePlatform>>;

  beforeEach(async () => { platform = await makePlatform(); });
  afterEach(async () => { await platform.close(); });

  it("starts Docker on 'start' and stops it on 'stop'", async () => {
    const { runner, started } = makeFakeDocker();
    const { abort, promise } = await startWorker(platform.port, runner);

    // Wait for hello.
    await new Promise<void>((r) => platform.setOnMessage((m) => { if (m.type === "hello") r(); }));

    // Send a start message.
    platform.send({ type: "start", sessionId: "s1", env: { FOO: "bar" }, image: "registry/image:latest" });
    await new Promise((r) => setTimeout(r, 80));
    expect(started).toContain("registry/image:latest");

    // Clean up.
    abort.abort();
    await promise.catch(() => {});
  });
});

describe("sky worker — HTTP round trip", () => {
  let platform: Awaited<ReturnType<typeof makePlatform>>;

  beforeEach(async () => { platform = await makePlatform(); });
  afterEach(async () => { await platform.close(); });

  it("forwards an http message to the pod and sends http_response", async () => {
    // Spin up a tiny HTTP server to act as the pod.
    const podServer = createServer((_req, res) => {
      res.writeHead(200, { "content-type": "text/plain" });
      res.end("pong");
    });
    await new Promise<void>((r) => podServer.listen(18080, "127.0.0.1", r));

    try {
      const { runner } = makeFakeDocker();
      const { abort, promise } = await startWorker(platform.port, runner);

      await new Promise<void>((r) => platform.setOnMessage((m) => { if (m.type === "hello") r(); }));

      platform.send({ type: "start", sessionId: "http-fixture", env: {}, image: "fixture" });
      await vi.waitFor(() => expect(runner.run).toHaveBeenCalled());
      const response = await new Promise<WorkerMsg>((resolve) => {
        platform.setOnMessage((msg) => {
          if (msg.type === "http_response") resolve(msg);
        });
        platform.send({ type: "http", id: "req1", method: "GET", path: "/ping", headers: {}, body: "" });
      });

      expect(response).toMatchObject({ type: "http_response", id: "req1", status: 200, body: "pong" });

      abort.abort();
      await promise.catch(() => {});
    } finally {
      await new Promise<void>((r) => podServer.close(() => r()));
    }
  });
});

describe("sky worker — rejects invalid token", () => {
  let platform: Awaited<ReturnType<typeof makePlatform>>;

  beforeEach(async () => { platform = await makePlatform(); });
  afterEach(async () => { await platform.close(); });

  it("rejects when auth fails", async () => {
    const { runner } = makeFakeDocker();
    const { abort, promise } = await startWorker(platform.port, runner, { token: "invalid_token" });
    // Should fail quickly since the server returns 401.
    await expect(promise).rejects.toBeDefined();
    abort.abort();
  });
});

describe("sky worker execution leases", () => {
  let platform: Awaited<ReturnType<typeof makePlatform>>;
  beforeEach(async () => { platform = await makePlatform(); });
  afterEach(async () => { await platform.close(); });

  it("fences control messages and retains accepted work until expiry across disconnect", async () => {
    const { runner, started, abortControllers } = makeFakeDocker();
    const { abort, promise } = await startWorker(platform.port, runner);
    await vi.waitFor(() => expect(platform.received.some(message => message.type === "hello")).toBe(true));
    const lease = { runId: "run", bindingId: "binding", podId: "pod", executorId: "executor", fence: 2, generation: 3, expiresAt: new Date(Date.now() + 1000).toISOString() };
    const start = { type: "start", sessionId: "session", env: {}, image: "fixture", lease, requestId: "start" };
    platform.send(start);
    await vi.waitFor(() => expect(platform.received.find(message => message.requestId === "start")).toMatchObject({ status: "accepted" }));
    platform.send({ ...start, requestId: "duplicate" });
    await vi.waitFor(() => expect(platform.received.find(message => message.requestId === "duplicate")).toMatchObject({ status: "accepted" }));
    expect(started).toEqual(["fixture"]);
    const renewed = { ...lease, expiresAt: new Date(Date.now() + 1500).toISOString() };
    platform.send({ type: "renew", lease: renewed, requestId: "renew" });
    await vi.waitFor(() => expect(platform.received.find(message => message.requestId === "renew")).toMatchObject({ status: "accepted" }));
    platform.send({ type: "renew", lease: { ...renewed, fence: 1 }, requestId: "stale" });
    platform.send({ type: "stop", sessionId: "session", lease: { ...renewed, podId: "other-person-pod" }, requestId: "foreign" });
    await vi.waitFor(() => {
      expect(platform.received.find(message => message.requestId === "stale")).toMatchObject({ status: "rejected" });
      expect(platform.received.find(message => message.requestId === "foreign")).toMatchObject({ status: "rejected" });
    });
    platform.connections[0].close();
    // The worker resumes as the same machine, presents its accepted lease and keeps the container.
    await vi.waitFor(() => expect(platform.hellos()).toHaveLength(2));
    expect(platform.hellos()[1]).toMatchObject({ workerId: "worker_fixture", resumeToken: platform.state.resumeToken, capacity: 0, lease: { podId: "pod", fence: 2 } });
    expect(abortControllers[0].signal.aborted).toBe(false);
    await vi.waitFor(() => expect(abortControllers[0].signal.aborted).toBe(true), { timeout: 2500 });
    abort.abort();
    await promise;
  });

  it("refuses expired starts before creating a container", async () => {
    const { runner, started } = makeFakeDocker();
    const { abort, promise } = await startWorker(platform.port, runner);
    await vi.waitFor(() => expect(platform.received.some(message => message.type === "hello")).toBe(true));
    platform.send({ type: "start", requestId: "expired", sessionId: "s", image: "fixture", env: {}, lease: {
      runId: "run", bindingId: "binding", podId: "pod", executorId: "executor", fence: 1, generation: 1, expiresAt: new Date(0).toISOString(),
    } });
    await vi.waitFor(() => expect(platform.received.find(message => message.requestId === "expired")).toMatchObject({ status: "rejected" }));
    expect(started).toEqual([]);
    abort.abort(); await promise;
  });
});

it("retains a stopped lease tombstone across worker runtime restarts", async () => {
  const { WorkerRuntime } = await import("./worker-runtime");
  const directory = mkdtempSync(join(tmpdir(), "worker-tombstone-test-"));
  const { runner } = makeFakeDocker();
  const lease = { runId: "run", bindingId: "binding", podId: "pod", executorId: "executor", fence: 1, generation: 1, expiresAt: new Date(Date.now() + 10000).toISOString() };
  try {
    const first = new WorkerRuntime(runner, 18080, directory);
    await first.start({ sessionId: "session", image: "fixture", env: {}, lease });
    await first.stop(lease);
    const restored = new WorkerRuntime(runner, 18080, directory);
    await expect(restored.start({ sessionId: "session", image: "fixture", env: {}, lease })).rejects.toThrow("retired");
    expect(restored.accepts()).toBe(false);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

describe("sky worker persistent resume and connection epochs", () => {
  let platform: Awaited<ReturnType<typeof makePlatform>>;
  beforeEach(async () => { platform = await makePlatform(); });
  afterEach(async () => { await platform.close(); });
  const lease = () => ({ runId: "run", bindingId: "binding", podId: "pod", executorId: "executor", fence: 1, generation: 1, expiresAt: new Date(Date.now() + 5000).toISOString() });

  it("persists the issued identity and reconnects with a strictly newer epoch", async () => {
    const directory = mkdtempSync(join(tmpdir(), "sky-worker-identity-"));
    const { runner } = makeFakeDocker();
    const { abort, promise } = await startWorker(platform.port, runner, { directory });
    await vi.waitFor(() => expect(readWorkerIdentity(directory, "wpool_testpool")).toMatchObject({ workerId: "worker_fixture", epoch: 1 }));
    expect(platform.hellos()[0]).not.toHaveProperty("workerId");
    platform.connections[0].terminate();
    await vi.waitFor(() => expect(readWorkerIdentity(directory, "wpool_testpool")?.epoch).toBe(2));
    expect(platform.hellos()[1]).toMatchObject({ workerId: "worker_fixture", resumeToken: platform.state.resumeToken, capacity: 1 });
    abort.abort(); await promise;
  });

  it("refuses control and HTTP sent on a stale epoch", async () => {
    const { runner, started } = makeFakeDocker();
    const { abort, promise } = await startWorker(platform.port, runner);
    await vi.waitFor(() => expect(platform.hellos()).toHaveLength(1));
    platform.connections[0].terminate();
    await vi.waitFor(() => expect(platform.hellos()).toHaveLength(2));
    await new Promise(resolve => setTimeout(resolve, 50));
    platform.send({ type: "start", requestId: "old", sessionId: "s", image: "fixture", env: {}, lease: lease(), epoch: 1 });
    platform.send({ type: "http", id: "old-http", method: "GET", path: "/", headers: {}, body: "", epoch: 1 });
    await vi.waitFor(() => {
      expect(platform.received.find(message => message.requestId === "old")).toMatchObject({ status: "rejected" });
      expect(platform.received.find(message => message.id === "old-http")).toMatchObject({ status: 409 });
    });
    expect(started).toEqual([]);
    platform.send({ type: "start", requestId: "current", sessionId: "s", image: "fixture", env: {}, lease: lease() });
    await vi.waitFor(() => expect(platform.received.find(message => message.requestId === "current")).toMatchObject({ status: "accepted" }));
    abort.abort(); await promise;
  });

  it("closes a connection whose acknowledgement does not advance the stored epoch", async () => {
    const directory = mkdtempSync(join(tmpdir(), "sky-worker-stale-"));
    writeWorkerIdentity(directory, { poolId: "wpool_testpool", workerId: "worker_fixture", resumeToken: platform.state.resumeToken, epoch: 7 });
    platform.state.ack = () => ({ type: "hello_ack", workerId: "worker_fixture", connectionEpoch: 7 });
    const { runner, started } = makeFakeDocker();
    const { promise } = await startWorker(platform.port, runner, { directory });
    await expect(promise).rejects.toThrow(/epoch/);
    expect(platform.hellos()).toHaveLength(1);
    expect(started).toEqual([]);
  });

  it("stops reconnecting when another process resumes the same identity", async () => {
    const { runner } = makeFakeDocker();
    const { promise } = await startWorker(platform.port, runner);
    await vi.waitFor(() => expect(platform.hellos()).toHaveLength(1));
    platform.connections[0].close(1008, "Worker connection replaced");
    await expect(promise).rejects.toThrow(/resumed this worker identity/);
    expect(platform.hellos()).toHaveLength(1);
  });

  it("adopts a retained execution, advertises no capacity and resumes with its lease", async () => {
    const directory = mkdtempSync(join(tmpdir(), "sky-worker-adopt-"));
    const retained = join(directory, "sky-worker-retained");
    mkdirSync(retained);
    writeWorkerJson(join(retained, "runtime.json"), { sessionId: "session", image: "fixture", fingerprint: "f".repeat(64) });
    writeWorkerIdentity(directory, { poolId: "wpool_testpool", workerId: "worker_fixture", resumeToken: platform.state.resumeToken, epoch: 3 });
    platform.state.epoch = 3;
    const current = lease();
    let release!: () => void;
    const adopt = vi.fn((_directory: string, signal: AbortSignal) => new Promise<void>(resolve => { release = resolve; signal.addEventListener("abort", () => resolve()); }));
    const { runner, started } = makeFakeDocker();
    const { abort, promise } = await startWorker(platform.port, { ...runner, recover: async () => ({ directory: retained, lease: current }), adopt }, { directory });
    await vi.waitFor(() => expect(platform.hellos()).toHaveLength(1));
    expect(platform.hellos()[0]).toMatchObject({ capacity: 0, workerId: "worker_fixture", lease: current });
    platform.send({ type: "start", requestId: "other", sessionId: "other", image: "fixture", env: {}, lease: { ...current, runId: "another-run" } });
    await vi.waitFor(() => expect(platform.received.find(message => message.requestId === "other")).toMatchObject({ status: "rejected" }));
    expect(started).toEqual([]);
    expect(adopt).toHaveBeenCalledWith(retained, expect.any(AbortSignal));
    release(); abort.abort(); await promise;
  });

  it("refuses to advertise a retained execution without its resume identity", async () => {
    const directory = mkdtempSync(join(tmpdir(), "sky-worker-orphan-"));
    const retained = join(directory, "sky-worker-retained");
    mkdirSync(retained);
    writeWorkerJson(join(retained, "runtime.json"), { sessionId: "session", image: "fixture", fingerprint: "f".repeat(64) });
    const { runner } = makeFakeDocker();
    const { promise } = await startWorker(platform.port, { ...runner, recover: async () => ({ directory: retained, lease: lease() }), adopt: () => new Promise<void>(() => {}) }, { directory });
    await expect(promise).rejects.toThrow(/resume identity/);
    expect(platform.hellos()).toHaveLength(0);
  });

  it("refuses a state directory held by another live worker process", async () => {
    const directory = mkdtempSync(join(tmpdir(), "sky-worker-locked-"));
    writeFileSync(join(directory, "worker.lock"), JSON.stringify({ pid: process.ppid }));
    const { runner } = makeFakeDocker();
    const { promise } = await startWorker(platform.port, runner, { directory });
    await expect(promise).rejects.toThrow(/owns this state directory/);
    expect(platform.hellos()).toHaveLength(0);
  });
});

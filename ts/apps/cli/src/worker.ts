import { RealDockerRunner } from "./worker-docker";
export { RealDockerRunner } from "./worker-docker";
// `sky worker start` — run the pod image on the local machine and connect to
// the platform over one outbound WebSocket.
//
// The worker authenticates with a wpt_… bearer token (SKY_WORKER_TOKEN or
// --token). On receiving a `start` message, it launches the pod container via
// Docker with the env/secrets from the platform; on `stop` or Ctrl-C it tears
// down the container. HTTP and SSE requests are tunnelled over the same socket.

import { parseWorkerLease, type WorkerLease } from "@agent/spec/worker-lease";
import { WorkerRuntime } from "./worker-runtime";
import { readWorkerIdentity, writeWorkerIdentity, type WorkerIdentity } from "./worker-watchdog";

// ---------------------------------------------------------------------------
// Docker runner — injectable for tests
// ---------------------------------------------------------------------------

export interface DockerRunner {
  run(opts: {
    image: string;
    envFile: string;
    port: number;
    signal: AbortSignal;
    deadlineFile?: string;
    onReady?: () => void;
  }): Promise<void>;
  /** Stops or adopts what a previous process left; returns the one execution still leased. */
  recover?(root: string): Promise<{ directory: string; lease: WorkerLease } | null>;
  /** Resumes supervision of a recovered execution until it ends. */
  adopt?(directory: string, signal: AbortSignal): Promise<void>;
  renewLease?(deadlineFile: string, lease: WorkerLease): Promise<void>;
  readonly independentLease?: boolean;
}

// ---------------------------------------------------------------------------
// Wire protocol types
// ---------------------------------------------------------------------------

type HelloMsg = { type: "hello"; label: string; imageDigest: string; capacity: number; capabilities?: string[]; workerId?: string; resumeToken?: string; lease?: WorkerLease };
type HeartbeatMsg= { type: "heartbeat" };
type HelloAckMsg = { type: "hello_ack"; workerId: string; connectionEpoch: number; resumeToken?: string };

/** Every platform message after hello_ack names the connection epoch it was sent on. */
type Fenced = { epoch?: number };
type StartMsg = Fenced & { type: "start"; sessionId: string; env: Record<string, string>; image: string; lease?: WorkerLease; requestId?: string };
type RenewMsg = Fenced & { type: "renew"; lease: WorkerLease; requestId: string };
type StopMsg = Fenced & { type: "stop"; sessionId: string; lease?: WorkerLease; requestId?: string };
type HttpMsg = Fenced & { type: "http"; id: string; method: string; path: string; headers: Record<string, string>; body: string; lease?: WorkerLease };
type StreamOpen = Fenced & { type: "stream_open"; id: string; path: string; lease?: WorkerLease };

type HttpRespMsg   = { type: "http_response"; id: string; status: number; headers: Record<string, string>; body: string };
type StreamEvtMsg  = { type: "stream_event"; id: string; data: string };
type StreamCloseMsg= { type: "stream_close"; id: string };

type PlatformMsg = HelloAckMsg | StartMsg | RenewMsg | StopMsg | HttpMsg | StreamOpen;

const DEFAULT_POD_PORT = 18080;
const HEARTBEAT_INTERVAL_MS = 15_000;
const RECONNECT_MIN_MS = 250;
const RECONNECT_MAX_MS = 10_000;

// ---------------------------------------------------------------------------
// Main runner
// ---------------------------------------------------------------------------

export interface WorkerStartOptions {
  poolId: string;
  token: string;
  label: string;
  apiBase: string;
  docker?: DockerRunner;
  signal?: AbortSignal;
  stateDirectory?: string;
  /** Loopback port the pod container publishes; tests use a free port. */
  podPort?: number;
}

/** How one connection ended: transport loss reconnects; the others never fight the platform. */
type ConnectionOutcome = "aborted" | "transport" | "rejected" | "replaced";

export async function startWorker(opts: WorkerStartOptions): Promise<void> {
  const docker = opts.docker ?? new RealDockerRunner();
  const signal = opts.signal ?? new AbortController().signal;
  const podPort = opts.podPort ?? DEFAULT_POD_PORT;
  const runtime = new WorkerRuntime(docker, podPort, opts.stateDirectory);
  try {
    await runtime.recover();
    let identity = readWorkerIdentity(runtime.root, opts.poolId);
    // A retained execution must reconnect as the machine that accepted it.
    if (runtime.active && !identity) throw new Error("A retained worker execution has no resume identity; refusing to advertise capacity");

    // Build the WebSocket URL: wss://api.agentsky.dev/v1/worker-pools/{id}/connect
    const wsUrl = opts.apiBase
      .replace(/^https?:\/\//, (m) => (m === "https://" ? "wss://" : "ws://"))
      .replace(/\/$/, "");
    const connectUrl = `${wsUrl}/api/v1/worker-pools/${opts.poolId}/connect`;
    const { default: WS } = await import("ws");

    let delay = RECONNECT_MIN_MS;
    for (;;) {
      const result = await connectOnce();
      if (result.outcome === "aborted" || signal.aborted) {
        await runtime.shutdown();
        return;
      }
      await runtime.disconnected();
      if (result.outcome !== "transport") {
        await runtime.completed();
        throw new Error(result.outcome === "replaced" ? "Another process resumed this worker identity" : `Worker connection rejected: ${result.reason}`);
      }
      delay = result.acknowledged ? RECONNECT_MIN_MS : Math.min(RECONNECT_MAX_MS, delay * 2);
      await new Promise<void>(resolve => {
        const timer = setTimeout(done, delay);
        function done() { clearTimeout(timer); signal.removeEventListener("abort", done); resolve(); }
        signal.addEventListener("abort", done, { once: true });
      });
      if (signal.aborted) { await runtime.shutdown(); return; }
    }

    function connectOnce(): Promise<{ outcome: ConnectionOutcome; acknowledged: boolean; reason?: string }> {
      return new Promise(resolve => {
        const ws = new WS(connectUrl, { headers: { authorization: `Bearer ${opts.token}` } });
        let epoch = 0;
        let settled = false;
        let controls = Promise.resolve();
        const finish = (outcome: ConnectionOutcome, reason?: string) => {
          if (settled) return;
          settled = true;
          clearInterval(heartbeatTimer);
          signal.removeEventListener("abort", onAbort);
          resolve({ outcome, acknowledged: epoch > 0, reason });
        };
        const heartbeatTimer = setInterval(() => {
          if (ws.readyState === WS.OPEN && epoch) ws.send(JSON.stringify({ type: "heartbeat" } satisfies HeartbeatMsg));
        }, HEARTBEAT_INTERVAL_MS);
        const onAbort = () => { ws.close(1000, "Worker stopped"); finish("aborted"); };
        if (signal.aborted) { onAbort(); return; }
        signal.addEventListener("abort", onAbort, { once: true });

        ws.on("open", () => {
          ws.send(JSON.stringify({
            type: "hello",
            label: opts.label,
            imageDigest: "unknown",
            capacity: runtime.active ? 0 : 1,
            capabilities: ["runtime-lease-v1", "connection-epoch-v1"],
            ...(identity ? { workerId: identity.workerId, resumeToken: identity.resumeToken } : {}),
            ...(runtime.lease ? { lease: runtime.lease } : {}),
          } satisfies HelloMsg));
        });

        ws.on("message", (raw: Buffer) => {
          let msg: PlatformMsg;
          try { msg = JSON.parse(raw.toString()) as PlatformMsg; } catch { return; }
          if (msg.type === "hello_ack") {
            const next = acceptHelloAck(msg);
            if (!next) { ws.close(1008, "Stale worker connection epoch"); finish("rejected", "stale or invalid connection epoch"); return; }
            identity = next;
            epoch = next.epoch;
            console.log(`[sky worker] connected to pool ${opts.poolId} as ${next.workerId} (epoch ${next.epoch})`);
            return;
          }
          // Nothing is accepted before the platform names this connection's epoch, and a
          // message carrying any other epoch belongs to a connection that no longer exists.
          const current = epoch > 0 && msg.epoch === epoch;
          if (msg.type === "start" || msg.type === "renew" || msg.type === "stop") {
            controls = controls.then(async () => {
              if (!current) throw new Error("Worker control names a stale connection epoch");
              if (signal.aborted || ws.readyState !== WS.OPEN) throw new Error("Worker control channel is closed");
              const lease = msg.lease ? parseWorkerLease(msg.lease) : undefined;
              if (lease && (!msg.requestId || !/^[A-Za-z0-9_-]{1,128}$/.test(msg.requestId))) throw new Error("Lease control requires a request nonce");
              if (msg.type === "start") await runtime.start({ ...msg, lease });
              else if (msg.type === "renew") {
                if (!lease) throw new Error("Renewal requires an execution lease");
                await runtime.renew(lease);
              } else await runtime.stop(lease);
              if (msg.requestId && ws.readyState === WS.OPEN) ws.send(JSON.stringify({ type: "lease_ack", requestId: msg.requestId, action: msg.type, lease, status: msg.type === "stop" ? "stopped" : "accepted" }));
            }).catch(error => {
              if (msg.requestId && ws.readyState === WS.OPEN) ws.send(JSON.stringify({ type: "lease_ack", requestId: msg.requestId, action: msg.type, lease: msg.lease, status: "rejected" }));
              else console.error("[sky worker] runtime control failed", error);
            });
          } else if (msg.type === "http") {
            if (!current || !runtime.accepts(msg.lease)) {
              ws.send(JSON.stringify({ type: "http_response", id: msg.id, status: current ? 403 : 409, headers: {}, body: "Runtime lease does not authorize this request" } satisfies HttpRespMsg));
            } else void handleHttp(msg, ws);
          } else if (msg.type === "stream_open") {
            if (!current || !runtime.accepts(msg.lease)) ws.send(JSON.stringify({ type: "stream_close", id: msg.id } satisfies StreamCloseMsg));
            else void handleStreamOpen(msg, ws);
          }
        });

        ws.on("close", (code: number, reason: Buffer) => {
          if (code === 1008) finish(/replaced/i.test(reason.toString()) ? "replaced" : "rejected", reason.toString() || "policy violation");
          else finish("transport");
        });

        ws.on("error", (err: Error) => {
          // An HTTP refusal of the upgrade is an authority decision, not a transport fault.
          const refused = /Unexpected server response: (4\d\d)/.exec(err.message);
          if (refused) finish("rejected", `HTTP ${refused[1]}`);
          else finish("transport");
        });
      });
    }

    function acceptHelloAck(msg: HelloAckMsg): WorkerIdentity | null {
      if (typeof msg.workerId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(msg.workerId) || !Number.isSafeInteger(msg.connectionEpoch) || msg.connectionEpoch < 1) return null;
      if (identity) {
        // Epochs only move forward for one machine identity; anything else is a replayed or forged acknowledgement.
        if (msg.workerId !== identity.workerId || msg.connectionEpoch <= identity.epoch) return null;
        if (msg.resumeToken !== undefined) return null;
        const next = { ...identity, epoch: msg.connectionEpoch };
        writeWorkerIdentity(runtime.root, next);
        return next;
      }
      if (runtime.active || typeof msg.resumeToken !== "string" || !/^wrt_[A-Za-z0-9_-]{32,128}$/.test(msg.resumeToken)) return null;
      const next = { poolId: opts.poolId, workerId: msg.workerId, resumeToken: msg.resumeToken, epoch: msg.connectionEpoch };
      writeWorkerIdentity(runtime.root, next);
      return next;
    }
  } finally {
    runtime.release();
  }

  async function handleHttp(msg: HttpMsg, ws: import("ws").WebSocket): Promise<void> {
    const url = `http://127.0.0.1:${podPort}${msg.path}`;
    try {
      const response = await fetch(url, {
        method: msg.method,
        headers: msg.headers,
        body: msg.body || undefined,
        signal: AbortSignal.timeout(30_000),
      });
      const body = await response.text();
      const headers: Record<string, string> = {};
      response.headers.forEach((v, k) => { headers[k] = v; });
      const resp: HttpRespMsg = {
        type: "http_response",
        id: msg.id,
        status: response.status,
        headers,
        body,
      };
      ws.send(JSON.stringify(resp));
    } catch (err) {
      ws.send(JSON.stringify({
        type: "http_response",
        id: msg.id,
        status: 502,
        headers: {},
        body: String(err),
      } satisfies HttpRespMsg));
    }
  }

  async function handleStreamOpen(msg: StreamOpen, ws: import("ws").WebSocket): Promise<void> {
    const url = `http://127.0.0.1:${podPort}${msg.path}`;
    try {
      const response = await fetch(url, {
        headers: { accept: "text/event-stream" },
        signal: AbortSignal.timeout(300_000),
      });
      const reader = response.body?.getReader();
      if (!reader) {
        ws.send(JSON.stringify({ type: "stream_close", id: msg.id } satisfies StreamCloseMsg));
        return;
      }
      const decoder = new TextDecoder();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        ws.send(JSON.stringify({
          type: "stream_event",
          id: msg.id,
          data: decoder.decode(value, { stream: true }),
        } satisfies StreamEvtMsg));
      }
      ws.send(JSON.stringify({ type: "stream_close", id: msg.id } satisfies StreamCloseMsg));
    } catch {
      ws.send(JSON.stringify({ type: "stream_close", id: msg.id } satisfies StreamCloseMsg));
    }
  }
}

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { executionModeFromEnv } from "../src/config";
import { DedicatedVmBackend } from "../src/dedicated-vm-backend";
import { defaultHarnesses, type AgentHarness } from "../src/harness";
import { LocalComputeProvider } from "../src/node";
import { FileStateStore } from "../src/file-store";
import { GcpComputeProvider, gcpConfigFromEnv, gcpInstanceBody } from "../src/providers/gcp";
import { MemoryComputeProvider } from "../src/providers/memory";
import { createRuntime, TeammateRuntime } from "../src/runtime";
import { CapacityPoolAssigner } from "../src/placement";
import { DEFAULT_LIMITS } from "../src/config";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function temp(): string {
  const root = mkdtempSync(join(tmpdir(), "agentsky-rt-"));
  roots.push(root);
  return root;
}

function runtime(mode: "sandbox" | "shared" | "dedicated-vm", extra: Partial<ConstructorParameters<typeof TeammateRuntime>[0]> = {}): TeammateRuntime {
  return createRuntime({
    workspaceId: "ws",
    mode,
    provider: new MemoryComputeProvider(),
    harnesses: defaultHarnesses(),
    idleMs: 1_000,
    ...extra,
  });
}

describe("execution mode", () => {
  it("defaults to the shared VM unless the env asks for the sandbox", () => {
    expect(executionModeFromEnv({})).toBe("shared");
    expect(executionModeFromEnv({ AGENTSKY_EXECUTION_MODE: "nope" })).toBe("shared");
    expect(executionModeFromEnv({ AGENTSKY_EXECUTION_MODE: "dedicated-vm" })).toBe("shared");
    expect(executionModeFromEnv({ AGENTSKY_EXECUTION_MODE: "sandbox" })).toBe("sandbox");
  });
});

describe("bot threads and tasks", () => {
  it("opens one persistent main thread per bot and keeps context across turns", async () => {
    const rt = runtime("sandbox");
    const first = rt.openAgent({ id: "ada", name: "Ada" });
    const again = rt.openAgent({ id: "ada", name: "Ada" });
    expect(again.id).toBe(first.id);
    await rt.say("ada", "remember the blue folder");
    const thread = await rt.say("ada", "what did I just say?");
    expect(thread.id).toBe(first.id);
    expect(thread.messages.map((message) => message.text).join("\n")).toContain("blue folder");
    expect(rt.mainThread("bea")).toBeNull();
  });

  it("runs a task in the background and posts milestones and the report on the main thread", async () => {
    const rt = runtime("sandbox");
    rt.openAgent({ id: "ada", name: "Ada" });
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    rt.registerHarness({
      id: "gate",
      label: "Gate",
      async run(ctx) {
        ctx.progress("Reading the request", true);
        await gate;
        if (ctx.signal.aborted) return;
        ctx.progress("Writing the result", true);
        ctx.report(`Report: ${ctx.text}`);
      },
    });
    rt.setAgentHarness("ada", "gate");
    const task = rt.startTask("ada", "summarise the notes");
    expect(task.status === "queued" || task.status === "running").toBe(true);
    expect(rt.mainThread("ada")!.messages.some((message) => message.text.includes("Started"))).toBe(true);
    // Navigating away is just dropping the caller. The job stays on the runtime.
    release();
    const done = await rt.waitFor(task.id);
    expect(done.status).toBe("done");
    expect(done.report).toBe("Report: summarise the notes");
    const texts = rt.mainThread("ada")!.messages.map((message) => message.text);
    expect(texts.some((text) => text.includes("Reading the request"))).toBe(true);
    expect(texts.some((text) => text.includes("Report: summarise the notes"))).toBe(true);
  });

  it("lets a person steer or stop a task session", async () => {
    const rt = runtime("sandbox");
    rt.openAgent({ id: "ada", name: "Ada" });
    let started: () => void = () => undefined;
    const opened = new Promise<void>((resolve) => { started = resolve; });
    rt.registerHarness({
      id: "steer",
      label: "Steer",
      async run(ctx) {
        ctx.progress("Working", true);
        started();
        await new Promise<void>((resolve) => {
          const timer = setInterval(() => {
            if (ctx.signal.aborted || ctx.steer()) { clearInterval(timer); resolve(); }
          }, 5);
        });
        if (ctx.signal.aborted) return;
        ctx.report(`Redirected: ${ctx.steer()}`);
      },
    });
    rt.setAgentHarness("ada", "steer");
    const task = rt.startTask("ada", "draft the mail");
    await opened;
    rt.steer(task.id, "make it shorter");
    const steered = await rt.waitFor(task.id);
    expect(steered.status).toBe("done");
    expect(steered.report).toContain("make it shorter");

    let hold: () => void = () => undefined;
    const held = new Promise<void>((resolve) => { hold = resolve; });
    rt.registerHarness({
      id: "hold",
      label: "Hold",
      async run(ctx) {
        started = () => undefined;
        ctx.progress("Holding", true);
        await new Promise<void>((resolve) => {
          if (ctx.signal.aborted) resolve();
          else ctx.signal.addEventListener("abort", () => resolve());
        });
        await held;
      },
    });
    rt.setAgentHarness("ada", "hold");
    const running = rt.startTask("ada", "keep going");
    await new Promise((resolve) => setTimeout(resolve, 20));
    rt.stop(running.id);
    hold();
    const stopped = await rt.waitFor(running.id);
    expect(stopped.status).toBe("stopped");
    expect(rt.mainThread("ada")!.messages.some((message) => message.taskSessionId === running.id && message.text.includes("Stopped"))).toBe(true);
  });
});

describe("computers", () => {
  it("keeps sandbox sessions ephemeral and the dedicated VM persistent across stop", async () => {
    const sandbox = runtime("sandbox");
    sandbox.openAgent({ id: "ada", name: "Ada" });
    sandbox.setAgentHarness("ada", "shell");
    await sandbox.waitFor(sandbox.startTask("ada", "echo hello > note.txt").id);
    const forgotten = await sandbox.waitFor(sandbox.startTask("ada", "cat note.txt").id);
    expect(forgotten.report).toContain("No such file");

    const shared = runtime("dedicated-vm");
    shared.openAgent({ id: "ada", name: "Ada" });
    shared.openAgent({ id: "bea", name: "Bea" });
    shared.setGlobalHarness("shell");
    const adaPlace = await shared.getState() && await (async () => {
      await shared.waitFor(shared.startTask("ada", "echo hello > note.txt").id);
      return shared;
    })();
    await adaPlace.sweepIdle(adaPlace.getState().lastActiveAt + 5_000);
    const kept = await adaPlace.waitFor(adaPlace.startTask("ada", "cat note.txt").id);
    expect(kept.report).toContain("hello");
    const other = await adaPlace.waitFor(adaPlace.startTask("bea", "cat note.txt").id);
    expect(other.report).toContain("No such file");
    expect(adaPlace.getState().mode).toBe("shared");
  });

  it("gives every agent its own display on one machine, and shards only past the cap", async () => {
    const provider = new MemoryComputeProvider();
    const backend = new DedicatedVmBackend({ provider, limits: DEFAULT_LIMITS, agentsPerMachine: 2 });
    const first = await backend.placement("ws", "ada");
    const second = await backend.placement("ws", "bea");
    const third = await backend.placement("ws", "cy");
    expect(first.machineKey).toBe("ws");
    expect(second.machineKey).toBe("ws");
    expect(third.machineKey).not.toBe(first.machineKey);
    expect(new Set([first.display, second.display, third.display]).size).toBe(3);
    expect(first.workspaceDir).not.toBe(second.workspaceDir);
    await backend.browser({ workspaceId: "ws", agentId: "ada", sessionId: "t1", url: "https://ada.example" });
    await backend.browser({ workspaceId: "ws", agentId: "bea", sessionId: "t2", url: "https://bea.example" });
    const ada = await backend.browser({ workspaceId: "ws", agentId: "ada", sessionId: "t3" });
    const bea = await backend.browser({ workspaceId: "ws", agentId: "bea", sessionId: "t4" });
    expect(ada.url).toBe("https://ada.example");
    expect(bea.url).toBe("https://bea.example");
    expect(ada.display).not.toBe(bea.display);
  });

  it("queues one agent and caps concurrent commands", async () => {
    const provider = new MemoryComputeProvider();
    const backend = new DedicatedVmBackend({
      provider,
      limits: { ...DEFAULT_LIMITS, maxConcurrentExecs: 1, queuePerAgent: 1 },
    });
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const original = provider.exec.bind(provider);
    provider.exec = async (key, request) => {
      if (request.command === "block") await gate;
      return original(key, request);
    };
    const first = backend.exec({ workspaceId: "ws", agentId: "ada", sessionId: "s", command: "block" });
    await new Promise((resolve) => setTimeout(resolve, 10));
    await expect(backend.exec({ workspaceId: "ws", agentId: "ada", sessionId: "s", command: "echo second" })).rejects.toThrow(/agent_busy/);
    release();
    await first;
  });

  it("runs real commands on the local provider and keeps the disk while stopped", async () => {
    const root = temp();
    const provider = new LocalComputeProvider(root);
    const rt = createRuntime({ workspaceId: "ws", mode: "dedicated-vm", provider, harnesses: defaultHarnesses(), idleMs: 1 });
    rt.openAgent({ id: "ada", name: "Ada" });
    rt.setAgentHarness("ada", "shell");
    const wrote = await rt.waitFor(rt.startTask("ada", "echo persisted > note.txt").id);
    expect(wrote.status).toBe("done");
    await rt.sweepIdle(rt.getState().lastActiveAt + 10_000);
    const read = await rt.waitFor(rt.startTask("ada", "cat note.txt").id);
    expect(read.report).toContain("persisted");
    const env = await rt.waitFor(rt.startTask("ada", "printf %s \"$DISPLAY $AGENTSKY_NAMESPACE\"").id);
    expect(env.report).toMatch(/:\d+/);
    expect(env.report).toContain("ns-ada");
  });

  it("switches mode without moving a running computer, and a harness switch does not change the mode", async () => {
    const rt = runtime("sandbox");
    rt.openAgent({ id: "ada", name: "Ada" });
    expect(rt.getState().mode).toBe("sandbox");
    rt.setGlobalHarness("shell");
    expect(rt.getState().mode).toBe("sandbox");
    rt.setMode("shared");
    await rt.waitFor(rt.startTask("ada", "echo kept > note.txt").id);
    rt.setMode("sandbox");
    expect(rt.getState().mode).toBe("sandbox");
    const missed = await rt.waitFor(rt.startTask("ada", "cat note.txt").id);
    expect(missed.report).toContain("No such file");
    rt.setMode("dedicated-vm");
    const restored = await rt.waitFor(rt.startTask("ada", "cat note.txt").id);
    expect(restored.report).toContain("kept");
  });
});

describe("agent messages", () => {
  it("wakes a question now, holds a next-turn message, and stops loops and bursts", async () => {
    const rt = runtime("sandbox", { limits: { maxHops: 3, maxMessagesPerPairPerMinute: 3, maxMessagesPerAgentPerMinute: 5 } });
    rt.openAgent({ id: "ada", name: "Ada" });
    rt.openAgent({ id: "bea", name: "Bea" });
    const queued = await rt.send("ada", "bea", { kind: "message", body: "for later", delivery: "next-turn" });
    expect(queued.status).toBe("queued");
    expect(rt.mainThread("bea")!.messages.some((message) => message.text === "for later")).toBe(false);
    const woke = await rt.say("bea", "checking in");
    expect(woke.messages.some((message) => message.text.includes("for later"))).toBe(true);

    const asked = await rt.send("ada", "bea", { kind: "question", body: "what time?", delivery: "wake", idempotencyKey: "q1" });
    expect(asked.status).toBe("delivered");
    await rt.settle();
    expect(rt.mainThread("ada")!.messages.some((message) => message.text.includes("Re: what time?"))).toBe(true);
    const duplicate = await rt.send("ada", "bea", { kind: "question", body: "what time?", delivery: "wake", idempotencyKey: "q1" });
    expect(duplicate.reason).toBe("duplicate");

    const looping = runtime("sandbox", { limits: { maxHops: 3, maxMessagesPerPairPerMinute: 20, maxMessagesPerAgentPerMinute: 20 } });
    looping.openAgent({ id: "ada", name: "Ada" });
    looping.openAgent({ id: "bea", name: "Bea" });
    const forward: AgentHarness = {
      id: "forward",
      label: "Forward",
      async run(ctx) {
        const other = ctx.agentId === "ada" ? "bea" : "ada";
        await ctx.send(other, { kind: "message", body: "hop", delivery: "wake" });
        ctx.reply("forwarded");
      },
    };
    looping.registerHarness(forward);
    looping.setGlobalHarness("forward");
    await looping.send("ada", "bea", { kind: "message", body: "start", delivery: "wake" });
    await looping.settle();
    const notices = [...looping.mainThread("ada")!.messages, ...looping.mainThread("bea")!.messages].map((message) => message.text);
    expect(notices.some((text) => text.includes("hop_limit"))).toBe(true);

    const fresh = runtime("sandbox", { limits: { maxMessagesPerPairPerMinute: 2, maxMessagesPerAgentPerMinute: 5 } });
    fresh.openAgent({ id: "ada", name: "Ada" });
    fresh.openAgent({ id: "bea", name: "Bea" });
    expect((await fresh.send("ada", "bea", { kind: "message", body: "one", delivery: "next-turn" })).status).toBe("queued");
    expect((await fresh.send("ada", "bea", { kind: "message", body: "two", delivery: "next-turn" })).status).toBe("queued");
    expect((await fresh.send("ada", "bea", { kind: "message", body: "three", delivery: "next-turn" })).reason).toBe("rate_pair");
    expect((await fresh.send("ada", "ada", { kind: "message", body: "me", delivery: "wake" })).reason).toBe("self");
  });

  it("hands a task to the other agent and reports it on that agent's thread", async () => {
    const rt = runtime("dedicated-vm");
    rt.openAgent({ id: "ada", name: "Ada" });
    rt.openAgent({ id: "bea", name: "Bea" });
    rt.setGlobalHarness("shell");
    const handed = await rt.send("ada", "bea", { kind: "handoff", body: "echo from-ada", delivery: "wake" });
    expect(handed.status).toBe("delivered");
    await rt.settle();
    const bea = rt.mainThread("bea")!;
    expect(bea.messages.some((message) => message.text.includes("from-ada"))).toBe(true);
    expect(rt.tasksFor("bea").some((task) => task.status === "done")).toBe(true);
  });
});

describe("a teammate's own VM", () => {
  it("keeps one main thread, and a dedicated toggle does not move the harness or the other teammates", async () => {
    const rt = runtime("shared");
    const first = rt.openAgent({ id: "ada", name: "Ada" });
    rt.openAgent({ id: "bea", name: "Bea" });
    expect(rt.openAgent({ id: "ada", name: "Ada" }).id).toBe(first.id);
    rt.setGlobalHarness("shell");
    rt.setAgentHarness("bea", "echo");
    rt.setAgentComputer("ada", "dedicated");
    expect(rt.computerFor("ada")).toBe("dedicated");
    expect(rt.computerFor("bea")).toBe("shared");
    expect(rt.harnessIdFor("bea")).toBe("echo");
    expect(rt.getState().mode).toBe("shared");
    rt.setAgentHarness("bea", "shell");
    await rt.waitFor(rt.startTask("ada", "echo secret > note.txt").id);
    const sharedMiss = await rt.waitFor(rt.startTask("bea", "cat note.txt").id);
    expect(sharedMiss.report).toContain("No such file");
    const own = await rt.waitFor(rt.startTask("ada", "cat note.txt").id);
    expect(own.report).toContain("secret");
    rt.setAgentComputer("ada", "shared");
    const back = await rt.waitFor(rt.startTask("ada", "cat note.txt").id);
    expect(back.report).toContain("No such file");
    rt.setAgentComputer("ada", "dedicated");
    const resumed = await rt.waitFor(rt.startTask("ada", "cat note.txt").id);
    expect(resumed.report).toContain("secret");
    expect(rt.mainThread("ada")!.id).toBe(first.id);
  });
});

describe("persistence and pool shape", () => {
  it("reloads threads from a file and keeps the assigner sticky", () => {
    const root = temp();
    const file = join(root, "state.json");
    const store = new FileStateStore(file);
    const first = createRuntime({ workspaceId: "ws", mode: "dedicated-vm", store, provider: new MemoryComputeProvider() });
    const thread = first.openAgent({ id: "ada", name: "Ada" });
    const second = createRuntime({ workspaceId: "ws", mode: "sandbox", store, provider: new MemoryComputeProvider() });
    expect(second.getState().mode).toBe("shared");
    expect(second.openAgent({ id: "ada", name: "Ada" }).id).toBe(thread.id);
    expect(readFileSync(file, "utf8")).toContain(thread.id);
    const pool = new CapacityPoolAssigner(1);
    const a = pool.assign({ workspaceId: "ws", agentId: "ada", activeAgents: 1 });
    const b = pool.assign({ workspaceId: "ws", agentId: "bea", activeAgents: 2 });
    expect(a.machineKey).toBe("ws");
    expect(b.machineKey).toBe("ws--1");
    expect(pool.assign({ workspaceId: "ws", agentId: "ada", activeAgents: 9 }).machineKey).toBe("ws");
  });
});

describe("GCP compute provider", () => {
  it("reads config from the environment and never needs a secret in source", () => {
    expect(gcpConfigFromEnv({})).toBeNull();
    const config = gcpConfigFromEnv({
      GCP_PROJECT: "agentsky-lab",
      GCP_ZONE: "us-central1-a",
      GCP_SERVICE_ACCOUNT: "vm@agentsky-lab.iam.gserviceaccount.com",
      AGENTSKY_GUEST_TOKEN: "from-env",
    });
    expect(config?.machineType).toBe("e2-standard-4");
    expect(config?.sourceImage).toContain("debian-12");
    const body = gcpInstanceBody(config!, "agentsky-ws", "from-env");
    expect(JSON.stringify(body)).toContain("autoDelete\":false");
    expect(JSON.stringify(body)).toContain("pd-balanced");
    expect(JSON.stringify(body)).not.toContain("BEGIN PRIVATE KEY");
  });

  it("creates, starts and stops an instance through the Compute Engine API", async () => {
    const calls: Array<{ url: string; method: string; body?: string }> = [];
    let phase: string | null = null;
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = String(input);
      calls.push({ url, method: init?.method ?? "GET", body: typeof init?.body === "string" ? init.body : undefined });
      if (url.includes("oauth2.googleapis.com")) return json({ access_token: "ya29.test" });
      if (url.endsWith("/instances/agentsky-ws") && (init?.method ?? "GET") === "GET") {
        if (!phase) return json({ error: "not found" }, 404);
        return json({ status: phase, networkInterfaces: [{ accessConfigs: [{ natIP: "203.0.113.10" }] }] });
      }
      if (url.endsWith("/instances") && init?.method === "POST") {
        phase = "RUNNING";
        const body = JSON.parse(String(init.body));
        expect(body.disks[0].autoDelete).toBe(false);
        expect(body.metadata.items.some((item: { key: string }) => item.key === "startup-script")).toBe(true);
        expect(body.serviceAccounts[0].email).toBe("vm@agentsky-lab.iam.gserviceaccount.com");
        return json({});
      }
      if (url.endsWith("/stop")) { phase = "TERMINATED"; return json({}); }
      if (url.endsWith("/start")) { phase = "RUNNING"; return json({}); }
      if (url.startsWith("http://guest.test/v1/exec")) {
        expect(init?.headers && (init.headers as Record<string, string>).authorization).toBe("Bearer from-env");
        return json({ exitCode: 0, stdout: "ok\n", stderr: "", timedOut: false });
      }
      return json({});
    };
    const config = gcpConfigFromEnv({
      GCP_PROJECT: "agentsky-lab",
      GCP_ACCESS_TOKEN: "ya29.controller",
      GCP_SERVICE_ACCOUNT: "vm@agentsky-lab.iam.gserviceaccount.com",
      AGENTSKY_GUEST_TOKEN: "from-env",
    })!;
    const provider = new GcpComputeProvider(config, { fetch: fetchImpl, guestUrl: () => "http://guest.test", sleep: async () => undefined });
    const running = await provider.ensureRunning("ws");
    expect(running.state).toBe("running");
    const result = await provider.exec("ws", {
      agentId: "ada", sessionId: "task", namespace: "ns-ada", display: ":100", cwd: "agents/ada/workspace",
      command: "echo ok", timeoutMs: 1000, cpuShares: 256, memoryMb: 512,
    });
    expect(result.stdout).toContain("ok");
    expect(calls.some((call) => call.method === "POST" && call.url.includes("/instances") && !call.url.includes("/start"))).toBe(true);
    const stopped = await provider.stop("ws");
    expect(stopped.state).toBe("stopped");
    expect(calls.some((call) => call.url.endsWith("/stop"))).toBe(true);
    phase = "TERMINATED";
    await provider.ensureRunning("ws");
    expect(calls.some((call) => call.url.endsWith("/start"))).toBe(true);
  });
});

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

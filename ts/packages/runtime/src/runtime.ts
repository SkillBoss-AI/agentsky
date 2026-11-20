import { SandboxBackend } from "./sandbox-backend";
import { DedicatedVmBackend } from "./dedicated-vm-backend";
import { MemoryComputeProvider } from "./providers/memory";
import { DEFAULT_LIMITS, normalizeExecutionMode, type ExecutionMode, type ResourceLimits } from "./config";
import type { ComputeProvider, ExecutionBackend } from "./backend";
import {
  defaultHarnesses, toolsFor, type AgentEnvelope, type AgentHarness, type DeliveryResult, type HarnessContext, MapHarnessRegistry,
} from "./harness";
import { dedicatedMachineKey, newId } from "./ids";
import {
  MemoryStateStore, type AgentComputer, type BotRecord, type ChatMessage, type MainThread, type RuntimeState, type StateStore, type TaskSession,
} from "./state";

const MINUTE = 60_000;
const BODY_LIMIT = 8_000;

export interface OpenAgent {
  id: string;
  name: string;
  harnessId?: string;
}

export interface RuntimeOptions {
  workspaceId: string;
  /** Used when this workspace has no saved mode. Defaults to the shared VM. `dedicated-vm` is accepted as that same shared machine. */
  mode?: ExecutionMode | "dedicated-vm";
  store?: StateStore;
  /** The dedicated-VM computer. Ignored while the mode is sandbox. Defaults to an in-memory machine. */
  provider?: ComputeProvider;
  harnesses?: AgentHarness[];
  limits?: Partial<ResourceLimits>;
  /** How long the shared machine stays up after the last task. Default 15 minutes. */
  idleMs?: number;
  /** When this many agents share the workspace, further agents are placed on another machine. */
  agentsPerMachine?: number;
  now?: () => number;
  applyCgroup?: (placement: { namespace: string; agentId: string }, limits: ResourceLimits) => Promise<void> | void;
}

/**
 * One workspace's bots. Each bot has a single main thread that keeps the conversation,
 * and any number of task sessions that run in the background and report back to that thread.
 * The computer (shared VM, a teammate's own VM, or an explicit sandbox) and the harness can be swapped without mixing the two.
 */
export class TeammateRuntime {
  readonly workspaceId: string;
  private state: RuntimeState;
  private readonly sandboxBackend = new SandboxBackend();
  private sharedBackend: DedicatedVmBackend | null = null;
  private readonly dedicatedBackends = new Map<string, DedicatedVmBackend>();
  private readonly provider: ComputeProvider;
  private readonly registry = new MapHarnessRegistry();
  private readonly store: StateStore;
  private readonly now: () => number;
  private readonly listeners = new Set<() => void>();
  private readonly agentsPerMachine: number;
  private readonly applyCgroup: RuntimeOptions["applyCgroup"];
  private version = 0;
  private readonly jobs = new Map<string, Promise<void>>();
  private readonly aborts = new Map<string, AbortController>();
  private readonly turnTail = new Map<string, Promise<void>>();

  constructor(options: RuntimeOptions) {
    this.workspaceId = options.workspaceId;
    this.now = options.now ?? (() => Date.now());
    this.store = options.store ?? new MemoryStateStore();
    this.provider = options.provider ?? new MemoryComputeProvider();
    this.agentsPerMachine = options.agentsPerMachine ?? Number.POSITIVE_INFINITY;
    this.applyCgroup = options.applyCgroup;
    for (const harness of options.harnesses ?? defaultHarnesses()) this.registry.register(harness);
    const limits = { ...DEFAULT_LIMITS, ...options.limits };
    const loaded = this.store.load();
    if (loaded?.version === 1) {
      this.state = loaded;
      this.state.limits = { ...loaded.limits, ...options.limits };
      if (loaded.providerState) this.provider.importState(loaded.providerState);
      this.state.mode = normalizeExecutionMode(loaded.mode);
      if (this.state.mode === "dedicated") this.state.mode = "shared";
      this.state.computerByAgent = loaded.computerByAgent ?? {};
    } else {
      const requested = options.mode === "dedicated" ? "shared" : normalizeExecutionMode(options.mode ?? "shared");
      this.state = emptyState(requested, limits, options.idleMs ?? 15 * MINUTE, this.now());
    }
    if (!this.registry.get(this.state.globalHarnessId)) this.state.globalHarnessId = this.registry.list()[0]?.id ?? "echo";
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** Changes when the saved state changes. Safe as a React snapshot. */
  getVersion = (): number => this.version;

  getState(): RuntimeState {
    return this.state;
  }

  listHarnesses(): AgentHarness[] {
    return this.registry.list();
  }

  registerHarness(harness: AgentHarness): void {
    this.registry.register(harness);
    this.commit();
  }

  setGlobalHarness(id: string): void {
    if (!this.registry.get(id)) throw new Error("unknown_harness");
    this.state.globalHarnessId = id;
    this.commit();
  }

  setAgentHarness(agentId: string, id: string | null): void {
    if (id === null) delete this.state.harnessByAgent[agentId];
    else {
      if (!this.registry.get(id)) throw new Error("unknown_harness");
      this.state.harnessByAgent[agentId] = id;
    }
    this.commit();
  }

  harnessIdFor(agentId: string): string {
    return this.state.harnessByAgent[agentId] ?? this.state.bots[agentId]?.harnessId ?? this.state.globalHarnessId;
  }

  /**
   * Workspace default: `shared` (one persistent VM) or `sandbox` (ephemeral).
   * `dedicated-vm` is the older name for the shared machine.
   * A teammate already on their own VM stays there. Running tasks finish on the computer they started on.
   * Leaving the shared VM stops it and keeps the disk.
   */
  setMode(mode: ExecutionMode | "dedicated-vm"): void {
    const next = mode === "dedicated" ? "shared" : normalizeExecutionMode(mode);
    const resolved = next === "dedicated" ? "shared" : next;
    if (this.state.mode === resolved) return;
    const leavingShared = this.state.mode === "shared";
    this.state.mode = resolved;
    if (leavingShared && this.sharedBackend) void this.sharedBackend.hibernate(this.workspaceId);
    this.touch();
    this.commit();
  }

  /** `dedicated` pins this teammate to a VM of their own. `shared` puts them back on the workspace machine. */
  setAgentComputer(agentId: string, computer: AgentComputer): void {
    if (!this.state.bots[agentId]) throw new Error("unknown_agent");
    if (computer === "dedicated") this.state.computerByAgent[agentId] = "dedicated";
    else delete this.state.computerByAgent[agentId];
    if (computer === "shared") {
      const own = this.dedicatedBackends.get(agentId);
      if (own) void own.hibernate(this.workspaceId);
    }
    this.commit();
  }

  computerFor(agentId: string): AgentComputer {
    return this.state.computerByAgent?.[agentId] === "dedicated" ? "dedicated" : "shared";
  }

  /** The bot's one main thread, created the first time it is opened and reused after that. */
  openAgent(agent: OpenAgent): MainThread {
    const existing = this.state.bots[agent.id];
    if (existing) {
      if (agent.name) existing.name = agent.name;
      if (agent.harnessId) this.state.harnessByAgent[agent.id] = agent.harnessId;
      this.commit();
      return this.state.threads[existing.mainThreadId]!;
    }
    const thread = this.blankThread(agent.id, agent.name);
    const bot: BotRecord = { id: agent.id, name: agent.name, workspaceId: this.workspaceId, mainThreadId: thread.id, harnessId: agent.harnessId };
    this.state.bots[agent.id] = bot;
    this.state.threads[thread.id] = thread;
    if (agent.harnessId) this.state.harnessByAgent[agent.id] = agent.harnessId;
    this.commit();
    return thread;
  }

  mainThread(agentId: string): MainThread | null {
    const bot = this.state.bots[agentId];
    return bot ? this.state.threads[bot.mainThreadId] ?? null : null;
  }

  tasksFor(agentId: string): TaskSession[] {
    return Object.values(this.state.tasks).filter((task) => task.agentId === agentId).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  /** A turn on the main thread. It stays in that thread and does not open a task session. */
  say(agentId: string, text: string): Promise<MainThread> {
    const thread = this.requireThread(agentId);
    this.append(thread, { role: "user", text });
    this.commit();
    return this.enqueueTurn(agentId, () => this.runMain(agentId, text, 0)).then(() => this.requireThread(agentId));
  }

  /**
   * Start work on the bot's computer without blocking the caller.
   * Progress milestones and the final report are written onto the main thread.
   */
  startTask(agentId: string, instructions: string, opts: { hop?: number; title?: string } = {}): TaskSession {
    const thread = this.requireThread(agentId);
    const now = this.stamp();
    const task: TaskSession = {
      id: newId("task"),
      agentId,
      workspaceId: this.workspaceId,
      mainThreadId: thread.id,
      title: (opts.title ?? instructions).slice(0, 80) || "Task",
      instructions,
      status: "queued",
      history: [{ id: newId("msg"), role: "user", text: instructions, at: now }],
      progress: [],
      steer: null,
      executionMode: this.placementFor(agentId),
      createdAt: now,
      updatedAt: now,
    };
    this.state.tasks[task.id] = task;
    this.append(thread, { role: "system", text: `Started “${task.title}”.`, taskSessionId: task.id });
    this.touch();
    this.commit();
    const job = this.execute(task, opts.hop ?? 0);
    this.jobs.set(task.id, job);
    return task;
  }

  /** Wait until background turns and tasks started so far have finished. */
  async settle(): Promise<void> {
    for (let i = 0; i < 8; i++) {
      const pending = [...this.turnTail.values(), ...this.jobs.values()];
      await Promise.all(pending);
      await Promise.resolve();
    }
  }

  waitFor(taskId: string): Promise<TaskSession> {
    const job = this.jobs.get(taskId) ?? Promise.resolve();
    return job.then(() => {
      const task = this.state.tasks[taskId];
      if (!task) throw new Error("task_not_found");
      return task;
    });
  }

  /** Change a running task, or continue a finished one in the same session. */
  steer(taskId: string, text: string): void {
    const task = this.task(taskId);
    task.steer = text;
    task.history.push({ id: newId("msg"), role: "user", text, at: this.stamp() });
    task.updatedAt = this.stamp();
    this.commit();
    if (task.status !== "running" && task.status !== "queued") {
      task.instructions = text;
      const job = this.execute(task, 0);
      this.jobs.set(task.id, job);
    }
  }

  stop(taskId: string): void {
    const task = this.task(taskId);
    this.aborts.get(taskId)?.abort();
    if (task.status === "queued") {
      task.status = "stopped";
      task.updatedAt = this.stamp();
      this.append(this.requireThread(task.agentId), { role: "system", text: `Stopped “${task.title}”.`, taskSessionId: task.id });
      this.commit();
    }
  }

  /**
   * Agent-to-agent delivery. `wake` posts into the recipient's main thread now.
   * `next-turn` waits in the inbox until that agent's next main turn or task.
   */
  send(fromAgentId: string, toAgentId: string, message: { kind: AgentEnvelope["kind"]; body: string; delivery: AgentEnvelope["delivery"]; correlationId?: string; idempotencyKey?: string }): Promise<DeliveryResult> {
    return this.deliver(fromAgentId, toAgentId, message, 0);
  }

  async sweepIdle(now = this.now()): Promise<void> {
    if (this.aborts.size > 0) return;
    if (now - this.state.lastActiveAt < this.state.idleMs) return;
    if (this.sharedBackend) await this.sharedBackend.hibernate(this.workspaceId);
    for (const backend of this.dedicatedBackends.values()) await backend.hibernate(this.workspaceId);
    this.commit();
  }

  /** Delete dedicated machines. Chat history stays. Sandbox mode has nothing to delete. */
  async cleanup(): Promise<void> {
    const exported = this.provider.exportState() as { machines?: Array<{ key: string }> };
    const keys = new Set((exported.machines ?? []).map((machine) => machine.key));
    keys.add(this.workspaceId);
    for (const key of keys) await this.provider.destroy(key);
    this.state.providerState = this.provider.exportState();
    this.commit();
  }

  private async deliver(fromAgentId: string, toAgentId: string, message: { kind: AgentEnvelope["kind"]; body: string; delivery: AgentEnvelope["delivery"]; correlationId?: string; idempotencyKey?: string }, hop: number): Promise<DeliveryResult> {
    const body = message.body ?? "";
    if (fromAgentId === toAgentId) return this.reject(fromAgentId, "self");
    if (!body.trim()) return this.reject(fromAgentId, "empty");
    if (body.length > BODY_LIMIT) return this.reject(fromAgentId, "too_large");
    if (hop >= this.state.limits.maxHops) return this.reject(fromAgentId, "hop_limit");
    if (!this.state.bots[fromAgentId] || !this.state.bots[toAgentId]) return this.reject(fromAgentId, "unknown_agent");
    if (message.idempotencyKey) {
      const previous = this.state.seenIdempotency[message.idempotencyKey];
      if (previous) return { status: "delivered", reason: "duplicate" };
    }
    const now = this.now();
    const agentKey = `agent:${fromAgentId}`;
    const pairKey = `pair:${fromAgentId}->${toAgentId}`;
    for (const key of [agentKey, pairKey]) this.state.sendLog[key] = (this.state.sendLog[key] ?? []).filter((at) => now - at < MINUTE);
    if ((this.state.sendLog[agentKey] ?? []).length >= this.state.limits.maxMessagesPerAgentPerMinute) return this.reject(fromAgentId, "rate_agent");
    if ((this.state.sendLog[pairKey] ?? []).length >= this.state.limits.maxMessagesPerPairPerMinute) return this.reject(fromAgentId, "rate_pair");
    this.state.sendLog[agentKey]!.push(now);
    this.state.sendLog[pairKey]!.push(now);
    const envelope: AgentEnvelope = {
      id: newId("env"),
      idempotencyKey: message.idempotencyKey,
      fromAgentId,
      toAgentId,
      kind: message.kind,
      body,
      delivery: message.delivery,
      correlationId: message.correlationId,
      hop,
      createdAt: this.stamp(),
    };
    if (message.idempotencyKey) this.state.seenIdempotency[message.idempotencyKey] = envelope.id;
    const thread = this.requireThread(toAgentId);
    if (message.delivery === "next-turn") {
      const box = this.state.inbox[toAgentId] ?? [];
      box.push(envelope);
      this.state.inbox[toAgentId] = box;
      this.commit();
      return { status: "queued", envelope };
    }
    this.append(thread, { role: "peer", text: body, fromAgentId, envelopeId: envelope.id });
    this.commit();
    if (message.kind === "handoff") {
      this.startTask(toAgentId, body, { hop: hop + 1, title: `From ${this.state.bots[fromAgentId]?.name ?? fromAgentId}` });
      return { status: "delivered", envelope };
    }
    if (message.kind !== "reply") {
      const woke = message.kind === "question" ? [envelope] : [];
      void this.enqueueTurn(toAgentId, () => this.runMain(toAgentId, body, hop + 1, woke));
    }
    return { status: "delivered", envelope };
  }

  private reject(agentId: string, reason: string): DeliveryResult {
    const bot = this.state.bots[agentId];
    const thread = bot ? this.state.threads[bot.mainThreadId] : undefined;
    if (thread) this.append(thread, { role: "system", text: `Message not delivered (${reason}).` });
    this.commit();
    return { status: "rejected", reason };
  }

  private async runMain(agentId: string, text: string, hop: number, extra: AgentEnvelope[] = []): Promise<void> {
    const thread = this.requireThread(agentId);
    const inbox = [...extra, ...this.drainInbox(agentId)];
    const harness = this.mustHarness(agentId);
    const backend = this.backendFor(agentId);
    const sessionId = thread.id;
    let replied = false;
    try {
      await harness.run(this.context({
        agentId,
        sessionId,
        kind: "main",
        text,
        hop,
        backend,
        inbox,
        memory: thread.messages,
        signal: new AbortController().signal,
        steer: () => null,
        progress: () => undefined,
        report: (value) => { replied = true; this.append(thread, { role: "agent", text: value }); },
        reply: (value) => { replied = true; this.append(thread, { role: "agent", text: value }); },
      }));
      if (!replied) this.append(thread, { role: "agent", text: "Done." });
    } catch (error) {
      this.append(thread, { role: "system", text: `The turn failed: ${error instanceof Error ? error.message : String(error)}` });
    } finally {
      if (backend.mode === "sandbox") await backend.releaseSession(this.workspaceId, agentId, sessionId);
      this.touch();
      this.commit();
    }
  }

  private async execute(task: TaskSession, hop: number): Promise<void> {
    const backend = this.backendFor(task.agentId, task.executionMode);
    const abort = new AbortController();
    this.aborts.set(task.id, abort);
    task.status = "running";
    task.updatedAt = this.stamp();
    this.touch();
    this.commit();
    const harness = this.mustHarness(task.agentId);
    const thread = this.requireThread(task.agentId);
    try {
      await harness.run(this.context({
        agentId: task.agentId,
        sessionId: task.id,
        kind: "task",
        text: task.instructions,
        hop,
        backend,
        inbox: this.drainInbox(task.agentId),
        memory: thread.messages,
        signal: abort.signal,
        steer: () => this.state.tasks[task.id]?.steer ?? null,
        progress: (text, milestone) => this.noteProgress(task, thread, text, milestone === true),
        report: (text) => { task.report = text; task.history.push({ id: newId("msg"), role: "report", text, at: this.stamp() }); },
        reply: (text) => { task.report = text; },
      }));
      if (abort.signal.aborted) this.finishTask(task, thread, "stopped", `Stopped “${task.title}”.`);
      else this.finishTask(task, thread, "done", task.report ?? `Finished “${task.title}”.`);
    } catch (error) {
      if (abort.signal.aborted) this.finishTask(task, thread, "stopped", `Stopped “${task.title}”.`);
      else this.finishTask(task, thread, "failed", `“${task.title}” failed: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      this.aborts.delete(task.id);
      if (backend.mode === "sandbox") await backend.releaseSession(this.workspaceId, task.agentId, task.id);
      this.touch();
      this.commit();
    }
  }

  private finishTask(task: TaskSession, thread: MainThread, status: TaskSession["status"], line: string): void {
    task.status = status;
    task.updatedAt = this.stamp();
    if (status === "done" && task.report) this.append(thread, { role: "report", text: task.report, taskSessionId: task.id });
    else this.append(thread, { role: status === "failed" ? "system" : "system", text: line, taskSessionId: task.id });
  }

  private noteProgress(task: TaskSession, thread: MainThread, text: string, milestone: boolean): void {
    const row = { id: newId("prog"), text, milestone, at: this.stamp() };
    task.progress.push(row);
    task.history.push({ id: newId("msg"), role: "progress", text, at: row.at, taskSessionId: task.id });
    task.updatedAt = row.at;
    if (milestone) this.append(thread, { role: "progress", text: `${task.title}: ${text}`, taskSessionId: task.id });
    this.commit();
  }

  private context(input: {
    agentId: string;
    sessionId: string;
    kind: "main" | "task";
    text: string;
    hop: number;
    backend: ExecutionBackend;
    inbox: AgentEnvelope[];
    memory: readonly ChatMessage[];
    signal: AbortSignal;
    steer: () => string | null;
    progress: (text: string, milestone?: boolean) => void;
    report: (text: string) => void;
    reply: (text: string) => void;
  }): HarnessContext {
    return {
      agentId: input.agentId,
      sessionId: input.sessionId,
      kind: input.kind,
      text: input.text,
      memory: input.memory.map((message) => ({ role: message.role, text: message.text })),
      inbox: input.inbox,
      signal: input.signal,
      steer: input.steer,
      progress: input.progress,
      report: input.report,
      reply: input.reply,
      tools: toolsFor(input.backend, { workspaceId: this.workspaceId, agentId: input.agentId, sessionId: input.sessionId }),
      send: (toAgentId, message) => this.deliver(input.agentId, toAgentId, message, input.hop + 1),
    };
  }

  private enqueueTurn(agentId: string, fn: () => Promise<void>): Promise<void> {
    const previous = this.turnTail.get(agentId) ?? Promise.resolve();
    const next = previous.catch(() => undefined).then(fn);
    this.turnTail.set(agentId, next);
    return next;
  }

  private drainInbox(agentId: string): AgentEnvelope[] {
    const inbox = this.state.inbox[agentId] ?? [];
    this.state.inbox[agentId] = [];
    return inbox;
  }

  private placementFor(agentId: string): ExecutionMode {
    if (this.computerFor(agentId) === "dedicated") return "dedicated";
    return this.state.mode === "sandbox" ? "sandbox" : "shared";
  }

  private backendFor(agentId: string, mode: ExecutionMode = this.placementFor(agentId)): ExecutionBackend {
    if (mode === "sandbox") return this.sandboxBackend;
    if (mode === "dedicated") return this.dedicatedVm(agentId);
    return this.sharedVm();
  }

  private sharedVm(): DedicatedVmBackend {
    if (!this.sharedBackend) {
      this.sharedBackend = this.makeVm();
      if (this.state.assignerState) this.sharedBackend.importAssigner(this.state.assignerState);
    }
    return this.sharedBackend;
  }

  private dedicatedVm(agentId: string): DedicatedVmBackend {
    let backend = this.dedicatedBackends.get(agentId);
    if (!backend) {
      const machineKey = dedicatedMachineKey(this.workspaceId, agentId);
      backend = this.makeVm(() => machineKey);
      this.dedicatedBackends.set(agentId, backend);
    }
    return backend;
  }

  private makeVm(machineKeyFor?: (workspaceId: string, agentId: string) => string): DedicatedVmBackend {
    return new DedicatedVmBackend({
      provider: this.provider,
      limits: this.state.limits,
      agentsPerMachine: this.agentsPerMachine,
      applyCgroup: this.applyCgroup,
      machineKeyFor,
    });
  }

  private mustHarness(agentId: string): AgentHarness {
    const harness = this.registry.get(this.harnessIdFor(agentId));
    if (!harness) throw new Error("unknown_harness");
    return harness;
  }

  private requireThread(agentId: string): MainThread {
    const thread = this.mainThread(agentId);
    if (!thread) throw new Error("unknown_agent");
    return thread;
  }

  private task(taskId: string): TaskSession {
    const task = this.state.tasks[taskId];
    if (!task || task.workspaceId !== this.workspaceId) throw new Error("task_not_found");
    return task;
  }

  private blankThread(agentId: string, name: string): MainThread {
    const now = this.stamp();
    return { id: newId("thread"), agentId, workspaceId: this.workspaceId, title: name, messages: [], createdAt: now, updatedAt: now };
  }

  private append(thread: MainThread, message: Omit<ChatMessage, "id" | "at">): void {
    thread.messages.push({ id: newId("msg"), at: this.stamp(), ...message });
    thread.updatedAt = this.stamp();
  }

  private touch(): void {
    this.state.lastActiveAt = this.now();
  }

  private stamp(): string {
    return new Date(this.now()).toISOString();
  }

  private commit(): void {
    if (this.sharedBackend) this.state.assignerState = this.sharedBackend.exportAssigner();
    this.state.providerState = this.provider.exportState();
    this.store.save(this.state);
    this.version += 1;
    for (const listener of this.listeners) listener();
  }
}

function emptyState(mode: ExecutionMode, limits: ResourceLimits, idleMs: number, now: number): RuntimeState {
  return {
    version: 1,
    mode,
    globalHarnessId: "echo",
    harnessByAgent: {},
    computerByAgent: {},
    bots: {},
    threads: {},
    tasks: {},
    inbox: {},
    sendLog: {},
    seenIdempotency: {},
    limits,
    idleMs,
    lastActiveAt: now,
    assignerState: null,
    providerState: null,
  };
}

export function createRuntime(options: RuntimeOptions): TeammateRuntime {
  return new TeammateRuntime(options);
}

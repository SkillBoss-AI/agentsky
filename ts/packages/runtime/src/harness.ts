import type { ExecutionBackend, ToolExecResult } from "./backend";

/** A message one agent sends another. `hop` counts how many forwards produced it. */
export interface AgentEnvelope {
  id: string;
  idempotencyKey?: string;
  fromAgentId: string;
  toAgentId: string;
  kind: "message" | "handoff" | "question" | "reply";
  body: string;
  /** `wake` delivers now and may start work. `next-turn` waits until the recipient next runs. */
  delivery: "wake" | "next-turn";
  correlationId?: string;
  hop: number;
  createdAt: string;
}

export type DeliveryStatus = "delivered" | "queued" | "rejected";

export interface DeliveryResult {
  status: DeliveryStatus;
  reason?: string;
  envelope?: AgentEnvelope;
}

export interface HarnessContext {
  agentId: string;
  sessionId: string;
  kind: "main" | "task";
  text: string;
  memory: readonly { role: string; text: string }[];
  inbox: readonly AgentEnvelope[];
  signal: AbortSignal;
  /** The latest redirect the person typed into this task, if they changed their mind mid-run. */
  steer(): string | null;
  progress(text: string, milestone?: boolean): void;
  report(text: string): void;
  reply(text: string): void;
  tools: {
    exec(command: string): Promise<ToolExecResult>;
    writeFile(path: string, content: string): Promise<void>;
    readFile(path: string): Promise<string | null>;
    browser(url?: string): Promise<{ display: string; url: string | null; profile: string }>;
  };
  send(toAgentId: string, message: { kind: AgentEnvelope["kind"]; body: string; delivery: AgentEnvelope["delivery"]; correlationId?: string; idempotencyKey?: string }): Promise<DeliveryResult>;
}

/** The agent loop. Swap this without changing the computer the tools run on. */
export interface AgentHarness {
  id: string;
  label: string;
  run(ctx: HarnessContext): Promise<void>;
}

export interface HarnessRegistry {
  register(harness: AgentHarness): void;
  list(): AgentHarness[];
  get(id: string): AgentHarness | undefined;
}

export class MapHarnessRegistry implements HarnessRegistry {
  private readonly harnesses = new Map<string, AgentHarness>();

  register(harness: AgentHarness): void {
    this.harnesses.set(harness.id, harness);
  }

  list(): AgentHarness[] {
    return [...this.harnesses.values()];
  }

  get(id: string): AgentHarness | undefined {
    return this.harnesses.get(id);
  }
}

export function toolsFor(backend: ExecutionBackend, scope: { workspaceId: string; agentId: string; sessionId: string }): HarnessContext["tools"] {
  return {
    exec: (command) => backend.exec({ ...scope, command }),
    writeFile: (path, content) => backend.writeFile({ ...scope, path, content }),
    readFile: (path) => backend.readFile({ ...scope, path }),
    browser: (url) => backend.browser({ ...scope, url }),
  };
}

/** Remembers the conversation and, for a task, writes a short report. Commands that start with `$ ` run on the computer. */
export const echoHarness: AgentHarness = {
  id: "echo",
  label: "Echo",
  async run(ctx) {
    if (ctx.signal.aborted) return;
    ctx.progress("Accepted", true);
    for (const item of ctx.inbox) {
      if (item.kind !== "question") continue;
      await ctx.send(item.fromAgentId, {
        kind: "reply",
        body: `Re: ${item.body}`,
        delivery: "wake",
        correlationId: item.id,
        idempotencyKey: `reply:${item.id}`,
      });
    }
    if (ctx.signal.aborted) return;
    const steered = ctx.steer();
    if (ctx.text.startsWith("$ ") || ctx.text.startsWith("!")) {
      ctx.progress("Running a command", true);
      const command = ctx.text.replace(/^[$!]\s*/, "");
      const result = await ctx.tools.exec(command);
      if (ctx.signal.aborted) return;
      const output = (result.stdout || result.stderr || `exit ${result.exitCode}`).trim();
      finish(ctx, `${output}${steered ? `\nRedirected: ${steered}` : ""}`);
      return;
    }
    ctx.progress("Working", true);
    await ctx.tools.writeFile("scratch/last.txt", ctx.text);
    if (ctx.signal.aborted) return;
    const memory = ctx.memory.filter((row) => row.role === "user" || row.role === "agent").slice(-8).map((row) => row.text).join(" | ");
    const inbox = ctx.inbox.length ? ` Inbox: ${ctx.inbox.map((item) => item.body).join("; ")}.` : "";
    finish(ctx, `Noted. ${ctx.text}${memory ? ` Context: ${memory}.` : ""}${inbox}${steered ? ` Redirected: ${steered}.` : ""}`);
  },
};

/** Runs the turn text as a shell command on whatever computer is selected. */
export const shellHarness: AgentHarness = {
  id: "shell",
  label: "Shell",
  async run(ctx) {
    if (ctx.signal.aborted) return;
    ctx.progress("Running on the agent computer", true);
    const command = ctx.text.replace(/^\$\s*/, "");
    const result = await ctx.tools.exec(command);
    if (ctx.signal.aborted) return;
    const steered = ctx.steer();
    finish(ctx, `${(result.stdout || result.stderr || `exit ${result.exitCode}`).trim()}${steered ? `\nRedirected: ${steered}` : ""}`);
  },
};

function finish(ctx: HarnessContext, text: string): void {
  if (ctx.kind === "task") ctx.report(text);
  else ctx.reply(text);
}

export function defaultHarnesses(): AgentHarness[] {
  return [echoHarness, shellHarness];
}

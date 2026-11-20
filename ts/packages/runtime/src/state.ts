import type { ExecutionMode, ResourceLimits } from "./config";
import type { AgentEnvelope } from "./harness";

export interface ChatMessage {
  id: string;
  role: "user" | "agent" | "system" | "progress" | "report" | "peer";
  text: string;
  at: string;
  taskSessionId?: string;
  fromAgentId?: string;
  envelopeId?: string;
}

export interface MainThread {
  id: string;
  agentId: string;
  workspaceId: string;
  title: string;
  messages: ChatMessage[];
  createdAt: string;
  updatedAt: string;
}

export type TaskStatus = "queued" | "running" | "stopped" | "done" | "failed";

export interface TaskProgress {
  id: string;
  text: string;
  milestone: boolean;
  at: string;
}

export interface TaskSession {
  id: string;
  agentId: string;
  workspaceId: string;
  mainThreadId: string;
  title: string;
  instructions: string;
  status: TaskStatus;
  history: ChatMessage[];
  progress: TaskProgress[];
  report?: string;
  steer: string | null;
  /** The computer mode this run started on. A later toggle does not move it. */
  executionMode: ExecutionMode;
  createdAt: string;
  updatedAt: string;
}

export interface BotRecord {
  id: string;
  name: string;
  workspaceId: string;
  mainThreadId: string;
  harnessId?: string;
}

/** `dedicated` gives that teammate a VM of their own. Everyone else stays on the shared machine. */
export type AgentComputer = "shared" | "dedicated";

export interface RuntimeState {
  version: 1;
  mode: ExecutionMode;
  globalHarnessId: string;
  harnessByAgent: Record<string, string>;
  /** Absent or `shared` means the workspace machine. */
  computerByAgent: Record<string, AgentComputer>;
  bots: Record<string, BotRecord>;
  threads: Record<string, MainThread>;
  tasks: Record<string, TaskSession>;
  /** Envelopes waiting for the recipient's next turn. */
  inbox: Record<string, AgentEnvelope[]>;
  /** Recent send times, per agent and per pair, for the rate limit. */
  sendLog: Record<string, number[]>;
  seenIdempotency: Record<string, string>;
  limits: ResourceLimits;
  idleMs: number;
  lastActiveAt: number;
  assignerState: unknown;
  providerState: unknown;
}

export interface StateStore {
  load(): RuntimeState | null;
  save(state: RuntimeState): void;
}

export class MemoryStateStore implements StateStore {
  private state: RuntimeState | null = null;

  load(): RuntimeState | null {
    return this.state;
  }

  save(state: RuntimeState): void {
    this.state = state;
  }
}

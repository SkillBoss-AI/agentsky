// Consumer comparison API helpers for sky compare + sky thread.
// These routes live at /api/v1/comparisons and /api/v1/threads; they are
// served by ast-agent-use (the agentuse DB) but presented under the same
// /v1 namespace, so the standard api() call reaches them.
import { api } from "./api.js";

// ── Types ─────────────────────────────────────────────────────────────────

export type ComparisonAgent = {
  columnId: string;
  agentType: string;
  llm: string;
  sessionId?: string;
};

export type ComparisonSummary = {
  id: string;
  title: string;
  openerText?: string | null;
  columnCount: number;
  agents: ComparisonAgent[];
  attention?: string | null;
  statusLine?: string | null;
  updatedAt: string;
  archived: boolean;
};

export type ComparisonDetail = {
  id: string;
  title?: string;
  openerText?: string | null;
  createdAt: string;
  updatedAt: string;
  columns: {
    columnId: string;
    sessionId?: string;
    agentType?: string;
    llm?: string;
    name?: string | null;
    podStatus?: string | null;
  }[];
  arena?: {
    kind: string;
    status: string;
    hidden: boolean;
    pending: boolean;
  } | null;
  vote?: {
    outcome: string;
    winnerSessionId?: string | null;
    sealed: boolean;
    why: string[];
  } | null;
};

export type ThreadSummary = {
  id: string;
  title: string;
  openerText?: string | null;
  columnCount: number;
  agents: ComparisonAgent[];
  attention?: string | null;
  /** Where the thread stands for the caller: needs_you, failed, running, done or idle; null when unknown. */
  status?: string | null;
  statusLine?: string | null;
  working: boolean;
  updatedAt: string;
  archived: boolean;
  pinned: boolean;
};

// ── Comparisons ────────────────────────────────────────────────────────────

export async function listComparisons(opts: { archived?: boolean } = {}): Promise<ComparisonSummary[]> {
  const qs = opts.archived ? "?archived=true" : "";
  const { comparisons } = await api<{ comparisons: ComparisonSummary[] }>("GET", `/comparisons${qs}`);
  return comparisons;
}

export type CreateComparisonOptions = {
  requestId: string;
  agentType: string;
  llm: string;
  task: string;
  compare: Array<{ agentType: string; llm: string; reasoningEffort?: string }>;
  reasoningEffort?: string;
  capabilities?: string[];
  timezone?: string;
};

export async function createComparison(body: CreateComparisonOptions): Promise<{ comparisonId: string; columns: Array<{ columnId: string; sessionId: string }> }> {
  return api<{ comparisonId: string; columns: Array<{ columnId: string; sessionId: string }> }>("POST", "/comparisons", body);
}

export async function getComparison(id: string): Promise<ComparisonDetail> {
  return api<ComparisonDetail>("GET", `/comparisons/${encodeURIComponent(id)}`);
}

export async function pickWinner(id: string, opts: { winnerColumnId?: string; outcome?: "tie" | "both_bad" }): Promise<{
  comparisonId: string;
  winnerSessionId: string | null;
  revealed: boolean;
  seats: Array<{ sessionId: string; agentType: string; llm: string }>;
}> {
  return api("POST", `/comparisons/${encodeURIComponent(id)}/pick`, opts);
}

// ── Threads ────────────────────────────────────────────────────────────────

export async function listThreads(opts: { filter?: "active" | "archived" | "all"; order?: "recent" | "status" } = {}): Promise<ThreadSummary[]> {
  const query = new URLSearchParams();
  if (opts.filter) query.set("filter", opts.filter);
  if (opts.order) query.set("order", opts.order);
  const { threads } = await api<{ threads: ThreadSummary[] }>("GET", `/threads${query.size ? `?${query}` : ""}`);
  return threads;
}

export type ThreadAgentRef = { columnId: string; sessionId: string };

export type StartThreadOptions = {
  requestId: string;
  agentType: string;
  llm?: string;
  reasoningEffort?: string;
  text?: string;
  compare?: Array<{ agentType: string; llm?: string; reasoningEffort?: string }>;
  agentId?: string;
  workspace?: string;
  interactionMode?: "plan" | "build";
  permissionMode?: "ask" | "allow";
};

export async function startThread(body: StartThreadOptions): Promise<{ playgroundId: string; columns: ThreadAgentRef[]; undelivered?: string[] }> {
  return api("POST", "/threads", body);
}

export type ThreadDetail = {
  id: string;
  title: string;
  openerText?: string | null;
  updatedAt: string;
  comparison: { kind: string; pending: boolean; hidden: boolean; ended: boolean; browser: boolean } | null;
  columns: Array<{ id: string; sessionId: string; name: string; agentType: string; llm: string; podStatus?: string | null; status?: string | null; blind: boolean }>;
};

const threadPath = (id: string) => `/threads/${encodeURIComponent(id)}`;

export async function getThread(id: string): Promise<ThreadDetail> {
  return api("GET", threadPath(id));
}

/** Rename, pin, archive or mark read, as the web rail's row menu does. */
export async function organizeThread(id: string, change: { title?: string; pinned?: boolean; archived?: boolean; seen?: boolean }): Promise<{ updated: boolean }> {
  return api("PATCH", threadPath(id), change);
}

export async function deleteThread(id: string): Promise<{ deleted: boolean }> {
  return api("DELETE", threadPath(id));
}

export async function sendThreadMessage(id: string, body: { text: string; deliveryId: string; columnIds?: string[] }): Promise<{ results: Record<string, { ok: boolean; error?: string }> }> {
  return api("POST", `${threadPath(id)}/messages`, body);
}

export async function addThreadAgent(id: string, body: { requestId: string; agentType: string; llm?: string; reasoningEffort?: string }): Promise<{ columns: ThreadAgentRef[] }> {
  return api("POST", `${threadPath(id)}/agents`, body);
}

export async function removeThreadAgent(id: string, columnId: string): Promise<{ removed: boolean }> {
  return api("DELETE", `${threadPath(id)}/agents/${encodeURIComponent(columnId)}`);
}

export async function interruptThread(id: string, columnId?: string): Promise<{ interrupted: boolean }> {
  return api("POST", `${threadPath(id)}/interrupt`, columnId ? { columnId } : {});
}

export async function forkThread(id: string, body: { requestId: string; columnId?: string; messageId?: string; target?: { agentType: string; llm?: string } }): Promise<{ playgroundId: string }> {
  return api("POST", `${threadPath(id)}/fork`, body);
}

export async function changeThreadModel(id: string, change: { llm?: string; reasoningEffort?: string | null }, columnId?: string): Promise<{ llm: string; reasoningEffort: string | null }> {
  return api("PATCH", `${threadPath(id)}/engine${columnId ? `?column=${encodeURIComponent(columnId)}` : ""}`, change);
}

export async function searchThreads(q: string, opts: { threads?: "active" | "archived" | "all"; cursor?: string } = {}): Promise<{ results: unknown[]; nextCursor: string | null }> {
  const params = new URLSearchParams({ q, ...(opts.threads ? { threads: opts.threads } : {}), ...(opts.cursor ? { cursor: opts.cursor } : {}) });
  return api("GET", `/threads/search?${params}`);
}

export async function threadOptions(): Promise<Record<string, unknown>> {
  return api("GET", "/threads/options");
}

export async function joinThread(sessionId: string): Promise<{ readOnly: boolean; playgroundId?: string; sessionId: string }> {
  return api("POST", "/threads/joinable", { sessionId });
}

export type ProjectRef = { repoFullName: string; branch: string };

export async function listProjects(): Promise<{ repos: Array<{ fullName: string; defaultBranch?: string }>; last: ProjectRef | null; unavailable?: { code: string; message: string } }> {
  return api("GET", "/projects");
}

export async function rememberProject(project: ProjectRef | null): Promise<{ project: ProjectRef | null }> {
  return api("PUT", "/projects", { project });
}

// ── Rendering ─────────────────────────────────────────────────────────────

export function renderComparisonSummary(c: ComparisonSummary): string {
  const agents = c.agents.map((a) => `${a.agentType}/${a.llm}`).join(" vs ");
  const status = c.statusLine ?? c.attention ?? (c.archived ? "archived" : "active");
  return `${c.id.slice(0, 12)}  ${c.title.slice(0, 40).padEnd(42)} [${agents}]  ${status}`;
}

export type ThreadSnapshot = {
  threadId: string;
  sessionId: string;
  title: string;
  createdAt: string;
  messages: { id: string; role: "user" | "agent"; text: string }[];
  sourceUrl: string;
  access: string;
};

/** The conversation behind a `/share/` link. The token is the only authority, so no key is sent. */
export async function readThreadSnapshot(token: string): Promise<ThreadSnapshot> {
  return api<ThreadSnapshot>("GET", `/threads/snapshots/${encodeURIComponent(token)}`, undefined, { auth: false });
}

export function renderThreadSnapshot(snapshot: ThreadSnapshot): string {
  const turns = snapshot.messages.map((message) => `${message.role === "user" ? "User" : "Assistant"}:\n${message.text}`);
  return [`${snapshot.title} (read-only snapshot, ${snapshot.createdAt})`, ...turns, `Original: ${snapshot.sourceUrl}`].join("\n\n");
}

const STATUS_WORDS: Record<string, string> = { needs_you: "needs you", failed: "failed", running: "running", done: "done", idle: "" };

/** One line per thread for `sky thread status`: its state first, then the thread and where it stands. */
export function renderThreadStatus(t: ThreadSummary): string {
  const state = t.status == null ? "unknown" : STATUS_WORDS[t.status] ?? t.status;
  const line = t.statusLine ? `  ${t.statusLine.slice(0, 80)}` : "";
  return `${state.padEnd(10)}${t.id.slice(0, 12)}  ${t.title.slice(0, 40)}${line}`;
}

export function renderThreadSummary(t: ThreadSummary): string {
  const agents = t.agents.map((a) => `${a.agentType}/${a.llm}`).join(", ");
  const flag = t.pinned ? "📌 " : "";
  const status = t.working ? "working" : t.attention ?? (t.archived ? "archived" : "idle");
  return `${t.id.slice(0, 12)}  ${flag}${t.title.slice(0, 40).padEnd(44)} [${agents}]  ${status}`;
}

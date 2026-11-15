// sky task threads / decide — the session record from the terminal: the
// threads of a task (GET /sessions/{id}/threads) and a person's decision about
// a session's result (POST /sessions/{id}/record). A decision is written only
// when someone runs this; nothing here infers one.
import { randomUUID } from "node:crypto";
import { api } from "./api.js";
import type { Thread } from "./task-export.js";

export const DECISION_KINDS = ["adopt", "rerun", "revise", "discard", "vote", "did_the_job", "approve"] as const;
export type DecisionKind = (typeof DECISION_KINDS)[number];

export async function listThreads(taskRef: string): Promise<Thread[]> {
  return (await api<{ threads: Thread[] }>("GET", `/sessions/${encodeURIComponent(taskRef)}/threads`)).threads;
}

export function renderThread(thread: Thread): string {
  const spend = (Number(thread.usage.spent_usd_micros) / 1_000_000).toFixed(4);
  const env = thread.environment?.repo ? `  ${thread.environment.repo}${thread.environment.commit ? `@${thread.environment.commit.slice(0, 7)}` : ""}` : "";
  return `${thread.id}  ${thread.relation.padEnd(7)}  ${thread.source.padEnd(12)}  ${thread.agent.harness}/${thread.agent.model}  ${thread.status}  $${spend}${env}`;
}

export type DecisionOptions = { target?: string; value?: boolean; reason?: string; surface?: string; idempotencyKey?: string };

/** One human.decision on a session. `did_the_job` and `approve` need `value`. */
export async function recordDecision(sessionRef: string, kind: string, opts: DecisionOptions = {}): Promise<{ event: Record<string, unknown>; created: boolean }> {
  if (!(DECISION_KINDS as readonly string[]).includes(kind)) throw new Error(`kind must be one of ${DECISION_KINDS.join(", ")}`);
  if ((kind === "did_the_job" || kind === "approve") && typeof opts.value !== "boolean") throw new Error(`${kind} needs --yes or --no`);
  const key = opts.idempotencyKey ?? randomUUID();
  const res = await fetchRecord(sessionRef, {
    type: "human.decision",
    payload: {
      kind,
      ...(opts.target ? { target_session_id: opts.target } : {}),
      ...(typeof opts.value === "boolean" ? { value: opts.value } : {}),
      ...(opts.reason ? { reason: opts.reason } : {}),
      surface: opts.surface ?? "cli",
    },
  }, key);
  return res;
}

export const OUTCOME_KINDS = ["pr_merged", "deployed", "reopened", "later_failure", "shipped"] as const;

/** One outcome.observed on a session: what became of its result. */
export async function recordOutcome(sessionRef: string, kind: string, opts: { ref?: string; observer?: string; idempotencyKey?: string } = {}): Promise<{ event: Record<string, unknown>; created: boolean }> {
  if (!(OUTCOME_KINDS as readonly string[]).includes(kind)) throw new Error(`kind must be one of ${OUTCOME_KINDS.join(", ")}`);
  return fetchRecord(sessionRef, { type: "outcome.observed", payload: { kind, ...(opts.ref ? { ref: opts.ref } : {}), observer: opts.observer ?? "cli" } }, opts.idempotencyKey ?? randomUUID());
}

async function fetchRecord(sessionRef: string, body: unknown, idempotencyKey: string): Promise<{ event: Record<string, unknown>; created: boolean }> {
  // 201 on a new row, 200 when the key was seen: api() returns the body either way, so the
  // caller learns which from the row's presence; both are a success.
  const result = await api<{ event: Record<string, unknown> }>("POST", `/sessions/${encodeURIComponent(sessionRef)}/record`, body, { idempotencyKey });
  return { event: result.event, created: true };
}

/** One harness and model's performance as the session record tells it (`GET /record/agents`). */
export type AgentRecord = {
  key: string;
  agent_id: string | null;
  harness: string;
  model: string;
  sessions: number;
  decisions: {
    adopted: number;
    won: number;
    lost: number;
    undecided_votes: number;
    rerun: number;
    revise: number;
    discard: number;
    did_the_job: { yes: number; no: number };
    approved: { yes: number; no: number };
  };
  undecided_sessions: number;
  spend: { total_usd_micros: string; median_usd_micros: string | null };
};

/** Reads agent performance over a window (default: the last 30 days). */
export async function readAgentRecord(opts: { since?: string; until?: string } = {}): Promise<{ since: string; until: string; agents: AgentRecord[] }> {
  const query = new URLSearchParams();
  if (opts.since) query.set("since", opts.since);
  if (opts.until) query.set("until", opts.until);
  return api("GET", `/record/agents${query.size ? `?${query}` : ""}`);
}

/** One line per harness and model: sessions, decisions people recorded, and spend. */
export function renderAgentRecord(row: AgentRecord): string {
  const d = row.decisions;
  const usd = (micros: string) => `$${(Number(micros) / 1_000_000).toFixed(2)}`;
  const decided = [
    `adopted ${d.adopted}`,
    `votes ${d.won}-${d.lost}${d.undecided_votes ? ` (${d.undecided_votes} undecided)` : ""}`,
    d.rerun ? `rerun ${d.rerun}` : null,
    d.revise ? `revise ${d.revise}` : null,
    d.discard ? `discard ${d.discard}` : null,
    d.did_the_job.yes + d.did_the_job.no ? `did the job ${d.did_the_job.yes}/${d.did_the_job.yes + d.did_the_job.no}` : null,
    d.approved.yes + d.approved.no ? `approved ${d.approved.yes}/${d.approved.yes + d.approved.no}` : null,
  ].filter(Boolean).join(", ");
  const spend = `${usd(row.spend.total_usd_micros)} total${row.spend.median_usd_micros === null ? "" : `, ${usd(row.spend.median_usd_micros)} median`}`;
  return `${row.harness}/${row.model}  ${row.sessions} session${row.sessions === 1 ? "" : "s"} · ${decided} · ${row.undecided_sessions} undecided · ${spend}`;
}

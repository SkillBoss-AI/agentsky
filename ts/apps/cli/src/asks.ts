// Asks: everything waiting on the person, one each, and answering one from anywhere
// (/v1/asks), served by ast-agent-use.
import { api } from "./api.js";

export type Ask = {
  id: string; kind: string;
  who: { name: string; agent: string | null };
  need: string; detail: string | null; why: string | null; due_at: string | null;
  answer: { type: string; label: string; answered_by: "anyone" | "person"; options: Array<{ id: string; label: string }>; allow_free_text: boolean; url: string | null };
  created_at: string; updated_at: string;
};

export type AskPage = { data: Ask[]; next_cursor: string | null; partial?: string[] };

/** What waits on the person, as the app reads it. */
export async function listAsks(query: { kind?: string[]; source?: string; limit?: string; cursor?: string }): Promise<AskPage> {
  const params = new URLSearchParams();
  for (const kind of query.kind ?? []) params.append("kind", kind);
  if (query.source) params.set("source_id", query.source);
  if (query.limit) params.set("limit", query.limit);
  if (query.cursor) params.set("cursor", query.cursor);
  return api("GET", `/asks${params.size ? `?${params}` : ""}`);
}

/** Answers one Ask. */
export async function answerAsk(id: string, opts: { option?: string; text?: string; engine?: string; model?: string }): Promise<Record<string, unknown>> {
  return api("POST", `/asks/${encodeURIComponent(id)}/answer`, {
    ...(opts.option ? { option_id: opts.option } : {}), ...(opts.text ? { text: opts.text } : {}),
    ...(opts.engine ? { agent_type: opts.engine } : {}), ...(opts.model ? { llm: opts.model } : {}),
  });
}

/** Two lines per Ask: who waits and what is needed, then its id and how it is answered. */
export function renderAsk(ask: Ask): string {
  const choices = ask.answer.options.length ? ` (${ask.answer.options.map((option) => `${option.id}: ${option.label}`).join(", ")})` : "";
  const by = ask.answer.answered_by === "person" ? ", only you, in the app" : "";
  const why = ask.why ? ` — ${ask.why}` : "";
  return `${ask.who.name}: ${ask.need}${why}\n  ${ask.id}  [${ask.answer.label}${by}]${choices}`;
}

/** What answering did, in a line. */
export function renderAnswered(result: Record<string, unknown>): string {
  return [result.answered, result.session_id, result.url].filter(Boolean).join("  ");
}

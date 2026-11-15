// Action items: what stands and what the person must do, from every source
// (/v1/action-items), served by ast-agent-use.
import { api } from "./api.js";

export type ActionItem = {
  id: string; kind: string; title: string; detail: string | null; state: string;
  source: { type: string; id: string; url: string | null };
  primary_action: { type: string; label: string; requires_person: boolean; url?: string } | null;
  created_at: string; updated_at: string;
};

export type ItemPage = { data: ActionItem[]; next_cursor: string | null; partial?: string[] };

/** The list as the app reads it. */
export async function listItems(query: { state?: string[]; kind?: string[]; source?: string; limit?: string; cursor?: string }): Promise<ItemPage> {
  const params = new URLSearchParams();
  for (const state of query.state ?? []) params.append("state", state);
  for (const kind of query.kind ?? []) params.append("kind", kind);
  if (query.source) params.set("source_id", query.source);
  if (query.limit) params.set("limit", query.limit);
  if (query.cursor) params.set("cursor", query.cursor);
  return api("GET", `/action-items${params.size ? `?${params}` : ""}`);
}

/** Runs an item's primary action. */
export async function actOnItem(id: string, opts: { option?: string; text?: string; engine?: string; model?: string }): Promise<Record<string, unknown>> {
  return api("POST", `/action-items/${encodeURIComponent(id)}/act`, {
    ...(opts.option ? { option_id: opts.option } : {}), ...(opts.text ? { text: opts.text } : {}),
    ...(opts.engine ? { agent_type: opts.engine } : {}), ...(opts.model ? { llm: opts.model } : {}),
  });
}

/** Offers work on a document. */
export async function proposeItem(documentId: string, title: string, detail?: string): Promise<{ item: ActionItem }> {
  return api("POST", "/action-items", { kind: "document_proposal", document_id: documentId, title, ...(detail ? { detail } : {}) });
}

/** One line per item: id, state, title, and what to do. */
export function renderItem(item: ActionItem): string {
  const action = item.primary_action ? `  [${item.primary_action.label}${item.primary_action.requires_person ? ", in the app" : ""}]` : "";
  return `${item.id}  ${item.state}  ${item.title}${action}`;
}

/** What running an action did, in a line. */
export function renderActed(result: Record<string, unknown>): string {
  return [result.acted, result.session_id, result.url].filter(Boolean).join("  ");
}

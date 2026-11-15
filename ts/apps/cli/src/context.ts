// `sky memory` and `sky context` — the person's saved memory and the search
// over what they have said and saved. Memory writes carry the version the
// caller read, so a write never overwrites a change it did not see.

import { api, ApiError } from "./api.js";
import { agentUseBase } from "./import-local.js";

export type MemoryDocument = { entries: { index: number; text: string }[]; version: string | null };

export type ContextHit = { source: string; id: string; title: string; snippet: string; path?: string; line?: number; occurredAt?: string; ref: Record<string, unknown> };

export type ContextPage = { hits: ContextHit[]; nextCursor: string | null; partial?: boolean; sources?: { source: string; status: string }[] };

/** Personal keys use the consumer's search (`/v1/consumer/context/*`); workspace keys retain the platform's `/v1/context/*` permission checks. */
export async function contextRequest<T>(path: string, universe?: string): Promise<T> {
  try {
    return await api<T>("GET", `/api/v1/consumer${path}`, undefined, { base: agentUseBase(), universe });
  } catch (error) {
    if (!(error instanceof ApiError) || ![401, 403, 409].includes(error.status)) throw error;
    return api<T>("GET", path, undefined, { universe });
  }
}

/** Older single-source API pages wrap each hit; both readers share the same display. */
export async function searchContext(query: string, opts: Parameters<typeof searchQuery>[1], universe?: string): Promise<ContextPage> {
  const page = await contextRequest<Omit<ContextPage, "hits"> & { hits: (ContextHit | { hit: ContextHit })[] }>(`/context/search${searchQuery(query, opts)}`, universe);
  return { ...page, hits: page.hits.map((entry) => "hit" in entry ? entry.hit : entry) };
}

export type MemoryOp =
  | { op: "save"; text: string }
  | { op: "update"; index: number; text: string }
  | { op: "remove"; index: number }
  | { op: "clear" };

/** The POST /memory body: the operation plus the version it was read at. */
export function memoryBody(operation: MemoryOp, version: string | null): Record<string, unknown> {
  return { ...operation, expectedVersion: version };
}

export function memoryIndex(value: string): number {
  if (!/^\d+$/.test(value.trim())) throw new Error(`the entry number must be a whole number, got ${JSON.stringify(value)}`);
  return Number(value.trim());
}

export function renderMemory(document: MemoryDocument): string {
  if (!document.entries.length) return "no saved memory — `sky memory save <text>` adds an entry";
  return document.entries.map((entry) => `${String(entry.index).padStart(3)}  ${entry.text}`).join("\n");
}

/** The query string for GET /v1/consumer/context/search: the one search, everything unless a scope folder narrows it. */
export function searchQuery(query: string, opts: { scope?: string; limit?: string; cursor?: string; since?: string; until?: string }): string {
  const params = new URLSearchParams({ q: query });
  params.set("scope", opts.scope ?? "everything");
  if (opts.limit) params.set("limit", opts.limit);
  if (opts.cursor) params.set("cursor", opts.cursor);
  if (opts.since) params.set("since", opts.since);
  if (opts.until) params.set("until", opts.until);
  return `?${params.toString()}`;
}

/** A hit's reference as one shell-safe argument for `sky context read`. */
export function refArgument(ref: Record<string, unknown>): string {
  return `'${JSON.stringify(ref).replace(/'/g, "'\\''")}'`;
}

/** One hit per line, like grep: `path:line: snippet`, then how to read it. */
export function renderContextPage(page: ContextPage): string {
  const lines: string[] = [];
  for (const hit of page.hits) {
    lines.push(`${hit.path ?? hit.title}${hit.line ? `:${hit.line}` : ""}: ${hit.snippet.replace(/\s+/g, " ").slice(0, 160)}`);
    lines.push(`    sky context read ${refArgument(hit.ref)}`);
  }
  if (!page.hits.length) lines.push("no matches on this page");
  const missed = (page.sources ?? []).filter((source) => source.status === "failed" || source.status === "partial").map((source) => source.source);
  if (page.partial) lines.push(`partial: ${missed.length ? `${missed.join(", ")} not fully searched` : "not every source was searched"}`);
  if (page.nextCursor) lines.push(`more: --cursor ${page.nextCursor}`);
  return lines.join("\n");
}

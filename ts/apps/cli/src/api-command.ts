// `sky api` — every documented /v1 operation from the terminal, like `gh api`:
// the same route, key check and answer as any other client. Named commands stay
// the everyday interface; this reaches the rest without a second implementation.
import { readFileSync } from "node:fs";

import { operationSearch, type SearchableOperation } from "@agent/spec/operation-search";

import { apiRaw, writeResponseFile } from "./api.js";

export const API_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;
const SEARCH_LIMIT = 25;

export type ApiCommandOptions = {
  data?: string;
  query?: string[];
  workspace?: string;
  idempotencyKey?: string;
  output?: string;
};

type Operation = { method: string; path: string; summary?: string; operationId?: string };

/** `--data` as a JSON string: inline JSON, `@file`, or `-` for stdin. Validated so a typo fails before the request. */
export function readData(data: string | undefined, stdin: () => string = () => readFileSync(0, "utf8")): string | undefined {
  if (data === undefined) return undefined;
  const raw = data === "-" ? stdin() : data.startsWith("@") ? readFileSync(data.slice(1), "utf8") : data;
  try {
    JSON.parse(raw);
  } catch {
    throw new Error("--data must be JSON (inline, @file or - for stdin)");
  }
  return raw;
}

/** `/threads/thr_1` plus `--query k=v` pairs → the request path. A full URL or a missing slash is refused. */
export function requestPath(path: string, query: string[] = []): string {
  if (!path.startsWith("/") || path.startsWith("//")) throw new Error("path must start with /, e.g. /threads");
  const clean = path.replace(/^\/v1(?=\/)/, "");
  const params = new URLSearchParams();
  for (const pair of query) {
    const at = pair.indexOf("=");
    if (at <= 0) throw new Error(`--query needs key=value, got "${pair}"`);
    params.append(pair.slice(0, at), pair.slice(at + 1));
  }
  const sep = clean.includes("?") ? "&" : "?";
  const encoded = params.toString();
  return encoded ? `${clean}${sep}${encoded}` : clean;
}

type OperationDoc = { paths?: Record<string, Record<string, SearchableOperation>>; components?: unknown };

/** Operations of the published OpenAPI document that match the words, best first: the ranking `search_api` uses. */
export function matchOperations(doc: OperationDoc, words: string[]): Operation[] {
  const operations = Object.entries(doc.paths ?? {}).flatMap(([path, item]) =>
    Object.entries(item)
      .filter(([method]) => API_METHODS.includes(method.toUpperCase() as (typeof API_METHODS)[number]))
      .map(([method, op]) => ({ ...op, method: method.toUpperCase(), path })));
  return operationSearch(operations, doc.components)(words.join(" "))
    .map(({ method, path, summary, operationId }) => ({ method, path, summary, operationId }));
}

/** `sky api search <words…>`: list matching operations. */
export async function searchApi(words: string[]): Promise<void> {
  const res = await apiRaw("GET", "/openapi.json", { auth: false });
  if (!res.ok) throw new Error(`could not read the API reference (${res.status})`);
  const ops = matchOperations((await res.json()) as Parameters<typeof matchOperations>[0], words);
  if (!ops.length) {
    console.log("no operations match");
    return;
  }
  for (const op of ops.slice(0, SEARCH_LIMIT)) console.log(`${op.method.padEnd(6)} ${op.path}${op.summary ? `  — ${op.summary}` : ""}`);
  if (ops.length > SEARCH_LIMIT) console.log(`… ${ops.length - SEARCH_LIMIT} more; add words to narrow it`);
}

/** `sky api <METHOD> <path>`: one request; prints the body, exits 1 on an error answer. */
export async function callApi(method: string, path: string, opts: ApiCommandOptions): Promise<void> {
  const verb = method.toUpperCase();
  if (!API_METHODS.includes(verb as (typeof API_METHODS)[number])) throw new Error(`method must be one of ${API_METHODS.join(", ")} or "search"`);
  const body = readData(opts.data);
  if (body !== undefined && verb === "GET") throw new Error("a GET takes no --data; use --query");
  const res = await apiRaw(verb, requestPath(path, opts.query), { body, idempotencyKey: opts.idempotencyKey, universe: opts.workspace });
  const type = res.headers.get("content-type") ?? "";
  if (opts.output) {
    await writeResponseFile(res, opts.output);
    console.error(`${res.status} → ${opts.output}`);
  } else if (/json/.test(type)) {
    const text = await res.text();
    let printed = text;
    try {
      printed = JSON.stringify(JSON.parse(text), null, 2);
    } catch {
      // not JSON after all; print as is
    }
    (res.ok ? console.log : console.error)(printed);
  } else if (/^text\/|xml|csv|markdown/.test(type) || !type) {
    (res.ok ? console.log : console.error)(await res.text());
  } else {
    console.error(`${res.status}: ${type} body (${res.headers.get("content-length") ?? "?"} bytes); pass --output <file> to save it`);
  }
  if (!res.ok && res.status !== 304) process.exitCode = 1;
}

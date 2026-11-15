/**
 * One id per request, carried from the caller (web, Mac, API, MCP, actl) through every hop to the pod, and one
 * troubleshooting line per request that names it with the entry, the client's version, the operation and the outcome.
 * It only observes: nothing here refuses, slows or changes a request.
 *
 * The id is whatever the caller stated in `x-request-id` when it is safe to log, else the trace id Cloud Run's front
 * end already put on the request (so the line joins the platform's own request log), else a new one. Nothing a line
 * holds may be a credential: a stated id shaped like one is replaced, and every free-text field is masked.
 */
import { clientCallOf, clientCallRoute } from "./client-call-telemetry";
import { redactSecretValues } from "./import-redact";

export const REQUEST_ID_HEADER = "x-request-id";

type HeaderReader = Pick<Headers, "get">;

const STATED_ID = /^[A-Za-z0-9._:-]{8,128}$/;
const TRACEPARENT = /^[0-9a-f]{2}-([0-9a-f]{32})-[0-9a-f]{16}-[0-9a-f]{2}$/;
const CLOUD_TRACE = /^([0-9a-f]{32})(?:\/|;|$)/;
const NO_TRACE = /^0+$/;
const MAX_TEXT = 300;
const MASK = "●●●●●";

/** Credentials the shared import patterns do not name, which a log line must not hold either. */
const MORE_SECRETS: readonly RegExp[] = [
  /(?<![A-Za-z0-9_])(whsec_)[A-Za-z0-9_-]{10,}/g,
  /(?<![A-Za-z0-9_])((?:sk|rk|pk)_(?:live|test)_)[A-Za-z0-9]{10,}/g,
  /(?<![A-Za-z0-9_])(asp_)[A-Za-z0-9_-]{16,}/g,
  /((?:token|secret|password|api[_-]?key|authorization|cookie)["']?\s*[:=]\s*["']?)[^\s"'&,;}]{6,}/gi,
];

/** Masks every span shaped like a credential and caps the length, for any text bound for a log line. */
export function redactLogText(text: string): string {
  let out = redactSecretValues(text).text;
  for (const pattern of MORE_SECRETS) out = out.replace(pattern, `$1${MASK}`);
  return out.length > MAX_TEXT ? `${out.slice(0, MAX_TEXT)}…` : out;
}

/** Where the server's request context (`./request-context`) publishes its reader. Kept on the global so code that may
 *  also be bundled for a browser can carry the id without importing Node's AsyncLocalStorage. */
const CURRENT_ID = Symbol.for("agent.request-correlation.current");

type CurrentIdReader = () => string | undefined;

export function publishCurrentRequestId(reader: CurrentIdReader): void {
  (globalThis as { [CURRENT_ID]?: CurrentIdReader })[CURRENT_ID] = reader;
}

/** `{ "x-request-id": id }` inside a server request, `{}` anywhere else, so every call site can spread it. */
export function requestIdHeaders(): Record<string, string> {
  try {
    const id = (globalThis as { [CURRENT_ID]?: CurrentIdReader })[CURRENT_ID]?.();
    return id ? { [REQUEST_ID_HEADER]: id } : {};
  } catch {
    return {};
  }
}

export function mintRequestId(): string {
  return `req_${globalThis.crypto.randomUUID().replaceAll("-", "")}`;
}

/** The trace id the front end gave this request, when it gave one. */
function traceIdOf(headers: HeaderReader): string | null {
  const parent = TRACEPARENT.exec(headers.get("traceparent")?.trim().toLowerCase() ?? "")?.[1];
  if (parent && !NO_TRACE.test(parent)) return parent;
  const cloud = CLOUD_TRACE.exec(headers.get("x-cloud-trace-context")?.trim().toLowerCase() ?? "")?.[1];
  return cloud && !NO_TRACE.test(cloud) ? cloud : null;
}

/** This request's id: the caller's when it can be logged as it is, else the front end's trace id, else a new one. */
export function requestIdFrom(headers: HeaderReader): string {
  const stated = headers.get(REQUEST_ID_HEADER)?.trim() ?? "";
  if (STATED_ID.test(stated) && redactLogText(stated) === stated) return stated;
  return traceIdOf(headers) ?? mintRequestId();
}

export type RequestEntry = "web" | "mac" | "phone" | "mcp" | "actl" | "api";

const STATED_SURFACES = new Set<RequestEntry>(["web", "mac", "phone", "mcp"]);

/**
 * Where a request came in, and the client's version when the client states one. Headers are what the caller states,
 * so this names an entry for troubleshooting and is never an authority.
 */
export function requestEntryOf(headers: HeaderReader): { entry: RequestEntry; version: string | null } {
  const client = clientCallOf(headers, "GET", "/");
  if (client) return { entry: client.client, version: client.version };
  const surface = headers.get("x-agentsky-surface")?.trim().toLowerCase() as RequestEntry | undefined;
  if (surface && STATED_SURFACES.has(surface)) return { entry: surface, version: null };
  if (headers.get("cookie")) return { entry: "web", version: null };
  return { entry: "api", version: null };
}

export interface RequestLine {
  event: "request";
  request_id: string;
  entry: RequestEntry;
  version: string | null;
  /** The operation: method and route, ids blanked, query dropped. */
  operation: string;
  /** The session a session route is about, so a line joins that session's runs and bills. */
  session: string | null;
  status: number;
  duration_ms: number;
  /** The release that answered. */
  release: string | null;
  /** The request ended before the answer was complete: the caller left, or a stream was closed. */
  aborted?: true;
  error?: string;
}

const SESSION_PATH = /\/sessions\/([A-Za-z0-9_-]{1,64})(?:\/|$)/;

/** The troubleshooting line for one finished request. Never throws, never holds a credential. */
export function requestLine(input: {
  requestId: string;
  headers: HeaderReader;
  method: string;
  pathname: string;
  status: number;
  startedAt: number;
  now?: number;
  release?: string | null;
  aborted?: boolean;
  error?: unknown;
}): RequestLine {
  const { entry, version } = requestEntryOf(input.headers);
  const session = SESSION_PATH.exec(input.pathname)?.[1] ?? null;
  const line: RequestLine = {
    event: "request",
    request_id: redactLogText(input.requestId),
    entry,
    version,
    operation: `${input.method.toUpperCase()} ${clientCallRoute(input.pathname)}`,
    session: session && redactLogText(session) === session ? session : null,
    status: input.status,
    duration_ms: Math.max(0, (input.now ?? Date.now()) - input.startedAt),
    release: input.release ? redactLogText(input.release) : null,
  };
  if (input.aborted) line.aborted = true;
  if (input.error !== undefined) line.error = redactLogText(errorText(input.error));
  return line;
}

function errorText(error: unknown): string {
  if (error instanceof Error) return `${error.name}: ${error.message}`;
  try {
    return typeof error === "string" ? error : JSON.stringify(error);
  } catch {
    return String(error);
  }
}

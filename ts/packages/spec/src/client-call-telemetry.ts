/**
 * Per-version call telemetry for the two clients that outlive a deploy: the Mac app and `actl` in a pod. It exists
 * so that an old alias is removed on evidence (no call from any supported version), not on a guess. It only observes:
 * nothing here refuses, slows or changes a request.
 */

export type ClientName = "actl" | "mac";

export interface ClientCall {
  client: ClientName;
  version: string;
  method: string;
  route: string;
}

const MAC_USER_AGENT = /^agentsky-desktop\/([^\s]+)/i;
const VERSION = /^\d+\.\d+\.\d+(?:[-+.][0-9A-Za-z.-]{1,32})?$/;
const UNKNOWN_VERSION = "unknown";
const MAX_SEGMENTS = 6;
const OPAQUE_SEGMENT = /[^a-z_-]/;
const API_VERSION = /^v\d+$/;
const MAX_WORD = 32;

function versionOf(raw: string | null | undefined): string {
  const version = raw?.trim() ?? "";
  return VERSION.test(version) ? version : UNKNOWN_VERSION;
}

/** The path with its ids blanked, so that the number of routes stays small and no id reaches the log. */
export function clientCallRoute(pathname: string): string {
  const segments = pathname.split("/").filter(Boolean);
  const kept = segments.slice(0, MAX_SEGMENTS).map(segment => (API_VERSION.test(segment) || (segment.length <= MAX_WORD && !OPAQUE_SEGMENT.test(segment)) ? segment : ":id"));
  return `/${kept.join("/")}${segments.length > MAX_SEGMENTS ? "/..." : ""}`;
}

/** The call this request is, or null when it comes from neither client. Headers are what the caller states. */
export function clientCallOf(headers: Pick<Headers, "get">, method: string, pathname: string): ClientCall | null {
  const actl = headers.get("x-actl-version");
  if (actl !== null) return { client: "actl", version: versionOf(actl), method, route: clientCallRoute(pathname) };
  const mac = MAC_USER_AGENT.exec(headers.get("user-agent") ?? "");
  if (mac) return { client: "mac", version: versionOf(mac[1]), method, route: clientCallRoute(pathname) };
  return null;
}

export interface ClientCallLine extends ClientCall {
  event: "client_call";
  count: number;
}

export interface ClientCallLogOptions {
  write?: (line: ClientCallLine) => void;
  now?: () => number;
  windowMs?: number;
  maxKeys?: number;
}

const DEFAULT_WINDOW_MS = 15 * 60_000;
const DEFAULT_MAX_KEYS = 2_000;
const OVERFLOW_ROUTE = "<other>";

/**
 * Counts calls per client, version, method and route for one process and writes one JSON line per key and window.
 * The first call of a window writes at once, so a client that was seen always leaves a line even when the process
 * stops before the window ends: a shutdown can lose part of a count, but it cannot turn a real caller into a zero.
 * The rest of a window is written by the first call after it ends; there is no timer, because Cloud Run throttles
 * the CPU between requests. Keys are capped, since the headers and path are whatever the caller sends.
 */
export function createClientCallLog(options: ClientCallLogOptions = {}): (call: ClientCall) => void {
  const write = options.write ?? ((line: ClientCallLine) => console.info(JSON.stringify(line)));
  const now = options.now ?? Date.now;
  const windowMs = options.windowMs ?? DEFAULT_WINDOW_MS;
  const maxKeys = options.maxKeys ?? DEFAULT_MAX_KEYS;
  const keys = new Map<string, { call: ClientCall; startedAt: number; unwritten: number }>();

  return function observe(call) {
    try {
      let key = JSON.stringify([call.client, call.version, call.method, call.route]);
      let counted = call;
      if (!keys.has(key) && keys.size >= maxKeys) {
        counted = { ...call, version: UNKNOWN_VERSION, route: OVERFLOW_ROUTE };
        key = JSON.stringify([counted.client, counted.version, counted.method, counted.route]);
      }
      const at = now();
      const entry = keys.get(key);
      if (!entry) {
        keys.set(key, { call: counted, startedAt: at, unwritten: 0 });
        write({ event: "client_call", ...counted, count: 1 });
      } else if (at - entry.startedAt >= windowMs) {
        write({ event: "client_call", ...counted, count: entry.unwritten + 1 });
        entry.startedAt = at;
        entry.unwritten = 0;
      } else {
        entry.unwritten += 1;
      }
    } catch {
      // Telemetry never fails a request.
    }
  };
}

const observeInProcess = createClientCallLog();

/** Records this request if it comes from the Mac app or `actl`. Safe on every request. */
export function observeClientCall(headers: Pick<Headers, "get">, method: string, pathname: string): void {
  try {
    const call = clientCallOf(headers, method, pathname);
    if (call) observeInProcess(call);
  } catch {
    // Telemetry never fails a request.
  }
}

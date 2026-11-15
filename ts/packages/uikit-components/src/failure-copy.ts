/**
 * What a person reads about a failure, on the web and the Mac (synced as `web-failure-copy.mjs`).
 *
 * A sentence already written for a person is kept: a refusal whose code is on the allow-list below, an error our own
 * code marked with `wordedFailure`, or a plain sentence our own code threw. Everything else (a timeout, an abort, a lost
 * connection, an exception, an API body, a provider's words) never reaches a person: it reads as one plain line that
 * says what to do next. The one action on a failure that can be retried is `TRY_AGAIN`.
 */

/** The label of every retry action on a failure. */
export const TRY_AGAIN = "Try again";

const TOO_LONG = "This took too long. Try again.";
/** The one line for "AgentSky can't be reached", wherever it is said. */
export const OFFLINE = "Can't reach AgentSky. Check your connection and try again.";

/** A failure's sentence beside a retry button: the closing "Try again." (or "and try again.") the button already says
 *  is dropped, so the line and the button never repeat each other. */
export function besideRetry(sentence: string): string {
  return sentence.replace(/ and try again\.$/, ".").replace(/(?<=[.!?]) Try again\.$/, "");
}

/** What failed, by where the failure happened. Each says what to do next. */
export const FAILURE_COPY = {
  general: "Something went wrong. Try again.",
  agents: "Couldn't load agents. Try again.",
  models: "Couldn't load models. Try again.",
  start: "Couldn't start the chat. Try again.",
  save: "Couldn't save the change. Try again.",
  attach: "Couldn't attach the file. Try again.",
  secret: "Couldn't save the credential to Secrets. Try again.",
  reach: "This chat couldn't use this Mac. Try again.",
  lift: "Couldn't move this chat to the cloud. It's still here on this Mac.",
} as const;

export type FailureContext = keyof typeof FAILURE_COPY;

/** Refusals our own API words for a person, by code. Their message is shown as it is. */
export const PERSON_WORDED_CODES: ReadonlySet<string> = new Set([
  "NO_CREDITS",
  "account_already_connected",
  "acp_new_session_required",
  "arena_sealed",
  "browser_asleep",
  "browser_retry_running",
  "browser_unavailable",
  "calendar_not_connected",
  "connection_not_pending",
  "continued_on_mac",
  "creation_pending",
  "creation_unconfirmed",
  "creation_unsettled",
  "delivery_unconfirmed",
  "github_not_connected",
  "github_reconnect_required",
  "harness_unsupported",
  "hook_rules_unavailable",
  "insufficient_credits",
  "invalid_credential",
  "mcp_server_name_collision",
  "mcp_token_rejected",
  "mirror_empty",
  "model_not_on_plan",
  "name_taken",
  "needs_reconnect",
  "not_owner",
  "not_shareable",
  "oauth_server",
  "owner_only",
  "payment_setup_required",
  "plugin_blocked",
  "plugin_disabled",
  "question_changed",
  "question_closed",
  "run_not_retryable",
  "runs_on_mac",
  "session_running",
  "sign_in_cleanup_unavailable",
  "sign_in_required",
  "stop_forbidden",
  "withdraw_forbidden",
  "workspace_payer_required",
  "workspace_wallet_empty",
]);

/** Refusals whose API wording is written for developers: the person reads these fixed words instead. */
export const FIXED_COPY: Readonly<Record<string, string>> = {
  draft_not_saved: "The draft could not be saved. Try again.",
  forbidden: "You don't have access to do this.",
  rate_limited: "Too many tries. Wait a moment and try again.",
  session_archived: "This chat has ended.",
  session_busy: "This chat is busy. Wait for it to finish, then try again.",
  session_terminated: "This chat has ended.",
};

const TIMEOUT_NAMES = new Set(["TimeoutError", "AbortError"]);
const TIMEOUT_CODES = new Set(["ETIMEDOUT", "ESOCKETTIMEDOUT", "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT", "ABORT_ERR"]);
const NETWORK_CODES = new Set(["ECONNREFUSED", "ECONNRESET", "ENOTFOUND", "EAI_AGAIN", "ENETUNREACH", "EHOSTUNREACH", "ENETDOWN", "EPIPE", "UND_ERR_SOCKET"]);
const TIMEOUT_WORDS = /\btime[ds]?[ -]?out\b|\btimeout\b|\baborted\b|\babort(?:ed)?Error\b/i;
const NETWORK_WORDS = /failed to fetch|fetch failed|network ?error|networkerror|network request failed|load failed|internet connection|\boffline\b|ECONNREFUSED|ECONNRESET|ENOTFOUND|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH|socket hang up/i;
/** What gives a message away as written for a developer: code, paths, identifiers, status codes, runtime phrases. */
const MACHINE_WORDS = /[{}<>`=\\|\n]|:\/\/|\/Users\/|\/usr\/|\bE[A-Z]{3,}\b|\bHTTP\b|\b[1-5]\d\d\b|\b(?:undefined|null|NaN)\b|unexpected token|is not a function|is not defined|cannot read prop|\(reading\b|at position|\bJSON\b|\bstack\b|\bspawn\b|command failed|exit code|status code|\bsocket\b|\bSQL\b|\bconstraint\b|\b[a-z]+_[a-z_]+\b|\b[a-z]+[A-Z][A-Za-z]*\b|\w+Error\b|^Error\b|Error:|\bSIG[A-Z]{2,}\b|\bexited with\b|\bwith signal\b/;

type Failure = { name?: unknown; code?: unknown; message?: unknown; worded?: unknown; cause?: unknown };

const fields = (error: unknown): Failure => (error !== null && typeof error === "object" ? (error as Failure) : {});

/** The kind of a failure: it took too long, the network was not there, or anything else. */
export function failureKind(error: unknown): "timeout" | "network" | "other" {
  const seen = new Set<unknown>();
  for (let current: unknown = error; current != null && !seen.has(current); current = fields(current).cause) {
    seen.add(current);
    const { name, code, message } = typeof current === "object" ? fields(current) : { name: undefined, code: undefined, message: current };
    const text = typeof message === "string" ? message : "";
    if ((typeof name === "string" && TIMEOUT_NAMES.has(name)) || (typeof code === "string" && TIMEOUT_CODES.has(code)) || TIMEOUT_WORDS.test(text)) return "timeout";
    if ((typeof code === "string" && NETWORK_CODES.has(code)) || NETWORK_WORDS.test(text)) return "network";
    if (typeof current !== "object") break;
  }
  return "other";
}

/**
 * Whether `text` reads as a sentence written for a person: a capital, a full stop, and nothing a developer wrote for a
 * developer (code, paths, identifiers, status codes, runtime phrases, a timeout or the network).
 */
export function looksWorded(text: unknown): text is string {
  if (typeof text !== "string") return false;
  const words = text.trim();
  return words.length >= 8 && words.length <= 300 && /^[A-Z]/.test(words) && /[.?!…]$/.test(words)
    && !MACHINE_WORDS.test(words) && failureKind(words) === "other";
}

/** An error carrying a sentence our own code wrote for a person; `failureCopy` keeps it. */
export function wordedFailure(message: string, code?: string): Error & { worded: true; code?: string } {
  return Object.assign(new Error(message), { worded: true as const }, code ? { code } : {});
}

/** The sentence a refusal or our own code already wrote for a person, or null when there is none to keep. */
export function keptWords(error: unknown): string | null {
  if (typeof error === "string") return looksWorded(error) ? error : null;
  const { name, code, message, worded } = fields(error);
  if (typeof code === "string" && Object.hasOwn(FIXED_COPY, code)) return FIXED_COPY[code];
  if (typeof message !== "string" || !message.trim()) return null;
  if (typeof code === "string" && PERSON_WORDED_CODES.has(code)) return message;
  if (worded === true) return message;
  const ours = (name === undefined || name === "Error") && (code === undefined || code === "failed");
  return ours && looksWorded(message) ? message : null;
}

/**
 * What a person reads about `error`: the sentence a refusal or our own code already wrote for a person, or a plain
 * line that says what to do next. Never an exception's message, an API body or a provider's words.
 *
 * @param error Whatever was caught: an Error, a DOMException, a refusal `{ code, message }` or a string.
 * @param context Where it failed, which picks the line for anything without its own words: a key of `FAILURE_COPY`, or
 *   the surface's own sentence.
 */
export function failureCopy(error: unknown, context: FailureContext | (string & {}) = "general"): string {
  const kept = keptWords(error);
  if (kept) return kept;
  const kind = failureKind(error);
  if (kind === "timeout") return TOO_LONG;
  if (kind === "network") return OFFLINE;
  if (Object.hasOwn(FAILURE_COPY, context)) return FAILURE_COPY[context as FailureContext];
  return context || FAILURE_COPY.general;
}

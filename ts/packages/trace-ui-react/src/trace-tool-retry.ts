import { traceWordingFamily } from "./activity-lines/index";
import { traceActionSentence } from "./trace-tool-wording";
import { traceObject } from "./trace-tool-object";
import { heredocCommandIdentity } from "./tool-summary-helpers";

/** The shape any surface has in hand when it is deciding about a retry: what
 *  the call is, what it was given, how far it has got, and whether it failed. */
export type RetryCandidate = {
  name: string;
  rawName?: string | undefined;
  input?: Record<string, unknown> | undefined;
  status?: string | undefined;
  failure: unknown | null;
  retryCount?: number;
};

/** An attempt that has not finished yet. Its outcome is not knowable, and in
 *  particular the absence of a failure does not mean it worked. */
function wasCancelled(call: RetryCandidate): boolean {
  return (call.failure as { cancelled?: unknown } | null)?.cancelled === true;
}

function inFlight(call: RetryCandidate): boolean {
  return call.status === "streaming" || call.status === "executing";
}

/** What this call is doing, independent of how the row will word it.
 *
 *  Deliberately NOT the rendered sentence: that is clamped for display, so two
 *  long commands sharing a prefix would compare equal and the second would be
 *  folded away as a retry of the first. The heredoc body is dropped for the
 *  same reason the title drops it — a corrected payload is what an agent
 *  changes between attempts at one action — but everything else is compared at
 *  full length. */
function actionKey(call: RetryCandidate): string {
  const object = traceObject(call.name, call.input ?? {});
  const shaped = traceWordingFamily(call) === "terminal" ? heredocCommandIdentity(object) : object;
  return `${call.name}\u0000${(call.rawName ?? "").trim().toLowerCase()}\u0000${shaped}`;
}

/** Two calls a reader would see as the same action: the same tool, doing the
 *  same thing. Payloads carried in a heredoc may differ, because an agent that
 *  corrects its document and tries again is still trying the same thing. */
export function sameAction(previous: RetryCandidate, call: RetryCandidate): boolean {
  if (previous.name !== call.name) return false;
  return actionKey(previous) === actionKey(call);
}

/** True when `call` is another go at what `previous` just failed to do. */
export function isRetryOf(previous: RetryCandidate | null, call: RetryCandidate): boolean {
  return previous !== null && previous.failure !== null && sameAction(previous, call);
}

/** Whether a stretch of work ended up failed, given its calls in order with
 *  anything drawn between them left out: a failure the very next call retried,
 *  and a call that was only cancelled, do not count. */
export function hasUnrecoveredFailure(calls: readonly RetryCandidate[]): boolean {
  return calls.some((call, index) => {
    if (call.failure === null || wasCancelled(call)) return false;
    const next = calls[index + 1];
    return !(next && isRetryOf(call, next));
  });
}

/** What a folded retry run says about itself. The count is the attempts that
 *  failed, so the first try plus N retries. An attempt still running is not
 *  reported as a success: until it finishes, all that is true is which attempt
 *  it is. */
export function retryNote(retries: number, outcome: "cancelled" | "failed" | "running" | "succeeded"): string | null {
  if (retries < 1) return null;
  if (outcome === "running") return `Attempt ${retries + 1}…`;
  const times = `${retries} ${retries === 1 ? "retry" : "retries"}`;
  if (outcome === "cancelled") return `Cancelled after ${times}`;
  return outcome === "failed" ? `Failed after ${times}` : `Succeeded after ${times}`;
}

function outcomeOf(call: RetryCandidate): "cancelled" | "failed" | "running" | "succeeded" {
  if (wasCancelled(call)) return "cancelled";
  if (call.failure !== null) return "failed";
  return inFlight(call) ? "running" : "succeeded";
}

/** The note for a row that has already absorbed its retries. */
export function retryNoteFor(call: RetryCandidate): string | null {
  return retryNote(call.retryCount ?? 0, outcomeOf(call));
}

/** A run of adjacent calls at one action, where every attempt but the last
 *  failed. Anything else — one call, or several distinct actions — is not a
 *  retry run and keeps the ordinary presentation. */
export function isRetryRun(calls: readonly RetryCandidate[]): boolean {
  if (calls.length < 2) return false;
  return calls.every(
    (call, index) =>
      (index === 0 || sameAction(calls[index - 1]!, call)) &&
      (index === calls.length - 1 || call.failure !== null),
  );
}

/** One line for a folded retry run: the action, and where it has got to. */
export function retryRunSummary(calls: readonly RetryCandidate[]): string | null {
  if (!isRetryRun(calls)) return null;
  const last = calls[calls.length - 1]!;
  const note = retryNote(calls.length - 1, outcomeOf(last));
  if (!note) return null;
  const sentence = traceActionSentence({
    name: last.name,
    rawName: last.rawName,
    input: last.input ?? {},
  });
  return `${sentence} · ${note}`;
}

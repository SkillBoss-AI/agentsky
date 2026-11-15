// @agent/trace-store — the transcript fold Web and Mac share.
//
// Import-free and framework-free: desktop/ui/scripts/sync-web-transcript-core.js
// generates the Mac's copy (desktop/ui/src/web-transcript-core.mjs), and
// `npm run check:web` fails when that copy drifts. Everything here decides what
// one session event does to a transcript; each side's reducer
// (trace-store/src/reducer.ts on the Web, desktop/ui/src/thread.mjs on the Mac)
// applies these decisions to its own item shape and nothing else.
// docs/agent-use/architecture/transcript-reducers.md has the rulings.

/**
 * The next text of a tool call's input while the model is still writing it, or null when this chunk cannot be applied.
 * A call this reader has not seen must start at offset 0, a chunk must continue the text exactly, and a call already
 * given its result takes no more input. `known` is what the reader holds about the call, or null if nothing.
 */
export function foldToolInput(
  known: {text: string | undefined; finished: boolean} | null,
  chunk: unknown,
  offset: unknown,
): string | null {
  if (typeof chunk !== 'string' || !chunk) return null;
  if (!known) return offset === 0 ? chunk : null;
  if (known.finished || known.text === undefined || known.text.length !== offset) return null;
  return known.text + chunk;
}

// ---------------------------------------------------------------------------
// History pages. One size on every surface, so a thread opens on the same
// stretch of history on the Web and on the Mac.
// ---------------------------------------------------------------------------

/**
 * How many events a thread reads newest-first when it opens; anything older loads on request. The Web reads it
 * (agent-use web-transcript TAIL_EVENTS) and the Mac's main process holds its own constant equal to it
 * (desktop/src/main/session-history.js, pinned by desktop/ui/test/session-history.test.js). Small because one
 * mirrored turn can be 384 KiB.
 */
export const HISTORY_TAIL_EVENTS = 144;

// ---------------------------------------------------------------------------
// Words. The Mac looks each of these up in the same zh catalog as the web.
// ---------------------------------------------------------------------------

export const TRANSCRIPT_WORDS = {
  thinking: 'Thinking…',
  working: 'Working…',
  waiting: 'Waiting…',
  retrying: 'Retrying…',
  stopping: 'Stopping…',
  stopped: 'Stopped',
  agentError: 'The agent hit an error.',
} as const;

/** What a person reads when a turn ends for a reason other than finishing. */
export const STOP_REASON_WORDS: Readonly<Record<string, string>> = {
  retries_exhausted: 'The agent ran into an error and stopped. Send a message to try again.',
  provider_lost: "The agent's machine was lost. Send a message to continue.",
  budget_reached: 'Paused: this chat reached its budget. Calls already running may exceed it.',
};

/** The words for an agent's own status level, or null when the level says nothing. */
export function statusLevelWords(level: unknown, text?: unknown): string | null {
  if (typeof text === 'string' && text.trim()) return text.trim();
  if (level === 'thinking') return TRANSCRIPT_WORDS.thinking;
  if (level === 'working') return TRANSCRIPT_WORDS.working;
  if (level === 'waiting') return TRANSCRIPT_WORDS.waiting;
  return null;
}

// ---------------------------------------------------------------------------
// Run attribution (RFC-0184 F08/F19). Several people's Agents can run in one
// Session at once; every row says which run it belongs to, and a call id only
// pairs with a result of the same run.
// ---------------------------------------------------------------------------

type Loose = {[key: string]: unknown};

const text = (value: unknown): string | null => (typeof value === 'string' && value ? value : null);

/** The run an event belongs to, from `run_id` (the platform's field), `runId`, or a run record's id. Null when unnamed. */
export function eventRunId(event: unknown): string | null {
  if (!event || typeof event !== 'object') return null;
  const e = event as Loose;
  const run = e.run && typeof e.run === 'object' ? (e.run as Loose) : null;
  return text(e.run_id) ?? text(e.runId) ?? text(run?.run_id) ?? text(run?.id);
}

/** The Agent an event's run belongs to, or null. */
export function eventAgentId(event: unknown): string | null {
  if (!event || typeof event !== 'object') return null;
  const e = event as Loose;
  return text(e.agent_id) ?? (eventRunId(event) ? text(e.agentId) : null);
}

/** Whether a row of run `rowRun` belongs to the same stream as an event of run `eventRun`. An unnamed run matches any. */
export function sameRun(rowRun: string | null | undefined, eventRun: string | null | undefined): boolean {
  return !rowRun || !eventRun || rowRun === eventRun;
}

/** A tool call's identity within the Session: call ids repeat across runs, so a named run namespaces it. */
export function runCallKey(callId: string, runId: string | null | undefined): string {
  return runId ? `${runId}:${callId}` : callId;
}

// ---------------------------------------------------------------------------
// The rulings on the ten known differences (transcript-rulings.json holds one
// expected answer for both sides).
// ---------------------------------------------------------------------------

/** What a `session.error` does. A retrying one only relabels the turn; any other ends it with an error row. */
export type SessionErrorEffect =
  | {kind: 'question-reply'}
  | {kind: 'retrying'; words: string}
  | {kind: 'terminal'; words: string; code: string | null};

export function sessionErrorEffect(error: unknown): SessionErrorEffect {
  const e = error && typeof error === 'object' ? (error as Loose) : {};
  if (e.type === 'acp_question_reply_failed' && e.retry_status === 'retrying') return {kind: 'question-reply'};
  const message = typeof e.message === 'string' ? e.message.trim() : '';
  if (e.retry_status === 'retrying') return {kind: 'retrying', words: message || TRANSCRIPT_WORDS.retrying};
  return {kind: 'terminal', words: message || TRANSCRIPT_WORDS.agentError, code: text(e.code) ?? text(e.type)};
}

/**
 * How far a turn got when it ended without a final reply, by why it ended: stopped by the person, at a step or
 * output limit, or with nothing written. Each has words for no steps, one step and `{count}` steps.
 */
export const UNFINISHED_WORDS: Readonly<Record<'stopped' | 'cap' | 'empty', readonly [string, string, string]>> = {
  stopped: [
    'Stopped before taking any steps.',
    'Stopped after 1 step, before a final reply. Send a message to continue.',
    'Stopped after {count} steps, before a final reply. Send a message to continue.',
  ],
  cap: [
    'Reached its limit before replying. Send a message to let it continue.',
    'Reached its limit after 1 step, before a final reply. Send a message to let it continue.',
    'Reached its limit after {count} steps, before a final reply. Send a message to let it continue.',
  ],
  empty: [
    'Ended without a reply. Send a message to try again.',
    'Ended after 1 step without a written reply. Ask it to sum up what it did.',
    'Ended after {count} steps without a written reply. Ask it to sum up what it did.',
  ],
};

/** A transcript note: words from the shared catalog, and the values its `{name}` placeholders take. */
export type TranscriptNote = {words: string; params?: Record<string, number>};

/**
 * The note an idle with this stop reason leaves in the transcript, or null for none. An `unfinished` stop reason
 * (`{ type: 'unfinished', cause, steps }`) says how far the turn got before it ended without a final reply.
 */
export function stopReasonNote(stopReason: unknown): TranscriptNote | null {
  const reason = stopReason && typeof stopReason === 'object' ? (stopReason as Loose) : null;
  const type = reason?.type;
  if (type === 'unfinished') {
    const words = UNFINISHED_WORDS[reason?.cause as keyof typeof UNFINISHED_WORDS];
    if (!words) return null;
    const steps = typeof reason?.steps === 'number' && Number.isFinite(reason.steps) ? Math.max(0, Math.floor(reason.steps)) : 0;
    return steps > 1 ? {words: words[2], params: {count: steps}} : {words: words[steps]};
  }
  const words = typeof type === 'string' ? STOP_REASON_WORDS[type] ?? null : null;
  return words ? {words} : null;
}

/** The words of `stopReasonNote`, without the values of its placeholders. */
export function stopReasonWords(stopReason: unknown): string | null {
  return stopReasonNote(stopReason)?.words ?? null;
}

/**
 * Whether an `agent.status` ends the turn. Only `session.status_idle` ends a turn the platform said was running; an
 * agent's own idle ends only a turn this reader inferred from agent events (no `session.status_running` seen).
 */
export function agentStatusEndsTurn(level: unknown, inferred: boolean): boolean {
  return inferred && (level === 'idle' || level === 'done');
}

/** Every person message is conversation, whichever channel it came from (Slack, email, the Mac or the web). */
export function showsUserMessage(_event: unknown): boolean {
  return true;
}

/** The outcome a `question.<outcome>` event reports, or null for another event. */
export function questionOutcomeOf(event: unknown): {outcome: 'expired' | 'withdrawn' | 'reassigned'; callId: string | null; messageId: string | null; requiredUserId: string | null; at: string | null} | null {
  if (!event || typeof event !== 'object') return null;
  const e = event as Loose;
  const outcome = e.type === 'question.expired' ? 'expired' : e.type === 'question.withdrawn' ? 'withdrawn' : e.type === 'question.reassigned' ? 'reassigned' : null;
  if (!outcome) return null;
  return {
    outcome,
    callId: text(e.callId) ?? text(e.call_id) ?? text(e.request_id),
    messageId: text(e.questionMessageId) ?? text(e.question_message_id),
    requiredUserId: text(e.requiredUserId) ?? text(e.required_user_id),
    at: text(e.at),
  };
}

/** A question's arguments after an outcome: withdrawn cancels it, expired closes it, reassigned readdresses it. */
export function applyQuestionOutcome<Args extends Loose>(args: Args, outcome: NonNullable<ReturnType<typeof questionOutcomeOf>>): Args {
  if (outcome.outcome === 'withdrawn') return {...args, cancelledAt: (args.cancelledAt as string | undefined) ?? outcome.at ?? new Date(0).toISOString()};
  if (outcome.outcome === 'expired') {
    // The deadline has passed by the platform's clock: a reader whose own clock disagrees still reads it closed.
    const at = outcome.at ?? new Date(0).toISOString();
    const due = typeof args.expiresAt === 'string' && Date.parse(args.expiresAt) <= Date.parse(at) ? args.expiresAt : at;
    return {...args, expiresAt: due, expired: true};
  }
  return outcome.requiredUserId ? {...args, requiredUserId: outcome.requiredUserId} : args;
}

// ---------------------------------------------------------------------------
// Run streams: which runs of the Session are active, and how each ended.
// ---------------------------------------------------------------------------

export type RunStreamState = 'active' | 'stopping' | 'completed' | 'failed' | 'stopped';

export type RunStream = {
  runId: string;
  agentId: string | null;
  initiatorUserId: string | null;
  state: RunStreamState;
  /** The error words a failed run ended with. */
  error?: string;
};

/** Active runs as Session GET lists them (`execution.active_runs`). */
export type ActiveRunRecord = {run_id: string; status?: string; initiator_user_id?: string | null; agent_id?: string | null};

const OPEN: ReadonlySet<RunStreamState> = new Set(['active', 'stopping']);

/** Whether a run still holds work a stop can end. */
export function runIsOpen(run: Pick<RunStream, 'state'>): boolean {
  return OPEN.has(run.state);
}

function putRun(runs: readonly RunStream[], runId: string, change: (run: RunStream | undefined) => RunStream | null): readonly RunStream[] {
  const index = runs.findIndex(run => run.runId === runId);
  const next = change(index === -1 ? undefined : runs[index]);
  if (!next) return runs;
  if (index === -1) return [...runs, next];
  const prev = runs[index]!;
  if (prev.state === next.state && prev.agentId === next.agentId && prev.initiatorUserId === next.initiatorUserId && prev.error === next.error) return runs;
  const copy = runs.slice();
  copy[index] = next;
  return copy;
}

const fresh = (runId: string, event: unknown): RunStream => ({runId, agentId: eventAgentId(event), initiatorUserId: null, state: 'active'});

/**
 * Fold one event into the Session's run streams. Events that name a run (`run_id`) open it, a named `user.interrupt`
 * marks it stopping, a named terminal `session.error` fails it, and a named idle settles it (stopped when it was
 * being stopped). An unnamed idle or terminate settles every open run: the Session as a whole went quiet.
 */
export function foldRunStreams(runs: readonly RunStream[], event: unknown): readonly RunStream[] {
  if (!event || typeof event !== 'object') return runs;
  const e = event as Loose;
  const type = e.type;
  const runId = eventRunId(event);
  const actor = e.actor && typeof e.actor === 'object' ? text((e.actor as Loose).id) : null;
  if (type === 'user.interrupt') {
    if (e.all === true || !runId) {
      if (e.all !== true) return runs;
      return runs.map(run => (runIsOpen(run) ? {...run, state: 'stopping' as const} : run));
    }
    return putRun(runs, runId, run => (run && !runIsOpen(run) ? null : {...(run ?? fresh(runId, event)), state: 'stopping'}));
  }
  if (type === 'session.status_idle' || type === 'session.status_terminated') {
    const settle = (run: RunStream): RunStream => (run.state === 'stopping' ? {...run, state: 'stopped'} : run.state === 'active' ? {...run, state: 'completed'} : run);
    if (!runId) return runs.some(runIsOpen) ? runs.map(settle) : runs;
    return putRun(runs, runId, run => (run ? settle(run) : null));
  }
  if (!runId) return runs;
  if (type === 'session.error') {
    const effect = sessionErrorEffect(e.error);
    if (effect.kind !== 'terminal') return runs;
    return putRun(runs, runId, run => ({...(run ?? fresh(runId, event)), state: 'failed', error: effect.words}));
  }
  if (typeof type === 'string' && (type.startsWith('agent.') || type === 'user.message' || type === 'session.status_running')) {
    return putRun(runs, runId, run => {
      const base = run ?? fresh(runId, event);
      const initiatorUserId = base.initiatorUserId ?? (type === 'user.message' ? actor : null);
      const agentId = base.agentId ?? eventAgentId(event);
      // A new turn of an ended run (a steer, a retry under the same id) opens it again.
      const state = runIsOpen(base) || type === 'user.message' || type === 'session.status_running' ? (base.state === 'stopping' ? 'stopping' : 'active') : base.state;
      return {...base, agentId, initiatorUserId, state};
    });
  }
  return runs;
}

/**
 * The platform's list of active runs is the truth for which runs are open: a listed run is open (with its initiator
 * and Agent), and an open run the list no longer names has ended (stopped when it was being stopped).
 */
export function mergeActiveRuns(runs: readonly RunStream[], active: readonly ActiveRunRecord[] | null | undefined): readonly RunStream[] {
  if (!Array.isArray(active)) return runs;
  const listed = new Map(active.filter(run => run && typeof run.run_id === 'string').map(run => [run.run_id, run]));
  let next = runs.map((run): RunStream => {
    const record = listed.get(run.runId);
    if (record) {
      return {...run, agentId: run.agentId ?? text(record.agent_id), initiatorUserId: run.initiatorUserId ?? text(record.initiator_user_id),
        state: record.status === 'stopping' ? 'stopping' : run.state === 'stopping' ? 'stopping' : 'active'};
    }
    return run.state === 'stopping' ? {...run, state: 'stopped'} : run.state === 'active' ? {...run, state: 'completed'} : run;
  });
  for (const [runId, record] of listed) {
    if (next.some(run => run.runId === runId)) continue;
    next = [...next, {runId, agentId: text(record.agent_id), initiatorUserId: text(record.initiator_user_id), state: record.status === 'stopping' ? 'stopping' : 'active'}];
  }
  return next;
}

/** The Session reads running while it says so, or while any run of it is active. */
export function sessionRunning(status: unknown, runs: readonly (RunStream | ActiveRunRecord)[] | null | undefined): boolean {
  if (status === 'running' || status === 'provisioning') return true;
  return Array.isArray(runs) && runs.some(run => ('runId' in run ? runIsOpen(run) : typeof run.run_id === 'string'));
}

// ---------------------------------------------------------------------------
// Who may do what to a run (the F20 stop policy and the run.retry rule, as the
// server enforces them; the client only decides what to draw).
// ---------------------------------------------------------------------------

export type RunViewer = {userId: string | null; sessionOwnerId: string | null; workspaceRole?: string | null};

/** Session owners and workspace owners/admins stop every run at once; nobody else is offered "Stop all". */
export function mayStopAll(viewer: RunViewer): boolean {
  if (!viewer.userId) return false;
  return viewer.userId === viewer.sessionOwnerId || viewer.workspaceRole === 'owner' || viewer.workspaceRole === 'admin';
}

/** A run's initiator, the Session owner or a workspace owner/admin may stop it. */
export function mayStopRun(viewer: RunViewer, run: Pick<RunStream, 'initiatorUserId'>): boolean {
  if (!viewer.userId) return false;
  return run.initiatorUserId === viewer.userId || mayStopAll(viewer);
}

/** Only the person who started a failed or stopped run may retry it. */
export function mayRetryRun(viewer: RunViewer, run: Pick<RunStream, 'initiatorUserId' | 'state'>): boolean {
  return Boolean(viewer.userId) && run.initiatorUserId === viewer.userId && (run.state === 'failed' || run.state === 'stopped');
}

/**
 * Whether the composer offers its one Stop to this reader: a Session with no open run, whoever reads it, or one of whose
 * open runs the reader may stop (`mayStopRun`). A member who started none of the open runs, and neither owns the
 * Session nor administers the workspace, is not offered a Stop that the platform would refuse.
 */
export function viewerMayStop(viewer: RunViewer, runs: readonly RunStream[]): boolean {
  const open = runs.filter(runIsOpen);
  return open.length === 0 || open.some(run => mayStopRun(viewer, run));
}

/** The controls a run's stream shows: Stop on an open run, Retry on a failed or stopped run its initiator reads. */
export function runControls(viewer: RunViewer, runs: readonly RunStream[]): {stop: string[]; stopAll: boolean; retry: string[]} {
  const open = runs.filter(runIsOpen);
  return {
    // Stop is offered on every open run: a stop the policy refuses shows the server's own words.
    stop: open.filter(run => run.state === 'active').map(run => run.runId),
    stopAll: open.length > 1 && mayStopAll(viewer),
    retry: runs.filter(run => mayRetryRun(viewer, run)).map(run => run.runId),
  };
}

/** The server's words for a refused run control (`{error: {message}}` or a plain message), else the fallback. */
export function refusalWords(body: unknown, fallback: string): string {
  if (body && typeof body === 'object') {
    const b = body as Loose;
    const error = b.error && typeof b.error === 'object' ? (b.error as Loose) : null;
    const message = text(error?.message) ?? text(b.message) ?? (typeof b.error === 'string' ? b.error : null);
    if (message && message.trim()) return message.trim();
  }
  return typeof body === 'string' && body.trim() ? body.trim() : fallback;
}

/** Server lifecycle boundaries for one turn. Null means the event arrived
 * without a usable timestamp; an absent property means it has not arrived. */
export type SessionActivityTurn = {
  readonly runningAt?: number | null;
  readonly idleAt?: number | null;
};

/** Serializable state shared by server hydration and live stream consumers. */
export type SessionActivity = {
  readonly turns: Readonly<Record<string, SessionActivityTurn>>;
  /** Archive is not an engine idle boundary, but proves an open interval is
   * missing its end. Retained so later catch-up can repair the missing idle. */
  readonly terminatedAt?: number | null;
  /** Latest boundary that named no turn. It cannot be timed, but it proves
   * work happened then, so an open interval that started earlier is not
   * known to be current. Null once such a boundary had no usable timestamp. */
  readonly unpairedAt?: number | null;
};

export const EMPTY_SESSION_ACTIVITY: SessionActivity = {turns: {}};

type ActivityEvent = {
  type: string;
  id?: string | null;
  messageId?: string | null;
  at?: string;
};

function timestamp(at: string | undefined): number | null {
  const parsed = typeof at === 'string' ? Date.parse(at) : NaN;
  return Number.isFinite(parsed) ? parsed : null;
}

/** Keep the first valid server timestamp: live and catch-up copies have the
 * same identity but persistence can move the latter's timestamp slightly. */
export function applySessionActivityEvent(activity: SessionActivity, event: ActivityEvent): SessionActivity {
  if (event.type === 'session.status_terminated') {
    if (activity.terminatedAt != null) return activity;
    const terminatedAt = timestamp(event.at);
    return activity.terminatedAt === terminatedAt ? activity : {...activity, terminatedAt};
  }
  const boundary = event.type === 'session.status_running' ? 'runningAt'
    : event.type === 'session.status_idle' ? 'idleAt' : null;
  if (!boundary) return activity;

  // A mark id is `<messageId>#running` / `<messageId>#idle`: the user message
  // whose run the boundary belongs to pairs the two.
  const suffix = boundary === 'runningAt' ? '#running' : '#idle';
  const id = [event.id, event.messageId].find(value => typeof value === 'string' && value.endsWith(suffix));
  const turnId = id?.slice(0, -suffix.length);
  if (!turnId) {
    const at = timestamp(event.at);
    if (activity.unpairedAt === null) return activity;
    if (at === null) return {...activity, unpairedAt: null};
    return activity.unpairedAt !== undefined && activity.unpairedAt >= at ? activity : {...activity, unpairedAt: at};
  }

  const previous = Object.prototype.hasOwnProperty.call(activity.turns, turnId) ? activity.turns[turnId] : undefined;
  if (previous?.[boundary] != null) return activity;
  const at = timestamp(event.at);
  if (previous?.[boundary] === at) return activity;
  return {...activity, turns: {...activity.turns, [turnId]: {...previous, [boundary]: at}}};
}

type Interval = {start: number; end: number | null};

function intervals(activity: SessionActivity): Interval[] {
  const result: Interval[] = [];
  let open: number | undefined;
  let laterWork = activity.terminatedAt === undefined && activity.unpairedAt !== null ? activity.unpairedAt ?? -Infinity : Infinity;
  for (const turn of Object.values(activity.turns)) {
    if (turn.runningAt == null) {
      laterWork = typeof turn.idleAt === 'number' ? Math.max(laterWork, turn.idleAt) : Infinity;
      continue;
    }
    laterWork = Math.max(laterWork, turn.runningAt);
    if (turn.idleAt === undefined) {
      if (open === undefined || turn.runningAt > open) open = turn.runningAt;
    } else if (turn.idleAt !== null && turn.idleAt >= turn.runningAt) {
      result.push({start: turn.runningAt, end: turn.idleAt});
    }
  }
  if (open !== undefined && open >= laterWork) result.push({start: open, end: null});
  return result.sort((a, b) => a.start - b.start);
}

/** Sum running→idle intervals plus the current running interval. Idle gaps,
 * overlapping boundaries, optimistic sends, and receipt durations add no time.
 * Turns that cannot be timed are left out, so the sum is a floor when any
 * boundary is missing; null only when no turn can be timed at all. */
export function sessionActivityDuration(activity: SessionActivity, now: number): number | null {
  const ranges = intervals(activity);
  if (ranges.length === 0) return null;
  let duration = 0;
  let coveredUntil = -Infinity;
  for (const {start, end} of ranges) {
    if (end === null && !Number.isFinite(now)) return null;
    const until = end ?? Math.max(start, now);
    duration += Math.max(0, until - Math.max(start, coveredUntil));
    coveredUntil = Math.max(coveredUntil, until);
  }
  return duration;
}

/** The timestamp for the current turn timer, independent of optimistic UI. */
export function sessionActivityStartedAt(activity: SessionActivity): number | null {
  return intervals(activity).find(interval => interval.end === null)?.start ?? null;
}

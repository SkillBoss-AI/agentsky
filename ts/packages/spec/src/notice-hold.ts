import type { NoticeKind } from "./notifications";

/** A daily window, in the person's own time zone, in which non-urgent news waits. `start` and `end` are `HH:MM`; a window may cross midnight. */
export type QuietHours = { start: string; end: string; timeZone: string };

/** How non-urgent news is gathered into one message: on each whole hour, or once a day when the person's clock reads `at` (`HH:MM`). */
export type NoticeDigest = { every: "hour" } | { every: "day"; at: string; timeZone: string };

/** What holds news back: a daily quiet window, a one-off snooze and a digest. None of them holds `needs_you`. */
export type NoticeHold = { quietHours: QuietHours | null; snoozeUntil: string | null; digest?: NoticeDigest | null };

export const NO_HOLD: NoticeHold = { quietHours: null, snoozeUntil: null };

/**
 * The kinds that may wait: news that a task finished. `needs_you` is urgent: a person is waiting on it, so nothing
 * holds it back. Shared tasks are announced as `needs_you`, so they are not held either.
 */
export const HOLDABLE_KINDS: readonly NoticeKind[] = ["done"];

const CLOCK = /^([01]\d|2[0-3]):([0-5]\d)$/;

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone: string): Intl.DateTimeFormat {
  let found = formatters.get(timeZone);
  if (!found) {
    found = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
    formatters.set(timeZone, found);
  }
  return found;
}

/** Whether a quiet window is well formed: two clock times that differ, and a time zone the runtime knows. */
export function validQuietHours(value: QuietHours): boolean {
  if (!CLOCK.test(value.start) || !CLOCK.test(value.end) || value.start === value.end) return false;
  try {
    formatter(value.timeZone);
    return true;
  } catch {
    return false;
  }
}

function minutesIn(date: Date, timeZone: string): number {
  const parts = formatter(timeZone).formatToParts(date);
  const read = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? "0");
  return read("hour") * 60 + read("minute");
}

function clockMinutes(value: string): number {
  const [hours, minutes] = value.split(":").map(Number);
  return (hours ?? 0) * 60 + (minutes ?? 0);
}

function inside(minute: number, start: number, end: number): boolean {
  return start < end ? minute >= start && minute < end : minute >= start || minute < end;
}

/** The first whole minute at or after `now`'s minute when the clock in `timeZone` reads `clock`, corrected once for a clock change. */
function nextClock(now: Date, timeZone: string, clock: number): Date {
  const minute = new Date(Math.floor(now.getTime() / 60_000) * 60_000);
  const local = minutesIn(minute, timeZone);
  const candidate = new Date(minute.getTime() + (((clock - local) % 1440) + 1440) % 1440 * 60_000);
  const drift = ((((minutesIn(candidate, timeZone) - clock) % 1440) + 1440 + 720) % 1440) - 720;
  return new Date(candidate.getTime() - drift * 60_000);
}

/** The first whole minute at or after `now` when the window has ended. */
function quietEnd(now: Date, window: QuietHours, start: number, end: number): Date {
  let candidate = nextClock(now, window.timeZone, end);
  // The end time may not exist that day (it fell in a skipped hour): the window then ends when the clock jumps past it.
  for (let step = 0; step < 60 && inside(minutesIn(candidate, window.timeZone), start, end); step += 1) {
    candidate = new Date(candidate.getTime() + 60_000);
  }
  return candidate;
}

/** Whether a digest is well formed: every hour, or every day at a clock time in a time zone the runtime knows. */
export function validDigest(value: NoticeDigest): boolean {
  if (value.every === "hour") return true;
  if (value.every !== "day" || !CLOCK.test(value.at)) return false;
  try {
    formatter(value.timeZone);
    return true;
  } catch {
    return false;
  }
}

/** When the next digest goes out: the next whole hour, or the next minute the person's clock reads its time. The current minute counts, so a digest that is due now is `now`'s minute. */
export function nextDigestAt(digest: NoticeDigest, now: Date): Date {
  const minute = Math.floor(now.getTime() / 60_000) * 60_000;
  if (digest.every === "hour") return new Date(Math.ceil(minute / 3_600_000) * 3_600_000);
  return nextClock(now, digest.timeZone, clockMinutes(digest.at));
}

/**
 * When a notice of this kind may be delivered: null if it can go now, otherwise the first moment the hold ends.
 * Urgent kinds are never held. A snooze, a quiet window and a digest can all apply; the latest end wins, so a snooze
 * that ends inside the quiet window does not let a notice through early, and a digest due inside it waits for its end.
 */
export function noticeHeldUntil(hold: NoticeHold, kind: NoticeKind, now: Date): Date | null {
  if (!HOLDABLE_KINDS.includes(kind)) return null;
  let until: Date | null = null;
  if (hold.snoozeUntil) {
    const end = new Date(hold.snoozeUntil);
    if (!Number.isNaN(end.getTime()) && end > now) until = end;
  }
  const window = hold.quietHours;
  if (window && validQuietHours(window)) {
    const start = clockMinutes(window.start);
    const end = clockMinutes(window.end);
    if (inside(minutesIn(now, window.timeZone), start, end)) {
      const moment = quietEnd(now, window, start, end);
      if (!until || moment > until) until = moment;
    }
  }
  if (hold.digest && validDigest(hold.digest)) {
    const moment = nextDigestAt(hold.digest, now);
    if (moment > now && (!until || moment > until)) until = moment;
  }
  return until;
}

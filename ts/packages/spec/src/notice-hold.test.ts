import { describe, expect, it } from "vitest";

import { NO_HOLD, nextDigestAt, noticeHeldUntil, validDigest, validQuietHours } from "./notice-hold";

const night = { start: "22:00", end: "08:00", timeZone: "America/Los_Angeles" };
const at = (iso: string) => new Date(iso);

describe("noticeHeldUntil", () => {
  it("never holds a notice somebody is waiting on", () => {
    const hold = { quietHours: night, snoozeUntil: "2099-01-01T00:00:00Z" };
    expect(noticeHeldUntil(hold, "needs_you", at("2026-11-12T08:00:00Z"))).toBeNull();
  });

  it("holds nothing when nothing is set", () => {
    expect(noticeHeldUntil(NO_HOLD, "done", at("2026-11-12T08:00:00Z"))).toBeNull();
  });

  it("holds news inside a window that crosses midnight until the window ends, in the person's time zone", () => {
    // 2026-11-12 06:30Z is 22:30 on the 11th in Los Angeles (UTC-8).
    const until = noticeHeldUntil({ quietHours: night, snoozeUntil: null }, "done", at("2026-11-12T06:30:00Z"));
    expect(until?.toISOString()).toBe("2026-11-12T16:00:00.000Z");
  });

  it("lets news through outside the window", () => {
    // 2026-11-12 20:00Z is 12:00 in Los Angeles.
    expect(noticeHeldUntil({ quietHours: night, snoozeUntil: null }, "shared", at("2026-11-12T20:00:00Z"))).toBeNull();
  });

  it("holds a snooze until it ends, and ignores one already over", () => {
    expect(noticeHeldUntil({ quietHours: null, snoozeUntil: "2026-11-12T10:00:00Z" }, "done", at("2026-11-12T09:00:00Z"))?.toISOString()).toBe("2026-11-12T10:00:00.000Z");
    expect(noticeHeldUntil({ quietHours: null, snoozeUntil: "2026-11-12T08:00:00Z" }, "done", at("2026-11-12T09:00:00Z"))).toBeNull();
  });

  it("uses the later end when a snooze and a quiet window both apply", () => {
    const hold = { quietHours: night, snoozeUntil: "2026-11-12T08:00:00Z" };
    expect(noticeHeldUntil(hold, "done", at("2026-11-12T06:30:00Z"))?.toISOString()).toBe("2026-11-12T16:00:00.000Z");
  });

  it("handles a same-day window and the daylight-saving change", () => {
    const lunch = { start: "12:00", end: "13:00", timeZone: "UTC" };
    expect(noticeHeldUntil({ quietHours: lunch, snoozeUntil: null }, "done", at("2026-11-12T12:30:00Z"))?.toISOString()).toBe("2026-11-12T13:00:00.000Z");
    // Los Angeles falls back at 09:00Z on 2026-11-01: 22:30 PDT on Oct 31 waits until 08:00 PST, which is 16:00Z.
    expect(noticeHeldUntil({ quietHours: night, snoozeUntil: null }, "done", at("2026-11-01T05:30:00Z"))?.toISOString()).toBe("2026-11-01T16:00:00.000Z");
    // It springs forward at 10:00Z on 2026-03-08: 22:30 PST on Mar 7 waits until 08:00 PDT, which is 15:00Z.
    expect(noticeHeldUntil({ quietHours: night, snoozeUntil: null }, "done", at("2026-03-08T06:30:00Z"))?.toISOString()).toBe("2026-03-08T15:00:00.000Z");
  });

  it("ends a window whose end falls in the skipped hour when the clock jumps past it", () => {
    const late = { start: "22:00", end: "02:30", timeZone: "America/Los_Angeles" };
    expect(noticeHeldUntil({ quietHours: late, snoozeUntil: null }, "done", at("2026-03-08T06:30:00Z"))?.toISOString()).toBe("2026-03-08T10:00:00.000Z");
  });

  it("ends on the whole minute, whatever the seconds of now", () => {
    expect(noticeHeldUntil({ quietHours: night, snoozeUntil: null }, "done", at("2026-11-12T06:30:45Z"))?.toISOString()).toBe("2026-11-12T16:00:00.000Z");
  });

  it("does not hold shared-task news, which is announced as needing the person", () => {
    expect(noticeHeldUntil({ quietHours: night, snoozeUntil: null }, "shared", at("2026-11-12T06:30:00Z"))).toBeNull();
  });

  it("ignores a window that is not valid instead of holding forever", () => {
    expect(validQuietHours({ start: "22:00", end: "22:00", timeZone: "UTC" })).toBe(false);
    expect(validQuietHours({ start: "25:00", end: "08:00", timeZone: "UTC" })).toBe(false);
    expect(validQuietHours({ start: "22:00", end: "08:00", timeZone: "Not/AZone" })).toBe(false);
    expect(noticeHeldUntil({ quietHours: { start: "22:00", end: "22:00", timeZone: "UTC" }, snoozeUntil: null }, "done", at("2026-11-12T22:00:00Z"))).toBeNull();
  });
});

describe("digest", () => {
  const morning = { every: "day" as const, at: "09:00", timeZone: "America/Los_Angeles" };

  it("gathers news until the next whole hour", () => {
    expect(noticeHeldUntil({ ...NO_HOLD, digest: { every: "hour" } }, "done", at("2026-11-12T10:20:15Z"))?.toISOString()).toBe("2026-11-12T11:00:00.000Z");
  });

  it("gathers news until the person's daily time, in their time zone", () => {
    // 2026-11-12 20:00Z is 12:00 in Los Angeles; 09:00 PST the next day is 17:00Z.
    expect(noticeHeldUntil({ ...NO_HOLD, digest: morning }, "done", at("2026-11-12T20:00:00Z"))?.toISOString()).toBe("2026-11-13T17:00:00.000Z");
  });

  it("lets news through in the minute the digest is due", () => {
    expect(noticeHeldUntil({ ...NO_HOLD, digest: { every: "hour" } }, "done", at("2026-11-12T11:00:40Z"))).toBeNull();
    expect(noticeHeldUntil({ ...NO_HOLD, digest: morning }, "done", at("2026-11-13T17:00:30Z"))).toBeNull();
  });

  it("never gathers news that needs the person", () => {
    expect(noticeHeldUntil({ ...NO_HOLD, digest: { every: "hour" } }, "needs_you", at("2026-11-12T10:20:00Z"))).toBeNull();
  });

  it("waits for quiet hours to end when the digest falls inside them", () => {
    const hold = { quietHours: { start: "22:00", end: "10:00", timeZone: "America/Los_Angeles" }, snoozeUntil: null, digest: morning };
    // 06:30Z is 22:30 in Los Angeles: the 09:00 digest is inside the window, which ends at 10:00 PST, 18:00Z.
    expect(noticeHeldUntil(hold, "done", at("2026-11-12T06:30:00Z"))?.toISOString()).toBe("2026-11-12T18:00:00.000Z");
  });

  it("follows the daylight-saving change and refuses a malformed digest", () => {
    // Los Angeles falls back on 2026-11-01: 09:00 is 16:00Z before and 17:00Z after.
    expect(nextDigestAt(morning, at("2026-10-31T20:00:00Z")).toISOString()).toBe("2026-11-01T17:00:00.000Z");
    expect(validDigest({ every: "day", at: "9:00", timeZone: "UTC" })).toBe(false);
    expect(validDigest({ every: "day", at: "09:00", timeZone: "Not/AZone" })).toBe(false);
    expect(noticeHeldUntil({ ...NO_HOLD, digest: { every: "day", at: "99:00", timeZone: "UTC" } }, "done", at("2026-11-12T10:00:00Z"))).toBeNull();
  });
});

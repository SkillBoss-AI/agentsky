"use strict";

const { randomBytes } = require("node:crypto");

const MINUTE = 60_000;
const TICK_MS = 30_000;
const MIN_EVERY = 5;
const MAX_EVERY = 24 * 60;
const MAX_REMINDERS = 20;
const SNOOZE_MINUTES = 10;
const AWAY_SECONDS = 5 * 60;
const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;
const DAYS = new Set(["every", "weekdays"]);
const SOURCES = new Set(["preset", "you", "agent"]);

/** The reminders the section offers before the person adds any, off until they turn one on. */
const PRESETS = Object.freeze([
  { id: "water", title: "Drink some water", body: "A glass of water now keeps the afternoon slump away.", everyMinutes: 60 },
  { id: "stand", title: "Stand up and stretch", body: "Up for a minute: stretch, walk to the window, roll your shoulders.", everyMinutes: 45 },
  { id: "eyes", title: "Rest your eyes", body: "Look at something about 6 m away for 20 seconds.", everyMinutes: 20 },
]);

class ReminderError extends Error {
  constructor(message) {
    super(message);
    this.code = "invalid_reminder";
  }
}

const minutesOf = (time) => {
  const match = TIME.exec(time);
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
};

/** Whether `at` falls inside the reminder's hours and days, in this Mac's time zone. A window that ends before it starts runs overnight. */
function inWindow(reminder, at) {
  const date = new Date(at);
  if (reminder.days === "weekdays" && (date.getDay() === 0 || date.getDay() === 6)) return false;
  if (!reminder.from || !reminder.to) return true;
  const now = date.getHours() * 60 + date.getMinutes();
  const from = minutesOf(reminder.from);
  const to = minutesOf(reminder.to);
  return from <= to ? now >= from && now < to : now >= from || now < to;
}

/** The first moment at or after `at` inside the reminder's window, found minute by minute over at most eight days. */
function nextOpen(reminder, at) {
  let candidate = Math.ceil(at / MINUTE) * MINUTE;
  for (let step = 0; step < 8 * 24 * 60; step += 1, candidate += MINUTE) {
    if (inWindow(reminder, candidate)) return candidate;
  }
  return at;
}

/** When a reminder is due next, counted from `from`: a whole interval later, moved into its window when that lands outside it. */
function dueAfter(reminder, from) {
  return nextOpen(reminder, from + reminder.everyMinutes * MINUTE);
}

function cleanText(value, field, max) {
  if (typeof value !== "string" || !value.trim()) throw new ReminderError(`${field} is required.`);
  const text = value.trim().replace(/\s+/g, " ");
  if (text.length > max) throw new ReminderError(`${field} must be at most ${max} characters.`);
  return text;
}

/** The checked fields of a new or changed reminder; anything absent from `input` is left out. */
function cleanFields(input, { creating }) {
  const fields = {};
  if (creating || input.title !== undefined) fields.title = cleanText(input.title, "title", 80);
  if (input.body !== undefined) fields.body = input.body === null || input.body === "" ? "" : cleanText(input.body, "body", 240);
  if (creating || input.everyMinutes !== undefined) {
    const every = Number(input.everyMinutes);
    if (!Number.isInteger(every) || every < MIN_EVERY || every > MAX_EVERY) throw new ReminderError(`every_minutes must be a whole number from ${MIN_EVERY} to ${MAX_EVERY}.`);
    fields.everyMinutes = every;
  }
  for (const key of ["from", "to"]) {
    if (input[key] === undefined) continue;
    if (input[key] !== null && input[key] !== "" && !TIME.test(input[key])) throw new ReminderError(`${key} must be a time like 09:00, or empty for all day.`);
    fields[key] = input[key] || null;
  }
  if (input.days !== undefined) {
    if (!DAYS.has(input.days)) throw new ReminderError("days must be \"every\" or \"weekdays\".");
    fields.days = input.days;
  }
  if (input.enabled !== undefined) fields.enabled = input.enabled === true;
  return fields;
}

/** What a list shows of one reminder: its fields and, while it is on, when it is due next. */
function validateWindow(reminder) {
  if (Boolean(reminder.from) !== Boolean(reminder.to)) throw new ReminderError("Set both from and to, or leave both empty for all day.");
  if (reminder.from && reminder.from === reminder.to) throw new ReminderError("from and to must be different times.");
}

function present(reminder, pausedUntil) {
  const { id, title, body, everyMinutes, from, to, days, enabled, source, lastAt } = reminder;
  const nextAt = enabled ? nextOpen(reminder, Math.max(reminder.nextAt ?? 0, pausedUntil ?? 0)) : null;
  return { id, title, body, everyMinutes, from, to, days, enabled, source, lastAt: lastAt ?? null, nextAt };
}

/**
 * Break reminders on this Mac: drink water, stand up, rest your eyes, or any
 * reminder the person or a local agent adds. Each repeats every so many
 * minutes inside optional hours and days; the schedule lives in the settings
 * file, so it survives a restart, and a check every 30 seconds sends what is
 * due as a notification with Done and Snooze buttons. A reminder that comes
 * due while the person has been away from the keyboard for five minutes is
 * not sent: the time away counts as the break and the interval starts again.
 *
 * `notify({ id, title, body, actions }, onAnswer)` shows the notification and
 * reports "done", "snooze" or "dismissed"; `idleSeconds()` is the system idle
 * time; `now()` the clock.
 */
class Reminders {
  constructor({ store, notify, idleSeconds = () => 0, now = Date.now, onChange = () => {} }) {
    this.store = store;
    this.notify = notify;
    this.idleSeconds = idleSeconds;
    this.now = now;
    this.onChange = onChange;
    this.timer = null;
  }

  read() {
    const saved = this.store.read().reminders ?? {};
    const items = Array.isArray(saved.items) ? saved.items : [];
    const presets = PRESETS.map((preset) => items.find((item) => item.id === preset.id) ?? { ...preset, from: null, to: null, days: "every", enabled: false, source: "preset", nextAt: null, lastAt: null });
    const added = items.filter((item) => !PRESETS.some((preset) => preset.id === item.id));
    return { items: [...presets, ...added], pausedUntil: saved.pausedUntil ?? null };
  }

  write(state) {
    const items = state.items.filter((item) => item.source !== "preset" || item.touched);
    this.store.write({ reminders: { items, pausedUntil: state.pausedUntil } });
    const listed = this.list();
    this.onChange(listed);
    return listed;
  }

  /** Every reminder (the presets first), whether all are paused and until when. */
  list() {
    const state = this.read();
    const now = this.now();
    const pausedUntil = state.pausedUntil && state.pausedUntil > now ? state.pausedUntil : null;
    return { reminders: state.items.map((item) => present(item, pausedUntil)), pausedUntil, presets: PRESETS.map(({ id }) => id) };
  }

  create(input, source = "you") {
    const state = this.read();
    if (state.items.filter((item) => item.source !== "preset").length >= MAX_REMINDERS) throw new ReminderError(`There can be at most ${MAX_REMINDERS} reminders. Delete one first.`);
    const fields = cleanFields(input, { creating: true });
    const reminder = { id: `r_${randomBytes(6).toString("hex")}`, body: "", from: null, to: null, days: "every", enabled: true, ...fields, source: SOURCES.has(source) ? source : "you", lastAt: null };
    validateWindow(reminder);
    reminder.nextAt = reminder.enabled ? dueAfter(reminder, this.now()) : null;
    state.items.push(reminder);
    const listed = this.write(state);
    return listed.reminders.find((item) => item.id === reminder.id);
  }

  update(id, input) {
    const state = this.read();
    const index = state.items.findIndex((item) => item.id === id);
    if (index === -1) throw new ReminderError(`No reminder has the id ${id}.`);
    const before = state.items[index];
    const next = { ...before, ...cleanFields(input, { creating: false }) };
    validateWindow(next);
    if (next.source === "preset") next.touched = true;
    const rescheduled = ["everyMinutes", "from", "to", "days"].some((key) => next[key] !== before[key]) || (next.enabled && !before.enabled);
    if (!next.enabled) next.nextAt = null;
    else if (rescheduled || !next.nextAt) next.nextAt = dueAfter(next, this.now());
    state.items[index] = next;
    const listed = this.write(state);
    return listed.reminders.find((item) => item.id === id);
  }

  remove(id) {
    const state = this.read();
    const found = state.items.find((item) => item.id === id);
    if (!found) throw new ReminderError(`No reminder has the id ${id}.`);
    state.items = state.items.filter((item) => item.id !== id);
    return this.write(state);
  }

  /** Pauses every reminder for `minutes` (resumes them with 0). */
  pause(minutes) {
    const value = Number(minutes);
    if (!Number.isFinite(value) || value < 0 || value > 7 * 24 * 60) throw new ReminderError("minutes must be from 0 to 10080.");
    const state = this.read();
    state.pausedUntil = value === 0 ? null : this.now() + Math.round(value) * MINUTE;
    return this.write(state);
  }

  /** Sends one reminder now, as a sample of what it looks like; its schedule does not move. */
  async test(id) {
    const reminder = this.read().items.find((item) => item.id === id);
    if (!reminder) throw new ReminderError(`No reminder has the id ${id}.`);
    if (await this.send(reminder) === false) throw new ReminderError("Notifications are unavailable on this Mac.");
    return true;
  }

  start() {
    if (this.timer) return;
    this.settleOverdue();
    this.timer = setInterval(() => this.tick(), TICK_MS);
    this.timer.unref?.();
  }

  stop() {
    clearInterval(this.timer);
    this.timer = null;
  }

  /** A reminder whose time passed more than an interval ago (the app was closed, the Mac asleep) starts again from now instead of firing late. */
  settleOverdue() {
    const state = this.read();
    const now = this.now();
    let changed = false;
    for (const item of state.items) {
      if (!item.enabled || !item.nextAt || now - item.nextAt < item.everyMinutes * MINUTE) continue;
      item.nextAt = dueAfter(item, now);
      changed = true;
    }
    if (changed) this.write(state);
  }

  /** Sends what is due. Answers the ids it sent. */
  tick() {
    const state = this.read();
    const now = this.now();
    if (state.pausedUntil && state.pausedUntil > now) return [];
    const due = state.items.filter((item) => item.enabled && item.nextAt && item.nextAt <= now);
    if (!due.length) return [];
    const away = this.idleSeconds() >= AWAY_SECONDS;
    const sent = [];
    for (const item of due) {
      if (!away && inWindow(item, now) && this.send(item) !== false) {
        item.lastAt = now;
        sent.push(item.id);
      }
      item.nextAt = dueAfter(item, now);
    }
    this.write(state);
    return sent;
  }

  send(reminder) {
    return this.notify({ id: `reminder-${reminder.id}-${this.now()}`, title: reminder.title, body: reminder.body, tag: `reminder-${reminder.id}`, actions: ["Done", `Snooze ${SNOOZE_MINUTES} min`] }, (answer) => {
      if (answer === "snooze") this.snooze(reminder.id);
    });
  }

  snooze(id) {
    const state = this.read();
    const item = state.items.find((entry) => entry.id === id);
    if (!item || !item.enabled) return;
    item.nextAt = this.now() + SNOOZE_MINUTES * MINUTE;
    if (item.source === "preset") item.touched = true;
    return this.write(state).reminders.find(entry => entry.id === id);
  }
}

module.exports = { Reminders, ReminderError, PRESETS, inWindow, dueAfter, MAX_REMINDERS, SNOOZE_MINUTES, AWAY_SECONDS };

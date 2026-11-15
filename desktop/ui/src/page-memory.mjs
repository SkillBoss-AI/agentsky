import * as bridge from "./bridge.mjs";

// What a page last read, kept in this window's memory so going back to the page draws it at once while the page
// reads again behind it. Nothing here outlives the window, and a change of account forgets all of it, so one
// account never sees another's answers.

const kept = new Map();
let listening = false;

function listen() {
  if (listening) return;
  listening = true;
  try { bridge.on("auth:changed", () => kept.clear()); } catch {}
}

/** The answer last kept under `key`, or `fallback` when there is none (undefined unless given). */
export function recalled(key, fallback) {
  listen();
  return kept.has(key) ? kept.get(key) : fallback;
}

/** Keeps `value` under `key` for the next visit and hands it back. */
export function keep(key, value) {
  listen();
  kept.set(key, value);
  return value;
}

/** `current` when `next` reads the same, so a refresh that brings nothing new does not draw the page again. */
export function unchanged(current, next) {
  if (current === next) return current;
  if (current === null || current === undefined || next === null || next === undefined) return next;
  try { return JSON.stringify(current) === JSON.stringify(next) ? current : next; } catch { return next; }
}

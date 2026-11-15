"use strict";

/** Most events one stretch of history holds; older history loads on request. Equal to the Web's (trace-store
 *  HISTORY_TAIL_EVENTS, in ui/src/web-transcript-core.mjs); ui/test/session-history.test.js holds them equal. */
const TAIL_EVENTS = 144;
/** A stretch stops growing once it holds this many bytes, since one mirrored message can be 384 KiB. */
const STRETCH_BYTES = 1024 * 1024;
const FIRST_READ_EVENTS = 16;
const PAGE = 2000;
const PAGES = 5;

async function readAll(request, path) {
  const events = [];
  let cursor = null;
  for (let page = 0; page < PAGES; page += 1) {
    const body = await request("GET", `${path}/events?limit=${PAGE}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`);
    events.push(...body.events);
    if (!body.hasMore || !body.cursor) break;
    cursor = body.cursor;
  }
  return { events, earlier: null };
}

function secondLimit(events, bytes) {
  const room = Math.floor((STRETCH_BYTES - bytes) / Math.max(1, bytes / events));
  return Math.max(1, Math.min(room, TAIL_EVENTS - events));
}

async function readStretch(request, path, before) {
  const read = async (limit, cursor) => {
    const body = await request("GET", `${path}/events?order=desc&limit=${limit}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`);
    return body.events.some((event) => typeof event.rowId !== "number") ? null : { events: body.events, cursor: body.hasMore ? body.cursor : null, bytes: JSON.stringify(body.events).length };
  };
  const first = await read(FIRST_READ_EVENTS, before);
  if (!first) return null;
  if (!first.cursor || first.bytes >= STRETCH_BYTES) return { events: [...first.events].reverse(), earlier: first.cursor };
  const second = await read(secondLimit(first.events.length, first.bytes), first.cursor);
  if (!second) return null;
  return { events: [...first.events, ...second.events].reverse(), earlier: second.cursor };
}

/**
 * Reads a session's history oldest-first. `tail` reads only its newest
 * stretch, and `before` (the `earlier` cursor a previous read returned) the
 * stretch just older than that; both answer `earlier`, where the history
 * continues further back, or null at its start. A stretch is bounded by bytes
 * as well as by events. Without either option, the whole history. A platform
 * whose events carry no `rowId` cannot read newest-first, so a tail read falls
 * back to the whole history there.
 */
async function readSessionHistory(request, path, { tail = false, before = null } = {}) {
  if (!tail && !before) return readAll(request, path);
  const stretch = await readStretch(request, path, before);
  if (stretch) return stretch;
  return before ? { events: [], earlier: null } : readAll(request, path);
}

module.exports = { readSessionHistory, TAIL_EVENTS, STRETCH_BYTES };

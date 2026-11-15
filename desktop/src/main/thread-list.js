"use strict";

/** Threads one refresh reads, besides the pinned ones and the older ones with something going on. */
const PAGE_THREADS = 200;
/** How long the whole list stands in for the threads past that page. */
const WHOLE_LIST_MS = 10 * 60 * 1000;
/** How long the first whole list of a scope stands: it may be the kept answer of an earlier run. */
const FIRST_WHOLE_LIST_MS = 30 * 1000;

const time = (row) => Date.parse(row.updatedAt) || 0;
const nextTick = () => new Promise((resolve) => setImmediate(resolve));

/**
 * The chat list of each workspace, read so that a person with thousands of
 * threads does not pay for all of them on every refresh. Each read asks for one
 * page, which holds everything that changes: the newest threads, the pinned
 * ones, and any older thread with something going on. The threads past it are
 * filled in from a whole-list read taken every few minutes, in the background.
 */
/** A `/v1/threads` row in the shape the rail reads: each agent's `id` is its column, and `failed` is the `failed` status. */
function listedThread(row) {
  return {
    ...row,
    failed: row.status === "failed",
    agents: (row.agents ?? []).map(({ columnId, ...agent }) => ({ id: columnId, ...agent })),
  };
}

class ThreadList {
  /** `onWhole()` hears that a whole-list read finished, so the list can be drawn again. */
  constructor({ api, onWhole = () => {}, now = () => Date.now() }) {
    this.api = api;
    this.onWhole = onWhole;
    this.now = now;
    this.scopes = new Map();
  }

  /**
   * The threads of `workspace`, newest first. They can stop short of the oldest
   * until the first whole-list read lands, unless `includes` names a thread the
   * page left out: the read then waits for the whole list to look for it.
   */
  async read({ workspace, includes } = {}) {
    // The rail's own list: tasks started elsewhere adopted, and each row's Mac, routine and agent names.
    const scoped = typeof workspace === "string" ? { view: "rail" } : { view: "rail", scope: "all_workspaces" };
    const options = { workspace: workspace || null };
    const answer = await this.api.request("GET", `/threads?${new URLSearchParams({ ...scoped, limit: String(PAGE_THREADS) })}`, undefined, options);
    const page = { ...answer, threads: answer.threads.map(listedThread) };
    const key = workspace ?? null;
    if (!page.more) {
      this.scopes.delete(key);
      return page.threads;
    }
    const reading = this.readWhole(key, scoped, options);
    await Promise.race([reading, nextTick()]);
    const rows = () => this.merged(page, this.scopes.get(key)?.rows ?? []);
    const listed = rows();
    if (!includes || listed.some((thread) => thread.id === includes)) return listed;
    await reading;
    return rows();
  }

  /** Takes a thread put away on this Mac out of what the whole lists remember. */
  forget(id) {
    for (const scope of this.scopes.values()) scope.rows = scope.rows.filter((thread) => thread.id !== id);
  }

  /** Forgets every list, as after signing out. */
  reset() {
    this.scopes = new Map();
  }

  readWhole(key, scoped, options) {
    const scope = this.scopes.get(key) ?? { rows: [], reads: 0, standsUntil: 0, reading: null };
    this.scopes.set(key, scope);
    if (scope.reading) return scope.reading;
    if (this.now() < scope.standsUntil) return null;
    const query = new URLSearchParams(scoped).toString();
    scope.reading = this.api.request("GET", `/threads${query ? `?${query}` : ""}`, undefined, options).then(({ threads }) => {
      scope.rows = threads.map(listedThread);
      scope.reads += 1;
      scope.standsUntil = this.now() + (scope.reads === 1 ? FIRST_WHOLE_LIST_MS : WHOLE_LIST_MS);
      this.onWhole();
    }, () => {}).finally(() => { scope.reading = null; });
    return scope.reading;
  }

  merged({ threads, pageEnd }, whole) {
    const listed = new Set(threads.map((thread) => thread.id));
    const older = whole.filter((thread) => !listed.has(thread.id) && time(thread) < Date.parse(pageEnd))
      .map((thread) => ({ ...thread, working: false, attention: undefined, pinned: false }));
    return [...threads, ...older].sort((a, b) => time(b) - time(a));
  }
}

module.exports = { PAGE_THREADS, ThreadList, listedThread };

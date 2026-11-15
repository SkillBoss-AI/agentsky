"use strict";

const { randomUUID } = require("node:crypto");

/**
 * The local agent runs on this Mac, keyed by run id (`runId → { chatId, run }`), and the rules that keep a late event
 * from an old run from touching the run that replaced it. A chat may hold several runs at once, one per engine, when a
 * run is started `alongside` the chat's others; by default a new run replaces the chat's runs.
 *
 * Readers that think in chats keep working: `get(chatId)` answers the chat's newest run, `has`, `keys`, `values`,
 * iteration and `size` are over chats, each with its newest run. The writes that matter go through its own methods:
 *
 * - `start(chatId, run, { alongside })` registers a run under a fresh run id (`run.runId`). Unless `alongside`, every
 *   run the chat had is detached and stopped first: its listeners go, and a no-op "error" listener stays so a late
 *   exit cannot throw. Its done/error/start-failure handlers therefore never fire.
 * - `settle(chatId, run)` is the one guard a run's done, error and start-failure handlers use: it removes that run and
 *   answers true only while `run` is still registered for the chat. A stale run answers false and changes nothing.
 * - `stopRun(runId)` detaches, stops and removes that run only; `stopChat(chatId)` does it for every run of the chat;
 *   `stopAll()` stops and removes every run.
 *
 * `onChange` is told each time the set of runs changes (the app reports it to the platform).
 */
class LocalRunRegistry {
  #runs = new Map();

  constructor({ onChange = () => {}, newRunId = () => `lrun_${randomUUID().replaceAll("-", "")}` } = {}) {
    this.onChange = onChange;
    this.newRunId = newRunId;
  }

  /** A registry holding these `[chatId, run]` entries already (a restored app, a test world). */
  static from(entries = [], options = {}) {
    const registry = new LocalRunRegistry(options);
    for (const [chatId, run] of entries) registry.#add(chatId, run);
    return registry;
  }

  #add(chatId, run) {
    if (!run.runId) run.runId = this.newRunId();
    this.#runs.set(run.runId, { chatId, run });
    return run.runId;
  }

  #remove(runId) {
    return this.#runs.delete(runId);
  }

  #chats() {
    const newest = new Map();
    for (const { chatId, run } of this.#runs.values()) newest.set(chatId, run);
    return newest;
  }

  /** Every run of the chat, oldest first. */
  runsOf(chatId) {
    return [...this.#runs.values()].filter((entry) => entry.chatId === chatId).map((entry) => entry.run);
  }

  /** Every registered run with its chat, `[chatId, run]`, oldest first. */
  allRuns() {
    return [...this.#runs.values()].map((entry) => [entry.chatId, entry.run]);
  }

  /** The run with this run id, or null. */
  getRun(runId) {
    return this.#runs.get(runId)?.run ?? null;
  }

  /** How many runs are registered, across every chat. */
  get runCount() {
    return this.#runs.size;
  }

  /** The chat's newest run, or undefined. */
  get(chatId) {
    return this.#chats().get(chatId);
  }

  has(chatId) {
    return [...this.#runs.values()].some((entry) => entry.chatId === chatId);
  }

  /** How many chats have a run. */
  get size() {
    return this.#chats().size;
  }

  keys() { return this.#chats().keys(); }
  values() { return this.#chats().values(); }
  entries() { return this.#chats().entries(); }
  [Symbol.iterator]() { return this.entries(); }
  forEach(callback, thisArg) { this.#chats().forEach(callback, thisArg); }

  /** Register `run` as the chat's only run, replacing whatever the chat had without stopping it. */
  set(chatId, run) {
    for (const old of this.runsOf(chatId)) this.#remove(old.runId);
    this.#add(chatId, run);
    this.onChange?.();
    return this;
  }

  /** Remove every run of the chat without stopping them. */
  delete(chatId) {
    let removed = false;
    for (const run of this.runsOf(chatId)) removed = this.#remove(run.runId) || removed;
    if (removed) this.onChange?.();
    return removed;
  }

  clear() {
    const had = this.#runs.size > 0;
    this.#runs.clear();
    if (had) this.onChange?.();
  }

  /**
   * Register `run` for the chat under a new run id. Without `alongside`, every run the chat had is detached and
   * stopped first; with it, the chat's other runs keep running.
   */
  start(chatId, run, { alongside = false } = {}) {
    if (!alongside) this.stopChat(chatId);
    const runId = this.#add(chatId, run);
    this.onChange?.();
    return runId;
  }

  /** Whether `run` is still registered for the chat. */
  isCurrent(chatId, run) {
    if (run === undefined || run === null || !run.runId) return false;
    const entry = this.#runs.get(run.runId);
    return entry?.chatId === chatId && entry.run === run;
  }

  /** A run ended (done, error, or it failed to start): remove it only if it is still registered for the chat. */
  settle(chatId, run) {
    if (!this.isCurrent(chatId, run)) return false;
    this.#remove(run.runId);
    this.onChange?.();
    return true;
  }

  /** The chat whose run has this run id, or null. */
  chatOfRun(runId) {
    return this.#runs.get(runId)?.chatId ?? null;
  }

  /** Detach, stop and remove one run by its run id; a stale or unknown id stops nothing. Answers the run, or null. */
  stopRun(runId) {
    const entry = this.#runs.get(runId);
    if (!entry) return null;
    detach(entry.run);
    this.#remove(runId);
    this.onChange?.();
    try { entry.run.stop(); } catch {}
    return entry.run;
  }

  /** Detach, stop and remove every run of the chat. Answers the newest run that was stopped, or null. */
  stopChat(chatId) {
    const runs = this.runsOf(chatId);
    for (const run of runs) this.stopRun(run.runId);
    return runs.at(-1) ?? null;
  }

  /**
   * Stop every run (signing out). Unlike a replaced run, these keep their listeners: their last events still reach
   * the chat's history, while `settle` already answers false for them, so none of them reports done or failed.
   */
  stopAll() {
    const runs = [...this.#runs.values()].map((entry) => entry.run);
    for (const run of runs) { try { run.stop(); } catch {} }
    this.clear();
    return runs.length;
  }
}

/** A run that no longer belongs to its chat keeps no listeners but a silent "error" one. */
function detach(run) {
  run.removeAllListeners?.();
  run.on?.("error", () => {});
}

module.exports = { LocalRunRegistry, detach };

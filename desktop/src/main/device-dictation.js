"use strict";

const { randomUUID } = require("node:crypto");

const RESULT_TTL_MS = 5 * 60_000;
const MAX_TEXT = 100_000;
const MAX_RESULTS = 20;
function refused(message) { return Object.assign(new Error(message), { code: "required_action" }); }
function scope(options) {
  const auth = options?.authorization;
  if (!auth || !["ownerId", "machineId", "workspaceId"].every((key) => typeof auth[key] === "string") || !Object.hasOwn(auth, "workspace") || typeof options.isCurrent !== "function" || !options.isCurrent()) throw refused("Authorize dictation on this Mac before continuing.");
  return JSON.stringify([auth.ownerId, auth.machineId, auth.workspaceId, auth.workspace]);
}

/** A result adapter over the ONE existing native dictation lifecycle. Admission,
 * permission checks, take ownership, start/stop/cancel remain in startTake,
 * stopTake and cancelTake, shared with the UI. This adapter never calls
 * DictationTakes.begin/activate/end or replaces the native emitter callbacks. */
class DeviceDictation {
  constructor({ dictation, activeTake, startTake, stopTake, cancelTake, now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout }) {
    this.activeTake = activeTake;
    this.startTake = startTake;
    this.stopTake = stopTake;
    this.cancelTake = cancelTake;
    this.now = now;
    this.setTimer = setTimer;
    this.clearTimer = clearTimer;
    this.results = new Map();
    this.recording = null;
    const collect = (kind, value) => {
      const record = this.recording;
      if (!record) return;
      if (!record.isCurrent()) { this.revoke(record); return; }
      const active = activeTake();
      if (kind === "end" && !record.admitted && !record.sourceObserved) return;
      if (kind !== "end" && (active?.id !== record.id || active?.owner !== record.owner)) return;
      if (kind !== "end") record.sourceObserved = true;
      if (kind === "partial" || kind === "final") record.text = String(value ?? "").slice(0, MAX_TEXT);
      if (kind === "error") record.error = { code: String(value?.code ?? "failed").slice(0, 100), message: String(value?.message ?? "Dictation failed.").slice(0, 500) };
      if (kind === "end") this.finish(record, record.error ? "failed" : record.cancelled ? "cancelled" : "completed");
    };
    for (const kind of ["partial", "final", "error", "end"]) dictation.on(kind, (value) => collect(kind, value));
  }

  finish(record, status) {
    this.clearTimer(record.timer);
    clearInterval(record.watch);
    record.status = status;
    record.finishedAt = this.now();
    this.clearTimer(record.expiryTimer);
    record.expiryTimer = this.setTimer(() => {
      record.text = "";
      record.error = null;
      if (this.results.get(record.id) === record) this.results.delete(record.id);
    }, RESULT_TTL_MS);
    record.expiryTimer?.unref?.();
    if (this.recording === record) this.recording = null;
    this.prune();
  }

  revoke(record) {
    record.cancelled = true;
    record.text = "";
    record.error = null;
    this.finish(record, "revoked");
    // Cancellation goes through the original take owner, so a UI take or a
    // later caller's take can never be cancelled by this adapter.
    this.cancelSource(record);
  }

  cancelSource(record) {
    Promise.resolve().then(() => this.cancelTake({ id: record.id }, { owner: record.owner, isCurrent: () => true })).catch(() => {});
  }

  prune() {
    const cutoff = this.now() - RESULT_TTL_MS;
    for (const [id, record] of this.results) if (record.finishedAt !== undefined && record.finishedAt < cutoff) { this.clearTimer(record.expiryTimer); record.text = ""; this.results.delete(id); }
    while (this.results.size > MAX_RESULTS) {
      const old = [...this.results].find(([, record]) => record !== this.recording);
      if (!old) break;
      this.clearTimer(old[1].expiryTimer);
      old[1].text = "";
      this.results.delete(old[0]);
    }
  }

  entry(id, options) {
    const caller = scope(options);
    this.prune();
    const record = this.results.get(id);
    if (!record || record.scope !== caller) throw refused("No dictation result belongs to this authorized caller.");
    if (!record.isCurrent()) { this.revoke(record); throw refused("The dictation authorization was revoked; its result was cleared."); }
    return record;
  }

  async start({ id, maxSeconds = 60 }, options) {
    const caller = scope(options);
    if (typeof id !== "string" || !/^[A-Za-z0-9_-]{1,100}$/.test(id) || !Number.isInteger(maxSeconds) || maxSeconds < 1 || maxSeconds > 900) throw new Error("Provide a short take id and a duration from 1 to 900 seconds.");
    this.prune();
    const existing = this.results.get(id);
    if (existing) return this.read({ id }, options);
    if (this.recording) return { started: false, reason: "busy" };
    const record = { id, owner: `device-dictation:${randomUUID()}`, scope: caller, isCurrent: options.lifetimeCurrent ?? options.isCurrent, status: "starting", text: "", error: null };
    this.results.set(id, record);
    this.recording = record;
    try {
      const result = await this.startTake({ id }, { owner: record.owner, isCurrent: () => options.isCurrent() && record.isCurrent(), allowPermissionPrompt: false });
      if (result?.started !== true) { this.results.delete(id); if (this.recording === record) this.recording = null; return { started: false, reason: result?.reason ?? "busy" }; }
      record.admitted = true;
      if (!options.isCurrent() || !record.isCurrent()) { this.revoke(record); throw refused("Dictation authorization changed before capture began."); }
      if (record.finishedAt !== undefined) return { started: true, take_id: id, status: record.status };
      record.status = "recording";
      this.recording = record;
      record.timer = this.setTimer(() => {
        if (!record.isCurrent()) { this.revoke(record); return; }
        Promise.resolve().then(() => this.stopTake({ id }, { owner: record.owner, isCurrent: record.isCurrent })).catch((error) => {
          record.error = { code: error.code ?? "failed", message: String(error.message).slice(0, 500) };
          record.text = "";
          this.finish(record, "failed");
          this.cancelSource(record);
        });
      }, maxSeconds * 1000);
      record.timer?.unref?.();
      record.watch = setInterval(() => { if (!record.isCurrent()) this.revoke(record); }, 100);
      record.watch.unref?.();
      return { started: true, take_id: id, max_seconds: maxSeconds };
    } catch (error) {
      if (this.recording === record) this.recording = null;
      this.results.delete(id);
      throw error;
    }
  }

  read({ id }, options) {
    const record = this.entry(id, options);
    return { take_id: id, status: record.status, text: record.text, error: record.error };
  }

  async stop({ id }, options) {
    const record = this.entry(id, options);
    if (record !== this.recording) return this.read({ id }, options);
    await this.stopTake({ id }, { owner: record.owner, isCurrent: () => options.isCurrent() && record.isCurrent() });
    return { committed: true, receipt: { takeId: id, status: "stopping" } };
  }

  async cancel({ id }, options) {
    const record = this.entry(id, options);
    record.cancelled = true;
    record.text = "";
    if (record === this.recording) await this.cancelTake({ id }, { owner: record.owner, isCurrent: () => options.isCurrent() && record.isCurrent() });
    this.finish(record, "cancelled");
    return { committed: true, receipt: { takeId: id, status: "cancelled" } };
  }
}

module.exports = { DeviceDictation, RESULT_TTL_MS };

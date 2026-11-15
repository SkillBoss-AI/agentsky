"use strict";

const SYNC_MS = 60_000;

/**
 * Keeps this Mac in step with the pause on the person's account, which covers every device. It tells the account what the
 * person did here, then follows what the account holds. A failed call changes nothing and is tried again on the next pass.
 */
class TimelinePause {
  constructor({ api, history, allowed = () => true, intervalMs = SYNC_MS }) {
    Object.assign(this, { api, history, allowed, intervalMs });
    this.current = null;
    this.timer = null;
    this.running = null;
    history.on("changed", () => { try { if (history.pauseSync()) void this.sync(); } catch {} });
  }

  /** Whether the account's timeline is paused, as last heard. */
  paused() { return this.current !== null; }

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => void this.sync(), this.intervalMs);
    this.timer.unref?.();
    void this.sync();
  }

  stop() {
    clearInterval(this.timer);
    this.timer = null;
  }

  sync() {
    this.running ??= this.exchange().catch(() => {}).finally(() => { this.running = null; });
    return this.running;
  }

  async exchange() {
    if (!this.allowed()) { this.current = null; return; }
    const owed = this.history.pauseSync();
    if (owed === "pause") await this.api.request("PUT", "/timeline/pause", {}, { workspace: null });
    if (owed === "resume") await this.api.request("DELETE", "/timeline/pause", undefined, { workspace: null });
    if (owed) this.history.pauseSynced();
    const { paused } = await this.api.request("GET", "/timeline/pause", undefined, { workspace: null });
    this.current = paused;
    await this.history.followAccountPause(paused);
  }
}

module.exports = { TimelinePause };

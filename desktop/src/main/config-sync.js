"use strict";

const INTERVAL_MS = 15 * 60 * 1000;
const FIRST_DELAY_MS = 60 * 1000;

/**
 * Keeps a person's skills and global instructions in their account up to date after their first sign-in brought them
 * there. It is on unless they turn it off, and only for an account already brought on this Mac, so it never starts
 * for someone who has not seen the sign-in note. Keys are never part of it.
 */
class ConfigSync {
  constructor({ settings, userId, allowed, run, onChange = () => {}, timers = { setTimeout, clearTimeout, setInterval, clearInterval }, now = () => new Date() }) {
    Object.assign(this, { settings, userId, allowed, run, onChange, timers, now });
    this.running = false;
    this.interval = null;
    this.first = null;
  }

  start() {
    if (this.interval) return;
    this.interval = this.timers.setInterval(() => void this.syncNow(), INTERVAL_MS);
    this.first = this.timers.setTimeout(() => void this.syncNow(), FIRST_DELAY_MS);
  }

  stop() {
    if (this.interval) this.timers.clearInterval(this.interval);
    if (this.first) this.timers.clearTimeout(this.first);
    this.interval = null;
    this.first = null;
  }

  enabled() {
    return this.settings.read().configSync !== false;
  }

  setEnabled(on) {
    this.settings.write({ configSync: on });
    this.onChange();
    if (on) void this.syncNow();
  }

  /** What the last run left, for this account. A run that failed keeps the last good time beside its error. */
  status() {
    const saved = this.settings.read().configSyncResult;
    const mine = saved?.userId === this.userId() ? saved : null;
    return { enabled: this.enabled(), running: this.running, lastSyncedAt: mine?.at ?? null, kept: mine?.kept ?? [], refused: mine?.refused ?? [], error: mine?.error ?? null };
  }

  /** Runs one sync when it may. Resolves to whether it ran; a failure is kept for `status`, never thrown. */
  async syncNow() {
    const userId = this.userId();
    if (this.running || !userId || !this.enabled() || !this.allowed()) return false;
    if (!(this.settings.read().setupImportedFor ?? []).includes(userId)) return false;
    this.running = true;
    const earlier = this.status();
    try {
      const events = await this.run({ steps: ["import"], syncAs: userId });
      const outcome = events.find((event) => event.type === "sync");
      const kept = outcome?.outcome === "synced" ? outcome.kept : earlier.kept;
      const refused = outcome?.outcome === "synced" ? outcome.refused : earlier.refused;
      this.settings.write({ configSyncResult: { userId, at: this.now().toISOString(), kept, refused, error: null } });
      return true;
    } catch (error) {
      if (error?.code === "busy") return false;
      this.settings.write({ configSyncResult: { userId, at: earlier.lastSyncedAt, kept: earlier.kept, refused: earlier.refused, error: String(error?.message ?? error).slice(0, 300) } });
      return true;
    } finally {
      this.running = false;
      this.onChange();
    }
  }
}

module.exports = { ConfigSync, FIRST_DELAY_MS, INTERVAL_MS };

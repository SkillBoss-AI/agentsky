"use strict";

const { Notification, app } = require("electron");
const { execFile } = require("node:child_process");
const os = require("node:os");
const path = require("node:path");
const { DEFAULT_NOTICE_CHOICES } = require("./web-notifications");

// System Settings › Notifications keeps each app's switches in this file; bit 23 of an app's flags is its
// "Allow notifications" switch (on for every app that may notify, off once the person turns it off).
const NC_PREFS = path.join(os.homedir(), "Library", "Preferences", "com.apple.ncprefs.plist");
const ALLOW_BIT = 1 << 23;

/** What macOS says now about `bundleId` notifying: "granted", "denied", or null when it has no entry or the file cannot be read. */
function macNotificationState(bundleId, { run = execFile, file = NC_PREFS } = {}) {
  return new Promise((resolve) => {
    // The file holds values JSON cannot carry, so its app list is read as XML.
    run("/usr/bin/plutil", ["-extract", "apps", "xml1", "-o", "-", file], { maxBuffer: 8 * 1024 * 1024 }, (error, stdout) => {
      if (error) return resolve(null);
      const entries = String(stdout).split("<key>bundle-id</key>").slice(1);
      const entry = entries.find((part) => part.match(/^\s*<string>([^<]*)<\/string>/)?.[1] === bundleId);
      const flags = entry?.match(/<key>flags<\/key>\s*<integer>(\d+)<\/integer>/)?.[1];
      if (flags === undefined) return resolve(null);
      resolve(Number(flags) & ALLOW_BIT ? "granted" : "denied");
    });
  });
}

const PROBE = { id: "permissions", title: "AgentSky", body: "You will hear here when an agent finishes.", tag: "permissions" };

const MODES = ["always", "away", "never"];
const modeOf = (saved, fallback) => (saved === false ? "never" : saved === "unfocused" ? "away" : MODES.includes(saved) ? saved : fallback);

/** What the person chose, from this Mac's copy of it. Older copies say `unfocused`, or on and off for a kind. */
function noticeChoices(settings = {}) {
  const { popup } = DEFAULT_NOTICE_CHOICES;
  return {
    popup: { needs_you: modeOf(settings.notifyNeedsYou, popup.needs_you), done: modeOf(settings.notifyFinished, popup.done), shared: modeOf(settings.notifyShared, popup.shared) },
    sound: settings.notifySound !== false,
  };
}

const soundOf = (kind) => (kind === "needs_you" ? "Ping" : "Glass");

function playSystemSound(name) {
  execFile("/usr/bin/afplay", [`/System/Library/Sounds/${name}.aiff`], () => {});
}

class NotificationCenter {
  constructor({ onClick, isWindowFocused, onState = () => {}, soundOn = () => true, play = playSystemSound, t = (text) => text }) {
    this.t = t;
    this.onClick = onClick;
    this.soundOn = soundOn;
    this.play = play;
    this.onState = onState;
    this.isWindowFocused = isWindowFocused;
    this.open = new Map();
    this.byTag = new Map();
    this.unread = 0;
  }

  /**
   * `actions` are button labels; pressing one reports "action" with its index, as a click on the body reports "click".
   * `reply` adds macOS's inline reply, reported as "reply" with the typed text. `quiet` shows it without a sound.
   */
  show({ id, title, body, tag, actions = [], reply = false, quiet = false, attention = true, activate = true, kind = "finished" }, report) {
    if (!Notification.isSupported()) {
      report(id, "error");
      return false;
    }
    if (tag) {
      const previous = this.byTag.get(tag);
      if (previous) this.close(previous);
      this.byTag.set(tag, id);
    }
    const audible = !quiet && this.soundOn();
    const notification = new Notification({ title, body: body || "", silent: !audible, ...(audible ? { sound: soundOf(kind) } : {}), ...(actions.length ? { actions: actions.map((text) => ({ type: "button", text })) } : {}), ...(reply ? { hasReply: true } : {}) });
    this.open.set(id, { notification, tag });
    notification.on("show", () => {
      this.onState("granted");
      report(id, "show");
      if (attention && !this.isWindowFocused()) {
        this.unread += 1;
        app.dock?.setBadge(String(this.unread));
        app.dock?.bounce(kind === "needs_you" ? "critical" : "informational");
      }
    });
    notification.on("click", () => {
      report(id, "click");
      if (activate) this.onClick();
    });
    notification.on("action", (_event, index) => {
      report(id, "action", index);
      if (activate) this.onClick();
    });
    notification.on("reply", (_event, text) => {
      report(id, "reply", text);
    });
    notification.on("close", () => {
      this.forget(id);
      report(id, "close");
    });
    notification.on("failed", () => {
      this.onState("denied");
      this.forget(id);
      report(id, "error");
    });
    notification.show();
    return true;
  }

  /** The sound of `kind` alone, for an alert whose banner stays away while the window is in front. */
  chime(kind) {
    if (this.soundOn()) this.play(soundOf(kind));
  }

  showAndWait(payload, timeoutMs = 10000) {
    if (!Notification.isSupported()) return Promise.resolve("restricted");
    return new Promise((resolve) => {
      let settled = false;
      const finish = (state) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (state !== "granted") this.close(payload.id);
        resolve(state);
      };
      const timer = setTimeout(() => finish("not-determined"), timeoutMs);
      let started = false;
      try {
        started = this.show(payload, (_id, type) => {
          if (type === "show") finish("granted");
          else if (type === "error") finish("denied");
        });
      } catch {
        finish("denied");
        return;
      }
      if (!started) finish("restricted");
    });
  }

  /** Asks macOS for the grant by showing the probe, and keeps a definite answer in `store` as `notifications`.
   *  On macOS 15 the 'show' event fires even for silently-delivered notifications, so we cross-check
   *  the system's own record (ncprefs) once the notification is sent: that is always authoritative. */
  async probe(store, { bundleId = "" } = {}) {
    const state = await this.showAndWait({ ...PROBE, body: this.t(PROBE.body) });
    if (state === "granted" && bundleId) {
      const system = await macNotificationState(bundleId).catch(() => null);
      const definitive = system ?? state;
      if (definitive !== "not-determined") store.write({ notifications: definitive });
      return definitive;
    }
    if (state !== "not-determined") store.write({ notifications: state });
    return state;
  }

  /**
   * The first task started on this Mac asks for the grant without a click,
   * once: a grant is kept; a refusal or a timeout leaves the question to the
   * person in Settings, and nothing asks again by itself.
   */
  async askOnce(store) {
    const saved = store.read();
    if (saved.notifications || saved.notificationsAsked) return saved.notifications ?? null;
    store.write({ notificationsAsked: true });
    const state = await this.showAndWait({ ...PROBE, body: this.t(PROBE.body) });
    if (state === "granted") store.write({ notifications: state });
    return state;
  }

  close(id) {
    const entry = this.open.get(id);
    if (!entry) return;
    entry.notification.close();
    this.forget(id);
  }

  forget(id) {
    const entry = this.open.get(id);
    if (!entry) return;
    this.open.delete(id);
    if (entry.tag && this.byTag.get(entry.tag) === id) this.byTag.delete(entry.tag);
  }

  clearUnread() {
    this.unread = 0;
    app.dock?.setBadge("");
  }
}

module.exports = { NotificationCenter, macNotificationState, noticeChoices };

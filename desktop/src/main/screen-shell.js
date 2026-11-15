"use strict";

// The open side of computer use: the strings the app and the plugin share, the macOS grant prompts, the
// indicators that hold Esc while an agent uses this Mac, and the display-awake hold. The reach itself (reading
// and operating apps) is the closed computer-use device plugin, loaded through ./device-plugins.

const { EventEmitter } = require("node:events");
const { ReachError } = require("./browser-shell");

const SCREEN_ROOT = "screen:";
const SCREEN_LABEL = "Screen";
const ENDED = "The person ended this screen reach on their Mac (Stop, Esc, or they quit the app). It cannot be used again in this task.";
const SETTINGS_PANES = {
  accessibility: "x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?Privacy_Accessibility",
  screen: "x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?Privacy_ScreenCapture",
};

/**
 * Makes macOS list this app under Screen Recording and show its own prompt. macOS adds an app to that list only once
 * the app has tried to capture the screen; opening System Settings alone leaves it out, so the person had to find
 * the app with "+" by hand (and a dev build, running as Electron, was never listed at all). A 1×1 screen capture
 * is the attempt: it returns nothing until the grant is on. Safe to call any number of times.
 */
function registerScreenCapture(desktopCapturer) {
  if (!desktopCapturer?.getSources) return Promise.resolve();
  return Promise.resolve()
    .then(() => desktopCapturer.getSources({ types: ["screen"], thumbnailSize: { width: 1, height: 1 } }))
    .then(() => {}, () => {});
}

/** Asks macOS for the two grants: Accessibility shows its own prompt then its settings pane; Screen Recording
 *  tries one capture (which lists the app and shows macOS's prompt), then opens System Settings at its switch,
 *  since on macOS 12+ the prompt fires only once per app. */
function requestScreenGrants({ systemPreferences, shell, desktopCapturer }, which) {
  if (which === "accessibility") {
    // isTrustedAccessibilityClient(true) shows the system prompt once per process; subsequent calls
    // just return false, so we always open System Settings as well so the person can toggle the switch.
    systemPreferences.isTrustedAccessibilityClient(true);
    if (!systemPreferences.isTrustedAccessibilityClient(false)) void shell.openExternal(SETTINGS_PANES.accessibility);
    return;
  }
  if (which !== "screen") return;
  if (systemPreferences.getMediaAccessStatus("screen") === "granted") return;
  void registerScreenCapture(desktopCapturer).then(() => {
    if (systemPreferences.getMediaAccessStatus("screen") !== "granted") void shell.openExternal(SETTINGS_PANES.screen);
  });
}

/**
 * The indicators of the screen reaches an agent is using now. Codex's computer
 * use shows no bar over the person's screen, so neither does AgentSky: the chat
 * says an agent is using this Mac (with Stop), the menu-bar item says so while
 * any reach is in use (`onChange(live)` redraws it), and Esc anywhere stops
 * every reach in use for as long as one is. `open({ label })` answers the
 * indicator a `ScreenReach` takes; `stopAll()` is the menu-bar item's Stop.
 * `globalShortcut` is Electron's.
 */
function createScreenIndicators({ globalShortcut, onChange = () => {} }) {
  const live = new Set();
  const changed = () => { try { onChange(live.size); } catch {} };
  const escape = () => { for (const indicator of [...live]) indicator.emit("escape"); };
  return {
    open({ label }) {
      const indicator = new EventEmitter();
      let closed = false;
      Object.assign(indicator, {
        label,
        show() {},
        close() {
          if (closed) return;
          closed = true;
          if (!live.delete(indicator)) return;
          if (live.size === 0) globalShortcut.unregister("Escape");
          changed();
        },
      });
      if (live.size === 0) {
        let registered = false;
        try { registered = globalShortcut.register("Escape", escape); } catch {}
        if (!registered) throw new ReachError("AgentSky could not enable Esc to stop computer use. Screen access has not started. Try again when the shortcut is available.");
      }
      live.add(indicator);
      changed();
      return indicator;
    },
    live() {
      return live.size;
    },
    stopAll() {
      for (const indicator of [...live]) indicator.emit("stop");
    },
  };
}

/**
 * Keeps this Mac's display awake while any screen reach is in use, so an agent that is only reading the screen
 * (screenshots, no input) is not cut off by display sleep and the idle lock that follows it. Released the moment
 * the last reach ends. It does not unlock a Mac that is already locked. `powerSaveBlocker` is Electron's.
 */
function createAwakeHold({ powerSaveBlocker }) {
  let id = null;
  return {
    update(live) {
      if (live > 0 && id === null) {
        try { id = powerSaveBlocker.start("prevent-display-sleep"); } catch { id = null; }
      } else if (!(live > 0) && id !== null) {
        try { if (powerSaveBlocker.isStarted(id)) powerSaveBlocker.stop(id); } catch {}
        id = null;
      }
    },
    held() {
      return id !== null;
    },
  };
}

/**
 * How the menu-bar item and the Dock menu look while `live` screen reaches are in use: a title, a tooltip, a first
 * menu line, and the Stop item's label. Null while none is.
 */
function indicatorLook(live, t = (text, values) => (values ? text.replace(/\{(\w+)\}/g, (match, name) => values[name] ?? match) : text)) {
  if (!(live > 0)) return null;
  return {
    title: t("● Using this Mac"),
    tooltip: t("AgentSky — an agent is using this Mac. Press Esc to stop it."),
    status: live === 1 ? t("An agent is using this Mac") : t("{count} agents are using this Mac", { count: live }),
    stop: t("Stop Using This Mac (Esc)"),
  };
}

module.exports = {
  indicatorLook,
  SCREEN_ROOT,
  SCREEN_LABEL,
  SETTINGS_PANES,
  ENDED,
  requestScreenGrants,
  createScreenIndicators,
  createAwakeHold,
};

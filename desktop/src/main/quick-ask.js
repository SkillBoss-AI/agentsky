"use strict";

const { BrowserWindow, nativeTheme, screen } = require("electron");
const path = require("node:path");

const { ORIGIN } = require("./app-protocol");

const PAGE = "/quick-ask.html";
const WIDTH = 680;
const HEIGHT = 124;
const VIEWS = new Set(["new", "settings"]);

function isView(value) {
  return typeof value === "string" && VIEWS.has(value);
}

function placement(workArea) {
  return {
    x: Math.round(workArea.x + (workArea.width - WIDTH) / 2),
    y: Math.round(workArea.y + workArea.height * 0.22),
  };
}

let window = null;
let ready = false;
let summoned = false;
let accent = null;
let followingTheme = false;
let language = "en";

const background = () => (nativeTheme.shouldUseDarkColors ? "#212121" : "#ffffff");

/** Paints the panel in the current appearance and accent; light or dark itself reaches the page through the system. */
function paint() {
  if (!window || window.isDestroyed()) return;
  window.setBackgroundColor(background());
  window.webContents.send("quick-ask:accent", accent);
  window.webContents.send("settings:changed", { language });
}

/** The accent the panel uses (null for the default), from Settings. */
function setAccent(value) {
  accent = value ?? null;
  paint();
}

/** Updates only the panel's interface language, leaving its unsent text and input state intact. */
function setLanguage(value) {
  if (value !== "en" && value !== "zh") throw new Error("invalid language");
  language = value;
  if (window && !window.isDestroyed()) window.webContents.send("settings:changed", { language });
}

function create({ partition }) {
  window = new BrowserWindow({
    width: WIDTH,
    height: HEIGHT,
    type: "panel",
    frame: false,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    show: false,
    title: "Quick Ask",
    backgroundColor: background(),
    webPreferences: {
      preload: path.join(__dirname, "..", "preload-quick-ask.js"),
      partition,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
  const panel = window;
  panel.webContents.on("did-finish-load", () => { if (window === panel) paint(); });
  if (!followingTheme) {
    nativeTheme.on("updated", paint);
    followingTheme = true;
  }
  window.loadURL(`${ORIGIN}${PAGE}`);
  panel.on("blur", () => { if (window === panel) hide(); });
  panel.on("closed", () => {
    if (window !== panel) return;
    window = null;
    ready = false;
    summoned = false;
  });
  return window;
}

function prepare(options) {
  const created = !window || window.isDestroyed();
  if (created) {
    create(options);
    ready = false;
    summoned = false;
    const panel = window;
    panel.once("ready-to-show", () => {
      if (window !== panel || panel.isDestroyed()) return;
      ready = true;
      if (summoned) present();
    });
  }
  return { window, created };
}

function present() {
  const { x, y } = placement(screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea);
  window.setPosition(x, y);
  window.show();
  window.focus();
}

function show(options) {
  const prepared = prepare(options);
  summoned = true;
  if (ready) present();
  return prepared;
}

function hide() {
  summoned = false;
  if (window && !window.isDestroyed() && window.isVisible()) window.hide();
}

function toggle(options) {
  if (window && !window.isDestroyed() && (window.isVisible() || (summoned && !ready))) {
    hide();
    return { window, created: false };
  }
  return show(options);
}

/** Discards only the previous account's transient panel and immediately revokes its renderer. */
function reset() {
  const previous = window;
  window = null;
  ready = false;
  summoned = false;
  if (previous && !previous.isDestroyed()) {
    previous.hide();
    previous.destroy();
  }
}

function accepts(event) {
  if (!window || window.isDestroyed() || event.sender !== window.webContents) return false;
  if (event.senderFrame !== event.sender.mainFrame) return false;
  return event.senderFrame.url === `${ORIGIN}${PAGE}`;
}

module.exports = { isView, placement, prepare, show, hide, toggle, accepts, setAccent, setLanguage, reset };

"use strict";

const { EventEmitter } = require("node:events");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { Worker } = require("node:worker_threads");
const { LineStream } = require("./helper-stream");
const { applyVocabulary } = require("./speech-text");
const { helperPath, helperAvailable } = require("./helper-path");

/** The Mac's microphones, as the helper lists them: `{ uid, name, isDefault }`. */
function listInputs() {
  return new Promise((resolve, reject) => {
    if (!helperAvailable()) {
      reject(new Error("The AgentSky helper is not built. Run `npm run build:helper`."));
      return;
    }
    const child = spawn(helperPath(), ["inputs"], { stdio: ["ignore", "pipe", "ignore"] });
    const stream = new LineStream();
    let devices = null;
    child.stdout.on("data", (chunk) => {
      for (const message of stream.push(chunk)) if (message.type === "inputs") devices = message.devices;
    });
    child.on("error", reject);
    child.on("close", () => (devices ? resolve(devices) : reject(new Error("The helper did not list the microphones."))));
  });
}

/** 16-bit samples from the helper, as the floats a model reads. */
function samplesFrom(base64) {
  const bytes = Buffer.from(base64, "base64");
  const ints = new Int16Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.length / 2));
  const floats = new Float32Array(ints.length);
  for (let i = 0; i < ints.length; i += 1) floats[i] = ints[i] / 32768;
  return floats;
}

function permissionsReport(command, locale) {
  return new Promise((resolve, reject) => {
    if (!helperAvailable()) {
      reject(new Error("The AgentSky helper is not built. Run `npm run build:helper`."));
      return;
    }
    const child = spawn(helperPath(), [command, "--locale", locale], { stdio: ["ignore", "pipe", "ignore"] });
    const stream = new LineStream();
    let report = null;
    child.stdout.on("data", (chunk) => {
      for (const message of stream.push(chunk)) {
        if (message.type === "permissions") report = message;
      }
    });
    child.on("error", reject);
    child.on("close", () => {
      if (report) resolve(report);
      else reject(new Error("The helper did not report its permission state."));
    });
  });
}

function checkPermissions(locale = "en-US") {
  return permissionsReport("check", locale);
}

function requestPermissions(locale = "en-US") {
  return permissionsReport("authorize", locale);
}

/** The languages dictation offers, as the recogniser's locales. */
const DICTATION_LANGUAGES = [
  { id: "zh-CN", label: "中文" },
  { id: "en-US", label: "English" },
  { id: "zh-TW", label: "中文（台灣）" },
  { id: "yue-CN", label: "粵語" },
  { id: "ja-JP", label: "日本語" },
  { id: "ko-KR", label: "한국어" },
  { id: "es-ES", label: "Español" },
  { id: "fr-FR", label: "Français" },
  { id: "de-DE", label: "Deutsch" },
];

/**
 * The recogniser locale for a take. A chosen language wins. "auto" (the
 * default) takes Chinese when the Mac lists Chinese among its languages at
 * all, because a Chinese speaker's Mac is often set to English while they
 * speak Chinese, and the Chinese recogniser keeps the English words said
 * between; otherwise the Mac's first language.
 */
function resolveDictationLocale(setting, preferred = []) {
  if (setting && setting !== "auto") return setting;
  const languages = preferred.map((entry) => String(entry));
  const chinese = languages.find((entry) => /^zh(?:$|[-_])/i.test(entry));
  if (chinese) return /^zh[-_](?:Hant|TW|HK|MO)/i.test(chinese) ? "zh-TW" : "zh-CN";
  const first = languages[0] ?? "en-US";
  const exact = DICTATION_LANGUAGES.find((entry) => entry.id.toLowerCase() === first.toLowerCase());
  if (exact) return exact.id;
  const sameLanguage = DICTATION_LANGUAGES.find((entry) => entry.id.split("-")[0] === first.split(/[-_]/)[0]);
  return sameLanguage?.id ?? first.replace("_", "-");
}

/** Which pane fixes a helper error, or null when none does. */
function paneFor(code) {
  if (code === "mic_denied") return "microphone";
  if (code === "speech_denied") return "speech";
  if (code === "no_recognizer" || code === "recognizer_unavailable") return "dictation";
  return null;
}

class Dictation extends EventEmitter {
  constructor() {
    super();
    this.child = null;
    this.text = "";
    this.makeWorker = (file, options) => new Worker(file, options);
  }

  get running() {
    return this.child !== null;
  }

  /**
   * Starts a take. `engine` is "apple" (the Mac's own recogniser, in the
   * helper) or a local model `{ model, dir, runtime }` (the helper only
   * captures the microphone and a worker runs the model). Both report the
   * same events, so the composer cannot tell them apart. `device` is a
   * microphone's UID; `vocabulary` the person's words; `file` plays a
   * recording instead of the microphone.
   */
  start(locale, { engine = "apple", device = "", vocabulary = [], file = "" } = {}) {
    if (this.child) return;
    if (!helperAvailable()) {
      this.emit("error", { code: "helper_missing", message: "The AgentSky helper is not built. Run `npm run build:helper`." });
      this.emit("end");
      return;
    }
    this.text = "";
    this.settled = false;
    this.vocabulary = vocabulary;
    this.worker = null;
    const local = engine !== "apple" && engine?.model;
    const args = local ? ["capture"] : ["transcribe", "--locale", locale || "en-US"];
    if (device) args.push("--device", device);
    if (file) args.push("--file", file);
    if (!local && vocabulary.length) args.push("--vocabulary", vocabulary.join("\n"));
    const child = spawn(helperPath(), args, { stdio: ["pipe", "pipe", "pipe"] });
    this.child = child;
    if (local) this.startModel(engine);
    const stream = new LineStream();
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      for (const message of stream.push(chunk)) this.handle(message);
    });
    child.stderr.on("data", (chunk) => {
      stderr = (stderr + chunk.toString()).slice(-2000);
    });
    child.on("error", (error) => {
      this.settled = true;
      this.emit("error", { code: "helper_failed", message: error.message });
    });
    child.on("close", (code, signal) => {
      if (this.child === child) this.child = null;
      if (this.worker && !this.settled) {
        // The microphone closed; the model settles the last words and the take ends when it has.
        this.worker.postMessage({ type: "finish" });
        return;
      }
      if (!this.settled) {
        const detail = stderr.trim() || `exit ${signal ?? code}`;
        this.emit("error", { code: "helper_failed", message: `The dictation helper stopped unexpectedly (${detail}).` });
      }
      this.endModel();
      this.emit("end", this.text);
    });
  }

  /**
   * The model loads while the microphone is already open (Orca's
   * DictationController does the same): audio heard before it is ready waits,
   * so the first words are not lost.
   */
  startModel({ model, dir, runtime }) {
    const worker = this.makeWorker(path.join(__dirname, "speech-worker.js"), { workerData: { runtime, model, dir } });
    this.worker = worker;
    this.waiting = [];
    worker.on("message", (message) => {
      if (this.worker !== worker) return;
      if (message.type === "ready") {
        for (const samples of this.waiting) worker.postMessage({ type: "audio", samples }, [samples.buffer]);
        this.waiting = null;
      } else if (message.type === "text") this.handle({ type: "partial", text: message.text });
      else if (message.type === "final") {
        this.handle({ type: "final", text: message.text });
        this.endModel();
        if (!this.child) this.emit("end", this.text);
      } else if (message.type === "error") {
        this.handle({ type: "error", code: "model_failed", message: `The speech model stopped: ${message.message}` });
        this.endModel();
        if (this.child) this.child.kill("SIGTERM");
        else this.emit("end", this.text);
      }
    });
    worker.on("error", (error) => worker.emit("message", { type: "error", message: error.message }));
  }

  endModel() {
    const worker = this.worker;
    this.worker = null;
    this.waiting = null;
    if (worker) void worker.terminate();
  }

  audio(samples) {
    if (!this.worker) return;
    if (this.waiting) this.waiting.push(samples);
    else this.worker.postMessage({ type: "audio", samples }, [samples.buffer]);
  }

  handle(message) {
    switch (message.type) {
      case "level":
        this.emit("level", typeof message.level === "number" ? message.level : 0);
        break;
      case "partial":
        if (message.text === "" && this.text !== "") break;
        this.text = applyVocabulary(message.text, this.vocabulary);
        this.emit("partial", this.text);
        break;
      case "final":
        this.settled = true;
        this.text = message.cancelled ? "" : applyVocabulary(message.text, this.vocabulary) || this.text;
        this.emit("final", this.text);
        break;
      case "audio":
        this.audio(samplesFrom(message.pcm));
        break;
      case "notice":
        this.emit("notice", { code: message.code, message: message.message });
        break;
      case "error":
        this.settled = true;
        this.emit("error", { code: message.code, message: message.message });
        break;
      default:
        break;
    }
  }

  stop() {
    this.send("stop");
  }

  /** Ends the take and keeps none of it. */
  cancel() {
    if (this.worker) {
      this.endModel();
      this.handle({ type: "final", text: "", cancelled: true });
    }
    this.send("cancel");
  }

  send(command) {
    if (!this.child) return;
    try {
      this.child.stdin.write(`${command}\n`);
    } catch {
      this.child.kill("SIGTERM");
    }
  }
}

module.exports = { helperPath, helperAvailable, checkPermissions, requestPermissions, listInputs, samplesFrom, Dictation, DICTATION_LANGUAGES, resolveDictationLocale, paneFor };

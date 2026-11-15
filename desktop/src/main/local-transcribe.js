"use strict";

/**
 * Transcribes a finished recording with one of the local speech models, for the
 * languages Apple's on-device recogniser does not cover.
 *
 * A call is transcribed on this Mac or not at all, which left zh-TW, ja-JP and
 * ko-KR with empty notes: macOS ships no local model for them, and sending the
 * audio to a server is the thing that rule exists to prevent. SenseVoice covers
 * Chinese, English, Cantonese, Japanese and Korean in one model and runs
 * entirely here — so the answer to those languages was never a cloud tier, it
 * was a model the app already offers.
 *
 * This is the finished-file path: the whole channel is present at once, so one
 * offline decode is the whole job. The app runs it through
 * `transcribeFileInWorker`, in `speech-worker.js`, so an hour of audio never
 * holds up the main process.
 */

const fs = require("node:fs");
const path = require("node:path");
const { Worker } = require("node:worker_threads");
const { findModel, runtimePath } = require("./speech-models");
const { OfflineSegments, EchoGate, spokenEnough, CALL_QUIETEST_DB, normalized } = require("./speech-segments");

const RATE = 16_000;
/** The only local model that covers the languages this exists for. */
const MODEL_ID = "sense-voice";

/**
 * Recognises a whole channel and returns what it heard.
 *
 * Returns `null` when the runtime or model is unavailable. An empty string
 * means no speech was detected; it must not trigger another recognizer.
 */
function localDecoder({ modelDir, runtime = runtimePath(), require: load = require }) {
  const model = findModel(MODEL_ID);
  if (!model || !modelDir) return null;
  let sherpa;
  try {
    sherpa = load(runtime);
  } catch {
    return null;
  }

  const fileNamed = (part) => {
    const entry = model.files.find((candidate) => candidate.name.includes(part));
    return entry ? path.join(modelDir, entry.name) : null;
  };
  const weights = fileNamed("model");
  const tokens = fileNamed("tokens.txt");
  // Checked before the recognizer is built: its own validation prints to stderr
  // and would make a model that is simply not downloaded look like a fault.
  if (!weights || !tokens || !fs.existsSync(weights) || !fs.existsSync(tokens)) return null;

  try {
    const recognizer = sherpa.createOfflineRecognizer({
      featConfig: { sampleRate: RATE, featureDim: 80 },
      modelConfig: {
        tokens,
        numThreads: 2,
        provider: "cpu",
        debug: 0,
        senseVoice: { model: weights, language: "", useInverseTextNormalization: 1 },
      },
      decodingMethod: "greedy_search",
    });
    return (chunk, rate = RATE) => {
      const stream = sherpa.createOfflineStream(recognizer);
      sherpa.acceptWaveformOffline(stream, { sampleRate: rate, samples: chunk });
      sherpa.decodeOfflineStream(recognizer, stream);
      return JSON.parse(sherpa.getOfflineStreamResultAsJson(stream))?.text?.trim() ?? "";
    };
  } catch {
    return null;
  }
}

/**
 * Transcribes bounded stretches of one recorded channel, with automatic language
 * detection. `reference` is the call's other channel when `samples` is the mic:
 * what the mic heard of the other side is removed first (`EchoGate`).
 */
function transcribeLocally({ samples, reference = null, rate = RATE, ...options }) {
  if (!samples?.length) return null;
  const decode = localDecoder(options);
  if (!decode) return null;
  try {
    const echo = reference ? new EchoGate() : null;
    const segments = new OfflineSegments((chunk) => decode(normalized(chunk), rate), () => {},
      { every: Infinity, quietest: CALL_QUIETEST_DB, ...(echo ? { keep: spokenEnough(echo) } : {}) });
    const window = Math.round(rate / 10);
    for (let offset = 0; offset < samples.length; offset += window) {
      const chunk = samples.subarray(offset, offset + window);
      const kept = echo ? echo.gate(chunk, reference.subarray(offset, offset + window)) : chunk;
      segments.push(kept ?? new Float32Array(chunk.length), { cut: !kept });
    }
    return segments.finish();
  } catch {
    return null;
  }
}

/**
 * `transcribeLocally` over one channel of a recording, in a worker thread.
 * Answers what it heard, or `null` when the model is not here, the recording
 * cannot be read, or the worker takes longer than `timeoutMs`.
 */
function transcribeFileInWorker({ file, channel, modelDir, runtime = runtimePath(), timeoutMs = 600_000,
                                  makeWorker = (script, options) => new Worker(script, options) }) {
  return new Promise((resolve) => {
    let worker;
    try {
      worker = makeWorker(path.join(__dirname, "speech-worker.js"), { workerData: { task: "file", file, channel, modelDir, runtime } });
    } catch {
      resolve(null);
      return;
    }
    let settled = false;
    const finish = (text) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      void worker.terminate();
      resolve(typeof text === "string" ? text : null);
    };
    const timer = setTimeout(() => finish(null), timeoutMs);
    worker.on("message", (message) => { if (message?.type === "final") finish(message.text); });
    worker.on("error", () => finish(null));
    worker.on("exit", () => finish(null));
  });
}

module.exports = { MODEL_ID, RATE, localDecoder, transcribeFileInWorker, transcribeLocally };

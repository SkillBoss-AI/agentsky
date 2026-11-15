"use strict";

// Local speech models, in a worker thread so decoding never holds up the app.
//
// A live take (workerData `{ runtime, model, dir }`): the main thread sends
// `audio` (16 kHz mono Float32) and `finish`; the worker answers `ready` once
// the model is loaded, `text` with the whole take so far, and `final`.
//
// A finished recording (workerData `{ task: "file", file, channel, modelDir,
// runtime }`): the worker reads that channel and answers one `final`, whose
// text is null when the model or runtime is not here.

const path = require("node:path");
const { parentPort, workerData } = require("node:worker_threads");
const { OfflineSegments, StreamingSegments, RATE } = require("./speech-segments");

function transcribeFile({ file, channel, modelDir, runtime }) {
  const { readWavChannel } = require("./voiceprint");
  const { transcribeLocally } = require("./local-transcribe");
  let text = null;
  try {
    const read = readWavChannel(file, channel);
    // The mic (channel 0) is transcribed without what it heard of the far side.
    let reference = null;
    if (channel === 0) try { reference = readWavChannel(file, 1).samples; } catch {}
    text = transcribeLocally({ samples: read.samples, reference, rate: read.rate, modelDir, runtime });
  } catch {
    text = null;
  }
  parentPort.postMessage({ type: "final", text });
}

function liveTake({ runtime, model, dir }) {
  const file = (name) => path.join(dir, model.files.find((entry) => entry.name.includes(name)).name);
  const tokens = model.files.find((entry) => entry.name.endsWith("tokens.txt")).name;
  const feat = { sampleRate: RATE, featureDim: 80 };

  function offline(sherpa) {
    const modelConfig = { tokens: path.join(dir, tokens), numThreads: 2, provider: "cpu", debug: 0 };
    modelConfig.senseVoice = { model: file("model"), language: "", useInverseTextNormalization: 1 };
    const recognizer = sherpa.createOfflineRecognizer({ featConfig: feat, modelConfig, decodingMethod: "greedy_search" });
    const decode = (samples) => {
      const stream = sherpa.createOfflineStream(recognizer);
      sherpa.acceptWaveformOffline(stream, { sampleRate: RATE, samples });
      sherpa.decodeOfflineStream(recognizer, stream);
      return JSON.parse(sherpa.getOfflineStreamResultAsJson(stream))?.text?.trim() ?? "";
    };
    return new OfflineSegments(decode, (text) => parentPort.postMessage({ type: "text", text }));
  }

  function streaming(sherpa) {
    const recognizer = sherpa.createOnlineRecognizer({
      featConfig: feat,
      modelConfig: {
        paraformer: { encoder: file("encoder"), decoder: file("decoder") },
        tokens: path.join(dir, tokens),
        numThreads: 1,
        provider: "cpu",
        debug: 0,
      },
      decodingMethod: "greedy_search",
      enableEndpoint: 1,
      rule1MinTrailingSilence: 2.4,
      rule2MinTrailingSilence: 1.2,
      rule3MinUtteranceLength: 20,
    });
    const stream = sherpa.createOnlineStream(recognizer);
    const decode = () => {
      while (sherpa.isOnlineStreamReady(recognizer, stream)) sherpa.decodeOnlineStream(recognizer, stream);
    };
    return new StreamingSegments({
      accept(samples) {
        sherpa.acceptWaveformOnline(stream, { sampleRate: RATE, samples });
        decode();
      },
      text: () => JSON.parse(sherpa.getOnlineStreamResultAsJson(recognizer, stream))?.text ?? "",
      endpoint: () => sherpa.isEndpoint(recognizer, stream),
      reset: () => sherpa.reset(recognizer, stream),
      flush() {
        // The model holds back the last moment of audio until it sees more; give it a little silence.
        sherpa.acceptWaveformOnline(stream, { sampleRate: RATE, samples: new Float32Array(RATE * 0.6) });
        sherpa.inputFinished(stream);
        decode();
      },
    }, (text) => parentPort.postMessage({ type: "text", text }));
  }

  let take = null;
  try {
    const sherpa = require(runtime);
    take = model.streaming ? streaming(sherpa) : offline(sherpa);
    parentPort.postMessage({ type: "ready" });
  } catch (error) {
    parentPort.postMessage({ type: "error", message: String(error?.message ?? error) });
  }

  parentPort.on("message", (message) => {
    if (!take) return;
    try {
      if (message.type === "audio") take.push(message.samples);
      if (message.type === "finish") {
        parentPort.postMessage({ type: "final", text: take.finish() });
        take = null;
      }
    } catch (error) {
      parentPort.postMessage({ type: "error", message: String(error?.message ?? error) });
    }
  });
}

if (workerData?.task === "file") transcribeFile(workerData);
else liveTake(workerData);

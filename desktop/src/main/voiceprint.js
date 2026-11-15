"use strict";

/**
 * Turns a stretch of a call into a voice embedding, using the speech runtime
 * the app already ships.
 *
 * Why this exists: the diarizer's hand-rolled cepstral features separate two
 * synthetic tones and little else — its own comment says so, and the threshold
 * it needs could only be measured against audio nobody has. A trained speaker
 * embedding has a published operating point instead of a tuned constant, which
 * is the difference between a voice count that can be defended and one that
 * cannot.
 *
 * It costs no new dependency. `libsherpa-onnx-c-api.dylib` already exports the
 * speaker-embedding API and the Node addon already binds it; the model is one
 * more pinned, hashed entry in the downloader that fetches the dictation
 * models. Recordings are 16 kHz mono per channel, which is exactly what this
 * model expects.
 */

const fs = require("node:fs");
const path = require("node:path");
const { findModel, runtimePath } = require("./speech-models");

const MODEL_ID = "campplus-zh";

/**
 * Cosine similarity at or above which two stretches are the same person.
 *
 * This is the operating point published for this model family, not a number
 * measured on one machine's audio. Measured through the shipped runtime on
 * two synthetic voices, the same voice scores 1.0000 against itself and a
 * different one 0.2153 — the boundary sits well clear of both, which is the
 * property a tuned threshold never had.
 */
const SAME_VOICE = 0.5;

/**
 * The most audio one embedding is computed from.
 *
 * The extractor holds every frame of its input at once, about 2.4 MB per
 * second of audio, and an allocation it cannot make aborts the whole app:
 * a 28-minute call's far side took the Mac app down every time it tried to
 * finish that note, and again on every launch that retried it. A print
 * settles within seconds of speech, so a minute is far more than it needs.
 */
const MAX_EMBED_SECONDS = 60;
/** Longer input is sampled as this many evenly spaced windows, so the print still covers the whole voice. */
const EMBED_WINDOWS = 12;

/** At most `seconds` of `samples`, taken as evenly spaced windows from start to end. */
function boundedSamples(samples, rate = 16_000, seconds = MAX_EMBED_SECONDS) {
  const limit = Math.floor(rate * seconds);
  if (samples.length <= limit) return samples;
  const size = Math.floor(limit / EMBED_WINDOWS);
  const stride = (samples.length - size) / (EMBED_WINDOWS - 1);
  const bounded = new Float32Array(size * EMBED_WINDOWS);
  for (let window = 0; window < EMBED_WINDOWS; window += 1) {
    const from = Math.round(window * stride);
    bounded.set(samples.subarray(from, from + size), window * size);
  }
  return bounded;
}

/**
 * The same samples `boundedSamples` would take from these `spans` joined end
 * to end, without joining them first. A voice can be most of an hour-long
 * channel, and the print only ever reads a minute of it, so the whole voice
 * is never copied just to be cut down again.
 */
function boundedSpans(samples, spans, rate = 16_000, seconds = MAX_EMBED_SECONDS) {
  const parts = [];
  let total = 0;
  for (const [start, end] of spans ?? []) {
    const from = Math.max(0, Math.floor(start * rate));
    const to = Math.min(samples.length, Math.ceil(end * rate));
    if (to > from) { parts.push([from, to]); total += to - from; }
  }
  const limit = Math.floor(rate * seconds);
  const copy = (into, at, position, count) => {
    // Copies `count` samples starting `position` samples into the joined spans.
    for (const [from, to] of parts) {
      if (count <= 0) return;
      const length = to - from;
      if (position >= length) { position -= length; continue; }
      const take = Math.min(count, length - position);
      into.set(samples.subarray(from + position, from + position + take), at);
      at += take;
      count -= take;
      position = 0;
    }
  };
  if (total <= limit) {
    const joined = new Float32Array(total);
    copy(joined, 0, 0, total);
    return joined;
  }
  const size = Math.floor(limit / EMBED_WINDOWS);
  const stride = (total - size) / (EMBED_WINDOWS - 1);
  const bounded = new Float32Array(size * EMBED_WINDOWS);
  for (let window = 0; window < EMBED_WINDOWS; window += 1) {
    copy(bounded, window * size, Math.round(window * stride), size);
  }
  return bounded;
}

/** How much of a recording is read at once: the file is never held whole, only the one channel asked for. */
const READ_BLOCK_BYTES = 4 * 1024 * 1024;

/**
 * Reads a 16-bit PCM WAV and returns one channel as Float32, with its rate.
 *
 * Read a block at a time: an hour-long call is about 230 MB on disk, and
 * reading it whole held the file and the channel at once, twice what the
 * channel alone needs.
 */
function readWavChannel(file, channel = 0, { blockBytes = READ_BLOCK_BYTES } = {}) {
  const fd = fs.openSync(file, "r");
  try {
    const length = fs.fstatSync(fd).size;
    const read = (bytes, position) => {
      const buffer = Buffer.alloc(bytes);
      const got = fs.readSync(fd, buffer, 0, bytes, position);
      return got === bytes ? buffer : buffer.subarray(0, got);
    };
    const head = length >= 44 ? read(12, 0) : Buffer.alloc(0);
    if (head.length < 12 || head.toString("ascii", 0, 4) !== "RIFF" || head.toString("ascii", 8, 12) !== "WAVE") {
      throw new Error("not a WAV file");
    }
    let offset = 12;
    let format = null;
    while (offset + 8 <= length) {
      const chunk = read(8, offset);
      const id = chunk.toString("ascii", 0, 4);
      const size = chunk.readUInt32LE(4);
      const body = offset + 8;
      if (id === "fmt ") {
        const fmt = read(16, body);
        format = {
          channels: fmt.readUInt16LE(2),
          rate: fmt.readUInt32LE(4),
          bits: fmt.readUInt16LE(14),
        };
      } else if (id === "data") {
        if (!format) throw new Error("WAV data came before its format");
        if (format.bits !== 16) throw new Error(`only 16-bit WAV is read, not ${format.bits}-bit`);
        const wanted = Math.min(channel, format.channels - 1);
        const frameBytes = 2 * format.channels;
        const frames = Math.floor(Math.min(size, length - body) / frameBytes);
        const out = new Float32Array(frames);
        const perBlock = Math.max(1, Math.floor(blockBytes / frameBytes));
        for (let first = 0; first < frames; first += perBlock) {
          const count = Math.min(perBlock, frames - first);
          const block = read(count * frameBytes, body + first * frameBytes);
          const got = Math.floor(block.length / frameBytes);
          for (let frame = 0; frame < got; frame++) {
            out[first + frame] = block.readInt16LE((frame * format.channels + wanted) * 2) / 32768;
          }
        }
        return { samples: out, rate: format.rate, channels: format.channels };
      }
      // Chunks are word-aligned, so an odd size is followed by a pad byte.
      offset = body + size + (size % 2);
    }
    throw new Error("WAV had no data chunk");
  } finally {
    fs.closeSync(fd);
  }
}

/** Cosine similarity of two embeddings; 0 when either is empty. */
function similarity(left, right) {
  if (!left?.length || !right?.length || left.length !== right.length) return 0;
  let dot = 0;
  let leftNorm = 0;
  let rightNorm = 0;
  for (let index = 0; index < left.length; index += 1) {
    dot += left[index] * right[index];
    leftNorm += left[index] * left[index];
    rightNorm += right[index] * right[index];
  }
  const scale = Math.sqrt(leftNorm) * Math.sqrt(rightNorm);
  return scale === 0 ? 0 : dot / scale;
}

/**
 * The extractor, or `null` when the runtime or the model is not here.
 *
 * Returning null rather than throwing is deliberate: the model is an optional
 * download, so every caller has to work without it, and a note that labels
 * voices by position is the documented behaviour in that case.
 */
function open({ modelDir, runtime = runtimePath(), require: load = require } = {}) {
  const model = findModel(MODEL_ID);
  if (!model || !modelDir || !fs.existsSync(runtime)) return null;
  const file = path.join(modelDir, model.files[0].name);
  if (!fs.existsSync(file)) return null;
  let sherpa;
  try {
    sherpa = load(runtime);
  } catch {
    return null;
  }
  const extractor = sherpa.createSpeakerEmbeddingExtractor({
    model: file, numThreads: 2, debug: 0, provider: "cpu",
  });
  return {
    dimensions: sherpa.speakerEmbeddingExtractorDim(extractor),
    /**
     * One embedding for a run of 16 kHz mono samples.
     *
     * The extractor's stream is an online stream, so the waveform goes in with
     * `acceptWaveformOnline` — `acceptWaveformOffline` reads an uninitialised
     * rate off it and aborts the process. The embedding is copied out (the
     * third argument) rather than returned as an external buffer, which
     * Electron's memory cage rejects with "External buffers are not allowed".
     */
    embed(samples, rate = 16_000) {
      if (!samples?.length) return [];
      const stream = sherpa.speakerEmbeddingExtractorCreateStream(extractor);
      sherpa.acceptWaveformOnline(stream, { sampleRate: rate, samples: boundedSamples(samples, rate) });
      sherpa.inputFinished(stream);
      return sherpa.speakerEmbeddingExtractorComputeEmbedding(extractor, stream, false);
    },
  };
}

module.exports = { MAX_EMBED_SECONDS, MODEL_ID, SAME_VOICE, boundedSamples, boundedSpans, open, readWavChannel, similarity };

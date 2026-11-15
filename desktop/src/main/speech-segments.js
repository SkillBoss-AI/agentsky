"use strict";

const { joinText } = require("./speech-text");

const RATE = 16_000;
const WINDOW = RATE / 10;
/**
 * The quietest a tenth of a second of a call can be and still count as speech.
 * During a WeChat call the Mac's mic reaches the recorder about 30 dB below a
 * Lark or Zoom call: the person's speech sat near -52 dBFS, under the -45 dBFS
 * that dictation uses, and not one of their words was transcribed. Noise is
 * still kept out by the floor, which speech must clear by 12 dB.
 */
const CALL_QUIETEST_DB = -65;

/**
 * A take on a model that hears a whole stretch of audio at once (SenseVoice). Audio gathers until a pause after speech, or 25 seconds, and that
 * stretch is decoded into the take's text for good; meanwhile the stretch so
 * far is decoded about once a second, so words appear while the person talks.
 * A long take is never one huge decode (Orca cuts at 30 seconds for the same
 * reason), and a cut lands on the quietest moment near its end, not mid-word.
 * Stretches with no speech in them are dropped, so a model does not invent
 * words for silence.
 *
 * `decode(samples)` returns the text for 16 kHz mono samples; `onText(text)`
 * gets the whole take so far whenever it changes.
 */
class OfflineSegments {
  constructor(decode, onText, { pause = 0.6, longest = 25, every = 0.9, quietest = -45, onSegment = () => {}, keep = () => true } = {}) {
    this.quietest = quietest;
    this.keep = keep;
    this.cutInto = false;
    this.decode = decode;
    this.onText = onText;
    this.onSegment = onSegment;
    this.position = 0;
    this.pauseWindows = Math.round(pause * 10);
    this.longest = longest * RATE;
    this.every = every * RATE;
    this.committed = "";
    this.shown = "";
    this.chunks = [];
    this.length = 0;
    this.sinceDecode = 0;
    this.window = [];
    this.windowLength = 0;
    this.quiet = 0;
    this.heard = false;
    this.floor = -50;
  }

  get text() {
    return this.shown;
  }

  show(text) {
    if (text === this.shown) return;
    this.shown = text;
    this.onText(text);
  }

  pending() {
    const all = new Float32Array(this.length);
    let at = 0;
    for (const chunk of this.chunks) {
      all.set(chunk, at);
      at += chunk.length;
    }
    return all;
  }

  /** Whether a tenth of a second of audio is speech: well above the room, which the floor follows down. */
  measure(samples) {
    let sum = 0;
    for (const sample of samples) sum += sample * sample;
    // Digital silence (a muted mic, or the echo gate's output) says nothing about the room.
    if (sum === 0) { this.quiet += 1; return; }
    const db = 10 * Math.log10(sum / samples.length + 1e-10);
    const speech = db > this.quietest && db > this.floor + 12;
    if (!speech) this.floor = Math.min(db, this.floor * 0.98 + db * 0.02);
    if (speech) {
      if (!this.heard) this.speechFrom = Math.max(0, this.position - samples.length) / RATE;
      this.heard = true;
      this.quiet = 0;
    } else this.quiet += 1;
  }

  /** `cut`: the echo gate silenced this audio; a stretch it cut into is decoded only if `keep` allows. */
  push(samples, { cut = false } = {}) {
    if (cut) this.cutInto = true;
    this.position += samples.length;
    this.chunks.push(samples);
    this.length += samples.length;
    this.sinceDecode += samples.length;
    for (let i = 0; i < samples.length; i += 1) {
      this.window.push(samples[i]);
      if (this.window.length === WINDOW) {
        this.measure(this.window);
        this.window = [];
      }
    }
    if (this.heard && this.quiet >= this.pauseWindows && this.length >= RATE) this.commit(this.pending());
    else if (this.length >= this.longest) this.cut();
    else if (this.heard && this.sinceDecode >= this.every) {
      this.sinceDecode = 0;
      this.show(joinText(this.committed, this.heardText(this.pending())));
    } else if (!this.heard && this.length >= 10 * RATE) this.reset();
  }

  /** Splits a long stretch at its quietest tenth of a second within the last five, and keeps the rest. */
  cut() {
    const all = this.pending();
    const from = Math.max(0, all.length - 5 * RATE);
    let best = all.length;
    let quietest = Infinity;
    for (let start = from; start + WINDOW <= all.length; start += WINDOW / 2) {
      let energy = 0;
      for (let i = start; i < start + WINDOW; i += 1) energy += all[i] * all[i];
      if (energy < quietest) {
        quietest = energy;
        best = start + WINDOW / 2;
      }
    }
    const tail = all.slice(best);
    const cutInto = this.cutInto;
    this.commit(all.slice(0, best));
    if (tail.length) {
      this.position -= tail.length;
      for (let offset = 0; offset < tail.length; offset += WINDOW) this.push(tail.subarray(offset, offset + WINDOW), { cut: cutInto });
    }
  }

  heardText(samples, cutInto = this.cutInto) {
    return !cutInto || this.keep(samples) ? this.decode(samples) : "";
  }

  commit(samples) {
    const heard = this.heard;
    const cutInto = this.cutInto;
    const from = this.speechFrom ?? (this.position - this.length) / RATE;
    const to = (this.position - this.length + samples.length) / RATE;
    this.reset();
    if (!heard) return;
    const text = this.heardText(samples, cutInto).trim();
    if (text) this.onSegment({ text, from, to });
    this.committed = joinText(this.committed, text);
    this.show(this.committed);
  }

  reset() {
    this.cutInto = false;
    this.chunks = [];
    this.length = 0;
    this.sinceDecode = 0;
    this.quiet = 0;
    this.heard = false;
    this.window = [];
  }

  /** The take's last words and its whole text. */
  finish() {
    if (this.window.length) this.measure(this.window);
    if (this.length) this.commit(this.pending());
    else this.show(this.committed);
    return this.committed;
  }
}

/**
 * A take on a streaming model (Paraformer): the model reports the current
 * sentence as it goes and says when it ended; ended sentences are kept.
 * `model` is { accept(samples), text(), endpoint(), reset(), flush() }.
 */
class StreamingSegments {
  constructor(model, onText) {
    this.model = model;
    this.onText = onText;
    this.committed = "";
    this.shown = "";
  }

  get text() {
    return this.shown;
  }

  show(text) {
    if (text === this.shown) return;
    this.shown = text;
    this.onText(text);
  }

  push(samples) {
    this.model.accept(samples);
    const current = this.model.text().trim();
    if (this.model.endpoint()) {
      this.committed = joinText(this.committed, current);
      this.model.reset();
      this.show(this.committed);
    } else this.show(joinText(this.committed, current));
  }

  finish() {
    this.model.flush();
    this.committed = joinText(this.committed, this.model.text().trim());
    this.show(this.committed);
    return this.committed;
  }
}

/**
 * Removes the other side from the microphone before it is transcribed.
 *
 * Without headphones the far end plays through the speakers and reaches the
 * mic nearly as loud as the far channel itself: on a Lark call on 2026-11-02
 * the two were within 1-3 dB, so each side transcribed on its own put every
 * one of the other person's sentences under "我" as well. Comparing the words
 * afterwards (`markPossibleEchoes`) cannot tell an echo from a reply; the
 * audio can. The far channel is the reference: while it is heard, a tenth of
 * a second of mic counts as the owner's only when it is clearly louder than
 * the echo that far audio would leave in the mic, by the echo path learned
 * from the call itself. Everything else on the mic becomes digital silence.
 * With headphones the learned path is far below the far channel, so the
 * owner's speech, even over the other person, passes untouched.
 */
class EchoGate {
  constructor({ margin = 8, hangover = 3, heard = -50 } = {}) {
    this.margin = margin;
    this.hangover = hangover;
    this.heard = heard;
    // Starts by assuming the worst echo path (as loud as the far side) and learns it down.
    this.path = 0;
    this.lastFar = -Infinity;
    this.tail = 0;
    // The room as the mic hears it while the far side is quiet: follows quiet down at once, rises half a dB a second.
    this.floor = null;
  }

  /** Gates equal tenths of a second of near and far audio: the near audio to transcribe, or null where it was only the far side. */
  gate(near, far) {
    const nearDb = decibels(near);
    const farDb = decibels(far);
    if (farDb > this.heard) {
      this.lastFar = farDb;
      this.tail = this.hangover;
      const above = nearDb - farDb;
      // Learned from every tenth the far side is heard, gated or not: learning only
      // from gated tenths locked the path low and let every later echo through.
      const owner = above >= this.path + this.margin;
      this.path = Math.max(-40, Math.min(6, this.path * 0.98 + above * 0.02));
      if (owner) return near;
    } else if (this.tail > 0) {
      // The room keeps ringing for a moment after the far side stops.
      this.tail -= 1;
      if (nearDb >= this.lastFar + this.path + this.margin) return near;
    } else {
      if (nearDb > -100) this.floor = this.floor === null || nearDb < this.floor ? nearDb : this.floor + 0.05;
      return near;
    }
    return null;
  }
}

/**
 * Whether a mic stretch the echo gate cut into still holds enough of the
 * owner's speech to be words: at least `least` tenths `above` the room's floor.
 * Between the far side's words the gate leaves breath and room noise, which the
 * recogniser turns into "The", "Yeah" or a lone full stop. Measured against the
 * room, not a fixed level, because a WeChat call's mic arrives about 30 dB
 * quieter. Pass it as `keep` to `OfflineSegments`.
 */
function spokenEnough(gate, { least = 3, above = 8 } = {}) {
  return (samples) => {
    let tenths = 0;
    for (let i = 0; i + WINDOW <= samples.length; i += WINDOW) {
      const db = decibels(samples.subarray(i, i + WINDOW));
      if (db > CALL_QUIETEST_DB && db >= (gate.floor ?? -Infinity) + above) tenths += 1;
    }
    return tenths >= least;
  };
}

function decibels(samples) {
  let sum = 0;
  for (const sample of samples) sum += sample * sample;
  return 10 * Math.log10(sum / Math.max(1, samples.length) + 1e-10);
}

/**
 * The stretch scaled up so its loudest sample reaches `peak`, at most `most`
 * times, for a recogniser that hears quiet speech as silence. Loud audio is
 * returned unchanged.
 */
function normalized(samples, { peak = 0.5, most = 64 } = {}) {
  let loudest = 0;
  for (const sample of samples) loudest = Math.max(loudest, Math.abs(sample));
  if (loudest === 0 || loudest >= peak) return samples;
  const gain = Math.min(most, peak / loudest);
  const out = new Float32Array(samples.length);
  for (let i = 0; i < samples.length; i += 1) out[i] = samples[i] * gain;
  return out;
}

module.exports = { OfflineSegments, StreamingSegments, EchoGate, spokenEnough, RATE, CALL_QUIETEST_DB, normalized };

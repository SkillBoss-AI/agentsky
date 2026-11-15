"use strict";

const { createHash } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { Readable } = require("node:stream");
const { pipeline } = require("node:stream/promises");

function huggingFace(repository, revision, specs) {
  return specs.map(([name, size, sha256]) => ({
    name,
    url: `https://huggingface.co/${repository}/resolve/${revision}/${encodeURIComponent(name)}?download=true`,
    size,
    sha256,
  }));
}

/**
 * The models a take can run on this Mac instead of Apple's recogniser, plus the
 * one that tells voices apart, as Orca offers them (sherpa-onnx builds on
 * Hugging Face, each file pinned to a revision and a hash). They are downloaded
 * when the person picks one.
 *
 * `kind` separates what the dictation picker offers (`"dictation"`, the
 * default) from a model that is not a dictation engine at all
 * (`"voiceprint"`). They share this owner because they share everything that
 * matters — the pinned revision, the hash check, the half-download handling and
 * the runtime — and a second downloader would have to re-earn all of it.
 */
const SPEECH_MODELS = [
  {
    id: "sense-voice",
    label: "SenseVoice",
    detail: "Chinese, English, Cantonese, Japanese and Korean, mixed in one sentence. Punctuates. The best choice for 中英 dictation.",
    type: "senseVoice",
    streaming: false,
    recommended: true,
    files: huggingFace("csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17", "2365baeacb507f821a0c8120fcee3d484dba7a07", [
      ["model.int8.onnx", 239_233_841, "c71f0ce00bec95b07744e116345e33d8cbbe08cef896382cf907bf4b51a2cd51"],
      ["tokens.txt", 315_894, "f449eb28dc567533d7fa59be34e2abca8784f771850c78a47fb731a31429a1dc"],
    ]),
  },
  {
    id: "paraformer-zh-en",
    label: "Paraformer Bilingual",
    detail: "Chinese and English, words appear as you say them. No punctuation.",
    type: "paraformer",
    streaming: true,
    files: huggingFace("csukuangfj/sherpa-onnx-streaming-paraformer-bilingual-zh-en", "8e40c43232a1c5c66c82111efc5820d3accca11b", [
      ["encoder.int8.onnx", 165_462_184, "81a70226a8934e6ed92aa1d4fc486b428b5398e2f2619ed4897b7294cab90e9a"],
      ["decoder.int8.onnx", 71_664_561, "f3cca9f77bb9d93c8fcbfb63ae617b6b1ee96818df3aa3b151c40658fe38594f"],
      ["tokens.txt", 75_756, "59aba8873a2ed1e122c25fee421e25f283b63290efbde85c1f01a853d83cb6e6"],
    ]),
  },
  {
    id: "campplus-zh",
    kind: "voiceprint",
    label: "CAM++ (Chinese)",
    detail: "Tells voices apart in a group call and recognises an enrolled colleague next time. Trained on Chinese speech; works on other languages less well.",
    type: "speakerEmbedding",
    streaming: false,
    files: huggingFace("csukuangfj/speaker-embedding-models", "0743f301363dec56491a490f6d6cbc9d67f9a3bf", [
      ["3dspeaker_speech_campplus_sv_zh-cn_16k-common.onnx", 28_281_138,
       "f682b514c05d947ee3fa91cd6ec6c5c7543479a128373fa29b1faedccd21fd11"],
    ]),
  },
];

const modelSize = (model) => model.files.reduce((total, file) => total + file.size, 0);
const kindOf = (model) => model.kind ?? "dictation";

function findModel(id) {
  return SPEECH_MODELS.find((model) => model.id === id) ?? null;
}

/** sherpa-onnx's native addon for this Mac's architecture: beside the helper when packaged, under native/ in development. */
function runtimePath() {
  const packaged = path.join(process.resourcesPath || "", "speech-runtime", "sherpa-onnx.node");
  if (fs.existsSync(packaged)) return packaged;
  return path.join(__dirname, "..", "..", "native", "speech-runtime", process.arch, "sherpa-onnx.node");
}

function runtimeAvailable() {
  return fs.existsSync(runtimePath());
}

/** Where downloaded models live, one folder each, with the files only once they are whole and checked. */
class SpeechModels {
  constructor(root) {
    this.root = root;
    this.downloads = new Map();
  }

  dir(id) {
    return path.join(this.root, id);
  }

  installed(id) {
    const model = findModel(id);
    if (!model) return false;
    return model.files.every((file) => {
      try {
        return fs.statSync(path.join(this.dir(id), file.name)).size === file.size;
      } catch {
        return false;
      }
    });
  }

  /**
   * Every model of one kind with its size and whether it is here, downloading
   * (and how far), or neither. Defaults to the dictation engines, so the
   * picker's list is unchanged by a model that is not an engine.
   */
  list(kind = "dictation") {
    return SPEECH_MODELS.filter((model) => kindOf(model) === kind).map((model) => ({
      id: model.id,
      label: model.label,
      detail: model.detail,
      recommended: Boolean(model.recommended),
      size: modelSize(model),
      installed: this.installed(model.id),
      downloading: this.downloads.has(model.id) ? this.downloads.get(model.id).progress : null,
    }));
  }

  /** Fetches a model's files, checking each one's size and hash before it counts. `onProgress` gets 0 to 1. */
  async download(id, onProgress = () => {}, fetchImpl = fetch) {
    const model = findModel(id);
    if (!model) throw new Error("No such speech model.");
    if (this.downloads.has(id)) return this.downloads.get(id).done;
    const controller = new AbortController();
    const entry = { progress: 0, controller, done: null };
    this.downloads.set(id, entry);
    const total = modelSize(model);
    let received = 0;
    entry.done = (async () => {
      const dir = this.dir(id);
      fs.mkdirSync(dir, { recursive: true });
      for (const file of model.files) {
        const target = path.join(dir, file.name);
        try {
          if (fs.statSync(target).size === file.size) {
            received += file.size;
            continue;
          }
        } catch {}
        const partial = `${target}.part`;
        const response = await fetchImpl(file.url, { signal: controller.signal, redirect: "follow" });
        if (!response.ok || !response.body) throw new Error(`The download failed (${response.status}).`);
        const hash = createHash("sha256");
        let bytes = 0;
        const body = Readable.fromWeb(response.body);
        body.on("data", (chunk) => {
          hash.update(chunk);
          bytes += chunk.length;
          entry.progress = Math.min(1, (received + bytes) / total);
          onProgress(entry.progress);
        });
        await pipeline(body, fs.createWriteStream(partial));
        if (bytes !== file.size || hash.digest("hex") !== file.sha256) {
          fs.rmSync(partial, { force: true });
          throw new Error(`${file.name} did not match its published hash.`);
        }
        fs.renameSync(partial, target);
        received += file.size;
      }
      onProgress(1);
    })().finally(() => this.downloads.delete(id));
    return entry.done;
  }

  cancel(id) {
    this.downloads.get(id)?.controller.abort();
  }

  remove(id) {
    if (!findModel(id)) throw new Error("No such speech model.");
    this.cancel(id);
    fs.rmSync(this.dir(id), { recursive: true, force: true });
  }
}

module.exports = { SPEECH_MODELS, SpeechModels, findModel, kindOf, modelSize, runtimePath, runtimeAvailable };

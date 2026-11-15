"use strict";

// Dictates a recording through the same take the composer runs, to check an
// engine without a microphone or a speaker:
//   node scripts/dictate-file.js <recording> [--engine apple|<model id>] [--models <dir>] [--locale zh-CN] [--vocabulary "A,B"]
// It prints each event as a JSON line and the final text last.

const os = require("node:os");
const path = require("node:path");
const { Dictation } = require("../src/main/dictation");
const { SpeechModels, findModel, runtimePath } = require("../src/main/speech-models");
const { parseVocabulary } = require("../src/main/speech-text");

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const at = args.indexOf(`--${name}`);
  return at >= 0 ? args[at + 1] : fallback;
};
const file = path.resolve(args[0]);
const engineId = option("engine", "apple");
const models = new SpeechModels(option("models", path.join(os.homedir(), "Library", "Application Support", "AgentSky", "speech-models")));
let engine = "apple";
if (engineId !== "apple") {
  if (!models.installed(engineId)) throw new Error(`${engineId} is not downloaded under ${models.root}.`);
  engine = { model: findModel(engineId), dir: models.dir(engineId), runtime: runtimePath() };
}
const started = Date.now();
const at = () => ((Date.now() - started) / 1000).toFixed(1);
const dictation = new Dictation();
let partials = 0;
dictation.on("partial", (text) => {
  partials += 1;
  if (partials % 10 === 1) console.log(JSON.stringify({ t: at(), partial: text.slice(-80) }));
});
dictation.on("notice", (notice) => console.log(JSON.stringify({ t: at(), notice })));
dictation.on("error", (error) => console.log(JSON.stringify({ t: at(), error })));
dictation.on("final", (text) => console.log(JSON.stringify({ t: at(), partials, final: text })));
dictation.on("end", () => process.exit(0));
dictation.start(option("locale", "zh-CN"), { engine, file, device: option("device", ""), vocabulary: parseVocabulary(option("vocabulary", "")) });

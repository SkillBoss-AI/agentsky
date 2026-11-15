#!/usr/bin/env node
"use strict";

// Stands in for `agentsky-helper` in the call-notes tests: it speaks the same
// JSON lines on stdout. Each run appends its arguments to `runs.jsonl` in
// FAKE_HELPER_DIR, and a file named after a mode there changes how it behaves:
// `crash` exits right after starting, `die` exits in the middle of a call,
// `hang` never finishes a transcription until SIGTERM; `end-text-only` only
// returns the native recorder's final side transcripts at call-end.

const fs = require("node:fs");
const path = require("node:path");

const dir = process.env.FAKE_HELPER_DIR;
const args = process.argv.slice(2);
const say = (message, complete) => process.stdout.write(`${JSON.stringify(message)}\n`, complete);
const has = (name) => fs.existsSync(path.join(dir, name));
const option = (name) => args[args.indexOf(`--${name}`) + 1];
fs.appendFileSync(path.join(dir, "runs.jsonl"), `${JSON.stringify(args)}\n`);

if (args[0] === "calls") {
  const startedAt = "2026-10-22T09:00:00.000Z";
  const file = path.join(dir, "calls", "2026-10-22T090000-zoom.wav");
  // Like the native helper, install termination handling before reporting readiness.
  process.on("SIGTERM", () => {
    say({
      type: "call-end", app: "Zoom", startedAt, endedAt: "2026-10-22T09:02:00.000Z", seconds: 120,
      file, frames: 16_000, silent: false, nearText: "Yes, loud and clear.", farText: "Can you hear me?",
      farHeard: true, stopped: true,
    }, () => process.exit(0));
  });
  say({ type: "calls-started", mode: args.includes("record") ? "record" : "detect", apps: ["Zoom"] });
  if (has("crash")) process.exit(3);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.alloc(44 + 64_000));
  say({ type: "call-start", app: "Zoom", startedAt, file });
  if (!has("end-text-only")) {
    say({ type: "partial", app: "Zoom", side: "far", text: "Can you hear" });
    say({ type: "final", app: "Zoom", side: "far", text: "Can you hear me?" });
    say({ type: "final", app: "Zoom", side: "near", text: "Yes, loud and clear." });
  }
  if (has("die")) process.exit(3);
  setInterval(() => {}, 1000);
} else if (args[0] === "transcribe") {
  say({ type: "listening", onDevice: true, file: option("file"), channel: option("channel") });
  if (has("hang")) {
    say({ type: "partial", text: "half of what was" });
    process.on("SIGTERM", () => {
      say({ type: "final", text: "half of what was said" });
      process.exit(0);
    });
    setInterval(() => {}, 1000);
  } else {
    setTimeout(() => {
      say({ type: "final", text: `channel ${option("channel")} from the file` });
      process.exit(0);
    }, 20);
  }
} else if (args[0] === "diarize") {
  say({ type: "diarized", voices: 1, segments: [{ start: 0, end: 1, speaker: 1 }] });
}

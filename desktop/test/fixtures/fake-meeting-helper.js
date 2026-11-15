#!/usr/bin/env node
"use strict";

// Stands in for `agentsky-helper meeting` in the meeting-capture tests: one
// call with one shared window that changes once, two kept stills, and Zoom
// naming who talked. It finishes the share and the call video on "stop".

const fs = require("node:fs");

const args = process.argv.slice(2);
const say = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);
const dir = args[args.indexOf("--dir") + 1];
const document = "/Users/me/Documents/q4-plan.txt";

say({ type: "watching", screen: true, accessibility: true });
say({ type: "video-start", kind: "call", at: "2026-10-22T09:00:01.000Z", file: `${dir}/call.mp4` });
say({ type: "speaker", at: "2026-10-22T09:00:05.000Z", name: "Ann Lee" });
say({ type: "share-start", at: "2026-10-22T09:00:10.000Z", app: "Zoom", scope: "window", index: 1, windowApp: "TextEdit", window: "q4-plan.txt" });
say({ type: "video-start", kind: "share", index: 1, at: "2026-10-22T09:00:11.000Z", file: `${dir}/share-1.mp4` });
say({ type: "screen", at: "2026-10-22T09:00:11.000Z", app: "TextEdit", window: "q4-plan.txt", document, fileName: "q4-plan.txt" });
say({ type: "screen", at: "2026-10-22T09:00:40.000Z", app: "TextEdit", window: "q4-budget.txt", document: "/Users/me/Documents/q4-budget.txt", fileName: "q4-budget.txt" });
fs.mkdirSync(`${dir}/share-1-frames`, { recursive: true });
fs.writeFileSync(`${dir}/share-1-frames/000000000.jpg`, "frame");
fs.writeFileSync(`${dir}/share-1-frames/000029000.jpg`, "frame");
say({ type: "speaker", at: "2026-10-22T09:00:50.000Z", name: "Bo Chen" });

const finish = () => {
  say({ type: "share-end", at: "2026-10-22T09:01:00.000Z", index: 1, file: `${dir}/share-1.mp4` });
  say({ type: "video-end", kind: "call", at: "2026-10-22T09:01:30.000Z", file: `${dir}/call.mp4` });
  process.exit(0);
};
process.stdin.on("data", (chunk) => { if (String(chunk).includes("stop")) finish(); });
process.on("SIGTERM", finish);
setInterval(() => {}, 1000);

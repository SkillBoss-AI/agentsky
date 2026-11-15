"use strict";

// desktop/ is published as the open-source AgentSky for Mac shell. It names no
// infrastructure vendor behind the AgentSky API and no team member. The words
// are kept as truncated SHA-256 digests so this file names none of them either.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");

const ROOT = path.join(__dirname, "..");
const SKIP = new Set(["node_modules", "dist", ".git", "release", "build"]);
const TEXT = /\.(js|mjs|cjs|ts|json|md|yml|yaml|swift|sh|html|css|txt)$/;
const FORBIDDEN = new Set([
  "3032646694ad17bb",
  "53959a53a2636c2b",
  "79f1f89643cbcfe8",
  "bd6542bbe93756ba",
  "1c6d5065eedae03c",
  "96672947a76c5f2c",
  "27223b82963b3a8f"
]);

const digest = (word) => createHash("sha256").update(word).digest("hex").slice(0, 16);

function* files(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* files(full);
    else if (TEXT.test(entry.name) && entry.name !== "package-lock.json") yield full;
  }
}

test("the open-source shell names no backend vendor and no team member", () => {
  const hits = [];
  for (const file of files(ROOT)) {
    const words = new Set(fs.readFileSync(file, "utf8").toLowerCase().match(/[a-z0-9]+(?:-[0-9]+)?/g) ?? []);
    for (const word of words) if (FORBIDDEN.has(digest(word))) hits.push(`${path.relative(ROOT, file)}: ${digest(word)}`);
  }
  assert.deepEqual(hits, []);
});

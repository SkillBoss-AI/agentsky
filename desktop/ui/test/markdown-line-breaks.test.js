"use strict";

// A reply's single line breaks, drawn by the real Markdown component (markdown.mjs) in a DOM
// (`support/render-markdown.mjs`): a line-by-line translation keeps one line per line.

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

function drawn(input) {
  const run = spawnSync(process.execPath, [path.join(__dirname, "support", "render-markdown.mjs"), JSON.stringify(input)], { encoding: "utf8", timeout: 60_000 });
  assert.equal(run.status, 0, run.stderr);
  return JSON.parse(run.stdout.slice(run.stdout.indexOf("{"))).html;
}

const TRANSLATION = "早上好\nGood morning\nおはようございます";

test("a message keeps each single line break as a line of its own", () => {
  assert.match(drawn({ text: TRANSLATION }), /早上好<br>Good morning<br>おはようございます/);
});

test("a paragraph break still starts a new paragraph, and a code block keeps its lines without breaks", () => {
  const markup = drawn({ text: "one\ntwo\n\nthree\n\n```\na\nb\n```" });
  assert.match(markup, /one<br>two/);
  assert.match(markup, /<p>three<\/p>/);
  assert.match(markup, /<pre><code>a\nb\n?<\/code><\/pre>/);
});

test("a Markdown file opened as a document still joins a single line break into its paragraph", () => {
  const markup = drawn({ text: TRANSLATION, document: true });
  assert.match(markup, /早上好\nGood morning\nおはようございます/);
  assert.doesNotMatch(markup, /<br>/);
});

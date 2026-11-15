"use strict";
// Every harness plugin (Hermes, pi, OpenClaw, opencode, Claude Code, Codex, DeepSeek Harness, Kimi Code) is drawn with
// its own engine mark on the Plugins page, its details and the "@" picker, never its provider's (AgentSky) mark or an
// initial. The web draws the same marks (ts/apps/agent-use/src/components/plugins/plugin-mark.test.ts).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const SRC = path.join(__dirname, "..", "src");
const AGENTSKY = { id: "agentsky", name: "AgentSky", domain: "agentsky.dev", logo: "https://agentsky.dev/agentsky-mark.svg" };

function renderMarks(plugins) {
  const run = spawnSync(process.execPath, [path.join(__dirname, "support", "render-plugin-marks.mjs"), JSON.stringify(plugins)], { encoding: "utf8", timeout: 60_000 });
  assert.equal(run.status, 0, run.stderr);
  return JSON.parse(run.stdout);
}

test("each harness plugin's card draws an <img> of its own engine mark, a file the app ships", async () => {
  const { PREINSTALLED_PLUGINS } = await import("../src/web-plugins.mjs");
  const harnesses = PREINSTALLED_PLUGINS.filter((plugin) => plugin.kind === "harness");
  assert.ok(harnesses.some((plugin) => plugin.id === "harness:hermes"));
  const marks = renderMarks(harnesses.map((plugin) => ({ id: plugin.id, name: plugin.name, provider: AGENTSKY })));
  for (const mark of marks) {
    assert.ok(mark.hasMark, `${mark.id} draws a mark`);
    assert.match(mark.src ?? "", /^\/assets\/web\//, `${mark.id} draws its engine's mark, not the provider's`);
    assert.ok(fs.existsSync(path.join(SRC, mark.src)), `${mark.id}: ${mark.src} ships with the app`);
  }
  assert.equal(marks.find((mark) => mark.id === "harness:hermes").src, "/assets/web/hermes.svg");
});

test("a plugin without a mark of its own keeps its provider's logo, and one with none draws its initial", () => {
  const [view, bare] = renderMarks([
    { id: "view:story", name: "Story", provider: AGENTSKY },
    { id: "harness:no_such_engine", name: "Nobody", provider: { ...AGENTSKY, logo: null } },
  ]);
  assert.equal(view.src, AGENTSKY.logo);
  assert.deepEqual(bare, { id: "harness:no_such_engine", src: null, hasMark: false });
});

test("a dark engine glyph stays visible in dark mode: the mark's tile turns light rather than the glyph inverting", () => {
  const library = fs.readFileSync(path.join(SRC, "styles", "library.css"), "utf8");
  assert.match(library, /@media \(prefers-color-scheme: dark\) \{[^}]*\.plugin-mark\.has-mark \{\s*background: var\(--ast-logo-tile\);/);
  const tokens = fs.readFileSync(path.join(SRC, "styles", "web-tokens.css"), "utf8");
  const tiles = [...tokens.matchAll(/--ast-logo-tile: (#[0-9a-f]{6});/g)].map((match) => parseInt(match[1].slice(1, 3), 16));
  assert.ok(tiles.length >= 2 && tiles.every((red) => red >= 0xc0), "the logo tile is light in both themes");
});

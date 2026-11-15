"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const load = (file) => import(pathToFileURL(path.join(__dirname, "..", "src", file)).href);
const at = (minute) => new Date(Date.UTC(2026, 10, 11, 2, minute)).toISOString();
const turn = (id, minute, reply) => [
  { type: "user.message", id: `u${id}`, content: [{ type: "text", text: `ask ${id}` }], at: at(minute) },
  { type: "agent.message", id: `m${id}`, text: reply, at: at(minute + 1) },
];
const saved = (artifactId, name, minute, mediaType) => ({ artifactId, name, version: 1, format: "file", mediaType, publishedAt: at(minute), sizeBytes: 3, shared: false });

test("each turn that saved results ends in one strip of them, oldest first", async () => {
  const { applyEvent, emptyThread, layout } = await load("thread.mjs");
  const thread = [...turn(1, 0, "Made `chart.png` and report.html"), ...turn(2, 10, "Nothing new")].reduce(applyEvent, emptyThread());
  const artifacts = [saved("a2", "report.html", 3, "text/html"), saved("a1", "chart.png", 2, "image/png")];
  const rows = layout(thread.items, { artifacts }).filter((row) => row.kind !== "time");
  assert.deepEqual(rows.map((row) => row.kind), ["user", "agent", "artifacts", "user", "agent"]);
  assert.deepEqual(rows[2].items.map((item) => item.name), ["chart.png", "report.html"]);
});

test("a Library result a turn linked joins its strip, from a reply or a tool's result", async () => {
  const { applyEvent, emptyThread, layout } = await load("thread.mjs");
  const events = [
    ...turn(1, 0, "Saved it as [deck.pptx](https://agentsky.dev/library/results/res_1)."),
    { type: "agent.tool_use", id: "t1", part: { call_id: "c1", tool_name: "save_result", args: { path: "/Users/me/a.pdf" } }, at: at(2) },
    { type: "agent.tool_result", id: "t1r", part: { call_id: "c1", done: true, status: "ok", result: { content: [{ type: "text", text: "https://agentsky.dev/library/results/res_2" }] } }, at: at(3) },
  ];
  const rows = layout(events.reduce(applyEvent, emptyThread()).items, { appBase: "https://agentsky.dev" });
  const strip = rows.find((row) => row.kind === "artifacts");
  assert.deepEqual(strip.items.map((item) => [item.resultId, item.name, item.kind]), [["res_1", "deck.pptx", "slides"], ["res_2", null, "file"]]);
  assert.equal(layout(events.reduce(applyEvent, emptyThread()).items, {}).some((row) => row.kind === "artifacts"), false);
});

test("the overview lists the chat's results newest first under Artifacts, each opening the result", async () => {
  const { artifactsSection, withArtifactsSection } = await load("web-session-overview.mjs");
  const { localEnvironment } = await load("session-overview-model.mjs");
  const local = localEnvironment({ agent: "claude_code", folder: "/Users/me/project" });
  const sections = withArtifactsSection([local], artifactsSection([saved("a1", "chart.png", 2, "image/png"), saved("a2", "report.html", 3, "text/html")]));
  assert.deepEqual(sections.map((section) => section.id), ["environments", "artifacts"]);
  assert.deepEqual(sections[1].rows.map((row) => [row.title, row.open]), [["report.html", { to: "artifact", artifact_id: "a2", version: 1 }], ["chart.png", { to: "artifact", artifact_id: "a1", version: 1 }]]);
});

test("a path in a reply links to the chat's result saved under that name, outside code", async () => {
  const { artifactForPath, fileLinkPath, linkFilePaths } = await load("web-chat-artifacts.mjs");
  const files = [saved("a2", "report.html", 3, "text/html")];
  const linked = linkFilePaths("Open /Users/me/out/report.html\n```\ncat report.html\n```", (filePath) => artifactForPath(filePath, files) !== null);
  const href = /\]\(([^)]+)\)/.exec(linked)[1];
  assert.equal(artifactForPath(fileLinkPath(href), files).artifactId, "a2");
  assert.ok(linked.endsWith("```\ncat report.html\n```"));
});

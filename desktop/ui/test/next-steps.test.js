"use strict";

// The Mac's next steps under a finished reply: the model generated from the web's (web-next-steps.mjs), which reply
// offers them (nextStepRowKey in transcript.mjs), and the buttons drawn in a DOM (`support/render-next-steps.mjs`).

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { spawnSync } = require("node:child_process");

const model = () => import(pathToFileURL(path.join(__dirname, "..", "src", "web-next-steps.mjs")).href);

function drawn(input) {
  const run = spawnSync(process.execPath, [path.join(__dirname, "support", "render-next-steps.mjs"), JSON.stringify(input)], { encoding: "utf8", timeout: 60_000 });
  assert.equal(run.status, 0, run.stderr);
  return JSON.parse(run.stdout.slice(run.stdout.indexOf("{")));
}

test("the Mac reads the same next steps as the web, in English and Chinese", async () => {
  const { nextSteps, nextStepButtons } = await model();
  assert.deepEqual(nextSteps("Done.\n\n## Next steps\n1. Run the suite\n2. Open a PR\n3. Ship").map((step) => step.message), ["Run the suite", "Open a PR"]);
  assert.deepEqual(nextSteps("修好了。需要我帮你提交代码吗？"), [{ label: "帮我提交代码", message: "好的，帮我提交代码" }]);
  assert.deepEqual(nextSteps("```\nNext steps:\n- run\n```"), []);
  assert.deepEqual(nextStepButtons("Should I add tests?").map((button) => button.kind), ["send", "new-chat"]);
});

test("only the last reply of a finished turn, with nothing sent after it, offers next steps", () => {
  const agent = { kind: "agent", key: "a2", text: "Should I add tests?", last: true };
  const { keys } = drawn({ text: "", cases: [
    { rows: [{ kind: "user", key: "u1" }, agent, { kind: "artifact", key: "x" }], options: {} },
    { rows: [{ kind: "user", key: "u1" }, agent], options: { running: true } },
    { rows: [agent, { kind: "user", key: "u2" }], options: {} },
    { rows: [agent, { kind: "error", key: "e" }], options: {} },
    { rows: [{ ...agent, last: false }], options: {} },
  ] });
  assert.deepEqual(keys, ["a2", null, null, null, null]);
});

test("a click on a suggestion sends it once and the buttons go", () => {
  const read = drawn({ text: "Next steps:\n- Add tests\n- Update docs", click: 1 });
  assert.deepEqual(read.buttons, [{ kind: "send", label: "Add tests" }, { kind: "send", label: "Update docs" }]);
  assert.deepEqual(read.sent, ["Update docs"]);
  assert.equal(read.after, 0);
});

test("one suggestion is a send and a new chat with it in the composer", () => {
  const read = drawn({ text: "Want me to deploy it?", newChat: true, click: 1 });
  assert.deepEqual(read.buttons.map((button) => button.kind), ["send", "new-chat"]);
  assert.deepEqual(read.opened, ["Yes, deploy it"]);
  assert.deepEqual(read.sent, []);
  assert.deepEqual(drawn({ text: "Want me to deploy it?" }).buttons.map((button) => button.kind), ["send"]);
  assert.deepEqual(drawn({ text: "All done." }).buttons, []);
});

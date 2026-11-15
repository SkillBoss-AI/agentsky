"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

test("a link to this app's own Library result opens in the panel; every other link goes to the browser", async () => {
  const { resultLink } = await import(pathToFileURL(path.join(__dirname, "..", "src", "result-link.mjs")).href);
  const base = "https://agentsky.dev";
  assert.equal(resultLink("https://agentsky.dev/library/results/file-3470c48df5", base), "file-3470c48df5");
  assert.equal(resultLink("https://agentsky.dev/library/results/file-abc/", base), "file-abc");
  assert.equal(resultLink("https://claude.ai/artifact/49eEEQCkkELRbxvRjXfXQw", base), null, "a claude.ai Artifact is not ours");
  assert.equal(resultLink("https://evil.example/library/results/file-abc", base), null, "another site with the same path");
  assert.equal(resultLink("https://agentsky.dev/library/files", base), null);
  assert.equal(resultLink("https://agentsky.dev/library/results/file-abc", null), null, "before the app's address is known");
});

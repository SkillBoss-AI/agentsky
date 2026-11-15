"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const os = require("node:os");
const { LocalRepos } = require("../src/main/pull-request");

const USER = "cmrykuz8j000101s6s7ygpaaa";
const hang = (_m, _r, _b, { signal }) => new Promise((_, reject) => signal.addEventListener("abort", () => reject(new Error("aborted"))));

function repos(answers) {
  let calls = 0;
  const api = { request: (...args) => { const answer = answers[calls++] ?? answers.at(-1); return answer === "hang" ? hang(...args) : Promise.resolve(answer); } };
  const local = new LocalRepos({ api, run: async () => ({ code: 0, stdout: "", stderr: "" }), tmpdir: os.tmpdir(), recordTimeoutMs: 20, credential: () => ({ bearerToken: "t", generation: 0 }) });
  return { local, calls: () => calls };
}

test("a slow account check is tried once more before it fails", async () => {
  const { local, calls } = repos(["hang", { user: { id: USER } }]);
  const identity = await local.currentIdentity({ bearerToken: "t", generation: 0 });
  assert.equal(identity.actorId, USER);
  assert.equal(calls(), 2);
});

test("an account check that stays slow says so, not that a result will be recorded", async () => {
  const { local } = repos(["hang"]);
  await assert.rejects(local.currentIdentity({ bearerToken: "t", generation: 0 }), (error) => error.code === "identity_timeout" && /did not answer in time to confirm your account/.test(error.message));
});

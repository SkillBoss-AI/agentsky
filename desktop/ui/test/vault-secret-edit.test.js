const test = require("node:test");
const assert = require("node:assert/strict");

const edit = import("../src/vault-secret-edit.mjs");
const secret = { name: "QA key", hosts: ["api.example.com"] };

test("value and name edits omit unchanged destinations, including spacing changes", async () => {
  const { secretEditPatch } = await edit;
  assert.deepEqual(secretEditPatch(secret, { name: "QA key", value: "", hosts: "api.example.com" }), {});
  assert.deepEqual(secretEditPatch(secret, { name: "QA renamed", value: "replacement", hosts: " api.example.com, " }), { name: "QA renamed", value: "replacement" });
});

test("clearing known sites is explicit and a new range is sent exactly once", async () => {
  const { secretEditPatch } = await edit;
  assert.deepEqual(secretEditPatch(secret, { name: secret.name, value: "", hosts: "" }), { hosts: "" });
  assert.deepEqual(secretEditPatch(secret, { name: secret.name, value: "", hosts: "qa.example.com" }), { hosts: "qa.example.com" });
  assert.deepEqual(secretEditPatch({ ...secret, hosts: [] }, { name: secret.name, value: "", hosts: "" }), {});
});

test("unavailable legacy destination metadata cannot be converted into a scope update", async () => {
  const { secretEditPatch } = await edit;
  assert.deepEqual(secretEditPatch({ ...secret, hosts: null }, { name: secret.name, value: "replacement", hosts: "" }), { value: "replacement" });
});

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

test("under the pointer, rows keep their places: a running chat does not jump, a new chat comes first, a gone one goes", async () => {
  const { heldOrder } = await import(pathToFileURL(path.join(__dirname, "..", "src", "rail-scope.mjs")).href);
  const key = (row) => row.id;
  const rows = (...ids) => ids.map((id) => ({ id }));
  const held = ["a", "b", "c"];
  // c ran and moved to the top by its newest change; d is new; b went.
  assert.deepEqual(heldOrder(rows("d", "c", "a"), key, held).map(key), ["d", "a", "c"]);
  assert.deepEqual(heldOrder(rows("c", "a", "b"), key, held).map(key), ["a", "b", "c"]);
  const free = rows("c", "a");
  assert.equal(heldOrder(free, key, null), free, "nothing held: the rows as they come");
});

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const load = () => import(pathToFileURL(path.join(__dirname, "..", "src", "thread.mjs")).href);
const notice = "<task-notification>\n<task-id>a3f6</task-id>\n<status>completed</status>\n<summary>Agent \"Integrator\" finished</summary>\n</task-notification>";

test("a harness's background-task notice is not shown as something the person typed; their own words still are", async () => {
  const { emptyThread, mergeHistory } = await load();
  const thread = mergeHistory(emptyThread(), [
    { type: "user.message", id: "u1", content: [{ type: "text", text: notice }] },
    { type: "user.message", id: "u2", content: [{ type: "text", text: `${notice}\n${notice}` }] },
    { type: "user.message", id: "u3", content: [{ type: "text", text: "继续做完" }] },
  ], null);
  const users = thread.items.filter((item) => item.kind === "user");
  assert.equal(users.length, 1);
  assert.equal(users[0].key, "user:u3");
});

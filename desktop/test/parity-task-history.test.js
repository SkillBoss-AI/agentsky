const assert = require("node:assert/strict");
const test = require("node:test");

test("the parity runner sees completion and tools even when a turn spans history pages", async () => {
  const { readNewEvents } = await import("../e2e/parity/task-history.mjs");
  const previous = { rowId: 1, type: "session.status_idle" };
  const prompt = { rowId: 50, type: "user.message" };
  const tool = { rowId: 100, type: "agent.tool_use" };
  const completion = { rowId: 200, type: "session.status_idle" };
  const pages = new Map([
    [null, { events: [completion], earlier: "199" }],
    ["199", { events: [tool], earlier: "99" }],
    ["99", { events: [previous, prompt], earlier: null }],
  ]);
  const open = async (before) => pages.get(before);

  assert.deepEqual(await readNewEvents(open, previous.rowId), [prompt, tool, completion]);
  assert.deepEqual(await readNewEvents(open, tool.rowId), [completion]);
  assert.deepEqual(await readNewEvents(open, completion.rowId), []);
});

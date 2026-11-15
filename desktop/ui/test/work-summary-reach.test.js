import test from "node:test";
import assert from "node:assert/strict";
import { workRunTitle } from "../src/web-work-summary.mjs";

const title = (names) => workRunTitle(names.map((rawName) => ({ family: rawName, rawName })), (text, values) => text.replace("{count}", String(values?.count)), ", ");

test("a browser run says what it did with the page, not 'used 7 tools'", () => {
  assert.equal(
    title(["mcp__agentsky-browser__navigate", "mcp__agentsky-browser__read_page", "mcp__agentsky-browser__type", "mcp__agentsky-browser__type", "mcp__agentsky-browser__type", "mcp__agentsky-browser__click", "mcp__agentsky-browser__click", "mcp__agentsky-browser__screenshot"]),
    "Clicked or typed 5 times, opened a page, read a page, took a screenshot",
  );
});

test("reading, screenshots and Mac use each have their own words", () => {
  assert.equal(title(["mcp__agentsky-browser__read_page", "mcp__agentsky-browser__console_messages"]), "Read 2 pages");
  assert.equal(title(["mcp__Claude_Browser__computer", "mcp__agentsky-mac__list_apps", "computer_use"]), "Used this Mac 2 times, used the browser");
  assert.equal(title(["mcp__agentsky-screen__screenshot"]), "Took a screenshot");
});

test("a call no family names still says what kind of step it was, never 'used a tool'", () => {
  assert.equal(title(["skill", "todo", "todo"]), "Updated the plan 2 times, followed a skill");
  assert.equal(title(["mcp__gmail__send_email", "AskUserQuestion"]), "Asked you a question, used a connected app");
  assert.equal(title(["some_new_tool", "another_new_tool"]), "Took 2 steps");
});

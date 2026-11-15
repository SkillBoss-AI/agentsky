import test from "node:test";
import assert from "node:assert/strict";
import { agentGifts, catalogText } from "../src/web-plugins.mjs";
import { hookRuleMessage, renderRuleMessage, ruleMessage, triggerMessage } from "../src/web-rules-model.mjs";
import zh from "../src/web-messages-zh.json" with { type: "json" };

const fill = (dictionary) => (key, values = {}) => (dictionary[key] ?? key).replace(/\{(\w+)\}/g, (_, name) => values[name] ?? `{${name}}`);
const english = fill({});
const chinese = fill(zh);

test("the catalog's fixed phrases read in the reader's language; a plugin's own words stay as written", () => {
  assert.equal(catalogText("Free", chinese), "免费");
  assert.equal(catalogText("Connect hubspot", english), "Sign in to HubSpot");
  assert.equal(catalogText("Connect hubspot", chinese), "登录 HubSpot");
  assert.equal(catalogText("Connect google_calendar (POST /plugins/app:google_calendar/add)", english), "Sign in to Google Calendar");
  assert.equal(catalogText("From $0.002 / call", chinese), "每次调用 $0.002 起");
  assert.equal(catalogText("Review a pull request for style.", chinese), "Review a pull request for style.");
});

test("every moment a workspace rule can be set at is written in plain words, in English and Chinese", () => {
  const cases = [
    ["tool.call", { connector_app: "gmail" }, "Before Gmail is used"],
    ["tool.call", { capability_id: "exa.search" }, "Before the built-in tool exa.search is used"],
    ["tool.call", {}, "Before any tool is used"],
    ["session.start", {}, "When a chat starts"],
    ["session.start", { agent_id: "a" }, "When a chat starts with one particular agent"],
    ["spend", { amount: "500" }, "When a chat's spending reaches $5.00"],
    ["turn.end", {}, "When an agent finishes a turn"],
    ["turn.end", { agent_id: "a" }, "When one particular agent finishes a turn"],
  ];
  for (const [point, match, words] of cases) {
    assert.equal(renderRuleMessage(triggerMessage(point, match), english), words);
    for (const action of ["require_approval", "block", "model_review"]) {
      assert.doesNotMatch(renderRuleMessage(hookRuleMessage({ point, match, action }), chinese).replace(/Gmail|exa\.search/g, ""), /[A-Za-z]{3,}/, `${point} ${action} reads in Chinese`);
    }
    assert.ok(zh[`${triggerMessage(point, match).key}: notify {host}`], `${point} has Chinese for notify`);
  }
  assert.equal(renderRuleMessage(hookRuleMessage({ point: "tool.call", match: { connector_app: "gmail" }, action: "require_approval" }), english), "Before Gmail is used: ask first");
  assert.equal(renderRuleMessage(ruleMessage({ kind: "hook", config: { point: "tool.call", action: "require_approval", match: { connector_app: "gmail" } } }), english), "Before Gmail is used: ask first");
});

test("every rule in Rules reads in plain words: no raw tool, plugin or action ids", () => {
  const rows = [
    [{ kind: "tool_call", config: { matcher: "Bash", action: "block" } }, "Before Bash is used: block"],
    [{ kind: "tool_call", config: { action: "deny" } }, "Before any tool is used: block"],
    [{ kind: "plugin", config: { "app:gmail": "deny_writes" } }, "Gmail: read only, no changes"],
    [{ kind: "plugin", config: { "app:gmail": "deny", "app:google_calendar": "ask" } }, "Plugins: Gmail: block, Google Calendar: ask first"],
    [{ kind: "sky", config: { connector_app: "slack", effect: "deny" } }, "Slack: block"],
  ];
  for (const [rule, words] of rows) {
    assert.equal(renderRuleMessage(ruleMessage(rule), english), words);
    assert.doesNotMatch(renderRuleMessage(ruleMessage(rule), chinese).replace(/Bash|Gmail|Google Calendar|Slack/g, ""), /[A-Za-z]{3,}|_/, `${words} reads in Chinese`);
  }
});

test("Agents get leaves out what What's inside already lists", () => {
  const skill = { type: "skill", name: "Review changes", ref: "skill-review" };
  assert.deepEqual(agentGifts({ id: "bundle:code-review", description: "", gives: [skill], parts: [{ ...skill, status: "added" }] }), []);
  const tool = { type: "tool", name: "Send email", ref: "send" };
  assert.deepEqual(agentGifts({ id: "bundle:mail", description: "", gives: [skill, tool], parts: [{ ...skill, status: "added" }] }), [tool]);
});

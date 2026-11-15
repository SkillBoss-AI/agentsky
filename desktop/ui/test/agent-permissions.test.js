"use strict";
// The Mac agent page's "What this agent may do" reads the rows the way the web's agent page does: no locked or plugin
// rows, the agent's own listed first, and a member's looser one shown as waiting with what applies meanwhile.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const row = (target, fields = {}) => ({ target, tier: "write", default: "ask", permission: "ask", source: "default", locked: false, ...fields });

test("the agent's own rows are listed, the rest open on request, and locked and plugin rows are not offered", async () => {
  const { permissionGroups } = await import("../src/agent-permissions-model.mjs");
  const rows = [
    row("tool.create_api_key", { permission: "deny", source: "agent" }),
    row("tool.buy_credit", { requested: "allow" }),
    row("tool.list_members"),
    row("tool.delete_account", { locked: true }),
    row("plugin:acme/search"),
  ];
  const { own, rest } = permissionGroups(rows);
  assert.deepEqual(own.map((entry) => entry.target), ["tool.create_api_key", "tool.buy_credit"]);
  assert.deepEqual(rest.map((entry) => entry.target), ["tool.list_members"]);
  assert.deepEqual(permissionGroups(null), { own: [], rest: [] });
});

test("a waiting row selects what was asked for and says it waits; a held one does not", async () => {
  const { INHERIT, ownPermission, permissionWaits } = await import("../src/agent-permissions-model.mjs");
  const waiting = row("tool.buy_credit", { requested: "allow" });
  assert.equal(ownPermission(waiting), "allow");
  assert.equal(permissionWaits(waiting), true);
  const held = row("tool.buy_credit", { permission: "allow", source: "agent" });
  assert.equal(ownPermission(held), "allow");
  assert.equal(permissionWaits(held), false);
  assert.equal(ownPermission(row("tool.list_members", { source: "workspace" })) ?? INHERIT, "workspace");
});

test("a waiting row's select shows what applies now and its line names what was asked for; a held row has no line", async () => {
  const { INHERIT, permissionNote, selectedPermission } = await import("../src/agent-permissions-model.mjs");
  const waiting = row("tool.buy_credit", { requested: "allow" });
  assert.equal(selectedPermission(waiting), "ask");
  assert.deepEqual(permissionNote(waiting), { kind: "requested", permission: "allow" });
  const held = row("api_key.create", { permission: "deny", source: "agent" });
  assert.equal(selectedPermission(held), "deny");
  assert.equal(permissionNote(held), null);
  const follows = row("rule.create", { source: "workspace" });
  assert.equal(selectedPermission(follows), INHERIT);
  assert.deepEqual(permissionNote(follows), { kind: "follows", permission: "ask" });
});

test("an action is named by its target, so it translates, and an unknown one keeps the server's title", async () => {
  const { actionName } = await import("../src/agent-permissions-model.mjs");
  const zh = require("../src/web-messages-zh.json");
  assert.equal(actionName(row("tool.buy_credit", { title: "Buy credit (server)" })), "Buy credit");
  assert.equal(actionName(row("tool.somewhere_new", { title: "Do a new thing" })), "Do a new thing");
  assert.equal(actionName(row("tool.untitled")), "tool.untitled");
  const { ACTION_NAMES } = await import("../src/agent-permissions-model.mjs");
  for (const name of Object.values(ACTION_NAMES)) assert.ok(zh[name], `no Chinese for ${name}`);
});

test("the agent page draws the section after its plugins, with the web's words", () => {
  const page = fs.readFileSync(path.join(__dirname, "..", "src", "my-agents.mjs"), "utf8");
  assert.match(page, /<\$\{AgentPlugins\} agentId=\$\{agent\.id\}>[\s\S]*<\$\{DetailPart\} part="permissions"[^>]*><\$\{AgentPermissions\} agentId=\$\{agent\.id\} \/>/);
  const section = fs.readFileSync(path.join(__dirname, "..", "src", "agent-permissions.mjs"), "utf8");
  assert.match(section, /AGENT_PERMISSIONS_LABEL = "What this agent may do"/);
  for (const words of ["What this agent may do could not be read.", "Workspace setting", "Set one for this agent", "Hide the rest", "Waits for a workspace owner or admin"]) assert.ok(section.includes(`t("${words}")`), words);
  assert.ok(section.indexOf("${all ? rest.map(line) : null}") < section.indexOf("data-agent-permissions-all"), "the toggle sits below the last row");
});

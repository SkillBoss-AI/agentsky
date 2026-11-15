"use strict";

// An agent's engines, models and accounts on the Mac: what My agents' New agent and Settings sheets offer, read by
// the sheets' own rules (my-agents-model.mjs) from the fixture the web's test checks against its pickers.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const FIXTURE = path.join(__dirname, "..", "..", "..", "ts", "packages", "uikit-components", "src", "agent-engines-fixture.json");
const noWeb = fs.existsSync(FIXTURE) ? false : "the shared fixture is not beside this checkout";
const load = () => import(pathToFileURL(path.join(__dirname, "..", "src", "my-agents-model.mjs")).href);

test("the same agent offers the web's engines, models and accounts", { skip: noWeb }, async () => {
  const fixture = JSON.parse(fs.readFileSync(FIXTURE, "utf8"));
  const { settingsEngines, needsAccountSetup } = await load();
  const saved = { ...fixture.options.agents[0], agentType: "saved:agent_1", engineType: fixture.options.agents[0].agentType, agentId: "agent_1", name: "Release notes" };
  const engines = settingsEngines([...fixture.options.agents, saved]);
  const offers = engines.map((engine) => {
    const models = engine.models.map((model) => model.id);
    return { agentType: engine.agentType, models, ownAccount: models.filter((llm) => needsAccountSetup(fixture.accounts, engine.agentType, llm)) };
  });
  assert.deepEqual(offers, fixture.offers);
});

test("an engine the answer leaves out is not offered, and an engine without an account form never asks for one", async () => {
  const { settingsEngines, needsAccountSetup } = await load();
  assert.deepEqual(settingsEngines(null), []);
  assert.equal(needsAccountSetup({}, "codex", "gpt-5.6-sol"), false);
  assert.equal(needsAccountSetup(undefined, "cursor", "harness-default"), false);
});

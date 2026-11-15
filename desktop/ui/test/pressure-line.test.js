"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

test("a plan warning is one line: its title and the number, the rest left to the tooltip", async () => {
  const { pressureLine } = await import(pathToFileURL(path.join(__dirname, "..", "src", "pressure-line.mjs")).href);
  const notice = { title: "Your Claude plan is almost at its weekly limit", body: "98% used, resets at Sat 4:00 AM. Claude Code stops on this Mac when it runs out.", note: "In the cloud it uses AgentSky credits." };
  assert.equal(pressureLine(notice), "Your Claude plan is almost at its weekly limit · 98% used, resets at Sat 4:00 AM");
  assert.equal(pressureLine({ title: "This Mac is low on memory", body: "" }), "This Mac is low on memory");
});

test("only a pressure that stops the chat now takes the card; the rest is the quiet mark under the composer", async () => {
  const { pressurePlacement } = await import(pathToFileURL(path.join(__dirname, "..", "src", "pressure-line.mjs")).href);
  assert.equal(pressurePlacement({ kind: "memory", level: "warn" }), "mark");
  assert.equal(pressurePlacement({ kind: "memory", level: "critical" }), "card");
  assert.equal(pressurePlacement({ kind: "plan", level: "warn" }), "mark");
  assert.equal(pressurePlacement({ kind: "plan", level: "critical" }), "card");
  assert.equal(pressurePlacement({ kind: "battery", level: "warn" }), "mark");
  assert.equal(pressurePlacement({ kind: "battery", level: "critical" }), "card");
  assert.equal(pressurePlacement({ kind: "disk", level: "warn" }), "mark");
  assert.equal(pressurePlacement({ kind: "disk", level: "critical" }), "mark", "a full disk is asked for in the action items");
  assert.equal(pressurePlacement({ kind: "memory", level: "ok" }), null);
  assert.equal(pressurePlacement(null), null);
});

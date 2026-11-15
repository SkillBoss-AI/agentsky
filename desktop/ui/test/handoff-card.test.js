"use strict";

// A browser hand-off card reads as the agent's own reason in one line, not the platform's English wrapper around it.

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const load = () => import(pathToFileURL(path.join(__dirname, "..", "src", "handoff-model.mjs")).href);

test("a hand-off keeps the agent's reason and drops the platform's wrapper", async () => {
  const { handoffAsk } = await load();
  assert.deepEqual(
    handoffAsk("The agent needs you in its browser on appstoreconnect.apple.com: App Store Connect 当前显示 Apple 账户登录页，需要你登录。 Take over, finish that step, then hand the browser back."),
    { site: "appstoreconnect.apple.com", reason: "App Store Connect 当前显示 Apple 账户登录页，需要你登录。" },
  );
  assert.deepEqual(handoffAsk("The agent needs you in its browser: Sign in to Google. Take over, finish that step, then hand the browser back."), { site: null, reason: "Sign in to Google." });
});

test("a hand-off without a reason keeps the site, and other words stay as they are", async () => {
  const { handoffAsk } = await load();
  assert.deepEqual(handoffAsk("The agent needs you in its browser on github.com: Take over, finish that step, then hand the browser back."), { site: "github.com", reason: "" });
  assert.deepEqual(handoffAsk("Please sign in."), { site: null, reason: "Please sign in." });
});

"use strict";

// The composers rendered for real, with Preact in a DOM, against the preview's scenario fixtures: the new chat on
// this Mac, in the cloud and on a Market experience, and the open chat on this Mac and in the cloud, each through
// its real component (`NewChat`, `ChatComposer`) and the preload stand-in. What the scenario table pins as data,
// this checks as drawn controls, in the slots the plan names. Each scenario renders in its own process
// (`support/render-composer.mjs`), so nothing a card starts (timers, the dictation reader) leaks between them.

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

function drawn(input) {
  const run = spawnSync(process.execPath, [path.join(__dirname, "support", "render-composer.mjs"), JSON.stringify(input)], { encoding: "utf8", timeout: 60_000 });
  assert.equal(run.status, 0, run.stderr);
  return JSON.parse(run.stdout.slice(run.stdout.indexOf("{")));
}
const choice = (card, kind) => card.choices.find((entry) => entry.kind === kind) ?? null;

test("the card draws a plan's controls in its slots, and a menu control becomes a + row", () => {
  const card = drawn({ kind: "card", plan: { stage: "new", place: "local" } });
  assert.deepEqual(card.toolbar, ["add", "mic"], "the card is one row: +, the words, and the microphone until something is typed");
  assert.deepEqual(card.below, ["folder", "engine", "permission"], "a new chat on this Mac names its folder first under the card, as an open one does; + changes it");
  assert.doesNotMatch(card.cardClass, /is-inline/, "the card has one layout whatever sits under it");
  const cloud = drawn({ kind: "card", plan: { stage: "open", place: "cloud" }, attachments: true });
  assert.deepEqual(cloud.toolbar, ["add", "mic"]);
  assert.deepEqual(cloud.below, ["plugins", "liveFolder", "screenReach", "engine"]);
  const experience = drawn({ kind: "card", plan: { stage: "new", place: "experience" }, attachments: true });
  assert.deepEqual(experience.toolbar, ["add", "mic"], "an experience has the standard card: + says why it takes no files");
  assert.deepEqual(experience.below, ["engine"], "the agent picker names the experience; choosing another agent leaves it");
});

test("a new chat on this Mac: + in the card, which also chooses the folder; under it the agent, model and thinking menus, and last the permission mode", () => {
  const card = drawn({ kind: "new", scenario: "fresh-local" });
  assert.deepEqual(card.toolbar, ["add", "mic"]);
  assert.deepEqual(card.below, ["folder", "engine", "permission"]);
  assert.equal(card.placeholder, "Type / for commands");
  assert.equal(choice(card, "Agent").title, "Agent · runs on this Mac");
  assert.match(choice(card, "Model").text, /^Opus 5\.5/, "the recommended model is chosen, named without the maker its agent already says");
  assert.match(choice(card, "Thinking level").text, /^Medium/, "at the agent's own default level");
  assert.equal(choice(card, "permission").below, true, "the permission mode is the row under the card");
  assert.match(choice(card, "permission").text, /^Allow all/);
  for (const kind of ["Agent", "Model", "Thinking level", "permission"]) assert.equal(choice(card, kind).disabled, false, kind);
  assert.ok(card.calls.includes("local.models") && card.calls.includes("local.nativeDefault") && card.calls.includes("local.defaultFolder"));
});

test("a new chat on this Mac while its models load holds the model and thinking menus and says why; a failed catalog shows its notice", () => {
  const loading = drawn({ kind: "new", scenario: "catalog-loading" });
  assert.deepEqual(loading.toolbar, ["add", "mic"]);
  assert.equal(choice(loading, "Agent").disabled, false, "the agent can still be changed");
  assert.equal(choice(loading, "Model"), null, "no model menu before the catalog answers");
  const failed = drawn({ kind: "new", scenario: "catalog-error" });
  assert.ok(failed.notices.some((text) => /Couldn't load models\./.test(text)), failed.notices.join(" | "));
  assert.ok(!failed.notices.some((text) => /Model catalog unavailable/.test(text)), "the exception's own message is never drawn");
  assert.deepEqual(failed.below, ["folder", "engine", "permission"]);
});

test("a new cloud chat: + in the card, which also adds the folder; under it the plugins, then the engine menus", () => {
  const card = drawn({ kind: "new", scenario: "fresh-cloud" });
  assert.deepEqual(card.toolbar, ["add", "mic"]);
  assert.deepEqual(card.below.slice(0, 2), ["plugins", "engine"], "the project is chosen from + and shown once chosen");
  assert.equal(card.placeholder, "Type / for commands");
  assert.equal(choice(card, "Agent").title, "Agent · runs in the cloud");
  assert.equal(choice(card, "permission"), null, "no permission mode where the agent cannot ask or the rollout is off");
});

test("a new chat on a Market experience: the standard card, + and the agent picker naming the experience", () => {
  const card = drawn({ kind: "new", scenario: "experience" });
  assert.deepEqual(card.toolbar, ["add", "mic"]);
  assert.deepEqual(card.below, ["engine"], "the experience is the picker's agent; another agent from the same menu leaves it");
  assert.match(choice(card, "Agent").text, /Trip planner/);
  assert.equal(choice(card, "Agent").title, "Agent · runs in the cloud", "where it runs is the picker's tooltip, as for every cloud agent");
  assert.equal(card.heading, "Trip planner");
  assert.equal(card.placeholder, "Where to, and when?");
  assert.deepEqual(card.examples, ["A week in Kyoto in April", "Three days in Lisbon on a budget"], "the examples are rows under the heading");
  assert.equal(card.cardClass.includes("is-thread"), true, "the same composer, at the same place, as every new chat");
});

test("an open chat on this Mac draws the same slots as a new one, its agent opens the handoff, and wallet billing exposes its platform models", () => {
  const fresh = drawn({ kind: "new", scenario: "fresh-local" });
  const open = drawn({ kind: "open", scenario: "open-local" });
  assert.deepEqual(open.toolbar, fresh.toolbar);
  assert.deepEqual(open.below, fresh.below, "an open chat shows the folder it works in, as a new one does");
  assert.equal(open.agentButton, "Agent: Claude Code. Switch agent", "the agent is the way into Continue in…");
  assert.equal(choice(open, "Agent").title, "Continue in…");
  assert.match(choice(open, "Model").text, /^Opus 5\.5/, "the chat's saved model");
  assert.match(choice(open, "Thinking level").text, /^High/, "and its saved level");
  assert.ok(!open.calls.includes("local.engine"), "showing a saved pick writes nothing");
  const keyed = drawn({ kind: "open", scenario: "open-local", props: { localBilling: "agentsky" } });
  assert.deepEqual(keyed.toolbar, open.toolbar);
  assert.ok(choice(keyed, "Model"), "wallet billing exposes its platform catalog");
  assert.ok(keyed.calls.includes("local.models"), "wallet billing reads the platform model list");
});

test("an open chat on this Mac while it runs holds the engine and permission menus and says why", () => {
  const running = drawn({ kind: "open", scenario: "open-local", props: { thread: { status: "running", items: [] } } });
  assert.equal(choice(running, "Model").disabled, true);
  assert.equal(choice(running, "Model").title, "Wait for the reply to finish.");
  assert.equal(choice(running, "permission").disabled, true);
  assert.equal(choice(running, "permission").title, "Wait for the reply to finish.");
  assert.equal(choice(running, "Agent").disabled, false, "the handoff stays open");
});

test("an open cloud chat its owner may set: the permission mode is last under the card, Ask or Allow all, held while it replies", () => {
  const card = drawn({ kind: "open", scenario: "open-cloud-ask" });
  assert.deepEqual(card.below, ["plugins", "engine", "permission"]);
  assert.equal(choice(card, "permission").below, true);
  assert.match(choice(card, "permission").text, /^Ask/);
  assert.equal(choice(card, "permission").title, "The agent asks you before each tool call.");
  assert.equal(choice(card, "permission").disabled, false);
  assert.ok(card.calls.includes("composer.permissionMode"), "the mode is read from the platform");
  assert.ok(!card.calls.includes("composer.setPermissionMode"), "showing the mode writes nothing");
  const running = drawn({ kind: "open", scenario: "open-cloud-ask", props: { thread: { status: "running", items: [] } } });
  assert.equal(choice(running, "permission").disabled, true);
  assert.equal(choice(running, "permission").title, "Wait for the reply to finish.");
});

test("an open cloud chat its reader may not set, or whose agent cannot ask, has no permission mode", () => {
  for (const scenario of ["open-cloud", "open-cloud-ask-viewer"]) {
    const card = drawn({ kind: "open", scenario });
    assert.equal(choice(card, "permission"), null, scenario);
    assert.ok(!card.below.includes("permission"), scenario);
  }
});

test("the plan puts a cloud chat's permission mode last, on an open chat or a new one, only where it may be set", () => {
  const card = drawn({ kind: "card", plan: { stage: "open", place: "cloud", cloudPermission: true } });
  assert.deepEqual(card.below, ["plugins", "liveFolder", "screenReach", "engine", "permission"]);
  const fresh = drawn({ kind: "card", plan: { stage: "new", place: "cloud", cloudPermission: true } });
  assert.equal(fresh.below.at(-1), "permission", "a new cloud chat chooses the mode it starts in");
  const plain = drawn({ kind: "card", plan: { stage: "new", place: "cloud" } });
  assert.ok(!plain.below.includes("permission"), "not where the agent cannot ask or the rollout is off");
});

test("a new cloud chat on an agent that can ask: Allow all, last under the card, choosable before the first message", () => {
  const card = drawn({ kind: "new", scenario: "fresh-cloud-ask" });
  assert.equal(card.below.at(-1), "permission");
  assert.match(choice(card, "permission").text, /^Allow all/);
  assert.equal(choice(card, "permission").disabled, false);
  assert.ok(!card.calls.includes("composer.permissionMode"), "a new chat has no session to read");
});

test("an open cloud chat: + in the card; under it plugins, then the engine menus whose agent forks", () => {
  const card = drawn({ kind: "open", scenario: "open-cloud" });
  assert.deepEqual(card.toolbar, ["add", "mic"]);
  assert.deepEqual(card.below, ["plugins", "engine"]);
  assert.equal(card.agentButton, "Agent: Claude Code. Switch agent");
  assert.match(choice(card, "Model").text, /^Opus 5\.5/);
  const saving = drawn({ kind: "open", scenario: "open-cloud", props: { busy: true } });
  assert.equal(choice(saving, "Model").disabled, true);
  assert.equal(choice(saving, "Model").title, "Wait for the reply to finish.");
});

test("+ holds Goal and Plan mode on every chat, and Plugins on a cloud chat", () => {
  const freshLocal = drawn({ kind: "new", scenario: "fresh-local", openAdd: true });
  assert.deepEqual(freshLocal.addRows, ["Attach file", "Goal", "Plan mode", "Folder"]);
  const openLocal = drawn({ kind: "open", scenario: "open-local", openAdd: true });
  assert.deepEqual(openLocal.addRows, ["Attach file", "Goal", "Plan mode"]);
  const codex = drawn({ kind: "open", scenario: "open-local", chat: { agentType: "codex" }, openAdd: true });
  assert.deepEqual(codex.addRows, ["Attach file", "Goal", "Plan mode"], "Codex on this Mac plans too");
  const freshCloud = drawn({ kind: "new", scenario: "fresh-cloud", openAdd: true });
  for (const row of ["Goal", "Plan mode", "Plugins"]) assert.ok(freshCloud.addRows.includes(row), `${row} in a new cloud chat's +: ${freshCloud.addRows.join(", ")}`);
  const openCloud = drawn({ kind: "open", scenario: "open-cloud", openAdd: true });
  for (const row of ["Goal", "Plan mode", "Plugins"]) assert.ok(openCloud.addRows.includes(row), `${row} in an open cloud chat's +: ${openCloud.addRows.join(", ")}`);
});

test("an open chat on this Mac offers the files of the folder it saved on @, each inserting its path", () => {
  const card = drawn({ kind: "open", scenario: "open-local", type: "look at @rea" });
  assert.deepEqual(card.searches, [{ method: "local.folderSearch", payload: { chatId: "preview-local", q: "rea" } }]);
  assert.deepEqual(card.picks, [
    { id: "file:README.md", kind: "file" },
    { id: "file:src/readme-parser.ts", kind: "file" },
    { id: "file:docs/read/", kind: "file" },
  ]);
  assert.equal(card.picker, "Mention a file", "a chat on this Mac offers no agents or plugins, so the list says it holds files");
});

test("a new chat on this Mac offers the files of the folder it starts in on @", () => {
  const card = drawn({ kind: "new", scenario: "fresh-local", type: "@rea" });
  assert.deepEqual(card.searches, [{ method: "local.folderSearch", payload: { folder: "/Users/qa/Projects/qa-project", q: "rea" } }]);
  assert.deepEqual(card.picks.map((pick) => pick.id), ["file:README.md", "file:src/readme-parser.ts", "file:docs/read/"]);
});

test("an open cloud chat searches its running computer's files on @, and never on /", () => {
  const card = drawn({ kind: "open", scenario: "open-cloud", type: "@rea", answers: { "people.list": [] } });
  assert.deepEqual(card.searches, [{ method: "workspace.search", payload: { sessionId: "chat-long", q: "rea" } }]);
  assert.deepEqual(card.picks.map((pick) => pick.id), ["file:README.md", "file:app/reader.ts"]);
  assert.deepEqual(drawn({ kind: "open", scenario: "open-cloud", type: "/rea", answers: { "people.list": [] } }).searches, []);
});

test("a parked cloud chat, whose search answers no files, offers nothing on @ and says in one line that nothing matches", () => {
  const card = drawn({ kind: "open", scenario: "open-cloud", type: "@rea", answers: { "people.list": [], "workspace.search": { matches: [], truncated: false } } });
  assert.deepEqual(card.picks, []);
  assert.equal(card.picker, "Mention an agent or a plugin", "the open list is the one that says nothing matches");
  assert.deepEqual(card.notices, []);
});

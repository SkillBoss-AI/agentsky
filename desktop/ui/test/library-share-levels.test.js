"use strict";

// A file's Share dialog reads as a chat's: one level of Private, Everyone in the workspace or Anyone with the link,
// and one field that adds people by email, a workspace member by their account and anyone else as a guest.

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const load = () => import(pathToFileURL(path.join(__dirname, "..", "src", "library-share-model.mjs")).href);
const link = (change = {}) => ({ workspace: "acme", workspaceAccess: "none", members: [], guests: [], publicEnabled: false, ...change });

test("a file's level is the public link first, then the workspace, else private", async () => {
  const { fileShareLevel, fileShareLevels } = await load();
  assert.equal(fileShareLevel(link()), "private");
  assert.equal(fileShareLevel(link({ workspaceAccess: "view" })), "workspace");
  assert.equal(fileShareLevel(link({ workspaceAccess: "edit", publicEnabled: true })), "link");
  assert.deepEqual(fileShareLevels(link()), ["private", "workspace", "link"]);
  assert.deepEqual(fileShareLevels(link({ workspace: null })), ["private", "link"], "no workspace, no workspace level");
});

test("choosing a level saves only what that level means", async () => {
  const { fileShareLevelChange } = await load();
  assert.deepEqual(fileShareLevelChange("link", link()), { publicEnabled: true });
  assert.deepEqual(fileShareLevelChange("workspace", link()), { publicEnabled: false, workspaceAccess: "view" });
  assert.deepEqual(fileShareLevelChange("workspace", link({ workspaceAccess: "edit" })), { publicEnabled: false, workspaceAccess: "edit" }, "keeps the workspace's role");
  assert.deepEqual(fileShareLevelChange("private", link({ workspaceAccess: "view", publicEnabled: true })), { publicEnabled: false, workspaceAccess: "none" });
});

test("adding by email gives a member view access by account, anyone else as a guest, and never twice", async () => {
  const { fileShareAdd } = await load();
  const members = [{ userId: "u-bo", name: "Bo", email: "bo@acme.test" }];
  assert.deepEqual(fileShareAdd(" Bo@Acme.test ", link(), members), { members: [{ userId: "u-bo", access: "view" }] });
  assert.equal(fileShareAdd("bo@acme.test", link({ members: [{ userId: "u-bo", access: "edit" }] }), members), null);
  assert.deepEqual(fileShareAdd("Partner@outside.test", link(), members), { guests: [{ email: "partner@outside.test", access: "view" }] });
  assert.equal(fileShareAdd("partner@outside.test", link({ guests: [{ email: "partner@outside.test", access: "view" }] }), members), null);
  assert.equal(fileShareAdd("partner@outside.test", link(), members, { guests: false }), null, "a file without guests takes only members");
});

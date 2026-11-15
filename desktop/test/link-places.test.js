"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { LINK_PLACES, linkFor, linkUnavailable } = require("../src/shared/link-places.cjs");
const { LINK_VIEWS, linkedView } = require("../src/main/native-entry");
const { ThreadSharing } = require("../src/main/thread-share");

const APP = "https://agentsky.dev";

test("a chat link and a shared chat link open the chat in this Mac, as on the web", () => {
  assert.deepEqual(linkedView(linkFor("chat", { id: "ses_1", universe: "acme" }, APP), APP), { view: "session", id: "ses_1" });
  assert.deepEqual(linkedView(`${APP}/shared/ses_2`, APP), { view: "session", id: "ses_2" });
});

test("a file link and an invite open on the web, where the app has their readers", () => {
  assert.equal(linkedView(linkFor("file", { token: "6f1c-77" }, APP), APP), null);
  assert.equal(linkedView(linkFor("invite", { token: "abc_DEF-1" }, APP), APP), null);
});

test("links to other hosts and other pages keep opening in the browser", () => {
  assert.equal(linkedView("https://example.com/shared/ses_2", APP), null);
  assert.equal(linkedView(`${APP}/library`, APP), null);
  assert.equal(linkedView("not a url", APP), null);
});

test("every Mac view is for a place the shared table names", () => {
  const places = new Set(LINK_PLACES.map((entry) => entry.place));
  for (const place of Object.keys(LINK_VIEWS)) assert.ok(places.has(place), place);
});

test("each kind of link has the words for a reader who cannot see it", () => {
  for (const kind of ["chat", "shared-chat", "file", "invite"]) {
    const words = linkUnavailable(kind);
    assert.ok(words.title && words.body, kind);
  }
});

test("Copy link on the Mac gives the address the web's Copy link gives", () => {
  const sharing = new ThreadSharing({ api: null, appBase: APP });
  assert.equal(sharing.threadUrl({ session_id: "ses_1", workspace: { slug: "acme" } }), `${APP}/playground/session/ses_1?universe=acme`);
});

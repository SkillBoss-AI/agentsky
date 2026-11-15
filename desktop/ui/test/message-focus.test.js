import test from "node:test";
import assert from "node:assert/strict";
import { clearMessageFocus, messageFocusSelector, peekMessageFocus, requestMessageFocus } from "../src/message-focus.mjs";

test("a request is for one chat and is kept until cleared", () => {
  requestMessageFocus("c1", "m9", 1000);
  assert.equal(peekMessageFocus("c1", 2000), "m9");
  assert.equal(peekMessageFocus("c1", 3000), "m9");
  assert.equal(peekMessageFocus("c2", 3000), null);
  clearMessageFocus();
  assert.equal(peekMessageFocus("c1", 3000), null);
});

test("a request expires so a later visit is not scrolled", () => {
  requestMessageFocus("c1", "m9", 0);
  assert.equal(peekMessageFocus("c1", 16_000), null);
  assert.equal(peekMessageFocus("c1", 100), null);
});

test("blank ids clear the request and the selector escapes quotes", () => {
  requestMessageFocus("c1", "m9", 0);
  requestMessageFocus("c1", "", 0);
  assert.equal(peekMessageFocus("c1", 1), null);
  assert.equal(messageFocusSelector('a"b'), '[data-message-key="user:a\\"b"],[data-message-key="agent:a\\"b"]');
});

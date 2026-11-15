"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const htm = require("htm");
const { englishText } = require("./i18n-stub");

function element(type, props, ...children) {
  if (typeof type === "function") return type({ ...props, children: children.length > 1 ? children : children[0] });
  return { type, props: props ?? {}, children };
}

/** Every node of a drawn tree, depth first. */
function nodes(tree, found = []) {
  if (Array.isArray(tree)) tree.forEach((child) => nodes(child, found));
  else if (tree && typeof tree === "object") {
    found.push(tree);
    nodes(tree.children, found);
  }
  return found;
}

/** parts.mjs's ChatLink and RowTrail, run without their imports over the real shared rule, title reader and words. */
async function load() {
  const [{ rowMark }, { readableChatTitle }, { THREAD_ATTENTION_LABELS }] = await Promise.all([
    import("../src/web-chat-status.mjs"), import("../src/web-notifications.mjs"), import("../src/web-app-copy.mjs"),
  ]);
  const code = fs.readFileSync(path.join(__dirname, "../src/parts.mjs"), "utf8").replace(/^import .*;$/gm, "").replace(/\bexport (?=(?:async )?function|const|let)/g, "");
  const globals = {
    html: htm.bind(element), t: englishText, rowMark, readableChatTitle, THREAD_ATTENTION_LABELS,
    Icon: ({ name }) => ({ type: "svg", props: { name }, children: [] }),
    Spinner: () => ({ type: "spinner", props: {}, children: [] }),
  };
  return vm.runInNewContext(`${code}\n;({ ChatLink })`, globals, { filename: "parts.mjs" });
}

const text = (tree) => nodes(tree).flatMap((node) => node.children.filter((child) => typeof child === "string")).join("").trim();

test("a Chat link names the chat by its readable title and opens it when pressed", async () => {
  const { ChatLink } = await load();
  let opened = 0;
  const link = ChatLink({ title: "Plan the launch. Then write the post and send it to everyone on the list", onOpen: () => { opened += 1; } });
  assert.equal(link.type, "button");
  assert.equal(link.props["data-chat-link"], true);
  assert.equal(text(link), "Plan the launch");
  link.props.onClick();
  assert.equal(opened, 1);
});

test("a Chat link ends in the one mark the rail shows: the spinner while it runs, nothing for any other state", async () => {
  const { ChatLink } = await load();
  const marks = (state) => nodes(ChatLink({ title: "A", state })).filter((node) => node.props.class === "row-trail" || node.type === "spinner");
  assert.ok(marks("running").some((node) => node.type === "spinner"));
  assert.ok(marks("working").some((node) => node.type === "spinner"));
  for (const state of ["failed", "needs_you", "done", null]) assert.deepEqual(marks(state), [], String(state));
});

test("an untitled chat is named, never an empty link", async () => {
  const { ChatLink } = await load();
  assert.equal(text(ChatLink({ title: "   " })), "Untitled chat");
});

test("the Chat link is drawn with tokens only and has one home", () => {
  const css = fs.readFileSync(path.join(__dirname, "../src/styles/ui.css"), "utf8");
  const rules = css.slice(css.indexOf(".ui-chat-link {"));
  assert.doesNotMatch(rules, /#[0-9a-f]{3,8}\b|rgba?\(/i, "colours come from tokens");
  const history = fs.readFileSync(path.join(__dirname, "../src/computer-history.mjs"), "utf8");
  assert.match(history, /<\$\{ChatLink\} title=\$\{link\.title\}/, "computer history points at a related chat with the Chat link");
});

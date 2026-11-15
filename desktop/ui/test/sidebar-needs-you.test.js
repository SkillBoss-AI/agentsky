"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const htm = require("htm");

/** Module-level helpers of sidebar.mjs, evaluated from its source for a fixture that runs only the Sidebar function. */
function helpers(source, names) {
  return Object.fromEntries(names.map((name) => {
    const start = source.indexOf(`export function ${name}(`);
    return [name, vm.runInNewContext(`(${source.slice(start, source.indexOf("\n}\n", start) + 2).replace(/^export /, "")})`, {})];
  }));
}

function fixture({ loading = false, error = null, rows = [], shared = [], mine = [{ id: "ordinary", title: "Ordinary" }], ownChats = true, filter = "needs_you", local = [{ chatId: "local" }], recent = () => true, person = "" } = {}) {
  const calls = [];
  const dummy = () => null;
  const source = fs.readFileSync(path.join(__dirname, "../src/sidebar.mjs"), "utf8");
  const html = htm.bind((type, props, ...children) => ({ type, props: props ?? {}, children }));
  const context = {
    html, useState: (initial) => [initial === "active" ? filter : typeof initial === "function" ? initial() : initial, dummy],
    useRef: (initial) => ({ current: initial }), useEffect: dummy,
    useUpdateState: () => ({ ready: null, restarting: false, failure: null }), foldRuns: (rows) => rows, strongestState: () => null, runDate: () => null, teamSectionRows: (rows) => ({ shown: rows, more: false }), useArchived: () => ({ rows: [], error: null }),
    useTeam: () => ({ workspaces: [], workspace: "", threads: { team: rows, shared, nextCursor: null }, loading, error, retry: () => calls.push("retry"), own: null }),
    useProfile: () => null, useConnectedChats: () => new Set(), useBalance: () => ({ balance: null, read: dummy }), useConnectedAppCount: () => 0,
    currentWorkspace: () => "",
    useListWindow: (count) => ({ count, sentinel: null }),
    navPages: () => [], OFF_RAIL: new Set(), RAIL_ICONS: {}, LIST_PAGE: 40,
    SUBSCRIPTION: { icon: "lucide-key-round", label: "Bring your own subscription" }, onSettings: dummy,
    stamp: (value) => (typeof value === "number" ? value : Date.parse(value ?? "") || 0), recentEnoughForNeedsYou: recent,
    cloudCopiesOfMacChats: (chats) => new Set((chats ?? []).filter((chat) => !chat.lifted).flatMap((chat) => [chat.landed?.threadId, chat.liftRequest?.target?.threadId]).filter(Boolean)),
    chatsAt: () => ownChats ? mine : [], newestFirst: (rows) => rows, localChatsAt: () => local, localChatsArchived: (chats) => chats.filter((chat) => chat.archivedAt), localChatsNeedingYou: (chats) => chats.filter((chat) => chat.needsYou), needsYouFirst: (rows) => rows, teamThreadsAt: () => [],
    attentionOf: (chat) => chat.attention, splitNeedsYou: (rows, needsYou) => ({ needsYou: rows.filter(needsYou), chats: rows.filter((row) => !needsYou(row)) }), interleave: (rows, locals = []) => [...rows, ...locals], foldedState: () => null, newestRun: (runs) => runs[0], routineState: () => null, foldMeetingFollowUps: (locals) => locals, t: (value) => value, THREAD_ATTENTION_LABELS: { needs_you: "Needs you" },
    RowTrail: function RowTrail() {}, RowText: function RowText() {}, railTitle: (title) => title, railNeed: (line) => `need: ${line}`, localNeed: (lc) => (typeof lc.waitingFor === "string" ? `allow: ${lc.waitingFor}` : `need: ${lc.needsYou}`), harnessName: (agent) => agent,
    useSkyThread: () => "sky-thread", useTeamPerson: () => person, setTeamPerson: (next) => calls.push(`team:${next}`), ...helpers(source, ["teamPeople", "teamThreadsFor"]),
    SKY_RAIL_ROW: { label: "Sky", icon: "lucide-sparkles", failed: "Sky could not be opened. Try again." },
    THREAD_LIST_COPY: { emptyNeedsYou: "Nothing needs you here.", empty: "Your chats appear here.", emptyArchived: "No archived chats." },
    CHAT_APPS: [], openPalette: dummy, setCollapsed: dummy,
    TeamRow: function TeamRow() {}, ChatRow: function ChatRow() {}, LocalChatRow: function LocalChatRow() {},
    Heading: function Heading() {}, ListMenuButton: function ListMenuButton() {}, SearchPalette: dummy,
    Button: function Button() {}, SkeletonRows: function SkeletonRows() {}, Spinner: dummy, Icon: dummy, Mark: dummy, Avatar: dummy, NewWorkspaceDialog: dummy, SignOutDialog: dummy,
    RailFooterRow: function RailFooterRow() {}, openPage: dummy,
  };
  const Sidebar = vm.runInNewContext(`(${source.slice(source.indexOf("export function Sidebar")).replace(/^export /, "")})`, context);
  const tree = Sidebar({ chats: [{ id: "ordinary" }], localChats: local, auth: { signedIn: true, generation: 1 }, unread: new Set(), working: new Set() });
  return { tree, context, calls };
}
const source = () => fs.readFileSync(path.join(__dirname, "../src/sidebar.mjs"), "utf8");
function all(tree, predicate) {
  if (!tree || typeof tree !== "object") return [];
  return [...(!Array.isArray(tree) && predicate(tree) ? [tree] : []), ...(Array.isArray(tree) ? tree : [...(tree.children ?? []), tree.props?.action]).flatMap((child) => all(child, predicate))];
}
const text = (tree) => typeof tree === "string" ? tree : (Array.isArray(tree) ? tree : tree?.children ?? []).map(text).join("");

test("the actual Chats host lists a waiting archived teammate root in Mine and suppresses ordinary duplicates", () => {
  const task = { id: "root", title: "Review", attention: "needs_you", archived: true, requests: [{ sessionId: "helper" }, { sessionId: "handoff" }] };
  const f = fixture({ rows: [task] });
  assert.equal(all(f.tree, (node) => node.type === f.context.TeamRow).length, 1);
  assert.equal(all(f.tree, (node) => node.type === f.context.TeamRow)[0].props.thread.id, "root");
  assert.equal(all(f.tree, (node) => node.type === f.context.ChatRow || node.type === f.context.LocalChatRow).length, 0);
  assert.equal(all(f.tree, (node) => node.type === f.context.Heading)[0].props.label, "Needs you");
  assert.doesNotMatch(text(f.tree), /Nothing needs you/);
  const menu = all(f.tree, (node) => node.type === f.context.ListMenuButton);
  assert.equal(menu.length, 1);
});

test("the host distinguishes loading, unavailable with retry, and a successful empty pending read", () => {
  const waiting = fixture({ loading: true });
  const skeleton = all(waiting.tree, (node) => node.type === waiting.context.SkeletonRows);
  assert.equal(skeleton.length, 1, "a loading list shows rows in its own shape, never a Loading… line");
  assert.equal(skeleton[0].props.label, "Loading chats");
  assert.doesNotMatch(text(waiting.tree), /Loading…/);
  assert.doesNotMatch(text(waiting.tree), /Nothing needs you/);
  const failed = fixture({ error: "Unavailable" });
  assert.match(text(failed.tree), /Unavailable/);
  assert.doesNotMatch(text(failed.tree), /Nothing needs you/);
  const retry = all(failed.tree, (node) => node.type === failed.context.Button && text(node) === "Try again")[0];
  retry.props.onClick();
  assert.deepEqual(failed.calls, ["retry"]);
  assert.match(text(fixture().tree), /Nothing needs you here/);
});

test("ordinary Chats keep one list menu, and it offers no scope", () => {
  for (const filter of ["active", "all"]) {
    const f = fixture({ filter });
    const menu = all(f.tree, (node) => node.type === f.context.ListMenuButton);
    assert.equal(menu.length, 1);
    assert.equal(menu[0].props.filter, filter);
    assert.equal("scope" in menu[0].props, false);
  }
});

test("a team-only or shared-only list has one useful heading and keeps its filter", () => {
  for (const [data, label] of [[{ rows: [{ id: "team", title: "Review" }] }, "Team"], [{ shared: [{ id: "shared", title: "Review" }] }, "Shared with me"]]) {
    const f = fixture({ ...data, filter: "active", local: [], ownChats: false, person: "all" });
    const headings = all(f.tree, (node) => node.type === f.context.Heading);
    assert.equal(headings.length, 1);
    assert.equal(headings[0].props.label, label);
    assert.equal(all(f.tree, (node) => node.type === f.context.ListMenuButton).length, 1);
    assert.equal(all(f.tree, (node) => node.type === f.context.TeamRow).length, 1);
  }
});

test("teammates' chats stay out of the rail until the filter menu picks everyone or one person, except under Needs you", () => {
  const rows = [{ id: "a1", title: "Alice's", owner: { id: "alice", name: "Alice" } }, { id: "b1", title: "Bob's", owner: { id: "bob", name: "Bob" } }, { id: "a2", title: "Alice's too", owner: { id: "alice", name: "Alice" } }];
  const listed = (f) => all(f.tree, (node) => node.type === f.context.TeamRow).map((node) => node.props.thread.id);
  const hidden = fixture({ rows, filter: "active" });
  assert.deepEqual(listed(hidden), [], "nobody's teammates' chats are listed by default");
  const menu = all(hidden.tree, (node) => node.type === hidden.context.ListMenuButton)[0];
  assert.equal(menu.props.team.person, "");
  assert.deepEqual(JSON.parse(JSON.stringify(menu.props.team.people)), [{ id: "alice", name: "Alice" }, { id: "bob", name: "Bob" }], "each owner once, by name");
  menu.props.team.onPerson("bob");
  assert.deepEqual(hidden.calls, ["team:bob"]);
  assert.deepEqual(listed(fixture({ rows, filter: "active", person: "all" })), ["a1", "b1", "a2"]);
  assert.deepEqual(listed(fixture({ rows, filter: "active", person: "alice" })), ["a1", "a2"], "one person's chats only");
  assert.deepEqual(listed(fixture({ rows, filter: "active", person: "gone" })), ["a1", "b1", "a2"], "a person no longer listed falls back to everyone's");
  const waiting = fixture({ rows: [{ ...rows[1], attention: "needs_you" }], filter: "needs_you" });
  assert.deepEqual(listed(waiting), ["b1"], "the Needs you filter still lists a teammate's chat that waits");
  const alone = fixture({ rows: [], filter: "active" });
  assert.equal(all(alone.tree, (node) => node.type === alone.context.ListMenuButton)[0].props.team, null, "without teammates' chats the menu offers no people");
});

test("the filter menu lists None, All and each person under Team, checking the current choice", () => {
  const sidebar = source();
  const start = sidebar.indexOf("export function listMenuRows");
  const body = sidebar.slice(start, sidebar.indexOf("\n}\n", start) + 2).replace(/^export /, "");
  const listMenuRows = vm.runInNewContext(`(${body})`, { t: (value) => value, THREAD_LIST_COPY: { filters: [{ id: "active", label: "Active" }, { id: "all", label: "All" }] } });
  assert.equal(listMenuRows({ filter: "active", onFilter: () => {} }).some((row) => row.separator), false);
  let picked = null;
  const team = (person) => ({ person, people: [{ id: "alice", name: "Alice" }], onPerson: (id) => { picked = id; } });
  const rows = listMenuRows({ filter: "active", onFilter: () => {}, team: team("") });
  const tail = rows.slice(rows.findIndex((row) => row.separator));
  assert.deepEqual([...tail.map((row) => row.separator ? "---" : row.heading ? `# ${row.label}` : `${row.label}${row.checked ? " *" : ""}`)], ["---", "# Team", "None *", "All", "Alice"]);
  tail.at(-1).action();
  assert.equal(picked, "alice");
  const chosen = listMenuRows({ filter: "active", onFilter: () => {}, team: team("alice") });
  assert.equal(chosen.at(-1).checked, true);
  const stale = listMenuRows({ filter: "active", onFilter: () => {}, team: team("gone") });
  assert.equal(stale.find((row) => row.label === "All" && row.indent).checked, true, "a person no longer listed reads as everyone");
});

test("Sky is the first fixed chat in every filter and is omitted from ordinary groups", () => {
  const sky = { id: "sky-thread", title: "Sky" };
  for (const filter of ["active", "all", "archived", "needs_you"]) {
    const f = fixture({ filter, mine: [sky], rows: [sky], shared: [sky], local: [] });
    const list = all(f.tree, (node) => node.props.class === "chat-list")[0];
    assert.equal(list.children[0].props["data-fixed-sky"], true);
    assert.equal(all(f.tree, (node) => "data-sky-row" in node.props).length, 1);
    assert.equal(all(f.tree, (node) => node.props["aria-label"] === "Main navigation").flatMap((nav) => all(nav, (node) => "data-sky-row" in node.props)).length, 0);
    assert.equal(all(f.tree, (node) => node.type === f.context.ChatRow || node.type === f.context.TeamRow).length, 0);
  }
});

test("a chat on this Mac waiting on the person is in Needs you, and fills an otherwise empty view", () => {
  const f = fixture({ local: [{ chatId: "meeting-waiting", needsYou: "Needs you: the quote" }, { chatId: "local" }] });
  const rows = all(f.tree, (node) => node.type === f.context.LocalChatRow);
  assert.deepEqual(rows.map((row) => row.props.lc.chatId), ["meeting-waiting"]);
  assert.doesNotMatch(text(f.tree), /Nothing needs you/);
});

test("a chat on this Mac asking to run a command waits under Needs you with the command as its need, never as a running row", () => {
  const f = fixture({ filter: "active", mine: [], local: [{ chatId: "asking", title: "Pricing", waitingFor: "rm -rf dist", updatedAt: Date.now() }, { chatId: "quiet", title: "Other", updatedAt: Date.now() }] });
  const headings = all(f.tree, (node) => node.type === f.context.Heading).map((node) => node.props.label);
  assert.equal(headings[0], "Needs you");
  const rows = all(f.tree, (node) => node.type === f.context.LocalChatRow).map((row) => [row.props.lc.chatId, row.props.need]);
  assert.deepEqual(rows, [["asking", "allow: rm -rf dist"], ["quiet", null]]);
  const app = fs.readFileSync(path.join(__dirname, "../src/app.mjs"), "utf8");
  assert.match(app, /if \(approvals\.has\(chatId\)\) return \[chatId, "needs_you"\];\n\s*if \(thread\?\.status === "running"\) return \[chatId, "working"\];/, "a waiting question outranks the running turn");
});

test("a failed run is listed under Chats with its Failed line; Needs you holds only what waits on the person", () => {
  const now = Date.now();
  const mine = [
    { id: "ask", title: "Ask", attention: "needs_you", updatedAt: new Date(now - 60_000).toISOString() },
    { id: "broke", title: "Broke", attention: "failed", statusLine: "The run stopped after 3 retries.", updatedAt: new Date(now - 60_000).toISOString() },
  ];
  const f = fixture({ mine, filter: "active", local: [] });
  const rows = all(f.tree, (node) => node.type === f.context.ChatRow).map((row) => [row.props.chat.id, Boolean(row.props.need)]);
  assert.deepEqual(rows, [["ask", true], ["broke", false]]);
});

test("a row's hover card says what is needed once, not again as its status line", () => {
  const sidebar = source();
  assert.match(sidebar, /rows\.filter\(\(row\) => !\(need && row\.kind === "status"\)\)/);
  assert.match(sidebar, /thread\.workspace \? \(thread\.group === "shared"/, "a team row's tooltip never says From undefined");
});

test("Needs you and Chats are the rail's two lists, and the Chats heading keeps the Chats page reachable", () => {
  const source = fs.readFileSync(path.join(__dirname, "../src/sidebar.mjs"), "utf8");
  assert.match(source, /splitNeedsYou\(unpinned, \(entry\) => sectioned && entryNeedsYou\(entry\)\)/);
  assert.match(source, /<\$\{Heading\} label=\$\{t\("Needs you"\)\} \/>/);
  assert.match(source, /onPress=\$\{waiting \|\| filter === "archived" \? null : \(\) => onPage\("chats"\)\}/);
  assert.doesNotMatch(source, /t\("Recents"\)/);
});

test("a Needs you row carries what is needed for its hover card and screen readers; repeated titles are not numbered and no row carries an agent mark", () => {
  const mine = [
    { id: "ask", title: "Sign in", attention: "needs_you", statusLine: "The agent needs you in its browser", agentType: "codex" },
    { id: "one", title: "Same prompt", attention: "idle", agentType: "codex" },
    { id: "two", title: "Same prompt", attention: "idle", agentType: "claude_code" },
    { id: "a", title: "Twice by one", attention: "idle", agentType: "codex" },
    { id: "b", title: "Twice by one", attention: "idle", agentType: "codex" },
    { id: "own", title: "Only once", attention: "idle", agentType: "codex" },
  ];
  const f = fixture({ filter: "active", mine, local: [] });
  const rows = Object.fromEntries(all(f.tree, (node) => node.type === f.context.ChatRow).map((node) => [node.props.chat.id, JSON.parse(JSON.stringify({ need: node.props.need, suffix: node.props.suffix, age: node.props.age, meta: node.props.meta }))]));
  assert.equal(rows.ask.need, "need: The agent needs you in its browser");
  assert.equal(rows.one.need, null, "only rows under Needs you carry a need line");
  for (const id of ["one", "two", "a", "b", "own"]) assert.equal(rows[id].suffix, undefined, `${id}: rows that read the same are not numbered, as Claude Code's sidebar lists them`);
  assert.doesNotMatch(source(), /sameTitleSuffixes/);
  assert.equal(rows.own.age, undefined, "a row shows only the thread: no age");
  assert.equal(rows.own.meta, undefined, "no agent mark on rows");
  assert.doesNotMatch(source(), /data-row-meta|row-meta-agent|EngineMark agentType=\$\{meta/);
});

test("a row ends in the spinner, a raised hand when it waits on the person, or nothing; never an age", () => {
  const sidebar = source();
  const parts = fs.readFileSync(path.join(__dirname, "../src/parts.mjs"), "utf8");
  const trail = parts.slice(parts.indexOf("export function RowTrail"), parts.indexOf("\n}\n", parts.indexOf("export function RowTrail")));
  assert.match(sidebar, /import \{[^}]*\bRowTrail\b[^}]*\} from "\.\/parts\.mjs";/, "the rail draws the kit's mark, the one a Chat link ends in");
  // The rule itself is the web's (uikit-components chat-status.ts rowMark, synced as web-chat-status.mjs), so both rails end a row the same way.
  assert.match(trail, /if \(rowMark\(state\)\) \{/, "the Mac's rail reads the shared rule for the spinner");
  assert.match(trail, /if \(!need\) return null;/, "no spinner and nothing waiting: no mark, no slot");
  assert.match(trail, /class="row-need-hand"><\$\{Icon\} name="lucide-hand"/, "a row waiting on the person ends in a raised hand in the accent colour");
  assert.match(trail, /<\$\{Spinner\} label=\$\{null\} \/>/);
  assert.doesNotMatch(sidebar, /row-dot|data-sky-needs-you/, "no dot is left on any row");
  assert.doesNotMatch(sidebar, /<\$\{(?:RowTrail|ChatRow|LocalChatRow|TeamRow)\}[^>]*\bage=/, "no row is given an age to draw");
  assert.doesNotMatch(fs.readFileSync(path.join(__dirname, "../src/chats-home.mjs"), "utf8"), /shortAge|relativeAge|chats-home-age/, "the Chats page follows the same rule");
  assert.doesNotMatch(sidebar, /lucide-hand|lucide-circle-alert|class="unread"|needs-dot|chat-mark|OwnerFace/, "the hand is the kit's mark, never drawn by the rail itself");
  assert.match(sidebar, /<\$\{RowTrail\} state=\$\{state\} need=\$\{need\} \/>/, "chat and Mac chat rows pass what they wait on to the dot");
  assert.match(sidebar, /const hasNews = rowHasNews;/, "an unread result is the title's primary ink, not a dot");
  const css = fs.readFileSync(path.join(__dirname, "../src/styles/sidebar.css"), "utf8");
  const kit = fs.readFileSync(path.join(__dirname, "../src/styles/ui.css"), "utf8");
  assert.match(kit, /\.row-trail \{[^}]*width: 16px;/);
  assert.doesNotMatch(kit, /\.row-trail \{[^}]*font-size/, "the slot draws no text");
  assert.doesNotMatch(css + kit, /\.row-dot/, "no row draws an amber or red dot");
  assert.match(css, /\.chat-row strong \{\s*color: var\(--secondary-ink\);/);
  assert.doesNotMatch(css, /\.needs-dot|\.unread \{|\.attention|\.chat-mark|\.chat-owner|data-row-meta/);
  assert.doesNotMatch(sidebar + css, /chat-row-need|chat-row-text/, "a Needs you row is one line: what is needed is never a second line");
  assert.match(sidebar, /class="sr-only">, \$\{need\}/, "what is needed is still read out");
});

test("the shared row rule: the spinner while it runs and nothing else; Done is ink, not a mark", async () => {
  const { rowHasNews, rowMark } = await import("../src/web-chat-status.mjs");
  assert.equal(rowMark("working"), "running");
  assert.equal(rowMark("running"), "running");
  for (const state of ["failed", "needs_you", "done", "idle", null, undefined]) assert.equal(rowMark(state), null, String(state));
  assert.deepEqual(["done", "needs_you", "failed", "working", "idle", null].map(rowHasNews), [true, true, true, false, false, false]);
});

test("a row's title is the chat's own title, else what was asked cut at a word with a URL read as its host", async () => {
  const { readableChatTitle } = await import("../src/web-notifications.mjs");
  assert.equal(readableChatTitle("RFC-0178 Mac test. Do exactly the steps below and report each result in one line"), "RFC-0178 Mac test");
  assert.equal(readableChatTitle("查看浏览器与电脑测试进度"), "查看浏览器与电脑测试进度");
  assert.equal(readableChatTitle("**Fix** the login on https://accounts.google.com/signin/v2 today"), "Fix the login on accounts.google.com today");
  assert.equal(readableChatTitle("Radar — 2026-10-30T21:00"), "Radar");
  assert.equal(readableChatTitle("   "), null);
});

test("a chat that has waited more than the Needs you window sits in Chats, not under Needs you", () => {
  const now = Date.now();
  const mine = [
    { id: "fresh", title: "Fresh ask", attention: "needs_you", updatedAt: new Date(now - 3_600_000).toISOString() },
    { id: "stale", title: "Old failure", attention: "failed", updatedAt: new Date(now - 6 * 86_400_000).toISOString() },
  ];
  const recent = (at) => now - at <= 3 * 86_400_000;
  const f = fixture({ mine, filter: "active", local: [], recent });
  const rows = all(f.tree, (node) => node.type === f.context.ChatRow);
  const headings = all(f.tree, (node) => node.type === f.context.Heading).map((node) => node.props.label);
  assert.deepEqual(headings.slice(0, 2), ["Needs you", "Chats"]);
  assert.deepEqual(rows.map((row) => [row.props.chat.id, Boolean(row.props.need)]), [["fresh", true], ["stale", false]]);
});

test("a chat still on this Mac is listed once: the cloud copy an unfinished move made is left out", () => {
  const mine = [{ id: "copy", title: "Same prompt", attention: "idle" }, { id: "other", title: "Other", attention: "idle" }];
  const local = [{ chatId: "mac", title: "Same prompt", liftRequest: { target: { threadId: "copy" } } }];
  const f = fixture({ mine, filter: "active", local });
  assert.deepEqual(all(f.tree, (node) => node.type === f.context.ChatRow).map((row) => row.props.chat.id), ["other"]);
  assert.equal(all(f.tree, (node) => node.type === f.context.LocalChatRow).length, 1);
  const moved = fixture({ mine, filter: "active", local: [{ ...local[0], lifted: { threadId: "copy" } }] });
  assert.deepEqual(all(moved.tree, (node) => node.type === moved.context.ChatRow).map((row) => row.props.chat.id).sort(), ["copy", "other"]);
});

test("the Needs you window and the cloud copies of Mac chats, as rail-scope reads them", async () => {
  const { recentEnoughForNeedsYou, cloudCopiesOfMacChats, NEEDS_YOU_DAYS } = await import("../src/rail-scope.mjs");
  const now = Date.parse("2026-11-10T12:00:00Z");
  assert.equal(NEEDS_YOU_DAYS, 3);
  assert.equal(recentEnoughForNeedsYou("2026-11-08T12:00:00Z", now), true);
  assert.equal(recentEnoughForNeedsYou(Date.parse("2026-11-06T12:00:00Z"), now), false);
  assert.equal(recentEnoughForNeedsYou(null, now), false);
  const copies = cloudCopiesOfMacChats([
    { chatId: "a", landed: { threadId: "t-landed" } },
    { chatId: "b", liftRequest: { target: { threadId: "t-moving" } } },
    { chatId: "c", lifted: { threadId: "t-moved" }, liftRequest: { target: { threadId: "t-moved" } } },
  ]);
  assert.deepEqual([...copies].sort(), ["t-landed", "t-moving"]);
});

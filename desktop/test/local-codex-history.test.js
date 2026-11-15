"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const crypto = require("node:crypto");
const zlib = require("node:zlib");
const { codexHistory, sessionFilesAsync, codexHeader } = require("../src/main/local-codex-history");
const { TranscriptReader, discoverAsync } = require("../src/main/local-transcripts");

function fixture(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "codex-compressed-test-")));
  fs.mkdirSync(path.join(root, "sessions"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const write = (id, records, compressed = true) => {
    const relative = `sessions/rollout-fixture-${id}.jsonl`;
    const bytes = Buffer.from(records.map(record => JSON.stringify(record)).join("\n") + "\n");
    fs.writeFileSync(path.join(root, relative + (compressed ? ".zst" : "")), compressed ? zlib.zstdCompressSync(bytes) : bytes);
    return { relative, bytes, file: path.join(root, relative) };
  };
  const meta = (id, extra = {}) => ({ type: "session_meta", ordinal: 0, payload: { id, cwd: root, history_mode: "paginated", ...extra } });
  const message = (text, ordinal = 1) => ({ type: "response_item", ordinal, timestamp: "2026-11-06T00:00:00.000Z", payload: { type: "message", role: "user", content: [{ type: "input_text", text }] } });
  return { root, write, meta, message };
}

test("compressed selected lineage preserves raw prefixes and never stages neighboring bodies", async t => {
  const w = fixture(t), parent = crypto.randomUUID(), child = crypto.randomUUID(), neighbor = crypto.randomUUID();
  const kept = [w.meta(parent), w.message("kept parent")];
  const prefixBytes = Buffer.byteLength(kept.map(JSON.stringify).join("\n") + "\n");
  const ancestor = w.write(parent, [...kept, w.message("PRIVATE REMOVED TAIL", 2)]);
  const current = w.write(child, [w.meta(child, { history_base: { thread_id: parent, end_byte_offset: prefixBytes, end_ordinal_exclusive: 2 } }), w.message("kept child", 2)]);
  const unrelated = w.write(neighbor, [w.meta(neighbor), w.message("PRIVATE NEIGHBOR")]);
  const before = [ancestor, current, unrelated].map(file => fs.readFileSync(`${file.file}.zst`));
  const found = await sessionFilesAsync("codex", child, { env: { CODEX_HOME: w.root }, rolloutPath: current.file });
  try {
    assert.equal(fs.readFileSync(path.join(found.root, ancestor.relative)).equals(ancestor.bytes.subarray(0, prefixBytes)), true);
    assert.equal(fs.readFileSync(path.join(found.root, current.relative)).equals(current.bytes), true);
    assert.equal(fs.readFileSync(path.join(found.root, unrelated.relative), "utf8").includes("PRIVATE NEIGHBOR"), false);
    assert.deepEqual(found.files.sort(), [ancestor.relative, current.relative].sort());
    assert.equal(found.sourcePath(current.relative), `${current.file}.zst`);
  } finally { found.dispose(); }
  assert.equal(fs.existsSync(found.root), false);
  assert.deepEqual([ancestor, current, unrelated].map(file => fs.readFileSync(`${file.file}.zst`)), before);
  const reader = new TranscriptReader({ harness: "codex", sessionId: child, file: `${current.file}.zst` });
  await reader.readAsync();
  const text = JSON.stringify(reader.conversation.all());
  assert.ok(text.includes("kept parent"));
  assert.ok(text.includes("kept child"));
  assert.equal(text.includes("PRIVATE REMOVED TAIL"), false);
  assert.equal(await reader.readAsync(), false, "stable source paths retain incremental reader offsets");
});

test("compressed discovery reads metadata, retaining child ownership without body interpretation", async t => {
  const w = fixture(t), parent = crypto.randomUUID(), child = crypto.randomUUID();
  w.write(parent, [w.meta(parent), w.message("parent")]);
  w.write(child, [w.meta(child, { parent_thread_id: parent }), w.message("child")]);
  const found = await discoverAsync({ env: { CODEX_HOME: w.root, CLAUDE_CONFIG_DIR: path.join(w.root, "absent") }, home: w.root, includeChildren: true });
  assert.equal(found.length, 2);
  assert.equal(found.find(entry => entry.sessionId === child).parentCliSessionId, parent);
});

test("compressed only-main selection reads the selected header without materializing its body", async t => {
  const w = fixture(t), id = crypto.randomUUID();
  const current = w.write(id, [w.meta(id), w.message("BODY MUST STAY COMPRESSED")]);
  const found = await codexHistory(w.root, id, { rolloutPath: current.file, onlyMain: true });
  try { assert.equal(fs.readFileSync(path.join(found.root, current.relative), "utf8").includes("BODY MUST"), false); }
  finally { found.dispose(); }
});

test("compressed history rejects missing prefix bytes, ambiguous twins and revoked reads", async t => {
  const w = fixture(t), parent = crypto.randomUUID(), child = crypto.randomUUID();
  w.write(parent, [w.meta(parent)]);
  const current = w.write(child, [w.meta(child, { history_base: { thread_id: parent, end_byte_offset: 100000, end_ordinal_exclusive: 2 } })]);
  await assert.rejects(codexHistory(w.root, child, { rolloutPath: current.file }), { code: "required_action" });
  await assert.rejects(codexHistory(w.root, child, { allowed: () => false }), { code: "required_action" });
  fs.writeFileSync(current.file, current.bytes);
  await assert.rejects(codexHistory(w.root, child, { rolloutPath: current.file }), { code: "required_action" });
});

test("compressed old ordinal references stage only the authorized raw lines", async t => {
  const w = fixture(t), parent = crypto.randomUUID(), child = crypto.randomUUID();
  const ancestor = w.write(parent, [w.meta(parent), w.message("visible"), w.message("hidden", 2)]);
  const current = w.write(child, [w.meta(child, { forked_from_id: parent, forked_from_ordinal_exclusive: 2 }), w.message("continued", 2)]);
  const found = await codexHistory(w.root, child, { rolloutPath: current.file });
  try { assert.equal(fs.readFileSync(path.join(found.root, ancestor.relative), "utf8").includes("hidden"), false); }
  finally { found.dispose(); }
});

test("compressed header rejects malformed frames and symlink sources", async t => {
  const w = fixture(t), id = crypto.randomUUID();
  const current = w.write(id, [w.meta(id)]);
  assert.equal((await codexHeader(`${current.file}.zst`)).payload.id, id);
  fs.writeFileSync(`${current.file}.zst`, Buffer.from("not zstd"));
  await assert.rejects(codexHeader(`${current.file}.zst`));
  fs.unlinkSync(`${current.file}.zst`);
  fs.symlinkSync(__filename, `${current.file}.zst`);
  await assert.rejects(codexHeader(`${current.file}.zst`));
});

test("compressed tool images use the same selected ancestor prefix", async t => {
  const w = fixture(t), parent = crypto.randomUUID(), child = crypto.randomUUID();
  const image = id => ({ type: "response_item", ordinal: id === "kept" ? 1 : 2, payload: { type: "function_call_output", call_id: id, output: { content: [{ type: "input_image", image_url: "data:image/png;base64,c3ludGhldGlj" }] } } });
  const records = [w.meta(parent), image("kept")];
  const end = Buffer.byteLength(records.map(JSON.stringify).join("\n") + "\n");
  w.write(parent, [...records, image("removed")]);
  const current = w.write(child, [w.meta(child, { history_base: { thread_id: parent, end_byte_offset: end, end_ordinal_exclusive: 2 } })]);
  const { readToolImages } = require("../src/main/local-transcripts");
  assert.deepEqual(await readToolImages(`${current.file}.zst`, "kept"), [{ mediaType: "image/png", data: "c3ludGhldGlj" }]);
  assert.deepEqual(await readToolImages(`${current.file}.zst`, "removed"), []);
});

test("an unrelated incomplete compressed header does not block a complete selected session", async t => {
  const w = fixture(t), id = crypto.randomUUID();
  const current = w.write(id, [w.meta(id), w.message("selected")]);
  fs.writeFileSync(path.join(w.root, "sessions/rollout-unrelated.jsonl.zst"), Buffer.from("incomplete frame"));
  const found = await codexHistory(w.root, id, { rolloutPath: current.file });
  try { assert.deepEqual(found.files, [current.relative]); } finally { found.dispose(); }
});

test("LocalRun native completion selection accepts a valid large instructions header", async t => {
  const w = fixture(t), id = crypto.randomUUID();
  const current = w.write(id, [w.meta(id, { base_instructions: { text: "x".repeat(300 * 1024) } }), w.message("Synthetic completed turn")], false);
  const { LocalRun } = require("../src/main/local-runner");
  const run = new LocalRun({ agent: "codex", folder: w.root, text: "unused", cliSessionId: id, nativeState: { home: w.root } });
  const selected = await run._nativeFiles({ request: async method => method === "thread/list" ? { data: [], nextCursor: null } : ({ thread: { id, path: current.file } }) }, { CODEX_HOME: w.root });
  try {
    assert.equal(selected.transcript, current.relative);
    const { buildCheckpoint, selectedSessionFolder } = require("../src/main/continue-in-cloud");
    selectedSessionFolder(current.file, "codex", id, w.root);
    const { archive } = buildCheckpoint({ agent: "codex", nativeId: id, version: "0.160.1", createdAt: "2026-11-06T00:00:00Z", ...selected });
    assert.equal(require("../src/main/continue-on-mac").checkpointFiles(archive, "codex").transcript, current.relative);
  } finally { selected.dispose(); }
  fs.writeFileSync(`${current.file}.zst`, zlib.zstdCompressSync(current.bytes));
  fs.unlinkSync(current.file);
  assert.equal((await codexHeader(`${current.file}.zst`)).payload.id, id);
  const compressed = await run._nativeFiles({ request: async method => method === "thread/list" ? { data: [], nextCursor: null } : ({ thread: { id, path: current.file } }) }, { CODEX_HOME: w.root });
  try { assert.equal(compressed.transcript, current.relative); } finally { compressed.dispose(); }
});

test("native completion captures paginated direct children through public paginated metadata", async t => {
  const w = fixture(t), parent = crypto.randomUUID(), child = crypto.randomUUID(), grandchild = crypto.randomUUID(), unrelated = crypto.randomUUID();
  const records = new Map([
    [parent, { file: w.write(parent, [w.meta(parent), w.message("parent")]), parent: null }],
    [child, { file: w.write(child, [w.meta(child, { parent_thread_id: parent }), w.message("child")]), parent }],
    [grandchild, { file: w.write(grandchild, [w.meta(grandchild, { parent_thread_id: child }), w.message("grandchild")]), parent: child }],
    [unrelated, { file: w.write(unrelated, [w.meta(unrelated), w.message("unrelated secret")]), parent: null }],
  ]);
  const calls = [];
  const server = { async request(method, params) {
    calls.push({ method, params });
    if (method === "thread/read") {
      const record = records.get(params.threadId);
      return { thread: { id: params.threadId, path: record.file.file, parentThreadId: record.parent } };
    }
    assert.equal(method, "thread/list");
    assert.ok(params.sourceKinds.includes("subAgentThreadSpawn"));
    if (params.parentThreadId === parent && !params.archived && !params.cursor) return { data: [], nextCursor: "next" };
    const id = params.parentThreadId === parent && params.cursor ? child : params.parentThreadId === child && params.archived ? grandchild : null;
    return { data: id ? [{ id, parentThreadId: records.get(id).parent }] : [], nextCursor: null };
  } };
  const { LocalRun } = require("../src/main/local-runner");
  const run = new LocalRun({ agent: "codex", folder: w.root, cliSessionId: parent, nativeState: { home: w.root } });
  const selected = await run._nativeFiles(server, { CODEX_HOME: w.root });
  try {
    assert.deepEqual(Object.keys(selected.threads).sort(), [parent, child, grandchild].sort());
    assert.equal(selected.files.includes(records.get(unrelated).file.relative), false);
    assert.equal(calls.some(call => call.params.threadId === unrelated), false);
    assert.ok(calls.some(call => call.params.cursor === "next"));
  } finally { selected.dispose(); }
});

test("native explicit child paths do not include children of a bounded fork ancestor", async t => {
  const w = fixture(t), ancestor = crypto.randomUUID(), fork = crypto.randomUUID(), child = crypto.randomUUID();
  const parent = w.write(ancestor, [w.meta(ancestor), w.message("allowed ancestor")]);
  const current = w.write(fork, [w.meta(fork, { history_base: { thread_id: ancestor, end_byte_offset: parent.bytes.length, end_ordinal_exclusive: 2 } }), w.message("fork", 2)]);
  const outside = w.write(child, [w.meta(child, { parent_thread_id: ancestor }), w.message("ancestor child beyond scope")]);
  const selected = await codexHistory(w.root, fork, { rolloutPath: current.file, rolloutPaths: { [child]: outside.file } });
  try {
    assert.deepEqual(selected.threads, { [fork]: current.relative });
    assert.equal(selected.files.includes(outside.relative), false);
    assert.equal(fs.readFileSync(path.join(selected.root, outside.relative), "utf8").includes("beyond scope"), false);
  } finally { selected.dispose(); }
});

test("native headers above the shared record limit fail before selection", async t => {
  const w = fixture(t), id = crypto.randomUUID();
  const current = w.write(id, [w.meta(id, { base_instructions: { text: "x".repeat(8 * 1024 * 1024) } })], false);
  const { firstLine } = require("../src/main/continue-in-cloud");
  assert.throws(() => firstLine(current.file), { code: "required_action" });
  fs.writeFileSync(`${current.file}.zst`, zlib.zstdCompressSync(current.bytes));
  fs.unlinkSync(current.file);
  await assert.rejects(codexHeader(`${current.file}.zst`), { code: "required_action" });
});

test("native child metadata disagreement refuses before child body selection", async t => {
  const w = fixture(t), parent = crypto.randomUUID(), child = crypto.randomUUID();
  const main = w.write(parent, [w.meta(parent), w.message("parent")]);
  const wrong = w.write(child, [w.meta(child, { parent_thread_id: crypto.randomUUID() }), w.message("unrelated child body")]);
  const { LocalRun } = require("../src/main/local-runner");
  const run = new LocalRun({ agent: "codex", folder: w.root, cliSessionId: parent, nativeState: { home: w.root } });
  await assert.rejects(run._nativeFiles({ async request(method, params) {
    if (method === "thread/list") return { data: params.archived ? [] : [{ id: child, parentThreadId: parent }], nextCursor: null };
    return { thread: { id: params.threadId, path: params.threadId === parent ? main.file : wrong.file, parentThreadId: params.threadId === child ? parent : null } };
  } }, { CODEX_HOME: w.root }), /does not match its parent/);
});


test("a legacy full-copy fork keeps its own children without importing the old parent's roster", async t => {
  const w = fixture(t), parent = crypto.randomUUID(), fork = crypto.randomUUID(), inherited = crypto.randomUUID(), own = crypto.randomUUID();
  const oldChild = w.write(inherited, [w.meta(inherited, { parent_thread_id: parent }), w.message("old parent's child")], false);
  const currentChild = w.write(own, [w.meta(own, { parent_thread_id: fork }), w.message("fork's child")], false);
  const activity = id => ({ type: "event_msg", payload: { type: "sub_agent_activity", kind: "started", agent_thread_id: id } });
  const current = w.write(fork, [w.meta(fork, { history_mode: "legacy", forked_from_id: parent }), activity(inherited), activity(own)], false);
  const { codexSessionFiles, buildCheckpoint } = require("../src/main/continue-in-cloud");
  const selected = codexSessionFiles(w.root, fork, { rolloutPath: current.file });
  assert.deepEqual(Object.keys(selected.threads).sort(), [fork, own].sort());
  const packed = buildCheckpoint({ agent: "codex", nativeId: fork, version: "0.160.1", createdAt: "2026-11-06T00:00:00Z", root: w.root, ...selected });
  const restored = require("../src/main/continue-on-mac").checkpointFiles(packed.archive, "codex");
  assert.deepEqual(Object.keys(restored.threads).sort(), [fork, own].sort());
  assert.equal(restored.files.some(file => file.path === oldChild.relative), false);
  fs.unlinkSync(currentChild.file);
  assert.throws(() => codexSessionFiles(w.root, fork, { rolloutPath: current.file }), { code: "required_action" });
  assert.throws(() => codexSessionFiles(w.root, fork, { rolloutPath: current.file, rolloutPaths: { [fork]: current.file, [inherited]: oldChild.file } }), { code: "required_action" });
});

function seededRollout(seed, headerChars, bodyChars) {
  let state = seed >>> 0;
  const next = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0);
  const words = "the agent read file wrote patch ran tests message tool call result error ok assistant user codex session".split(" ");
  const line = () => JSON.stringify({ type: "response_item", payload: { t: Array.from({ length: 40 }, () => words[next() % words.length]).join(" "), k: next().toString(16) + next().toString(16) } });
  const text = (n, sep) => { const parts = []; let size = 0; while (size < n) { const l = line(); parts.push(l); size += l.length + 1; } return parts.join(sep); };
  const head = JSON.stringify({ type: "session_meta", ordinal: 0, payload: { id: "019a0000-0000-7000-8000-00000000c10e", instructions: text(headerChars, " ") } });
  return zlib.zstdCompressSync(Buffer.from(head + "\n" + text(bodyChars, "\n") + "\n"));
}

test("a compressed header answers even when the decoder is still busy as reading stops", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "codex-busy-decoder-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, "rollout-busy.jsonl.zst");
  fs.writeFileSync(file, seededRollout(1, 20_000, 450_000));
  let timer;
  const answered = await Promise.race([codexHeader(file).then(header => header.payload.id), new Promise(resolve => { timer = setTimeout(() => resolve("still waiting"), 5_000); })]);
  clearTimeout(timer);
  assert.equal(answered, "019a0000-0000-7000-8000-00000000c10e");
});

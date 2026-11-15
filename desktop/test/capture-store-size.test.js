"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { CaptureStore } = require("../src/main/capture-store");
const { FileActivity } = require("../src/main/file-activity");

const FILES = 20_000;
const STALL_MS = 100;

function crowdedStore(root) {
  const manifests = path.join(root, "manifests");
  const blobs = path.join(root, "blobs", "ab");
  fs.mkdirSync(manifests, { recursive: true });
  fs.mkdirSync(blobs, { recursive: true });
  const body = Buffer.alloc(10, 1);
  for (let index = 0; index < FILES; index += 1) fs.writeFileSync(path.join(index % 2 ? manifests : blobs, `${index}.json`), body);
  return FILES * body.length;
}

async function longestStall(work) {
  let longest = 0;
  let last = performance.now();
  const timer = setInterval(() => {
    const now = performance.now();
    longest = Math.max(longest, now - last);
    last = now;
  }, 1);
  try {
    const result = await work();
    return { result, longest };
  } finally { clearInterval(timer); }
}

test("counting a crowded capture store never holds up the process", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "capture-store-size-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const expected = crowdedStore(root);
  const store = new CaptureStore(root);
  const started = performance.now();
  const counting = store.bytes();
  const held = performance.now() - started;
  assert.ok(held < 10, `bytes() held the process ${held.toFixed(0)} ms before answering`);
  const { result, longest } = await longestStall(() => Promise.all([counting, store.bytes()]));
  assert.deepEqual(result, [expected, expected]);
  assert.ok(longest < STALL_MS, `the event loop stalled ${longest.toFixed(0)} ms`);
  await store.commit(path.join(root, "manifests", "new.json"), { size: 0, sha256: "", extents: [] }, []);
  assert.ok((await store.bytes()) > expected);
});

test("a change made while the store is being counted is kept in its total", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "capture-store-drift-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, "manifests"), { recursive: true });
  fs.writeFileSync(path.join(root, "manifests", "old.json"), Buffer.alloc(100));
  const store = new CaptureStore(root);
  const counting = store.bytes();
  store.release(path.join(root, "manifests", "old.json"));
  assert.equal(await counting, 0);
});

test("a saved file is staged without stalling while a crowded store is counted", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "file-activity-crowded-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const home = path.join(root, "home");
  const stateDirectory = path.join(root, "state");
  fs.mkdirSync(home, { recursive: true });
  const records = [];
  const activity = new FileActivity({ home, stateDirectory, owner: () => "owner", record: (event) => { records.push(event); return true; },
    uploader: () => ({ enqueue: () => "job", release: () => {} }) });
  crowdedStore(path.join(activity.ownerDirectory("owner"), "store"));
  const file = path.join(home, "notes.txt");
  fs.writeFileSync(file, "hello");
  const { longest } = await longestStall(() => activity.saved(file, "owner"));
  assert.ok(longest < STALL_MS, `the event loop stalled ${longest.toFixed(0)} ms`);
  assert.equal(records.length, 1);
  assert.match(records[0].file.sha256, /^[0-9a-f]{64}$/);
});

function seed(root, files, size) {
  for (let i = 0; i < files; i++) {
    const folder = path.join(root, "blobs", String(i % 16).padStart(2, "0"));
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, `${i}.raw`), Buffer.alloc(size));
  }
  fs.mkdirSync(path.join(root, "manifests"), { recursive: true });
  fs.writeFileSync(path.join(root, "manifests", "one.json"), "{}");
}

test("the first size count yields to the event loop and counts every blob and manifest", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "capture-size-"));
  try {
    seed(root, 2000, 10);
    const store = CaptureStore.at(root);
    let ticks = 0;
    const timer = setInterval(() => { ticks++; }, 0);
    const counting = store.bytes();
    assert.ok(counting instanceof Promise, "bytes() answers with a promise instead of walking synchronously");
    const total = await counting;
    clearInterval(timer);
    assert.equal(total, 2000 * 10 + 2);
    assert.ok(ticks > 0, "timers ran while the store was being counted");
    assert.equal(await store.bytes(), total, "the count is kept, not repeated");
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("callers that ask while the first count runs share it", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "capture-size-"));
  try {
    seed(root, 50, 4);
    const store = CaptureStore.at(root);
    const [a, b] = await Promise.all([store.bytes(), store.bytes()]);
    assert.equal(a, 50 * 4 + 2);
    assert.equal(b, a);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { HistoryStore } = require("../src/main/history-store");
const { FileActivity } = require("../src/main/file-activity");

function storeWith(t, { summaries = 0, segments = 0 } = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "history-scale-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const memories = path.join(directory, "memories");
  fs.mkdirSync(memories, { recursive: true });
  const base = 1_794_000_000_000;
  for (let index = 0; index < summaries; index += 1) {
    const at = base + index * 600_000;
    const id = `${at}-${index % 7 ? "10min" : "6h"}`;
    fs.writeFileSync(path.join(memories, `${id}.json`), JSON.stringify({ id, startedAt: new Date(at).toISOString(), endedAt: new Date(at + 600_000).toISOString(), apps: [] }));
  }
  for (let index = 0; index < segments; index += 1) {
    const folder = path.join(directory, "segments", String(base + index * 600_000));
    fs.mkdirSync(folder, { recursive: true });
    if (index % 5) fs.writeFileSync(path.join(folder, "metadata.json"), JSON.stringify({ id: path.basename(folder), startedAt: new Date(base).toISOString(), bytes: 0 }));
  }
  return new HistoryStore(directory);
}

function countingReads(t) {
  const original = fs.readFileSync;
  let reads = 0;
  fs.readFileSync = function (...args) { reads += 1; return original.apply(this, args); };
  t.after(() => { fs.readFileSync = original; });
  return () => reads;
}

test("the newest summaries are read without reading every summary on this Mac", (t) => {
  const store = storeWith(t, { summaries: 700 });
  const everything = store.summaries({ limit: 200, q: "id" });
  const reads = countingReads(t);
  const newest = store.summaries({ limit: 5 });
  assert.ok(reads() < 20, `read ${reads()} files for 5 summaries`);
  assert.deepEqual(newest.map((row) => row.id), everything.slice(0, 5).map((row) => row.id));
  const page = store.summaries({ limit: 3, before: newest[4].id });
  assert.deepEqual(page.map((row) => row.id), everything.slice(5, 8).map((row) => row.id));
});

test("the segment count matches the segments listed, without reading their metadata", (t) => {
  const store = storeWith(t, { segments: 40 });
  const listed = store.segments().length;
  const reads = countingReads(t);
  assert.equal(store.segmentCount(), listed);
  assert.equal(reads(), 0);
});

test("a change in the home folder does not consult Computer History until its version is saved", (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "file-activity-notice-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  let asked = 0;
  const activity = new FileActivity({ home, stateDirectory: path.join(home, ".state"), record: () => true, owner: () => "owner", active: () => { asked += 1; return true; }, debounceMs: 60_000 });
  t.after(() => activity.stop());
  for (let index = 0; index < 1_000; index += 1) activity.notice("project/notes.txt");
  assert.equal(asked, 0);
});

test("sealed segments' metadata is read once, the open segment's every time, and a clear is never served stale", (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "history-sealed-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const now = 1_794_000_000_000;
  const segment = (start, events = []) => {
    const folder = path.join(directory, "segments", String(start));
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, "events.jsonl"), events.map((event) => JSON.stringify(event)).join("\n") + (events.length ? "\n" : ""));
    fs.writeFileSync(path.join(folder, "metadata.json"), JSON.stringify({ id: String(start), startedAt: new Date(start).toISOString(), endedAt: new Date(start + 600_000).toISOString(), eventCount: events.length, bytes: 1 }));
    return path.join(folder, "metadata.json");
  };
  const at = (start, app) => ({ kind: "app.focused", timestamp: new Date(start + 1_000).toISOString(), app: { bundleIdentifier: app } });
  const sealedStart = now - 1_800_000;
  segment(sealedStart, [at(sealedStart, "com.a"), at(sealedStart, "com.b")]);
  segment(now - 1_200_000);
  const open = segment(now - 60_000);
  const store = new HistoryStore(directory, { now: () => now });
  assert.equal(store.segments().length, 3);
  fs.writeFileSync(open, JSON.stringify({ ...JSON.parse(fs.readFileSync(open, "utf8")), bytes: 99 }));
  const reads = countingReads(t);
  const again = store.segments();
  assert.equal(reads(), 1, "only the open segment is read again");
  assert.equal(again.at(-1).bytes, 99);
  store.clear({ since: 0, app: "com.a" });
  const cleared = store.segments().find((row) => row.id === String(sealedStart));
  assert.equal(cleared.cleared, true);
  assert.equal(cleared.eventCount, 1);
});

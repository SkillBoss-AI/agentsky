"use strict";

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { spawn } = require("node:child_process");
const { CaptureStore } = require("./capture-store");
const { guardedGit } = require("./guarded-git");

const CHUNK_BYTES = 4 * 1024 * 1024;
const RETRY_MS = 30_000;
const MAX_RETRY_MS = 30 * 60_000;
const SOURCES = new Set(["computer-history", "screenshots", "files", "git", "computer-use", "meetings", "wechat"]);
const PERMANENT = new Set([400, 413, 422]);
const CONCURRENCY = 4;

const jobId = (source, day, segment) => crypto.createHash("sha256").update(`${source}\0${day}\0${segment}`).digest("hex").slice(0, 40);

/** The local calendar day of `at`, which names the folder a segment lands in. */
const localDay = (at) => { const date = new Date(at); return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`; };

function privateDirectory(directory) {
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
}

function writeJson(file, value) {
  privateDirectory(path.dirname(file));
  const temporary = `${file}.${crypto.randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temporary, JSON.stringify(value), { flag: "wx", mode: 0o600 });
    fs.renameSync(temporary, file);
  } finally { fs.rmSync(temporary, { force: true }); }
}

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return null; }
}

function sourceVersion(stat) {
  return Object.fromEntries(["dev", "ino", "size", "mtimeMs", "ctimeMs"].map(key => [key, stat[key]]));
}

function assertVersion(entry) {
  if (!entry.sourceVersion) return;
  const actual = sourceVersion(fs.fstatSync(entry.fd));
  if (Object.keys(entry.sourceVersion).some(key => actual[key] !== entry.sourceVersion[key])) {
    throw Object.assign(new Error(`Capture gap: the deferred source version changed: ${entry.path}`),
      { captureGap: { reason: "source_changed", path: entry.file, expected: entry.sourceVersion, actual } });
  }
}

const OPEN_WAIT_MS = 10_000;
let stuckOpen = null;
let openQueue = Promise.resolve();

function waitingForAccess(file) {
  return Object.assign(new Error(`${path.basename(file)} is waiting for macOS to allow access; the upload is tried again later.`), { code: "source_waiting" });
}

function openReadOnly(file, waitMs = OPEN_WAIT_MS) {
  if (stuckOpen) return Promise.reject(waitingForAccess(stuckOpen));
  const opened = openQueue.then(() => new Promise((resolve, reject) => {
    if (stuckOpen) { reject(waitingForAccess(stuckOpen)); return; }
    let late = false;
    const timer = setTimeout(() => { late = true; stuckOpen = file; reject(waitingForAccess(file)); }, waitMs);
    fs.open(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW, (error, fd) => {
      clearTimeout(timer);
      if (!late) { if (error) reject(error); else resolve(fd); return; }
      if (!error) fs.close(fd, () => {});
      if (stuckOpen === file) stuckOpen = null;
    });
  }));
  openQueue = opened.catch(() => {});
  return opened;
}

async function* sourceBytes(entry) {
  if (entry.stored) {
    yield* CaptureStore.of(entry.snapshot).stream(entry.snapshot);
    return;
  }
  if (!entry.git) {
    let offset = 0;
    for (;;) {
      assertVersion(entry);
      const bytes = Buffer.allocUnsafe(64 * 1024);
      const count = await new Promise((resolve, reject) => fs.read(entry.fd, bytes, 0, bytes.length, offset, (error, read) => error ? reject(error) : resolve(read)));
      if (!count) break;
      offset += count;
      yield bytes.subarray(0, count);
    }
    return;
  }
  yield* gitPatch(entry.git);
}

/** The bytes of `git show --stat --patch` for one fixed commit, which is what a captured commit uploads as `show.patch`. */
async function* gitPatch(git) {
  if (!path.isAbsolute(git.repo) || !/^[a-f0-9]{40,64}$/.test(git.sha)) throw new Error("Invalid captured git source");
  const child = spawn("git", await guardedGit(["--no-replace-objects", "-C", git.repo, "show", "--no-ext-diff", "--no-textconv", "--stat", "--patch", "--no-color", "--format=fuller", git.sha]), { stdio: ["ignore", "pipe", "ignore"] });
  const exited = new Promise(resolve => { child.once("error", error => resolve(error)); child.once("close", code => resolve(code)); });
  try {
    for await (const bytes of child.stdout) yield bytes;
    const result = await exited;
    if (result !== 0) throw result instanceof Error ? result : new Error(`Captured git source unavailable (${result})`);
  } finally { if (child.exitCode === null) child.kill(); }
}

async function measure(entry) {
  const hash = crypto.createHash("sha256");
  let size = 0;
  for await (const bytes of sourceBytes(entry)) { size += bytes.length; hash.update(bytes); }
  assertVersion(entry);
  return { size, sha256: hash.digest("hex") };
}

async function* chunks(entry, size) {
  let buffer = Buffer.allocUnsafe(size);
  let filled = 0;
  for await (const bytes of sourceBytes(entry)) {
    let offset = 0;
    while (offset < bytes.length) {
      const count = Math.min(size - filled, bytes.length - offset);
      bytes.copy(buffer, filled, offset, offset + count);
      filled += count; offset += count;
      if (filled === size) { yield buffer; buffer = Buffer.allocUnsafe(size); filled = 0; }
    }
  }
  if (filled) yield buffer.subarray(0, filled);
}

/**
 * A durable outbox that copies what this Mac captures into the person's private cloud timeline. Each segment is a set
 * of files sent in 4 MiB chunks with their sha256, then sealed with a receipt the server checks against what it holds.
 * Jobs survive restarts and are retried until they land; a file is deleted locally only when its owner asked for that
 * and the receipt was accepted, so nothing leaves this Mac's disk before the cloud has it.
 */
class TimelineUploader {
  constructor({ directory, api, deviceId = null, enabled = () => true, paused = () => false, now = Date.now, chunkBytes = CHUNK_BYTES, concurrency = CONCURRENCY, onUploaded = () => {}, openWaitMs = OPEN_WAIT_MS }) {
    Object.assign(this, { directory, api, deviceId, enabled, paused, now, chunkBytes, concurrency, onUploaded, openWaitMs });
    this.running = null;
    this.timer = null;
    this.failures = 0;
    this.preparing = new Set();
    this.statusCache = { pending: 0, uploaded: 0, rejected: 0, retrying: false, loading: true };
    this.statusRefresh = null;
    this.statusAt = 0;
  }

  folder(name) { return path.join(this.directory, name); }

  remoteSegment(segment) {
    if (!this.deviceId) return segment;
    const device = crypto.createHash("sha256").update(this.deviceId).digest("hex").slice(0, 24);
    const local = segment.length <= 126 ? segment : `${segment.slice(0, 93)}.${crypto.createHash("sha256").update(segment).digest("hex").slice(0, 32)}`;
    return `device-${device}.${local}`;
  }

  /**
   * Queues one segment. Queuing a segment again replaces its pending upload and its earlier receipt, so a changed segment
   * is sent again whole. While the person's timeline is paused, what other features capture stays on this Mac and is never
   * queued; a computer-history segment was recorded before the pause, and waits in the queue for the resume.
   */
  enqueue({ source, day, segment, files, evictLocal = false, replace = false, deferStart = false }) {
    if (!SOURCES.has(source) || !/^\d{4}-\d{2}-\d{2}$/.test(day) || !/^[A-Za-z0-9_.:-]{1,160}$/.test(segment)) throw new Error("Invalid timeline segment.");
    if (!Array.isArray(files) || !files.length) throw new Error("A timeline segment needs at least one file.");
    const id = jobId(source, day, segment);
    if (source !== "computer-history" && this.paused()) return id;
    fs.rmSync(path.join(this.folder("done"), `${id}.json`), { force: true });
    const replaced = readJson(path.join(this.folder("pending"), `${id}.json`));
    writeJson(path.join(this.folder("pending"), `${id}.json`), {
      id, revision: crypto.randomUUID(), kind: "upload", source, day, segment, remoteSegment: this.remoteSegment(segment), evictLocal, replace, queuedAt: new Date(this.now()).toISOString(),
      files: files.map((entry) => ({ path: String(entry.path), ...(entry.file ? { file: String(entry.file) } : {}),
        ...(entry.sourceVersion ? { sourceVersion: entry.sourceVersion } : {}), ...(entry.snapshotFile ? { snapshotFile: entry.snapshotFile } : {}), ...(entry.snapshot ? { snapshot: entry.snapshot } : {}), ...(entry.git ? { git: entry.git } : {}), ...(entry.evict ? { evict: true } : {}) })),
    });
    if (replaced) releaseSnapshots(replaced, new Set(files.map(entry => entry.snapshot).filter(Boolean)));
    if (deferStart) this.preparing.add(id);
    else this.kick();
    return id;
  }

  release(id) {
    this.preparing.delete(id);
    this.kick();
  }

  /** Drops a queued upload that has not landed, leaving the cloud untouched; a send in flight stops at its next chunk. */
  discard(id) {
    if (typeof id !== "string" || !/^[0-9a-f]{40}$/.test(id)) return;
    const file = path.join(this.folder("pending"), `${id}.json`);
    const job = readJson(file);
    fs.rmSync(file, { force: true });
    if (job) releaseSnapshots(job);
  }

  /** Queues removing a segment (or, without `segment`, a whole day of a source) from the cloud. */
  remove({ source, day, segment = null }) {
    const id = jobId(source, day, segment ?? "*");
    const segments = new Set(segment ? [this.remoteSegment(segment)] : []);
    for (const folder of ["pending", "done"]) {
      const root = this.folder(folder);
      if (!fs.existsSync(root)) continue;
      for (const name of fs.readdirSync(root)) {
        const item = readJson(path.join(root, name));
        if (item?.source === source && item?.day === day && (!segment || item.segment === segment)) {
          if (segment) segments.delete(this.remoteSegment(segment));
          for (const remote of item.kind === "delete" ? item.segments ?? (item.segment ? [item.segment] : []) : [item.remoteSegment ?? item.segment]) {
            if (typeof remote === "string" && remote) segments.add(remote);
          }
          fs.rmSync(path.join(root, name), { force: true });
          if (folder === "pending") releaseSnapshots(item);
        }
      }
    }
    writeJson(path.join(this.folder("pending"), `delete-${id}.json`), { id: `delete-${id}`, kind: "delete", source, day, segment,
      ...(this.deviceId ? { segments: [...segments] } : {}), queuedAt: new Date(this.now()).toISOString() });
    this.kick();
  }

  /** The accepted receipt for a segment, or null while it has not landed. */
  uploaded(source, day, segment) {
    return readJson(path.join(this.folder("done"), `${jobId(source, day, segment)}.json`));
  }

  /** Whether `file` has landed: a sealed receipt lists it with the size and content it still has. A changed file has not. */
  landed(file) {
    const root = this.folder("done");
    if (!fs.existsSync(root)) return false;
    let stat;
    try { stat = fs.statSync(file); } catch { return false; }
    for (const name of fs.readdirSync(root)) {
      if (!name.endsWith(".json")) continue;
      const entry = readJson(path.join(root, name))?.files?.find((row) => row.file === file);
      if (entry && entry.size === stat.size && (entry.mtimeMs === undefined || entry.mtimeMs === stat.mtimeMs)) return true;
    }
    return false;
  }

  pending() {
    const root = this.folder("pending");
    if (!fs.existsSync(root)) return [];
    return fs.readdirSync(root).filter((name) => name.endsWith(".json")).map((name) => readJson(path.join(root, name))).filter(Boolean)
      .sort((a, b) => a.queuedAt.localeCompare(b.queuedAt));
  }

  /** Reads a large restored queue without monopolizing Electron's main thread. */
  async pendingAsync() {
    const root = this.folder("pending");
    const names = await fs.promises.readdir(root).catch(error => { if (error.code === "ENOENT") return []; throw error; });
    const jobs = [];
    for (let index = 0; index < names.length; index += 32) {
      const batch = await Promise.all(names.slice(index, index + 32).filter(name => name.endsWith(".json")).map(async name => {
        try { return JSON.parse(await fs.promises.readFile(path.join(root, name), "utf8")); } catch { return null; }
      }));
      jobs.push(...batch.filter(Boolean));
    }
    return jobs.sort((a, b) => a.queuedAt.localeCompare(b.queuedAt));
  }

  refreshStatus(force = false) {
    if (this.statusRefresh) return this.statusRefresh;
    if (!force && Date.now() - this.statusAt < 5_000) return Promise.resolve();
    this.statusRefresh = (async () => {
      const count = async folder => (await fs.promises.readdir(this.folder(folder)).catch(error => { if (error.code === "ENOENT") return []; throw error; })).filter(name => name.endsWith(".json")).length;
      const [pending, uploaded, rejected] = await Promise.all([this.pendingAsync(), count("done"), count("rejected")]);
      const captureGaps = pending.filter(job => job.captureGap).length;
      this.statusCache = { pending: pending.length, uploaded, rejected, retrying: this.failures > 0 || pending.some(job => job.lastError), ...(captureGaps ? { captureGaps } : {}) };
      this.statusAt = Date.now();
    })().finally(() => { this.statusRefresh = null; });
    return this.statusRefresh;
  }

  status() {
    void this.refreshStatus().catch(() => {});
    return this.statusCache;
  }

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => this.kick(), 60_000);
    this.timer.unref?.();
    this.kick();
  }

  stop() {
    clearInterval(this.timer);
    this.timer = null;
  }

  kick() {
    if (this.running || !this.enabled()) return this.running;
    this.running = this.drain().finally(async () => {
      await this.statusRefresh?.catch(() => {});
      await this.refreshStatus(true).catch(() => {});
      this.running = null;
    });
    return this.running;
  }

  /**
   * Sends every queued job, oldest first, with up to `concurrency` uploads in flight so one large file does not hold back
   * the small ones queued after it; a delete waits for the uploads before it. Resolves when nothing is ready or the
   * platform is unreachable.
   */
  async drain() {
    for (;;) {
      if (!this.enabled()) return;
      const pending = await this.pendingAsync();
      const ready = pending.filter(item => !this.preparing.has(item.id) && (item.kind === "delete" || !this.paused()) && (!item.nextAttemptAt || item.nextAttemptAt <= this.now()));
      if (!ready.length) { if (!pending.length) this.failures = 0; return; }
      const inFlight = new Set();
      for (const job of ready) {
        if (!this.enabled()) break;
        if (job.kind === "delete") { await Promise.all(inFlight); await this.attempt(job); continue; }
        const run = this.attempt(job).finally(() => inFlight.delete(run));
        inFlight.add(run);
        if (inFlight.size >= this.concurrency) await Promise.race(inFlight);
      }
      await Promise.all(inFlight);
    }
  }

  async attempt(job) {
    const file = path.join(this.folder("pending"), `${job.id}.json`);
    if (this.preparing.has(job.id)) return;
    try {
      if (job.kind === "delete") {
        for (const segment of job.segments ?? [job.segment]) {
          await this.api.request("DELETE", `/timeline/segments?${new URLSearchParams({ source: job.source, day: job.day, ...(segment ? { segment } : {}) })}`, undefined, { workspace: null });
        }
        fs.rmSync(file, { force: true });
      } else await this.send(job, file);
      this.failures = 0;
    } catch (error) {
      const current = readJson(file);
      if (!current || (current.revision ?? current.queuedAt) !== (job.revision ?? job.queuedAt)) return;
      if (PERMANENT.has(error?.status)) {
        writeJson(file, { ...current, lastError: String(error?.message ?? error), failedAt: new Date(this.now()).toISOString() });
        privateDirectory(this.folder("rejected"));
        fs.renameSync(file, path.join(this.folder("rejected"), `${job.id}.json`));
        return;
      }
      this.failures += 1;
      const attempts = (current.attempts ?? 0) + 1;
      writeJson(file, { ...current, ...(error?.status === 409 ? { progress: {} } : {}), ...(error.captureGap ? { captureGap: error.captureGap } : {}), attempts,
        lastError: String(error?.message ?? error), failedAt: new Date(this.now()).toISOString(),
        nextAttemptAt: this.now() + Math.min(MAX_RETRY_MS, RETRY_MS * 2 ** (attempts - 1)) });
    }
  }

  async send(job, jobFile) {
    const files = [];
    const opened = [];
    try {
      for (const value of job.files) {
        const entry = { ...value };
        const manifest = entry.snapshot ? CaptureStore.of(entry.snapshot).manifest(entry.snapshot) : null;
        if (manifest) {
          delete entry.sourceVersion;
          entry.stored = true;
          files.push({ ...entry, size: manifest.size, sha256: manifest.sha256, parts: Math.max(1, Math.ceil(manifest.size / this.chunkBytes)) });
          continue;
        }
        if (entry.snapshotFile && fs.existsSync(entry.snapshotFile)) {
          entry.file = entry.snapshotFile;
          delete entry.sourceVersion;
          entry.evict = true;
        }
        if (!entry.git) {
          try { entry.fd = await openReadOnly(entry.file, this.openWaitMs); }
          catch (error) {
            if (error.code !== "source_waiting" && (entry.sourceVersion || error.code === "ENOENT")) error.captureGap = { reason: "source_unavailable", path: entry.file, ...(entry.sourceVersion ? { expected: entry.sourceVersion } : {}) };
            throw error;
          }
          opened.push(entry.fd);
          const stat = fs.fstatSync(entry.fd);
          if (!stat.isFile()) throw new Error("Timeline source is not a regular file");
          assertVersion(entry);
          entry.before = sourceVersion(stat);
        }
        const measured = await measure(entry);
        files.push({ ...entry, ...measured, mtimeMs: entry.before?.mtimeMs, parts: Math.max(1, Math.ceil(measured.size / this.chunkBytes)) });
      }
      const location = { source: job.source, day: job.day, segment: job.remoteSegment ?? job.segment };
      const ours = () => {
        const current = readJson(jobFile);
        return current && (current.revision ?? current.queuedAt) === (job.revision ?? job.queuedAt);
      };
      if (!ours()) return;
      const progress = readJson(jobFile)?.progress ?? {};
      for (const entry of files) {
        const key = `${entry.path}:${entry.sha256}`;
        let part = 0;
        for await (const bytes of chunks(entry, this.chunkBytes)) {
          if (!ours() || !this.enabled()) return;
          assertVersion(entry);
          if (part >= (progress[key] ?? 0)) {
            const sha256 = crypto.createHash("sha256").update(bytes).digest("hex");
            await this.api.request("POST", "/timeline/segments", { ...location, path: entry.path, part, parts: entry.parts, sha256, dataB64: bytes.toString("base64") }, { workspace: null });
            progress[key] = part + 1;
            if (ours()) writeJson(jobFile, { ...job, progress });
          }
          part += 1;
        }
        if (entry.size === 0) {
          if (!ours() || !this.enabled()) return;
          await this.api.request("POST", "/timeline/segments", { ...location, path: entry.path, part: 0, parts: 1,
            sha256: crypto.createHash("sha256").digest("hex"), dataB64: "" }, { workspace: null });
        }
      }
      for (const entry of files) {
        if (entry.stored) continue;
        assertVersion(entry);
        if (entry.before && Object.entries(entry.before).some(([key, value]) => fs.fstatSync(entry.fd)[key] !== value)) throw new Error("Timeline source changed during upload");
        const after = await measure(entry);
        if (after.sha256 !== entry.sha256 || after.size !== entry.size) throw new Error("Timeline source changed during upload");
      }
      if (!ours() || !this.enabled()) return;
      const receipt = await this.api.request("POST", "/timeline/segments/complete", { ...location, replace: job.replace === true,
        files: files.map(({ path: name, size, sha256, parts }) => ({ path: name, size, sha256, parts })) }, { workspace: null });
      const done = { ...location, segment: job.segment, remoteSegment: job.remoteSegment ?? job.segment,
        files: files.map(({ path: name, file, git, stored, size, sha256, mtimeMs }) => ({ path: name, ...(file && !stored ? { file } : git ? { git } : {}), size, sha256, mtimeMs })),
        key: receipt?.key ?? null, uploadedAt: new Date(this.now()).toISOString() };
      if (!ours()) return;
      writeJson(path.join(this.folder("done"), `${job.id}.json`), done);
      fs.rmSync(jobFile, { force: true });
      releaseSnapshots({ files: files.filter(entry => entry.stored) });
      for (const entry of files) if (!entry.stored && entry.file && !entry.sourceVersion && (job.evictLocal || entry.evict)) {
        try {
          const current = fs.statSync(entry.file);
          if (current.size === entry.size && current.mtimeMs === entry.mtimeMs) fs.rmSync(entry.file, { force: true });
        } catch {}
      }
      this.onUploaded(done);
    } finally { for (const fd of opened) fs.closeSync(fd); }
  }

}

function releaseSnapshots(job, keep = new Set()) {
  for (const entry of job.files ?? []) {
    if (typeof entry.snapshot === "string" && !keep.has(entry.snapshot)) CaptureStore.of(entry.snapshot).release(entry.snapshot);
  }
}

/** One private installation identity, independent of accounts and connection registrations. */
function timelineDeviceId(directory) {
  const file = path.join(directory, "timeline-device.json");
  const existing = readJson(file)?.id;
  if (typeof existing === "string" && existing) return existing;
  const id = crypto.randomUUID();
  writeJson(file, { id });
  return id;
}

module.exports = { TimelineUploader, timelineDeviceId, localDay, gitPatch, CHUNK_BYTES };

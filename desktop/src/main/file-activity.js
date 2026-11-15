"use strict";

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { execFile } = require("node:child_process");
const { localDay, gitPatch } = require("./timeline-upload");
const { CaptureStore } = require("./capture-store");
const { guardedGit } = require("./guarded-git");
const BRAND = require("../../brand");

const SKIP_DIRECTORIES = new Set([
  "node_modules", ".cache", "Caches", ".npm", ".pnpm-store", ".yarn", ".venv", "venv", "__pycache__", ".mypy_cache", ".pytest_cache",
  ".next", ".turbo", ".parcel-cache", "dist", "build", "out", "target", ".gradle", "DerivedData", ".build", "Pods", ".Trash", ".Spotlight-V100",
  ".fseventsd", ".DocumentRevisions-V100", ".TemporaryItems", ".terraform", ".nms",
]);
const SKIP_TOP = new Set(["Library", ".Trash"]);
const CREDENTIAL_DIRECTORIES = new Set([".ssh", ".gnupg", ".aws", ".kube", ".azure", ".password-store", "gcloud", ".1password", "keychains"]);
const CREDENTIAL_FILES = /^(\.netrc|\.npmrc|\.pypirc|\.git-credentials|\.env(\..*)?|credentials(\.json)?|.*\.(pem|key|p12|pfx|keychain-db|kdbx))$/i;
const TOOL_STATE = /^(?:\.codex\/(?:thread_history_\d+\.sqlite|logs_\d+\.sqlite)(?:-(?:wal|shm|journal))?$|\.codex\/(?:log|tmp)\/|\.agents\/state\/|\.claude\/debug\/|\.hermes\/logs\/|\.cursor\/logs\/)/;
const SCRATCH_FILES = /(^\.DS_Store$|^\.~lock|\.(tmp|swp|swx|crdownload|part|download|lock)$|~$|^#.*#$)/i;
const REFLOG = /(^|\/)\.git\/(worktrees\/[^/]+\/)?logs\/HEAD$/;
const COMMIT = /^commit( \((amend|initial|merge)\))?: ?/;
const FILES_APP = { name: "Files", bundleIdentifier: BRAND.fileActivityId };
const MAX_FILE_BYTES = 256 * 1024 * 1024;
const STAGE_BUDGET_BYTES = 2 * 1024 * 1024 * 1024;

/**
 * The relative path's verdict: "reflog" for a repository's HEAD reflog, "skip" for caches, build output, package trees,
 * credential stores, scratch files, git internals, known tool-internal stores, otherwise "file".
 */
function classify(relative) {
  if (REFLOG.test(relative)) return "reflog";
  const parts = relative.split("/");
  if (SKIP_TOP.has(parts[0]) || TOOL_STATE.test(relative)) return "skip";
  const name = parts.at(-1);
  if (!name || SCRATCH_FILES.test(name) || CREDENTIAL_FILES.test(name)) return "skip";
  const folders = parts.slice(0, -1);
  for (const part of folders) {
    if (part === ".git" || SKIP_DIRECTORIES.has(part) || CREDENTIAL_DIRECTORIES.has(part)) return "skip";
  }
  return "file";
}

/** One reflog line as `{ sha, message, at }` when it records a commit (new, amended, initial or merge), else null. */
function parseReflog(line) {
  const tab = line.indexOf("\t");
  if (tab < 0) return null;
  const head = line.slice(0, tab).split(" ");
  const message = line.slice(tab + 1);
  if (!COMMIT.test(message) || !/^[0-9a-f]{40,64}$/.test(head[1] ?? "")) return null;
  const seconds = Number(head.at(-2));
  return { sha: head[1], message: message.replace(COMMIT, ""), kind: message.match(COMMIT)[2] ?? "commit", at: Number.isFinite(seconds) ? seconds * 1000 : null };
}

const safeName = (name) => name.replace(/[\x00-\x1f\x7f\\/]/g, "_").slice(-200) || "file";

/**
 * Records file versions and git commits in the existing durable timeline outbox. Each version small enough is staged in the
 * owner's content-addressed capture store, as is the patch of a commit no remote holds yet; when staging cannot preserve a
 * version, its original source and identity remain pending for streaming or an explicit gap.
 */
class FileActivity {
  constructor({ home, stateDirectory, exclude = [], record, active = () => true, owner = () => "default", uploader = () => null, watch = fs.watch, debounceMs = 2000, now = Date.now, maxFileBytes = MAX_FILE_BYTES, stageBudgetBytes = STAGE_BUDGET_BYTES }) {
    Object.assign(this, { home: path.resolve(home), stateDirectory, exclude: exclude.map((entry) => path.resolve(entry)), record, active, owner, uploader, watch, debounceMs, now, maxFileBytes, stageBudgetBytes });
    this.watcher = null;
    this.timers = new Map();
    this.latest = new Map();
    this.heads = new Map();
    this.offsets = null;
    this.work = Promise.resolve();
    this.admissions = new Map();
    this.admissionTimer = null;
  }

  start() {
    if (this.watcher) return;
    fs.mkdirSync(path.join(this.stateDirectory, "stage"), { recursive: true, mode: 0o700 });
    this.watcher = this.watch(this.home, { recursive: true, persistent: false }, (_type, name) => { if (name) this.notice(String(name)); });
    this.watcher.on?.("error", () => this.stop());
  }

  stop() {
    this.watcher?.close();
    this.watcher = null;
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
    clearTimeout(this.admissionTimer);
    this.admissionTimer = null;
  }

  notice(relative) {
    const owner = this.owner();
    const full = path.join(this.home, relative);
    if (!owner || this.exclude.some((entry) => full === entry || full.startsWith(`${entry}${path.sep}`))) return;
    const verdict = classify(relative.split(path.sep).join("/"));
    if (verdict === "skip") return;
    clearTimeout(this.timers.get(full));
    const timer = setTimeout(() => {
      this.timers.delete(full);
      this.work = this.work.then(() => (verdict === "reflog" ? this.reflog(full, owner) : this.saved(full, owner))).catch(() => {});
    }, this.debounceMs);
    timer.unref?.();
    this.timers.set(full, timer);
  }

  /** Resolves when every change noticed so far has been recorded. */
  async flush() {
    while (this.timers.size) await new Promise((resolve) => setTimeout(resolve, this.debounceMs + 5));
    await this.work;
  }

  ownerDirectory(owner) { return path.join(this.stateDirectory, "owners", crypto.createHash("sha256").update(owner).digest("hex")); }

  current(owner) { return Boolean(owner && this.owner() === owner && this.active()); }

  store(owner) { return CaptureStore.at(path.join(this.ownerDirectory(owner), "store")); }

  async legacyStageBytes(owner) {
    const root = path.join(this.ownerDirectory(owner), "stage");
    let names;
    try { names = await fs.promises.readdir(root); } catch { return 0; }
    let total = 0;
    for (const name of names) try { total += (await fs.promises.stat(path.join(root, name))).size; } catch {}
    return total;
  }

  async stageBytes(owner) { return (await this.store(owner).bytes()) + (await this.legacyStageBytes(owner)); }

  retryAdmissions() {
    clearTimeout(this.admissionTimer);
    this.admissionTimer = null;
    for (const [key, entry] of this.admissions) {
      if (!this.current(entry.owner)) continue;
      try { entry.uploader.enqueue({ ...entry.job, deferStart: false }); this.admissions.delete(key); } catch {}
    }
    if (this.admissions.size) {
      this.admissionTimer = setTimeout(() => this.retryAdmissions(), 5000);
      this.admissionTimer.unref?.();
    }
  }

  async saved(full, owner = this.owner()) {
    if (!this.current(owner)) return;
    let source;
    try { source = await fs.promises.open(full, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW); } catch { return; }
    let uploader = null;
    let queued = null;
    let admission = null;
    try {
      const stat = await source.stat();
      if (!stat.isFile()) return;
      const sourceVersion = Object.fromEntries(["dev", "ino", "size", "mtimeMs", "ctimeMs"].map(key => [key, stat[key]]));
      const identity = `${owner}\0${full}`;
      const version = JSON.stringify(sourceVersion);
      if (this.latest.get(identity) === version || !this.current(owner)) return;
      uploader = this.uploader();
      const store = this.store(owner);
      const snapshot = store.manifestFile();
      const head = this.heads.get(identity);
      const base = head && head.size <= stat.size ? head : null;
      const canStage = stat.size <= this.maxFileBytes && await this.stageBytes(owner) + stat.size - (base?.size ?? 0) <= this.stageBudgetBytes;
      const entry = { path: safeName(path.basename(full)), file: full, sourceVersion, ...(canStage ? { snapshot } : {}) };
      const segment = `version-${crypto.createHash("sha256").update(identity + version).digest("hex")}`;
      if (!uploader) {
        this.record({ kind: "file.saved", app: FILES_APP, window: { title: path.basename(full), document: full }, file: { path: full, size: stat.size, capture: "gap", reason: "uploader_unavailable" } });
        return;
      }
      admission = { source: "files", day: localDay(this.now()), segment, files: [entry], deferStart: true };
      queued = uploader.enqueue(admission);
      let sha256;
      let reason = "staging_pressure";
      if (canStage) {
        try {
          const manifest = await store.capture(snapshot, { size: stat.size, base, maxBytes: this.stageBudgetBytes - (await this.legacyStageBytes(owner)),
            readAt: async (buffer, offset, length, position) => (await source.read(buffer, offset, length, position)).bytesRead });
          const after = await source.stat();
          if (Object.entries(sourceVersion).some(([key, value]) => after[key] !== value)) {
            store.release(snapshot);
            throw new Error("source_changed");
          }
          sha256 = manifest.sha256;
          this.heads.set(identity, manifest);
          if (this.heads.size > 50_000) this.heads.delete(this.heads.keys().next().value);
        } catch (error) {
          reason = error.code === "ENOSPC" ? "disk_full" : error.stagingPressure ? "staging_pressure" : "snapshot_unavailable";
        }
      }
      if (this.current(owner)) this.record({ kind: "file.saved", app: FILES_APP, window: { title: path.basename(full), document: full },
        file: { path: full, size: stat.size, ...(sha256 ? { sha256 } : { capture: "pending", reason }) } });
      this.latest.set(identity, version);
      if (this.latest.size > 50_000) this.latest.delete(this.latest.keys().next().value);
    } catch (error) {
      if (!queued && admission) {
        this.admissions.set(admission.segment, { job: admission, owner, uploader });
        this.retryAdmissions();
        if (this.current(owner)) {
          try { this.record({ kind: "file.saved", app: FILES_APP, window: { title: path.basename(full), document: full },
            file: { path: full, size: admission.files[0].sourceVersion.size, sourceVersion: admission.files[0].sourceVersion, capture: "gap", reason: "queue_unavailable" } }); }
          catch { console.warn("File capture metadata could not be persisted; its source must be recovered after disk space returns."); }
        }
      }
      throw error;
    } finally {
      await source.close();
      if (queued) { if (uploader.release) uploader.release(queued); else uploader.kick?.(); }
    }
  }

  offsetsFile(owner) { return path.join(this.ownerDirectory(owner), "reflogs.json"); }

  async reflog(file, owner = this.owner()) {
    if (!this.current(owner)) return;
    let offsets;
    try { offsets = JSON.parse(fs.readFileSync(this.offsetsFile(owner), "utf8")); } catch { offsets = {}; }
    let size;
    try { size = fs.statSync(file).size; } catch { return; }
    const known = offsets[file] === undefined || offsets[file] > size ? 0 : offsets[file];
    const handle = fs.openSync(file, "r");
    const buffer = Buffer.alloc(size - known);
    try { fs.readSync(handle, buffer, 0, buffer.length, known); } finally { fs.closeSync(handle); }
    const gitDirectory = path.dirname(path.dirname(file));
    const repo = this.repository(gitDirectory);
    const branch = this.branch(gitDirectory);
    const commits = buffer.toString("utf8").split("\n").filter(Boolean).map(parseReflog).filter(Boolean);
    const unpushed = commits.length ? await this.unpushed(repo, commits.map((commit) => commit.sha)) : new Set();
    for (const commit of commits) {
      if (!this.current(owner)) return;
      const recorded = this.record({ kind: "git.commit", app: FILES_APP, window: { title: path.basename(repo), document: repo }, git: { repo, sha: commit.sha, message: commit.message.slice(0, 4000), kind: commit.kind, branch } });
      const uploader = recorded ? this.uploader() : null;
      if (!uploader) continue;
      const job = { source: "git", day: localDay(commit.at ?? this.now()), segment: commit.sha, files: [{ path: "show.patch", git: { repo, sha: commit.sha } }] };
      if (!unpushed.has(commit.sha) || await this.stageBytes(owner) >= this.stageBudgetBytes) { uploader.enqueue(job); continue; }
      const store = this.store(owner);
      const snapshot = store.manifestFile();
      job.files[0].snapshot = snapshot;
      const id = uploader.enqueue({ ...job, deferStart: true });
      try { await store.captureStream(snapshot, gitPatch({ repo, sha: commit.sha }), { limit: this.maxFileBytes, maxBytes: this.stageBudgetBytes - (await this.legacyStageBytes(owner)) }); }
      catch { store.release(snapshot); }
      finally { if (uploader.release) uploader.release(id); else uploader.kick?.(); }
    }
    offsets[file] = size;
    fs.mkdirSync(path.dirname(this.offsetsFile(owner)), { recursive: true, mode: 0o700 });
    fs.writeFileSync(this.offsetsFile(owner), JSON.stringify(offsets), { mode: 0o600 });
  }

  async unpushed(repo, shas) {
    const args = await guardedGit(["--no-replace-objects", "-C", repo, "rev-list", "--stdin", "--no-walk=unsorted", "--not", "--remotes"]);
    return new Promise((resolve) => {
      const child = execFile("git", args, { maxBuffer: 16 * 1024 * 1024 },
        (error, stdout) => resolve(new Set(error ? [] : stdout.split("\n").filter(Boolean))));
      child.stdin.end(`${shas.join("\n")}\n`);
    });
  }

  repository(gitDirectory) {
    const pointer = path.join(gitDirectory, "gitdir");
    if (fs.existsSync(pointer)) return path.dirname(fs.readFileSync(pointer, "utf8").trim());
    return path.dirname(gitDirectory);
  }

  branch(gitDirectory) {
    try {
      const head = fs.readFileSync(path.join(gitDirectory, "HEAD"), "utf8").trim();
      return head.startsWith("ref: refs/heads/") ? head.slice(16) : null;
    } catch { return null; }
  }

}

/** Whether a path inside a folder is a credential file or sits in a credential store. */
function isCredentialPath(relative) {
  const parts = String(relative).split("/");
  return CREDENTIAL_FILES.test(parts.at(-1)) || parts.some((part) => CREDENTIAL_DIRECTORIES.has(part));
}

module.exports = { FileActivity, classify, parseReflog, isCredentialPath };

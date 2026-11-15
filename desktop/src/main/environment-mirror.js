"use strict";

/**
 * Keeps the working folder and the native session of every chat this Mac syncs stored in the cloud beside its
 * synced messages, so the chat can continue in the cloud at any time — from the web, a phone or another Mac — with
 * this Mac asleep, out of disk or gone, and resume that exact Claude Code or Codex conversation. Nothing runs in the
 * cloud and nothing is billed: both are only stored.
 *
 * The native session (the files the CLI keeps for the conversation, as the same checkpoint a move to the cloud
 * sends) is stored after every turn whose files changed, so the cloud copy is never older than the last synced
 * message; the platform resumes it only while that holds.
 *
 * It is the folder as it is on disk, tracked and untracked files and `.git`, without credential files such as `.env`
 * and without local databases: a background copy runs without anyone asking, so it never carries them. A transfer the
 * person starts passes `options`; it keeps the credential files and, with `includeLocalServices` and its authority, adds
 * `.agentsky-cloud/` with dumps of the local PostgreSQL databases its `.env` files point at and the servers it had
 * listening (`local-services.js`), so the cloud agent can bring them back. Only
 * folders a package manager rebuilds (`node_modules`, virtualenvs, build caches) stay here, because the cloud
 * sandbox runs Linux and reinstalls them; when the folder still packs past the cloud's 2 GiB limit, `.git` stays
 * here too. The archive goes to the person's own personal files first, where only they can see it, and the
 * platform then keeps it privately on the chat's synced copy; it is restored only into a continuation the person
 * themself starts. A teammate who continues the chat gets the conversation without the folder.
 *
 * A folder is packed after a turn ends, at most every `MIN_INTERVAL_MS` per chat, and only when a file in it
 * changed (path, size or modification time). A turn that ends inside that interval is packed when the interval is
 * over, and a copy that failed is tried again then, so the cloud copy catches up without waiting for another turn. What was last stored is kept in `environment-mirror.json` under
 * the app's data directory (mode 0600). A folder is walked off the main thread's event loop, and one over the
 * file limit is not walked again for background copies until `OVERSIZED_RETRY_MS` has passed.
 */

const fs = require("node:fs");
const { SettingsStore } = require("./settings-store");
const os = require("node:os");
const path = require("node:path");
const { createHash, randomUUID: cryptoId } = require("node:crypto");
const { execFile } = require("node:child_process");
const { buildCheckpointFile, MAX_FILE_CHECKPOINT_BYTES } = require("./continue-in-cloud");
const localServices = require("./local-services");
const { sessionFilesAsync } = require("./local-codex-history");
const { isCredentialPath } = require("./file-activity");
const { assertTransfer } = require("./transfer-authorization");
const { secureFileSnapshot } = require("./local-tools/secure-files");
const { uploadPersonalFile } = require("./personal-file-upload");
const { CARRY_LIMITS } = require("../shared/carry-limits.cjs");

const MIN_INTERVAL_MS = 10 * 60_000;
const OVERSIZED_RETRY_MS = 6 * 60 * 60_000;
const UNCHANGING_FAILURES = new Set(["too_large", "too_many_files", "empty_folder"]);
const SCRATCH_PREFIXES = ["agentsky-environment-", "agentsky-checkpoint-", "agentsky-extras-"];
const STALE_SCRATCH_MS = 60 * 60_000;
const MAX_BYTES = CARRY_LIMITS.workspaceBytes;
// The largest native session the platform resumes.
const MAX_CHECKPOINT_BYTES = MAX_FILE_CHECKPOINT_BYTES;
const MAX_FILES = 200_000;
// Rebuilt by a package manager in the cloud, and built for macOS here.
const REBUILT = new Set(["node_modules", ".venv", "venv", "__pycache__", ".next", ".nuxt", ".turbo", ".cache", ".pnpm-store", ".gradle", ".tox", ".mypy_cache", ".pytest_cache", ".ruff_cache", "DerivedData", ".DS_Store"]);
const TEMPORARY_ROOTS = ["/tmp/", "/private/tmp/", "/var/folders/", "/private/var/folders/"];

function refuse(code, message) {
  return Object.assign(new Error(message), { code });
}

/** The name the folder gets in the cloud workspace (`/workspace/<name>`): its own name, within the platform's rules. */
function folderName(folder) {
  const cleaned = path.basename(folder).replace(/[^A-Za-z0-9._ -]/g, "-").replace(/^[^A-Za-z0-9_]+/, "").slice(0, 80).trim();
  return cleaned && !cleaned.includes("..") ? cleaned : "workspace";
}

/** Whether a folder is one worth storing: a real folder, not the home folder itself, the disk root or a scratch folder. */
function storable(folder, home = os.homedir()) {
  if (typeof folder !== "string" || !path.isAbsolute(folder)) return false;
  const resolved = path.resolve(folder);
  if (resolved === "/" || resolved === path.resolve(home) || TEMPORARY_ROOTS.some((root) => `${resolved}/`.startsWith(root))) return false;
  try {
    return fs.statSync(resolved).isDirectory();
  } catch {
    return false;
  }
}

/** Every regular file under `folder` except what a package manager rebuilds, with its size and modification time. */
async function walk(folder, { withGit = true, maxFiles = MAX_FILES } = {}) {
  const found = [];
  const visit = async (relative) => {
    let entries;
    try { entries = await fs.promises.readdir(path.join(folder, relative), { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (REBUILT.has(entry.name) || (!withGit && entry.name === ".git" && !relative)) continue;
      const child = relative ? `${relative}/${entry.name}` : entry.name;
      if (entry.isDirectory()) await visit(child);
      else if (entry.isFile()) {
        let stats;
        try { stats = await fs.promises.stat(path.join(folder, child)); } catch { continue; }
        found.push({ path: child, size: stats.size, mtimeMs: Math.floor(stats.mtimeMs) });
        if (found.length > maxFiles) throw refuse("too_many_files", `The folder has more than ${maxFiles} files.`);
      }
    }
  };
  await visit("");
  return found.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

function openSnapshotRoot(folder) {
  const rootPath = fs.realpathSync(folder);
  const expected = fs.statSync(rootPath);
  const descriptor = fs.openSync(rootPath, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW);
  const opened = fs.fstatSync(descriptor);
  if (opened.dev !== expected.dev || opened.ino !== expected.ino) {
    fs.closeSync(descriptor);
    throw refuse("required_action", "The source folder changed before its cloud copy started.");
  }
  return { descriptor, rootPath };
}

function snapshotCurrent(root, options) {
  if (options) assertTransfer(options, root.rootPath);
  const opened = fs.fstatSync(root.descriptor), named = fs.statSync(root.rootPath);
  if (opened.dev !== named.dev || opened.ino !== named.ino) throw refuse("required_action", "The source folder changed before its cloud copy finished.");
}

function assertLocalServices(options) {
  if (options?.includeLocalServices === true && options.hasAuthority?.("local_services_export") !== true) {
    throw refuse("required_action", "Exporting local databases and services needs separate local-services authorization.");
  }
}

function fingerprint(files) {
  const hash = createHash("sha256");
  for (const file of files) hash.update(`${file.path}\0${file.size}\0${file.mtimeMs}\n`);
  return hash.digest("hex");
}

function runTar(args, exec = execFile) {
  return new Promise((resolve) => {
    exec("tar", args, { env: { ...process.env, COPYFILE_DISABLE: "1" }, maxBuffer: 8 * 1024 * 1024 }, (error, _stdout, stderr) => resolve({ code: error ? error.code ?? 1 : 0, stderr: String(stderr ?? "") }));
  });
}

async function sha256File(file) {
  const hash = createHash("sha256");
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}

class EnvironmentMirror {
  /**
   * `api` is the app's public-API client (`/v1`) with the person's token. `enabled()` answers whether a chat's
   * folder and session are kept in the cloud (signed in, and the Sync row's `cloudFolders` switch on); `fetch` sends the archive's parts to the
   * storage URL; `onChange()` hears that what is stored changed. `setTimer` and `clearTimer` hold the copy a chat
   * is still owed (`setTimeout` and `clearTimeout` unless a test drives the clock).
   */
  constructor({ dataDir, api, enabled = () => true, fetch = globalThis.fetch, tmpdir = os.tmpdir(), home = os.homedir(), env = process.env, now = Date.now, platform = process.platform, exec = execFile, onChange = () => {}, collectExtras = localServices.collect, maxFiles = MAX_FILES, setTimer = setTimeout, clearTimer = clearTimeout, log = (message, error) => console.warn(`[environment-mirror] ${message}:`, error?.message ?? error) }) {
    this.dataDir = dataDir;
    this.stateFile = path.join(dataDir, "environment-mirror.json");
    Object.assign(this, { api, enabled, fetch, tmpdir, home, env, now, platform, exec, onChange, collectExtras, maxFiles, setTimer, clearTimer, log });
    this.state = this.readState();
    this.queue = new Map();
    this.owed = new Map();
    this.running = null;
    this.epoch = 0;
    this.controllers = new Set();
    this.sweepScratch();
  }

  /** Removes what an earlier run left in the temp folder when it quit or crashed mid-pack: each can hold gigabytes. */
  sweepScratch() {
    let names = [];
    try { names = fs.readdirSync(this.tmpdir); } catch { return; }
    for (const name of names) {
      if (!SCRATCH_PREFIXES.some((prefix) => name.startsWith(prefix))) continue;
      const dir = path.join(this.tmpdir, name);
      try {
        if (this.now() - fs.statSync(dir).mtimeMs >= STALE_SCRATCH_MS) fs.rmSync(dir, { recursive: true, force: true });
      } catch (error) {
        this.log?.(`could not remove ${name}: ${error.message}`);
      }
    }
  }

  readState() {
    try {
      const state = JSON.parse(fs.readFileSync(this.stateFile, "utf8"));
      return state && typeof state === "object" && state.chats && typeof state.chats === "object" ? state : { chats: {} };
    } catch {
      return { chats: {} };
    }
  }

  saveState({ strict = false } = {}) {
    try {
      new SettingsStore(this.stateFile).write(this.state);
    } catch (error) {
      if (strict) throw error;
      this.log("could not save state", error);
    }
  }

  /** After a synced chat's turn ended: its native session is stored when it changed, and its folder at most every
   *  `MIN_INTERVAL_MS` when it changed, one chat at a time. A turn inside that interval has its folder stored when
   *  the interval ends. */
  schedule(turn, options = null) {
    const { sessionId, workspace = null, folder, harness = null, nativeId = null, nativeState = false, nativeRolloutPath = null, nativeRolloutPaths, nativeFolder = null, syncedAt = null } = turn;
    if (options) {
      options = { ...options, context: { ...options.context }, authorization: { ...options.authorization } };
      assertTransfer(options, folder);
      assertLocalServices(options);
      if ((workspace ?? null) !== (options.context.workspace ?? null)) throw refuse("required_action", "This cloud copy belongs to another workspace.");
    }
    if (!sessionId || !this.enabled()) return options ? Promise.resolve({ skipped: true, reason: "Cloud folder storage is turned off." }) : undefined;
    const last = this.state.chats[sessionId];
    if (last?.stopped || (last?.hostAuthorizationRequired && !options)) return;
    const wait = options || !last?.attemptedAt ? 0 : MIN_INTERVAL_MS - (this.now() - last.attemptedAt);
    const folderDue = storable(folder, this.home) && wait <= 0;
    if (!folderDue && wait > 0 && storable(folder, this.home)) this.owe(turn, wait);
    const checkpointDue = Boolean(harness && nativeId && !last?.checkpointStopped);
    if (!folderDue && !checkpointDue) return;
    if (options) {
      this.state.chats[sessionId] = { ...last, workspace, folder, hostAuthorizationRequired: true };
      this.saveState({ strict: true });
    }
    let complete = null;
    const result = options ? new Promise((resolve, reject) => { complete = { resolve, reject }; }) : undefined;
    this.queue.set(options ? `${sessionId}:host:${cryptoId()}` : sessionId, { sessionId, workspace, folder, harness, nativeId, nativeState, nativeRolloutPath, nativeRolloutPaths, nativeFolder, syncedAt, folderDue, checkpointDue, epoch: this.epoch, options, complete });
    if (!this.running) this.running = this.drain().finally(() => { this.running = null; });
    return result;
  }

  async drain() {
    while (this.queue.size) {
      const [queueKey, job] = this.queue.entries().next().value;
      this.queue.delete(queueKey);
      if (job.epoch !== this.epoch) { job.complete?.reject(refuse("required_action", "The cloud-copy account changed.")); continue; }
      if (!job.options && this.state.chats[job.sessionId]?.hostAuthorizationRequired) continue;
      const failures = [];
      for (const [due, stage] of [[job.checkpointDue, "stageCheckpoint"], [job.folderDue, "stage"]]) {
        if (!due || job.epoch !== this.epoch) continue;
        try { await this[stage](job, job.options); }
        catch (error) {
          failures.push(error);
          this.log(`could not store the cloud copy of ${job.sessionId}`, error);
          if (stage === "stage" && !job.options) this.retryLater(job, error);
        }
      }
      if (job.options && !failures.length) {
        try {
          assertTransfer(job.options, job.folder);
          if (![...this.queue.values()].some(queued => queued.sessionId === job.sessionId && queued.options)) delete this.state.chats[job.sessionId]?.hostAuthorizationRequired;
          this.saveState();
        } catch (error) { failures.push(error); }
      }
      if (failures.length) job.complete?.reject(failures[0]);
      else job.complete?.resolve({ stored: true });
    }
  }

  /** Stores `turn`'s folder once `delay` ms have passed, in place of any copy its chat was already owed. */
  owe(turn, delay) {
    this.settle(turn.sessionId);
    const timer = this.setTimer(() => {
      this.owed.delete(turn.sessionId);
      this.schedule(turn);
    }, delay);
    timer?.unref?.();
    this.owed.set(turn.sessionId, timer);
  }

  /** Drops the copy a chat is owed: one is starting now, or its account signed out. */
  settle(sessionId) {
    if (!this.owed.has(sessionId)) return;
    this.clearTimer(this.owed.get(sessionId));
    this.owed.delete(sessionId);
  }

  /** A background copy that failed for a reason that can pass is tried again after `MIN_INTERVAL_MS`, and by the
   *  chat's next turn if that comes first. */
  retryLater(job, error) {
    const record = this.state.chats[job.sessionId];
    if (job.epoch !== this.epoch || !record || record.stopped || UNCHANGING_FAILURES.has(error?.code)) return;
    delete record.attemptedAt;
    this.saveState();
    this.owe(job, MIN_INTERVAL_MS);
  }

  /** Bind every network step to the account that started it, cancelled on sign-out. */
  beginSync(options = null, folder = null, workspace = null) {
    const controller = new AbortController();
    const bearerToken = options?.context.bearerToken ?? this.api.token?.();
    const guard = () => {
      controller.signal.throwIfAborted();
      if (options) {
        assertTransfer(options, folder);
        if ((workspace ?? null) !== (options.context.workspace ?? null)) throw refuse("required_action", "This cloud copy belongs to another workspace.");
      }
      if (!this.enabled()) throw refuse("sync_paused", "Cloud storage is turned off.");
    };
    guard();
    this.controllers.add(controller);
    return {
      assert: guard,
      options: (workspace) => {
        guard();
        return { ...(options?.context ?? {}), workspace, bearerToken, signal: controller.signal, background: true };
      },
      fetch: async (url, init) => { guard(); const answer = await this.fetch(url, { ...init, signal: controller.signal }); guard(); return answer; },
      dispose: () => this.controllers.delete(controller),
    };
  }

  /** Stores one chat's native session (the files its CLI keeps for it), so the cloud resumes that exact conversation;
   *  answers what the platform stored, or null when the session files did not change. */
  async stageCheckpoint({ sessionId, workspace, harness, nativeId, nativeState = false, nativeRolloutPath = null, nativeRolloutPaths, nativeFolder = null, syncedAt = null, folder = null }, options = null) {
    const context = this.beginSync(options, folder, workspace);
    const record = this.state.chats[sessionId] ?? {};
    this.state.chats[sessionId] = record;
    let found, packed;
    try {
      const selection = { dataDir: this.dataDir, isolated: nativeState, rolloutPath: nativeRolloutPath, rolloutPaths: nativeRolloutPaths, ...(nativeState && nativeFolder ? { recordedFolder: nativeFolder } : {}), env: this.env, home: this.home, allowed: () => { context.assert(); return true; }, ...(options?.chatId ? { folder, bounded: true } : {}) };
      found = await sessionFilesAsync(harness, nativeId, selection);
      const print = fingerprint(found.files.map((relative) => {
        const stats = fs.statSync(path.join(found.root, relative));
        return { path: relative, size: found.byteLimits?.[relative] ?? stats.size, mtimeMs: Math.floor(stats.mtimeMs) };
      }));
      if (record.checkpointFingerprint === print) return null;
      packed = await buildCheckpointFile({ agent: harness, nativeId, createdAt: Math.floor(this.now() / 1000) * 1000, selection, tmpdir: this.tmpdir, isCurrent: () => { context.assert(); return true; } });
      if (packed.size > MAX_CHECKPOINT_BYTES) throw refuse("too_large", `The session packs to more than ${MAX_CHECKPOINT_BYTES / 1024 ** 2} MiB.`);
      const fileId = await this.upload(packed, `${harness}-session`, "application/zip", context);
      const stored = await this.api.request("POST", `/sessions/${encodeURIComponent(sessionId)}/mirror/checkpoint`, { file_id: fileId, ...(syncedAt ? { synced_at: syncedAt } : {}) }, context.options(workspace));
      options?.receipts?.push({ status: "checkpoint_stored", sessionId });
      record.checkpointFingerprint = print;
      record.checkpointStoredAt = new Date(this.now()).toISOString();
      delete record.checkpointFailure;
      context.assert();
      return stored;
    } catch (error) {
      record.checkpointFailure = { code: error?.code ?? "failed", status: error?.status ?? null, at: new Date(this.now()).toISOString() };
      if (error?.code !== "required_action" && [409, 410].includes(error?.status)) record.checkpointStopped = true;
      throw error;
    } finally {
      packed?.dispose();
      found?.dispose();
      context.dispose();
      this.saveState();
      this.onChange();
    }
  }

  async collectLocalExtras(folder, files, outDir, name, root, context, options) {
    assertLocalServices(options);
    if (options?.includeLocalServices !== true) return { entries: [], signature: "" };
    const isCurrent = () => {
      context.assert();
      snapshotCurrent(root, options);
      assertLocalServices(options);
      return true;
    };
    isCurrent();
    const envFiles = localServices.environmentFiles(files);
    if (options) for (const file of envFiles) assertTransfer(options, path.join(folder, file.path));
    const envFolder = path.join(outDir, "env-source");
    fs.mkdirSync(envFolder, { mode: 0o700 });
    try {
      if (envFiles.length) {
        await secureFileSnapshot(root.descriptor, root.rootPath, envFiles.map(file => file.path), envFolder, { maxFiles: 50, isCurrent });
        isCurrent();
      }
      const result = await this.collectExtras(folder, envFiles, outDir, { name, envFolder, isCurrent });
      isCurrent();
      return result;
    } finally {
      fs.rmSync(envFolder, { recursive: true, force: true });
    }
  }

  /** Packs and stores one chat's folder; answers what the platform stored, or null when nothing changed. */
  async stage({ sessionId, workspace, folder }, options = null) {
    this.settle(sessionId);
    const snapshotRoot = openSnapshotRoot(folder);
    let context = null;
    const record = this.state.chats[sessionId] ?? {};
    Object.assign(record, { workspace: workspace ?? null, folder });
    record.attemptedAt = this.now();
    this.state.chats[sessionId] = record;
    try {
      context = this.beginSync(options, folder, workspace);
      assertLocalServices(options);
      snapshotCurrent(snapshotRoot, options);
      let withGit = true;
      const list = async () => (await this.listFolder(folder, withGit, options)).filter((file) => options || !isCredentialPath(file.path));
      let files = await list();
      if (!files.length) throw refuse("empty_folder", "The folder has no files.");
      const name = folderName(folder);
      const extrasDir = fs.mkdtempSync(path.join(this.tmpdir, "agentsky-extras-"));
      let extras;
      try {
        extras = await this.collectLocalExtras(folder, files, extrasDir, name, snapshotRoot, context, options);
      } catch (error) {
        fs.rmSync(extrasDir, { recursive: true, force: true });
        if (options) throw error;
        context.assert();
        this.log(`could not read the local databases and servers of ${sessionId}`, error);
        extras = { entries: [], signature: "" };
        fs.mkdirSync(extrasDir, { mode: 0o700 });
      }
      try { context.assert(); } catch (error) { fs.rmSync(extrasDir, { recursive: true, force: true }); throw error; }
      const extra = { dir: extrasDir, entries: extras.entries };
      const print = `${fingerprint(files)}${extras.signature ? `+${createHash("sha256").update(extras.signature).digest("hex")}` : ""}`;
      if (record.fingerprint === print && record.sha256) {
        fs.rmSync(extrasDir, { recursive: true, force: true });
        return null;
      }
      let packed;
      try {
        packed = await this.pack(folder, name, files, extra, options, snapshotRoot);
        context.assert();
      } catch (error) {
        packed?.dispose();
        fs.rmSync(extrasDir, { recursive: true, force: true });
        throw error;
      }
      try {
        if (packed.size > MAX_BYTES && files.some((file) => file.path.startsWith(".git/"))) {
          packed.dispose();
          withGit = false;
          files = await list();
          packed = await this.pack(folder, name, files, extra, options, snapshotRoot);
          context.assert();
        }
        if (packed.size > MAX_BYTES) throw refuse("too_large", `The folder packs to more than ${MAX_BYTES / 1024 ** 3} GiB.`);
        if (record.sha256 === packed.sha256) {
          record.fingerprint = print;
          return null;
        }
        const fileId = await this.upload(packed, name, "application/gzip", context);
        const stored = await this.api.request("POST", `/sessions/${encodeURIComponent(sessionId)}/mirror/environment`, { file_id: fileId, name, files: files.length }, context.options(workspace));
        options?.receipts?.push({ status: "folder_stored", sessionId });
        Object.assign(record, { fingerprint: print, sha256: stored?.sha256 ?? packed.sha256, bytes: packed.size, files: files.length, withGit, storedAt: new Date(this.now()).toISOString() });
        delete record.lastFailure;
        context.assert();
        return stored;
      } finally {
        packed.dispose();
        fs.rmSync(extrasDir, { recursive: true, force: true });
      }
    } catch (error) {
      record.lastFailure = { code: error?.code ?? "failed", status: error?.status ?? null, at: new Date(this.now()).toISOString() };
      // A chat the platform no longer takes a folder for (continued in the cloud, archived) is not tried again.
      if (error?.code !== "required_action" && [409, 410].includes(error?.status)) record.stopped = true;
      throw error;
    } finally {
      fs.closeSync(snapshotRoot.descriptor);
      context?.dispose();
      this.saveState();
      this.onChange();
    }
  }

  /** A folder over the file limit stays over it for hours and many chats can share it, so background copies do not walk it again until `OVERSIZED_RETRY_MS` has passed. A host-scoped copy always walks, so it reports the real result. */
  async listFolder(folder, withGit, options) {
    const oversized = (this.state.oversized ??= {});
    if (!options && oversized[folder] && this.now() - oversized[folder] < OVERSIZED_RETRY_MS) throw refuse("too_many_files", `The folder has more than ${this.maxFiles} files.`);
    try {
      const files = await walk(folder, { withGit, maxFiles: this.maxFiles });
      delete oversized[folder];
      return files;
    } catch (error) {
      if (error?.code === "too_many_files") oversized[folder] = this.now();
      throw error;
    }
  }

  /** The files, and the `extra` entries written beside them (`.agentsky-cloud/`), as a gzipped tar laid out as
   *  `<name>/…`, the way the cloud restores it into `/workspace`. */
  async pack(folder, name, files, extra = { dir: null, entries: [] }, options = null, heldRoot = null) {
    const root = heldRoot ?? openSnapshotRoot(folder);
    let scratch = null;
    const dispose = () => { if (scratch) fs.rmSync(scratch, { recursive: true, force: true }); };
    let extraRoot = null;
    try {
      snapshotCurrent(root, options);
      if (options) for (const file of files) assertTransfer(options, path.join(folder, file.path));
      snapshotCurrent(root, options);
      scratch = fs.mkdtempSync(path.join(this.tmpdir, "agentsky-environment-"));
      const source = path.join(scratch, "source");
      fs.mkdirSync(source);
      await secureFileSnapshot(root.descriptor, root.rootPath, files.map(file => file.path), source, {
        maxFiles: MAX_FILES, isCurrent: () => { snapshotCurrent(root, options); return true; },
      });
      snapshotCurrent(root, options);
      let extraSource = null;
      if (extra.dir && extra.entries.length) {
        extraRoot = openSnapshotRoot(extra.dir);
        extraSource = path.join(scratch, "extra");
        fs.mkdirSync(extraSource);
        await secureFileSnapshot(extraRoot.descriptor, extraRoot.rootPath, extra.entries, extraSource, { maxFiles: MAX_FILES });
        snapshotCurrent(root, options);
      }
      const list = path.join(scratch, "files");
      const archive = path.join(scratch, "environment.tgz");
      // bsdtar applies the last -C to all -T entries. Rewrite absolute paths so the
      // project's files and the generated service files share one archive root.
      const roots = [source, ...(extraSource ? [extraSource] : [])];
      const entries = [...files.map((file) => path.join(source, file.path)), ...extra.entries.map((file) => path.join(extraSource, file))];
      fs.writeFileSync(list, `${entries.join("\0")}\0`);
      const prefix = roots.flatMap((root) => {
        // GNU tar removes the leading slash before applying transforms; bsdtar does not.
        const source = this.platform === "darwin" ? root : root.replace(/^\/+/, "");
        const pattern = source.replace(/[.\[\]\\*^$,]/g, "\\$&");
        return this.platform === "darwin" ? ["-s", `,^${pattern}/,${name}/,`] : [`--transform=s,^${pattern}/,${name}/,`];
      });
      const packed = await runTar(["-czf", archive, ...prefix, "--null", "-T", list], this.exec);
      if (options) {
        assertTransfer(options, folder);
        for (const file of files) assertTransfer(options, path.join(folder, file.path));
      }
      if (packed.code !== 0) throw refuse("pack_failed", `Could not pack the folder: ${packed.stderr.trim().split("\n").pop()}`);
      for (const copied of [source, extraSource]) if (copied) await fs.promises.rm(copied, { recursive: true, force: true });
      const size = fs.statSync(archive).size;
      return { archive, size, sha256: await sha256File(archive), dispose };
    } catch (error) {
      dispose();
      throw error;
    } finally {
      if (!heldRoot && root) fs.closeSync(root.descriptor);
      if (extraRoot) fs.closeSync(extraRoot.descriptor);
    }
  }

  /** Sends the archive through the same private Files uploader used by explicit continuation. */
  upload(packed, name, mimeType, context) {
    return uploadPersonalFile(this.api, packed, name, mimeType, context);
  }

  /** What is kept in the cloud: how many chats have a folder and a session stored, the latest store, and each chat
   *  whose last attempt failed (its kind, code and status, never the server's text). */
  status() {
    const chats = Object.entries(this.state.chats);
    const latest = (key) => chats.map(([, chat]) => chat[key]).filter(Boolean).sort().at(-1) ?? null;
    const failing = [];
    for (const [sessionId, chat] of chats) {
      if (chat.lastFailure && !chat.stopped) failing.push({ sessionId, kind: "folder", ...chat.lastFailure });
      if (chat.checkpointFailure && !chat.checkpointStopped) failing.push({ sessionId, kind: "session", ...chat.checkpointFailure });
    }
    return {
      folders: chats.filter(([, chat]) => chat.storedAt).length,
      sessions: chats.filter(([, chat]) => chat.checkpointStoredAt).length,
      lastStoredAt: [latest("storedAt"), latest("checkpointStoredAt")].filter(Boolean).sort().at(-1) ?? null,
      failing,
    };
  }

  /** After sign-out: forget what was stored for the account that signed out. */
  signedOut() {
    this.epoch += 1;
    for (const controller of this.controllers) controller.abort();
    for (const job of this.queue.values()) job.complete?.reject(refuse("required_action", "The cloud-copy account changed."));
    this.queue.clear();
    for (const sessionId of [...this.owed.keys()]) this.settle(sessionId);
    this.state = { chats: {} };
    this.saveState();
  }
}

module.exports = { EnvironmentMirror, folderName, storable, walk, fingerprint, MIN_INTERVAL_MS, MAX_BYTES, REBUILT };

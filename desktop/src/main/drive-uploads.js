"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const { ApiError } = require("./api");
const { assertTransfer, transferHeaders } = require("./transfer-authorization");
const { isProtectedRoot } = require("./local-tools/protected-paths");

const MAX_FILE_BYTES = Number.MAX_SAFE_INTEGER;
const MAX_FAILURES = 8;
const RESUME_MARGIN_MS = 3600 * 1000;
const PROGRESS_POLL_MS = 250;
const ACTIVE = new Set(["queued", "sending", "reconnecting", "finishing"]);
const PARALLEL_UPLOADS = 4;
const SINGLE_REQUEST_BYTES = 4 * 1024 * 1024;
const CHANGE_INTERVAL_MS = 200;
const SCOPE_KEYS = ["ownerId", "machineId", "workspaceId", "workspace"];
const sameScope = (left, right) => typeof left?.ownerId === "string" && SCOPE_KEYS.every((key) => left[key] === right?.[key]);
const IGNORED_NAMES = new Set([".DS_Store", "Thumbs.db", "desktop.ini"]);

function failureMessage(error, name) {
  if (error?.code === "EACCES" || error?.code === "EPERM") return `AgentSky cannot read ${name}. Check that you can open it, then try again.`;
  if (error?.code === "ENOENT") return `${name} is no longer where it was. Upload it again.`;
  return error instanceof Error ? error.message : String(error);
}

/** Every file under the given paths: a file as itself, a folder as the files
 *  inside it and its subfolders. Links are not followed, and protected folders
 *  and files (Settings › This Mac and the built-in list) are left out wherever
 *  they sit, with or without a device authorization. */
function filesUnder(paths, options) {
  assertTransfer(options);
  const found = [];
  const walk = (file) => {
    if (isProtectedRoot(file)) return;
    assertTransfer(options, file);
    let stat;
    try {
      stat = fs.lstatSync(file);
    } catch {
      return;
    }
    if (stat.isFile()) {
      if (!IGNORED_NAMES.has(path.basename(file))) found.push({ file: path.resolve(file), stat });
      return;
    }
    if (!stat.isDirectory()) return;
    let names = [];
    try {
      names = fs.readdirSync(file).sort();
    } catch {
      return;
    }
    for (const name of names) walk(path.join(file, name));
  };
  for (const file of paths) walk(file);
  return found;
}

/** Bytes storage has acknowledged, from a 308's `Range: bytes=0-N`. */
function acknowledged(range) {
  const match = String(range ?? "").match(/^bytes=0-(\d+)$/);
  return match ? Number(match[1]) + 1 : 0;
}

/**
 * Writes one chunk through Electron's `net.request`, reporting the bytes the
 * network has sent. Answers the status and the `Range` storage acknowledged;
 * a connection that fails answers status 0.
 */
function putWithProgress(net, url, { headers, body }, onSent) {
  return new Promise((resolve) => {
    const request = net.request({ method: "PUT", url, redirect: "manual" });
    for (const [name, value] of Object.entries(headers)) request.setHeader(name, value);
    const timer = onSent ? setInterval(() => {
      const progress = request.getUploadProgress();
      if (progress.active) onSent(progress.current);
    }, PROGRESS_POLL_MS) : null;
    const settle = (answer) => {
      if (timer) clearInterval(timer);
      resolve(answer);
    };
    request.on("redirect", () => request.abort());
    request.on("response", (response) => {
      const range = response.headers.range;
      response.on("data", () => {});
      response.on("error", () => settle({ status: 0, range: null }));
      response.on("end", () => settle({ status: response.statusCode, range: Array.isArray(range) ? range[0] : range ?? null }));
    });
    request.on("error", () => settle({ status: 0, range: null }));
    request.on("abort", () => settle({ status: 0, range: null }));
    request.end(body ?? undefined);
  });
}

/**
 * The Workspace Drive's uploads of any number of files and folders, a few
 * at a time. A small file goes up in one request through
 * `sendWhole`; a larger one is read from disk in chunks and written straight
 * to the storage URL a resumable upload hands out. Every open resumable
 * upload is kept in `file` with the path it reads, so one cut off by a
 * dropped connection, a sleep or a quit continues from the last byte storage
 * acknowledged, as long as the file on disk is unchanged.
 */
class DriveUploads {
  constructor({ api, file, put, mediaTypeOf, sendWhole = null, macOnly = () => false, onChange = () => {}, onUploaded = () => {}, captureAuthorization = () => null, captureContext = null, currentAuth = () => false, wait = (ms) => new Promise((done) => setTimeout(done, ms)) }) {
    this.api = api;
    this.captureAuthorization = captureAuthorization;
    this.captureContext = captureContext;
    this.currentAuth = currentAuth;
    this.sendWhole = sendWhole;
    this.macOnly = macOnly;
    this.mediaTypeOf = mediaTypeOf;
    this.file = file;
    this.put = put;
    this.onChange = onChange;
    this.onUploaded = onUploaded;
    this.wait = wait;
    this.items = this.saved().map((saved) => ({ key: saved.key, path: saved.path, name: saved.name, size: saved.size, sent: 0, phase: saved.authorizationRequired || captureContext ? "failed" : "queued", error: saved.authorizationRequired ? "Renew access, then retry this upload." : captureContext ? "Confirm the original account and workspace, then retry this upload." : null, authorizationRequired: saved.authorizationRequired === true, authorization: saved.authorization, fileIdentity: saved.fileIdentity, nativeAttachment: saved.nativeAttachment === true }));
    this.running = new Map();
    this.waiters = new Map();
    this.changeTimer = null;
  }

  saved() {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.file, "utf8"));
      return Array.isArray(parsed) ? parsed.filter((saved) => Date.parse(saved.expiresAt) - Date.now() > RESUME_MARGIN_MS) : [];
    } catch {
      return [];
    }
  }

  keep(records) {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify(records), { mode: 0o600 });
  }

  remember(record) {
    this.keep([...this.saved().filter((saved) => saved.key !== record.key), record]);
  }

  forget(key) {
    this.keep(this.saved().filter((saved) => saved.key !== key));
  }

  /** The uploads the Drive shows, in the order they run. */
  list(options) {
    assertTransfer(options);
    return this.items.filter((item) => !options || this.inScope(item, options)).map((item) => {
      const { key, name, size, sent, phase, error, authorizationRequired } = item;
      let needsAuthorization = false;
      if (authorizationRequired) {
        try { this.retryOptions(item); } catch { needsAuthorization = true; }
      }
      const needsOwner = !authorizationRequired && !!this.captureContext && (!item.context || !this.currentAuth(item.context, item.authorization));
      const requiredAction = !item.authorization ? "select_file" : sameScope(item.authorization, this.captureAuthorization()) ? "retry" : "switch_account";
      return { key, name, size, sent, phase, error, ...(needsOwner ? { needsOwner: true, requiredAction } : {}), ...(authorizationRequired ? { authorizationRequired: true, needsAuthorization } : {}) };
    });
  }

  assertUpload(item, file = item.path) {
    if (item.run?.cancelled) throw new ApiError(499, "cancelled", "The upload was cancelled.");
    if (item.fileIdentity) {
      const identity = item.fileIdentity;
      const named = fs.lstatSync(file);
      if (isProtectedRoot(file) || fs.realpathSync.native(file) !== identity.canonical || !named.isFile() || ["dev", "ino", "size", "mtimeMs"].some((key) => named[key] !== identity[key])) throw new ApiError(409, "file_changed", "The file was moved or changed, or its protected location changed. Select it again.");
    }
    assertTransfer(item.options, file);
    if (!item.options && this.captureContext && (!item.authorization || !item.context || !this.currentAuth(item.context, item.authorization))) {
      throw new ApiError(409, "required_owner", "Sign in to the upload's original account and workspace, then retry. Older uploads without an owner must be selected again.");
    }
  }

  inScope(item, options) {
    return sameScope(item.authorization, options.authorization) && typeof options.pathAllowed === "function" && options.pathAllowed(item.path);
  }

  assertItem(item, options) {
    assertTransfer(options, item.path);
    if (options && !sameScope(item.authorization, options.authorization)) throw new ApiError(403, "required_action", "This upload belongs to another device authorization or workspace.");
  }

  admittedOptions(options) {
    assertTransfer(options);
    if (typeof options?.lifetimeCurrent !== "function") return options;
    const current = options.lifetimeCurrent;
    if (current() !== true) throw new ApiError(409, "required_action", "Device authorization changed before this upload was queued.");
    return { ...options, context: Object.freeze({ ...options.context }), authorization: Object.freeze({ ...options.authorization }), isCurrent: () => current() === true };
  }

  changed() {
    if (this.changeTimer) return;
    this.changeTimer = setTimeout(() => {
      this.changeTimer = null;
      this.onChange(this.list());
    }, CHANGE_INTERVAL_MS);
  }

  patch(key, change) {
    if (this.running.get(key)?.cancelled) return;
    this.items = this.items.map((item) => (item.key === key ? { ...item, ...change } : item));
    this.changed();
    const item = this.items.find((entry) => entry.key === key);
    if (item) for (const waiter of this.waiters.get(key) ?? []) waiter.progress?.(Math.min(99, Math.floor(100 * item.sent / Math.max(1, item.size))));
  }

  settle(key, error, stored) {
    const waiters = this.waiters.get(key) ?? [];
    this.waiters.delete(key);
    for (const waiter of waiters) {
      clearInterval(waiter.timer);
      if (error) waiter.reject(error);
      else waiter.resolve(stored);
    }
  }

  /** Join the Drive queue for one native attachment, with the same durable
   * resumable record and account lifetime as uploads started from the Drive. */
  uploadFile(file, progress) {
    if (typeof file !== "string" || !path.isAbsolute(file)) return Promise.reject(new Error("Choose a readable file on this Mac."));
    let selected;
    try { selected = fs.lstatSync(file); } catch { /* Refuse missing or unreadable paths below. */ }
    if (!selected?.isFile()) return Promise.reject(new Error("Choose a readable file on this Mac."));
    const found = filesUnder([file]);
    if (found.length !== 1 || found[0].file !== path.resolve(file)) return Promise.reject(new Error("Choose a readable file on this Mac."));
    if (this.macOnly()) return Promise.reject(new ApiError(409, "required_owner", "Sign in before uploading this file."));
    const { stat } = found[0];
    const key = crypto.createHash("sha256").update(`${path.resolve(file)}\0${stat.size}\0${stat.mtimeMs}`).digest("hex").slice(0, 32);
    const current = this.items.find((item) => item.key === key);
    if (current && ACTIVE.has(current.phase)) {
      this.assertUpload(current);
      if (this.captureContext && !sameScope(current.authorization, this.captureAuthorization())) return Promise.reject(new ApiError(409, "required_owner", "Switch to the upload's original account and workspace."));
    }
    return new Promise((resolve, reject) => {
      const waiter = { resolve, reject, progress, timer: null };
      this.waiters.set(key, [...(this.waiters.get(key) ?? []), waiter]);
      try {
        this.add([file], undefined, true);
        const item = this.items.find((entry) => entry.key === key);
        if (!item) throw new ApiError(409, "file_changed", "The file changed before uploading. Select it again.");
        this.assertUpload(item);
        waiter.timer = setInterval(() => {
          const pending = this.items.find((entry) => entry.key === key);
          if (!pending) return;
          try {
            this.assertUpload(pending);
            if (this.macOnly()) throw new ApiError(409, "required_owner", "The upload account changed. Switch back and retry.");
          } catch (error) { this.settle(key, error); }
        }, PROGRESS_POLL_MS);
      } catch (error) { this.settle(key, error); }
    });
  }

  /** Queue files and folders on disk, every file inside a folder included;
   *  a file already queued or stopped is queued again. Answers how many files
   *  were queued. */
  add(paths, options, nativeAttachment = false) {
    assertTransfer(options);
    const sourceAuthorization = options?.authorization ?? this.captureAuthorization();
    const authorization = sourceAuthorization ? Object.freeze(Object.fromEntries(SCOPE_KEYS.map((key) => [key, sourceAuthorization[key]]))) : null;
    const sourceContext = options?.context ?? this.captureContext?.();
    const context = sourceContext ? Object.freeze({ ...sourceContext }) : null;
    const byKey = new Map(this.items.map((item, index) => [item.key, index]));
    let queued = 0;
    const files = filesUnder(paths, options);
    const queuedOptions = this.admittedOptions(options);
    for (const { file, stat } of files) {
      const key = crypto.createHash("sha256").update(`${file}\0${stat.size}\0${stat.mtimeMs}`).digest("hex").slice(0, 32);
      const fileIdentity = { canonical: fs.realpathSync.native(file), dev: stat.dev, ino: stat.ino, size: stat.size, mtimeMs: stat.mtimeMs };
      const index = byKey.get(key);
      if (index !== undefined) {
        const existing = this.items[index];
        this.assertItem(existing, options);
        if (!options && this.captureContext && !ACTIVE.has(existing.phase) && !sameScope(existing.authorization, authorization)) this.forget(key);
        if (existing.authorizationRequired && !options) throw new ApiError(409, "required_action", "Renew access, then retry this upload.");
        if (!ACTIVE.has(existing.phase)) this.items[index] = { ...existing, phase: "queued", error: null, options: queuedOptions, authorization, context, authorizationRequired: !!options, fileIdentity, nativeAttachment };
        queued += 1;
        continue;
      }
      byKey.set(key, this.items.length);
      this.items.push({ key, path: file, name: path.basename(file), size: stat.size, sent: 0, phase: "queued", error: null, options: queuedOptions, authorization, context, authorizationRequired: !!options, fileIdentity, nativeAttachment });
      queued += 1;
    }
    this.changed();
    this.next();
    return options ? { queued, committed: true, receipt: { status: "queued", count: queued } } : queued;
  }

  retryOptions(item, options) {
    const bound = options ?? item.options;
    if (item.authorizationRequired && !bound) throw new ApiError(409, "required_action", "Renew access in Settings, then retry this upload.");
    this.assertItem(item, bound);
    const record = this.saved().find((saved) => saved.key === item.key);
    if (bound && record?.authorizationRequired && (["ownerId", "machineId", "workspaceId", "workspace"].some((key) => record.authorization?.[key] !== bound.authorization[key]) || (record.universe ?? null) !== (bound.context.workspace ?? null))) {
      throw new ApiError(403, "required_action", "This upload belongs to another device authorization or workspace.");
    }
    if (!bound && this.captureContext && !sameScope(item.authorization, this.captureAuthorization())) throw new ApiError(409, "required_owner", "Switch to this upload's original account and workspace before retrying, or select the file again.");
    return this.admittedOptions(bound);
  }

  /** Queue stopped uploads again using a renewed host permit when one is required. */
  retryAll(options) {
    assertTransfer(options);
    const retries = new Map(this.items.filter((item) => item.phase === "failed" && (!options || this.inScope(item, options))).map((item) => [item.key, this.retryOptions(item, options)]));
    this.items = this.items.map((item) => retries.has(item.key) ? { ...item, phase: "queued", error: null, options: retries.get(item.key), context: retries.get(item.key)?.context ?? this.captureContext?.(), authorizationRequired: item.authorizationRequired || !!options } : item);
    this.changed();
    this.next();
    if (options) return { queued: retries.size, committed: true, receipt: { status: "queued", count: retries.size } };
  }

  /** Stop every upload and forget them all. */
  cancelAll(options) {
    assertTransfer(options);
    const selected = this.items.filter((item) => !options || this.inScope(item, options));
    const keys = new Set(selected.map((item) => item.key));
    for (const [key, run] of this.running) if (keys.has(key)) run.cancelled = true;
    for (const key of keys) this.settle(key, new ApiError(499, "cancelled", "The upload was cancelled."));
    this.keep(this.saved().filter((saved) => !keys.has(saved.key)));
    this.items = this.items.filter((item) => !keys.has(item.key));
    this.changed();
    if (options) return { cancelled: keys.size, committed: true, receipt: { status: "cancelled", count: keys.size } };
  }

  /** Queue a stopped upload again using a renewed host permit when one is required. */
  retry(key, options) {
    const item = this.items.find((entry) => entry.key === key && entry.phase === "failed");
    if (item) this.patch(key, { phase: "queued", error: null, options: this.retryOptions(item, options), context: options?.context ?? this.captureContext?.() ?? item.context, authorizationRequired: item.authorizationRequired || !!options });
    this.next();
    if (options) return { queued: item ? 1 : 0, committed: true, receipt: { status: "queued", count: item ? 1 : 0 } };
  }

  /** Stop an upload and forget it. */
  cancel(key, options) {
    assertTransfer(options);
    const item = this.items.find((entry) => entry.key === key);
    if (item) this.assertItem(item, options);
    const run = this.running.get(key);
    if (run) run.cancelled = true;
    this.settle(key, new ApiError(499, "cancelled", "The upload was cancelled."));
    this.forget(key);
    this.items = this.items.filter((item) => item.key !== key);
    this.changed();
    if (options) return { cancelled: item ? 1 : 0, committed: true, receipt: { status: "cancelled", count: item ? 1 : 0 } };
  }

  /** Start whatever is queued, as after signing in. */
  resume() {
    this.next();
  }

  next() {
    if (this.macOnly()) return;
    for (const item of this.items) {
      if (this.running.size >= PARALLEL_UPLOADS) return;
      if (item.phase !== "queued" || this.running.has(item.key)) continue;
      void this.run(item);
    }
  }

  async run(item) {
    const run = { key: item.key, cancelled: false };
    item.run = run;
    this.running.set(item.key, run);
    item.phase = "sending";
    try {
      const stored = await this.upload(item, run);
      if (run.cancelled) return;
      this.assertUpload(item);
      this.settle(item.key, null, stored);
      this.items = this.items.filter((entry) => entry.key !== item.key);
      this.changed();
      this.onUploaded(stored);
    } catch (error) {
      if (!run.cancelled) {
        this.settle(item.key, error);
        this.patch(item.key, { phase: "failed", error: failureMessage(error, item.name) });
      }
    } finally {
      this.running.delete(item.key);
      this.next();
    }
  }

  async open(item) {
    this.assertUpload(item);
    const context = item.options?.context ?? item.context;
    const universe = context ? context.workspace : this.api.universe("/files/uploads");
    const answer = await this.api.request("POST", "/files/uploads", { filename: item.name, size_bytes: item.size, mime_type: this.mediaTypeOf(item.name) }, context);
    this.assertUpload(item);
    const stat = fs.statSync(item.path);
    const record = {
      key: item.key, path: item.path, name: item.name, size: item.size, mtimeMs: stat.mtimeMs, universe: universe || null,
      fileIdentity: item.fileIdentity, nativeAttachment: item.nativeAttachment === true, authorizationRequired: item.authorizationRequired === true, authorization: item.authorization ? Object.fromEntries(SCOPE_KEYS.map((key) => [key, item.authorization[key]])) : undefined, id: answer.id, uploadUrl: answer.upload_url, chunkSize: answer.chunk_size, expiresAt: answer.expires_at,
    };
    this.remember(record);
    return record;
  }

  async step(record, contentRange, body, onSent, options, item) {
    if (item) this.assertUpload(item, record.path);
    else assertTransfer(options, record.path);
    const answer = await this.put(record.uploadUrl, { headers: { "content-range": contentRange }, body }, onSent);
    if (answer.status === 200 || answer.status === 201) return "done";
    if (answer.status === 308) return acknowledged(answer.range);
    if (answer.status === 404 || answer.status === 410) return "gone";
    if (answer.status === 0 || answer.status === 429 || answer.status >= 500) return "transient";
    throw new ApiError(answer.status, "upload_failed", "This file could not be uploaded. Try again.");
  }

  async transfer(record, item, run) {
    this.assertUpload(item, record.path);
    const handle = await fs.promises.open(record.path, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
    try {
      this.assertUpload(item, record.path);
      if (item.options || item.fileIdentity) {
        const opened = await handle.stat();
        this.assertUpload(item, record.path);
        const named = fs.lstatSync(record.path);
        if (item.fileIdentity && ["dev", "ino", "size", "mtimeMs"].some((key) => opened[key] !== item.fileIdentity[key])) throw new ApiError(409, "file_changed", "The selected file changed before reading.");
        if (!named.isFile() || opened.dev !== named.dev || opened.ino !== named.ino || opened.size !== record.size || opened.mtimeMs !== record.mtimeMs) throw new ApiError(409, "required_action", "The authorized file changed before uploading.");
      }
      let failures = 0;
      let sent = item.sent;
      let state = await this.step(record, `bytes */${record.size}`, null, undefined, item.options, item);
      for (;;) {
        this.assertUpload(item, record.path);
        if (run.cancelled) throw new ApiError(499, "cancelled", "The upload was cancelled.");
        if (state === "done" || state === "gone") return state;
        if (state === "transient") {
          if (++failures > MAX_FAILURES) throw new ApiError(503, "upload_failed", "The connection keeps dropping. Try again when it is steadier.");
          this.patch(item.key, { phase: "reconnecting", sent });
          await this.wait(Math.min(30_000, 500 * 2 ** failures));
          state = await this.step(record, `bytes */${record.size}`, null, undefined, item.options, item);
          continue;
        }
        const start = state;
        const length = Math.min(record.chunkSize, record.size - start);
        const chunk = Buffer.alloc(length);
        let read = 0;
        while (read < length) {
          this.assertUpload(item, record.path);
          const result = await handle.read(chunk, read, length - read, start + read);
          this.assertUpload(item, record.path);
          if (!result.bytesRead) throw new ApiError(409, "file_changed", "The file changed while uploading. Upload it again.");
          read += result.bytesRead;
        }
        sent = start;
        this.patch(item.key, { phase: "sending", sent });
        state = await this.step(record, `bytes ${start}-${start + length - 1}/${record.size}`, chunk, (bytes) => {
          sent = start + bytes;
          this.patch(item.key, { sent });
        }, item.options, item);
        if (typeof state === "number") failures = 0;
      }
    } finally {
      await handle.close();
    }
  }

  async upload(item, run) {
    if (item.authorizationRequired && !item.options) throw new ApiError(409, "required_action", "Renew access, then retry this upload.");
    this.assertUpload(item);
    if (!Number.isSafeInteger(item.size) || item.size < 0 || item.size > MAX_FILE_BYTES) throw new ApiError(400, "invalid_file", `${item.name} does not have an exact non-negative byte count.`);
    this.patch(item.key, { phase: "sending" });
    if (this.sendWhole && !item.nativeAttachment && item.size <= SINGLE_REQUEST_BYTES) {
      let bytes;
      if (!item.options && item.fileIdentity) {
        const handle = await fs.promises.open(item.path, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
        try {
          const opened = await handle.stat();
          this.assertUpload(item);
          if (["dev", "ino", "size", "mtimeMs"].some((key) => opened[key] !== item.fileIdentity[key])) throw new ApiError(409, "file_changed", "The selected file changed before reading.");
          bytes = Buffer.alloc(item.size);
          let offset = 0;
          while (offset < bytes.length) {
            this.assertUpload(item);
            const result = await handle.read(bytes, offset, bytes.length - offset, offset);
            this.assertUpload(item);
            if (!result.bytesRead) throw new ApiError(409, "file_changed", "The selected file changed while reading.");
            offset += result.bytesRead;
          }
        } finally { await handle.close(); }
      }
      this.assertUpload(item);
      const stored = await this.sendWhole({ path: item.path, name: item.name, mediaType: this.mediaTypeOf(item.name), ...(bytes ? { bytes } : {}) }, item.options, item.options || !item.context ? undefined : { context: item.context, isCurrent: () => { this.assertUpload(item); return this.currentAuth(item.context, item.authorization); }, uiOwner: true });
      this.assertUpload(item);
      this.patch(item.key, { phase: "finishing", sent: item.size });
      return stored;
    }
    if (item.size === 0) throw new ApiError(400, "empty", `${item.name} is empty.`);
    let record = this.saved().find((saved) => saved.key === item.key) ?? null;
    if (record && item.options && (!record.authorizationRequired || ["ownerId", "machineId", "workspaceId", "workspace"].some((key) => record.authorization?.[key] !== item.options.authorization[key]) || (record.universe ?? null) !== (item.options.context.workspace ?? null))) {
      this.forget(item.key);
      record = null;
    }
    if (record && !item.options && this.captureContext && !sameScope(record.authorization, item.authorization)) {
      this.forget(item.key);
      record = null;
    }
    const stat = await fs.promises.stat(item.path).catch(() => null);
    this.assertUpload(item);
    if (!stat || stat.size !== item.size || (record && stat.mtimeMs !== record.mtimeMs)) {
      this.forget(item.key);
      throw new ApiError(409, "file_changed", `${item.name} was moved or changed since its upload started. Upload it again.`);
    }
    for (let attempt = 0; attempt < 2; attempt++) {
      this.assertUpload(item);
      if (!record) record = await this.open(item);
      this.assertUpload(item);
      if ((await this.transfer(record, item, run)) === "done") break;
      this.forget(item.key);
      record = null;
    }
    if (!record) throw new ApiError(410, "upload_expired", "This file could not be uploaded. Try again.");
    this.patch(item.key, { phase: "finishing", sent: item.size });
    this.assertUpload(item);
    const response = await this.api.send(`${this.api.apiBase}/files/uploads/${encodeURIComponent(record.id)}/complete`, {
      method: "POST",
      headers: item.options ? transferHeaders(this.api, record.universe ? { "x-universe": record.universe } : {}, "/files/uploads", item.options) : this.api.headers(record.universe ? { "x-universe": record.universe } : {}, "/files/uploads", item.context?.workspace, item.context?.bearerToken),
    });
    const payload = await response.json().catch(() => null);
    this.assertUpload(item);
    if (!response.ok) throw new ApiError(response.status, payload?.error?.code ?? "upload_failed", payload?.error?.message ?? "The upload finished but could not be saved.");
    this.forget(item.key);
    return payload;
  }
}

/** Whether any upload is still running or waiting. */
function uploading(list) {
  return list.some((item) => ACTIVE.has(item.phase));
}

module.exports = { DriveUploads, putWithProgress, acknowledged, uploading, filesUnder, MAX_FILE_BYTES, SINGLE_REQUEST_BYTES, PARALLEL_UPLOADS };

"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { Readable } = require("node:stream");
const { assertTransfer, saveTransferStream } = require("./transfer-authorization");

const MAX_BYTES = 1024 ** 3;
const MAX_LINK_CHARS = 8 * 1024 * 1024;
const MAX_ITEMS = 100;
const MAX_ACTIVE = 4;
const MAX_LIFETIME_MS = 10 * 60_000;
const PLACEMENT_DEADLINE_MS = 5_000;
const DONE_DEADLINE_MS = 5_000;
const VERIFY_PASSES = 3;

class BrowserDownloads {
  constructor(reach) {
    this.reach = reach;
    this.items = new Map();
    this.pending = new Map();
    this.requests = new Map();
    this.placementDeadlineMs = PLACEMENT_DEADLINE_MS;
    this.doneDeadlineMs = DONE_DEADLINE_MS;
  }

  usesOrigin(origin) {
    return [...this.items.values()].some(row => row.managed && ["pending", "downloading", "saving"].includes(row.state) && row.origins?.has(origin));
  }

  revokeOrigin(origin) {
    const rows = [...this.items.values()].filter(row => row.managed && ["pending", "downloading", "saving"].includes(row.state) && row.revocationDependencies?.has(origin));
    if (!rows.length) return null;
    for (const row of rows) this.cancel(row.id);
    return Promise.allSettled(rows.map(row => row.completion).filter(Boolean));
  }

  current(row) {
    return ["pending", "downloading", "saving"].includes(row.state) && !row.cancelled && this.reach.state === "live" && !row.page.isDestroyed()
      && this.reach.documentEpochs.get(row.page) === row.epoch
      && row.page.getURL() === row.documentUrl && row.options.isCurrent()
      && [...(row.origins ?? [])].every(origin => this.reach.allows(origin) && this.reach.permitsRequest(origin))
      && Date.now() - row.startedAt < MAX_LIFETIME_MS;
  }

  status(row) {
    return { download_id: row.id, managed: row.managed, filename: row.filename, state: row.state,
      received_bytes: row.received, total_bytes: row.total,
      ...(row.output ? { output: row.output } : {}), ...(row.error ? { error: row.error } : {}) };
  }

  list() {
    return [...this.items.values()].map((row) => this.status(row));
  }

  get(id) {
    const row = this.items.get(id);
    if (!row) throw new Error("That download does not belong to this browser reach.");
    return row;
  }

  cancel(id) {
    const row = this.get(id);
    if (!row.managed) throw new Error("A person's download cannot be cancelled by the agent.");
    if (row.commitAdmitted) return this.status(row);
    if (["pending", "downloading", "saving"].includes(row.state)) {
      row.cancelled = true;
      row.state = "cancelled";
      this.cancelItem(row);
      row.transferAbort?.abort();
      row.transfer?.cancel();
      row.stream?.destroy(new Error("The browser download was cancelled."));
      this.pending.delete(row.taggedUrl);
      clearInterval(row.timer);
    }
    return this.status(row);
  }

  /** Electron emits `done` as soon as an item is cancelled. Chromium may still have
   * this item's intermediate rename queued on its download sequence, and that task
   * re-creates the staging directory (mkdir -p, an empty placeholder, then the move of
   * its temporary file) after our cleanup ran. So until Chromium's file has landed in
   * staging the item is only paused. It is cancelled once the file lands; after that,
   * Chromium's only remaining work for a cancelled item is deleting that file. Placement
   * and the `done` that answers cancel each have a deadline, so the completion and the
   * staging cleanup always settle. */
  cancelItem(row) {
    const item = row.item;
    if (!item || row.reclaim) return;
    const reclaim = row.reclaim = {};
    const cancelNow = () => {
      this.stopPlacementWait(row);
      if (row.settling) return;
      try { item.cancel(); } catch { row.settle?.("cancelled"); return; }
      reclaim.done = setTimeout(() => row.settle?.("cancelled"), this.doneDeadlineMs);
    };
    if (!row.dir || this.landed(row)) return cancelNow();
    try { item.pause?.(); } catch {}
    // Registered after pause(): its own synchronous update can arrive mid-rename.
    const check = (atUpdate) => { if (row.settling) this.stopPlacementWait(row); else if (this.landed(row, atUpdate)) cancelNow(); };
    reclaim.check = () => check(true);
    reclaim.poll = setInterval(() => check(false), 5);
    reclaim.poll.unref?.();
    reclaim.deadline = setTimeout(cancelNow, this.placementDeadlineMs);
    item.on("updated", reclaim.check);
  }

  /** Chromium's rename task first creates an empty placeholder at the save path and then
   * moves its temporary file over it. A non-empty file has therefore landed. An empty
   * file only counts at an `updated` event, which Chromium sends after the rename task,
   * and only while no bytes have been received. */
  landed(row, atUpdate = false) {
    try {
      const file = fs.lstatSync(row.source);
      return file.isFile() && (file.size > 0 || atUpdate && row.item.getReceivedBytes() === 0);
    } catch { return false; }
  }

  stopPlacementWait(row) {
    const reclaim = row.reclaim;
    if (!reclaim) return;
    clearInterval(reclaim.poll); clearTimeout(reclaim.deadline);
    if (reclaim.check) row.item?.removeListener?.("updated", reclaim.check);
  }

  stop() {
    for (const row of this.items.values()) if (row.managed) this.cancel(row.id);
  }

  async stopAndWait() {
    this.stop();
    await Promise.allSettled([...this.items.values()].map((row) => row.completion).filter(Boolean));
  }

  assertCapacity() {
    if (this.items.size >= MAX_ITEMS || [...this.items.values()].filter((row) => row.managed && ["pending", "downloading", "saving"].includes(row.state)).length >= MAX_ACTIVE) throw new Error("This browser reach has too many downloads. Use a new reach.");
  }

  async start({ ref, filePath, replaceExisting = false }, options) {
    if (!options) throw new Error("This download needs current workspace and output folder authorization.");
    const reach = this.reach;
    if (typeof ref !== "string" || !ref) throw new Error("Choose a download link ref from read_page.");
    if (typeof reach.page.downloadURL !== "function" && typeof reach.page.downloadTransport?.open !== "function") throw new Error("Downloads require this task's AgentSky browser window or a supported shared Chrome tab.");
    if (typeof filePath !== "string" || !path.isAbsolute(filePath) || path.normalize(filePath) !== filePath) throw new Error("Choose a normalized absolute output path.");
    assertTransfer(options, filePath);
    this.assertCapacity();
    const page = reach.page;
    const epoch = reach.documentEpochs.get(page);
    const documentUrl = page.getURL();
    const node = await reach.nodeOf({ ref });
    const { frameTree } = await reach.send("Page.getFrameTree");
    const { executionContextId } = await reach.send("Page.createIsolatedWorld", { frameId: frameTree.frame.id, worldName: "agentsky-browser-download" });
    const { object } = await reach.send("DOM.resolveNode", { ...node, executionContextId });
    let result;
    try {
      result = await reach.send("Runtime.callFunctionOn", {
        objectId: object.objectId,
        functionDeclaration: `function () { if (!(this instanceof HTMLAnchorElement && this.ownerDocument === document && this.isConnected && this.hasAttribute('download'))) return null; const href = HTMLAnchorElement.prototype.__lookupGetter__('href').call(this); return href.length > ${MAX_LINK_CHARS} ? { tooLarge: true } : { href, filename: this.getAttribute('download').slice(0, 512) }; }`,
        returnByValue: true,
      });
    } finally { await reach.send("Runtime.releaseObject", { objectId: object.objectId }).catch(() => {}); }
    const link = result?.result?.value;
    if (link?.tooLarge || typeof link?.href === "string" && link.href.length > MAX_LINK_CHARS) throw new Error("That download link exceeds 8 MiB. Use the page's Blob download link for large generated files.");
    if (!link || typeof link.href !== "string") throw new Error("That ref is not a download link. Read the current page again.");
    const url = new URL(link.href);
    if (!["http:", "https:", "blob:", "data:"].includes(url.protocol) || url.username || url.password) throw new Error("Only this page's web, blob or data download links are supported.");
    if (url.protocol === "blob:" && url.origin !== new URL(documentUrl).origin) throw new Error("That blob belongs to another origin.");
    if (["http:", "https:"].includes(url.protocol) && (!reach.allows(url.href) || !reach.permitsRequest(url.href))) throw new Error("The download site is outside the browser authorization.");
    await reach.checkRequest();
    if (typeof options.admissionCurrent !== "function" || !await options.admissionCurrent()) throw new Error("The download request is no longer active.");
    assertTransfer(options, filePath);
    if (reach.page !== page || reach.documentEpochs.get(page) !== epoch || page.getURL() !== documentUrl) throw new Error("The download document changed. Read the current page again.");
    this.assertCapacity();
    const id = crypto.randomUUID();
    if (!page.downloadTransport) url.hash = `agentsky-download-${crypto.randomBytes(32).toString("hex")}`;
    const row = { id, managed: true, filename: String(link.filename || "download").slice(0, 512), state: "pending", received: 0, total: null,
      page, epoch, documentUrl, options, filePath, replaceExisting, origins: new Set(url.origin === "null" ? [] : [url.origin]), taggedUrl: url.href, startedAt: Date.now() };
    this.items.set(id, row);
    if (!page.downloadTransport) this.pending.set(row.taggedUrl, row);
    row.timer = setInterval(() => { if (!this.current(row)) this.cancel(id); }, 100);
    row.timer.unref?.();
    if (page.downloadTransport) {
      row.transferAbort = new AbortController();
      row.completion = reach.withRequestGuard(() => this.current(row), () => this.completeTransport(row, frameTree.frame.id));
    } else {
      try { page.downloadURL(row.taggedUrl); } catch (error) { this.cancel(id); clearInterval(row.timer); throw error; }
    }
    return this.status(row);
  }

  async completeTransport(row, frameId) {
    try {
      row.transfer = await row.page.downloadTransport.open({ url: row.taggedUrl, frameId, signal: row.transferAbort.signal, isCurrent: () => this.current(row), onOrigin: origin => { row.origins.add(origin); }, onPolicy: origins => { row.revocationDependencies = new Set(origins); } });
      if (!this.current(row)) throw new Error("The browser download authorization changed.");
      row.state = "downloading";
      const owner = this;
      const hash = crypto.createHash("sha256");
      row.stream = Readable.from((async function* () {
        for await (const chunk of row.transfer) {
          if (!owner.current(row) || !Buffer.isBuffer(chunk) || chunk.length > 64 * 1024) throw new Error("The browser download stream is unavailable.");
          row.received += chunk.length;
          if (row.received > MAX_BYTES) throw new Error("The browser download exceeds 1 GiB.");
          hash.update(chunk);
          yield chunk;
        }
        if (!owner.current(row)) throw new Error("The browser download authorization changed.");
        row.total = row.received;
        row.sha256 = hash.digest("hex");
      })());
      await saveTransferStream(row.filePath, row.stream, row.options, {
        replace: row.replaceExisting, isCurrent: () => this.current(row),
        onCommitAdmission: () => { row.commitAdmitted = true; },
      });
      row.output = { file_path: row.filePath, size_bytes: row.received, sha256: row.sha256 };
      row.state = "completed";
    } catch (error) {
      if (row.state !== "cancelled") { row.state = "failed"; row.error = error.message; }
    } finally {
      clearInterval(row.timer);
      row.transferAbort.abort();
      await row.transfer?.cancel();
      delete row.stream;
      delete row.transfer;
    }
  }

  requestAllowed(details) {
    let row = this.requests.get(details.id);
    if (!row) {
      row = this.pending.get(details.url);
      if (!row) return ![...this.items.values()].some((item) => item.managed && item.taggedUrl === details.url);
      this.requests.set(details.id, row);
    }
    const allowed = details.webContentsId === row.page.id && this.current(row)
      && this.reach.allows(details.url) && this.reach.permitsRequest(details.url);
    if (allowed && new URL(details.url).origin !== "null") row.origins.add(new URL(details.url).origin);
    return allowed;
  }

  accept(item, page) {
    const original = item.getURLChain()[0];
    const row = this.pending.get(original);
    if (!row) {
      if ([...this.items.values()].some((known) => known.managed && known.taggedUrl === original)) { item.cancel(); return true; }
      if (this.items.size < MAX_ITEMS) {
        const manual = { id: crypto.randomUUID(), managed: false, filename: String(item.getFilename()).slice(0, 512), state: "downloading", received: item.getReceivedBytes(), total: item.getTotalBytes() };
        this.items.set(manual.id, manual);
        item.on("updated", () => { manual.received = item.getReceivedBytes(); manual.total = item.getTotalBytes(); });
        item.once("done", (_event, state) => { manual.state = state; manual.received = item.getReceivedBytes(); manual.total = item.getTotalBytes(); });
      }
      return false;
    }
    this.pending.delete(original);
    let chainAllowed = false;
    try { chainAllowed = item.getURLChain().every((raw) => {
      const url = new URL(raw);
      if (url.origin !== "null") row.origins.add(url.origin);
      return ["blob:", "data:"].includes(url.protocol) ? raw === original : ["http:", "https:"].includes(url.protocol) && this.reach.allows(raw) && this.reach.permitsRequest(raw);
    }); } catch {}
    if (page !== row.page || !this.current(row) || !chainAllowed) { item.cancel(); row.state = "cancelled"; clearInterval(row.timer); return true; }
    row.item = item;
    row.received = item.getReceivedBytes(); row.total = item.getTotalBytes();
    if (row.received > MAX_BYTES || row.total > MAX_BYTES) { this.cancel(row.id); return true; }
    row.state = "downloading";
    try {
      row.dir = fs.mkdtempSync(path.join(os.tmpdir(), "agentsky-browser-download-"));
      fs.chmodSync(row.dir, 0o700);
      row.source = path.join(row.dir, "bytes");
      item.setSavePath(row.source);
    } catch (error) {
      // Chromium never received this path, so the directory can go now.
      const dir = row.dir; delete row.dir; delete row.source;
      row.error = error.message; this.cancel(row.id);
      if (dir) fs.rmSync(dir, { recursive: true, force: true });
      return true;
    }
    item.on("updated", () => {
      row.received = item.getReceivedBytes(); row.total = item.getTotalBytes();
      if (!this.current(row) || row.received > MAX_BYTES || row.total > MAX_BYTES) this.cancel(row.id);
    });
    row.completion = new Promise((resolve, reject) => {
      row.settle = (state) => {
        if (row.settling) return;
        row.settling = true;
        this.complete(row, state).then(resolve, reject);
      };
      item.once("done", (_event, state) => row.settle(state));
    });
    return true;
  }

  async complete(row, state) {
    let fd;
    let reading;
    try {
      try { row.received = row.item.getReceivedBytes(); row.total = row.item.getTotalBytes(); } catch {}
      if (state !== "completed" || !this.current(row)) throw new Error("The browser download did not complete with current authorization.");
      fd = fs.openSync(row.source, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
      const identity = fs.fstatSync(fd);
      if (!identity.isFile() || identity.size !== row.received || identity.size !== row.total || identity.size > MAX_BYTES) throw new Error("The completed download's size does not match its bytes.");
      const hash = crypto.createHash("sha256");
      row.state = "saving";
      const owner = this;
      row.stream = Readable.from((async function* () {
        let total = 0;
        while (true) {
          const buffer = Buffer.allocUnsafe(64 * 1024);
          if (!owner.current(row)) throw new Error("The browser download authorization changed.");
          reading = new Promise((resolve, reject) => fs.read(fd, buffer, 0, buffer.length, null, (error, count) => error ? reject(error) : resolve(count)));
          const count = await reading;
          if (!count) break;
          const chunk = buffer.subarray(0, count);
          if (!owner.current(row)) throw new Error("The browser download authorization changed.");
          total += chunk.length;
          if (total > identity.size) throw new Error("The download changed while saving.");
          hash.update(chunk); yield chunk;
        }
        const digest = hash.digest("hex");
        // The source must still be the same named inode with the same bytes, size and mtime.
        const unchanged = () => {
          const named = fs.lstatSync(row.source);
          const after = fs.fstatSync(fd);
          return owner.current(row) && named.ino === identity.ino && named.dev === identity.dev && after.ino === identity.ino && after.dev === identity.dev
            && after.size === identity.size && after.mtimeMs === identity.mtimeMs && after.mode === identity.mode && after.uid === identity.uid && after.nlink === identity.nlink ? after : null;
        };
        const after = unchanged();
        if (total !== identity.size || !after) throw new Error("The download changed while saving.");
        if (after.ctimeMs !== identity.ctimeMs) {
          // ctime moved but mtime did not. macOS rewrites inode metadata (com.apple.macl) when another
          // process, such as Spotlight, inspects a new file, so a moved ctime alone does not mean the
          // bytes changed. It is not trusted either, because utimes can restore a forged mtime. Before
          // the commit can be admitted, the whole file is hashed again through the held descriptor and
          // must equal the bytes already streamed. The pass counts only if ctime stays the same from its
          // first read to its last, so any write during it (even with mtime restored) is seen. A later
          // pass is allowed only after a pass whose bytes matched.
          let verified = false;
          for (let pass = 0; pass < VERIFY_PASSES && !verified; pass++) {
            const before = unchanged();
            if (!before) throw new Error("The download changed while saving.");
            const again = crypto.createHash("sha256");
            let offset = 0;
            while (offset < identity.size) {
              const buffer = Buffer.allocUnsafe(Math.min(64 * 1024, identity.size - offset));
              if (!owner.current(row)) throw new Error("The browser download authorization changed.");
              const position = offset;
              reading = new Promise((resolve, reject) => fs.read(fd, buffer, 0, buffer.length, position, (error, count) => error ? reject(error) : resolve(count)));
              const count = await reading;
              if (!count) break;
              again.update(buffer.subarray(0, count)); offset += count;
            }
            const end = unchanged();
            if (offset !== identity.size || again.digest("hex") !== digest || !end) throw new Error("The download changed while saving.");
            verified = end.ctimeMs === before.ctimeMs;
          }
          if (!verified) throw new Error("The download changed while saving.");
        }
        row.sha256 = digest;
      })());
      await saveTransferStream(row.filePath, row.stream, row.options, {
        replace: row.replaceExisting, isCurrent: () => this.current(row),
        onCommitAdmission: () => { row.commitAdmitted = true; },
      });
      row.output = { file_path: row.filePath, size_bytes: identity.size, sha256: row.sha256 };
      row.state = "completed";
    } catch (error) {
      if (row.state !== "cancelled") { row.state = "failed"; row.error = error.message; }
    } finally {
      clearInterval(row.timer);
      this.stopPlacementWait(row);
      clearTimeout(row.reclaim?.done);
      if (reading) await reading.catch(() => {});
      if (fd !== undefined) fs.closeSync(fd);
      // Retries cover Chromium deleting its own file while the directory is removed.
      if (row.dir) fs.rmSync(row.dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 });
      delete row.stream; delete row.item;
    }
  }
}

module.exports = { BrowserDownloads, MAX_BYTES };

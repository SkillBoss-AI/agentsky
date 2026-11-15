"use strict";

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const zlib = require("node:zlib");
const { promisify } = require("node:util");

const CHUNK_BYTES = 4 * 1024 * 1024;
const COMPACT_PIECES = 8;
const ENCODINGS = typeof zlib.zstdCompress === "function"
  ? [["zst", promisify(zlib.zstdCompress), promisify(zlib.zstdDecompress)], ["gz", promisify(zlib.gzip), promisify(zlib.gunzip)]]
  : [["gz", promisify(zlib.gzip), promisify(zlib.gunzip)]];
const DECODERS = new Map([...ENCODINGS.map(([suffix, , decode]) => [suffix, decode]), ["raw", async (bytes) => bytes],
  ...(ENCODINGS.some(([suffix]) => suffix === "gz") ? [] : [["gz", promisify(zlib.gunzip)]])]);
const stores = new Map();

const COUNT_BATCH = 16;

async function countBytes(folders) {
  let total = 0;
  const pending = [...folders];
  while (pending.length) {
    let directory;
    try { directory = await fs.promises.opendir(pending.pop(), { bufferSize: COUNT_BATCH * 4 }); } catch { continue; }
    let files = [];
    const flush = async () => {
      const sizes = await Promise.all(files.map((file) => fs.promises.stat(file).then((stat) => stat.size, () => 0)));
      for (const size of sizes) total += size;
      files = [];
    };
    for await (const entry of directory) {
      const full = path.join(directory.path, entry.name);
      if (entry.isDirectory()) pending.push(full);
      else if (entry.isFile()) {
        files.push(full);
        if (files.length >= COUNT_BATCH) await flush();
      }
    }
    await flush();
  }
  return total;
}

const digest = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");
const corrupt = (message) => Object.assign(new Error(message), { captureStoreCorrupt: true });
const pressure = () => Object.assign(new Error("Capture store budget exceeded"), { stagingPressure: true });

async function writeExclusive(file, bytes) {
  const temporary = `${file}.${crypto.randomUUID()}.tmp`;
  let handle;
  try {
    handle = await fs.promises.open(temporary, "wx", 0o600);
    let written = 0;
    while (written < bytes.length) written += (await handle.write(bytes, written, bytes.length - written, written)).bytesWritten;
    await handle.sync();
    await handle.close(); handle = null;
    fs.renameSync(temporary, file);
  } finally {
    if (handle) await handle.close();
    try { fs.rmSync(temporary, { force: true }); } catch {}
  }
}

/**
 * A per-owner content-addressed store of captured versions. A version is a manifest listing extents; each extent is a
 * blob named by the sha256 of its original bytes and kept compressed (zstd, else gzip, else raw when compression does not
 * pay). Identical bytes are stored once however many versions or paths hold them; an append-only file reuses its earlier
 * version's extents and stores only the new tail; a rewritten file stores only the 4 MiB windows that changed. A blob
 * lives while a manifest names it; a manifest lives until its upload is sealed or its job is dropped.
 */
class CaptureStore {
  /** The single store instance for `root`, shared by capture and upload in this process. */
  static at(root) {
    const key = path.resolve(root);
    if (!stores.has(key)) stores.set(key, new CaptureStore(key));
    return stores.get(key);
  }

  /** The store a manifest file belongs to. */
  static of(manifestFile) { return CaptureStore.at(path.dirname(path.dirname(manifestFile))); }

  constructor(root, { chunkBytes = CHUNK_BYTES } = {}) {
    this.root = root;
    this.chunkBytes = chunkBytes;
    this.pins = new Map();
    this.writing = new Map();
    this.total = null;
    this.drift = 0;
    this.counting = null;
    this.sweeping = null;
    this.sweepTimer = null;
  }

  blobFolder(sha256) { return path.join(this.root, "blobs", sha256.slice(0, 2)); }

  blobFile(sha256) {
    for (const suffix of DECODERS.keys()) {
      const file = path.join(this.blobFolder(sha256), `${sha256}.${suffix}`);
      if (fs.existsSync(file)) return file;
    }
    return null;
  }

  /** A fresh manifest path for a version about to be captured. */
  manifestFile() { return path.join(this.root, "manifests", `${crypto.randomUUID()}.json`); }

  /**
   * Bytes this store occupies on disk (blobs and manifests). The first call counts the folders a few entries at a time
   * without blocking the process, however many versions the store holds; later calls answer from the running total.
   */
  async bytes() {
    if (this.total !== null) return this.total;
    this.counting ??= countBytes([path.join(this.root, "blobs"), path.join(this.root, "manifests")]).then((counted) => {
      this.total = Math.max(0, counted + this.drift);
      this.drift = 0;
      this.counting = null;
      return this.total;
    });
    return this.counting;
  }

  grow(delta) {
    if (this.total !== null) this.total += delta;
    else this.drift += delta;
  }

  pin(sha256) { this.pins.set(sha256, (this.pins.get(sha256) ?? 0) + 1); this.sweeping?.add(sha256); }

  unpin(sha256) {
    const count = (this.pins.get(sha256) ?? 1) - 1;
    if (count > 0) this.pins.set(sha256, count); else this.pins.delete(sha256);
  }

  /** Stores `bytes` once under their sha256 and returns the extent; the caller holds a pin on it until a manifest names it. */
  async put(bytes) {
    const sha256 = digest(bytes);
    this.pin(sha256);
    try {
      if (!this.writing.has(sha256) && !this.blobFile(sha256)) this.writing.set(sha256, this.write(sha256, bytes).finally(() => this.writing.delete(sha256)));
      await this.writing.get(sha256);
    } catch (error) { this.unpin(sha256); throw error; }
    return { sha256, size: bytes.length };
  }

  async write(sha256, bytes) {
    let suffix = "raw";
    let stored = bytes;
    if (bytes.length >= 512) {
      const [name, encode] = ENCODINGS[0];
      const encoded = await encode(bytes);
      if (encoded.length < bytes.length * 0.9) { suffix = name; stored = encoded; }
    }
    fs.mkdirSync(this.blobFolder(sha256), { recursive: true, mode: 0o700 });
    await writeExclusive(path.join(this.blobFolder(sha256), `${sha256}.${suffix}`), stored);
    this.grow(stored.length);
  }

  /** One extent's original bytes, checked against its address. */
  async read(extent) {
    const file = this.blobFile(extent.sha256);
    if (!file) throw corrupt(`Capture store is missing ${extent.sha256}`);
    const bytes = await DECODERS.get(path.extname(file).slice(1))(await fs.promises.readFile(file));
    if (bytes.length !== extent.size || digest(bytes) !== extent.sha256) throw corrupt(`Capture store extent ${extent.sha256} does not match its address`);
    return bytes;
  }

  /** Writes a version's manifest and releases the pins its capture held. */
  async commit(file, manifest, pinned) {
    const bytes = Buffer.from(JSON.stringify({ v: 1, ...manifest }));
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    try { await writeExclusive(file, bytes); } finally { for (const sha256 of pinned) this.unpin(sha256); }
    this.grow(bytes.length);
  }

  /** The manifest at `file`, or null when it was never committed or has been released. */
  manifest(file) {
    try {
      const value = JSON.parse(fs.readFileSync(file, "utf8"));
      return Array.isArray(value?.extents) ? value : null;
    } catch { return null; }
  }

  /** Streams a manifest's original bytes, checking every extent and the whole version's sha256 and size. */
  async *stream(file) {
    const manifest = this.manifest(file);
    if (!manifest) throw corrupt(`Capture store manifest is unavailable: ${file}`);
    const hash = crypto.createHash("sha256");
    let size = 0;
    for (const extent of manifest.extents) {
      const bytes = await this.read(extent);
      hash.update(bytes); size += bytes.length;
      yield bytes;
    }
    if (size !== manifest.size || hash.digest("hex") !== manifest.sha256) throw corrupt(`Capture store version does not match its manifest: ${file}`);
  }

  /** Drops a sealed or abandoned version; blobs no other manifest names are removed by a later sweep. */
  release(file) {
    try {
      const size = fs.statSync(file).size;
      fs.rmSync(file, { force: true });
      this.grow(-size);
    } catch {}
    this.scheduleSweep();
  }

  scheduleSweep(delayMs = 2_000) {
    if (this.sweepTimer) return;
    this.sweepTimer = setTimeout(() => { this.sweepTimer = null; void this.sweep().catch(() => {}); }, delayMs);
    this.sweepTimer.unref?.();
  }

  /** Removes every blob that no committed manifest and no capture in progress names. */
  async sweep() {
    if (this.sweeping) return;
    this.sweeping = new Set();
    try {
      const live = this.sweeping;
      const manifests = path.join(this.root, "manifests");
      const absent = (error) => { if (error.code !== "ENOENT") throw error; return null; };
      for (const name of await fs.promises.readdir(manifests).catch(absent) ?? []) {
        if (!name.endsWith(".json")) continue;
        const text = await fs.promises.readFile(path.join(manifests, name), "utf8").catch(absent);
        if (text === null) continue;
        let extents = [];
        try { extents = JSON.parse(text).extents ?? []; } catch {}
        for (const extent of extents) live.add(extent.sha256);
      }
      const blobs = path.join(this.root, "blobs");
      let folders = [];
      try { folders = await fs.promises.readdir(blobs); } catch {}
      for (const folder of folders) {
        let files = [];
        try { files = await fs.promises.readdir(path.join(blobs, folder)); } catch { continue; }
        for (const name of files) {
          const sha256 = name.split(".")[0];
          if (live.has(sha256) || this.pins.has(sha256)) continue;
          const full = path.join(blobs, folder, name);
          try {
            const { size } = await fs.promises.stat(full);
            await fs.promises.rm(full, { force: true });
            this.grow(-size);
          } catch {}
        }
      }
    } finally { this.sweeping = null; }
  }

  /**
   * Captures one version of `size` bytes read through `readAt(buffer, bufferOffset, length, position)` as a manifest at
   * `file`. With a `base` (an earlier manifest of the same source) whose bytes are an exact prefix of this version, only
   * the appended tail is stored; otherwise the version is cut into 4 MiB windows aligned to the start of the file, each
   * stored once. Stops with `stagingPressure` once the store would exceed `maxBytes`. Returns the version's manifest.
   */
  async capture(file, { size, readAt, base = null, maxBytes = Infinity }) {
    const pinned = [];
    const window = Buffer.allocUnsafe(this.chunkBytes);
    const fill = async (position, length) => {
      let filled = 0;
      while (filled < length) {
        const count = await readAt(window, filled, length - filled, position + filled);
        if (!count) throw new Error("source_changed");
        filled += count;
      }
      return window.subarray(0, length);
    };
    try {
      let hash = crypto.createHash("sha256");
      let hashed = 0;
      let storeFrom = 0;
      const extents = [];
      const usable = base && base.size > 0 && base.size <= size
        && base.extents.every((extent) => { this.pin(extent.sha256); pinned.push(extent.sha256); return this.blobFile(extent.sha256); });
      if (usable) {
        while (hashed < base.size) {
          const length = Math.min(this.chunkBytes, base.size - hashed);
          hash.update(await fill(hashed, length));
          hashed += length;
        }
        if (hash.copy().digest("hex") === base.sha256) {
          const aligned = Math.floor(base.size / this.chunkBytes) * this.chunkBytes;
          const trailing = [];
          let offset = 0;
          for (const extent of base.extents) {
            (offset >= aligned ? trailing : extents).push(extent);
            offset += extent.size;
          }
          if (trailing.length < COMPACT_PIECES) { extents.push(...trailing); storeFrom = base.size; } else storeFrom = aligned;
        } else { hash = crypto.createHash("sha256"); hashed = 0; }
      }
      for (let offset = storeFrom; offset < size;) {
        const length = Math.min(size, (Math.floor(offset / this.chunkBytes) + 1) * this.chunkBytes) - offset;
        const bytes = await fill(offset, length);
        if (offset + length > hashed) hash.update(bytes.subarray(Math.max(0, hashed - offset)));
        hashed = Math.max(hashed, offset + length);
        const extent = await this.put(bytes);
        pinned.push(extent.sha256);
        extents.push(extent);
        if ((await this.bytes()) > maxBytes) throw pressure();
        offset += length;
      }
      const manifest = { size, sha256: hash.digest("hex"), extents: extents.map(({ sha256, size: length }) => ({ sha256, size: length })) };
      await this.commit(file, manifest, pinned.splice(0));
      return manifest;
    } finally {
      for (const sha256 of pinned) this.unpin(sha256);
      if (pinned.length) this.scheduleSweep();
    }
  }

  /**
   * Captures a version produced as a byte stream (such as a generated patch) as a manifest at `file`, refusing more than
   * `limit` bytes or growing the store past `maxBytes`.
   */
  async captureStream(file, source, { limit = Infinity, maxBytes = Infinity } = {}) {
    const pinned = [];
    try {
      const hash = crypto.createHash("sha256");
      const extents = [];
      let window = Buffer.allocUnsafe(this.chunkBytes);
      let filled = 0;
      let size = 0;
      const flush = async () => {
        const extent = await this.put(window.subarray(0, filled));
        pinned.push(extent.sha256);
        extents.push(extent);
        if ((await this.bytes()) > maxBytes) throw pressure();
        window = Buffer.allocUnsafe(this.chunkBytes);
        filled = 0;
      };
      for await (const bytes of source) {
        size += bytes.length;
        if (size > limit) throw Object.assign(new Error("Captured stream exceeds its limit"), { tooLarge: true });
        hash.update(bytes);
        for (let offset = 0; offset < bytes.length;) {
          const count = Math.min(this.chunkBytes - filled, bytes.length - offset);
          bytes.copy(window, filled, offset, offset + count);
          filled += count; offset += count;
          if (filled === this.chunkBytes) await flush();
        }
      }
      if (filled) await flush();
      const manifest = { size, sha256: hash.digest("hex"), extents: extents.map(({ sha256, size: length }) => ({ sha256, size: length })) };
      await this.commit(file, manifest, pinned.splice(0));
      return manifest;
    } finally {
      for (const sha256 of pinned) this.unpin(sha256);
      if (pinned.length) this.scheduleSweep();
    }
  }
}

module.exports = { CaptureStore, CHUNK_BYTES };

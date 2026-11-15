"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const zlib = require("node:zlib");
const { pipeline } = require("node:stream/promises");
const NATIVE_RECORD_BYTES = 8 * 1024 * 1024;

function unavailable() {
  return Object.assign(new Error("This chat's native history changed or is incomplete. Try again on its original computer."), { code: "required_action" });
}

async function prefix(source, destination, request, allowed) {
  if (!allowed()) throw unavailable();
  const handle = await fs.promises.open(source, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  const before = await handle.stat();
  if (!before.isFile()) { await handle.close(); throw unavailable(); }
  const input = handle.createReadStream({ autoClose: false });
  let decoded = input, feeding;
  if (source.endsWith(".zst")) {
    if (typeof zlib.createZstdDecompress !== "function") { input.destroy(); await handle.close(); throw unavailable(); }
    decoded = zlib.createZstdDecompress({ params: { [zlib.constants.ZSTD_d_windowLogMax]: 23 } });
    feeding = pipeline(input, decoded);
    feeding.catch(() => {});
  }
  const temporary = destination ? `${destination}.tmp` : null;
  let output = null;
  const chunks = [];
  const write = async bytes => { if (output) await output.writeFile(bytes); else chunks.push(Buffer.from(bytes)); };
  let written = 0, tail = Buffer.alloc(0), complete = false, stopped = false;
  try {
    if (temporary) output = await fs.promises.open(temporary, "w", 0o600);
    for await (const bytes of decoded.iterator({ destroyOnReturn: false })) {
      if (!allowed()) throw unavailable();
      let part = bytes;
      if (request.header || request.ordinal !== undefined) {
        const chunk = Buffer.concat([tail, bytes]);
        let start = 0, end;
        while ((end = chunk.indexOf(10, start)) >= 0) {
          const line = chunk.subarray(start, end + 1);
          if (line.length > NATIVE_RECORD_BYTES) throw unavailable();
          if (request.ordinal !== undefined) {
            let event;
            try { event = JSON.parse(line.toString("utf8")); } catch { throw unavailable(); }
            if (!Number.isSafeInteger(event.ordinal) || event.ordinal < 0) throw unavailable();
            if (event.type !== "session_meta" && event.ordinal >= request.ordinal) { stopped = true; break; }
          }
          await write(line);
          written += line.length;
          start = end + 1;
          if (request.header) { stopped = true; break; }
        }
        tail = chunk.subarray(start);
        if (stopped) break;
        if (tail.length > NATIVE_RECORD_BYTES) throw unavailable();
        continue;
      }
      if (request.bytes !== undefined) part = bytes.subarray(0, Math.max(0, request.bytes - written));
      if (part.length) { await write(part); written += part.length; }
      if (request.bytes !== undefined && written === request.bytes) { stopped = true; break; }
    }
    complete = !stopped;
    if (request.bytes !== undefined && written < request.bytes) throw unavailable();
    if ((request.header && !stopped) || (request.ordinal !== undefined && !stopped && tail.length)) throw unavailable();
    if (!allowed()) throw unavailable();
    const after = await handle.stat();
    if (before.ino !== after.ino || before.size !== after.size || before.mtimeMs !== after.mtimeMs) throw unavailable();
    if (output) {
      await output.sync();
      await output.close();
      await fs.promises.rename(temporary, destination);
      fs.utimesSync(destination, before.atime, before.mtime);
    }
    return { bytes: written, whole: complete, ordinal: request.ordinal, ...(output ? {} : { data: Buffer.concat(chunks) }) };
  } finally {
    decoded.destroy();
    input.destroy();
    if (feeding) await Promise.race([feeding.catch(() => {}), new Promise(resolve => setTimeout(resolve, 1000))]);
    await output?.close().catch(() => {});
    await handle.close();
    if (temporary) fs.rmSync(temporary, { force: true });
  }
}

/** Decode only headers and the native collector's selected byte ranges into disposable private files. */
async function codexHistory(root, nativeId, options = {}) {
  const { codexSessionFilesAsync, regularFiles } = require("./continue-in-cloud");
  const allowed = options.allowed ?? (() => true);
  if (!allowed()) throw unavailable();
  const budget = options.bounded ? { directories: 0, entries: 0, deadline: Date.now() + 1000 } : null;
  const files = ["sessions", "archived_sessions"].flatMap(directory => regularFiles(root, directory, [], budget));
  if (!files.some(file => file.endsWith(".jsonl.zst"))) return { root, ...await codexSessionFilesAsync(root, nativeId, options), sourcePath: relative => path.join(root, relative), dispose() {} };
  const originalRoot = fs.realpathSync(root);
  const staging = fs.mkdtempSync(path.join(os.tmpdir(), "agentsky-native-history-"));
  fs.chmodSync(staging, 0o700);
  const sources = new Map(), ready = new Map();
  const relative = supplied => {
    if (supplied === undefined || supplied === null) return supplied;
    const value = path.isAbsolute(supplied) ? path.relative(originalRoot, fs.realpathSync(fs.existsSync(supplied) ? supplied : `${supplied}.zst`)) : supplied;
    if (!value || value.split(path.sep).some(part => !part || part === "." || part === "..") || path.isAbsolute(value)) throw unavailable();
    return value.replace(/\.zst$/, "");
  };
  try {
    const selectedPath = relative(options.rolloutPath ?? options.rolloutPaths?.[nativeId]);
    for (const file of files) {
      if (budget && Date.now() > budget.deadline) throw unavailable();
      if (options.onlyMain && file.replace(/\.zst$/, "") !== selectedPath && !file.replace(/\.zst$/, "").endsWith(`${nativeId}.jsonl`)) continue;
      if (!/^rollout-.*\.jsonl(?:\.zst)?$/.test(path.basename(file))) continue;
      if (!allowed()) throw unavailable();
      const source = path.join(root, file);
      if (fs.realpathSync(source) !== path.join(originalRoot, file)) throw unavailable();
      const target = file.replace(/\.zst$/, "");
      if (sources.has(target)) throw unavailable();
      const destination = path.join(staging, target);
      fs.mkdirSync(path.dirname(destination), { recursive: true, mode: 0o700 });
      try { await prefix(source, destination, { header: true }, allowed); }
      catch (error) {
        if (!allowed() || ["ENOSPC", "EMFILE"].includes(error.code)) throw error;
        if (target === selectedPath || target.endsWith(`${nativeId}.jsonl`)) throw unavailable();
        continue;
      }
      sources.set(target, source);
      ready.set(target, { bytes: fs.statSync(destination).size });
    }
    const selection = { ...options, rolloutPath: relative(options.rolloutPath), rolloutPaths: Object.fromEntries(Object.entries(options.rolloutPaths ?? {}).map(([id, file]) => [id, relative(file)])), budget: null,
      onRead(file, request) {
        if (!allowed()) throw unavailable();
        const state = ready.get(file);
        if (!state) throw unavailable();
        if (state.whole || (request.bytes !== undefined && state.bytes >= request.bytes) || (request.ordinal !== undefined && state.ordinal >= request.ordinal)) return;
        throw Object.assign(new Error("Native history range needs decoding."), { materialize: { file, request } });
      },
    };
    for (;;) {
      try {
        const selected = await codexSessionFilesAsync(staging, nativeId, selection);
        return { root: staging, ...selected, sourceRoot: root, sourcePath: file => sources.get(file), dispose: () => fs.rmSync(staging, { recursive: true, force: true }) };
      } catch (error) {
        if (!error.materialize) throw error;
        const { file, request } = error.materialize;
        const source = sources.get(file);
        if (fs.realpathSync(source) !== path.join(originalRoot, path.relative(root, source))) throw unavailable();
        const destination = path.join(staging, file), temporary = `${destination}.range`;
        const previous = ready.get(file);
        try {
          const next = await prefix(source, temporary, request, allowed);
          if (next.bytes >= previous.bytes) fs.renameSync(temporary, destination);
          ready.set(file, { bytes: Math.max(previous.bytes, next.bytes), whole: previous.whole || next.whole, ordinal: Math.max(previous.ordinal ?? -1, next.ordinal ?? -1) });
        } finally { fs.rmSync(temporary, { force: true }); }
      }
    }
  } catch (error) {
    fs.rmSync(staging, { recursive: true, force: true });
    throw error;
  }
}

/** Read a selected session through its existing owner, including native compressed Codex history. */
async function sessionFilesAsync(agent, nativeId, options = {}) {
  const { sessionFiles, selectedSessionFolder } = require("./continue-in-cloud");
  if (agent !== "codex" || !/^[A-Za-z0-9_-]{1,200}$/.test(String(nativeId ?? ""))) return { ...sessionFiles(agent, nativeId, options), dispose() {} };
  if (options.dataDir && options.isolated) {
    if (options.rolloutPaths === null && !options.onlyMain) throw unavailable();
    const env = require("./local-native-state").nativeEnvironment(options.dataDir, options.env ?? process.env);
    return sessionFilesAsync(agent, nativeId, { ...options, dataDir: null, env, rolloutPaths: options.rolloutPaths ?? {} });
  }
  if (!/^[A-Za-z0-9_-]{1,200}$/.test(String(nativeId ?? ""))) throw unavailable();
  const root = (options.env ?? process.env).CODEX_HOME || path.join(options.home ?? os.homedir(), ".codex");
  const found = await codexHistory(root, nativeId, options);
  try {
    if (options.recordedFolder && (!options.isolated || !path.isAbsolute(options.recordedFolder) || path.normalize(options.recordedFolder) !== options.recordedFolder)) throw unavailable();
    if (options.onlyMain && options.folder !== undefined) selectedSessionFolder(path.join(found.root, found.transcript), agent, nativeId, options.folder, options.recordedFolder);
    return found;
  } catch (error) { found.dispose(); throw error; }
}

/** Read only the first native metadata record, without expanding the transcript body. */
async function codexHeader(file, allowed = () => true) {
  const result = await prefix(file, null, { header: true }, allowed);
  return JSON.parse(result.data.toString("utf8"));
}

module.exports = { codexHistory, sessionFilesAsync, codexHeader, NATIVE_RECORD_BYTES };

"use strict";

const { spawn } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { helperPath, helperAvailable } = require("../helper-path");
const { protectedPathsWithin, isProtectedRoot } = require("./protected-paths");
const { AGENT_CONFIG_REFUSAL, agentConfigTarget, isAgentConfigPath } = require("./agent-config-paths");

const FILE_HELPER_TIMEOUT_MS = 30_000;
const CLEANUP_TIMEOUT_MS = 5_000;

class ToolRefusal extends Error {
  constructor(message, remedy) {
    super(message);
    this.name = "ToolRefusal";
    this.remedy = remedy || null;
  }
}

function cleanupRequest(operation, args, token) {
  const target = operation === "copy_path" ? args.to : ["write_file", "append_file", "create_binary_file", "replace_binary_file"].includes(operation) ? args.path : null;
  if (typeof target !== "string") return null;
  const parts = target.split("/").filter(Boolean);
  if (!parts.length) return null;
  return { operation: "cleanup_stage", arguments: { parent: parts.slice(0, -1).join("/") || ".", purpose: operation === "copy_path" ? "copy" : "write", token }, blocked: [] };
}

function cleanupStaging(rootFd, request) {
  if (!request || !helperAvailable()) return Promise.resolve();
  return new Promise((resolve) => {
    const child = spawn(helperPath(), ["files"], { stdio: ["pipe", "ignore", "ignore", rootFd] });
    const timer = setTimeout(() => child.kill("SIGKILL"), CLEANUP_TIMEOUT_MS);
    const done = () => { clearTimeout(timer); resolve(); };
    child.once("error", done);
    child.once("close", done);
    child.stdin.end(JSON.stringify(request));
  });
}

function secureFileOperation(rootFd, operation, args, rootPath) {
  return new Promise((resolve, reject) => {
    if (!Number.isInteger(rootFd) || rootFd < 0) {
      reject(new ToolRefusal("The mounted folder is no longer open. Remove it and choose it again."));
      return;
    }
    if (typeof rootPath !== "string" || !path.isAbsolute(rootPath)) {
      reject(new ToolRefusal("The mounted folder identity is missing. Remove it and choose it again."));
      return;
    }
    if (isProtectedRoot(rootPath)) { reject(new ToolRefusal("This folder is blocked in Settings › This Mac.")); return; }
    if (agentConfigTarget(operation, args)) { reject(new ToolRefusal(AGENT_CONFIG_REFUSAL)); return; }
    const blocked = protectedPathsWithin(rootPath);
    if (!helperAvailable()) {
      reject(new Error("The AgentSky helper is not built. Run `npm run build:helper`."));
      return;
    }
    let trashFd = null;
    try {
      if (operation === "trash_path") trashFd = fs.openSync(path.join(os.homedir(), ".Trash"), fs.constants.O_RDONLY | fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW);
    } catch {
      reject(new ToolRefusal("The Mac Trash is not available. The item was left in place."));
      return;
    }
    const child = spawn(helperPath(), ["files"], { stdio: trashFd === null ? ["pipe", "pipe", "pipe", rootFd] : ["pipe", "pipe", "pipe", rootFd, trashFd] });
    if (trashFd !== null) fs.closeSync(trashFd);
    let stdout = "";
    let stderr = "";
    let settled = false;
    let timedOut = false;
    const token = randomUUID();
    const cleanup = cleanupRequest(operation, args, token);
    const finish = (callback) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      callback();
    };
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, FILE_HELPER_TIMEOUT_MS);
    const resultLimit = operation === "read_binary_file" ? Math.ceil(32 * 1024 * 1024 * 4 / 3) + 4096 : 2 * 1024 * 1024;
    child.stdout.on("data", (chunk) => { stdout = (stdout + chunk).slice(-resultLimit); });
    child.stderr.on("data", (chunk) => { stderr = (stderr + chunk).slice(-2000); });
    child.on("error", (error) => finish(() => reject(error)));
    child.on("close", (code) => {
      const complete = () => finish(() => {
        if (timedOut) {
          reject(new Error("The file operation took too long and was stopped."));
          return;
        }
        let message;
        try {
          message = JSON.parse(stdout.trim().split("\n").filter(Boolean).pop() ?? "null");
        } catch {
          reject(new Error(stderr.trim() || `The file helper exited with status ${code}.`));
          return;
        }
        if (message?.type === "files" && message.ok) resolve(message.result);
        else if (message?.type === "files" && message.code === "refused") reject(Object.assign(new ToolRefusal(message.message, message.remedy), { code: message.code }));
        else reject(new Error(message?.message || stderr.trim() || `The file helper exited with status ${code}.`));
      });
      if (timedOut || code !== 0) void cleanupStaging(rootFd, cleanup).then(complete);
      else complete();
    });
    child.stdin.end(JSON.stringify({ operation, arguments: args, blocked, staging_token: token }));
  });
}

module.exports = { ToolRefusal, secureFileOperation };

/** Stream a download through a held granted root without buffering the file.
 * Each chunk is length-framed; only a final zero frame authorizes native commit.
 * EOF alone (network error, process crash) never publishes a partial file. */
async function secureFileStream(rootFd, relativePath, rootPath, readable, { isCurrent = () => true, replace = false, onCommitAdmission = () => {} } = {}) {
  if (!Number.isInteger(rootFd) || rootFd < 0 || typeof rootPath !== "string" || !path.isAbsolute(rootPath) || isProtectedRoot(rootPath)) throw new ToolRefusal("The granted folder is unavailable.");
  if (isAgentConfigPath(relativePath)) throw new ToolRefusal(AGENT_CONFIG_REFUSAL);
  const revoked = () => Object.assign(new Error("Device authorization changed before the transfer committed."), { code: "required_action" });
  if (!isCurrent()) throw revoked();
  if (!helperAvailable()) throw new Error("The AgentSky helper is not built. Run `npm run build:helper`.");
  const token = randomUUID();
  const cleanup = cleanupRequest("create_binary_file", { path: relativePath }, token);
  const child = spawn(helperPath(), ["files-stream"], { stdio: ["pipe", "pipe", "pipe", rootFd] });
  let stdout = "";
  let stderr = "";
  let stopError = null;
  let idle;
  let committed = false;
  const stop = (error) => {
    if (stopError) return;
    stopError = error;
    child.kill("SIGKILL");
    if (!readable.destroyed) readable.destroy?.();
  };
  const resetIdle = () => {
    clearTimeout(idle);
    idle = setTimeout(() => stop(new Error("The download stopped making progress.")), 60_000);
  };
  child.stdout.on("data", (chunk) => { stdout = (stdout + chunk).slice(-2 * 1024 * 1024); });
  child.stderr.on("data", (chunk) => { stderr = (stderr + chunk).slice(-2000); });
  child.stdin.on("error", (error) => { if (!committed && error.code !== "EPIPE") stop(error); });
  const completion = new Promise((resolve) => {
    child.once("error", (error) => { stop(error); resolve({ error }); });
    child.once("close", (code) => {
      if (code !== 0 && !stopError) {
        let message;
        try { message = JSON.parse(stdout.trim().split("\n").filter(Boolean).pop() ?? "null"); } catch {}
        stop(new ToolRefusal(message?.message || stderr.trim() || "The secure download writer stopped."));
      }
      resolve({ code });
    });
  });
  const watch = setInterval(() => { if (!committed && !isCurrent()) stop(revoked()); }, 100);
  const write = (chunk) => new Promise((resolve, reject) => child.stdin.write(chunk, (error) => error ? reject(error) : resolve()));
  try {
    resetIdle();
    await write(Buffer.from(JSON.stringify({ path: relativePath, blocked: protectedPathsWithin(rootPath), staging_token: token, replace }) + "\n"));
    for await (const chunk of readable) {
      if (stopError) throw stopError;
      if (!isCurrent()) throw revoked();
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      for (let offset = 0; offset < bytes.length; offset += 1024 * 1024) {
        const part = bytes.subarray(offset, offset + 1024 * 1024);
        const length = Buffer.alloc(4);
        length.writeUInt32BE(part.length);
        await write(length);
        await write(part);
        resetIdle();
        if (!isCurrent()) throw revoked();
      }
    }
    if (stopError) throw stopError;
    if (!isCurrent()) throw revoked();
    onCommitAdmission();
    committed = true;
    child.stdin.end(Buffer.alloc(4));
    const ended = await completion;
    if (ended.error) throw ended.error;
    if (stopError) throw stopError;
    let message;
    try { message = JSON.parse(stdout.trim().split("\n").filter(Boolean).pop() ?? "null"); }
    catch { throw new Error(stderr.trim() || "The secure download returned no receipt."); }
    if (message?.type !== "files" || !message.ok) throw new ToolRefusal(message?.message || "The secure download was refused.");
    return { ...message.result, committed: true, receipt: { saved: true, bytes: message.result.bytes } };
  } catch (error) {
    if (error.code === "EPIPE") {
      await completion;
      try {
        const message = JSON.parse(stdout.trim().split("\n").filter(Boolean).pop() ?? "null");
        if (message?.type === "files" && !message.ok) error = new ToolRefusal(message.message);
      } catch {}
      if (stopError?.code === "EPIPE" || stopError instanceof ToolRefusal) stopError = error;
    }
    stop(error);
    await completion;
    await cleanupStaging(rootFd, cleanup);
    throw stopError ?? error;
  } finally {
    clearInterval(watch);
    clearTimeout(idle);
  }
}

module.exports.secureFileStream = secureFileStream;

function snapshotPaths(rootFd, rootPath, relativeFiles, maxFiles) {
  if (!Number.isInteger(rootFd) || rootFd < 0 || typeof rootPath !== "string" || !path.isAbsolute(rootPath) || isProtectedRoot(rootPath)) throw new ToolRefusal("The snapshot source is not an authorized open folder.");
  if (!Number.isInteger(maxFiles) || maxFiles < 1 || maxFiles > 200_000 || !Array.isArray(relativeFiles) || relativeFiles.length > maxFiles) throw new ToolRefusal("The snapshot has too many files.");
  const blocked = protectedPathsWithin(rootPath).map((item) => item.normalize("NFC").toLocaleLowerCase("en-US"));
  const check = (relative) => {
    if (typeof relative !== "string" || !relative || path.isAbsolute(relative) || relative.includes("\0") || relative.length > 4096 || relative.split("/").some((part) => !part || part === "." || part === "..")) throw new ToolRefusal("Use normalized paths relative to the open snapshot folder.");
    const key = relative.normalize("NFC").toLocaleLowerCase("en-US");
    if (key.split("/").includes("com.apple.tcc") || blocked.some((item) => key === item || key.startsWith(item + "/"))) throw new ToolRefusal("That protected folder is never available through This Mac.");
  };
  relativeFiles.forEach(check);
  return check;
}

const snapshotCurrent = (isCurrent) => {
  if (!isCurrent()) throw Object.assign(new Error("Device authorization changed before the snapshot was published."), { code: "required_action" });
};

async function snapshotViaProc(rootFd, destinationFd, relativeFiles, { isCurrent, maxFiles, maxBytes, regularFilesOnly, checkPath, byteLimits }) {
  const state = { files: 0, bytes: 0, completed: new Set() };
  const flags = fs.constants.O_RDONLY | fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW;
  const under = (fd, name) => `/proc/self/fd/${fd}/${name}`;
  const parent = (root, parts, create = false) => {
    let held = fs.openSync(`/proc/self/fd/${root}`, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY);
    try {
      for (const part of parts) {
        if (create) { try { fs.mkdirSync(under(held, part), { mode: 0o700 }); } catch (error) { if (error.code !== "EEXIST") throw error; } }
        const next = fs.openSync(under(held, part), flags);
        fs.closeSync(held); held = next;
      }
      return held;
    } catch (error) { fs.closeSync(held); throw error; }
  };
  const read = (fd, buffer) => new Promise((resolve, reject) => fs.read(fd, buffer, 0, buffer.length, null, (error, bytes) => error ? reject(error) : resolve(bytes)));
  const write = (fd, buffer, offset, length) => new Promise((resolve, reject) => fs.write(fd, buffer, offset, length, null, (error, bytes) => error ? reject(error) : resolve(bytes)));
  const copy = async (parts) => {
    snapshotCurrent(isCurrent);
    const relative = parts.join("/");
    if (state.completed.has(relative)) return;
    checkPath(relative);
    const sourceParent = parent(rootFd, parts.slice(0, -1));
    let targetParent;
    try {
      targetParent = parent(destinationFd, parts.slice(0, -1), true);
      const name = parts.at(-1);
      const source = under(sourceParent, name);
      const target = under(targetParent, name);
      const info = fs.lstatSync(source, { bigint: true });
      if (regularFilesOnly && !info.isFile()) throw new ToolRefusal("Only regular files can be snapshotted.");
      if (info.isDirectory()) {
        const sourceDir = fs.openSync(source, flags);
        let targetDir;
        try {
          try { fs.mkdirSync(target, { mode: 0o700 }); } catch (error) { if (error.code !== "EEXIST") throw error; }
          targetDir = fs.openSync(target, flags);
          for (const child of fs.readdirSync(`/proc/self/fd/${sourceDir}`)) await copy([...parts, child]);
          fs.fchmodSync(targetDir, Number(info.mode & 0o777n));
          fs.futimesSync(targetDir, Number(info.atimeNs) / 1e9, Number(info.mtimeNs) / 1e9);
        } finally { fs.closeSync(sourceDir); if (targetDir !== undefined) fs.closeSync(targetDir); }
      } else {
        if (state.files >= maxFiles) throw Object.assign(new ToolRefusal("The snapshot has too many files."), { code: "folder_too_large" });
        if (info.isSymbolicLink()) fs.symlinkSync(fs.readlinkSync(source, { encoding: "buffer" }), target);
        else if (info.isFile()) {
          const sourceFile = fs.openSync(source, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK | fs.constants.O_NOFOLLOW);
          let targetFile;
          try {
            const before = fs.fstatSync(sourceFile, { bigint: true });
            if (!before.isFile()) throw new ToolRefusal("Only regular files can be snapshotted.");
            const limit = Object.hasOwn(byteLimits, relative) ? byteLimits[relative] : undefined;
            if (limit !== undefined && BigInt(limit) > before.size) throw Object.assign(new ToolRefusal("The source is shorter than its selected prefix."), { code: "file_changed" });
            const expected = limit === undefined ? before.size : BigInt(limit);
            if (expected > BigInt(maxBytes - state.bytes)) throw new ToolRefusal("The snapshot exceeds its byte limit.");
            targetFile = fs.openSync(target, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW, 0o600);
            fs.fchmodSync(targetFile, Number(before.mode & 0o777n));
            const buffer = Buffer.alloc(64 * 1024);
            let total = 0;
            for (;;) {
              snapshotCurrent(isCurrent);
              if (limit !== undefined && total === limit) break;
              const bytes = await read(sourceFile, limit === undefined ? buffer : buffer.subarray(0, Math.min(buffer.length, limit - total)));
              snapshotCurrent(isCurrent);
              if (!bytes) {
                if (limit !== undefined) throw Object.assign(new ToolRefusal("The source ended before its selected prefix."), { code: "file_changed" });
                break;
              }
              if (state.bytes + bytes > maxBytes) throw new ToolRefusal("The snapshot exceeds its byte limit.");
              let offset = 0;
              while (offset < bytes) { snapshotCurrent(isCurrent); const written = await write(targetFile, buffer, offset, bytes - offset); if (!written) throw new Error("Could not finish the snapshot write."); offset += written; }
              total += bytes; state.bytes += bytes;
            }
            const after = fs.fstatSync(sourceFile, { bigint: true });
            if (before.size !== after.size || BigInt(total) !== expected || before.mtimeNs !== after.mtimeNs) throw Object.assign(new ToolRefusal("A file changed during the snapshot."), { code: "file_changed" });
            fs.futimesSync(targetFile, Number(before.atimeNs) / 1e9, Number(before.mtimeNs) / 1e9);
            fs.fsyncSync(targetFile);
          } finally { fs.closeSync(sourceFile); if (targetFile !== undefined) fs.closeSync(targetFile); }
        } else throw new ToolRefusal("Special files cannot be snapshotted.");
        state.files += 1;
      }
      state.completed.add(relative);
    } finally { fs.closeSync(sourceParent); if (targetParent !== undefined) fs.closeSync(targetParent); }
  };
  for (const relative of relativeFiles) await copy(relative.split("/"));
  snapshotCurrent(isCurrent);
  return { files: state.files, bytes: state.bytes };
}

/** Private fd-anchored snapshot for archive writers and browser uploads.
 * Optional byte and regular-file limits bound uploads; archive defaults
 * preserve literal links and stream files without a whole-file/base64 cap. */
async function secureFileSnapshot(rootFd, rootPath, relativeFiles, destination, { isCurrent = () => true, maxFiles = 200_000, maxBytes = Number.MAX_SAFE_INTEGER, regularFilesOnly = false, byteLimits = {} } = {}) {
  const checkPath = snapshotPaths(rootFd, rootPath, relativeFiles, maxFiles);
  return snapshotCopy(rootFd, relativeFiles, destination, { isCurrent, maxFiles, maxBytes, regularFilesOnly, byteLimits, checkPath, blocked: protectedPathsWithin(rootPath) });
}

async function snapshotCopy(rootFd, relativeFiles, destination, { isCurrent, maxFiles, maxBytes, regularFilesOnly, byteLimits, checkPath, blocked }) {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 0 || typeof regularFilesOnly !== "boolean") throw new ToolRefusal("Invalid snapshot limits.");
  if (!byteLimits || typeof byteLimits !== "object" || Array.isArray(byteLimits)) throw new ToolRefusal("Invalid snapshot prefix limits.");
  const prefixes = Object.keys(byteLimits).length > 0;
  if (prefixes && !regularFilesOnly) throw new ToolRefusal("Snapshot prefixes require regular files.");
  for (const [name, limit] of Object.entries(byteLimits)) {
    if (!relativeFiles.includes(name) || !Number.isSafeInteger(limit) || limit <= 0) throw new ToolRefusal("Invalid snapshot prefix limit.");
  }
  snapshotCurrent(isCurrent);
  if (!fs.fstatSync(rootFd).isDirectory()) throw new ToolRefusal("The snapshot source is no longer an open folder.");
  const destinationFd = fs.openSync(destination, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW);
  try {
    if (fs.fstatSync(destinationFd).dev === fs.fstatSync(rootFd).dev && fs.fstatSync(destinationFd).ino === fs.fstatSync(rootFd).ino) throw new ToolRefusal("The snapshot destination must be separate from its source.");
    if (fs.readdirSync(process.platform === "linux" ? `/proc/self/fd/${destinationFd}` : destination).length) throw new ToolRefusal("The snapshot destination must be empty.");
    if (process.platform === "linux") return await snapshotViaProc(rootFd, destinationFd, relativeFiles, { isCurrent, maxFiles, maxBytes, regularFilesOnly, checkPath, byteLimits });
    if (process.platform !== "darwin" || !helperAvailable()) throw new Error("The secure snapshot helper is unavailable on this platform.");
    return await new Promise((resolve, reject) => {
      const child = spawn(helperPath(), ["files", ...(prefixes ? ["--snapshot-prefix-v1"] : [])], { stdio: ["pipe", "pipe", "pipe", rootFd, destinationFd] });
      let stdout = ""; let stderr = ""; let stopped = null; let idle; let capabilityTimer; let acknowledged = !prefixes;
      const unsupported = () => Object.assign(new Error("This file helper cannot safely copy native history prefixes. Update AgentSky and try again."), { code: "required_action" });
      const stop = (error) => { if (!stopped) { stopped = error; child.kill("SIGKILL"); } };
      const progress = () => { clearTimeout(idle); idle = setTimeout(() => stop(new Error("The snapshot stopped making progress.")), 60_000); };
      progress();
      const watch = setInterval(() => { try { snapshotCurrent(isCurrent); } catch (error) { stop(error); } }, 100);
      child.stdout.setEncoding("utf8");
      child.stdout.on("data", (chunk) => {
        stdout += chunk; progress();
        if (acknowledged || stopped) { stdout = stdout.slice(-2 * 1024 * 1024); return; }
        const end = stdout.indexOf("\n");
        if (end > 4096 || (end < 0 && stdout.length > 4096)) { stop(unsupported()); return; }
        if (end < 0) return;
        try {
          const ack = JSON.parse(stdout.slice(0, end));
          if (ack?.type !== "files-capabilities" || ack.snapshot_prefix !== 1 || Object.keys(ack).length !== 2) throw unsupported();
          acknowledged = true; clearTimeout(capabilityTimer); send();
        } catch (error) { stop(error.code === "required_action" ? error : unsupported()); }
      });
      child.stderr.on("data", (chunk) => { stderr = (stderr + chunk).slice(-2000); });
      child.once("error", (error) => stop(error));
      child.stdin.on("error", (error) => stop(error));
      child.once("close", () => {
        clearInterval(watch); clearTimeout(idle); clearTimeout(capabilityTimer);
        if (!acknowledged && !stopped) stopped = unsupported();
        if (stopped) { reject(stopped); return; }
        try {
          snapshotCurrent(isCurrent);
          const message = JSON.parse(stdout.trim().split("\n").filter(Boolean).pop() ?? "null");
          if (message?.type !== "files" || !message.ok) throw Object.assign(new ToolRefusal(message?.message || stderr.trim() || "The snapshot failed."), { code: message?.code ?? "snapshot_failed" });
          resolve(message.result);
        } catch (error) { reject(error); }
      });
      function send() {
        try {
          snapshotCurrent(isCurrent);
          child.stdin.end(JSON.stringify({ operation: "snapshot_paths", arguments: { paths: relativeFiles, max_files: maxFiles, max_bytes: maxBytes, regular_files_only: regularFilesOnly, ...(prefixes ? { byte_limits: byteLimits } : {}) }, blocked }));
        } catch (error) { stop(error); }
      }
      if (prefixes) capabilityTimer = setTimeout(() => stop(unsupported()), 3000);
      else send();
    });
  } finally { fs.closeSync(destinationFd); }
}

module.exports.secureFileSnapshot = secureFileSnapshot;

/** Snapshot only the existing native collector's selected conversation and lineage.
 * Unlike the generic folder tool, this owner never accepts a caller's file list. */
async function secureNativeCheckpointSnapshot(agent, nativeId, selection, destination, { isCurrent = () => true } = {}) {
  const { sessionFilesAsync } = require("../local-codex-history");
  snapshotCurrent(isCurrent);
  const { env, home, dataDir, isolated, folder, recordedFolder, bounded, rolloutPath, rolloutPaths } = selection;
  const found = await sessionFilesAsync(agent, nativeId, { env, home, dataDir, isolated, folder, recordedFolder, bounded, rolloutPath, rolloutPaths, onlyMain: false, allowed: isCurrent });
  let descriptor;
  const changed = () => Object.assign(new ToolRefusal("This chat's native history changed while it was being copied. Try again."), { code: "file_changed" });
  try {
    const root = fs.realpathSync(found.root);
    if (!fs.lstatSync(found.root).isDirectory()) throw changed();
    if (dataDir && isolated) {
      const source = found.sourceRoot ?? found.root;
      const relative = path.relative(dataDir, source);
      if (path.isAbsolute(relative) || relative.split(path.sep).includes("..") || fs.realpathSync(source) !== path.join(fs.realpathSync(dataDir), relative)) throw changed();
    }
    descriptor = fs.openSync(root, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW);
    const held = fs.fstatSync(descriptor);
    const current = () => {
      snapshotCurrent(isCurrent);
      const now = fs.lstatSync(root);
      if (!now.isDirectory() || now.dev !== held.dev || now.ino !== held.ino || fs.realpathSync(found.root) !== root) throw changed();
      return true;
    };
    const checkPath = relative => {
      if (typeof relative !== "string" || path.isAbsolute(relative) || relative.includes("\0") || relative.length > 4096 || relative.split("/").some(part => !part || part === "." || part === "..")) throw changed();
      const parts = relative.split("/");
      if (agent === "codex") {
        if (!["sessions", "archived_sessions"].includes(parts[0]) || !/^rollout-.*\.jsonl$/.test(parts.at(-1)) || !Object.hasOwn(found.byteLimits ?? {}, relative)) throw changed();
      } else if (agent !== "claude_code" || parts[0] !== "projects" || !(parts.length === 3 && parts[2] === `${nativeId}.jsonl` || parts.length > 3 && parts[2] === nativeId)) throw changed();
    };
    if (found.files.length > 20_000 || new Set(found.files).size !== found.files.length) throw changed();
    found.files.forEach(checkPath);
    const before = found.files.map(relative => {
      const file = path.join(root, relative), stat = fs.lstatSync(file, { bigint: true });
      if (!stat.isFile() || fs.realpathSync(file) !== file) throw changed();
      return stat;
    });
    await snapshotCopy(descriptor, found.files, destination, { isCurrent: current, maxFiles: 20_000, maxBytes: 256 * 1024 * 1024, regularFilesOnly: true, byteLimits: found.byteLimits ?? {}, checkPath, blocked: [] });
    current();
    for (let index = 0; index < found.files.length; index++) {
      const after = fs.lstatSync(path.join(root, found.files[index]), { bigint: true }), prior = before[index];
      if (!after.isFile() || after.dev !== prior.dev || after.ino !== prior.ino || after.size !== prior.size || after.mtimeNs !== prior.mtimeNs || after.ctimeNs !== prior.ctimeNs) throw changed();
    }
    const verified = await sessionFilesAsync(agent, nativeId, {
      env: agent === "codex" ? { CODEX_HOME: destination } : { CLAUDE_CONFIG_DIR: destination },
      rolloutPath: found.transcript, rolloutPaths: found.threads, allowed: current,
    });
    try {
      if (JSON.stringify(verified.files) !== JSON.stringify(found.files) || JSON.stringify(verified.byteLimits ?? {}) !== JSON.stringify(found.byteLimits ?? {}) || verified.transcript !== found.transcript) throw changed();
      current();
      return { root: destination, files: verified.files, transcript: verified.transcript, byteLimits: verified.byteLimits, threads: verified.threads, segments: verified.segments };
    } finally { verified.dispose(); }
  } finally {
    if (descriptor !== undefined) fs.closeSync(descriptor);
    found.dispose();
  }
}

module.exports.secureNativeCheckpointSnapshot = secureNativeCheckpointSnapshot;

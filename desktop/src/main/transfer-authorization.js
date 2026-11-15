"use strict";

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { Readable } = require("node:stream");
const { ApiError } = require("./api");
const { secureFileStream, secureFileOperation } = require("./local-tools/secure-files");

const localTurns = new WeakSet();

/** Captures a local CLI turn's existing folder and revocable lifetime for the native writer, without lending network credentials. */
function localTurnTransfer({ folder, workspace = null, isCurrent, admissionCurrent, hostOptions = null }) {
  const { isProtectedRoot } = require("./local-tools/protected-paths");
  if (typeof isCurrent !== "function" || typeof admissionCurrent !== "function") throw new Error("A current local turn is required.");
  const hostToken = hostOptions?.context?.bearerToken;
  const hostAuthorization = JSON.stringify(hostOptions?.authorization);
  if (hostOptions && hostOptions.context?.workspace !== workspace) throw new Error("The local turn belongs to a different workspace.");
  const root = fs.realpathSync(folder);
  const identity = fs.statSync(root);
  if (!identity.isDirectory() || isProtectedRoot(root)) throw new Error("The local turn folder is unavailable.");
  const within = (file) => file === root || file.startsWith(root + path.sep);
  const current = () => {
    try {
      const named = fs.statSync(folder);
      if (hostOptions) assertTransfer(hostOptions);
      return isCurrent() && (!hostOptions || hostOptions.context.workspace === workspace && hostOptions.context.bearerToken === hostToken && JSON.stringify(hostOptions.authorization) === hostAuthorization) && fs.realpathSync(folder) === root && named.dev === identity.dev && named.ino === identity.ino && !isProtectedRoot(root);
    } catch { return false; }
  };
  const options = Object.freeze({
    isCurrent: current,
    admissionCurrent: async () => current() && await admissionCurrent() && current(),
    folderRoots: Object.freeze([root]),
    pathAllowed: (file) => {
      try { const canonical = fs.realpathSync(file); return current() && within(canonical) && !isProtectedRoot(canonical) && (!hostOptions || hostOptions.pathAllowed?.(canonical) === true); } catch { return false; }
    },
  });
  localTurns.add(options);
  return options;
}

function assertTransfer(options, file) {
  if (localTurns.has(options)) {
    if (!options.isCurrent() || file !== undefined && !options.pathAllowed(fs.existsSync(file) ? file : path.dirname(file))) throw new ApiError(403, "required_action", "The local turn folder or authorization changed.");
    return;
  }
  if (!options) return;
  if (typeof options.isCurrent !== "function" || !options.isCurrent() || !options.authorization || !options.context || typeof options.context.bearerToken !== "string" || !Object.hasOwn(options.context, "workspace")) {
    throw new ApiError(409, "required_action", "Device authorization changed. Renew access before continuing this transfer.");
  }
  if (typeof options.destinationAllowed === "function" && !options.destinationAllowed(options.context.workspace)) throw new ApiError(403, "required_action", "This workspace is outside the device authorization.");
  if (file !== undefined && (typeof options.pathAllowed !== "function" || !options.pathAllowed(fs.existsSync(file) ? file : path.dirname(file)))) {
    throw new ApiError(403, "required_action", "This file is outside the authorized folders.");
  }
}

function transferHeaders(api, extra, apiPath, options) {
  if (localTurns.has(options)) throw new ApiError(403, "required_action", "Local turn authorization cannot read workspace files.");
  assertTransfer(options);
  return api.headers(extra, apiPath, options?.context.workspace, options?.context.bearerToken);
}

async function withTransferRoot(target, options, save) {
  assertTransfer(options, target);
  if (!path.isAbsolute(target) || path.normalize(target) !== target) throw new ApiError(400, "invalid_path", "Choose a normalized absolute destination.");
  const rootPath = options.folderRoots?.filter((root) => {
    if (typeof root !== "string" || !path.isAbsolute(root)) return false;
    const relative = path.relative(root, target);
    return relative && relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
  }).sort((a, b) => b.length - a.length)[0];
  if (!rootPath) throw new ApiError(403, "required_action", "The destination has no authorized folder.");
  const root = fs.openSync(rootPath, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW);
  try {
    const opened = fs.fstatSync(root);
    const named = fs.statSync(rootPath);
    assertTransfer(options, target);
    if (opened.dev !== named.dev || opened.ino !== named.ino) throw new ApiError(409, "required_action", "The authorized folder changed before saving.");
    await save(root, path.relative(rootPath, target), rootPath);
  } finally {
    fs.closeSync(root);
  }
  return target;
}

/** Reads a regular binary upload source beneath its actual authorized root. */
async function readTransfer(file, options) {
  if (!options) return fs.promises.readFile(file);
  let bytes;
  await withTransferRoot(file, options, async (root, relative, rootPath) => {
    assertTransfer(options, file);
    const result = await secureFileOperation(root, "read_binary_file", { path: relative, max_bytes: 32 * 1024 * 1024 }, rootPath);
    assertTransfer(options, file);
    if (result.truncated || typeof result.base64 !== "string") throw new ApiError(413, "file_too_large", "This upload needs the resumable file transfer.");
    bytes = Buffer.from(result.base64, "base64");
    if (bytes.length !== result.bytes) throw new ApiError(502, "read_failed", "The upload file could not be read completely.");
  });
  return bytes;
}

/** Streams a download into native staging and admits its commit only while authorization remains current. */
async function saveTransferStream(target, readable, options, { replace = false, isCurrent = () => true, onCommitAdmission } = {}) {
  try {
    return await withTransferRoot(target, options, (root, relative, rootPath) => secureFileStream(root, relative, rootPath, readable, {
      replace,
      onCommitAdmission,
      isCurrent: () => {
        try { assertTransfer(options, target); return isCurrent() === true; } catch { return false; }
      },
    }));
  } finally { readable.destroy?.(); }
}

/** Validate a file reference before opening its authenticated workspace stream. */
function fileSourceFields({ fileId, sizeBytes, sha256 }) {
  if (typeof fileId !== "string" || !/^file_[A-Za-z0-9_-]{1,160}$/.test(fileId) || !Number.isSafeInteger(sizeBytes) || sizeBytes < 0 || typeof sha256 !== "string" || !/^[a-f0-9]{64}$/.test(sha256)) throw new ApiError(400, "invalid_file", "Provide a workspace file id, exact sizeBytes and lowercase SHA-256.");
  return { fileId, sizeBytes, sha256 };
}

/** A bounded workspace-file stream whose integrity must pass before the native
 * writer receives its commit frame. A mismatch never publishes partial bytes. */
async function verifiedWorkspaceFile(api, source, options, signature = null) {
  if (localTurns.has(options)) throw new ApiError(403, "required_action", "Local turn authorization cannot read workspace files.");
  const { fileId, sizeBytes, sha256 } = fileSourceFields(source);
  if (!options || !api) throw new ApiError(403, "required_action", "A workspace file transfer requires current device authorization.");
  assertTransfer(options);
  const input = await require("./library").workspaceFileStream(api, fileId, options);
  const readable = Readable.from((async function* () {
    const hash = crypto.createHash("sha256");
    let total = 0;
    let prefix = Buffer.alloc(0);
    try {
      for await (const chunk of input) {
        assertTransfer(options);
        const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        total += bytes.length;
        if (total > sizeBytes) throw new ApiError(409, "file_changed", "The workspace file exceeds its expected size.");
        hash.update(bytes);
        if (signature && prefix.length < signature.length) {
          prefix = Buffer.concat([prefix, bytes.subarray(0, signature.length - prefix.length)]);
          if (prefix.length === signature.length && !prefix.equals(signature)) throw new ApiError(400, "invalid_file", "The workspace file is not the requested format.");
        }
        yield bytes;
      }
      assertTransfer(options);
      if (total !== sizeBytes || hash.digest("hex") !== sha256 || (signature && !prefix.equals(signature))) throw new ApiError(409, "file_changed", "The workspace file does not match its expected bytes and SHA-256.");
    } finally { input.destroy(); }
  })());
  readable.once("close", () => input.destroy());
  return readable;
}

module.exports = { localTurnTransfer, assertTransfer, transferHeaders, withTransferRoot, readTransfer, saveTransferStream, fileSourceFields, verifiedWorkspaceFile };

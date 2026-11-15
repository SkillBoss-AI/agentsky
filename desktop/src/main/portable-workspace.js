"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { isUtf8 } = require("node:buffer");
const { Readable } = require("node:stream");
const { pipeline } = require("node:stream/promises");
const { createGzip } = require("node:zlib");
const { collectSessionFiles, workspaceState, importLayout, tarHeader, tarPadding, TAR_END, redactImportSecretValues, importPathAllowed, importFileType, instructionPaths, loadedSkills, skillFiles, touchedPaths, resourceName } = require("./import-files");
const { isProtectedRoot } = require("./local-tools/protected-paths");
const { secureFileSnapshot } = require("./local-tools/secure-files");

const PLATFORM = { name: "AgentSky", ownHost: /(^|\.)(agentsky\.dev|asteroidbelt\.ai)$/i, notesDir: ".agentsky-import" };
const MAX_TEXT_BYTES = 10 * 1024 * 1024;

async function redactLargeText(target, guard) {
  const sample = Buffer.alloc(8192);
  const input = fs.openSync(target, "r");
  let bytes;
  try { bytes = fs.readSync(input, sample, 0, sample.length, 0); } finally { fs.closeSync(input); }
  const type = importFileType(target);
  if (type && type.kind !== "text") return;
  if (sample.subarray(0, bytes).includes(0) || !type && !isUtf8(sample.subarray(0, bytes))) return;
  const temporary = `${target}.redacted`;
  const output = fs.openSync(temporary, "wx", 0o600);
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let pending = "";
  const write = (line) => {
    const masked = redactImportSecretValues(line);
    if (masked.hits["private key"]) throw new Error("A large text file contains private-key material. Remove the credential before continuing in the cloud.");
    const data = Buffer.from(masked.text);
    for (let offset = 0; offset < data.length;) offset += fs.writeSync(output, data, offset, data.length - offset);
  };
  try {
    for await (const chunk of fs.createReadStream(target)) {
      guard();
      pending += decoder.decode(chunk, { stream: true });
      let end;
      while ((end = pending.indexOf("\n")) !== -1) { write(pending.slice(0, end + 1)); pending = pending.slice(end + 1); }
      if (pending.length > MAX_TEXT_BYTES) throw new Error("A text line is too large to redact safely. Split that line before continuing in the cloud.");
    }
    pending += decoder.decode();
    write(pending);
    fs.closeSync(output);
    fs.renameSync(temporary, target);
  } catch (error) {
    try { fs.closeSync(output); } catch {}
    fs.rmSync(temporary, { force: true });
    throw error;
  }
}

/** Applies the existing import overlay and redaction to a held, private file snapshot. */
async function preparePortableSnapshot(snapshot, sourceRoot, files, context, { isCurrent, pathAllowed }) {
  const guard = () => {
    if (!isCurrent() || (pathAllowed && !pathAllowed(sourceRoot))) throw Object.assign(new Error("Mac authorization changed before the folder was copied."), { code: "required_action" });
  };
  guard();
  files = files.filter(file => file !== ".mcp.json");
  fs.rmSync(path.join(snapshot, ".mcp.json"), { force: true });
  const allowed = (value) => isCurrent() && !isProtectedRoot(value) && (!pathAllowed || pathAllowed(value));
  const touched = touchedPaths(context.records ?? [], sourceRoot, context.home);
  const skills = loadedSkills(context.records ?? [], touched, sourceRoot, context.home, allowed);
  const auxiliary = [
    ...instructionPaths(sourceRoot, context.harness, context.home, allowed).map(file => ({ path: file, name: resourceName(file, sourceRoot, context.home) })),
    ...skills.found.flatMap(skill => skillFiles(skill, allowed)),
  ].filter(file => !file.path.startsWith(`${sourceRoot}${path.sep}`) && importPathAllowed(file.path));
  const inside = (value) => value === snapshot || value.startsWith(`${snapshot}${path.sep}`);
  const collected = collectSessionFiles([], {
    cwd: snapshot, home: path.join(snapshot, ".import-home"), harness: context.harness,
    budget: 32 * 1024 * 1024, pathAllowed: inside,
  });
  const resources = collected.lines.flatMap((line) => {
    const record = JSON.parse(line);
    return record.type === "import.resource" ? [{ name: record.name, mediaType: record.media_type, data: Buffer.from(record.data, "base64") }] : [];
  }).filter((file) => file.name !== "agentsky/workspace.json");
  let auxiliaryBytes = 0;
  let plannedBytes = 0;
  const groups = new Map();
  for (const file of auxiliary) {
    guard();
    if (!allowed(file.path)) continue;
    const real = fs.realpathSync(file.path);
    if (!allowed(real) || !importPathAllowed(real)) continue;
    const size = fs.statSync(real).size;
    if (size > MAX_TEXT_BYTES || plannedBytes + size > 32 * 1024 * 1024) {
      context.leftOut.push({ path: file.name, reason: "over the context upload budget" });
      continue;
    }
    plannedBytes += size;
    const parent = path.dirname(real);
    if (!groups.has(parent)) groups.set(parent, []);
    groups.get(parent).push({ ...file, real });
  }
  for (const [parent, group] of groups) {
    guard();
    const temporary = fs.mkdtempSync(path.join(path.dirname(snapshot), "context-"));
    const fd = fs.openSync(parent, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW);
    try {
      await secureFileSnapshot(fd, parent, [...new Set(group.map(file => path.basename(file.real)))], temporary, { isCurrent: () => isCurrent() && group.every(file => allowed(file.path) && allowed(file.real)), regularFilesOnly: true, maxBytes: 32 * 1024 * 1024 });
      for (const file of group) {
        guard();
        const target = path.join(temporary, path.basename(file.real));
        const size = fs.statSync(target).size;
        if (size > MAX_TEXT_BYTES || auxiliaryBytes + size > 32 * 1024 * 1024) {
          context.leftOut.push({ path: file.name, reason: "over the context upload budget" });
          continue;
        }
        const data = fs.readFileSync(target);
        auxiliaryBytes += size;
        resources.push({ name: file.name, mediaType: "application/octet-stream", data: isUtf8(data) && !data.includes(0) ? Buffer.from(redactImportSecretValues(data.toString("utf8")).text) : data });
      }
    } finally { fs.closeSync(fd); fs.rmSync(temporary, { recursive: true, force: true }); }
  }
  const { manifest } = workspaceState(sourceRoot, context.harness, skills, context.home, context.title ?? null, allowed);
  resources.push({ name: "agentsky/workspace.json", mediaType: "application/json", data: Buffer.from(redactImportSecretValues(JSON.stringify(manifest)).text) });
  if (context.leftOut?.length) resources.push({ name: "agentsky/omitted.json", mediaType: "application/json", data: Buffer.from(JSON.stringify(context.leftOut)) });
  for (const file of files) {
    guard();
    const target = path.join(snapshot, file);
    const stat = fs.lstatSync(target);
    if (!stat.isFile()) throw new Error("A portable workspace must contain regular files only.");
    if (stat.size > MAX_TEXT_BYTES) { await redactLargeText(target, guard); continue; }
    const data = fs.readFileSync(target);
    if (data.subarray(0, 8000).includes(0) || !isUtf8(data)) continue;
    const masked = redactImportSecretValues(data.toString("utf8"));
    if (Object.keys(masked.hits).length) fs.writeFileSync(target, masked.text);
  }
  const layout = importLayout(resources, sourceRoot, PLATFORM, { files: files.length, paths: new Set(files) });
  const written = new Set(files);
  for (const [relative, data] of layout?.entries ?? []) {
    guard();
    const target = path.resolve(snapshot, relative);
    if (!inside(target)) throw new Error("The import overlay contains an invalid path.");
    fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
    fs.writeFileSync(target, data, { mode: 0o600 });
    written.add(relative);
  }
  guard();
  return [...written];
}

/** Streams a snapshot using the import owner's deterministic tar layout, so a retry keeps its upload identity. */
async function packPortableArchive(snapshot, files, archive, isCurrent) {
  const guard = () => { if (!isCurrent()) throw Object.assign(new Error("Mac authorization changed before the folder was copied."), { code: "required_action" }); };
  const entries = async function* () {
    for (const file of files) {
      guard();
      const target = path.join(snapshot, file);
      const size = fs.statSync(target).size;
      yield tarHeader(file, size);
      let written = 0;
      for await (const chunk of fs.createReadStream(target)) { guard(); written += chunk.length; yield chunk; }
      if (written !== size) throw new Error("The private workspace snapshot changed while it was packed.");
      yield tarPadding(size);
    }
    yield TAR_END;
  };
  await pipeline(Readable.from(entries()), createGzip({ level: 6 }), fs.createWriteStream(archive, { mode: 0o600 }));
  guard();
}

module.exports = { preparePortableSnapshot, packPortableArchive };

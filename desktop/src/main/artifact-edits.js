"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { readWorkspaces } = require("./threads");
const { secureFileOperation } = require("./local-tools/secure-files");
const { markDownloaded } = require("./quarantine");

const { ApiError } = require("./api");
const { contentTypeFor } = require("./artifact-formats");
const { mediaTypeForName } = require("./web-file-readers");

const ARTIFACT_ID = /^[A-Za-z0-9_-]{1,80}$/;
const REQUEST_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FORMAT_ID = /^[a-z]{1,20}$/;
const WORKSPACE_KEY = /^[a-f0-9]{64}$/;
const UPLOAD_MAX = 15 * 1024 * 1024;
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;
const DRAFT_NAMES = { word: "document-draft.docx", sheet: "spreadsheet-draft.xlsx", slides: "presentation-draft.pptx" };
const ARCHIVE_TYPES = { ".zip": "application/zip", ".gz": "application/gzip", ".tgz": "application/gzip" };

function refuse(code, message, status) {
  return Object.assign(new Error(message), { code, status });
}

function artifactPath(artifactId, tail = "") {
  if (!ARTIFACT_ID.test(String(artifactId))) throw refuse("invalid_artifact", "That artifact cannot be opened.");
  return `/library/artifacts/${encodeURIComponent(artifactId)}${tail}`;
}

function positive(value) {
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? number : null;
}

/** The media type a file from this Mac is saved under, from its name. */
function uploadType(name) {
  return mediaTypeForName(String(name)) ?? ARCHIVE_TYPES[path.extname(String(name)).toLowerCase()] ?? contentTypeFor(String(name)).split(";", 1)[0];
}

/**
 * The body of a save: the version the draft was based on, the request's own
 * id (the same id on a retry lands on the same save), and exactly one of the
 * new text, the new HTML, the new Word document (base64), the new spreadsheet
 * or presentation (`office`, base64) or the version to restore.
 */
function saveRequest({ revision, requestId, text, html, docx, office, restoreRevision }) {
  const base = positive(revision);
  if (!base || !REQUEST_ID.test(String(requestId))) throw refuse("invalid_save", "That save is not valid.");
  const restored = restoreRevision === undefined || restoreRevision === null ? null : positive(restoreRevision);
  const given = [typeof text === "string", typeof html === "string", typeof docx === "string", typeof office === "string", restored !== null].filter(Boolean).length;
  if (given !== 1 || (restoreRevision !== undefined && restoreRevision !== null && restored === null)) throw refuse("invalid_save", "That save is not valid.");
  const head = { revision: String(base), requestId: String(requestId) };
  if (restored !== null) return { ...head, restoreRevision: String(restored) };
  for (const [field, bytes] of [["docx", docx], ["office", office]]) {
    if (typeof bytes !== "string") continue;
    if (!BASE64.test(bytes)) throw refuse("invalid_save", "That save is not valid.");
    return { ...head, [field]: bytes };
  }
  return typeof text === "string" ? { ...head, text } : { ...head, html };
}

/** One file as the upload form the consumer app takes: `file`, `requestId` and, when placed in a workspace, its key. */
function uploadMultipart({ name, mediaType, bytes, requestId, workspace, sessionId }, boundary = `----agentsky${crypto.randomBytes(12).toString("hex")}`) {
  const filename = String(name).replace(/[\r\n]/g, " ").replace(/"/g, "%22");
  const field = (key, value) => Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${key}"\r\n\r\n${value}\r\n`, "utf8");
  const parts = [
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: ${mediaType}\r\n\r\n`, "utf8"), Buffer.from(bytes), Buffer.from("\r\n", "utf8"),
    field("requestId", requestId),
    ...(workspace ? [field("workspace", workspace)] : []),
    ...(sessionId ? [field("sessionId", sessionId)] : []),
    Buffer.from(`--${boundary}--\r\n`, "utf8"),
  ];
  return { contentType: `multipart/form-data; boundary=${boundary}`, body: Buffer.concat(parts) };
}

async function failure(response, fallback) {
  const payload = await response.json().catch(() => null);
  return new ApiError(response.status, payload?.error?.code ?? "request_failed", payload?.error?.message ?? fallback);
}

/**
 * Everything that changes a saved artifact or hands it over in another shape:
 * reading its source, saving a new version, restoring one, converting it,
 * placing it in a workspace and saving a file from this Mac as a new one. Each
 * goes to the consumer app's token routes, which run the web's own code.
 */
class ArtifactEdits {
  constructor({ api }) {
    this.api = api;
  }

  /** A result an agent published lives in the platform's store, which answers `conflict`; this class's callers read `revision_conflict`. */
  async savePublished(artifactId, body) {
    const id = encodeURIComponent(artifactId);
    const { artifact } = await this.api.request("GET", `/artifacts/${id}`);
    const entry = String(artifact?.entry ?? "");
    if (!entry) throw new ApiError(404, "artifact_unavailable", "This artifact cannot be saved here.");
    const query = new URLSearchParams({ base_version: String(body.revision), request_id: String(body.requestId), ...(body.restoreRevision ? { restore_version: String(body.restoreRevision) } : {}) });
    const bytes = body.restoreRevision ? Buffer.alloc(0) : body.office ?? body.docx ? Buffer.from(body.office ?? body.docx, "base64") : Buffer.from(body.html ?? body.text ?? "", "utf8");
    const response = await this.api.fetch(`${this.api.apiBase}/artifacts/${id}/files/${entry.split("/").map(encodeURIComponent).join("/")}?${query}`, { method: "PUT", headers: { ...this.api.headers(), "content-type": "application/octet-stream" }, body: bytes });
    if (!response.ok) {
      const refused = await failure(response, "This artifact could not be saved.");
      throw refused.status === 409 && refused.code === "conflict" ? new ApiError(409, "revision_conflict", refused.message) : refused;
    }
    return { revision: String((await response.json()).artifact.version) };
  }

  async source(artifactId, version, options = {}) {
    const wanted = positive(version);
    if (options.isCurrent?.() === false) throw refuse("required_action", "The artifact account or workspace changed.");
    const result = await this.api.request("GET", artifactPath(artifactId, `/source${wanted ? `?version=${wanted}` : ""}`), ...(options.context ? [undefined, options.context] : []));
    if (options.isCurrent?.() === false) throw refuse("required_action", "The artifact account or workspace changed.");
    return result;
  }

  /** Saves a new version. A save the server could not finish is refused as `save_unfinished`, the only refusal worth sending again as it is. */
  async save(artifactId, request, options = {}) {
    const body = saveRequest(request);
    if (options.isCurrent?.() === false) throw refuse("required_action", "The artifact account or workspace changed.");
    try {
      const result = await this.api.request("PATCH", artifactPath(artifactId, "/source"), body, ...(options.context ? [options.context] : []));
      if (options.isCurrent?.() === false) return { committed: true, receipt: { status: "saved", artifactId, ...(positive(result?.revision) ? { revision: String(result.revision) } : {}) } };
      return result;
    } catch (error) {
      if (this.api && error instanceof ApiError && error.status === 404) return this.savePublished(artifactId, body);
      if (error?.code === "required_action" || error instanceof ApiError && error.status < 500) throw error;
      throw refuse("save_unfinished", error instanceof ApiError ? error.message : "The save did not reach AgentSky. Your edits are kept; try again.", error?.status);
    }
  }

  /** The current version converted to one of its formats: the bytes and the name to save them under. */
  async convert(artifactId, format) {
    if (!FORMAT_ID.test(String(format))) throw refuse("invalid_format", "That format is not available.");
    const api = this.api;
    const response = await api.fetch(`${api.apiBase}${artifactPath(artifactId, `/export?format=${format}`)}`, { headers: api.headers() });
    if (!response.ok) throw await failure(response, "This artifact could not be converted.");
    let name = "export";
    try {
      name = decodeURIComponent(response.headers.get("x-artifact-filename") ?? "") || name;
    } catch {}
    name = name.replace(/[\\/:\0]/g, "-").replace(/^\.+/, "").trim().slice(0, 140) || "export";
    if (format === "bundle" && !/\.tar\.gz$/i.test(name)) name = `${name}.tar.gz`;
    return { bytes: Buffer.from(await response.arrayBuffer()), name };
  }

  async workspaces(options = {}) {
    if (options.isCurrent?.() === false) throw refuse("required_action", "The artifact account or workspace changed.");
    const context = options.context ?? (Object.hasOwn(options, "workspace") || Object.hasOwn(options, "bearerToken") ? options : null);
    const body = await readWorkspaces(this.api, context ?? {});
    if (options.isCurrent?.() === false) throw refuse("required_action", "The artifact account or workspace changed.");
    return body.workspaces ?? [];
  }

  placeInWorkspace(artifactId, workspace, sharingRevision) {
    if (workspace !== null && !WORKSPACE_KEY.test(String(workspace))) throw refuse("invalid_workspace", "Choose a workspace or Only me.");
    return this.api.request("PATCH", artifactPath(artifactId, "/workspace"), { workspace, ...(sharingRevision !== undefined ? { sharingRevision } : {}) });
  }

  /** Saves a file from this Mac as an artifact; with `sessionId` as that conversation's result, and with a fixed `options.requestId` so a retry lands on the same save. */
  async upload({ name, mediaType, bytes, workspace, sessionId }, options = {}) {
    const clean = path.basename(String(name ?? "")).trim();
    if (!clean || clean.length > 120) throw refuse("invalid_upload", "A file name of at most 120 characters is required.");
    const content = Buffer.from(bytes);
    if (content.length > UPLOAD_MAX) throw refuse("too_large", "Files can be up to 15 MiB.");
    const api = this.api;
    const { contentType, body } = uploadMultipart({ name: clean, mediaType: mediaType || uploadType(clean), bytes: content, requestId: options.requestId ?? crypto.randomUUID(), workspace: WORKSPACE_KEY.test(String(workspace)) ? workspace : null, sessionId: typeof sessionId === "string" && /^[A-Za-z0-9_-]{1,120}$/.test(sessionId) ? sessionId : null });
    if (options.isCurrent?.() === false) throw refuse("required_action", "The artifact account or workspace changed.");
    const response = await api.fetch(`${api.apiBase}/library/artifacts`, { method: "POST", headers: api.headers({ "content-type": contentType }, "/library/artifacts", options.context?.workspace, options.context?.bearerToken), body });
    if (!response.ok) throw await failure(response, "That upload did not go through.");
    const result = (await response.json()).artifact;
    if (options.isCurrent?.() === false) return { committed: true, receipt: { status: "uploaded", ...(typeof result?.id === "string" && ARTIFACT_ID.test(result.id) ? { artifactId: result.id } : {}) } };
    return result;
  }
}

/** One native Office-draft writer. Agent callers supply a trusted held root
 * descriptor after checking their delegated destination; the UI supplies the
 * save-dialog destination. Replacement requires an explicit caller choice. */
async function saveDraftFile({ docx, office, kind = "word", filePath, fileId, sizeBytes, sha256 }, { rootFd, rootPath, isCurrent = () => true, replace = false, files = secureFileOperation, api, transferOptions } = {}) {
  const encoded = docx ?? office;
  const referenced = fileId !== undefined;
  if (!DRAFT_NAMES[kind] || (referenced ? encoded !== undefined : typeof encoded !== "string" || !BASE64.test(encoded) || sizeBytes !== undefined || sha256 !== undefined) || (docx !== undefined && office !== undefined)) throw refuse("invalid_save", "That draft cannot be saved.");
  if (typeof filePath !== "string" || !path.isAbsolute(filePath) || path.normalize(filePath) !== filePath || typeof rootPath !== "string" || !path.isAbsolute(rootPath)) throw refuse("invalid_save", "Choose a normalized absolute file path within an authorized folder.");
  const relative = path.relative(rootPath, filePath);
  if (!relative || relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) throw refuse("invalid_save", "That destination is outside the authorized folder.");
  if (!isCurrent()) throw refuse("required_action", "Device authorization changed before saving the draft.");
  if (referenced) {
    const { verifiedWorkspaceFile } = require("./transfer-authorization");
    const source = await verifiedWorkspaceFile(api, { fileId, sizeBytes, sha256 }, transferOptions);
    try { await require("./local-tools/secure-files").secureFileStream(rootFd, relative, rootPath, source, { isCurrent, replace }); }
    finally { source.destroy(); }
    return { saved: filePath, committed: true, receipt: { status: "saved", bytes: sizeBytes, sha256 } };
  }
  await files(rootFd, replace ? "replace_binary_file" : "create_binary_file", { path: relative, base64: encoded }, rootPath);
  return { saved: filePath, committed: true, receipt: { status: "saved" } };
}

/** Registers the handlers for editing, version history, export, workspace sharing and upload. */
function register({ handle, api, authorized, window, dialog, saved = () => {} }) {
  const edits = new ArtifactEdits({ api });

  handle("artifacts:source", ({ artifactId, version }) => authorized(() => edits.source(artifactId, version)));
  // `saved` hears every text save made here (a meeting note keeps its copy on this Mac in step); it never fails the save.
  handle("artifacts:save-source", ({ artifactId, ...request }) => authorized(async () => {
    const result = await edits.save(artifactId, request);
    if (typeof request.text === "string" || request.restoreRevision) {
      Promise.resolve().then(() => saved({ artifactId, text: typeof request.text === "string" ? request.text : null, revision: result?.revision })).catch(() => {});
    }
    return result;
  }));
  handle("artifacts:export", ({ artifactId, format }) => authorized(async () => {
    const { bytes, name } = await edits.convert(artifactId, format);
    const { canceled, filePath } = await dialog.showSaveDialog(window(), { defaultPath: name });
    if (canceled || !filePath) return { saved: null };
    await fs.promises.writeFile(filePath, bytes);
    await markDownloaded(filePath);
    return { saved: filePath };
  }));
  handle("artifacts:save-draft", async ({ docx, office, kind = "word" }) => {
    const bytes = docx ?? office;
    if (typeof bytes !== "string" || !BASE64.test(bytes) || !DRAFT_NAMES[kind]) throw refuse("invalid_save", "That draft cannot be saved.");
    const { canceled, filePath } = await dialog.showSaveDialog(window(), { defaultPath: DRAFT_NAMES[kind] });
    if (canceled || !filePath) return { saved: null };
    const rootFd = fs.openSync(path.parse(filePath).root, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW);
    try { return await saveDraftFile({ docx, office, kind, filePath }, { rootFd, rootPath: path.parse(filePath).root, replace: true }); }
    finally { fs.closeSync(rootFd); }
  });
  handle("artifacts:workspaces", () => authorized(() => edits.workspaces()));
  handle("artifacts:workspace", ({ artifactId, workspace, sharingRevision }) => authorized(() => edits.placeInWorkspace(artifactId, workspace ?? null, sharingRevision)));
  handle("artifacts:upload", ({ files, workspace }) => authorized(async () => {
    let chosen = Array.isArray(files) ? files.filter((file) => file && typeof file.name === "string" && file.bytes) : [];
    if (!chosen.length) {
      const picked = await dialog.showOpenDialog(window(), { message: "Choose files to save as artifacts", properties: ["openFile", "multiSelections"] });
      chosen = (picked.filePaths ?? []).map((file) => ({ name: path.basename(file), bytes: fs.readFileSync(file) }));
    }
    const uploaded = [];
    const failed = [];
    for (const file of chosen) {
      try {
        uploaded.push(await edits.upload({ ...file, workspace }));
      } catch (error) {
        if (error?.status === 401) throw error;
        failed.push({ name: String(file.name), message: error instanceof Error ? error.message : String(error) });
      }
    }
    return { uploaded, failed };
  }));
  return edits;
}

module.exports = { ArtifactEdits, saveDraftFile, register, saveRequest, uploadMultipart, uploadType };

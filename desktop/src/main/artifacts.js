"use strict";

const { clipboard, dialog, ipcMain, session, shell } = require("electron");
const { createConfirm } = require("./confirm");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { Readable } = require("node:stream");
const { pipeline } = require("node:stream/promises");

const { ApiError } = require("./api");
const { PinnedView, opensAsPopup } = require("./session-browser");
const edits = require("./artifact-edits");
const { PreviewAnnotation } = require("./artifact-annotate");
const { upload } = require("./composer");
const { DOCX_TYPE, codeLanguage, contentTypeFor, dispositionName, downloadName, effectiveType, officeKind, previewKind, textOf, unpackSite, siteFile, sheetTables, docxHtml } = require("./artifact-formats");

const SCHEME = "agentsky-artifact";
const PARTITION = "agentsky-artifact-preview";
const PREVIEW_VIEWS = 4;
const ARTIFACT_ID = /^[A-Za-z0-9_-]{1,80}$/;
const FILE_ID = /^file_[A-Za-z0-9]{1,80}$/;
const FILE_MAX = 100 * 1024 * 1024;
const PUBLISHED_FILE_READS = 6;
const DOCUMENT_READS = 3;
const WARMED_DOCUMENTS = 12;
const KEPT_DOCUMENT_BYTES = 2 * 1024 * 1024;
const KEPT_DOCUMENTS_BYTES = 48 * 1024 * 1024;
const CONTENT_POLICY = "sandbox allow-scripts allow-same-origin allow-downloads; object-src 'none'; worker-src 'none'; form-action 'none'; frame-src https:; base-uri 'self'";

/** The privileges the preview scheme needs; registered once, before the app is ready. */
const SCHEME_PRIVILEGES = { scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } };

function refuse(code, message) {
  return Object.assign(new Error(message), { code });
}

function safeName(name, fallback = "file") {
  const cleaned = String(name ?? "").replace(/[\\/:\0]/g, "-").replace(/^\.+/, "").trim().slice(0, 120);
  return cleaned || fallback;
}

function mediaDocument(kind, file) {
  const title = kind === "audio" ? "Audio preview" : "Video preview";
  return `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title><style>
html,body{margin:0;min-height:100vh}body{display:flex;align-items:center;justify-content:center}
audio{width:min(100%,480px)}video{max-width:100%;max-height:100vh}
</style></head><body><${kind} controls preload="metadata" src="${encodeURIComponent(file)}"></${kind}></body></html>`;
}

async function inBatches(items, size, read) {
  const answers = [];
  for (let start = 0; start < items.length; start += size) answers.push(...await Promise.all(items.slice(start, start + size).map(read)));
  return answers;
}

function looksEditable({ name, mediaType }) {
  if (typeof name !== "string") return false;
  const type = effectiveType(mediaType, name);
  return ["markdown", "code"].includes(previewKind({ format: "file", mediaType: type, name })) && !officeKind(type);
}

async function readBytes(client, url, headers, sink = null) {
  const response = await client.fetch(url, { headers });
  if (!response.ok) {
    const payload = await response.json().catch(() => null);
    throw new ApiError(response.status, payload?.error?.code ?? "request_failed", payload?.error?.message ?? "AgentSky had a problem. Try again.");
  }
  const mediaType = response.headers.get("content-type") ?? "application/octet-stream";
  const filename = dispositionName(response.headers.get("content-disposition"));
  const target = response.body ? sink?.(mediaType, filename) : null;
  if (target) {
    await pipeline(Readable.fromWeb(response.body), fs.createWriteStream(target));
    return { file: target, sizeBytes: fs.statSync(target).size, mediaType, filename };
  }
  return { bytes: Buffer.from(await response.arrayBuffer()), mediaType, filename };
}

function isMediaKind(kind) {
  return kind === "video" || kind === "audio";
}

/**
 * Reads what a conversation can show from the platform with the person's
 * token, keeps it under the app's own data directory, and serves sites and
 * media to the preview's web view from a private scheme: one host per saved
 * version, so two versions share nothing.
 */
class ArtifactLibrary {
  constructor({ api, dir }) {
    this.api = api;
    this.dir = dir;
    this.hosts = new Map();
    this.types = new Map();
    this.editing = new Map();
    this.documents = new Map();
    this.documentsBytes = 0;
    this.warming = new Set();
    this.documentsEpoch = 0;
  }

  takeKeptDocument(artifactId, version) {
    const key = `${artifactId}:${version}`;
    const kept = this.documents.get(key);
    if (!kept) return null;
    this.documents.delete(key);
    this.documents.set(key, kept);
    return kept;
  }

  keepDocument(facts, snapshot) {
    const key = `${facts.artifactId}:${facts.version}`;
    const bytes = Buffer.byteLength(snapshot.text, "utf8");
    if (bytes > KEPT_DOCUMENT_BYTES || this.documents.has(key)) return;
    this.documents.set(key, { facts, snapshot, bytes });
    this.documentsBytes += bytes;
    for (const [oldest, kept] of this.documents) {
      if (this.documentsBytes <= KEPT_DOCUMENTS_BYTES) break;
      this.documents.delete(oldest);
      this.documentsBytes -= kept.bytes;
    }
  }

  dropKeptDocuments(artifactId) {
    for (const [key, kept] of this.documents) {
      if (kept.facts.artifactId !== artifactId) continue;
      this.documents.delete(key);
      this.documentsBytes -= kept.bytes;
    }
  }

  async readAhead({ artifactId, version }) {
    const epoch = this.documentsEpoch;
    const reader = new edits.ArtifactEdits({ api: this.api });
    const [facts, snapshot] = await Promise.all([this.facts(artifactId), reader.source(artifactId)]);
    const kind = previewKind({ format: facts.format, mediaType: effectiveType(facts.mediaType, facts.name), name: facts.name });
    const whole = facts.format === "file" && snapshot.format === "file" && typeof snapshot.text === "string" && ["markdown", "code"].includes(kind) && !officeKind(facts.mediaType);
    if (epoch === this.documentsEpoch && whole && Number(snapshot.revision) === facts.version && facts.version === version) this.keepDocument(facts, snapshot);
  }

  /** Reads the listed versions of these documents ahead of their opening. A version never changes, so a kept one needs no read when it opens. */
  warm(documents) {
    const wanted = (Array.isArray(documents) ? documents : []).slice(0, WARMED_DOCUMENTS).filter(({ artifactId, version, name, mediaType, sizeBytes } = {}) => ARTIFACT_ID.test(String(artifactId))
      && Number.isSafeInteger(version) && version > 0 && !(sizeBytes > KEPT_DOCUMENT_BYTES) && looksEditable({ name, mediaType })
      && !this.documents.has(`${artifactId}:${version}`) && !this.warming.has(`${artifactId}:${version}`));
    for (const { artifactId, version } of wanted) this.warming.add(`${artifactId}:${version}`);
    void inBatches(wanted, DOCUMENT_READS, (document) => this.readAhead(document).catch(() => {}).finally(() => this.warming.delete(`${document.artifactId}:${document.version}`)));
    return { reading: wanted.length };
  }

  /** Whether `version` is still a document's latest; a kept copy that is not is dropped. */
  async confirm(artifactId, version) {
    const facts = await this.facts(artifactId);
    if (facts.version === version) return { current: true };
    this.dropKeptDocuments(facts.artifactId);
    return { current: false };
  }

  documentView(facts, snapshot) {
    const version = Number(snapshot.revision);
    const saved = { key: `artifact:${facts.artifactId}:${version}`, bytes: Buffer.from(snapshot.text, "utf8"), name: facts.name, format: snapshot.format, mediaType: snapshot.mediaType, facts: { ...facts, version }, version };
    return { ...this.view(saved), initialSource: snapshot };
  }

  list(chatId) {
    return this.api.request("GET", `/threads/${encodeURIComponent(String(chatId))}/artifacts`).then((body) => body.artifacts);
  }

  facts(artifactId) {
    if (!ARTIFACT_ID.test(String(artifactId))) throw refuse("invalid_artifact", "That artifact cannot be opened.");
    return this.api.request("GET", `/library/artifacts/${encodeURIComponent(artifactId)}`);
  }

  /**
   * The bytes a source names, with what is known about them. A source is a saved artifact, a platform file, inline data
   * or a web address. With `stream`, video and audio are written to a file under the library as they arrive (`file`,
   * `sizeBytes`) instead of being held in memory as `bytes`.
   */
  async read(source, knownFacts, { stream = false } = {}) {
    const sink = (name) => (stream ? (mediaType, filename) => (isMediaKind(previewKind({ format: "file", mediaType: effectiveType(mediaType, filename || name), name: filename || name })) ? this.incoming() : null) : null);
    if (source?.artifactId) {
      const facts = knownFacts ?? await this.facts(source.artifactId);
      const version = Number.isSafeInteger(source.version) && source.version > 0 ? source.version : facts.version;
      const { mediaType, ...body } = await readBytes(this.api, `${this.api.apiBase}/library/artifacts/${encodeURIComponent(facts.artifactId)}/download?version=${version}`, this.api.headers(), facts.format === "site" ? null : sink(facts.name));
      const current = version === facts.version;
      return { key: `artifact:${facts.artifactId}:${version}`, ...body, filename: undefined, name: facts.name, format: facts.format, mediaType: current ? facts.mediaType : mediaType, facts, version };
    }
    if (source?.platformArtifactId) return this.readPublished(String(source.platformArtifactId), sink);
    if (source?.fileId) {
      if (!FILE_ID.test(String(source.fileId))) throw refuse("invalid_file", "That file cannot be opened.");
      const { mediaType, filename, ...body } = await readBytes(this.api, `${this.api.apiBase}/files/${encodeURIComponent(source.fileId)}/content`, this.api.headers(), sink(source.name));
      return { key: `file:${source.fileId}`, ...body, name: source.name || filename || "file", filename, format: "file", mediaType: effectiveType(mediaType, filename || source.name) || mediaType };
    }
    if (typeof source?.data === "string") {
      return { key: `data:${crypto.createHash("sha256").update(source.data).digest("hex")}`, bytes: Buffer.from(source.data, "base64"), name: source.name || "file", format: "file", mediaType: source.mediaType || "application/octet-stream" };
    }
    if (typeof source?.url === "string" && /^https:\/\//.test(source.url)) {
      const { mediaType, filename, ...body } = await readBytes(this.api, source.url, {}, sink(source.name || new URL(source.url).pathname.split("/").pop()));
      return { key: `url:${source.url}`, ...body, name: source.name || filename || safeName(new URL(source.url).pathname.split("/").pop()), filename, format: "file", mediaType: source.mediaType || mediaType };
    }
    throw refuse("invalid_source", "That file cannot be opened.");
  }

  /**
   * A result an agent published to the platform, at its current version: a
   * page entry brings every file of the result along so its relative links
   * work; any other entry is read as that one file.
   */
  async readPublished(id, sink = () => null) {
    if (!ARTIFACT_ID.test(id)) throw refuse("invalid_artifact", "That result cannot be opened.");
    const { artifact } = await this.api.request("GET", `/artifacts/${encodeURIComponent(id)}`);
    const entry = String(artifact?.entry ?? "");
    const fileOf = (stored) => readBytes(this.api, `${this.api.apiBase}/artifacts/${encodeURIComponent(id)}/files/${stored.split("/").map(encodeURIComponent).join("/")}`, this.api.headers());
    const key = `published:${id}:${artifact.version}`;
    const extension = path.extname(entry);
    const named = typeof artifact.name === "string" && artifact.name ? artifact.name : path.basename(entry) || "result";
    const name = path.extname(named) || !extension ? named : `${named}${extension}`;
    if (/^\.html?$/i.test(extension)) {
      const paths = (Array.isArray(artifact.files) ? artifact.files : []).map((file) => file?.path).filter((stored) => typeof stored === "string" && stored && !stored.split("/").includes(".."));
      const stored = paths.includes(entry) ? paths : [entry, ...paths];
      const files = new Map(await inBatches(stored, PUBLISHED_FILE_READS, async (file) => [file, (await fileOf(file)).bytes]));
      if (entry !== "index.html") files.set("index.html", Buffer.from(`<!doctype html><meta http-equiv="refresh" content="0; url=${entry.split("/").map(encodeURIComponent).join("/")}">`));
      return { key, files, bytes: files.get(entry), name: named, format: "site", mediaType: "text/html", version: artifact.version, entry };
    }
    const { mediaType, ...body } = await readBytes(this.api, `${this.api.apiBase}/artifacts/${encodeURIComponent(id)}/files/${entry.split("/").map(encodeURIComponent).join("/")}`, this.api.headers(), sink(entry));
    return { key, ...body, filename: undefined, name, format: "file", mediaType: effectiveType(mediaType, entry) || mediaType, version: artifact.version };
  }

  /** A new file under the library for a download in flight; `publish` moves it into its version's host. */
  incoming() {
    const dir = path.join(this.dir(), ".incoming");
    fs.mkdirSync(dir, { recursive: true });
    return path.join(dir, crypto.randomBytes(12).toString("hex"));
  }

  host(key) {
    return `r${crypto.createHash("sha256").update(key).digest("hex").slice(0, 32)}`;
  }

  publish(key, files) {
    const host = this.host(key);
    const root = path.join(this.dir(), host);
    fs.rmSync(root, { recursive: true, force: true });
    for (const [name, content] of files) {
      const file = path.join(root, name);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      if (Buffer.isBuffer(content)) fs.writeFileSync(file, content);
      else fs.renameSync(content.from, file);
    }
    this.hosts.set(host, root);
    return host;
  }

  /** What the preview shows for a source: which reader, and the content that reader needs. */
  async open(source) {
    if (source?.artifactId && source.version === undefined) {
      const kept = this.takeKeptDocument(source.artifactId, source.listedVersion);
      if (kept) return { ...this.documentView(kept.facts, kept.snapshot), kept: true };
      const reader = new edits.ArtifactEdits({ api: this.api });
      const early = looksEditable(source) ? reader.source(source.artifactId).catch(() => null) : null;
      const facts = await this.facts(source.artifactId);
      const kind = previewKind({ format: facts.format, mediaType: effectiveType(facts.mediaType, facts.name), name: facts.name });
      if (facts.format === "file" && ["markdown", "code"].includes(kind) && !officeKind(facts.mediaType)) {
        const snapshot = await early ?? await reader.source(source.artifactId);
        const version = Number(snapshot.revision);
        if (!Number.isSafeInteger(version) || version < 1 || snapshot.format !== "file") throw refuse("artifact_unavailable", "This document could not be loaded.");
        if (typeof snapshot.text !== "string") return this.view(await this.read({ ...source, version }, facts));
        if (version === facts.version) this.keepDocument(facts, snapshot);
        return this.documentView(facts, snapshot);
      }
      return this.view(await this.read(source, facts, { stream: true }));
    }
    return this.view(await this.read(source, undefined, { stream: true }));
  }

  /**
   * The reader for bytes already in hand, as `read` describes them: `key`
   * names the content, so the same key always holds the same bytes. With
   * `pages` false an HTML file is shown as its source rather than run.
   */
  view(saved, { pages = true } = {}) {
    const { name, facts } = saved;
    const mediaType = effectiveType(saved.mediaType, name);
    const judged = previewKind({ format: saved.format, mediaType, name });
    const kind = judged === "site" && !pages && saved.format !== "site" ? "code" : judged;
    const streamed = saved.file && isMediaKind(kind) ? saved.file : null;
    const bytes = saved.bytes ?? (streamed ? null : this.claim(saved.file));
    const about = {
      title: name, mediaType, sizeBytes: bytes ? bytes.length : saved.sizeBytes,
      ...(facts ? { artifactId: facts.artifactId, version: saved.version, currentVersion: facts.version, history: facts.history, owned: facts.owned, exportFormats: facts.exportFormats ?? [] } : {}),
    };
    try {
      if (kind === "site") {
        const files = saved.files ?? (saved.format === "site" ? unpackSite(bytes) : new Map([["index.html", bytes]]));
        const host = this.publish(saved.key, files);
        return { ...about, kind, url: `${SCHEME}://${host}/index.html`, ...(saved.entry ? { pageUrl: `${SCHEME}://${host}/${saved.entry.split("/").map(encodeURIComponent).join("/")}` } : {}) };
      }
      if (kind === "pdf" || kind === "video" || kind === "audio") {
        const file = `media${path.extname(safeName(name)) || ""}`;
        const files = new Map([[file, streamed ? { from: streamed } : bytes]]);
        if (kind !== "pdf") files.set("index.html", Buffer.from(mediaDocument(kind, file)));
        const host = this.publish(saved.key, files);
        this.types.set(path.join(this.hosts.get(host), file), mediaType);
        return { ...about, kind, url: `${SCHEME}://${host}/${file}` };
      }
      if (kind === "image") {
        return { ...about, kind, dataUrl: `data:${mediaType};base64,${bytes.toString("base64")}` };
      }
      if (kind === "slides" || (kind === "sheet" && officeKind(mediaType))) {
        return { ...about, kind, office: bytes.toString("base64") };
      }
      if (kind === "sheet") return { ...about, kind, ...sheetTables(bytes, mediaType, name) };
      if (kind === "markdown") {
        if (mediaType === DOCX_TYPE) return { ...about, kind, html: docxHtml(bytes) };
        return { ...about, kind, plain: mediaType === "text/plain", text: new TextDecoder("utf-8", { fatal: true }).decode(bytes) };
      }
      if (kind === "code") {
        const text = textOf(bytes);
        if (text === null) throw refuse("not_text", "This file is not text, so it cannot be shown here.");
        return { ...about, kind, language: judged === "site" ? "html" : codeLanguage(name, mediaType), text };
      }
    } catch (error) {
      if (error instanceof ApiError) throw error;
      return { ...about, kind: "file", reason: error?.code ? error.message : "This file could not be opened." };
    }
    return { ...about, kind: "file" };
  }

  /** The bytes of a file `read` streamed in, which is then removed. */
  claim(file) {
    try {
      return fs.readFileSync(file);
    } finally {
      fs.rmSync(file, { force: true });
    }
  }

  /** The document a native preview navigates to; media asset addresses remain usable by byte readers. */
  previewDocument(current) {
    const url = new URL(current);
    const root = url.protocol === `${SCHEME}:` ? this.hosts.get(url.host) : null;
    const file = root ? siteFile(root, url.pathname) : null;
    const type = file ? this.types.get(file) : null;
    return type?.startsWith("audio/") || type?.startsWith("video/") ? new URL("index.html", url).href : current;
  }

  /** PDF bytes for the app's reader, only from this library's private published versions. */
  async pdfData(url) {
    if (!this.within(url, url)) throw refuse("invalid_preview", "That preview is not open.");
    const response = await this.serve(new Request(url));
    if (!response.ok || response.headers.get("content-type") !== "application/pdf") throw refuse("not_pdf", "That preview is not a PDF.");
    return new Uint8Array(await response.arrayBuffer());
  }

  /** A picture's bytes as a data URL, for a thumbnail. */
  async image(source) {
    const { bytes, mediaType, name } = await this.read(source);
    const type = effectiveType(mediaType, name);
    const sniffed = type.startsWith("image/") ? type : bytes.subarray(0, 4).toString("latin1") === "\x89PNG" ? "image/png" : bytes[0] === 0xff && bytes[1] === 0xd8 ? "image/jpeg" : bytes.subarray(0, 3).toString("latin1") === "GIF" ? "image/gif" : bytes.subarray(8, 12).toString("latin1") === "WEBP" ? "image/webp" : null;
    if (!sniffed) throw refuse("not_image", "This file is not a picture.");
    return { dataUrl: `data:${sniffed};base64,${bytes.toString("base64")}`, sizeBytes: bytes.length };
  }

  /** Answers one request from the preview's web view. */
  async serve(request) {
    let url;
    try {
      url = new URL(request.url);
    } catch {
      return new Response("Not found", { status: 404 });
    }
    const editing = url.protocol === `${SCHEME}:` ? this.editing.get(url.host) : null;
    if (editing && editing.pathname === url.pathname && request.method === "GET") {
      return new Response(editing.document, { headers: { "content-type": "text/html; charset=utf-8", "x-content-type-options": "nosniff", "cache-control": "no-store", "referrer-policy": "no-referrer", "content-security-policy": CONTENT_POLICY } });
    }
    const root = url.protocol === `${SCHEME}:` ? this.hosts.get(url.host) : null;
    const file = root ? siteFile(root, url.pathname) : null;
    let size;
    try {
      size = file ? fs.statSync(file).size : null;
    } catch {
      size = null;
    }
    if (size === null || (request.method !== "GET" && request.method !== "HEAD")) return new Response("Not found", { status: 404 });
    const type = this.types.get(file) ?? contentTypeFor(file);
    const headers = { "content-type": type, "x-content-type-options": "nosniff", "cache-control": "no-store", "accept-ranges": "bytes", "referrer-policy": "no-referrer" };
    if (type.startsWith("text/html")) headers["content-security-policy"] = CONTENT_POLICY;
    const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get("range") ?? "");
    if (range && (range[1] || range[2]) && size > 0) {
      const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
      const end = range[1] && range[2] ? Math.min(size - 1, Number(range[2])) : size - 1;
      if (start > end || start >= size) return new Response(null, { status: 416, headers: { "content-range": `bytes */${size}` } });
      return new Response(request.method === "HEAD" ? null : Readable.toWeb(fs.createReadStream(file, { start, end })), { status: 206, headers: { ...headers, "content-range": `bytes ${start}-${end}/${size}`, "content-length": String(end - start + 1) } });
    }
    return new Response(request.method === "HEAD" || size === 0 ? null : Readable.toWeb(fs.createReadStream(file)), { headers: { ...headers, "content-length": String(size) } });
  }

  /** Whether an address is a page of the same saved version as `current`. */
  within(current, target) {
    try {
      const [from, to] = [new URL(current), new URL(target)];
      return to.protocol === `${SCHEME}:` && to.host === from.host && this.hosts.has(to.host);
    } catch {
      return false;
    }
  }

  /** Serves `document`, a page prepared for editing, beside the saved version `baseUrl` belongs to, so its relative files still load; returns its address. */
  editingPage(baseUrl, document) {
    if (typeof document !== "string" || Buffer.byteLength(document) > FILE_MAX || !this.within(baseUrl, baseUrl)) throw refuse("invalid_preview", "That page is not open.");
    const url = new URL(baseUrl);
    const pathname = `/.agentsky-edit-${crypto.randomBytes(12).toString("hex")}.html`;
    this.editing.set(url.host, { pathname, document });
    return `${SCHEME}://${url.host}${pathname}`;
  }

  /** Puts a file a person just added beside the page being edited, so its relative address shows at once. */
  editingAsset(baseUrl, relative, content) {
    if (!this.within(baseUrl, baseUrl) || typeof relative !== "string" || typeof content !== "string") throw refuse("invalid_preview", "That page is not open.");
    const url = new URL(relative, baseUrl);
    const root = this.hosts.get(new URL(baseUrl).host);
    const file = root && url.host === new URL(baseUrl).host ? path.join(root, decodeURIComponent(url.pathname)) : null;
    if (!file || !file.startsWith(`${root}${path.sep}`)) throw refuse("invalid_preview", "That file cannot be shown.");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, Buffer.from(content, "base64"));
    return { shown: true };
  }

  shareState(artifactId) {
    return this.api.request("GET", `/library/artifacts/${encodeURIComponent(String(artifactId))}/share`);
  }

  /** Turns the public link on or off; `pin` (`{publicVersion, fromPublicVersion}`) also holds the link on one saved version, or with null lets it follow the latest. */
  share(artifactId, enabled, revision, pin, sharingRevision) {
    const held = (value) => (value === null || value === undefined ? null : Number(value));
    return this.api.request("PATCH", `/library/artifacts/${encodeURIComponent(String(artifactId))}/share`, { enabled: enabled === true, revision: Number(revision), ...(sharingRevision !== undefined ? { sharingRevision } : {}), ...(pin ? { publicVersion: held(pin.publicVersion), fromPublicVersion: held(pin.fromPublicVersion) } : {}) });
  }

  remove(artifactId, revision) {
    return this.api.request("DELETE", `/library/artifacts/${encodeURIComponent(String(artifactId))}`, { revision: Number(revision) });
  }

  /** Forgets everything read for this person and removes it from disk. */
  forget() {
    this.hosts.clear();
    this.types.clear();
    this.editing.clear();
    this.documents.clear();
    this.documentsBytes = 0;
    this.documentsEpoch += 1;
    fs.rmSync(this.dir(), { recursive: true, force: true });
  }
}

/** Where an artifact is found on the web: its chat, or the Library's Artifacts page when no chat made it. */
function webPage(appBase, chatId) {
  return typeof chatId === "string" && /^[A-Za-z0-9_-]{8,80}$/.test(chatId) && chatId !== "library" ? `${appBase}/playground/${encodeURIComponent(chatId)}` : `${appBase}/library/artifacts`;
}

/** Allows downloads only from the displayed saved version or bounded inline file data. */
function downloadAllowed(library, current, target) {
  return library.within(current, target) || (library.within(current, current) && String(target).length <= FILE_MAX * 2 &&
    /^data:(?:application\/(?:zip|octet-stream|pdf|json)|text\/(?:plain|csv));base64,[A-Za-z0-9+/=]+$/.test(target));
}

/** Registers the artifact handlers and the preview's web view; returns `signedOut` for the app to call when the person signs out. */
function register({ handle, api, authorized, window, openOutside, dataDir, appBase, send = () => {}, editPreload = null, annotatePreload = null, saved = () => {}, threadOf = (chatId) => chatId, partition: viewPartition = PARTITION }) {
  const library = new ArtifactLibrary({ api, dir: () => path.join(dataDir(), "artifacts") });
  const views = new Map();
  const annotation = new PreviewAnnotation({
    api, upload: (file) => upload(api, file), send, focusApp: () => window()?.webContents.focus(),
    pageOf: (contents) => [...views].find(([, pinned]) => pinned.webContents === contents)?.[0] ?? null,
    contentsOf: (url) => views.get(url)?.webContents ?? null,
  });
  let shown = null;
  let prepared = false;
  let wanted = null;

  let editView = null;
  let editShown = null;

  const prepare = () => {
    if (!prepared) {
      prepared = true;
      const partition = session.fromPartition(viewPartition);
      partition.protocol.handle(SCHEME, (request) => library.serve(request));
      partition.setPermissionRequestHandler((_contents, _permission, answer) => answer(false));
      partition.setPermissionCheckHandler(() => false);
      partition.on("will-download", (event, item, contents) => {
        const current = contents?.getURL() || shown || "";
        if (![...views.values()].some((pinned) => pinned.webContents === contents) || !downloadAllowed(library, current, item.getURL()) || item.getTotalBytes() > FILE_MAX) {
          event.preventDefault();
          return;
        }
        item.on("updated", () => { if (item.getReceivedBytes() > FILE_MAX) item.cancel(); });
        item.setSaveDialogOptions({ title: "Save file from preview", defaultPath: safeName(item.getFilename()) });
      });
    }
  };

  const confined = (pinned, current, popupsFor = null) => {
    const contents = pinned.webContents;
    const stay = (event, url) => {
      if (library.within(contents.getURL() || current() || "", url)) return;
      event.preventDefault();
      openOutside(url);
    };
    contents.on("will-navigate", stay);
    contents.on("will-redirect", stay);
    contents.setWindowOpenHandler(({ url, disposition }) => {
      if (popupsFor && opensAsPopup({ url, disposition })) return { action: "allow", createWindow: (options) => pinned.openPopup(options, () => send("artifacts:popup", { url: popupsFor, popup: pinned.popupState })) };
      openOutside(url);
      return { action: "deny" };
    });
    return pinned;
  };

  const preview = (url) => {
    const kept = views.get(url);
    if (kept) {
      views.delete(url);
      views.set(url, kept);
      return { pinned: kept, fresh: false };
    }
    prepare();
    const pinned = confined(new PinnedView({ window, webPreferences: { partition: viewPartition, ...(annotatePreload ? { preload: annotatePreload } : {}), sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true, plugins: true } }), () => url, url);
    annotation.attach(pinned.webContents);
    views.set(url, pinned);
    for (const [oldest, dropped] of views) {
      if (views.size <= PREVIEW_VIEWS) break;
      views.delete(oldest);
      dropped.destroy();
    }
    return { pinned, fresh: true };
  };

  const editor = () => {
    if (editView) return editView;
    prepare();
    editView = confined(new PinnedView({ window, webPreferences: { partition: viewPartition, preload: editPreload, sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true } }), () => editShown);
    editView.webContents.on("will-download", (event) => event.preventDefault());
    return editView;
  };

  const onAnnotation = (event, message) => annotation.fromPage(event.sender, message);
  ipcMain.on("artifacts:annotation-from-page", onAnnotation);
  handle("artifacts:annotate-post", ({ url, message }) => annotation.post(url, message));
  handle("artifacts:annotate-capture", ({ url }) => annotation.capture(url));
  handle("artifacts:annotate-send", ({ sessionId, annotations, request, screenshot }) => authorized(() => annotation.send({ sessionId, annotations, request, screenshot, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone })));

  const onEditMessage = (event, message) => {
    if (!editView || event.sender !== editView.webContents) return;
    send("artifacts:edit-message", message);
  };
  ipcMain.on("artifacts:edit-message", onEditMessage);

  const hideAll = () => {
    for (const pinned of views.values()) pinned.place(null);
  };

  const place = async ({ url = null, bounds = null }) => {
    if (!url) {
      wanted = null;
      hideAll();
      return;
    }
    if (!bounds) {
      if (wanted?.url === url) wanted = null;
      views.get(url)?.place(null);
      return;
    }
    wanted = { url, bounds };
    if (!library.within(url, url)) throw refuse("invalid_preview", "That preview is not open.");
    for (const [other, pinned] of views) if (other !== url) pinned.place(null);
    shown = url;
    const { pinned, fresh } = preview(url);
    if (fresh) {
      await pinned.webContents.loadURL(library.previewDocument(url)).catch((error) => {
        if (error?.code !== "ERR_ABORTED") throw error;
      });
    }
    if (wanted?.url === url) pinned.place(wanted.bounds);
  };

  handle("artifacts:list", ({ chatId }) => authorized(() => {
    const thread = threadOf(chatId);
    return thread ? library.list(thread) : [];
  }));
  handle("artifacts:open", ({ source }) => authorized(() => library.open(source)));
  handle("artifacts:warm", ({ documents }) => library.warm(documents));
  handle("artifacts:confirm", ({ artifactId, version }) => authorized(() => library.confirm(artifactId, version)));
  handle("artifacts:pdf-data", ({ url }) => library.pdfData(url));
  handle("artifacts:image", ({ source }) => authorized(() => library.image(source)));
  handle("artifacts:file-name", ({ fileId }) => authorized(async () => {
    if (!FILE_ID.test(String(fileId))) throw refuse("invalid_file", "That file cannot be opened.");
    const file = await api.request("GET", `/files/${encodeURIComponent(fileId)}`);
    return { name: downloadName({ name: file.filename, mediaType: file.mime_type }), mediaType: file.mime_type ?? null };
  }));
  handle("artifacts:place", place);
  handle("artifacts:close-popup", ({ url }) => views.get(url)?.closePopup());
  handle("artifacts:edit-page", ({ baseUrl, document }) => library.editingPage(baseUrl, document));
  handle("artifacts:edit-place", async ({ url = null, bounds = null }) => {
    if (!url || !bounds) {
      editView?.place(null);
      return;
    }
    if (!library.within(url, url)) throw refuse("invalid_preview", "That page is not open.");
    const target = editor();
    if (editShown !== url) {
      editShown = url;
      target.place(null);
      await target.webContents.loadURL(url).catch((error) => {
        if (error?.code !== "ERR_ABORTED") throw error;
      });
    }
    if (editShown === url) target.place(bounds);
  });
  handle("artifacts:editability", ({ token, enabled }) => {
    editView?.webContents.send("artifacts:editability", { token: String(token ?? ""), enabled: enabled === true });
  });
  handle("artifacts:edit-post", ({ message }) => {
    if (!message || typeof message !== "object") throw refuse("invalid_message", "That message cannot be sent to the page.");
    editView?.webContents.send("artifacts:edit-post", message);
  });
  handle("artifacts:edit-asset", ({ baseUrl, path: relative, content }) => library.editingAsset(baseUrl, relative, content));
  handle("artifacts:snapshot", ({ url = null }) => (url && editShown === url ? editView?.snapshot() : views.get(url)?.snapshot()) ?? null);
  const reload = (_input, options = {}) => {
    if (options.isCurrent?.() === false) throw refuse("scope_changed", "Your account or workspace changed. Reopen this artifact.");
    const contents = views.get(shown)?.webContents;
    if (!contents) return { reloaded: false };
    contents.reload();
    return { reloaded: true, committed: true, receipt: { status: "reloaded" } };
  };
  handle("artifacts:reload", reload);
  handle("artifacts:save", ({ source }) => authorized(async () => {
    const saved = await library.read(source);
    const name = saved.format === "site" ? `${safeName(saved.name, "site")}.tar.gz` : downloadName({ name: saved.name, filename: saved.filename, mediaType: saved.mediaType, url: source?.url });
    const { canceled, filePath } = await dialog.showSaveDialog(window(), { defaultPath: name });
    if (canceled || !filePath) return { saved: null };
    await fs.promises.writeFile(filePath, saved.bytes);
    return { saved: filePath };
  }));
  handle("artifacts:open-in-app", ({ artifactId }) => authorized(async () => {
    const saved = await library.read({ artifactId });
    if (previewKind({ format: saved.format, mediaType: saved.mediaType, name: saved.name }) === "site") throw refuse("not_file", "Pages open in the preview or in the browser, not in another app.");
    const folder = await fs.promises.mkdtemp(path.join(os.tmpdir(), "agentsky-open-"));
    const file = path.join(folder, downloadName({ name: saved.name, mediaType: saved.mediaType }));
    await fs.promises.writeFile(file, saved.bytes);
    const failed = await shell.openPath(file);
    if (failed) throw refuse("open_failed", failed);
    return { opened: file };
  }));
  handle("artifacts:share-state", ({ artifactId }) => authorized(() => library.shareState(artifactId)));
  handle("artifacts:share", ({ artifactId, enabled, revision, pin, sharingRevision }) => authorized(() => library.share(artifactId, enabled, revision, pin, sharingRevision)));
  handle("artifacts:delete", ({ artifactId, name }) => authorized(async () => {
    const agreed = await createConfirm({ dialog, window })({
      message: name ? `Delete “${name}”?` : "Delete file?",
      detail: "This permanently deletes the file and all saved versions. Its public link will stop working. This cannot be undone.",
      action: "Delete Permanently",
    });
    if (!agreed) return { deleted: false };
    const facts = await library.facts(artifactId);
    await library.remove(facts.artifactId, facts.version);
    hideAll();
    return { deleted: true };
  }));
  handle("artifacts:open-on-web", async ({ chatId, url }) => { await openOutside(typeof url === "string" && url ? url : webPage(appBase, chatId)); });
  handle("artifacts:web-page", ({ chatId }) => webPage(appBase, chatId));
  edits.register({ handle, api, authorized, window, dialog, saved });
  handle("artifacts:copy", ({ text }) => clipboard.writeText(String(text ?? "")));

  return {
    reload,
    view: (file, options) => library.view(file, options),
    dispose() {
      ipcMain.removeListener("artifacts:annotation-from-page", onAnnotation);
      ipcMain.removeListener("artifacts:edit-message", onEditMessage);
    },
    signedOut() {
      shown = null;
      wanted = null;
      for (const pinned of views.values()) pinned.destroy();
      views.clear();
      editShown = null;
      editView?.destroy();
      editView = null;
      library.forget();
    },
  };
}

module.exports = { SCHEME, PARTITION, SCHEME_PRIVILEGES, ArtifactLibrary, register, webPage, downloadAllowed };

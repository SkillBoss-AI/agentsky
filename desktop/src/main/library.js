"use strict";

const { requireExternalOpen } = require("./external-browser");

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { Readable } = require("node:stream");
const { pipeline } = require("node:stream/promises");

const { ApiError } = require("./api");
const discussion = require("./library-discussion");
const { ArtifactEdits, uploadType } = require("./artifact-edits");
const { assertTransfer, transferHeaders, saveTransferStream } = require("./transfer-authorization");
const { markDownloaded } = require("./quarantine");

const skillPlugin = (id) => `/plugins/${encodeURIComponent(`skill:${id}`)}`;
const SKILL_MAX_FILES = 200;
const SKILL_MAX_DEPTH = 6;
const SKILL_SKIPPED = new Set([".DS_Store", ".git", "node_modules"]);
const THUMBNAIL_MAX = 4 * 1024 * 1024;
const SAVED_FILE_MAX = 15 * 1024 * 1024;

/** Files' one Upload, split by what was chosen: a folder, or a file over 15 MiB, goes to the Drive whole; every other file is saved as a document. */
function routeUploadPaths(paths) {
  const routed = { saved: [], drive: [] };
  for (const file of paths) {
    let stat = null;
    try { stat = fs.statSync(file); } catch { stat = null; }
    (stat?.isFile() && stat.size <= SAVED_FILE_MAX ? routed.saved : routed.drive).push(file);
  }
  return routed;
}

/** The media type a file on disk is uploaded as, from its name, as the web names it. */
function mediaTypeOf(name) {
  return uploadType(name);
}

/** The files of a skill folder, each named by its path from the folder's parent, as a folder picked on the web is sent. */
function collectSkillFiles(folder) {
  const root = path.basename(folder);
  const found = [];
  const walk = (directory, prefix, depth) => {
    if (depth > SKILL_MAX_DEPTH) return;
    for (const entry of fs.readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (SKILL_SKIPPED.has(entry.name) || found.length >= SKILL_MAX_FILES) continue;
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) walk(file, `${prefix}/${entry.name}`, depth + 1);
      else if (entry.isFile()) found.push({ path: `${prefix}/${entry.name}`, bytes: fs.readFileSync(file) });
    }
  };
  walk(folder, root, 0);
  return found;
}

/** Files picked one by one as a skill's files, each named by its own name, as the web's "Choose files" sends them. */
function pickedSkillFiles(files) {
  return files.slice(0, SKILL_MAX_FILES).map((file) => ({ path: path.basename(file), bytes: fs.readFileSync(file) }));
}

/** A skill's files as one multipart body: a `files` field per file, its filename carrying the path. */
function skillMultipart(files, boundary = `----agentsky${crypto.randomBytes(12).toString("hex")}`) {
  const parts = files.flatMap((file) => {
    const filename = String(file.path).replace(/[\r\n]/g, " ").replace(/"/g, "%22");
    return [Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="files"; filename="${filename}"\r\nContent-Type: application/octet-stream\r\n\r\n`, "utf8"), Buffer.from(file.bytes), Buffer.from("\r\n", "utf8")];
  });
  return { contentType: `multipart/form-data; boundary=${boundary}`, body: Buffer.concat([...parts, Buffer.from(`--${boundary}--\r\n`, "utf8")]) };
}

/** The query of an artifact library read, keeping only what the route takes. */
function artifactQuery({ q, visibility, scope, cursor } = {}) {
  const query = new URLSearchParams();
  if (typeof q === "string" && q.trim()) query.set("q", q.trim().slice(0, 120));
  if (["only_me", "public"].includes(visibility)) query.set("visibility", visibility);
  if (typeof scope === "string" && (scope === "mine" || scope.startsWith("workspace:"))) query.set("scope", scope);
  if (typeof cursor === "string" && cursor) query.set("cursor", cursor);
  return query.size ? `?${query}` : "";
}

const STORE_ID = /^[a-zA-Z0-9_-]+$/;
const ATTACH = new Set(["none", "read_only", "read_write"]);
const LOGO_PATH = /^\/(?:icons|capability-logos|connector-logos|experiences)\/[a-zA-Z0-9_.-]+$/;
const LOGO_TYPES = /^image\/(png|jpeg|webp|gif|svg\+xml)$/;
const LOGO_MAX = 512 * 1024;
const BUNDLED_MARKS = new Set(["github", "gmail", "notion"]);

/** The path of a memory-store call under `/memory_stores`, from the ids the page names; null when one is not an id. */
function storePath(...segments) {
  const parts = segments.filter((segment) => segment !== undefined && segment !== null).map(String);
  return parts.every((part) => STORE_ID.test(part)) ? `/memory_stores${parts.map((part) => `/${part}`).join("")}` : null;
}

/** What the store form sends, as the platform takes it. */
/**
 * The command waiting on this Mac that an Ask names, when it names one: its id is the prompt this Mac opened (prm_…),
 * so the person answering it in this app's Ask list answers it here, as its card would.
 */
function macPromptOf(askId) {
  if (typeof askId !== "string" || !askId.startsWith("ai_") || askId.length > 600) return null;
  try {
    const ref = JSON.parse(Buffer.from(askId.slice(3), "base64url").toString());
    return ref?.type === "request" && typeof ref.requestId === "string" && ref.requestId.startsWith("prm_") ? ref.requestId : null;
  } catch {
    return null;
  }
}

function storeBody({ name, description, attach } = {}) {
  const title = String(name ?? "").trim().slice(0, 255);
  if (!title) throw new ApiError(400, "invalid_request", "Give the store a name.");
  return { name: title, description: String(description ?? "").trim().slice(0, 4096), attach_by_default: ATTACH.has(attach) ? attach : "none" };
}

/** What the note form sends; an edit carries the hash of the content it read so a newer save is not overwritten. */
function noteBody({ path: notePath, content, sha } = {}, editing = false) {
  const where = String(notePath ?? "").trim().slice(0, 4096);
  if (!where) throw new ApiError(400, "invalid_request", "Give the note a path.");
  const body = { path: where, content: String(content ?? "").slice(0, 102400) };
  if (!editing) return body;
  if (typeof sha !== "string" || !sha) throw new ApiError(400, "invalid_request", "Reload the note before saving it.");
  return { ...body, precondition: { type: "content_sha256", content_sha256: sha } };
}

/** The consumer-app path of an app's mark, as the web's logo picks it: its bundled mark by slug, else the catalog's own bundled picture; null for anything else. */
function logoPath(value, slug) {
  if (typeof slug === "string" && BUNDLED_MARKS.has(slug)) return `/icons/${slug}.svg`;
  return typeof value === "string" && LOGO_PATH.test(value) ? value : null;
}

/** The most one import holds, the platform's own limit. */
const PLATFORM_IMPORT_MAX = 16 * 1024 * 1024;

const PICTURE_ENTRY = /\.(png|jpe?g|gif|webp)$/i;

/** The platform's list of results the person's agents published, as the web Library's rows; a malformed entry is left out. */
function platformArtifactRows(artifacts) {
  if (!Array.isArray(artifacts)) return [];
  return artifacts.flatMap((artifact) => {
    if (typeof artifact?.id !== "string" || typeof artifact.name !== "string" || typeof artifact.entry !== "string" || typeof artifact.updated_at !== "string") return [];
    return [{
      id: artifact.id,
      name: artifact.name,
      kind: artifact.kind === "design_system" ? "design_system" : null,
      version: typeof artifact.version === "number" ? artifact.version : 1,
      entry: artifact.entry,
      fileCount: Array.isArray(artifact.files) ? artifact.files.length : 0,
      updatedAt: artifact.updated_at,
      shareUrl: typeof artifact.share_url === "string" ? artifact.share_url : null,
      pictured: PICTURE_ENTRY.test(artifact.entry),
      imported: artifact.imported === true,
      exportFormats: Array.isArray(artifact.export_formats) ? artifact.export_formats.filter((format) => typeof format?.id === "string" && typeof format.label === "string").map((format) => ({ id: format.id, label: format.label, extension: typeof format.extension === "string" ? format.extension : null })) : [],
      pageConversion: Array.isArray(artifact.conversions) && artifact.conversions.some((conversion) => conversion?.to === "page"),
    }];
  });
}

/** One design-system file's path under the platform's files route; `stored` is the artifact path (the system's root included). */
function designSystemFilePath(id, stored) {
  return `/artifacts/${encodeURIComponent(String(id))}/files/${String(stored).split("/").map(encodeURIComponent).join("/")}`;
}

/** The versions of a design system that hold a file, newest first, as the document editor's history lists them. */
function designSystemFileHistory(revisions, stored) {
  return [...(revisions ?? [])].sort((a, b) => b.version - a.version)
    .filter((revision) => (revision.files ?? []).some((file) => file.path === stored))
    .map((revision) => ({ version: revision.version, at: revision.created_at }));
}

/** Where the web app shows one design system: the one page both apps open. */
function designSystemPagePath(id) {
  return `/library/design-systems/${encodeURIComponent(String(id))}`;
}

/** The path of one file of a platform artifact, each segment encoded. */
function platformFilePath(id, entry) {
  return `/artifacts/${encodeURIComponent(String(id))}/files/${String(entry).split("/").map(encodeURIComponent).join("/")}`;
}

async function failure(response, fallback) {
  const payload = await response.json().catch(() => null);
  const error = payload?.error;
  return new ApiError(response.status, (typeof error === "object" ? error?.code : error) ?? "request_failed", (typeof error === "object" ? error?.message : null) ?? fallback);
}

/** Opens the existing workspace file content route. Storage redirects never
 * receive the account credential, and every response remains cancellable. */
async function workspaceFileStream(api, id, options) {
  if (typeof id !== "string" || !/^[A-Za-z0-9_-]{1,165}$/.test(id)) throw new ApiError(400, "invalid_file", "Use an existing workspace file id.");
  assertTransfer(options);
  const controller = new AbortController();
  const watch = setInterval(() => {
    try { assertTransfer(options); } catch { controller.abort(); }
  }, 100);
  let idle;
  const progress = () => { clearTimeout(idle); idle = setTimeout(() => controller.abort(), 60_000); };
  const close = () => { clearInterval(watch); clearTimeout(idle); controller.abort(); };
  try {
    progress();
    const apiPath = `/files/${encodeURIComponent(id)}/content`;
    const source = new URL(`${api.apiBase}${apiPath}`);
    let response = await api.fetch(source.href, { headers: transferHeaders(api, { accept: "*/*" }, apiPath, options), redirect: "manual", signal: controller.signal });
    assertTransfer(options);
    if (response.status >= 300 && response.status < 400) {
      const target = new URL(response.headers.get("location") || "", source);
      if (target.protocol !== "https:" || target.username || target.password || target.port || target.hostname !== "storage.googleapis.com") throw new ApiError(502, "invalid_redirect", "The workspace file has an unsupported storage redirect.");
      await response.body?.cancel();
      response = await api.fetch(target.href, { redirect: "error", signal: controller.signal });
      assertTransfer(options);
    }
    if (!response.ok || !response.body) throw await failure(response, "This file could not be downloaded.");
    const readable = Readable.from((async function* () {
      try {
        for await (const chunk of Readable.fromWeb(response.body)) { assertTransfer(options); progress(); yield chunk; }
      } finally { close(); }
    })());
    readable.once("close", close);
    return readable;
  } catch (error) { close(); throw error; }
}

/**
 * Saves a workspace file (`/files/{id}/content`, following its storage
 * redirect) where `choose(name)` says; answers that path, or null when the
 * person cancelled.
 */
async function saveWorkspaceFile(api, id, name, choose, options) {
  assertTransfer(options);
  const target = await choose(String(name ?? "file").replace(/[/\\:]/g, "-"));
  assertTransfer(options);
  if (!target) return null;
  assertTransfer(options, target);
  const readable = await workspaceFileStream(api, String(id), options);
  if (options) {
    await saveTransferStream(target, readable, options);
  } else {
    await pipeline(readable, fs.createWriteStream(target));
    await markDownloaded(target);
  }
  return options ? { saved: target, committed: true, receipt: { status: "saved" } } : target;
}

/** Saves a published artifact's ZIP export, or with `format` that format under the name it suggests, where `choose(name)` says; answers that path, or null when the person cancelled. */
async function saveArtifactExport(api, id, name, choose, options, format) {
  assertTransfer(options);
  const target = await choose(format ? String(format.fileName).replace(/[/\\:]/g, "-") : `${String(name ?? "result").replace(/[/\\:]/g, "-")}.zip`);
  assertTransfer(options);
  if (!target) return null;
  assertTransfer(options, target);
  const exportPath = `/artifacts/${encodeURIComponent(String(id))}/export${format ? `?format=${encodeURIComponent(String(format.id))}` : ""}`;
  const response = await api.fetch(`${api.apiBase}${exportPath}`, { headers: transferHeaders(api, { accept: format ? "*/*" : "application/zip" }, exportPath, options) });
  assertTransfer(options, target);
  if (!response.ok) throw await failure(response, "This result could not be downloaded.");
  if (options) {
    if (!response.body) throw new ApiError(502, "request_failed", "This result could not be downloaded.");
    await saveTransferStream(target, Readable.fromWeb(response.body), options);
  } else {
    fs.writeFileSync(target, Buffer.from(await response.arrayBuffer()));
    await markDownloaded(target);
  }
  return options ? { saved: target, committed: true, receipt: { status: "saved" } } : target;
}

/**
 * Registers what the Library and Connectors pages ask the main process for.
 * Artifacts, skills and connectors go through the consumer app's token routes,
 * which run the web's own code; files and memory are read and written on the
 * platform directly, which is all the web's routes for them do.
 */
function register({ handle, api, drive, authorized: checked, openOutside, appBase, chooseFiles, chooseFolder, chooseSaveFile, menu, window, todoSaved = async () => null, answerHere = () => false, discussionScope, saveDocument = (file) => new ArtifactEdits({ api }).upload(file) }) {
  const authorized = async (work) => {
    if (!api.token()) throw new ApiError(401, "signed_out", "Sign in to AgentSky first.");
    return checked(work);
  };

  const discussionRequests = discussion.register({ handle, api, authorized, scope: discussionScope });

  /// Reads existing sharing without creating a link. `ref` is a LibraryFileRef; `workspace` is its source workspace slug or null.
  handle("library:links", ({ ref, workspace }) => authorized(() => api.request("GET", `/library/links?${new URLSearchParams({ ref: JSON.stringify(ref), ...(workspace ? { workspace } : {}) })}`)));
  /// Saves workspace/member access and public viewing with the server's optimistic `revision`.
  handle("library:save-links", (body) => authorized(() => api.request("PUT", "/library/links", body)));
  /// Revokes sharing using the same source identity, workspace and optimistic revision.
  handle("library:delete-links", (body) => authorized(() => api.request("DELETE", "/library/links", body)));

  handle("library:artifacts", (query) => authorized(() => api.request("GET", `/library/artifacts${artifactQuery(query)}`)));
  /// The checklist items of the person's Markdown documents (`scope`, `status`, `due`, `source`, `today`, `cursor`), as the web's Library › todos lists them.
  /// Whether older files can start upgrading, and the person's unfinished upgrades.
  handle("library:upgrades", () => authorized(() => api.request("GET", "/library/upgrades")));
  /// Where one owned file's upgrade stands, from durable state.
  handle("library:upgrade", ({ id }) => authorized(() => api.request("GET", `/consumer/artifact-adoptions/${encodeURIComponent(id)}/upgrade`)));
  /// Runs the next step of one file's upgrade, once the person has accepted that a complete copy can't be undone.
  handle("library:upgrade-advance", ({ id }) => authorized(() => api.request("POST", `/consumer/artifact-adoptions/${encodeURIComponent(id)}/upgrade`, { accept_one_way: true })));
  /// Cancels one file's upgrade before copying finishes.
  handle("library:upgrade-cancel", ({ id }) => authorized(() => api.request("POST", `/consumer/artifact-adoptions/${encodeURIComponent(id)}/upgrade/cancel`, {})));
  handle("library:todos", (query = {}) => authorized(() => api.request("GET", `/library/todos?${new URLSearchParams(Object.entries(query).filter(([key, value]) => ["scope", "status", "due", "source", "today", "cursor"].includes(key) && typeof value === "string" && value))}`)));
  /// Everything waiting on the person in this workspace, one Ask each, worded in `lang`: Files › to-dos, and a document's proposal by `source_id` and `kind`.
  handle("library:asks", ({ lang, source_id: sourceId, kind } = {}) => authorized(() => api.request("GET", `/asks?${new URLSearchParams({ limit: "100", ...(typeof lang === "string" && lang ? { lang } : {}), ...(sourceId ? { source_id: String(sourceId) } : {}), ...(kind ? { kind: String(kind) } : {}) })}`)));
  /// Answers one Ask as the person, with the option they chose on its card: this is their own surface, so what an agent's key may not answer is answered here.
  /// /v1 acts as the person for a key this Mac signed in with since its client was recorded. A key from before that
  /// answers person_required, and the person signs in again rather than the app reaching a private route.
  handle("library:answer-ask", ({ id, option_id }) => authorized(async () => {
    const prompt = macPromptOf(id);
    if (prompt && answerHere(prompt, option_id === "deny" ? "deny" : "allow")) return { answered: "answer" };
    try {
      return await api.request("POST", `/asks/${encodeURIComponent(String(id))}/answer`, typeof option_id === "string" && option_id ? { option_id } : {});
    } catch (error) {
      if (error?.status !== 409 || error.code !== "person_required") throw error;
      throw new ApiError(409, "sign_in_again", "Sign out and sign in again on this Mac to do this here, or open it on agentsky.dev.");
    }
  }));
  /// Ticks or unticks one to-do, which saves a new version of its document.
  handle("library:set-todo", ({ id, done }) => authorized(async () => {
    const answer = await api.request("PATCH", `/library/todos/${encodeURIComponent(String(id))}`, { done: done === true });
    try {
      const shared = await todoSaved(answer.todo.source.id);
      if (shared?.uploaded === false) return { ...answer, warning: "The to-do was saved in its shared document. This Mac's meeting also changed; both copies are kept. Open the meeting to review them." };
    } catch {
      return { ...answer, warning: "The to-do was saved in its shared document, but this Mac's meeting could not sync. Open the meeting to retry." };
    }
    return answer;
  }));
  handle("library:thumbnail", ({ artifactId, version }) => authorized(async () => {
    const response = await api.fetch(`${api.apiBase}/library/artifacts/${encodeURIComponent(String(artifactId))}/thumbnail?version=${Number(version) || 1}`, { headers: api.headers() });
    if (!response.ok) throw await failure(response, "This version has no preview image.");
    const bytes = Buffer.from(await response.arrayBuffer());
    const type = (response.headers.get("content-type") ?? "").split(";", 1)[0].trim();
    if (bytes.length > THUMBNAIL_MAX || !/^image\/(png|jpeg|webp)$/.test(type)) throw new ApiError(415, "not_image", "This preview image cannot be shown.");
    return { dataUrl: `data:${type};base64,${bytes.toString("base64")}` };
  }));

  handle("library:platform-artifacts", () => authorized(async () => {
    try {
      return { artifacts: platformArtifactRows((await api.request("GET", "/artifacts")).artifacts) };
    } catch (error) {
      if (error?.status === 404 || error?.status === 503) return { artifacts: [] };
      throw error;
    }
  }));
  handle("library:design-systems", () => authorized(async () => {
    try {
      return { artifacts: platformArtifactRows((await api.request("GET", "/artifacts?kind=design_system")).artifacts).filter((row) => row.kind === "design_system") };
    } catch (error) {
      if (error?.status === 404 || error?.status === 503) return { artifacts: [] };
      throw error;
    }
  }));
  handle("library:design-system-file", ({ id, path: wanted }) => authorized(async () => {
    const base = `/artifacts/${encodeURIComponent(String(id))}`;
    const [{ design_system: system }, { artifact }] = await Promise.all([api.request("GET", `${base}/design-system`), api.request("GET", base)]);
    const editableFiles = system.editable_files ?? [];
    const file = wanted ? String(wanted) : editableFiles[0] ?? "project/README.md";
    const response = await api.fetch(`${api.apiBase}${designSystemFilePath(id, `${system.root}${file}`)}`, { headers: api.headers() });
    if (!response.ok) throw await failure(response, "Could not load this file.");
    return {
      path: file, root: system.root, libraryRef: { kind: "platform_artifact", artifactId: String(id), path: `${system.root}${file}` },
      title: system.title, text: await response.text(), version: system.version, editable: editableFiles.includes(file), files: editableFiles,
      history: designSystemFileHistory(artifact.revisions, `${system.root}${file}`),
    };
  }));
  handle("library:design-system-file-save", ({ id, path: file, baseVersion, content, restoreVersion }) => authorized(async () => {
    const change = restoreVersion === undefined ? { content: String(content ?? "") } : { restore_version: Number(restoreVersion) };
    const { artifact } = await api.request("PUT", `/artifacts/${encodeURIComponent(String(id))}/design-system/files/${String(file).split("/").map(encodeURIComponent).join("/")}`, { base_version: Number(baseVersion), ...change });
    return { version: artifact.version };
  }));
  handle("library:published-document", ({ id }) => authorized(async () => {
    const base = `/artifacts/${encodeURIComponent(String(id))}`;
    const { artifact } = await api.request("GET", base);
    const response = await api.fetch(`${api.apiBase}${designSystemFilePath(id, artifact.entry)}?version=${artifact.version}`, { headers: api.headers() });
    if (!response.ok) throw await failure(response, "Could not load this file.");
    const bytes = Buffer.from(await response.arrayBuffer());
    return { entry: artifact.entry, fileCount: artifact.files.length, version: artifact.version, content: bytes.toString("base64"), history: artifact.revisions };
  }));
  handle("library:published-document-save", ({ id, baseVersion, requestId, content, restoreVersion }) => authorized(async () => {
    const { artifact: current } = await api.request("GET", `/artifacts/${encodeURIComponent(String(id))}`);
    const query = new URLSearchParams({ base_version: String(Number(baseVersion)), request_id: String(requestId), ...(restoreVersion === undefined ? {} : { restore_version: String(Number(restoreVersion)) }) });
    const response = await api.fetch(`${api.apiBase}${designSystemFilePath(id, current.entry)}?${query}`, {
      method: "PUT", headers: { ...api.headers(), "content-type": "application/octet-stream" },
      body: restoreVersion === undefined ? Buffer.from(String(content ?? ""), "base64") : Buffer.alloc(0),
    });
    if (!response.ok) throw await failure(response, "Could not save this file.");
    return { version: (await response.json()).artifact.version };
  }));
  handle("library:published-asset", ({ id, baseVersion, requestId, name, content }) => authorized(async () => {
    const { artifact: current } = await api.request("GET", `/artifacts/${encodeURIComponent(String(id))}`);
    const directory = current.entry.includes("/") ? current.entry.slice(0, current.entry.lastIndexOf("/") + 1) : "";
    const clean = String(name ?? "").split(/[\\/]/).pop().replace(/[^\p{L}\p{N}._-]+/gu, "-").replace(/^[-.]+/, "").slice(-120) || "file";
    const dot = clean.lastIndexOf(".");
    const [stem, extension] = dot > 0 ? [clean.slice(0, dot), clean.slice(dot)] : [clean, ""];
    const taken = new Set(current.files.map((file) => file.path));
    let relative = `assets/${clean}`;
    for (let n = 2; taken.has(directory + relative); n += 1) relative = `assets/${stem}-${n}${extension}`;
    const query = new URLSearchParams({ base_version: String(Number(baseVersion)), request_id: String(requestId) });
    const response = await api.fetch(`${api.apiBase}${designSystemFilePath(id, directory + relative)}?${query}`, {
      method: "PUT", headers: { ...api.headers(), "content-type": "application/octet-stream" },
      body: Buffer.from(String(content ?? ""), "base64"),
    });
    if (!response.ok) throw await failure(response, "Could not add this file.");
    return { path: relative, version: (await response.json()).artifact.version };
  }));
  handle("library:design-system-open", ({ id }) => authorized(async () => {
    await requireExternalOpen(openOutside, `${appBase}${designSystemPagePath(id)}`);
    return { opened: true };
  }));
  handle("library:platform-thumbnail", ({ id, entry }) => authorized(async () => {
    if (!PICTURE_ENTRY.test(String(entry))) return { dataUrl: null };
    const response = await api.fetch(`${api.apiBase}${platformFilePath(id, entry)}`, { headers: api.headers() });
    const type = (response.headers.get("content-type") ?? "").split(";", 1)[0].trim();
    if (!response.ok || !/^image\/(png|jpeg|gif|webp)$/.test(type)) return { dataUrl: null };
    const bytes = Buffer.from(await response.arrayBuffer());
    return bytes.length > THUMBNAIL_MAX ? { dataUrl: null } : { dataUrl: `data:${type};base64,${bytes.toString("base64")}` };
  }));
  handle("library:platform-open", ({ id, entry }) => authorized(async () => {
    await requireExternalOpen(openOutside, `${appBase}/api${platformFilePath(id, entry).replace(/^\/artifacts\//, "/platform-artifacts/")}`);
    return { opened: true };
  }));
  handle("library:platform-share", ({ id, enabled }) => authorized(async () => {
    const answer = await api.request("POST", `/artifacts/${encodeURIComponent(String(id))}/share`, { enabled: enabled === true });
    return { shareUrl: typeof answer?.share_url === "string" ? answer.share_url : null };
  }));
  handle("library:platform-details", ({ id }) => authorized(async () => {
    const { artifact } = await api.request("GET", `/artifacts/${encodeURIComponent(String(id))}`);
    return { name: artifact?.name, version: artifact?.version, provenance: artifact?.provenance ?? null, workspaceUrl: artifact?.workspace_url ?? null };
  }));
  handle("library:platform-open-conversation", ({ id }) => authorized(async () => {
    const { artifact } = await api.request("GET", `/artifacts/${encodeURIComponent(String(id))}`);
    if (typeof artifact?.provenance?.conversation_url !== "string") return { opened: false };
    await requireExternalOpen(openOutside, artifact.provenance.conversation_url);
    return { opened: true };
  }));
  handle("library:platform-rename", ({ id, name }) => authorized(async () => {
    const { artifact } = await api.request("PATCH", `/artifacts/${encodeURIComponent(String(id))}`, { name: String(name) });
    return { name: artifact.name };
  }));
  handle("library:page-spend-limit", ({ id, cents }) => authorized(() => api.request("PATCH", `/artifacts/${encodeURIComponent(String(id))}/page-backend`, { spend_limit_cents: Number(cents) })));
  handle("library:platform-copy", ({ id, requestId }) => authorized(async () => {
    const { artifact } = await api.request("POST", `/artifacts/${encodeURIComponent(String(id))}/copy`, { request_id: String(requestId) });
    return { id: artifact.id, name: artifact.name };
  }));
  handle("library:platform-download", ({ id, name, format, fileName }) => authorized(async () => ({ saved: Boolean(await saveArtifactExport(api, id, name, chooseSaveFile, undefined, typeof format === "string" && format !== "zip" ? { id: format, fileName: typeof fileName === "string" && fileName ? fileName : String(name ?? "result") } : undefined)) })));
  handle("library:platform-import", ({ paths }) => authorized(async () => {
    const chosen = Array.isArray(paths) && paths.length ? paths.filter((file) => typeof file === "string" && path.isAbsolute(file)) : await chooseFiles({ folders: false });
    const imported = [], failed = [];
    for (const file of chosen) {
      const name = path.basename(file);
      try {
        if (fs.statSync(file).size > PLATFORM_IMPORT_MAX) throw new Error("One import holds at most 16 MiB.");
        const { artifact } = await api.request("POST", "/artifacts/imports", { file_name: name, content_base64: fs.readFileSync(file).toString("base64"), request_id: crypto.randomUUID() });
        imported.push(platformArtifactRows([artifact])[0]);
      } catch (error) {
        if (error?.status === 401) throw error;
        failed.push({ name, message: error instanceof Error ? error.message : String(error) });
      }
    }
    return { imported: imported.filter(Boolean), failed };
  }));
  handle("library:platform-convert", ({ id, baseVersion }) => authorized(async () => {
    const answer = await api.request("POST", `/artifacts/${encodeURIComponent(String(id))}/conversions`, { to: "page", base_version: Number(baseVersion) });
    return { artifact: platformArtifactRows([answer?.artifact])[0] ?? null, loss: typeof answer?.loss === "string" ? answer.loss : null };
  }));

  handle("library:files", ({ page }) => authorized(() => api.request("GET", `/files?limit=100&expiring=false${typeof page === "string" && page ? `&page=${encodeURIComponent(page)}` : ""}`)));
  handle("library:upload-files", ({ paths, folders, route, workspace }) => authorized(async () => {
    const chosen = Array.isArray(paths) && paths.length ? paths.filter((file) => typeof file === "string" && path.isAbsolute(file)) : await chooseFiles({ folders: folders === true });
    if (route !== true || folders === true) return { queued: drive.add(chosen), saved: [], failed: [], kept: [] };
    const routed = routeUploadPaths(chosen);
    const saved = [], failed = [];
    for (const file of routed.saved) {
      const name = path.basename(file);
      try {
        saved.push(await saveDocument({ name, bytes: fs.readFileSync(file), workspace: typeof workspace === "string" ? workspace : null }));
      } catch (error) {
        if (error?.status === 401) throw error;
        failed.push({ name, path: file, message: error instanceof Error ? error.message : String(error) });
      }
    }
    return { queued: routed.drive.length ? drive.add(routed.drive) : 0, saved, failed, kept: routed.drive.map((file) => path.basename(file)) };
  }));
  handle("library:files-usage", () => authorized(() => api.request("GET", "/files/usage")));
  handle("library:drive-uploads", () => drive.list());
  handle("library:retry-upload", ({ key }) => drive.retry(String(key)));
  handle("library:retry-uploads", () => drive.retryAll());
  handle("library:cancel-upload", ({ key }) => drive.cancel(String(key)));
  handle("library:cancel-uploads", () => drive.cancelAll());
  handle("library:download-file", ({ id, name }) => authorized(async () => ({ saved: await saveWorkspaceFile(api, id, name, chooseSaveFile) })));
  handle("library:delete-file", ({ id }) => authorized(() => api.request("DELETE", `/files/${encodeURIComponent(String(id))}`)));

  handle("library:skills", () => authorized(() => api.request("GET", "/library/skills").then((body) => body.skills)));
  handle("library:skill", ({ id }) => authorized(async () => {
    const { skill } = await api.request("GET", skillPlugin(id));
    const revisionId = skill?.latest_revision_id;
    if (!revisionId) return { revisionId: null, files: [] };
    const { revision } = await api.request("GET", `${skillPlugin(id)}/revisions/${encodeURIComponent(revisionId)}`);
    return { revisionId, files: (revision?.files ?? []).map((file) => ({ path: file.path, size: file.size ?? null })) };
  }));
  handle("library:skill-file", ({ id, revisionId, path: file }) => authorized(async () => {
    const response = await api.fetch(`${api.apiBase}${skillPlugin(id)}/revisions/${encodeURIComponent(String(revisionId))}/content?${new URLSearchParams({ path: String(file) })}`, { headers: api.headers() });
    if (response.status === 415) throw new ApiError(415, "binary", "This binary file cannot be previewed as text.");
    if (!response.ok) throw await failure(response, "Could not load file content.");
    return { content: String((await response.json()).content ?? "") };
  }));
  handle("library:skill-revisions", ({ id }) => authorized(async () => {
    const { revisions } = await api.request("GET", `${skillPlugin(id)}/revisions`);
    return (revisions ?? []).map((revision) => ({ id: revision.id, createdAt: revision.createdAt ?? null, files: (revision.files ?? []).map((file) => ({ path: file.path, size: file.size ?? null })) }));
  }));
  handle("library:save-skill", ({ id, files }) => authorized(async () => {
    const parts = (Array.isArray(files) ? files : []).filter((file) => file && typeof file.path === "string" && typeof file.text === "string").slice(0, SKILL_MAX_FILES).map((file) => ({ path: file.path, bytes: Buffer.from(file.text, "utf8") }));
    if (!parts.length) throw new ApiError(400, "empty", "A skill needs at least one file.");
    const { contentType, body } = skillMultipart(parts);
    const response = await api.fetch(`${api.apiBase}/library/skills/${encodeURIComponent(String(id))}/revisions`, { method: "POST", headers: api.headers({ "content-type": contentType }), body });
    if (!response.ok) throw await failure(response, "That version was not saved.");
    const { revision } = await response.json();
    return { id: revision.id, createdAt: revision.createdAt ?? null };
  }));
  handle("library:upload-skill", ({ files, from, id }) => authorized(async () => {
    let parts = Array.isArray(files) ? files.filter((file) => file && typeof file.path === "string" && file.bytes).slice(0, SKILL_MAX_FILES).map((file) => ({ path: file.path, bytes: Buffer.from(file.bytes) })) : [];
    if (!parts.length && from === "files") {
      const chosen = await chooseFiles();
      if (!chosen.length) return { skill: null };
      parts = pickedSkillFiles(chosen);
    } else if (!parts.length) {
      const folder = await chooseFolder();
      if (!folder) return { skill: null };
      parts = collectSkillFiles(folder);
    }
    if (!parts.length) throw new ApiError(400, "empty", from === "files" ? "Those files could not be read." : "That folder has no files.");
    const { contentType, body } = skillMultipart(parts);
    const target = id ? `/library/skills/${encodeURIComponent(String(id))}/revisions` : "/library/skills";
    const response = await api.fetch(`${api.apiBase}${target}`, { method: "POST", headers: api.headers({ "content-type": contentType }), body });
    if (!response.ok) throw await failure(response, "That upload did not go through.");
    const stored = await response.json().catch(() => null);
    if (id && stored?.revision) return { revision: stored.revision };
    if (!stored?.skill || !stored.revision) throw new ApiError(502, "upload_failed", "That upload did not go through.");
    const listed = stored.revision.files ?? [];
    return { skill: { id: stored.skill.id, displayName: stored.skill.displayName, name: stored.revision.name, description: stored.revision.description ?? "", fileCount: listed.length, sizeBytes: listed.reduce((total, file) => total + (file.size ?? 0), 0) } };
  }));
  handle("library:personal-skills", () => authorized(() => api.request("GET", "/skills/personal").then((body) => body.skills ?? [], () => [])));
  handle("library:promote-skill", ({ id }) => authorized(() => api.request("POST", `/skills/${encodeURIComponent(String(id))}/promote`)));
  handle("library:add-skill-for-everyone", ({ id }) => authorized(() => api.request("POST", `/plugins/${encodeURIComponent(`skill:${String(id)}`)}/add`, {})));
  handle("library:restore-skill", ({ id }) => authorized(() => api.request("POST", `/skills/${encodeURIComponent(String(id))}/restore`)));
  handle("library:delete-skill", ({ id }) => authorized(async () => {
    const response = await api.fetch(`${api.apiBase}/library/skills/${encodeURIComponent(String(id))}`, { method: "DELETE", headers: api.headers() });
    if (!response.ok && response.status !== 404) throw await failure(response, "Could not remove that skill.");
    return { removed: true };
  }));

  handle("library:memory", () => authorized(() => api.request("GET", "/memory")));
  handle("library:write-memory", ({ operation, expectedVersion }) => authorized(() => {
    const op = operation?.op;
    const change = op === "save" ? { op, text: String(operation.text) }
      : op === "update" ? { op, index: Number(operation.index), text: String(operation.text) }
      : op === "remove" ? { op, index: Number(operation.index) }
      : null;
    if (!change) throw new ApiError(400, "invalid_request", "That memory change is not valid.");
    return api.request("POST", "/memory", { ...change, expectedVersion: expectedVersion ?? null });
  }));

  const inWorkspace = async (workspace, method, target, { body, query } = {}) => {
    if (!target) throw new ApiError(404, "not_found", "Unknown memory operation.");
    if (typeof workspace !== "string" || (workspace !== "" && !STORE_ID.test(workspace))) throw new ApiError(400, "invalid_request", "Choose a workspace.");
    const search = new URLSearchParams(Object.entries(query ?? {}).filter(([, value]) => typeof value === "string" && value));
    const response = await api.fetch(`${api.apiBase}${target}${search.size ? `?${search}` : ""}`, {
      method,
      headers: api.headers({ ...(body === undefined ? {} : { "content-type": "application/json" }), ...(workspace ? { "x-universe": workspace } : {}) }),
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!response.ok) throw await failure(response, "Could not reach memory stores. Reload before retrying.");
    return response.status === 204 ? null : response.json().catch(() => null);
  };

  handle("library:stores", ({ workspace }) => authorized(() => inWorkspace(workspace, "GET", storePath(), { query: { limit: "100", include_archived: "true" } })));
  handle("library:save-store", ({ workspace, id, ...fields }) => authorized(async () => (await inWorkspace(workspace, "POST", id ? storePath(id) : storePath(), { body: storeBody(fields) })).memory_store));
  handle("library:archive-store", ({ workspace, id }) => authorized(async () => (await inWorkspace(workspace, "POST", storePath(id, "archive"), { body: {} })).memory_store));
  handle("library:delete-store", ({ workspace, id }) => authorized(async () => {
    await inWorkspace(workspace, "DELETE", storePath(id));
    return { deleted: true };
  }));
  handle("library:notes", ({ workspace, storeId }) => authorized(() => inWorkspace(workspace, "GET", storePath(storeId, "memories"), { query: { depth: "0", limit: "50" } })));
  handle("library:note", ({ workspace, storeId, noteId }) => authorized(async () => (await inWorkspace(workspace, "GET", storePath(storeId, "memories", noteId))).memory));
  handle("library:save-note", ({ workspace, storeId, noteId, ...fields }) => authorized(async () => (await inWorkspace(workspace, "POST", noteId ? storePath(storeId, "memories", noteId) : storePath(storeId, "memories"), { body: noteBody(fields, Boolean(noteId)) })).memory));
  handle("library:delete-note", ({ workspace, storeId, noteId }) => authorized(async () => {
    await inWorkspace(workspace, "DELETE", storePath(storeId, "memories", noteId));
    return { deleted: true };
  }));
  handle("library:note-versions", ({ workspace, storeId, noteId, after }) => authorized(() => inWorkspace(workspace, "GET", storePath(storeId, "memory_versions"), { query: { memory_id: String(noteId), limit: "50", after } })));

  handle("library:menu", ({ items }) => new Promise((resolve) => {
    let chosen = null;
    const template = (Array.isArray(items) ? items : []).map((item) => {
      if (!item) return { type: "separator" };
      if (item.heading) return { label: String(item.heading), enabled: false };
      return { label: String(item.label), ...(item.detail ? { sublabel: String(item.detail) } : {}), ...(item.glyph ? { glyph: String(item.glyph) } : {}), ...(item.danger ? { danger: true } : {}), click: () => { chosen = String(item.id); } };
    });
    menu.buildFromTemplate(template).popup({ window: window(), callback: () => setImmediate(() => resolve(chosen)) });
  }));

  const logos = new Map();
  handle("connectors:logo", ({ src, slug }) => authorized(async () => {
    const target = logoPath(src, slug);
    if (!target) return { dataUrl: null };
    if (logos.has(target)) return { dataUrl: logos.get(target) };
    // A connector logo is a public file on the app's own origin.
    const response = await api.fetch(`${new URL(appBase).origin}${target}`, { headers: { "user-agent": api.userAgent } });
    const type = (response.headers.get("content-type") ?? "").split(";", 1)[0].trim();
    if (!response.ok || !LOGO_TYPES.test(type)) return { dataUrl: null };
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length > LOGO_MAX) return { dataUrl: null };
    const dataUrl = `data:${type};base64,${bytes.toString("base64")}`;
    logos.set(target, dataUrl);
    return { dataUrl };
  }));

  handle("connectors:sharing", () => authorized(() => api.request("GET", "/consumer/connectors/sharing")));
  handle("connectors:share", ({ workspace, connectionId, shared }) => authorized(() => api.request("POST", "/consumer/connectors/sharing", { workspace: String(workspace), connectionId: String(connectionId), shared: shared === true })));

  handle("connectors:list", ({ q, after }) => authorized(() => {
    const query = new URLSearchParams();
    if (typeof q === "string" && q.trim()) query.set("q", q.trim());
    if (typeof after === "string" && after) query.set("after", after);
    return api.request("GET", `/consumer/connectors${query.size ? `?${query}` : ""}`);
  }));
  handle("connectors:connect", ({ app }) => authorized(async () => {
    const { url } = await api.request("POST", "/consumer/connectors/connect", { app: String(app) });
    await requireExternalOpen(openOutside, url);
    return { opened: true };
  }));
  handle("connectors:disconnect", ({ id }) => authorized(() => api.request("DELETE", `/consumer/connectors/connections/${encodeURIComponent(String(id))}`)));
  return discussionRequests;
}

module.exports = { register, macPromptOf, routeUploadPaths,workspaceFileStream, saveWorkspaceFile, saveArtifactExport, platformArtifactRows, platformFilePath, designSystemPagePath, designSystemFileHistory, collectSkillFiles, pickedSkillFiles, skillMultipart, artifactQuery, mediaTypeOf, storePath, storeBody, noteBody, logoPath };

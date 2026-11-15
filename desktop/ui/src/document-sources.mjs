import { t } from "./i18n.mjs";
// Where a document in the editor is read from and saved to. The Mac's one
// editor (artifact-editor.mjs) edits every kind of Library document through
// this shape, so a memory note gets the same editor, autosave, conflict
// handling and version history as an artifact. Mirrors the web's
// lib/document-source.ts.
//
//   read()            → { format, mediaType, text|html|office|docx, revision, editable, maxBytes }
//   save(request)     → { revision }      request: { requestId, revision, text|html|docx|office }
//                       throws { code: "revision_conflict" } when `revision` is stale
//   history()         → [{ id, label, at }] newest first; the first is the current one
//   restore(id)       → { revision }      saves that version as a new one
//   save/restore accept an optional { isCurrent() } write context; a retired caller cannot start another bridge write.

const MEMORY_NOTE_MAX_BYTES = 102_400;
const OPERATION = { create: "Created", update: "Edited", delete: "Deleted" };

class SourceError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function assertCurrentWrite(context) {
  if (context?.isCurrent && !context.isCurrent()) throw new SourceError("account_changed", "The account changed. Open this document again.");
}

export function initialArtifactRead(snapshot, { artifactId, account, isCurrent }) {
  let pending = snapshot;
  return (identity, key, revision) => {
    const next = pending;
    pending = null;
    return next && isCurrent() && Number.isSafeInteger(account.generation) && identity.generation === account.generation && identity.userId === account.userId && key === `artifact:${artifactId}` && String(revision) === String(next.revision) ? next : null;
  };
}

/** An artifact through the artifacts bridge. */
export function artifactSource(bridge, artifactId) {
  return {
    key: `artifact:${artifactId}`,
    read: () => bridge.source({ artifactId }),
    save: (request, context) => { assertCurrentWrite(context); return bridge.saveSource({ artifactId, ...request }); },
  };
}

/** A workspace memory note through the library bridge: saved against its content SHA-256, versions from memory_versions. */
export function memoryNoteSource(bridge, { workspace, storeId, noteId, readOnly = false }) {
  let path = "";
  let current = "";
  const versions = new Map();
  const write = async (content, revision, context) => {
    assertCurrentWrite(context);
    try {
      const saved = await bridge.saveNote({ workspace, storeId, noteId, path, content, sha: revision });
      current = saved.content_sha256;
      return { revision: current };
    } catch (cause) {
      if (cause?.code === "precondition_failed") throw new SourceError("revision_conflict", "This note changed elsewhere.");
      throw cause;
    }
  };
  return {
    key: `memory:${workspace}:${storeId}:${noteId}`,
    async read() {
      const note = await bridge.note({ workspace, storeId, noteId });
      path = note.path;
      current = note.content_sha256;
      return { format: "file", mediaType: "text/markdown", text: note.content ?? "", revision: note.content_sha256, editable: !readOnly, maxBytes: MEMORY_NOTE_MAX_BYTES };
    },
    async save(request, context) {
      if (readOnly) throw new SourceError("artifact_unavailable", "Archived stores are read-only.");
      return write(String(request.text ?? ""), request.revision, context);
    },
    async history() {
      const page = await bridge.noteVersions({ workspace, storeId, noteId });
      versions.clear();
      for (const version of page.memory_versions) versions.set(version.id, version);
      return page.memory_versions.map((version) => ({ id: version.id, label: OPERATION[version.operation] ?? version.operation, at: version.created_at, restorable: version.content !== null }));
    },
    async restore(id, context) {
      const version = versions.get(id);
      if (!version || version.content === null) throw new SourceError("not_found", "That version cannot be restored.");
      return write(version.content, current, context);
    },
  };
}

const SKILL_FILE_MAX_BYTES = 1_048_576;
const TEXT_TYPES = { md: "text/markdown", markdown: "text/markdown", json: "application/json", yaml: "text/yaml", yml: "text/yaml" };

/**
 * One file of a skill through the library bridge. A skill's versions are whole
 * revisions, so the file's history is the skill's revisions, a save uploads a
 * new revision with this file changed and every other file as it was, and a
 * restore uploads that revision's files again. Mirrors the web's
 * lib/documents/skill-file-source.ts.
 */
export function skillFileSource(bridge, { skillId, path }) {
  const revisions = new Map();
  const latest = async (context) => {
    assertCurrentWrite(context);
    const found = await bridge.skill({ id: skillId });
    assertCurrentWrite(context);
    if (!found.revisionId) throw new SourceError("not_found", "This skill has no saved version.");
    return found;
  };
  const bundle = async (revisionId, files, context) => {
    const texts = [];
    for (const file of files) {
      assertCurrentWrite(context);
      try {
        texts.push({ path: file.path, text: (await bridge.skillFile({ id: skillId, revisionId, path: file.path })).content });
      } catch {
        throw new SourceError("artifact_unavailable", `${file.path} could not be read as text, so this skill can only be changed by uploading a new version.`);
      }
      assertCurrentWrite(context);
    }
    return texts;
  };
  const upload = async (files, context) => {
    assertCurrentWrite(context);
    return { revision: (await bridge.saveSkill({ id: skillId, files })).id };
  };
  return {
    key: `skill:${skillId}:${path}`,
    async read() {
      const current = await latest();
      const { content } = await bridge.skillFile({ id: skillId, revisionId: current.revisionId, path });
      const extension = path.split(".").pop()?.toLowerCase() ?? "";
      return { format: "file", mediaType: TEXT_TYPES[extension] ?? "text/plain", text: content, revision: current.revisionId, editable: true, maxBytes: SKILL_FILE_MAX_BYTES };
    },
    async save(request, context) {
      const current = await latest(context);
      if (current.revisionId !== request.revision) throw new SourceError("revision_conflict", "This skill changed elsewhere.");
      const files = await bundle(current.revisionId, current.files, context);
      return upload(files.map((file) => (file.path === path ? { path, text: String(request.text ?? "") } : file)), context);
    },
    async history() {
      const listed = [...await bridge.skillRevisions({ id: skillId })].sort((a, b) => String(b.createdAt ?? "").localeCompare(String(a.createdAt ?? "")));
      revisions.clear();
      for (const revision of listed) revisions.set(revision.id, revision);
      return listed.map((revision, index) => ({ id: revision.id, label: t("Version {value}", { value: listed.length - index }), at: revision.createdAt, restorable: index > 0 }));
    },
    async restore(id, context) {
      const target = revisions.get(id);
      if (!target) throw new SourceError("not_found", "That version could not be found.");
      return upload(await bundle(target.id, target.files, context), context);
    },
  };
}


/** The agent's real user prompt, with the same saved-base precondition for edits and restores. */
export function agentPromptSource(bridge, { agentId }) {
  let current = null;
  const versions = new Map();
  const write = async (prompt, expectedVersion, context) => {
    assertCurrentWrite(context);
    try {
      const saved = await bridge.savePrompt({ id: agentId, prompt, expectedVersion });
      current = saved.version;
      return { revision: String(current) };
    } catch (cause) {
      if (cause?.code === "version_conflict") throw new SourceError("revision_conflict", cause.message);
      throw cause;
    }
  };
  return {
    key: `agent-prompt:${agentId}`,
    async read() {
      const agent = await bridge.prompt({ id: agentId });
      current = agent.promptVersion;
      return { format: "file", mediaType: "text/markdown", text: agent.prompt ?? "", revision: current === null ? "none" : String(current), editable: !agent.archived, maxBytes: 100_000 };
    },
    async save(request, context) {
      const version = request.revision === "none" ? null : Number(request.revision);
      if (version !== null && (!Number.isSafeInteger(version) || version < 1)) throw new SourceError("revision_conflict", "Reload these instructions before saving.");
      return write(String(request.text ?? ""), version, context);
    },
    async history() {
      const rows = await bridge.promptVersions({ id: agentId });
      versions.clear();
      for (const row of rows) versions.set(String(row.version), row);
      return rows.map(row => ({ id: String(row.version), label: t("Version {version}", { version: row.version }), at: row.createdAt, restorable: !row.active }));
    },
    async restore(id, context) {
      const version = versions.get(id);
      if (!version) throw new SourceError("not_found", "That version could not be found.");
      return write(version.content, current, context);
    },
  };
}

const DESIGN_SYSTEM_FILE_MAX_BYTES = 2 * 1024 * 1024;
const DESIGN_SYSTEM_TYPES = { ...TEXT_TYPES, css: "text/css", html: "text/html", htm: "text/html", svg: "image/svg+xml", js: "text/javascript", jsx: "text/javascript", csv: "text/csv", txt: "text/plain" };

/**
 * One text file of a design system through the library bridge. Its history is
 * the system's versions that hold the file; a save or a restore is the
 * system's next version, refused when the system moved since the draft was
 * read. Mirrors the web's design-system file route.
 */
export function designSystemFileSource(bridge, { id, path }) {
  let file = path ?? null;
  let current = null;
  const write = async (change, base, context) => {
    assertCurrentWrite(context);
    try {
      const saved = await bridge.saveDesignSystemFile({ id, path: file, baseVersion: Number(base), ...change });
      current = saved.version;
      return { revision: String(current) };
    } catch (cause) {
      if (cause?.code === "conflict" || cause?.status === 409) throw new SourceError("revision_conflict", "Someone saved a newer version of this design system.");
      throw cause;
    }
  };
  return {
    key: `design-system:${id}:${path ?? ""}`,
    async read() {
      const body = await bridge.designSystemFile({ id, path: file });
      file = body.path;
      current = body.version;
      const extension = file.split(".").pop()?.toLowerCase() ?? "";
      return { format: "file", mediaType: DESIGN_SYSTEM_TYPES[extension] ?? "text/plain", text: body.text, revision: String(body.version), editable: body.editable, maxBytes: DESIGN_SYSTEM_FILE_MAX_BYTES, libraryRef: body.libraryRef };
    },
    save: (request, context) => write({ content: String(request.text ?? "") }, request.revision, context),
    async history() {
      const body = await bridge.designSystemFile({ id, path: file });
      return body.history.map((entry, index) => ({ id: String(entry.version), label: t("Version {version}", { version: entry.version }), at: entry.at, restorable: index > 0 }));
    },
    restore: (version, context) => write({ restoreVersion: Number(version) }, current, context),
  };
}

const PUBLISHED_TYPES = {
  html: "text/html", htm: "text/html", md: "text/markdown", markdown: "text/markdown", txt: "text/plain", json: "application/json",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
};
const PUBLISHED_MAX_BYTES = { office: 15 * 1024 * 1024, text: 2 * 1024 * 1024 };
const decodeBase64 = (value) => Uint8Array.from(atob(value), (character) => character.charCodeAt(0));
const encodeBase64 = (text) => btoa(Array.from(new TextEncoder().encode(text), (byte) => String.fromCharCode(byte)).join(""));

/** Whether a result an agent published opens in the document editor, from the file it opens to. */
export function publishedDocumentType(entry) {
  if (typeof entry !== "string" || entry.startsWith("tracking/")) return null;
  return PUBLISHED_TYPES[entry.split(".").pop()?.toLowerCase() ?? ""] ?? null;
}

/**
 * The file a result an agent published opens to, through the library bridge: a
 * save or a restore is the result's next version, refused when it moved since
 * the draft was read. Mirrors the web's platform artifact document route.
 */
export function publishedDocumentSource(bridge, { id }) {
  let current = null;
  const write = async (change, base, context) => {
    assertCurrentWrite(context);
    try {
      const saved = await bridge.savePublishedDocument({ id, baseVersion: Number(base), ...change });
      current = saved.version;
      return { revision: String(current) };
    } catch (cause) {
      if (cause?.code === "conflict" || cause?.status === 409) throw new SourceError("revision_conflict", "Someone saved a newer version of this file.");
      throw cause;
    }
  };
  return {
    key: `published:${id}`,
    async read() {
      const body = await bridge.publishedDocument({ id });
      current = body.version;
      const mediaType = publishedDocumentType(body.entry);
      const office = mediaType?.includes("openxmlformats");
      const common = { format: body.fileCount > 1 ? "site" : "file", mediaType, revision: String(body.version), maxBytes: office ? Math.ceil(PUBLISHED_MAX_BYTES.office * 4 / 3) : PUBLISHED_MAX_BYTES.text };
      if (office) return { ...common, office: body.content, editable: true };
      const text = new TextDecoder().decode(decodeBase64(body.content));
      return { ...common, text, html: text, editable: true };
    },
    save: (request, context) => write({ requestId: request.requestId, content: request.office ?? request.docx ?? encodeBase64(String(request.html ?? request.text ?? "")) }, request.revision, context),
    async history() {
      const body = await bridge.publishedDocument({ id });
      return [...body.history].sort((a, b) => b.version - a.version).map((entry, index) => ({
        id: String(entry.version), at: entry.created_at, restorable: index > 0,
        label: [t("Version {version}", { version: entry.version }), entry.changed_by?.kind === "agent" ? t("An agent") : entry.changed_by?.name].filter(Boolean).join(" · "),
      }));
    },
    restore: (version, context) => write({ requestId: crypto.randomUUID(), restoreVersion: Number(version) }, current, context),
    /** Saves a file a person added to a page as a new path; answers the relative path and the new version. */
    async addAsset({ name, content, revision }) {
      const added = await bridge.addPublishedAsset({ id, baseVersion: Number(revision), requestId: crypto.randomUUID(), name, content });
      current = added.version;
      return { path: added.path, revision: String(added.version) };
    },
    /** Sends a comment on the page, pointing at what `target` names. */
    addComment: ({ text, target, revision }) => bridge.addPlatformComment({ requestId: crypto.randomUUID(), id, text, base_version: Number(revision), target }),
  };
}

const MEETING_NOTE_MAX_BYTES = 1_048_576;
const NOTE_MARKERS = /^<!-- meeting-note:(?:begin|end) -->\n?/gm;

/**
 * A meeting note that stays on this Mac (Mac-only, signed out, or another
 * account's): its file, saved against the SHA-256 it was read at, so a note
 * its call or follow-up agent changed meanwhile is a conflict and the draft is
 * kept. Such a note has no shared copy, so it has no saved versions; a note
 * that may leave this Mac opens as its artifact instead.
 */
/** The person's own notes on a note its call is still writing: only the text under the generated region. */
export function liveMeetingNoteSource(bridge, { file }) {
  return {
    key: `meeting-own:${file}`,
    versioned: false,
    async read() {
      const { text, sha } = await bridge.readOwn({ file });
      return { format: "file", mediaType: "text/markdown", text, revision: sha, editable: true, maxBytes: MEETING_NOTE_MAX_BYTES };
    },
    async save(request, context) {
      assertCurrentWrite(context);
      try {
        const saved = await bridge.saveOwn({ file, content: String(request.text ?? ""), sha: request.revision });
        return { revision: saved.sha };
      } catch (cause) {
        if (cause?.code === "precondition_failed") throw new SourceError("revision_conflict", "This note changed on this Mac.");
        throw cause;
      }
    },
  };
}

export function localMeetingNoteSource(bridge, { file }) {
  return {
    key: `meeting:${file}`,
    versioned: false,
    async read() {
      const { content, sha } = await bridge.read({ file });
      if (content === null || content === undefined) throw new SourceError("not_found", "This meeting note is not on this Mac any more.");
      return { format: "file", mediaType: "text/markdown", text: String(content).replace(NOTE_MARKERS, ""), revision: sha, editable: true, maxBytes: MEETING_NOTE_MAX_BYTES };
    },
    async save(request, context) {
      assertCurrentWrite(context);
      try {
        const saved = await bridge.save({ file, content: String(request.text ?? ""), sha: request.revision });
        return { revision: saved.sha };
      } catch (cause) {
        if (cause?.code === "precondition_failed") throw new SourceError("revision_conflict", "This note changed on this Mac.");
        throw cause;
      }
    },
    async history() {
      return [];
    },
    async restore() {
      throw new SourceError("not_found", "This note has no saved versions.");
    },
  };
}

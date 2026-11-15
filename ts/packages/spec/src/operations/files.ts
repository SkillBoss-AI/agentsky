// Drive files: the Files plugin's (plugin:files) full I/O. Upload (resumable, no size cap), read and write, search,
// export and import, and send: revocable links, into a Session, and as email attachments (email.send). Every operation
// here answers 409 plugin_off while the workspace has plugin:files switched off or uninstalled, except file.export.
import { z } from "zod";
import { noInput, operation, operationGroup, WORKSPACE, type AnyOperation } from "./define";
import { jsonResponse } from "./wording";
import { BUNDLE_TEACH, filesBundle, importFields } from "./portable-bundles";

const filesImportInput = filesBundle.extend(importFields);

const id = (what: string) => z.string().trim().min(1).max(200).describe(what);
const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const ERROR_RESPONSE = {
  description: "Error — { error: { code, message } }",
  content: { "application/json": { schema: { type: "object", properties: { error: { type: "object", properties: { code: { type: "string" }, message: { type: "string" } } } } } } },
};

const list = operation({
  id: "file.list",
  host: "asteroids",
  http: { method: "GET", path: "/files", query: { limit: z.string().optional(), page: z.string().optional(), "ids[]": z.string().optional(), scope_id: z.string().optional(), expiring: z.string().optional() } },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { mcp: { name: "list_files", title: "List Drive files", input: { workspace: WORKSPACE, limit: z.number().int().min(1).max(100).optional(), cursor: z.string().max(4096).optional().describe("The page token of the previous page.") }, args: { cursor: "page" } }, openapi: { summary: "List files — your universe's uploads, or one session's files [read]", description: "Without `scope_id`, the universe's uploads. `scope_id=sess_…` lists that session's files: the copies minted from message content, channel attachments, and agent-stored files. `ids[]` (≤100) returns exactly those files in one page and cannot be combined with page/limit.", tags: ["files"], parameters: [{ name: "limit", in: "query", schema: { type: "integer", minimum: 1, maximum: 1000, default: 20 } }, { name: "page", in: "query", schema: { type: "string" }, description: "A next_page cursor" }, { name: "ids[]", in: "query", schema: { type: "array", items: { type: "string" } } }, { name: "scope_id", in: "query", schema: { type: "string" }, description: "sess_…" }, { name: "expiring", in: "query", schema: { type: "boolean" }, description: "false leaves out files with an expiry, which are mostly archives the system uploaded for a session." }], responses: { "200": jsonResponse("OK", ref("FileList")) } } },
  agent: true,
  teach: "Files uploaded to the workspace Drive (GET /files).",
  clients: ["web", "mac"],
});

const LINK_SECONDS = { min: 60, max: 604_800 };

/** The most text one read or write carries: larger files go through the resumable upload and the content route. */
export const FILE_TEXT_MAX_BYTES = 256 * 1024;
const UPLOAD_EXPIRES = { min: 3600, max: 7_776_000 };
const FILE_NAME = z.string().trim().min(1).max(255).refine((name) => !/[\\/]/.test(name), "filename is a plain name with no slash");

// The body is checked by the upload's own parser, which states each refusal (lib/file-uploads.ts
// parseCreateFileUpload); the tool states the shape.
const uploadCreate = operation({
  id: "file.upload.create",
  host: "asteroids",
  http: { method: "POST", path: "/files/uploads" },
  scope: "write",
  effect: "create",
  input: z.unknown(),
  surfaces: {
    mcp: { name: "start_file_upload", title: "Start a resumable upload of a large file", input: {
      filename: FILE_NAME.describe("The file's name, no folders"),
      size_bytes: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER).describe("The file's exact size in bytes"),
      mime_type: z.string().trim().min(1).max(255).optional().describe("Its media type; application/octet-stream when omitted"),
      expires_in_seconds: z.number().int().min(UPLOAD_EXPIRES.min).max(UPLOAD_EXPIRES.max).optional().describe("Expire the file after this long (3600 to 7776000); omitted, it never expires"),
      workspace: WORKSPACE,
    }, idempotent: false },
    sky: "files upload",
    openapi: {
      summary: "Start a resumable upload with no application file-size cap [write]",
      description:
        "JSON `{filename, size_bytes, mime_type?, expires_in_seconds?}` (expires_in_seconds 3600–7776000; omitted, the file never expires). " +
        "Send the bytes to `upload_url` as `PUT` requests carrying `Content-Range: bytes <first>-<last>/<size_bytes>`, " +
        "`chunk_size` bytes at a time: each answers 308 with `Range: bytes=0-<last received>` until the final chunk answers 200. " +
        "After a dropped connection, `PUT` with no body and `Content-Range: bytes */<size_bytes>` answers the same 308 or 200, " +
        "and the upload continues from the byte after the `Range`. The session lasts a week. " +
        "There is no application file-size cap; size_bytes must be a positive exact integer no greater than 9007199254740991. " +
        "Chunks are 64 MiB for direct storage uploads and at most 16 MiB through the app; follow the returned chunk_size.",
      tags: ["files"],
      body: { type: "object", required: ["filename", "size_bytes"], properties: { filename: { type: "string", maxLength: 255 }, size_bytes: { type: "integer", minimum: 1, maximum: Number.MAX_SAFE_INTEGER }, mime_type: { type: "string" }, expires_in_seconds: { type: "integer", minimum: UPLOAD_EXPIRES.min, maximum: UPLOAD_EXPIRES.max } } },
      responses: { "200": jsonResponse("OK", ref("FileUpload")) },
    },
  },
  agent: true,
  teach: "Upload a file of any size in pieces (POST /files/uploads): name it and state its exact size, and the answer has upload_url and chunk_size. " +
    "Write the bytes to upload_url yourself, from a shell: one PUT per piece of chunk_size bytes with the header `Content-Range: bytes <first>-<last>/<size_bytes>` " +
    "(for example `curl -X PUT -H 'Content-Range: bytes 0-67108863/200000000' --data-binary @piece upload_url`); each answers 308 with `Range: bytes=0-<last received>` and the last answers 200. " +
    "After a dropped connection, a PUT with no body and `Content-Range: bytes */<size_bytes>` says where to continue. Then call complete_file_upload with the upload's id to get the file. " +
    "The upload stays open for a week. For a small text file use write_file instead. 409 artifact_storage_limit when the workspace's storage is full.",
  clients: ["web", "mac"],
});

const uploadComplete = operation({
  id: "file.upload.complete",
  host: "asteroids",
  http: { method: "POST", path: "/files/uploads/{id}/complete", body: "ignored" },
  scope: "write",
  effect: "create",
  input: noInput,
  surfaces: {
    mcp: { name: "complete_file_upload", title: "Finish a resumable upload into a file", input: { upload_id: id("The upload id (fupl_…) from start_file_upload"), workspace: WORKSPACE }, args: { upload_id: "id" }, noBody: true },
    openapi: {
      summary: "Finish a resumable upload into a file [write]",
      description:
        "Once every byte is in, answers the File; retrying answers the same File. 409 upload_incomplete while bytes are missing; " +
        "410 upload_expired once the session has lapsed. Large files can take a while to complete: allow a few minutes.",
      tags: ["files"],
      params: { id: "The upload id (fupl_…)" },
      responses: { "200": jsonResponse("OK", ref("File")) },
    },
  },
  agent: true,
  teach: "Turn a fully written upload into a file (POST /files/uploads/{id}/complete); calling it again answers the same file. 409 upload_incomplete while bytes are missing, 410 upload_expired after a week. A large file can take a few minutes.",
  clients: ["web", "mac"],
});

const read = operation({
  id: "file.read",
  host: "asteroids",
  http: { method: "GET", path: "/files/{id}" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: {
    mcp: { name: "get_file", title: "Read one file's details", input: { file_id: id("The file id (file_…)"), workspace: WORKSPACE }, args: { file_id: "id" } },
    sky: "files get",
    openapi: { summary: "File metadata [read]", tags: ["files"], params: { id: "The file id" }, responses: { "200": jsonResponse("OK", ref("File")) } },
  },
  agent: true,
  teach: "One file's name, type, size and whether it can be downloaded (GET /files/{id}). Read its text with read_file.",
  clients: ["web", "mac"],
});

const remove = operation({
  id: "file.delete",
  host: "asteroids",
  http: { method: "DELETE", path: "/files/{id}" },
  scope: "write",
  effect: "destructive",
  input: noInput,
  surfaces: {
    mcp: { name: "delete_file", title: "Delete a file", input: { file_id: id("The file id (file_…)"), workspace: WORKSPACE }, args: { file_id: "id" } },
    sky: "files rm",
    openapi: { summary: "Delete a file [write]", description: "Soft delete: the file stops resolving everywhere, and every link to it ends; sessions that already received a copy keep it.", tags: ["files"], params: { id: "The file id" }, responses: { "200": jsonResponse("OK", ref("FileDeleted")) } },
  },
  agent: true,
  teach: "Delete a file, only when the person asked (DELETE /files/{id}): it stops resolving everywhere and its links end; a session that already received a copy keeps it. 400 file_is_session_resource for a file a session mounts: remove that resource instead.",
  clients: ["web", "mac"],
});

const FILE_TEXT = {
  type: "object",
  required: ["type", "id", "filename", "mime_type", "size_bytes", "encoding", "offset", "bytes", "next_offset", "content"],
  properties: {
    type: { type: "string", enum: ["file_text"] }, id: { type: "string" }, filename: { type: "string" }, mime_type: { type: "string" }, size_bytes: { type: "integer" },
    encoding: { type: "string", enum: ["utf8", "base64"], description: "How `content` carries the bytes" },
    offset: { type: "integer", description: "The first byte of this read" }, bytes: { type: "integer", description: "How many bytes this read carries" },
    next_offset: { type: ["integer", "null"], description: "Where the next read starts; null at the end of the file" },
    content: { type: "string" },
  },
};

const textRead = operation({
  id: "file.text.read",
  host: "asteroids",
  http: { method: "GET", path: "/files/{id}/text", query: { offset: z.string().regex(/^\d{1,16}$/, "offset is a byte offset").optional(), max_bytes: z.string().regex(/^\d{1,7}$/, "max_bytes is a byte count").optional(), encoding: z.enum(["utf8", "base64"], "encoding is utf8 or base64").optional() } },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: {
    mcp: { name: "read_file", title: "Read a file's content", input: {
      file_id: id("The file id (file_…)"),
      offset: z.number().int().min(0).optional().describe("The byte to start at; the next_offset of the previous read"),
      max_bytes: z.number().int().min(1).max(FILE_TEXT_MAX_BYTES).optional().describe("How many bytes at most (default 65536, up to 262144)"),
      encoding: z.enum(["utf8", "base64"]).optional().describe("utf8 (default) for text; base64 for any bytes"),
      workspace: WORKSPACE,
    }, args: { file_id: "id" } },
    sky: "files read",
    openapi: {
      summary: "Read part of a file's content as JSON [read]",
      description: `Up to \`max_bytes\` (default 65536, at most ${FILE_TEXT_MAX_BYTES}) from \`offset\`, as text (\`encoding=utf8\`, the default; a read never ends inside a character, and 422 \`not_text\` for bytes that are not UTF-8) or as \`base64\`. \`next_offset\` continues the read and is null at the end. The file must be downloadable (400 \`not_downloadable\`). The whole file, with ranges, is GET /files/{file_id}/content.`,
      tags: ["files"],
      parameters: [
        { name: "id", in: "path", required: true, schema: { type: "string" }, description: "The file id" },
        { name: "offset", in: "query", schema: { type: "integer", minimum: 0, default: 0 } },
        { name: "max_bytes", in: "query", schema: { type: "integer", minimum: 1, maximum: FILE_TEXT_MAX_BYTES, default: 65536 } },
        { name: "encoding", in: "query", schema: { type: "string", enum: ["utf8", "base64"], default: "utf8" } },
      ],
      responses: { "200": jsonResponse("OK", FILE_TEXT) },
    },
  },
  agent: true,
  teach: `Read a file's content a piece at a time (GET /files/{id}/text): up to max_bytes (default 65536, at most ${FILE_TEXT_MAX_BYTES}) from offset, as text, or as base64 with encoding base64 for a file that is not text (422 not_text). Pass next_offset back as offset to keep reading; null means the end. To find which file holds something, use search_files first.`,
  clients: [],
});

const fileWriteInput = z.object({
  filename: FILE_NAME,
  content: z.string().max(Math.ceil(FILE_TEXT_MAX_BYTES / 3) * 4 + 4),
  encoding: z.enum(["utf8", "base64"]).optional(),
  mime_type: z.string().trim().min(1).max(255).optional(),
  expires_in_seconds: z.number().int().min(UPLOAD_EXPIRES.min).max(UPLOAD_EXPIRES.max).optional(),
}).strict();

const write = operation({
  id: "file.write",
  host: "asteroids",
  http: { method: "POST", path: "/files/text" },
  scope: "write",
  effect: "create",
  input: fileWriteInput,
  surfaces: {
    mcp: { name: "write_file", title: "Write a small file", input: {
      filename: FILE_NAME.describe("The file's name, no folders"),
      content: z.string().max(Math.ceil(FILE_TEXT_MAX_BYTES / 3) * 4 + 4).describe("The file's content"),
      encoding: z.enum(["utf8", "base64"]).optional().describe("How content carries the bytes: utf8 (default) or base64"),
      mime_type: z.string().trim().min(1).max(255).optional().describe("Its media type; text/plain for utf8 and application/octet-stream for base64 when omitted"),
      expires_in_seconds: z.number().int().min(UPLOAD_EXPIRES.min).max(UPLOAD_EXPIRES.max).optional().describe("Expire the file after this long (3600 to 7776000); omitted, it never expires"),
      workspace: WORKSPACE,
    }, idempotent: false },
    sky: "files write",
    openapi: {
      summary: "Write a small file from JSON [write]",
      description: `A new file of at most ${FILE_TEXT_MAX_BYTES} bytes from \`content\` (\`encoding\` utf8, the default, or base64). 413 \`file_too_large\` past that: upload through POST /files/uploads. A file is written once; writing the same name again makes another file. 409 \`artifact_storage_limit\` when the workspace's storage is full.`,
      tags: ["files"],
      responses: { "201": jsonResponse("Created", ref("File")) },
    },
  },
  agent: true,
  teach: `Write a new file of at most ${FILE_TEXT_MAX_BYTES} bytes into the workspace's files (POST /files/text): its name and content, as text or base64. The answer is the file; reference its id from a message, send it into a chat with send_file_to_session, or share it with create_file_link. A file is written once: the same name again makes another file. For anything larger use start_file_upload.`,
  clients: [],
});

const SEARCH_QUERY = {
  q: z.string().trim().min(1, "q is what to search for").max(1000),
  limit: z.string().regex(/^\d{1,3}$/, "limit is 1 to 100").optional(),
  cursor: z.string().max(16_384).optional(),
  since: z.string().max(64).optional(),
  until: z.string().max(64).optional(),
};
const SEARCH_PARAMETERS = [
  { name: "q", in: "query", required: true, schema: { type: "string", maxLength: 1000 }, description: "Plain words (one case-insensitive match per item), \"an exact phrase\" (every matching line) or /a regex/ with optional i, s or u flags" },
  { name: "limit", in: "query", schema: { type: "integer", minimum: 1, maximum: 100, default: 20 } },
  { name: "cursor", in: "query", schema: { type: "string" }, description: "The nextCursor of the previous page" },
  { name: "since", in: "query", schema: { type: "string", format: "date-time" }, description: "Inclusive lower bound" },
  { name: "until", in: "query", schema: { type: "string", format: "date-time" }, description: "Exclusive upper bound" },
];
/** A page of search hits, as GET /context/search answers one source. */
export const SEARCH_PAGE = {
  type: "object",
  required: ["hits", "nextCursor", "partial", "coverage"],
  properties: {
    hits: { type: "array", items: { type: "object", required: ["source", "id", "title", "snippet", "ref"], properties: { source: { type: "string" }, id: { type: "string" }, title: { type: "string" }, snippet: { type: "string" }, path: { type: "string" }, line: { type: "integer" }, occurredAt: { type: "string" }, ref: { type: "object", description: "What the hit points at; a file hit is {kind: \"file\", fileId}, a note hit {kind: \"memory_note\", storeId, memoryId}" } } } },
    nextCursor: { type: ["string", "null"] },
    partial: { type: "boolean", description: "True when some items could not be read; a partial page with no hits is not conclusive" },
    coverage: { type: "string" },
  },
};
export { SEARCH_QUERY as FILE_SEARCH_QUERY, SEARCH_PARAMETERS as FILE_SEARCH_PARAMETERS };

const search = operation({
  id: "file.search",
  host: "asteroids",
  http: { method: "GET", path: "/files/search", query: SEARCH_QUERY },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: {
    mcp: { name: "search_files", title: "Search the workspace's files by name and content", input: {
      query: z.string().trim().min(1).max(1000).describe("Plain words, \"an exact phrase\" or /a regex/"),
      limit: z.number().int().min(1).max(100).optional().describe("Default 20."),
      cursor: z.string().max(16_384).optional().describe("The nextCursor of a previous page."),
      since: z.string().max(64).optional().describe("Inclusive ISO datetime lower bound on when the file was uploaded."),
      until: z.string().max(64).optional().describe("Exclusive ISO datetime upper bound."),
      workspace: WORKSPACE,
    }, args: { query: "q" } },
    sky: "files search",
    openapi: {
      summary: "Search the workspace's uploads by name and by the text inside them [read]",
      description: "The files source of GET /context/search on its own: each upload's name, and the content of those that are text. Each hit has the file's path, the line of the match, a snippet and a `ref` naming the file. A page reads at most 8 MiB of files; `partial` says when some could not be read.",
      tags: ["files"],
      parameters: SEARCH_PARAMETERS,
      responses: { "200": jsonResponse("OK", SEARCH_PAGE) },
    },
  },
  agent: true,
  teach: "Search the workspace's uploaded files by name and by the text inside them (GET /files/search). query is plain words (one case-insensitive match per file), \"an exact phrase\" (every matching line) or /a regex/. Each hit has the file's name, the line and a snippet, and ref.fileId is the file: read it with read_file. Pass nextCursor back as cursor; a partial page with no hits is not conclusive. To search chats, memory and everything else too, use search_context.",
  clients: [],
});

const linkCreate = operation({
  id: "file.link.create",
  host: "asteroids",
  http: { method: "POST", path: "/files/{id}/links", body: "optional" },
  scope: "read",
  effect: "create",
  input: z.object({ expires_in_seconds: z.number().int().min(LINK_SECONDS.min).max(LINK_SECONDS.max).optional() }).strict(),
  surfaces: {
    mcp: { name: "create_file_link", title: "Make a download link for a file", input: { file_id: id("The file id (file_…)"), expires_in_seconds: z.number().int().min(LINK_SECONDS.min).max(LINK_SECONDS.max).optional().describe("How long the link lasts: 60 to 604800 seconds; an hour when omitted") }, args: { file_id: "id" }, idempotent: false },
    sky: "files link",
    openapi: {
      summary: "Make a download link for a file [read]",
      description: "A link anyone can download the file with, with no key, until it expires (`expires_in_seconds`, 60 to 604800, default 3600, never past the key's own expiry). The link answers for the key that made it: revoking that key, its person losing access to the workspace or the Session, or the file being deleted or changed ends it at once, and every such link answers 404. So does revoking the link itself (DELETE /files/{id}/links/{link_id}). Made with a person's own key only (403 `restricted_token` for a workspace key, an app or a restricted key). 400 `not_downloadable` for a file that cannot be downloaded.",
      tags: ["files"],
      params: { id: "The file id" },
      bodyRequired: false,
      responses: { "201": jsonResponse("Created", { type: "object", required: ["id", "url", "expires_at"], properties: { id: { type: "string", description: "The link's id (flink_…): revoke it with DELETE /files/{id}/links/{link_id}" }, url: { type: "string", format: "uri" }, expires_at: { type: "string", format: "date-time" } } }) },
    },
  },
  agent: true,
  teach: "Make a link that downloads one file without a key, for someone who has none (POST /files/{id}/links). It lasts an hour unless expires_in_seconds says otherwise (60 to 604800), never past your key's expiry, and stops working when your key is revoked, you lose access to the file, the file is deleted, or the link is revoked (revoke_file_link with the id in the answer). Only share it with someone who should have the file: anyone holding the link can download it.",
  clients: [],
});

const linkDownload = operation({
  id: "file.link.download",
  host: "asteroids",
  http: { method: "GET", path: "/files/links/{token}", credential: "none" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: {
    openapi: {
      summary: "Download a file by its link",
      description: "The file a link from POST /files/{id}/links was made for, with no credential: the signed link is the permission, answered as GET /files/{id}/content is (ranges included). A forged or expired link, one whose key no longer stands or whose maker may no longer read the file, and one for a file deleted or changed since, all answer 404.",
      tags: ["files"],
      params: { token: "The link token (fl_…)" },
      security: null,
      responses: { "200": { description: "The file's bytes" }, "206": { description: "One byte range" }, "302": { description: "A short-lived storage URL for a large file" } },
    },
  },
  agent: false,
  teach: "Open a file link (GET /files/links/{token}) with no key.",
  clients: [],
});


const FILE_LINK = {
  type: "object",
  required: ["id", "file_id", "created_by", "created_at", "expires_at", "revoked_at", "status"],
  properties: {
    id: { type: "string", description: "flink_…" }, file_id: { type: "string" }, created_by: { type: "string", description: "The user whose key made it" },
    created_at: { type: "string", format: "date-time" }, expires_at: { type: "string", format: "date-time" }, revoked_at: { type: ["string", "null"], format: "date-time" },
    status: { type: "string", enum: ["active", "expired", "revoked"] },
  },
};

const linkList = operation({
  id: "file.link.list",
  host: "asteroids",
  http: { method: "GET", path: "/files/{id}/links" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: {
    mcp: { name: "list_file_links", title: "List a file's download links", input: { file_id: id("The file id (file_…)"), workspace: WORKSPACE }, args: { file_id: "id" } },
    sky: "files links",
    openapi: { summary: "List the download links made for a file [read]", description: "Newest first, at most 200: who made each, when it ends, and whether it is active, expired or revoked. The link's URL is answered only when it is made.", tags: ["files"], params: { id: "The file id" }, responses: { "200": jsonResponse("OK", { type: "object", required: ["data"], properties: { data: { type: "array", items: FILE_LINK } } }) } },
  },
  agent: true,
  teach: "The download links made for one file, newest first (GET /files/{id}/links): who made each, when it ends, and whether it is active, expired or revoked. A link's URL is shown only when it is made.",
  clients: [],
});

const linkRevoke = operation({
  id: "file.link.revoke",
  host: "asteroids",
  http: { method: "DELETE", path: "/files/{id}/links/{link_id}" },
  scope: "write",
  effect: "destructive",
  input: noInput,
  surfaces: {
    mcp: { name: "revoke_file_link", title: "Revoke a file's download link", input: { file_id: id("The file id (file_…)"), link_id: id("The link id (flink_…) from create_file_link or list_file_links"), workspace: WORKSPACE }, args: { file_id: "id" } },
    sky: "files unlink",
    openapi: { summary: "Revoke one download link of a file [write]", description: "The link answers 404 from now on; the file and its other links are untouched. The link's maker, or a workspace owner or admin, revokes it (403 `forbidden` otherwise). Revoking a revoked link answers it again.", tags: ["files"], params: { id: "The file id", link_id: "The link id (flink_…)" }, responses: { "200": jsonResponse("Revoked", FILE_LINK) } },
  },
  agent: true,
  teach: "End one download link of a file at once (DELETE /files/{id}/links/{link_id}): anyone holding it gets 404 from now on. The file and its other links stay. You revoke a link you made; a workspace owner or admin revokes any.",
  clients: [],
});

const sendInput = z.object({ session_id: z.string().trim().min(1).max(200), mount_path: z.string().trim().min(1).max(1024).optional() }).strict();

const send = operation({
  id: "file.send",
  host: "asteroids",
  http: { method: "POST", path: "/files/{id}/send", invalid: "expected {session_id, mount_path?}" },
  scope: "write",
  effect: "create",
  input: sendInput,
  surfaces: {
    mcp: { name: "send_file_to_session", title: "Send a file into a Session", input: {
      file_id: id("The file id (file_…)"),
      session_id: id("The Session that receives the file"),
      mount_path: z.string().trim().min(1).max(1024).optional().describe("Where it lands under /workspace; a path of its own when omitted, named in the answer"),
      workspace: WORKSPACE,
    }, args: { file_id: "id" }, idempotent: false },
    sky: "files send",
    openapi: {
      summary: "Send a file into a Session [write]",
      description: "The file is copied read-only into the Session's workspace before its next turn, by the rule POST /sessions/{id}/resources adds a file with: you must be able to prompt the Session, and it must be in the workspace the file is in. Answers the Session's new resource.",
      tags: ["files"],
      params: { id: "The file id" },
      responses: { "200": jsonResponse("The Session's new resource", { type: "object" }) },
    },
  },
  agent: true,
  teach: "Send a file into a Session (POST /files/{id}/send): it is copied read-only into that Session's workspace before its next turn, at mount_path or at the path the answer names. You must be able to prompt the Session. To send a file to a person outside, use create_file_link, or send_email with attachments.",
  clients: [],
});

const exportFiles = operation({
  id: "file.export",
  host: "asteroids",
  http: { method: "GET", path: "/files/export", query: { include_deleted: z.enum(["true", "false"]).optional(), content: z.enum(["inline", "reference"]).optional() } },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { mcp: { name: "export_files", title: "Export the workspace's uploads", input: { workspace: WORKSPACE, include_deleted: z.enum(["true", "false"]).optional(), content: z.enum(["inline", "reference"]).optional() } }, sky: "files export", openapi: { summary: "Export the workspace's uploads with their Session mounts, as a portable bundle [read]", description: `agentsky.files.v1: each upload's body, name, type, kind, attach-by-default, expiry and which Sessions mount it where. A Session's own copy of a mounted file is not listed; the attach makes it again. ${BUNDLE_TEACH}`, tags: ["files"], parameters: [{ name: "include_deleted", in: "query", schema: { type: "string", enum: ["true", "false"] } }, { name: "content", in: "query", schema: { type: "string", enum: ["inline", "reference"] } }], responses: { "200": jsonResponse("The bundle", z.toJSONSchema(filesBundle)) } } },
  agent: true,
  teach: `Export the workspace's uploads as an agentsky.files.v1 bundle (GET /files/export); import with POST /files/import. ${BUNDLE_TEACH}`,
  clients: [],
});

const importFiles = operation({
  id: "file.import",
  host: "asteroids",
  http: { method: "POST", path: "/files/import", body: "required" },
  scope: "write",
  effect: "change",
  input: filesImportInput,
  surfaces: { mcp: { name: "import_files", title: "Import uploads into the workspace", input: { workspace: WORKSPACE, ...filesImportInput.shape } }, sky: "files import", openapi: { summary: "Import an agentsky.files.v1 bundle into the workspace [write]", description: `An upload imported before (same source file) is unchanged; deleted or expired source files are skipped; each new one passes the workspace storage capacity (409 artifact_storage_limit). A Session mount is re-made only into a Session of this workspace you may prompt, named in session_map; any other is listed in references_dropped and not made. ${BUNDLE_TEACH}`, tags: ["files"], body: z.toJSONSchema(filesImportInput), responses: { "200": jsonResponse("What the import did", { type: "object", required: ["request_id", "created", "unchanged"], properties: { request_id: { type: "string" }, created: { type: "integer" }, unchanged: { type: "integer" }, skipped_deleted: { type: "integer" }, skipped_expired: { type: "integer" }, references_attached: { type: "integer" }, references_dropped: { type: "array", items: { type: "object" } }, files: { type: "array", items: { type: "object", properties: { source_id: { type: "string" }, id: { type: "string" } } } } } }), "400": ERROR_RESPONSE, "403": ERROR_RESPONSE, "409": ERROR_RESPONSE, "422": ERROR_RESPONSE } } },
  agent: true,
  teach: `Import an agentsky.files.v1 bundle into the workspace (POST /files/import). ${BUNDLE_TEACH}`,
  clients: [],
});


export const FILE_OPERATIONS: AnyOperation[] = [list, linkCreate, linkDownload, exportFiles, importFiles, uploadCreate, uploadComplete, read, remove, textRead, write, search, linkList, linkRevoke, send];

export const driveFiles = { list: list, linkCreate: linkCreate, linkDownload: linkDownload, exportFiles, importFiles, uploadCreate, uploadComplete, read, remove, textRead, write, search, linkList, linkRevoke, send };

export const FILES_GROUP = operationGroup({
  host: "asteroids",
  prefix: "/files",
  operations: FILE_OPERATIONS,
  exceptions: [
    { method: "GET", path: "/files/usage", reason: "Not yet pinned; no MCP tool forwards to it. Moves with the rest of /files." },
    { method: "GET", path: "/files/{id}/content", reason: "Binary: answers the file's bytes." },
    { method: "PATCH", path: "/files/{id}", reason: "Not yet pinned; no MCP tool forwards to it. Moves with the rest of /files." },
    { method: "POST", path: "/files", reason: "Binary: reads a multipart file upload from the request, not a JSON input." },
    { method: "PUT", path: "/files/uploads/{id}/content", reason: "Binary: the body is the file's bytes." },
  ],
});

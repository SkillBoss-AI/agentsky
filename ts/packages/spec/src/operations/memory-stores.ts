// Memory stores: the Library's memory folders. Every route checks the migration and the ids before it reads the body,
// so input stays in the handler where the route read it; the table's `body` only documents it.
import { z } from "zod";
import { noInput, operation, operationGroup, WORKSPACE, type AnyOperation, type ToolRequest } from "./define";
import { jsonResponse } from "./wording";
import { FILE_SEARCH_PARAMETERS, FILE_SEARCH_QUERY, SEARCH_PAGE } from "./files";

const id = (what: string) => z.string().trim().min(1).max(200).describe(what);
const seg = encodeURIComponent;
const precondition = z.object({ type: z.literal("content_sha256"), content_sha256: z.string().regex(/^[a-f0-9]{64}$/) });
const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const ERROR_RESPONSE = {
  description: "Error — { error: { code, message } }",
  content: { "application/json": { schema: { type: "object", properties: { error: { type: "object", properties: { code: { type: "string" }, message: { type: "string" } } } } } } },
};
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const saveNoteRequest = (a: Record<string, any>): ToolRequest => ({ method: "POST", path: `/memory_stores/${seg(a.store_id)}/memories${a.note_id ? `/${seg(a.note_id)}` : ""}`, workspace: a.workspace, body: { content: a.content, ...(a.path ? { path: a.path } : {}), ...(a.precondition ? { precondition: a.precondition } : {}) } });

const listStores = operation({
  id: "memory_store.list",
  host: "asteroids",
  http: { method: "GET", path: "/memory_stores", query: { include_archived: z.string().optional(), after: z.string().optional(), limit: z.string().optional() } },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { mcp: { name: "list_memory_stores", title: "List memory stores", input: {}, defaults: { limit: 100 } }, openapi: { operationId: "listMemoryStores", summary: "List memory stores [read]", parameters: [{ name: "include_archived", in: "query", schema: { type: "boolean" } }, { name: "after", in: "query", schema: { type: "string" } }, { name: "limit", in: "query", schema: { type: "integer", maximum: 100 } }], responses: { "200": jsonResponse("List of memory stores", { type: "object", required: ["memory_stores", "has_more"], properties: { memory_stores: { type: "array", items: ref("MemoryStore") }, has_more: { type: "boolean" }, next_cursor: { type: "string", description: "Opaque cursor; pass as `after` on the next request." } } }) } } },
  agent: true,
  teach: "The workspace's memory stores, the Library's memory folders (GET /memory_stores).",
  clients: ["web", "mac"],
});

const createStore = operation({
  id: "memory_store.create",
  host: "asteroids",
  http: { method: "POST", path: "/memory_stores", body: "optional" },
  scope: "write",
  effect: "create",
  input: z.unknown(),
  surfaces: { openapi: { operationId: "createMemoryStore", summary: "Create a memory store [write]", body: { type: "object", required: ["name"], properties: { name: { type: "string", maxLength: 255 }, description: { type: "string", maxLength: 4096 }, attach_by_default: { type: "string", enum: ["none", "read_only"] } } }, responses: { "201": jsonResponse("Created memory store", { type: "object", required: ["memory_store"], properties: { memory_store: ref("MemoryStore") } }) } } },
  agent: true,
  teach: "Create a memory store (POST /memory_stores).",
  clients: ["web", "mac"],
});

const readStore = operation({
  id: "memory_store.read",
  host: "asteroids",
  http: { method: "GET", path: "/memory_stores/{store_id}" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { openapi: { operationId: "getMemoryStore", summary: "Get a memory store [read]", params: { store_id: "The memory store id (memstore_…)" }, responses: { "200": jsonResponse("Memory store", { type: "object", required: ["memory_store"], properties: { memory_store: ref("MemoryStore") } }), "404": ERROR_RESPONSE } } },
  agent: true,
  teach: "Read a memory store (GET /memory_stores/{store_id}).",
  clients: ["web", "mac"],
});

const updateStore = operation({
  id: "memory_store.update",
  host: "asteroids",
  http: { method: "POST", path: "/memory_stores/{store_id}", body: "ignored" },
  scope: "write",
  effect: "change",
  input: noInput,
  surfaces: { openapi: { operationId: "updateMemoryStore", summary: "Update a memory store [write]", params: { store_id: "The memory store id (memstore_…)" }, body: { type: "object", properties: { name: { type: "string", maxLength: 255 }, description: { type: "string", maxLength: 4096 }, attach_by_default: { type: "string", enum: ["none", "read_only"] } } }, responses: { "200": jsonResponse("Updated memory store", { type: "object", required: ["memory_store"], properties: { memory_store: ref("MemoryStore") } }), "404": ERROR_RESPONSE } } },
  agent: true,
  teach: "Update a memory store (POST /memory_stores/{store_id}).",
  clients: ["web", "mac"],
});

const deleteStore = operation({
  id: "memory_store.delete",
  host: "asteroids",
  http: { method: "DELETE", path: "/memory_stores/{store_id}" },
  scope: "write",
  effect: "destructive",
  input: noInput,
  surfaces: { openapi: { operationId: "deleteMemoryStore", summary: "Delete a memory store [write]", params: { store_id: "The memory store id (memstore_…)" }, responses: { "204": { description: "Deleted" }, "404": ERROR_RESPONSE } } },
  agent: true,
  teach: "Delete a memory store and its notes (DELETE /memory_stores/{store_id}).",
  clients: ["web", "mac"],
});

const archiveStore = operation({
  id: "memory_store.archive",
  host: "asteroids",
  http: { method: "POST", path: "/memory_stores/{store_id}/archive", body: "ignored" },
  scope: "write",
  effect: "change",
  input: noInput,
  surfaces: { openapi: { operationId: "archiveMemoryStore", summary: "Archive a memory store (one-way, idempotent) [write]", params: { store_id: "The memory store id (memstore_…)" }, responses: { "200": jsonResponse("Archived memory store", { type: "object", required: ["memory_store"], properties: { memory_store: ref("MemoryStore") } }), "404": ERROR_RESPONSE } } },
  agent: true,
  teach: "Archive a memory store, one way (POST /memory_stores/{store_id}/archive).",
  clients: ["web", "mac"],
});

const searchNotes = operation({
  id: "memory.search",
  host: "asteroids",
  http: { method: "GET", path: "/memory_stores/search", query: { ...FILE_SEARCH_QUERY, store: z.string().trim().min(1).max(200).optional() } },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: {
    mcp: { name: "search_memory", title: "Search the workspace's memory notes", input: {
      query: z.string().trim().min(1).max(1000).describe("Plain words, \"an exact phrase\" or /a regex/"),
      store: z.string().trim().min(1).max(200).optional().describe("Only this memory store, by its name"),
      limit: z.number().int().min(1).max(100).optional().describe("Default 20."),
      cursor: z.string().max(16_384).optional().describe("The nextCursor of a previous page."),
      since: z.string().max(64).optional().describe("Inclusive ISO datetime lower bound on when the note last changed."),
      until: z.string().max(64).optional().describe("Exclusive ISO datetime upper bound."),
      workspace: WORKSPACE,
    }, args: { query: "q" } },
    sky: "notes search",
    openapi: {
      operationId: "searchMemories",
      summary: "Search the notes of the workspace's memory stores, by path and content [read]",
      description: "The notes source of GET /context/search on its own, across every memory store that is not archived, or one store with `store` (its name). Each hit has the note's path, the line of the match, a snippet and a `ref` naming the store and the note.",
      tags: ["memory"],
      parameters: [...FILE_SEARCH_PARAMETERS, { name: "store", in: "query", schema: { type: "string" }, description: "A memory store's name" }],
      responses: { "200": jsonResponse("OK", SEARCH_PAGE) },
    },
  },
  agent: true,
  teach: "Search the workspace's memory notes by path and content (GET /memory_stores/search), across every memory store or one named by store. query is plain words (one case-insensitive match per note), \"an exact phrase\" (every matching line) or /a regex/. Each hit has the note's path, the line and a snippet; ref.storeId and ref.memoryId are the note: read it with read_memory_note. Pass nextCursor back as cursor.",
  clients: [],
});

const listNotes = operation({
  id: "memory.list",
  host: "asteroids",
  http: { method: "GET", path: "/memory_stores/{store_id}/memories", query: { path_prefix: z.string().optional(), depth: z.string().optional(), after: z.string().optional(), limit: z.string().optional() } },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { mcp: { name: "list_memory_notes", title: "List memory notes", input: { store_id: id("Memory store id"), path_prefix: z.string().max(1024).optional().describe("A folder ending in /"), workspace: WORKSPACE, cursor: z.string().max(4096).optional().describe("The cursor of the previous page.") }, args: { cursor: "after" }, defaults: { limit: 100 } }, openapi: { operationId: "listMemories", summary: "List memories in a store [read]", parameters: [{ name: "store_id", in: "path", required: true, schema: { type: "string" }, description: "The memory store id (memstore_…)" }, { name: "path_prefix", in: "query", schema: { type: "string" }, description: "Must end with / (default: /)" }, { name: "depth", in: "query", schema: { type: "integer", enum: [0, 1] } }, { name: "after", in: "query", schema: { type: "string" } }, { name: "limit", in: "query", schema: { type: "integer", maximum: 100 } }], responses: { "200": jsonResponse("List of memories", { type: "object", required: ["memories", "has_more"], properties: { memories: { type: "array", items: { oneOf: [ref("MemoryCompact"), { type: "object", required: ["type", "path"], properties: { type: { type: "string", enum: ["memory_prefix"] }, path: { type: "string", description: "Common path prefix ending with /" } } }] } }, has_more: { type: "boolean" }, next_cursor: { type: "string", description: "Opaque cursor; pass as `after` on the next request." } } }), "404": ERROR_RESPONSE } } },
  agent: true,
  teach: "The notes in one memory store, optionally under a folder (GET /memory_stores/{id}/memories).",
  clients: ["web", "mac"],
});

const createNote = operation({
  id: "memory.create",
  host: "asteroids",
  http: { method: "POST", path: "/memory_stores/{store_id}/memories", body: "ignored" },
  scope: "write",
  effect: "create",
  input: noInput,
  surfaces: { mcp: { name: "save_memory_note", title: "Write a memory note", input: { store_id: id("Memory store id"), note_id: id("Note id, to update").optional(), path: z.string().trim().min(1).max(1024).optional().describe("Path of a new note, e.g. /projects/launch.md"), content: z.string().max(100_000), precondition: precondition.optional().describe("For edits, pass the content_sha256 returned by read_memory_note. A changed note returns 409.") }, request: saveNoteRequest }, openapi: { operationId: "createMemory", summary: "Create a memory [write]", params: { store_id: "The memory store id (memstore_…)" }, body: { type: "object", required: ["path"], properties: { path: { type: "string", description: "Absolute path starting with /" }, content: { type: "string", maxLength: 102400 } } }, responses: { "201": jsonResponse("Created memory", { type: "object", required: ["memory", "version_id"], properties: { memory: ref("MemoryFull"), version_id: { type: "string" } } }), "409": ERROR_RESPONSE } } },
  agent: true,
  teach: "Create a note at a path, or save a new version of an existing note (pass note_id), as the Library's document editor does (POST /memory_stores/{id}/memories[/{note_id}]). Every save keeps the earlier version. Read before editing and send the returned content_sha256 as precondition. A conflict returns 409; reload and resolve it. Omitting precondition retains legacy unconditional-write behavior.",
  clients: ["web", "mac"],
});

const readNote = operation({
  id: "memory.read",
  host: "asteroids",
  http: { method: "GET", path: "/memory_stores/{store_id}/memories/{memory_id}" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { mcp: { name: "read_memory_note", title: "Read a memory note", input: { store_id: id("Memory store id"), note_id: id("Note id") }, args: { note_id: "memory_id" } }, openapi: { operationId: "getMemory", summary: "Get a memory with content [read]", params: { store_id: "The memory store id (memstore_…)", memory_id: "The memory id (mem_…)" }, responses: { "200": jsonResponse("Memory with content", { type: "object", required: ["memory"], properties: { memory: ref("MemoryFull") } }), "404": ERROR_RESPONSE } } },
  agent: true,
  teach: "One memory note with its content (GET /memory_stores/{id}/memories/{note_id}).",
  clients: ["web", "mac"],
});

const saveNote = operation({
  id: "memory.save",
  host: "asteroids",
  http: { method: "POST", path: "/memory_stores/{store_id}/memories/{memory_id}", body: "optional" },
  scope: "write",
  effect: "change",
  input: z.unknown(),
  surfaces: { openapi: { operationId: "updateMemory", summary: "Update a memory [write]", params: { store_id: "The memory store id (memstore_…)", memory_id: "The memory id (mem_…)" }, body: { type: "object", properties: { content: { type: "string", maxLength: 102400 }, path: { type: "string", description: "Rename the memory to this path" }, precondition: { type: "object", required: ["type", "content_sha256"], properties: { type: { type: "string", enum: ["content_sha256"] }, content_sha256: { type: "string" } } } } }, responses: { "200": jsonResponse("Updated memory", { type: "object", required: ["memory", "version_id"], properties: { memory: ref("MemoryFull"), version_id: { type: "string" } } }), "404": ERROR_RESPONSE, "409": ERROR_RESPONSE } } },
  agent: true,
  teach: "Save a new version of a note: its content or path (POST /memory_stores/{store_id}/memories/{memory_id}).",
  clients: ["web", "mac"],
});

const deleteNote = operation({
  id: "memory.delete",
  host: "asteroids",
  http: { method: "DELETE", path: "/memory_stores/{store_id}/memories/{memory_id}" },
  scope: "write",
  effect: "destructive",
  input: noInput,
  surfaces: { mcp: { name: "delete_memory_note", title: "Delete a memory note", input: { store_id: id("Memory store id"), note_id: id("Note id") }, args: { note_id: "memory_id" } }, openapi: { operationId: "deleteMemory", summary: "Delete a memory [write]", params: { store_id: "The memory store id (memstore_…)", memory_id: "The memory id (mem_…)" }, responses: { "204": { description: "Deleted" }, "404": ERROR_RESPONSE } } },
  agent: true,
  teach: "Delete one note from a workspace memory store, as the Memory list's Delete note does (DELETE /memory_stores/{id}/memories/{note_id}). Agents of the workspace stop reading it at once. Not in an archived store. Only when the person asked.",
  clients: ["web", "mac"],
});

const listVersions = operation({
  id: "memory_version.list",
  host: "asteroids",
  http: { method: "GET", path: "/memory_stores/{store_id}/memory_versions", query: { after: z.string().optional(), limit: z.string().optional(), memory_id: z.string().optional() } },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { openapi: { operationId: "listMemoryVersions", summary: "List memory versions for a store [read]", parameters: [{ name: "store_id", in: "path", required: true, schema: { type: "string" }, description: "The memory store id (memstore_…)" }, { name: "memory_id", in: "query", schema: { type: "string" }, description: "Filter to a single memory" }, { name: "after", in: "query", schema: { type: "string" } }, { name: "limit", in: "query", schema: { type: "integer", maximum: 100 } }], responses: { "200": jsonResponse("List of memory versions", { type: "object", required: ["memory_versions", "has_more"], properties: { memory_versions: { type: "array", items: ref("MemoryVersion") }, has_more: { type: "boolean" }, next_cursor: { type: "string", description: "Opaque cursor; pass as `after` on the next request." } } }), "404": ERROR_RESPONSE } } },
  agent: true,
  teach: "A store's note versions, newest first (GET /memory_stores/{store_id}/memory_versions).",
  clients: ["web", "mac"],
});

const readVersion = operation({
  id: "memory_version.read",
  host: "asteroids",
  http: { method: "GET", path: "/memory_stores/{store_id}/memory_versions/{version_id}" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { openapi: { operationId: "getMemoryVersion", summary: "Get a single memory version [read]", params: { store_id: "The memory store id (memstore_…)", version_id: "The memory version id (memver_…)" }, responses: { "200": jsonResponse("Memory version", { type: "object", required: ["memory_version"], properties: { memory_version: ref("MemoryVersion") } }), "404": ERROR_RESPONSE } } },
  agent: true,
  teach: "One version of a note (GET /memory_stores/{store_id}/memory_versions/{version_id}).",
  clients: ["web", "mac"],
});

const redactVersion = operation({
  id: "memory_version.redact",
  host: "asteroids",
  http: { method: "POST", path: "/memory_stores/{store_id}/memory_versions/{version_id}/redact", body: "ignored" },
  scope: "write",
  effect: "destructive",
  input: noInput,
  surfaces: { openapi: { operationId: "redactMemoryVersion", summary: "Redact the content of a memory version [write]", params: { store_id: "The memory store id (memstore_…)", version_id: "The memory version id (memver_…)" }, responses: { "200": jsonResponse("Redacted memory version", { type: "object", required: ["memory_version"], properties: { memory_version: ref("MemoryVersion") } }), "404": ERROR_RESPONSE, "409": ERROR_RESPONSE } } },
  agent: true,
  teach: "Scrub a version's content; the live head cannot be redacted (POST /memory_stores/{store_id}/memory_versions/{version_id}/redact).",
  clients: ["web", "mac"],
});

const importInput = z.object({
  request_id: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),
  format: z.literal("agentsky.memory.v1"),
  notes: z.array(z.object({
    path: z.string().min(1).max(1024),
    content: z.string().max(102400),
    expected_sha: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  }).strict()).min(1).max(100),
}).strict();

const exportOutput = z.object({
  format: z.literal("agentsky.memory.v1"),
  scope: z.literal("current"),
  revision: z.string(),
  notes: z.array(z.object({ path: z.string(), content: z.string(), content_sha256: z.string() })),
  next_cursor: z.string().nullable(),
});
const importOutput = z.object({
  imported: z.number().int(),
  memories: z.array(z.object({ id: z.string(), version_id: z.string(), path: z.string() })),
});

const exportStore = operation({
  id: "memory_store.export",
  host: "asteroids",
  http: {
    method: "GET",
    path: "/memory_stores/{store_id}/export",
    query: { cursor: z.string().max(4096).optional(), limit: z.coerce.number().int().min(1).max(100).default(100) },
  },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: {
    mcp: {
      name: "export_memory_store",
      title: "Export current memory notes",
      input: { store_id: id("Memory store id"), cursor: z.string().optional(), limit: z.number().int().min(1).max(100).optional() },
    },
    openapi: {
      operationId: "exportMemoryStore",
      summary: "Export a revision-consistent page of current notes [read]",
      params: { store_id: "Memory store id" },
      parameters: [
        { name: "cursor", in: "query", schema: { type: "string" } },
        { name: "limit", in: "query", schema: { type: "integer", minimum: 1, maximum: 100 } },
      ],
      responses: {
        "200": jsonResponse("Current memory export page", z.toJSONSchema(exportOutput)),
        "400": ERROR_RESPONSE, "403": ERROR_RESPONSE, "404": ERROR_RESPONSE, "409": ERROR_RESPONSE,
      },
    },
  },
  agent: true,
  clients: ["web", "mac"],
  teach: "Export current notes one page at a time. Keep the same cursor scope. A concurrent edit returns 409 export_changed and requires restarting the export. Historical versions remain available through memory_versions.",
});

const importStore = operation({
  id: "memory_store.import",
  host: "asteroids",
  http: { method: "POST", path: "/memory_stores/{store_id}/import", body: "required" },
  scope: "write",
  effect: "change",
  input: importInput,
  surfaces: {
    mcp: { name: "import_memory_notes", title: "Import a memory note batch", input: { store_id: id("Memory store id"), ...importInput.shape } },
    openapi: {
      operationId: "importMemoryNotes",
      summary: "Import an atomic, replayable batch of up to 100 notes [write]",
      params: { store_id: "Memory store id" },
      body: z.toJSONSchema(importInput),
      responses: {
        "200": jsonResponse("Original import receipt", z.toJSONSchema(importOutput)),
        "400": ERROR_RESPONSE, "403": ERROR_RESPONSE, "404": ERROR_RESPONSE, "409": ERROR_RESPONSE,
      },
    },
  },
  agent: true,
  clients: ["web", "mac"],
  teach: "Import up to 100 notes atomically. Existing paths require expected_sha from a current read. Reuse request_id only to retry the same batch. Batches commit independently. Imported content records the local authenticated writer.",
});

export const memoryStores = { exportStore, importStore, listStores: listStores, createStore: createStore, readStore: readStore, updateStore: updateStore, deleteStore: deleteStore, archiveStore: archiveStore, listNotes: listNotes, searchNotes, createNote: createNote, readNote: readNote, saveNote: saveNote, deleteNote: deleteNote, listVersions: listVersions, readVersion: readVersion, redactVersion: redactVersion };

export const MEMORY_STORE_OPERATIONS: AnyOperation[] = [exportStore, importStore, listStores, createStore, readStore, updateStore, deleteStore, archiveStore, searchNotes, listNotes, createNote, readNote, saveNote, deleteNote, listVersions, readVersion, redactVersion];

export const MEMORY_STORES_GROUP = operationGroup({
  host: "asteroids",
  prefix: "/memory_stores",
  operations: MEMORY_STORE_OPERATIONS,
  exceptions: [],
});

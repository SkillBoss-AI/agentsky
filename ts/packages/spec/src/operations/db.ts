// The workspace's key-value database (RFC-0183 section 4, db.*; F52). Values are files of one task per workspace.
import { z } from "zod";
import { noInput, operation, operationGroup, type AnyOperation } from "./define";
import { jsonResponse } from "./wording";
import { BUNDLE_TEACH, databaseBundle, historyImportResult, importFields } from "./portable-bundles";

const ERROR_RESPONSE = {
  description: "Error — { error: { code, message } }",
  content: { "application/json": { schema: { type: "object", properties: { error: { type: "object", properties: { code: { type: "string" }, message: { type: "string" } } } } } } },
};
const importInput = databaseBundle.extend(importFields);

const text = z.string().optional();
const ns = z.string().min(1).max(63).describe("Namespace: lowercase letters, digits, dashes or underscores");
const key = z.string().min(1).max(200).describe("Key: letters, digits, dots, colons, at signs, dashes or underscores");
const MEMBERS = "Only the workspace's members use its database: a viewer, a guest or someone removed gets 403 forbidden, with a key or through an agent acting for them.";
const ENTRY = { type: "object", required: ["namespace", "key", "value", "version", "updated_at"], properties: { namespace: { type: "string" }, key: { type: "string" }, value: {}, version: { type: "string", description: "sha256 of the stored value; pass it back as if_version" }, updated_at: { type: "string", format: "date-time" } } };

const describe = operation({
  id: "db.describe",
  host: "asteroids",
  http: { method: "GET", path: "/db" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { mcp: { name: "describe_database", title: "Read the workspace database's namespaces", input: {} }, sky: "db ls", openapi: { summary: "The workspace database: its namespaces, sizes and limits [read]", description: `Each namespace with its key count and bytes, the total, and the limits (100 namespaces, 10,000 keys each, 256 KB per value, 100 MB in all). Values are files of the workspace's database task, stored and billed as the workspace's files. ${MEMBERS}`, responses: { "200": jsonResponse("OK", { type: "object", properties: { namespaces: { type: "array", items: { type: "object", properties: { name: { type: "string" }, keys: { type: "integer" }, bytes: { type: "integer" } } } }, bytes: { type: "integer" }, limits: { type: "object" } } }) } } },
  agent: true,
  teach: "The workspace's key-value database: each namespace with its keys and bytes, and the limits (GET /db).",
  clients: [],
});

const exportAll = operation({
  id: "db.export",
  host: "asteroids",
  http: { method: "GET", path: "/db/export", query: { after: text, limit: text, history: z.enum(["true", "false"]).optional(), content: z.enum(["inline", "reference"]).optional() } },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { mcp: { name: "export_database", title: "Export the workspace database", input: { after: z.string().max(300).optional().describe("The next of the page before"), limit: z.number().int().min(1).max(100).optional(), history: z.enum(["true", "false"]).optional().describe("true: the whole database with every key's history, as an agentsky.database.v1 bundle for POST /db/import"), content: z.enum(["inline", "reference"]).optional() } }, sky: "db export", openapi: { summary: "Every value of the workspace database, a page at a time; or, with history=true, a portable bundle [read]", description: `Entries in (namespace, key) order with their versions, up to 100 a page; follow \`next\` (namespace/key) until it is null. "export" and "import" are therefore never namespaces. With history=true the answer is instead one agentsky.database.v1 bundle: every key's versions oldest first and whether it is deleted now (after and limit do not apply). ${BUNDLE_TEACH} ${MEMBERS}`, parameters: [{ name: "after", in: "query", required: false, schema: { type: "string" } }, { name: "limit", in: "query", required: false, schema: { type: "integer", minimum: 1, maximum: 100 } }, { name: "history", in: "query", required: false, schema: { type: "string", enum: ["true", "false"] } }, { name: "content", in: "query", required: false, schema: { type: "string", enum: ["inline", "reference"] } }], responses: { "200": jsonResponse("OK", { oneOf: [{ type: "object", required: ["entries", "next"], properties: { entries: { type: "array", items: ENTRY }, next: { type: ["string", "null"] } } }, z.toJSONSchema(databaseBundle)] }) } } },
  agent: true,
  teach: "Export every value of the workspace database, a page at a time; follow next until null (GET /db/export).",
  clients: [],
});

const keys = operation({
  id: "db.keys",
  host: "asteroids",
  http: { method: "GET", path: "/db/{namespace}", query: { prefix: text, after: text, limit: text } },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { mcp: { name: "list_database_keys", title: "List keys in a database namespace", input: { namespace: ns, prefix: z.string().max(200).optional(), after: z.string().max(200).optional(), limit: z.number().int().min(1).max(100).optional() }, args: { namespace: "namespace" } }, sky: "db ls", openapi: { summary: "The keys of one namespace in key order [read]", description: `Up to 100 a page with each key's version, size and update time; \`next\` is the key to pass as after. ${MEMBERS}`, parameters: [{ name: "namespace", in: "path", required: true, schema: { type: "string" } }, { name: "prefix", in: "query", required: false, schema: { type: "string" } }, { name: "after", in: "query", required: false, schema: { type: "string" } }, { name: "limit", in: "query", required: false, schema: { type: "integer" } }], responses: { "200": jsonResponse("OK", { type: "object", properties: { keys: { type: "array", items: { type: "object" } }, next: { type: ["string", "null"] } } }) } } },
  agent: true,
  teach: "The keys of one database namespace in key order, optionally by prefix (GET /db/{namespace}).",
  clients: [],
});

const get = operation({
  id: "db.get",
  host: "asteroids",
  http: { method: "GET", path: "/db/{namespace}/{key}" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { mcp: { name: "get_database_value", title: "Read a database value", input: { namespace: ns, key }, args: { namespace: "namespace", key: "key" } }, sky: "db get", openapi: { summary: "One value with its version [read]", description: `404 not_found when the key holds nothing. ${MEMBERS}`, params: { namespace: "The namespace", key: "The key" }, responses: { "200": jsonResponse("OK", ENTRY) } } },
  agent: true,
  teach: "Read one value of the workspace database with its version (GET /db/{namespace}/{key}).",
  clients: [],
});

const put = operation({
  id: "db.put",
  host: "asteroids",
  http: { method: "PUT", path: "/db/{namespace}/{key}" },
  scope: "write",
  effect: "change",
  input: z.unknown(),
  surfaces: { mcp: { name: "put_database_value", title: "Store a database value", input: { namespace: ns, key, value: z.unknown().describe("Any JSON value"), if_version: z.string().max(64).optional().describe("Write only while the key holds this version; \"\" only when it is absent") }, args: { namespace: "namespace", key: "key" } }, sky: "db put", openapi: { summary: "Store a JSON value under a key [write]", description: `Body {value, if_version?}. Without if_version the later write wins. With it, the write lands only while the key still holds that version ("" only when absent), else 409 version_conflict: concurrent writers each read, then write with the version they read, and exactly one wins. 413 value_too_large over 256 KB; 409 namespace_full or database_full at a limit. ${MEMBERS}`, params: { namespace: "The namespace", key: "The key" }, body: { type: "object", required: ["value"], properties: { value: {}, if_version: { type: "string" } } }, responses: { "200": jsonResponse("OK", ENTRY) } } },
  agent: true,
  teach: "Store a JSON value under a key of the workspace database; pass if_version to write only over the version you read (PUT /db/{namespace}/{key}).",
  clients: [],
});

const remove = operation({
  id: "db.delete",
  host: "asteroids",
  http: { method: "DELETE", path: "/db/{namespace}/{key}" },
  scope: "write",
  effect: "destructive",
  input: noInput,
  surfaces: { mcp: { name: "delete_database_value", title: "Remove a database value", input: { namespace: ns, key }, args: { namespace: "namespace", key: "key" } }, sky: "db rm", openapi: { summary: "Remove a key [write]", description: `Answers {deleted}; its earlier versions stay in the database task's file history. ${MEMBERS}`, params: { namespace: "The namespace", key: "The key" }, responses: { "200": jsonResponse("OK", { type: "object", properties: { deleted: { type: "boolean" } } }) } } },
  agent: true,
  teach: "Remove one key of the workspace database (DELETE /db/{namespace}/{key}).",
  clients: [],
});

const importAll = operation({
  id: "db.import",
  host: "asteroids",
  http: { method: "POST", path: "/db/import", body: "required" },
  scope: "write",
  effect: "change",
  input: importInput,
  surfaces: { mcp: { name: "import_database", title: "Import a database bundle into the workspace database", input: importInput.shape }, sky: "db import", openapi: { summary: "Import an agentsky.database.v1 bundle into the workspace database [write]", description: `Takes GET /db/export?history=true's bundle plus request_id. Key histories are appended; the database's limits are checked before anything is written (409 namespace_full or database_full). ${BUNDLE_TEACH} ${MEMBERS}`, body: z.toJSONSchema(importInput), responses: { "200": jsonResponse("What the import did", historyImportResult), "400": ERROR_RESPONSE, "403": ERROR_RESPONSE, "409": ERROR_RESPONSE, "422": ERROR_RESPONSE } } },
  agent: true,
  teach: `Import a database bundle from GET /db/export?history=true into this workspace's database (POST /db/import). ${BUNDLE_TEACH}`,
  clients: [],
});

export const db = { describe, export: exportAll, import: importAll, keys, get, put, delete: remove };
export const DB_OPERATIONS: AnyOperation[] = [describe, exportAll, importAll, keys, get, put, remove];

export const DB_GROUP = operationGroup({ host: "asteroids", prefix: "/db", operations: DB_OPERATIONS, exceptions: [] });

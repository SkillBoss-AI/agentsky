// Cursor chat / composer history.
// Source: ~/Library/Application Support/Cursor/User/globalStorage/state.vscdb (SQLite)
//         ~/Library/Application Support/Cursor/User/workspaceStorage/*/state.vscdb
//
// Tables used:
//   composerHeaders – one row per composer: composerId, workspaceId, createdAt, lastUpdatedAt,
//                     isArchived, isSubagent, value (JSON head with name/subtitle/workspace)
//   cursorDiskKV    – key=composerData:<id> : composer metadata + fullConversationHeadersOnly
//                   – key=bubbleId:<composerId>:<bubbleId> : individual message bubble
//
// Bubble types: 1=user, 2=assistant.
// capabilityType: 15=tool call/result (toolFormerData has id/name/rawArgs/status),
//                 30=thinking (thinking field as JSON string with {text}).
//
// De-duplication vs "cursor" native source: that source reads ~/.cursor/projects JSONL
// (agent-transcript format).  composer data in state.vscdb is the chat UI and is never
// stored under ~/.cursor/projects – no overlap.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { FORMAT } from "../normalize.mjs";

const GLOBAL_DB = "Library/Application Support/Cursor/User/globalStorage/state.vscdb";
const WORKSPACE_DB_GLOB = "Library/Application Support/Cursor/User/workspaceStorage";

function dbRoots(home) {
  const roots = [];
  const global = path.join(home, GLOBAL_DB);
  if (fs.existsSync(global)) roots.push(global);
  const wsRoot = path.join(home, WORKSPACE_DB_GLOB);
  try {
    for (const d of fs.readdirSync(wsRoot)) {
      const p = path.join(wsRoot, d, "state.vscdb");
      if (fs.existsSync(p)) roots.push(p);
    }
  } catch { /* no workspace storage */ }
  return roots;
}

/** workspaceStorage/<id>/workspace.json → the folder (or first folder of a .code-workspace) that id stands for. */
function workspaceFolders(home) {
  const out = new Map();
  const wsRoot = path.join(home, WORKSPACE_DB_GLOB);
  let ids = []; try { ids = fs.readdirSync(wsRoot); } catch { return out; }
  for (const id of ids) {
    try {
      const j = JSON.parse(fs.readFileSync(path.join(wsRoot, id, "workspace.json"), "utf8"));
      let uri = j.folder;
      if (!uri && j.workspace) { const w = JSON.parse(fs.readFileSync(new URL(j.workspace), "utf8")); uri = w.folders?.[0]?.path ? new URL(w.folders[0].path, j.workspace).href : null; }
      if (uri?.startsWith("file://")) out.set(id, decodeURIComponent(new URL(uri).pathname));
    } catch { /* remote or deleted workspace */ }
  }
  return out;
}
const uriPath = (u) => (typeof u === "string" ? (u.startsWith("file://") ? decodeURIComponent(new URL(u).pathname) : u) : u?.fsPath || u?.path || "");

const PYTHON_BACKUP = `import sqlite3,sys
from pathlib import Path
source=sqlite3.connect(Path(sys.argv[1]).as_uri()+'?mode=ro',uri=True)
target=sqlite3.connect(sys.argv[2])
source.backup(target)
target.close();source.close()`;
const PYTHON_QUERY = `import json,sqlite3,sys
from pathlib import Path
connection=sqlite3.connect(Path(sys.argv[1]).as_uri()+'?mode=ro',uri=True)
connection.row_factory=sqlite3.Row
print(json.dumps([dict(row) for row in connection.execute(sys.argv[2])]))
connection.close()`;

/** Use the system SQLite CLI when available, otherwise Python's standard sqlite3. */
function sqlite(db, sql, target) {
  try {
    return execFileSync("sqlite3", target ? ["-readonly", db, `.backup '${target.replace(/'/g, "''")}'`] : ["-json", db, sql], {
      encoding: "utf8", maxBuffer: 512 * 1024 * 1024,
    });
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return execFileSync("python3", ["-c", target ? PYTHON_BACKUP : PYTHON_QUERY, db, target ?? sql], {
      encoding: "utf8", maxBuffer: 512 * 1024 * 1024,
    });
  }
}

/** Snapshot through SQLite so committed WAL pages and the main database are consistent. */
function tempCopy(dbPath) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cursor-chat-"));
  const target = path.join(dir, "snapshot.vscdb");
  try {
    // SQLite's backup takes a consistent view including committed WAL pages.
    sqlite(dbPath, null, target);
    return target;
  } catch (error) {
    fs.rmSync(dir, { recursive: true, force: true });
    throw new Error(`Cannot snapshot Cursor history: ${error.message}`);
  }
}

function queryJson(db, sql) {
  // A failed/oversized query is an explicit collection failure, not an empty history.
  const out = sqlite(db, sql);
  return JSON.parse(out || "[]");
}

// Read blobs as hex for local inspection. Only JSON text is exported; opaque bytes
// are omitted with an explicit source gap so encoded secrets cannot bypass scrubbing.
const valueColumns = "key, typeof(value) AS storage_type, CASE WHEN typeof(value)='blob' THEN NULL ELSE value END AS value, CASE WHEN typeof(value)='blob' THEN hex(value) ELSE NULL END AS value_hex";
const rowValue = (row) => row.value ?? Buffer.from(row.value_hex ?? "", "hex").toString("utf8");

function parseThinking(raw) {
  if (!raw) return "";
  if (typeof raw === "object") return raw.text || JSON.stringify(raw);
  try {
    const p = JSON.parse(raw);
    if (p && typeof p.text === "string") return p.text;
    return raw;
  } catch { return raw; }
}

function parseInput(rawArgs) {
  if (!rawArgs) return {};
  try { return JSON.parse(rawArgs); } catch { return { _raw: rawArgs }; }
}

/** Convert bubbles (ordered by fullConversationHeadersOnly) into trace/v1 messages. */
function buildMessages(headers, bubbleMap) {
  const messages = [];

  for (const h of headers) {
    const bub = bubbleMap.get(h.bubbleId);
    if (!bub) continue;

    const ts = h.createdAt || bub.createdAt || null;
    const btype = bub.type ?? h.type;
    const capType = bub.capabilityType ?? h.grouping?.capabilityType ?? null;

    if (btype === 1) {
      // User message
      const text = bub.text || bub.richText || "";
      const attachments = [];
      for (const img of (bub.images || [])) {
        attachments.push({ kind: "image", media_type: img.mediaType || "image/png", name: img.fileName || "" });
      }
      if (text || attachments.length) {
        messages.push({ role: "user", ts, text, ...(attachments.length ? { attachments } : {}) });
      }
      continue;
    }

    if (btype === 2) {
      if (capType === 30) {
        // Thinking bubble
        const thinking = parseThinking(bub.thinking);
        if (thinking) messages.push({ role: "assistant", ts, text: "", thinking });
        continue;
      }

      if (capType === 15) {
        // Tool call + result bubble
        const tfd = bub.toolFormerData;
        if (tfd && tfd.toolCallId) {
          const callId = tfd.toolCallId;
          const name = tfd.name || "tool";
          const input = parseInput(tfd.rawArgs);
          const isError = tfd.status === "failed" || tfd.status === "error";

          // Attach call to preceding assistant bubble or create new one
          const last = messages[messages.length - 1];
          if (last?.role === "assistant" && !last.text && !last.thinking) {
            (last.tool_calls ||= []).push({ id: callId, name, input });
          } else {
            messages.push({ role: "assistant", ts, text: "", tool_calls: [{ id: callId, name, input }] });
          }
          // Result – the binary is protobuf; emit empty text to satisfy tool_use_id linkage
          messages.push({ role: "tool", ts, tool_use_id: callId, tool_name: name, is_error: isError, text: "" });
        }
        continue;
      }

      // Normal assistant text / fallback
      const text = bub.text || "";
      const thinking = parseThinking(bub.thinking);
      if (text || thinking) {
        messages.push({ role: "assistant", ts, text, ...(thinking ? { thinking } : {}) });
      }
    }
  }
  return messages;
}

function* collectDb(dbPath, home) {
  const tmp = tempCopy(dbPath);
  if (!tmp) return;
  try {
    // Load composer metadata
    const headers = queryJson(tmp, "SELECT * FROM composerHeaders ORDER BY lastUpdatedAt ASC");
    if (!headers.length) return;

    const composerIds = headers.map((h) => h.composerId);

    // Load all bubbleId keys for these composers in one query
    const idList = composerIds.map((id) => `'${id.replace(/'/g, "''")}'`).join(",");
    const bubbleRows = queryJson(tmp, `SELECT ${valueColumns} FROM cursorDiskKV WHERE key LIKE 'bubbleId:%' AND substr(key, 10, instr(substr(key,10),':')-1) IN (${idList})`);

    // Build per-composer bubble maps
    const perComposer = new Map();
    for (const row of bubbleRows) {
      // key = bubbleId:<composerId>:<bubbleId>
      const rest = row.key.slice("bubbleId:".length);
      const colon = rest.indexOf(":");
      if (colon < 0) continue;
      const cid = rest.slice(0, colon);
      const bid = rest.slice(colon + 1);
      let bub;
      try { bub = JSON.parse(rowValue(row)); } catch { continue; }
      let map = perComposer.get(cid);
      if (!map) { map = new Map(); perComposer.set(cid, map); }
      map.set(bid, bub);
    }

    // Load composerData for each (to get fullConversationHeadersOnly order)
    const cdRows = queryJson(tmp, `SELECT ${valueColumns} FROM cursorDiskKV WHERE key LIKE 'composerData:%' AND substr(key, 14) IN (${idList})`);
    const composerData = new Map();
    for (const row of cdRows) {
      const cid = row.key.slice("composerData:".length);
      try { composerData.set(cid, JSON.parse(rowValue(row))); } catch { }
    }

    const folders = workspaceFolders(home);
    // Pre-edit contents Cursor keeps for every file a composer changed, referenced by contentKey.
    const contentKeys = [...composerData.values()].flatMap((cd) => Object.values(cd?.originalFileStates ?? {}).map((f) => f?.contentKey)).filter((k) => typeof k === "string");
    const originals = new Map();
    const originalRows = new Map();
    for (let i = 0; i < contentKeys.length; i += 400) {
      const list = contentKeys.slice(i, i + 400).map((k) => `'${k.replace(/'/g, "''")}'`).join(",");
      for (const r of queryJson(tmp, `SELECT ${valueColumns} FROM cursorDiskKV WHERE key IN (${list})`)) { originals.set(r.key, rowValue(r)); originalRows.set(r.key, r); }
    }
    for (const h of headers) {
      const cid = h.composerId;
      const bubMap = perComposer.get(cid) || new Map();
      const cd = composerData.get(cid);
      const orderedHeaders = cd?.fullConversationHeadersOnly || [];
      if (!orderedHeaders.length && bubMap.size === 0) continue;

      let meta;
      try { meta = JSON.parse(h.value); } catch { meta = {}; }

      const messages = buildMessages(orderedHeaders, bubMap);
      if (!messages.length && !bubMap.size) continue;

      const models = [...new Set(
        [...bubMap.values()]
          .map((b) => b.modelType)
          .filter((m) => m && typeof m === "string")
      )];

      const started = h.createdAt ? new Date(Number(h.createdAt)).toISOString() : null;
      const ended = h.lastUpdatedAt ? new Date(Number(h.lastUpdatedAt)).toISOString() : null;
      const wsId = cd?.workspaceIdentifier ?? meta.workspaceIdentifier ?? {};
      const repos = (cd?.trackedGitRepos ?? []).filter((r) => r?.repoPath);
      const workspace = uriPath(wsId.uri) || folders.get(wsId.id || h.workspaceId) || repos[0]?.repoPath || "";
      const touched = [
        ...Object.entries(cd?.originalFileStates ?? {}).map(([uri, f]) => {
          const raw = f?.contentKey ? originals.get(f.contentKey) : null;
          let before = null; try { before = raw == null ? null : typeof JSON.parse(raw) === "string" ? JSON.parse(raw) : raw; } catch { before = raw; }
          return { path: uriPath(uri), op: "write", ...(f?.isNewlyCreated ? { created: true } : before != null ? { original_text: before } : {}) };
        }),
        ...(cd?.newlyCreatedFiles ?? []).map((f) => ({ path: uriPath(f?.uri), op: "write", created: true })),
        ...(cd?.context?.fileSelections ?? []).map((f) => ({ path: uriPath(f?.uri ?? f), op: "read" })),
      ].filter((f) => f.path);
      const modelName = cd?.modelConfig?.modelName;

      const sourceGaps = [];
      const sourceRow = (row) => {
        if (row.storage_type !== "blob") return row;
        const { value_hex, ...rest } = row;
        try {
          const value = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.from(value_hex, "hex"));
          JSON.parse(value);
          return { ...rest, value, encoding: "utf8_json" };
        } catch {
          sourceGaps.push(`Opaque SQLite blob omitted from ${row.key}: it cannot be safely decoded and redacted.`);
          return { ...rest, value: null, value_omitted: "opaque binary cannot be safely decoded and redacted" };
        }
      };
      const rawRecords = [
        { table: "composerHeaders", row: h },
        ...cdRows.filter((row) => row.key === `composerData:${cid}`).map((row) => ({ table: "cursorDiskKV", row: sourceRow(row) })),
        ...bubbleRows.filter((row) => row.key.startsWith(`bubbleId:${cid}:`)).map((row) => ({ table: "cursorDiskKV", row: sourceRow(row) })),
        ...[...new Set(Object.values(cd?.originalFileStates ?? {}).map((f) => f?.contentKey))].filter((key) => originalRows.has(key)).map((key) => ({ table: "cursorDiskKV", row: sourceRow(originalRows.get(key)) })),
      ];
      yield {
        format: FORMAT,
        harness: "cursor-chat",
        session_id: `cursor-chat-${createHash("sha256").update(`cursor-chat:${cid}`).digest("hex").slice(0, 16)}`,
        model: (modelName && modelName !== "default" ? modelName : "") || models[0] || "",
        ...(models.length > 1 ? { models } : {}),
        title: meta.name || meta.subtitle || "",
        started_at: started,
        ended_at: ended,
        cwd: workspace,
        ...(repos.length ? { git: { root: repos[0].repoPath, branch: repos[0].branches?.at(-1)?.branchName || "" }, tracked_git_repos: repos.map((r) => ({ path: r.repoPath, branches: (r.branches ?? []).map((b) => b.branchName) })) } : {}),
        ...(touched.length ? { touched_files: touched } : {}),
        ...(cd?.contextTokensUsed != null ? { context_usage: { tokens_used: cd.contextTokensUsed, token_limit: cd.contextTokenLimit, breakdown: cd.promptTokenBreakdown?.categories } } : {}),
        source: dbPath,
        raw_source: rawRecords.map((record) => JSON.stringify(record)).join("\n") + "\n",
        ...(sourceGaps.length ? { source_gaps: sourceGaps } : {}),
        messages,
      };
    }
  } finally {
    fs.rmSync(path.dirname(tmp), { recursive: true, force: true });
  }
}

export default {
  id: "cursor-chat",
  name: "Cursor Chat / Composer",
  kind: "local",
  roots: (home) => dbRoots(home),

  *collect(root, ctx = {}) {
    yield* collectDb(root, ctx.home || root.slice(0, root.indexOf("/Library/")) || os.homedir());
  },
};

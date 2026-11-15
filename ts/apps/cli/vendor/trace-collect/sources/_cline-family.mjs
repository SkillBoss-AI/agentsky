// Shared helper for the Cline extension family: Cline, Roo Code, Kilo Code.
// All three store task history in the same directory layout and JSON formats.
//
// Layout (under a VS Code-family app's User/globalStorage/):
//   <extensionId>/tasks/<taskId>/
//     api_conversation_history.json  – Anthropic Messages format: {role, content}[]
//     ui_messages.json               – UI-facing messages (may add context; optional)
//     task_metadata.json             – {id, ts, model, cwd, tokensIn, tokensOut, …}
//
// api_conversation_history.json is the authoritative transcript.
// task_metadata.json provides timestamps, model and token usage.
// ui_messages.json provides the original human ask as the title seed.
//
// Extensions:
//   Cline:    saoudrizwan.claude-dev
//   Roo Code: rooveterinaryinc.roo-cline
//   Kilo Code: kilocode.kilo-code

import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { FORMAT } from "../normalize.mjs";

// VS Code-family app data dirs on macOS (and Linux equivalents)
const VSCODE_APPS_MAC = [
  "Library/Application Support/Code/User/globalStorage",
  "Library/Application Support/Code - Insiders/User/globalStorage",
  "Library/Application Support/Cursor/User/globalStorage",
  "Library/Application Support/Windsurf/User/globalStorage",
  "Library/Application Support/VSCodium/User/globalStorage",
];
const VSCODE_APPS_LINUX = [
  ".config/Code/User/globalStorage",
  ".config/Code - Insiders/User/globalStorage",
  ".config/Cursor/User/globalStorage",
  ".config/Windsurf/User/globalStorage",
  ".config/VSCodium/User/globalStorage",
];

export function clineRoots(home, extensionId) {
  const apps = [...VSCODE_APPS_MAC, ...VSCODE_APPS_LINUX];
  const roots = [];
  for (const app of apps) {
    const p = path.join(home, app, extensionId);
    if (fs.existsSync(p)) roots.push(p);
  }
  return roots;
}

function readJson(p) {
  try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch { return null; }
}

function blockText(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return content == null ? "" : JSON.stringify(content);
  return content.map((p) => {
    if (typeof p === "string") return p;
    if (p?.type === "text") return p.text || "";
    if (p?.type === "image") return `[image: ${p?.source?.media_type || ""}]`;
    if (p?.type === "tool_use") return ""; // handled below
    if (p?.type === "tool_result") return ""; // handled below
    return "";
  }).filter(Boolean).join("\n");
}

/** Convert an Anthropic Messages array into trace/v1 messages. */
function convertMessages(apiMsgs) {
  const messages = [];
  const callNames = new Map();
  for (const m of apiMsgs) {
    if (!m || typeof m !== "object") continue;
    const role = m.role;
    const content = Array.isArray(m.content) ? m.content : [{ type: "text", text: String(m.content ?? "") }];

    if (role === "user") {
      // May contain text or tool_result blocks
      const results = content.filter((p) => p?.type === "tool_result");
      if (results.length) {
        for (const p of results) {
          const out = typeof p.content === "string" ? p.content : blockText(p.content);
          messages.push({ role: "tool", tool_use_id: p.tool_use_id || "", tool_name: callNames.get(p.tool_use_id) || "", is_error: !!p.is_error, text: out.slice(0, 1_000_000) });
        }
        // Check if there's also text content (rare but possible)
        const texts = content.filter((p) => p?.type === "text" && p.text);
        if (texts.length) {
          const t = texts.map((p) => p.text).join("\n");
          if (t.trim()) messages.push({ role: "user", text: t });
        }
        continue;
      }
      const text = blockText(content);
      const attachments = content.filter((p) => p?.type === "image" && p.source).map((p) => ({
        kind: "image",
        media_type: p.source?.media_type || "",
        name: "",
      }));
      if (text || attachments.length) {
        messages.push({ role: "user", text: text || "", ...(attachments.length ? { attachments } : {}) });
      }
    } else if (role === "assistant") {
      const tool_calls = [];
      const thinkingParts = [];
      let t = "";
      for (const p of content) {
        if (p?.type === "text") t += (t ? "\n" : "") + (p.text || "");
        else if (p?.type === "thinking" && p.thinking) thinkingParts.push(p.thinking);
        else if (p?.type === "tool_use") {
          const callId = p.id || `call-${tool_calls.length}`;
          callNames.set(callId, p.name || "tool");
          tool_calls.push({ id: callId, name: p.name || "tool", input: p.input ?? {} });
        }
      }
      const thinking = thinkingParts.join("\n");
      if (t || tool_calls.length || thinking) {
        messages.push({ role: "assistant", text: t, ...(thinking ? { thinking } : {}), ...(tool_calls.length ? { tool_calls } : {}) });
      }
    }
  }
  return messages;
}

/** Read one task directory and yield a session. */
export function* collectTaskDir(taskDir, harness) {
  const histPath = path.join(taskDir, "api_conversation_history.json");
  if (!fs.existsSync(histPath)) return;

  const history = readJson(histPath);
  if (!Array.isArray(history)) return;

  const meta = readJson(path.join(taskDir, "task_metadata.json")) || {};
  const taskId = meta.id || path.basename(taskDir);

  const messages = convertMessages(history);
  if (!messages.some((m) => m.role === "user")) return;

  // Timestamps: prefer task_metadata, fall back to file mtime
  let started = meta.ts ? new Date(meta.ts).toISOString() : null;
  if (!started) {
    try { started = new Date(fs.statSync(histPath).birthtimeMs).toISOString(); } catch { }
  }
  let ended = meta.updatedAt ? new Date(meta.updatedAt).toISOString() : null;
  if (!ended) {
    try { ended = new Date(fs.statSync(histPath).mtimeMs).toISOString(); } catch { }
  }

  const model = meta.model || meta.apiModelId || "";
  const cwd = meta.cwd || meta.dirContext || "";
  const usage = {};
  if (meta.tokensIn != null) usage.input_tokens = Number(meta.tokensIn);
  if (meta.tokensOut != null) usage.output_tokens = Number(meta.tokensOut);
  if (meta.cacheReads != null) usage.cache_read_tokens = Number(meta.cacheReads);
  if (meta.cacheWrites != null) usage.cache_write_tokens = Number(meta.cacheWrites);

  yield {
    format: FORMAT,
    harness,
    session_id: createHash("sha256").update(`${harness}:${taskId}`).digest("hex").slice(0, 16),
    model,
    title: meta.task || "",
    started_at: started,
    ended_at: ended,
    cwd,
    ...(Object.keys(usage).length ? { usage } : {}),
    source: taskDir,
    messages,
  };
}

/** Collect all tasks under a root dir (the extension's data dir). */
export function* collectClineRoot(root, harness) {
  const tasksDir = path.join(root, "tasks");
  let taskIds;
  try { taskIds = fs.readdirSync(tasksDir); } catch { return; }
  for (const id of taskIds) {
    const dir = path.join(tasksDir, id);
    try {
      if (!fs.statSync(dir).isDirectory()) continue;
    } catch { continue; }
    try { yield* collectTaskDir(dir, harness); } catch { /* skip bad task */ }
  }
}

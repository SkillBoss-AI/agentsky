// Goose (Block/Square AI) stores sessions in a SQLite database at
// ~/.local/share/goose/sessions/sessions.db.
//
// Tables of interest:
//   sessions  – id, name, working_dir, created_at, updated_at, provider_name, total_tokens,
//               input_tokens, output_tokens, parent_session_id
//   messages  – session_id, role, content_json (OpenAI-style content array), created_timestamp,
//               tokens, message_id
//
// content_json is an array of blocks: text {type:"text", text}, tool_use, tool_result, etc.
// created_timestamp is a Unix millisecond integer.

import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { FORMAT } from "../normalize.mjs";

function query(db, sql) {
  try {
    const out = execFileSync("sqlite3", ["-json", db, sql], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
    return JSON.parse(out || "[]");
  } catch { return []; }
}

function textFromContent(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.map((p) => (typeof p === "string" ? p : p?.type === "text" ? (p.text ?? "") : "")).filter(Boolean).join("\n");
}

export default {
  id: "goose",
  name: "Goose (Block AI)",
  kind: "local",
  roots: (home) => [path.join(home, ".local", "share", "goose", "sessions")],
  *collect(root) {
    const db = path.join(root, "sessions.db");
    if (!fs.existsSync(db)) return;

    const sessions = query(db, "SELECT id, name, working_dir, created_at, updated_at, provider_name, total_tokens, input_tokens, output_tokens, parent_session_id FROM sessions WHERE archived_at IS NULL ORDER BY created_at");
    if (!sessions.length) return;

    for (const sess of sessions) {
      const rows = query(db, `SELECT role, content_json, created_timestamp, tokens, message_id FROM messages WHERE session_id=${JSON.stringify(sess.id)} ORDER BY created_timestamp, id`);
      if (!rows.length) continue;

      const messages = [];
      const callNames = new Map();
      let model = "";

      for (const row of rows) {
        const ts = row.created_timestamp ? new Date(Number(row.created_timestamp)).toISOString() : undefined;
        let content; try { content = JSON.parse(row.content_json); } catch { content = []; }
        if (!Array.isArray(content)) content = [{ type: "text", text: String(content) }];

        if (row.role === "user") {
          const t = textFromContent(content);
          if (t) messages.push({ role: "user", ts, text: t });
        } else if (row.role === "assistant") {
          const textParts = content.filter((p) => p?.type === "text").map((p) => p.text ?? "").join("\n");
          const tool_calls = content.filter((p) => p?.type === "tool_use").map((c) => {
            callNames.set(c.id, c.name);
            return { id: c.id, name: c.name, input: c.input ?? {} };
          });
          if (textParts || tool_calls.length) {
            messages.push({ role: "assistant", ts, text: textParts, ...(tool_calls.length ? { tool_calls } : {}) });
          }
        } else if (row.role === "tool") {
          // Goose encodes tool results as role:"tool" with content_json being an array of tool_result blocks
          for (const p of content) {
            if (p?.type !== "tool_result") continue;
            const t = textFromContent(p.content);
            messages.push({ role: "tool", ts, tool_use_id: p.tool_use_id, tool_name: callNames.get(p.tool_use_id), is_error: !!p.is_error, text: t.slice(0, 1_000_000) });
          }
        }
      }

      if (!messages.some((m) => m.role === "user")) continue;

      const usage = {};
      if (sess.input_tokens) usage.input_tokens = Number(sess.input_tokens);
      if (sess.output_tokens) usage.output_tokens = Number(sess.output_tokens);
      const parentId = sess.parent_session_id || undefined;

      yield {
        format: FORMAT, harness: "goose", session_id: sess.id, model,
        title: sess.name || "", started_at: sess.created_at, ended_at: sess.updated_at,
        cwd: sess.working_dir || "", ...(parentId ? { parent_session_id: parentId } : {}),
        ...(Object.keys(usage).length ? { usage } : {}), messages,
      };
    }
  },
};

// OpenCode stores sessions in a SQLite database at
//   ~/.local/share/opencode/opencode.db
// with three tables:
//   session – id, directory, title, time_created (ms), parent_id
//   message – id, session_id, time_created (ms), data (JSON blob):
//               { role, time, modelID, providerID, tokens?, ... }
//   part    – id, message_id, session_id, time_created (ms), data (JSON blob):
//               { type:"text"|"tool"|"reasoning"|"step-start"|"step-finish"|"patch", ... }
//       text      – { type:"text", text }
//       tool      – { type:"tool", callID, tool (name), state:{ status, input, output } }
//       reasoning – { type:"reasoning", text }
//
// Messages are sorted by time_created; parts are sorted the same way.

import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { FORMAT } from "../normalize.mjs";

function query(db, sql, params = []) {
  // sqlite3 -json doesn't support bound params; we inline them safely since all values are strings.
  let q = sql;
  for (const p of params) q = q.replace("?", JSON.stringify(String(p)));
  try {
    const out = execFileSync("sqlite3", ["-json", db, q], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
    return JSON.parse(out || "[]");
  } catch { return []; }
}

function parseData(raw) { try { return JSON.parse(raw || "{}"); } catch { return {}; } }

export default {
  id: "opencode",
  name: "OpenCode",
  kind: "local",
  roots: (home) => [path.join(home, ".local", "share", "opencode")],
  *collect(root) {
    const db = path.join(root, "opencode.db");
    if (!fs.existsSync(db)) return;

    const sessions = query(db, "SELECT id, directory, title, time_created, time_updated, parent_id FROM session WHERE time_archived IS NULL ORDER BY time_created");
    if (!sessions.length) return;

    for (const sess of sessions) {
      const msgs = query(db, "SELECT id, time_created, data FROM message WHERE session_id = ? ORDER BY time_created, id", [sess.id]);
      if (!msgs.length) continue;

      const partRows = query(db, "SELECT message_id, data FROM part WHERE session_id = ? ORDER BY time_created, id", [sess.id]);
      const partsByMsg = new Map();
      for (const pr of partRows) {
        const list = partsByMsg.get(pr.message_id) || [];
        list.push(parseData(pr.data));
        partsByMsg.set(pr.message_id, list);
      }

      const messages = [];
      let model = "", started_at = null, ended_at = null;

      for (const row of msgs) {
        const data = parseData(row.data);
        const ts = row.time_created ? new Date(Number(row.time_created)).toISOString() : undefined;
        if (ts) { started_at ||= ts; ended_at = ts; }
        const parts = partsByMsg.get(row.id) || [];

        if (data.role === "user") {
          const t = parts.filter((p) => p.type === "text" && p.text).map((p) => p.text).join("\n");
          if (t) messages.push({ role: "user", ts, text: t });
        } else if (data.role === "assistant") {
          model ||= data.modelID ? `${data.providerID || ""}/${data.modelID}`.replace(/^\//, "") : "";
          const textBlocks = parts.filter((p) => p.type === "text" && p.text).map((p) => p.text).join("\n");
          const thinking = parts.filter((p) => p.type === "reasoning" && p.text).map((p) => p.text).join("\n");
          const toolParts = parts.filter((p) => p.type === "tool");
          const tool_calls = toolParts.map((p) => ({ id: p.callID, name: typeof p.tool === "string" ? p.tool : (p.tool?.name ?? "tool"), input: p.state?.input ?? {} }));
          if (textBlocks || tool_calls.length || thinking) {
            messages.push({ role: "assistant", ts, text: textBlocks, ...(thinking ? { thinking } : {}), ...(tool_calls.length ? { tool_calls } : {}) });
          }
          for (const p of toolParts) {
            const out = p.state?.output;
            if (out == null) continue;
            messages.push({ role: "tool", ts, tool_use_id: p.callID, tool_name: typeof p.tool === "string" ? p.tool : (p.tool?.name ?? "tool"), is_error: p.state?.status === "error", text: String(out).slice(0, 1_000_000) });
          }
        }
      }

      if (!messages.some((m) => m.role === "user")) continue;

      const usage = data_to_usage(msgs.map((r) => parseData(r.data)));
      yield {
        format: FORMAT, harness: "opencode", session_id: sess.id, model, title: sess.title || "",
        started_at, ended_at, cwd: sess.directory || "",
        ...(sess.parent_id ? { parent_session_id: sess.parent_id } : {}),
        ...(Object.keys(usage).length ? { usage } : {}), messages,
      };
    }
  },
};

function data_to_usage(msgDataList) {
  let input = 0, output = 0;
  for (const d of msgDataList) {
    const tk = d.tokens;
    if (typeof tk === "object" && tk) {
      input += Number(tk.input || 0);
      output += Number(tk.output || 0);
    }
  }
  if (!input && !output) return {};
  return { input_tokens: input, output_tokens: output };
}

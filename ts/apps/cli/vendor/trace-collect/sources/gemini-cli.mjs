// Gemini CLI stores sessions under ~/.gemini/tmp/<project-dir>/chats/.
// Each session is either a JSON file { sessionId, projectHash, startTime, lastUpdated, messages[] }
// or a JSONL file whose first line is the session header and subsequent lines are individual
// messages (or $set partial-update lines, which we skip).
//
// Message shape (both formats):
//   user    – { id, timestamp, type:"user",   content: [{text}] }
//   gemini  – { id, timestamp, type:"gemini", content: string, thoughts?, model?, tokens?,
//               toolCalls?: [{id, name, args, result, status, ...}] }
//   error   – { id, timestamp, type:"error",  content: string }  (harness error; kept)
//
// Tool results are embedded inside the gemini message's toolCalls[i].result which is an array of
// { functionResponse: { id, name, response: { output } } }.  We emit a tool result message for each.

import fs from "node:fs";
import path from "node:path";
import { FORMAT } from "../normalize.mjs";
import { projectRootResolver } from "./_project-root.mjs";

function text(content) {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map((p) => p?.text ?? "").filter(Boolean).join("\n");
  return "";
}

/** Parse one session file (JSON or JSONL) and return messages + metadata. */
function parseSession(filePath) {
  const raw = fs.readFileSync(filePath, "utf8");
  const firstChar = raw.trimStart()[0];
  // JSON format: single JSON object
  if (firstChar === "{") {
    try {
      const obj = JSON.parse(raw);
      return { sessionId: obj.sessionId, projectHash: obj.projectHash, startTime: obj.startTime, lastUpdated: obj.lastUpdated, msgs: obj.messages || [] };
    } catch { /* fall through */ }
  }
  // JSONL format: first line is header, rest are messages or $set updates
  const lines = raw.trim().split("\n");
  let header = null;
  const msgs = [];
  for (const line of lines) {
    const t = line.trim();
    if (!t) continue;
    let obj; try { obj = JSON.parse(t); } catch { continue; }
    if (obj.$set) continue; // partial update delta – skip
    if (!header) { header = obj; continue; }
    msgs.push(obj);
  }
  return { sessionId: header?.sessionId, projectHash: header?.projectHash, startTime: header?.startTime, lastUpdated: header?.lastUpdated, msgs };
}

/** Walk a project directory's chats/ folder and yield sessions. */
function* sessionsFromChatsDir(chatsDir, cwdOf = () => "") {
  let entries; try { entries = fs.readdirSync(chatsDir); } catch { return; }
  for (const name of entries) {
    if (!/\.(json|jsonl)$/.test(name)) continue;
    const filePath = path.join(chatsDir, name);
    let parsed; try { parsed = parseSession(filePath); } catch { continue; }
    const { sessionId, startTime, lastUpdated, msgs } = parsed;
    if (!sessionId) continue;

    const messages = [];
    let model = "";
    for (const m of msgs) {
      const ts = m.timestamp;
      if (m.type === "user") {
        const t = text(m.content);
        if (t) messages.push({ role: "user", ts, text: t });
      } else if (m.type === "gemini" || m.type === "assistant") {
        model ||= m.model || "";
        const t = text(m.content);
        const calls = (m.toolCalls || []).map((tc) => ({ id: String(tc.id), name: tc.name, input: tc.args ?? {} }));
        const thinking = m.thoughts && typeof m.thoughts === "string" && m.thoughts.trim() ? m.thoughts.trim() : undefined;
        if (t || calls.length || thinking) {
          messages.push({ role: "assistant", ts, text: t, ...(thinking ? { thinking } : {}), ...(calls.length ? { tool_calls: calls } : {}) });
        }
        // Emit tool results from embedded toolCalls[i].result
        for (const tc of m.toolCalls || []) {
          const results = Array.isArray(tc.result) ? tc.result : [];
          for (const r of results) {
            const fr = r?.functionResponse;
            if (!fr) continue;
            const out = fr.response?.output ?? JSON.stringify(fr.response ?? "");
            messages.push({ role: "tool", ts, tool_use_id: String(fr.id ?? tc.id), tool_name: fr.name ?? tc.name, is_error: tc.status === "error", text: String(out).slice(0, 1_000_000) });
          }
        }
      } else if (m.type === "error") {
        // Keep harness errors as assistant messages (they are recorded in the session)
        const t = text(m.content);
        if (t) messages.push({ role: "assistant", ts, text: t });
      }
    }
    if (!messages.some((m) => m.role === "user")) continue;
    yield { format: FORMAT, harness: "gemini-cli", session_id: sessionId, model, title: "", started_at: startTime, ended_at: lastUpdated, cwd: cwdOf(path.basename(path.dirname(chatsDir)), parsed.projectHash, messages), messages };
  }
}

export default {
  id: "gemini-cli",
  name: "Gemini CLI",
  kind: "local",
  roots: (home) => [path.join(home, ".gemini", "tmp")],
  *collect(root) {
    const resolve = projectRootResolver(path.dirname(root), path.dirname(path.dirname(root)));
    // Each entry under root that is a directory is a project; each project has a chats/ subdir.
    let entries; try { entries = fs.readdirSync(root, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (!e.isDirectory()) continue;
      const chatsDir = path.join(root, e.name, "chats");
      if (fs.existsSync(chatsDir)) yield* sessionsFromChatsDir(chatsDir, resolve);
    }
  },
};

// Qwen Code CLI stores sessions under ~/.qwen/tmp/<project-dir>/chats/ in the same JSON/JSONL
// format as Gemini CLI (they share the same session-file schema).
// See gemini-cli.mjs for the format details.

import fs from "node:fs";
import path from "node:path";
import { FORMAT } from "../normalize.mjs";
import { projectRootResolver } from "./_project-root.mjs";

function text(content) {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map((p) => p?.text ?? "").filter(Boolean).join("\n");
  return "";
}

function parseSession(filePath) {
  const raw = fs.readFileSync(filePath, "utf8");
  const firstChar = raw.trimStart()[0];
  if (firstChar === "{") {
    try {
      const obj = JSON.parse(raw);
      return { sessionId: obj.sessionId, projectHash: obj.projectHash, startTime: obj.startTime, lastUpdated: obj.lastUpdated, msgs: obj.messages || [] };
    } catch { /* fall through */ }
  }
  const lines = raw.trim().split("\n");
  let header = null;
  const msgs = [];
  for (const line of lines) {
    const t = line.trim();
    if (!t) continue;
    let obj; try { obj = JSON.parse(t); } catch { continue; }
    if (obj.$set) continue;
    if (!header) { header = obj; continue; }
    msgs.push(obj);
  }
  return { sessionId: header?.sessionId, projectHash: header?.projectHash, startTime: header?.startTime, lastUpdated: header?.lastUpdated, msgs };
}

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
      } else if (m.type === "gemini" || m.type === "qwen" || m.type === "assistant") {
        model ||= m.model || "";
        const t = text(m.content);
        const calls = (m.toolCalls || []).map((tc) => ({ id: String(tc.id), name: tc.name, input: tc.args ?? {} }));
        const thinking = m.thoughts && typeof m.thoughts === "string" && m.thoughts.trim() ? m.thoughts.trim() : undefined;
        if (t || calls.length || thinking) {
          messages.push({ role: "assistant", ts, text: t, ...(thinking ? { thinking } : {}), ...(calls.length ? { tool_calls: calls } : {}) });
        }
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
        const t = text(m.content);
        if (t) messages.push({ role: "assistant", ts, text: t });
      }
    }
    if (!messages.some((m) => m.role === "user")) continue;
    yield { format: FORMAT, harness: "qwen-code", session_id: sessionId, model, title: "", started_at: startTime, ended_at: lastUpdated, cwd: cwdOf(path.basename(path.dirname(chatsDir)), parsed.projectHash, messages), messages };
  }
}

export default {
  id: "qwen-code",
  name: "Qwen Code CLI",
  kind: "local",
  roots: (home) => [path.join(home, ".qwen", "tmp")],
  *collect(root) {
    const resolve = projectRootResolver(path.dirname(root), path.dirname(path.dirname(root)));
    let entries; try { entries = fs.readdirSync(root, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (!e.isDirectory()) continue;
      const chatsDir = path.join(root, e.name, "chats");
      if (fs.existsSync(chatsDir)) yield* sessionsFromChatsDir(chatsDir, resolve);
    }
  },
};

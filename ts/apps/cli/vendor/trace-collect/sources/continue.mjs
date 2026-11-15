// Continue VS Code extension session history.
// Files: ~/.continue/sessions/<sessionId>.json  (set CONTINUE_GLOBAL_DIR to override root)
// Also ~/.continue-cli/sessions/ (CLI variant)
//
// Each file is a Session JSON:
//   { sessionId, title, workspaceDirectory, history: ChatHistoryItem[], mode?, chatModelTitle?, usage? }
// where each ChatHistoryItem is { message: { role, content, toolCalls?, ... }, ... }
// roles: "user" | "assistant" | "thinking" | "tool" | "system"
// content: string | MessagePart[]   MessagePart: { type, text?, ... }

import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { FORMAT } from "../normalize.mjs";

const SESSION_DIRS = [
  ".continue/sessions",
  ".continue-cli/sessions",
];

function readJson(p) {
  try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch { return null; }
}

function messageText(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return content == null ? "" : JSON.stringify(content);
  return content.map((p) => {
    if (typeof p === "string") return p;
    if (p?.type === "text" || p?.type === "imageUrl") return p.text || "";
    if (p?.type === "image_url") return "";
    return "";
  }).filter(Boolean).join("\n");
}

function buildMessages(history) {
  const messages = [];
  const callNames = new Map();
  for (const item of (history || [])) {
    const m = item?.message;
    if (!m || typeof m !== "object") continue;
    const role = m.role;
    const text = messageText(m.content);
    if (role === "system") continue;
    if (role === "user") {
      if (text) messages.push({ role: "user", text });
    } else if (role === "assistant") {
      const tool_calls = (m.toolCalls || []).map((tc) => {
        const id = tc.id || tc.call_id || `call-${messages.length}`;
        const name = tc.function?.name || tc.name || "tool";
        let input = tc.function?.arguments ?? tc.arguments ?? tc.input ?? {};
        if (typeof input === "string") { try { input = JSON.parse(input); } catch { /* keep */ } }
        callNames.set(id, name);
        return { id, name, input };
      });
      if (text || tool_calls.length) {
        messages.push({ role: "assistant", text, ...(tool_calls.length ? { tool_calls } : {}) });
      }
    } else if (role === "thinking") {
      const thinking = messageText(m.content);
      if (thinking) messages.push({ role: "assistant", text: "", thinking });
    } else if (role === "tool") {
      const toolCallId = m.toolCallId || "";
      messages.push({ role: "tool", tool_use_id: toolCallId, tool_name: callNames.get(toolCallId) || m.name || "", is_error: false, text: text.slice(0, 1_000_000) });
    }
  }
  return messages;
}

export default {
  id: "continue",
  name: "Continue (VS Code extension)",
  kind: "local",
  roots: (home) => SESSION_DIRS.map((d) => path.join(home, d)).filter((p) => fs.existsSync(p)),

  *collect(root) {
    let entries;
    try { entries = fs.readdirSync(root); } catch { return; }
    for (const f of entries) {
      if (!f.endsWith(".json") || f === "sessions.json") continue;
      const filePath = path.join(root, f);
      const data = readJson(filePath);
      if (!data || !Array.isArray(data.history)) continue;

      const messages = buildMessages(data.history);
      if (!messages.some((m) => m.role === "user")) continue;

      const sessionId = data.sessionId || f.slice(0, -5);
      let started = data.dateCreated ? new Date(data.dateCreated).toISOString() : null;
      if (!started) {
        try { started = new Date(fs.statSync(filePath).birthtimeMs).toISOString(); } catch { }
      }
      let ended = null;
      try { ended = new Date(fs.statSync(filePath).mtimeMs).toISOString(); } catch { }

      const model = data.chatModelTitle || "";
      const usage = data.usage ? {
        ...(data.usage.inputTokens != null ? { input_tokens: data.usage.inputTokens } : {}),
        ...(data.usage.outputTokens != null ? { output_tokens: data.usage.outputTokens } : {}),
      } : undefined;

      yield {
        format: FORMAT,
        harness: "continue",
        session_id: createHash("sha256").update(`continue:${sessionId}`).digest("hex").slice(0, 16),
        model,
        title: data.title || "",
        started_at: started,
        ended_at: ended,
        cwd: data.workspaceDirectory || "",
        ...(usage && Object.keys(usage).length ? { usage } : {}),
        source: filePath,
        messages,
      };
    }
  },
};

// Jan (Menlo Research) local AI client.
// Threads are stored at ~/jan/threads/<thread-id>/
//   thread.json   — metadata: id, title, created_at, updated_at, assistants[{model:{id,...}}], usage?
//   messages.jsonl — one message per line:
//     { id, thread_id, role:"user"|"assistant"|"tool", content:[{type:"text",text:{value,annotations}}],
//       created_at (Unix seconds), status, name?, tool_call_id?, tool_calls?[{id,type,function:{name,arguments}}] }
//
// Jan reference: https://github.com/janhq/jan – packages/core/src/types/message/messageEntity.ts

import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { FORMAT } from "../normalize.mjs";

const THREADS_REL = "jan/threads";

function readJson(p) {
  try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch { return null; }
}

function parseJsonl(raw) {
  const out = [];
  for (const line of raw.split("\n")) {
    const t = line.trim();
    if (!t) continue;
    try { out.push(JSON.parse(t)); } catch { /* skip partial */ }
  }
  return out;
}

/** Extract text from a Jan content array or string. */
function contentText(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((p) => {
      if (typeof p === "string") return p;
      if (p?.type === "text") {
        const t = p.text;
        if (typeof t === "string") return t;
        if (t && typeof t === "object") return t.value || "";
        return "";
      }
      return "";
    })
    .filter(Boolean)
    .join("\n");
}

export default {
  id: "jan",
  name: "Jan (Menlo Research)",
  kind: "local",
  roots: (home) => [path.join(home, THREADS_REL)],

  *collect(root) {
    let threadDirs;
    try { threadDirs = fs.readdirSync(root); } catch { return; }

    for (const td of threadDirs) {
      const threadDir = path.join(root, td);
      try { if (!fs.statSync(threadDir).isDirectory()) continue; } catch { continue; }

      const meta = readJson(path.join(threadDir, "thread.json"));
      const msgsPath = path.join(threadDir, "messages.jsonl");
      let raw;
      try { raw = fs.readFileSync(msgsPath, "utf8"); } catch { continue; }
      const rows = parseJsonl(raw);
      if (!rows.length) continue;

      const messages = [];
      const callNames = new Map();

      for (const row of rows) {
        const role = row.role;
        const ts = row.created_at ? new Date(Number(row.created_at) * 1000).toISOString() : undefined;
        const text = contentText(row.content);

        if (role === "user") {
          if (text) messages.push({ role: "user", ts, text });
        } else if (role === "assistant") {
          const tool_calls = (row.tool_calls || []).map((tc) => {
            const id = tc.id || `call-${messages.length}`;
            const name = tc.function?.name || tc.name || "tool";
            let input = tc.function?.arguments ?? tc.input ?? {};
            if (typeof input === "string") { try { input = JSON.parse(input); } catch { /* keep */ } }
            callNames.set(id, name);
            return { id, name, input };
          });
          if (text || tool_calls.length) {
            messages.push({ role: "assistant", ts, text, ...(tool_calls.length ? { tool_calls } : {}) });
          }
        } else if (role === "tool") {
          const callId = row.tool_call_id || "";
          messages.push({
            role: "tool", ts,
            tool_use_id: callId,
            tool_name: callNames.get(callId) || row.name || "",
            is_error: false,
            text: text.slice(0, 1_000_000),
          });
        }
      }

      if (!messages.some((m) => m.role === "user")) continue;

      const threadId = meta?.id || td;
      const model = meta?.assistants?.[0]?.model?.id || meta?.assistants?.[0]?.model?.name || "";
      const started = meta?.created_at ? new Date(Number(meta.created_at) * 1000).toISOString() : null;
      const ended = meta?.updated_at ? new Date(Number(meta.updated_at) * 1000).toISOString() : null;
      const usage = meta?.usage
        ? {
            ...(meta.usage.prompt_tokens != null ? { input_tokens: meta.usage.prompt_tokens } : {}),
            ...(meta.usage.completion_tokens != null ? { output_tokens: meta.usage.completion_tokens } : {}),
          }
        : undefined;

      const sid = createHash("sha256").update(`jan:${threadId}`).digest("hex").slice(0, 16);

      yield {
        format: FORMAT,
        harness: "jan",
        session_id: sid,
        model,
        title: meta?.title || "",
        started_at: started,
        ended_at: ended,
        cwd: "",
        ...(usage && Object.keys(usage).length ? { usage } : {}),
        messages,
      };
    }
  },
};

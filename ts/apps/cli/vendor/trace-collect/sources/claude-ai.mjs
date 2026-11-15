// claude.ai keeps conversations in the cloud; Settings › Privacy › Export data emails a zip whose
// conversations.json is an array of { uuid, name, summary, created_at, updated_at, chat_messages[] }.
// Each message has sender "human" | "assistant", content[] blocks (text, thinking, tool_use, tool_result),
// attachments[] (pasted or uploaded documents with extracted_content) and files[] (binaries, names only).
// This turns each conversation into one trace/v1 session so the normal scan → scrub → draft flow can take it.

import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { FORMAT } from "../normalize.mjs";

const IMAGE = /\.(png|jpe?g|gif|webp|heic)$/i;

/** conversations.json from an export zip, a folder it was unpacked into, or the file itself. */
export function readClaudeAiExport(input) {
  const st = fs.statSync(input);
  if (st.isDirectory()) {
    const f = path.join(input, "conversations.json");
    if (!fs.existsSync(f)) throw new Error(`no conversations.json in ${input}`);
    return JSON.parse(fs.readFileSync(f, "utf8"));
  }
  if (input.endsWith(".zip")) {
    const list = execFileSync("unzip", ["-Z1", input], { encoding: "utf8" }).split("\n");
    const f = list.find((n) => /(^|\/)conversations\.json$/.test(n));
    if (!f) throw new Error(`no conversations.json in ${input}`);
    return JSON.parse(execFileSync("unzip", ["-p", input, f], { encoding: "utf8", maxBuffer: 2 * 1024 ** 3 }));
  }
  return JSON.parse(fs.readFileSync(input, "utf8"));
}

function blockText(c) {
  if (typeof c === "string") return c;
  if (!Array.isArray(c)) return c == null ? "" : JSON.stringify(c);
  return c.map((p) => (typeof p === "string" ? p : p?.type === "text" ? p.text : p?.type === "knowledge" ? [p.title, p.url, p.text].filter(Boolean).join("\n") : p?.type === "image" ? "[image]" : JSON.stringify(p))).filter(Boolean).join("\n\n");
}

/** An edited conversation is a tree; keep the branch that ends at the latest message, the one the person saw last. */
function lastBranch(msgs) {
  if (!msgs.some((m) => m.parent_message_uuid)) return msgs;
  const byId = new Map(msgs.map((m) => [m.uuid, m]));
  let leaf = msgs.reduce((a, m) => (Date.parse(m.created_at || 0) >= Date.parse(a.created_at || 0) ? m : a), msgs[0]);
  const chain = [], seen = new Set();
  while (leaf && !seen.has(leaf.uuid)) { seen.add(leaf.uuid); chain.unshift(leaf); leaf = byId.get(leaf.parent_message_uuid); }
  return chain.length >= 2 ? chain : msgs;
}

/** One conversation as trace/v1. Attached documents carry their extracted text; binaries are named, never included (the export has no bytes). */
export function claudeAiSession(conv) {
  const messages = [];
  for (const m of lastBranch(conv.chat_messages || [])) {
    const content = Array.isArray(m.content) && m.content.length ? m.content : [{ type: "text", text: m.text || "" }];
    if (m.sender === "human") {
      const attachments = [
        ...(m.attachments || []).filter((a) => a.extracted_content).map((a) => ({ kind: "document", media_type: "text/plain", name: a.file_name || "", text: a.extracted_content })),
        ...[...(m.files || []), ...(m.files_v2 || [])].map((f) => ({ kind: IMAGE.test(f.file_name || "") || f.file_kind === "image" ? "image" : "document", media_type: "", name: f.file_name || "" })),
      ];
      const text = blockText(content.filter((p) => typeof p === "string" || p.type === "text"));
      if (text || attachments.length) messages.push({ role: "user", ts: m.created_at, text, ...(attachments.length ? { attachments } : {}) });
      continue;
    }
    // An assistant message interleaves text, thinking, tool calls and their results in order.
    let cur = null, lastCall = "";
    const open = () => (cur ||= { role: "assistant", ts: m.created_at, text: "" });
    const flush = () => { if (cur && (cur.text || cur.thinking || cur.tool_calls)) messages.push(cur); cur = null; };
    for (const p of content) {
      if (p.type === "text") { const c = open(); c.text += (c.text ? "\n\n" : "") + (p.text || ""); }
      else if (p.type === "thinking" && p.thinking) { const c = open(); c.thinking = [c.thinking, p.thinking].filter(Boolean).join("\n"); }
      else if (p.type === "tool_use") { const c = open(); lastCall = p.id || `${m.uuid}:${(c.tool_calls || []).length}`; (c.tool_calls ||= []).push({ id: lastCall, name: p.name, input: p.input }); }
      else if (p.type === "tool_result") { flush(); messages.push({ role: "tool", ts: m.created_at, tool_use_id: p.tool_use_id || lastCall, tool_name: p.name, is_error: !!p.is_error, text: blockText(p.content).slice(0, 1_000_000) }); }
    }
    flush();
  }
  const models = [...new Set((conv.chat_messages || []).map((m) => m.model).filter(Boolean))];
  return {
    format: FORMAT, harness: "claude-ai", model: conv.model || models[0] || "", ...(models.length > 1 ? { models } : {}),
    session_id: `claude-ai-${createHash("sha256").update(`claude-ai:${conv.uuid}`).digest("hex").slice(0, 16)}`,
    title: conv.name || "", started_at: conv.created_at, ended_at: conv.updated_at, cwd: "", source: "claude-ai-export",
    messages,
  };
}

export function claudeAiSessions(convs) {
  return convs.map(claudeAiSession).filter((s) => s.messages.some((m) => m.role === "user") && s.messages.some((m) => m.role === "assistant"));
}

export default {
  id: "claude-ai",
  name: "Claude (claude.ai, desktop and mobile chats)",
  kind: "export",
  how: "claude.ai → Settings → Privacy → Export data; download the zip from the email",
  sniff: (l) => l.names.some((n) => /(^|\/)conversations\.json$/.test(n)) && l.names.some((n) => /(^|\/)users\.json$/.test(n)) && /"chat_messages"/.test(l.read(l.names.find((n) => /(^|\/)conversations\.json$/.test(n))).slice(0, 200000)),
  *collect(input) { yield* claudeAiSessions(readClaudeAiExport(input)); },
};

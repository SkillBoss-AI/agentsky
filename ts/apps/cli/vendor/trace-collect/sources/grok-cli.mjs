// Grok CLI (x.ai) stores each session under
//   ~/.grok/sessions/<encoded-cwd>/<session-id>/
// with two key files:
//   summary.json   – { id, title, model, created_at, updated_at, parent_session_id, ... }
//   updates.jsonl  – ACP session update stream; each line is a JSON event:
//     { type: "user_message",      data: { content: [{type:"text",text}], ... } }
//     { type: "assistant_message", data: { message: { content: [{type:"text",text}|...] }, usage? } }
//     { type: "tool_call",         data: { id, name, input } }
//     { type: "tool_result",       data: { tool_use_id, output, is_error } }
//     (other structural events like turn_start/end, step_start/end are skipped)
//
// The sessions/ dir also holds a session_search.sqlite FTS index which we skip.

import fs from "node:fs";
import path from "node:path";
import { FORMAT } from "../normalize.mjs";

function text(content) {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map((p) => (typeof p === "string" ? p : p?.type === "text" ? (p.text ?? "") : "")).filter(Boolean).join("\n");
  return "";
}

function* sessionsFromGroup(groupDir) {
  let entries; try { entries = fs.readdirSync(groupDir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    if (!e.isDirectory()) continue;
    const sessDir = path.join(groupDir, e.name);
    const summaryPath = path.join(sessDir, "summary.json");
    const updatesPath = path.join(sessDir, "updates.jsonl");
    if (!fs.existsSync(updatesPath)) continue;
    let summary = {}; try { summary = JSON.parse(fs.readFileSync(summaryPath, "utf8")); } catch { /* no summary */ }

    const messages = [];
    const callNames = new Map();
    let model = summary.model || "";
    let started_at = summary.created_at || null;
    let ended_at = summary.updated_at || null;

    let raw; try { raw = fs.readFileSync(updatesPath, "utf8"); } catch { continue; }
    for (const line of raw.split("\n")) {
      const t = line.trim();
      if (!t) continue;
      let ev; try { ev = JSON.parse(t); } catch { continue; }
      const { type, data = {}, time } = ev;
      const ts = time ? new Date(typeof time === "number" ? time : time).toISOString() : undefined;
      if (ts) { started_at ||= ts; ended_at = ts; }

      if (type === "user_message" || type === "user/message") {
        const t2 = text(data.content ?? data.text ?? "");
        if (t2) messages.push({ role: "user", ts, text: t2 });
      } else if (type === "assistant_message" || type === "assistant/message") {
        const msg = data.message ?? data;
        model ||= msg.model || "";
        const t2 = text(msg.content ?? msg.text ?? "");
        const thinking = (Array.isArray(msg.content) ? msg.content : []).filter((p) => p?.type === "reasoning" || p?.type === "thinking").map((p) => p.text ?? "").join("\n");
        if (t2 || thinking) messages.push({ role: "assistant", ts, text: t2, ...(thinking ? { thinking } : {}) });
      } else if (type === "tool_call" || type === "tool/call") {
        const id = data.callId ?? data.id ?? "";
        const name = data.name ?? "";
        let input = data.arguments ?? data.input ?? {};
        if (typeof input === "string") { try { input = JSON.parse(input); } catch { /* keep */ } }
        callNames.set(id, name);
        const last = messages[messages.length - 1];
        const call = { id, name, input };
        if (last?.role === "assistant" && !last.text) (last.tool_calls ||= []).push(call);
        else messages.push({ role: "assistant", ts, text: "", tool_calls: [call] });
      } else if (type === "tool_result" || type === "tool/result") {
        const msg = data.message ?? data;
        const content = Array.isArray(msg.content) ? msg.content : [];
        // Grok wraps results in tool-result blocks inside data.message.content[]
        const resultBlocks = content.filter((p) => p?.type === "tool-result" || p?.type === "tool_result");
        if (resultBlocks.length) {
          for (const p of resultBlocks) {
            const rid = p.toolCallId ?? p.tool_use_id ?? data.callId ?? data.id ?? "";
            const inner = Array.isArray(p.content) ? p.content.map((c) => c?.text ?? String(c ?? "")).join("") : String(p.content ?? "");
            messages.push({ role: "tool", ts, tool_use_id: rid, tool_name: callNames.get(rid), is_error: !!(p.isError || data.is_error), text: inner.slice(0, 1_000_000) });
          }
        } else {
          // Flat format: data.output or data.tool_use_id
          const id = data.tool_use_id ?? data.callId ?? data.id ?? "";
          const out = typeof data.output === "string" ? data.output : JSON.stringify(data.output ?? "");
          messages.push({ role: "tool", ts, tool_use_id: id, tool_name: callNames.get(id), is_error: !!data.is_error, text: out.slice(0, 1_000_000) });
        }
      }
    }

    if (!messages.some((m) => m.role === "user")) continue;
    const sessionId = summary.id || e.name;
    const parentId = summary.parent_session_id || undefined;
    yield { format: FORMAT, harness: "grok-cli", session_id: sessionId, model, title: summary.title || "", started_at, ended_at, cwd: summary.cwd || "", ...(parentId ? { parent_session_id: parentId } : {}), messages };
  }
}

export default {
  id: "grok-cli",
  name: "Grok CLI (xAI)",
  kind: "local",
  roots: (home) => [path.join(home, ".grok")],
  *collect(root) {
    const sessionsDir = path.join(root, "sessions");
    if (!fs.existsSync(sessionsDir)) return;
    let groups; try { groups = fs.readdirSync(sessionsDir, { withFileTypes: true }); } catch { return; }
    for (const g of groups) {
      // Skip the sqlite FTS index and WAL files
      if (!g.isDirectory()) continue;
      yield* sessionsFromGroup(path.join(sessionsDir, g.name));
    }
  },
};

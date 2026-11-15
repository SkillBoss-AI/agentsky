// ChatGPT data export (Settings → Data Controls → Export data). Produces a zip whose
// conversations.json is an array; each has a `mapping` node-graph with parent/children
// and a `current_node` id pointing to the last active message. Newer exports also split
// large histories across conversations-0.json, conversations-1.json, etc.
// Evidence: community.openai.com/t/decoding-exported-data-by-parsing-conversations-json-and-or-chat-html/403144
//           and scrapbox.io/oquno/ChatGPT%E3%81%8B%E3%82%89%E3%82%A8%E3%82%AF%E3%82%B9%E3%83%9D%E3%83%BC%E3%83%88%E3%81%97%E3%81%9Fconversations.json

import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { FORMAT } from "../normalize.mjs";

const CONV_FILE = /(?:^|\/)conversations(?:-\d+)?\.json$/;
const IMAGE_EXT = /\.(png|jpe?g|gif|webp|heic|svg)$/i;

/** Follow current_node back to root to reconstruct the main branch in order. */
function mainBranch(mapping, currentNode) {
  const byId = mapping;
  const chain = [];
  let id = currentNode;
  const seen = new Set();
  while (id && !seen.has(id)) {
    seen.add(id);
    const node = byId[id];
    if (!node) break;
    if (node.message?.content) chain.unshift(node);
    id = node.parent;
  }
  return chain;
}

/** Read text from ChatGPT content object; handles text, code, tether, thoughts, etc. */
function contentText(content) {
  if (!content) return "";
  const { content_type, parts, text } = content;
  if (typeof text === "string" && text) return text;
  if (!Array.isArray(parts)) return "";
  const pieces = [];
  for (const p of parts) {
    if (typeof p === "string") pieces.push(p);
    else if (p && typeof p === "object") {
      // image_asset_pointer → skip text; handled separately as attachment
      if (p.content_type === "image_asset_pointer" || p.asset_pointer) continue;
      if (typeof p.text === "string") pieces.push(p.text);
    }
  }
  return pieces.filter(Boolean).join("\n");
}

/** Collect image_asset_pointer parts as attachments (name only; bytes are not in the export). */
function imageAttachments(content) {
  if (!content || !Array.isArray(content.parts)) return [];
  return content.parts
    .filter((p) => p && typeof p === "object" && (p.content_type === "image_asset_pointer" || p.asset_pointer))
    .map((p) => ({
      kind: "image",
      media_type: "image/*",
      name: p.asset_pointer ? String(p.asset_pointer).split("/").pop() : (p.filename || "image"),
    }));
}

/** Read all conversations arrays from the listing (handles split files too). */
function readAllConversations(input, l) {
  const files = l.names.filter((n) => CONV_FILE.test(n)).sort();
  const convs = [];
  for (const f of files) {
    try {
      const arr = JSON.parse(l.read(f));
      if (Array.isArray(arr)) convs.push(...arr);
    } catch { /* skip bad file */ }
  }
  return convs;
}

/** Convert one ChatGPT conversation to trace/v1 format. */
function chatgptSession(conv) {
  const mapping = conv.mapping || {};
  const branch = mainBranch(mapping, conv.current_node);
  const messages = [];
  const toolCallIds = new Map(); // message_id → generated call id for matching results

  for (const node of branch) {
    const m = node.message;
    if (!m) continue;
    const role = m.author?.role;
    const content = m.content || {};
    const ts = m.create_time ? new Date(m.create_time * 1000).toISOString() : undefined;
    const modelSlug = m.metadata?.model_slug || "";

    if (role === "system") {
      // Only emit user-authored system prompts
      if (m.metadata?.is_user_system_message) {
        const t = contentText(content);
        if (t) messages.push({ role: "user", ts, text: t });
      }
      continue;
    }

    if (role === "user") {
      const t = contentText(content);
      const attachments = imageAttachments(content);
      if (t || attachments.length) {
        messages.push({ role: "user", ts, text: t, ...(attachments.length ? { attachments } : {}) });
      }
      continue;
    }

    if (role === "assistant") {
      const ct = content.content_type;
      // Thinking / reasoning blocks
      if (ct === "thoughts" || ct === "reasoning") {
        const thinking = contentText(content);
        if (thinking) {
          const last = messages[messages.length - 1];
          if (last?.role === "assistant") last.thinking = (last.thinking ? last.thinking + "\n" : "") + thinking;
          else messages.push({ role: "assistant", ts, text: "", thinking, ...(modelSlug ? { model: modelSlug } : {}) });
        }
        continue;
      }

      // Tool call: assistant message whose recipient is a specific tool
      const recipient = m.recipient;
      if (recipient && recipient !== "all") {
        const callId = `chatgpt-call-${m.id || node.id}`;
        toolCallIds.set(node.id, callId);
        const inputText = contentText(content);
        let input;
        try { input = inputText ? JSON.parse(inputText) : {}; } catch { input = inputText ? { query: inputText } : {}; }
        const last = messages[messages.length - 1];
        const call = { id: callId, name: recipient, input };
        if (last?.role === "assistant" && !last.text) (last.tool_calls ||= []).push(call);
        else messages.push({ role: "assistant", ts, text: "", tool_calls: [call], ...(modelSlug ? { model: modelSlug } : {}) });
        continue;
      }

      const t = contentText(content);
      const thinkingInMeta = m.metadata?.reasoning_recap || "";
      const attachments = imageAttachments(content);
      if (t || attachments.length || thinkingInMeta) {
        messages.push({
          role: "assistant", ts, text: t,
          ...(attachments.length ? { attachments } : {}),
          ...(thinkingInMeta ? { thinking: thinkingInMeta } : {}),
          ...(modelSlug ? { model: modelSlug } : {}),
        });
      }
      continue;
    }

    if (role === "tool") {
      // Find the closest ancestor call id
      const parentNode = mapping[node.parent];
      const callId = toolCallIds.get(node.parent) || (parentNode ? `chatgpt-call-${parentNode.id || node.parent}` : `chatgpt-call-${node.id}`);
      const toolName = m.author?.name || "tool";
      const t = contentText(content);
      messages.push({ role: "tool", ts, tool_use_id: callId, tool_name: toolName, is_error: content.content_type === "system_error", text: (t || "").slice(0, 1_000_000) });
    }
  }

  const models = [...new Set(
    branch.map((n) => n.message?.metadata?.model_slug).filter(Boolean)
  )];

  return {
    format: FORMAT,
    harness: "chatgpt",
    model: conv.default_model_slug || models[0] || "",
    ...(models.length > 1 ? { models } : {}),
    session_id: `chatgpt-${createHash("sha256").update(`chatgpt:${conv.id || conv.title || ""}`).digest("hex").slice(0, 16)}`,
    title: conv.title || "",
    started_at: conv.create_time ? new Date(conv.create_time * 1000).toISOString() : null,
    ended_at: conv.update_time ? new Date(conv.update_time * 1000).toISOString() : null,
    cwd: "",
    source: "chatgpt-export",
    ...(conv.gizmo_id ? { gizmo_id: conv.gizmo_id } : {}),
    ...(conv.project_id ? { project_id: conv.project_id } : {}),
    messages,
  };
}

export function chatgptSessions(convs) {
  return convs.map((c) => {
    try { return chatgptSession(c); } catch { return null; }
  }).filter((s) => s && s.messages.some((m) => m.role === "user") && s.messages.some((m) => m.role === "assistant"));
}

export default {
  id: "chatgpt",
  name: "ChatGPT (OpenAI)",
  kind: "export",
  how: "chat.openai.com → Settings → Data Controls → Export data; download the zip from the email",
  sniff(l) {
    const convFile = l.names.find((n) => CONV_FILE.test(n));
    if (!convFile) return false;
    const head = l.read(convFile).slice(0, 200_000);
    // "current_node" is ChatGPT-specific; "chat_messages" = claude-ai; "fragments" = deepseek
    return head.includes('"current_node"') && head.includes('"mapping"') && !head.includes('"chat_messages"') && !head.includes('"fragments"');
  },
  *collect(input, { listing: l }) {
    yield* chatgptSessions(readAllConversations(input, l));
  },
};

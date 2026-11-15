// DeepSeek chat export: Settings → Data → Export → conversations.json.
// Uses a mapping-node tree (like ChatGPT) but messages carry a `fragments` array
// instead of a `content.parts` array. Fragment types include REQUEST (user input),
// RESPONSE (assistant reply), THINK (chain-of-thought reasoning → thinking field),
// and SEARCH (web search → tool_call + tool result pair).
// Evidence: task description (format confirmed from real DeepSeek exports) and
//           greasyfork.org/en/scripts/523474 (multi-segment thinking chain note)

import { createHash } from "node:crypto";
import { FORMAT } from "../normalize.mjs";

const CONV_FILE = /(?:^|\/)conversations\.json$/;

/** Follow current_node (if present) or the latest-updated leaf back to root. */
function mainBranch(mapping, currentNode) {
  const ids = Object.keys(mapping);
  // Prefer explicit current_node; fall back to latest created_at leaf
  let startId = currentNode;
  if (!startId || !mapping[startId]) {
    const leaves = ids.filter((id) => !mapping[id].children?.length);
    if (!leaves.length) startId = ids[ids.length - 1];
    else startId = leaves.reduce((a, b) => {
      const ta = mapping[a].message?.created_at || 0;
      const tb = mapping[b].message?.created_at || 0;
      return tb > ta ? b : a;
    }, leaves[0]);
  }
  const chain = [];
  let id = startId;
  const seen = new Set();
  while (id && !seen.has(id)) {
    seen.add(id);
    const node = mapping[id];
    if (!node) break;
    if (node.message) chain.unshift(node);
    id = node.parent;
  }
  return chain;
}

function deepseekSession(conv) {
  const mapping = conv.mapping || {};
  const branch = mainBranch(mapping, conv.current_node);
  const messages = [];
  let callCounter = 0;

  for (const node of branch) {
    const m = node.message;
    if (!m) continue;
    const role = (m.role || "").toLowerCase();
    const fragments = Array.isArray(m.fragments) ? m.fragments : [];
    const ts = m.created_at ? (typeof m.created_at === "number" ? new Date(m.created_at * 1000).toISOString() : m.created_at) : undefined;

    if (role === "user") {
      const parts = fragments
        .filter((f) => f.type === "REQUEST" || !f.type)
        .map((f) => f.content || f.text || "")
        .filter(Boolean);
      const text = parts.join("\n") || (m.content || m.text || "");
      if (text) messages.push({ role: "user", ts, text });
      continue;
    }

    if (role === "assistant") {
      let text = "";
      let thinking = "";
      const toolCalls = [];
      const pendingResults = [];

      for (const f of fragments) {
        const ftype = (f.type || "").toUpperCase();
        const fcontent = f.content || f.text || "";

        if (ftype === "RESPONSE") {
          text += (text ? "\n" : "") + fcontent;
        } else if (ftype === "THINK") {
          thinking += (thinking ? "\n" : "") + fcontent;
        } else if (ftype === "SEARCH") {
          // SEARCH → tool_call (web_search) + tool result
          callCounter++;
          const callId = `ds-search-${node.id || callCounter}`;
          let input, resultText;
          try {
            // f may have { query, results } or just { content }
            if (f.query || f.results !== undefined) {
              input = { query: f.query || "" };
              resultText = typeof f.results === "string" ? f.results : JSON.stringify(f.results ?? "");
            } else {
              // Try to parse content as JSON
              const parsed = typeof fcontent === "string" ? JSON.parse(fcontent) : fcontent;
              input = { query: parsed.query || fcontent };
              resultText = typeof parsed.results === "string" ? parsed.results : JSON.stringify(parsed.results ?? parsed);
            }
          } catch {
            input = { query: fcontent };
            resultText = fcontent;
          }
          toolCalls.push({ id: callId, name: "web_search", input });
          pendingResults.push({ role: "tool", ts, tool_use_id: callId, tool_name: "web_search", is_error: false, text: resultText.slice(0, 1_000_000) });
        } else if (!ftype) {
          // Untyped fragment: treat as response text
          text += (text ? "\n" : "") + fcontent;
        }
      }

      // Fallback: use message-level content if no fragments produced text
      if (!text && !thinking && !toolCalls.length) {
        const fallback = m.content || m.text || "";
        if (fallback) text = typeof fallback === "string" ? fallback : JSON.stringify(fallback);
      }

      if (text || thinking || toolCalls.length) {
        messages.push({
          role: "assistant", ts, text,
          ...(thinking ? { thinking } : {}),
          ...(toolCalls.length ? { tool_calls: toolCalls } : {}),
        });
      }
      for (const r of pendingResults) messages.push(r);
      continue;
    }
  }

  const models = [...new Set(
    branch.map((n) => n.message?.model || n.message?.model_slug).filter(Boolean)
  )];

  return {
    format: FORMAT,
    harness: "deepseek",
    model: conv.model || models[0] || "",
    ...(models.length > 1 ? { models } : {}),
    session_id: `deepseek-${createHash("sha256").update(`deepseek:${conv.id || conv.title || ""}`).digest("hex").slice(0, 16)}`,
    title: conv.title || "",
    started_at: conv.create_time ? (typeof conv.create_time === "number" ? new Date(conv.create_time * 1000).toISOString() : conv.create_time) : null,
    ended_at: conv.update_time ? (typeof conv.update_time === "number" ? new Date(conv.update_time * 1000).toISOString() : conv.update_time) : null,
    cwd: "",
    source: "deepseek-export",
    messages,
  };
}

export function deepseekSessions(convs) {
  return convs.map((c) => {
    try { return deepseekSession(c); } catch { return null; }
  }).filter((s) => s && s.messages.some((m) => m.role === "user") && s.messages.some((m) => m.role === "assistant"));
}

function readConversations(l) {
  const f = l.names.find((n) => CONV_FILE.test(n));
  if (!f) return [];
  let data;
  try { data = JSON.parse(l.read(f)); } catch { return []; }
  return Array.isArray(data) ? data : [];
}

export default {
  id: "deepseek",
  name: "DeepSeek",
  kind: "export",
  how: "chat.deepseek.com → Settings → Data → Export → download conversations.json",
  sniff(l) {
    const f = l.names.find((n) => CONV_FILE.test(n));
    if (!f) return false;
    const head = l.read(f).slice(0, 200_000);
    // "fragments" is unique to DeepSeek; "chat_messages" = claude-ai; "current_node" without "fragments" = chatgpt
    return head.includes('"fragments"') && !head.includes('"chat_messages"');
  },
  *collect(input, { listing: l }) {
    yield* deepseekSessions(readConversations(l));
  },
};

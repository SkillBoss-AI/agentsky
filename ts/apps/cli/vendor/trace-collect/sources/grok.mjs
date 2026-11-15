// xAI Grok data export: accounts.x.ai → Settings → Data → Export Data.
// The download is a zip (or single JSON file) containing prod-grok-backend.json with
// a top-level `conversations` array; each entry holds a `responses` array of turn objects.
// Timestamps use MongoDB extended JSON: { "$date": { "$numberLong": "<ms-epoch>" } }.
// Evidence: ai-chat-importer.com/blog/how-to-export-grok-conversations

import { createHash } from "node:crypto";
import { FORMAT } from "../normalize.mjs";

const GROK_FILE = /(?:^|\/)prod-grok-backend\.json$/;

/** Decode a MongoDB extended-JSON timestamp to an ISO string (or null). */
function decodeMongoTs(v) {
  if (!v) return null;
  if (typeof v === "number") return new Date(v).toISOString();
  if (typeof v === "string") return Number.isFinite(Number(v)) ? new Date(Number(v)).toISOString() : v;
  // { "$date": { "$numberLong": "..." } }
  const inner = v["$date"];
  if (!inner) return null;
  if (typeof inner === "string") return Number.isFinite(Number(inner)) ? new Date(Number(inner)).toISOString() : inner;
  const long = inner["$numberLong"];
  return long != null ? new Date(Number(long)).toISOString() : null;
}

function grokSession(conv) {
  const messages = [];
  for (const r of conv.responses || []) {
    const role = (r.sender || r.role || "").toLowerCase();
    const text = typeof r.message === "string" ? r.message : (r.content || r.text || "");
    const ts = decodeMongoTs(r.create_time || r.created_at || r.timestamp);
    if (!text) continue;
    if (role === "human" || role === "user") {
      messages.push({ role: "user", ts, text });
    } else if (role === "assistant" || role === "ai" || role === "grok") {
      messages.push({ role: "assistant", ts, text });
    }
  }
  const started_at = decodeMongoTs(conv.create_time || conv.created_at);
  const ended_at = decodeMongoTs(conv.update_time || conv.updated_at);
  return {
    format: FORMAT,
    harness: "grok",
    model: conv.model || "",
    session_id: `grok-${createHash("sha256").update(`grok:${conv.id || conv.title || ""}`).digest("hex").slice(0, 16)}`,
    title: conv.title || "",
    started_at,
    ended_at,
    cwd: "",
    source: "grok-export",
    messages,
  };
}

export function grokSessions(convs) {
  return convs.map((c) => {
    try { return grokSession(c); } catch { return null; }
  }).filter((s) => s && s.messages.some((m) => m.role === "user") && s.messages.some((m) => m.role === "assistant"));
}

function readGrokData(l) {
  const f = l.names.find((n) => GROK_FILE.test(n));
  if (!f) return [];
  const raw = l.read(f);
  let data;
  try { data = JSON.parse(raw); } catch { return []; }
  // Top level can be { conversations: [...] } or just [...]
  if (Array.isArray(data)) return data;
  if (Array.isArray(data.conversations)) return data.conversations;
  return [];
}

export default {
  id: "grok",
  name: "Grok (xAI)",
  kind: "export",
  how: "accounts.x.ai → Data → Download account data → Export; download the zip from the email",
  sniff(l) {
    return l.names.some((n) => GROK_FILE.test(n));
  },
  *collect(input, { listing: l }) {
    yield* grokSessions(readGrokData(l));
  },
};

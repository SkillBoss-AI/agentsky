// Google Gemini chat history via Google Takeout → My Activity → Gemini Apps.
// Export the "My Activity" section in JSON format; the file lands at
//   Takeout/My Activity/Gemini Apps/MyActivity.json
// (or MyActivity.html if you kept the default HTML format).
// The JSON is a flat array of activity records per Google's Data Portability schema
// (developers.google.com/data-portability/schema-reference/my_activity).
// Each record has header, title (the user prompt/query), titleUrl, time, subtitles[].
// There is no conversation-id, so entries are grouped into sessions by 30-minute gaps.
// The HTML variant encodes assistant responses as inline HTML; this adapter strips tags.
// Evidence: developers.google.com/data-portability/schema-reference/my_activity
//           and workalizer.com/blog/apps-tools/fixing-empty-gemini-history-exports-from-google-takeout

const GEMINI_FILE = /(?:^|\/)MyActivity\.(json|html)$/i;
const GEMINI_HEADER = /gemini|bard/i;
// Records within this many milliseconds of each other belong to the same session
const SESSION_GAP_MS = 30 * 60 * 1000;

import { createHash } from "node:crypto";
import { FORMAT } from "../normalize.mjs";

function stripHtml(s) {
  if (!s) return "";
  return s.replace(/<[^>]{0,200}>/g, " ").replace(/\s+/g, " ").trim();
}

/** Parse the HTML My Activity file: extract .content-cell text blocks as activity entries. */
function parseHtml(html) {
  const entries = [];
  // Each activity block is in a div with class content-cell or similar
  const block = /<div[^>]*class="[^"]*content-cell[^"]*"[^>]*>([\s\S]*?)<\/div>/gi;
  let m;
  while ((m = block.exec(html)) !== null) {
    const inner = m[1];
    // Pull the text after any heading link as the user query
    const text = stripHtml(inner).replace(/^(Google Gemini|Bard|Used Gemini Apps?)\s*/i, "").trim();
    if (!text || text.length < 3) continue;
    // Try to find a timestamp nearby
    const tsMatch = /<span[^>]*>([\w, :]+(?:AM|PM|UTC|GMT)?)<\/span>/i.exec(inner);
    entries.push({ title: text, time: tsMatch ? tsMatch[1] : null });
  }
  return entries;
}

/** Parse the JSON My Activity file. */
function parseJson(raw) {
  let data;
  try { data = JSON.parse(raw); } catch { return []; }
  // Top-level array of activity records (Google standard) or {conversations:[...]}
  if (Array.isArray(data)) {
    return data
      .filter((r) => r && GEMINI_HEADER.test(r.header || ""))
      .map((r) => ({
        title: r.title || "",
        time: r.time || null,
        subtitles: Array.isArray(r.subtitles) ? r.subtitles : [],
        details: Array.isArray(r.details) ? r.details : [],
      }));
  }
  // Some guides suggest a {conversations:[{title, create_time, entries:[{role, text}]}]} shape
  if (Array.isArray(data.conversations)) {
    const result = [];
    for (const conv of data.conversations) {
      const entries = Array.isArray(conv.entries) ? conv.entries : [];
      for (const e of entries) {
        result.push({ title: e.text || e.content || "", time: conv.create_time || null, role: e.role || "user" });
      }
    }
    return result;
  }
  return [];
}

/** Group activity entries into sessions by time proximity; each entry becomes a user message. */
function buildSessions(entries, source) {
  if (!entries.length) return [];
  // Sort by time ascending
  const sorted = [...entries].sort((a, b) => {
    const ta = a.time ? Date.parse(a.time) : 0;
    const tb = b.time ? Date.parse(b.time) : 0;
    return ta - tb;
  });
  const sessions = [];
  let current = null;
  for (const e of sorted) {
    const ts = e.time ? (Number.isFinite(Date.parse(e.time)) ? new Date(Date.parse(e.time)).toISOString() : null) : null;
    const tms = ts ? Date.parse(ts) : 0;
    // Start new session if gap > SESSION_GAP_MS or no current
    if (!current || (tms && current._lastTs && tms - current._lastTs > SESSION_GAP_MS)) {
      current = { entries: [], _firstTs: tms, _lastTs: tms, _source: source };
      sessions.push(current);
    }
    current.entries.push({ ...e, ts });
    if (tms) current._lastTs = tms;
  }
  return sessions.map((s) => buildSession(s));
}

function buildSession(s) {
  const messages = [];
  let firstTs = null, lastTs = null;
  for (const e of s.entries) {
    if (!firstTs) firstTs = e.ts;
    lastTs = e.ts;
    // Determine role
    const isUser = !e.role || e.role.toLowerCase() === "user" || e.role.toLowerCase() === "human";
    const isAssistant = e.role && (e.role.toLowerCase() === "model" || e.role.toLowerCase() === "assistant" || e.role.toLowerCase() === "ai");
    const text = (e.title || "").replace(/^(Searched for|Chatted with Google Gemini about|Used Google Gemini)\s*/i, "").trim() || e.title || "";
    // Subtitles can carry extra context
    const subText = e.subtitles?.map((sub) => (typeof sub === "string" ? sub : sub?.name || "")).filter(Boolean).join("\n") || "";
    const fullText = [text, subText].filter(Boolean).join("\n").trim();
    if (!fullText) continue;
    if (isAssistant) messages.push({ role: "assistant", ts: e.ts, text: fullText });
    else messages.push({ role: "user", ts: e.ts, text: fullText });
  }
  const seed = (firstTs || "") + (s.entries[0]?.title || "");
  return {
    format: FORMAT,
    harness: "gemini",
    model: "",
    session_id: `gemini-${createHash("sha256").update(`gemini:${seed}`).digest("hex").slice(0, 16)}`,
    title: s.entries[0]?.title?.slice(0, 100) || "",
    started_at: firstTs,
    ended_at: lastTs,
    cwd: "",
    source: "gemini-export",
    messages,
  };
}

export default {
  id: "gemini",
  name: "Gemini (Google)",
  kind: "export",
  how: "takeout.google.com → Deselect all → My Activity → (Multiple formats → JSON) → All activity data → Gemini Apps → Create export",
  sniff(l) {
    const f = l.names.find((n) => GEMINI_FILE.test(n));
    if (!f) return false;
    // Confirm it contains Gemini/Bard content
    const head = l.read(f).slice(0, 100_000);
    return GEMINI_HEADER.test(head);
  },
  *collect(input, { listing: l }) {
    const f = l.names.find((n) => GEMINI_FILE.test(n));
    if (!f) return;
    const raw = l.read(f);
    const isHtml = f.toLowerCase().endsWith(".html");
    const entries = isHtml ? parseHtml(raw) : parseJson(raw);
    yield* buildSessions(entries, f);
  },
};

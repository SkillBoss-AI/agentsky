// Parse harness-native session logs into the canonical "trace/v1" format.
// Supported: Claude Code (~/.claude/projects/**/*.jsonl), Codex (~/.codex/sessions/**/*.jsonl), trace/v1 JSON.

import path from "node:path";
import { sourceIdentity, nativeIdentity, fileIdentity } from "./identity.mjs";

export const FORMAT = "trace/v1";

const MENTION_MAX = 512 * 1024;

/** A file the user attached: its bytes stay on this computer, outside the serialized trace. */
function attachment(kind, mediaType, base64, name = "") {
  const a = { kind, media_type: mediaType || "", bytes: Math.floor((base64?.length ?? 0) * 3 / 4), ...(name ? { name } : {}) };
  Object.defineProperty(a, "data", { configurable: true, enumerable: false, value: base64 || "" });
  return a;
}
function dataUrl(u) {
  const m = /^data:([^;,]+)?;base64,(.*)$/s.exec(typeof u === "string" ? u : "");
  return m ? { media_type: m[1] || "", data: m[2] } : null;
}

function text(parts) {
  if (typeof parts === "string") return parts;
  if (!Array.isArray(parts)) return "";
  return parts.map((p) => (typeof p === "string" ? p : p?.type === "text" || p?.type === "input_text" || p?.type === "output_text" ? p.text : "")).filter(Boolean).join("\n");
}
function stripReminders(s) {
  return s.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, "").replace(/<command-message>[\s\S]*?<\/command-message>/g, "").trim();
}
const SKILL_TAG = /<command-name>\/?([\w:-]+)<\/command-name>/g;

/** A reply written by the harness instead of the model: spend or usage limits, signed-out CLI, API failures. */
export const HARNESS_ERROR = /^\s*(You've hit your (monthly spend |usage |session |weekly )?limit|You've reached your (usage )?limit|Claude AI usage limit reached|API Error[:\s]|Invalid API key|Credit balance is too low|Prompt is too long|Request timed out|Not logged in|OAuth token (has )?expired|Please run \/login|ERROR: (unexpected status|stream disconnected|exceeded retry))/i;
const modelReply = (m) => m.role === "assistant" && m.text && !HARNESS_ERROR.test(m.text);

export function parseJsonl(raw) {
  const out = [];
  for (const line of raw.split("\n")) { const t = line.trim(); if (!t) continue; try { out.push(JSON.parse(t)); } catch { /* skip partial line */ } }
  return out;
}

export function detectHarness(rows, filePath = "") {
  if (/(?:^|\/)\.cursor\/.*\/agent-transcripts\//.test(filePath) && rows.some((r) => ["user", "assistant"].includes(r?.role || r?.type) && r?.message?.content)) return "cursor";
  if (rows.some((r) => r?.type === "session_meta" || r?.type === "response_item")) return "codex";
  if (rows.some((r) => (r?.type === "user" || r?.type === "assistant") && r?.message?.role)) return "claude-code";
  if (rows.length === 1 && rows[0]?.format === FORMAT) return rows[0].harness || "generic";
  if (/\.codex\//.test(filePath)) return "codex";
  if (/\.claude\//.test(filePath)) return "claude-code";
  return "unknown";
}

export function normalizeClaudeCode(rows, meta = {}) {
  const messages = [];
  const skills = new Set();
  let model = "", cwd = meta.cwd || "", sessionId = "", started = null, ended = null, gitBranch = "";
  const run = runInfo();
  const mentions = new Map();
  for (const r of rows) {
    if (r?.type === "attachment" && !r.isSidechain) {
      const a = r.attachment;
      if (a?.type === "file" && typeof a.filename === "string") { const f = a.content?.file; const body = typeof f?.content === "string" ? f.content : ""; mentions.set(a.filename, { kind: "file", path: a.filename, ts: r.timestamp, ...(body && body.length <= MENTION_MAX ? { text: body } : { omitted: body ? "too large" : "no content recorded" }) }); }
      else if (a?.type === "pdf_reference" && typeof a.filename === "string") mentions.set(a.filename, { kind: "pdf", path: a.filename, ts: r.timestamp });
      continue;
    }
    if (r?.type !== "user" && r?.type !== "assistant") continue;
    if (r.version) run.version = r.version;
    if (r.entrypoint) run.client ||= r.entrypoint;
    if (r.effort) run.efforts.add(r.effort);
    if (r.gitBranch && r.gitBranch !== "HEAD") gitBranch ||= r.gitBranch;
    if (r.isSidechain) continue;
    const m = r.message; if (!m) continue;
    sessionId ||= r.sessionId || "";
    cwd ||= r.cwd || "";
    if (r.timestamp) { started ||= r.timestamp; ended = r.timestamp; }
    const content = Array.isArray(m.content) ? m.content : [{ type: "text", text: String(m.content ?? "") }];
    if (r.type === "assistant") {
      model ||= m.model || "";
      run.model(m.model);
      if (m.usage && m.id && !run.seen.has(m.id)) { run.seen.add(m.id); run.add({ input: m.usage.input_tokens, output: m.usage.output_tokens, cache_read: m.usage.cache_read_input_tokens, cache_write: m.usage.cache_creation_input_tokens }); }
      const tool_calls = [], thinking = [];
      let t = "";
      for (const p of content) {
        if (p.type === "text") t += (t ? "\n" : "") + p.text;
        else if (p.type === "tool_use") { tool_calls.push({ id: p.id, name: p.name, input: p.input }); if (p.name === "Skill" && p.input?.skill) skills.add(String(p.input.skill)); }
        else if (p.type === "thinking" && p.thinking) thinking.push(p.thinking);
      }
      if (t || tool_calls.length || thinking.length) messages.push({ role: "assistant", ts: r.timestamp, text: t, ...(thinking.length ? { thinking: thinking.join("\n") } : {}), ...(tool_calls.length ? { tool_calls } : {}) });
    } else {
      const results = content.filter((p) => p.type === "tool_result");
      if (results.length) {
        for (const p of results) {
          const out = typeof p.content === "string" ? p.content : text(p.content) || JSON.stringify(p.content ?? "");
          messages.push({ role: "tool", ts: r.timestamp, tool_use_id: p.tool_use_id, is_error: !!p.is_error, text: out });
        }
        continue;
      }
      if (r.isMeta) continue;
      let t = text(content);
      for (const mm of t.matchAll(SKILL_TAG)) skills.add(mm[1]);
      t = stripReminders(t.replace(SKILL_TAG, (_m, s) => `/${s}`));
      const attachments = content.filter((p) => (p.type === "image" || p.type === "document") && p.source).map((p) => attachment(p.type === "image" ? "image" : p.source.media_type === "application/pdf" ? "pdf" : "document", p.source.media_type, p.source.type === "base64" ? p.source.data : "", p.title || ""));
      if (t || attachments.length) messages.push({ role: "user", ts: r.timestamp, text: t || "", ...(attachments.length ? { attachments } : {}) });
    }
  }
  const t = finish({ harness: "claude-code", session_id: sessionId, model, ...run.out(), cwd, started_at: started, ended_at: ended, messages, skills: [...skills], source: meta.source || "", source_files: meta.source ? [meta.source] : [], ...(gitBranch ? { git: { branch: gitBranch } } : {}) });
  Object.defineProperty(t, "mentions", { configurable: true, enumerable: false, value: [...mentions.values()] });
  return t;
}

export function normalizeCodex(rows, meta = {}) {
  const messages = [];
  const skills = new Set();
  let model = "", cwd = meta.cwd || "", sessionId = "", started = null, ended = null;
  const callNames = new Map();
  let gitMeta = null, delegation = null;
  const run = runInfo();
  for (const r of rows) {
    if (r?.type === "session_meta") { run.version ||= r.payload?.cli_version || ""; run.client ||= r.payload?.originator || ""; run.provider ||= r.payload?.model_provider || ""; sessionId = r.payload?.session_id || r.payload?.id || ""; cwd ||= r.payload?.cwd || ""; started ||= r.payload?.timestamp || r.timestamp; const spawn = r.payload?.source?.subagent?.thread_spawn; if (spawn?.parent_thread_id) delegation = { parent_session_id: spawn.parent_thread_id, ...(Number.isInteger(spawn.depth) ? { depth: spawn.depth } : {}) }; const g = r.payload?.git; if (g && !gitMeta) gitMeta = { branch: g.branch || "", commit: g.commit_hash || "", remote: g.repository_url || "" }; continue; }
    if (r?.type === "event_msg" && r.payload?.type === "token_count") { model ||= r.payload?.info?.model || r.payload?.model || ""; const u = r.payload?.info?.total_token_usage; if (u) run.total = { input: u.input_tokens, output: u.output_tokens, cache_read: u.cached_input_tokens, reasoning: u.reasoning_output_tokens }; continue; }
    if (r?.type === "turn_context") { model ||= r.payload?.model || ""; run.model(r.payload?.model); if (r.payload?.effort) run.efforts.add(r.payload.effort); continue; }
    if (r?.type !== "response_item") continue;
    const p = r.payload; if (!p) continue;
    if (r.timestamp) { started ||= r.timestamp; ended = r.timestamp; }
    if (p.type === "message") {
      if (p.role === "developer" || p.role === "system") continue;
      let t = text(p.content);
      if (p.role === "user") {
        const attachments = (Array.isArray(p.content) ? p.content : []).filter((c) => c?.type === "input_image").map((c) => { const d = dataUrl(c.image_url); return attachment("image", d?.media_type, d?.data); });
        if (attachments.length) { messages.push({ role: "user", ts: r.timestamp, text: t || "", attachments }); continue; }
        if (/^<(environment_context|user_instructions|permissions instructions|recommended_plugins|app-context|skills_instructions)[\s>]/.test(t.trim())) continue;
        if (/^# AGENTS\.md instructions/.test(t.trim())) continue;
        for (const mm of t.matchAll(/\$([a-z][\w-]{2,})|\/([a-z][\w-]{2,})\b/g)) if (mm[1]) skills.add(mm[1]);
        const sk = t.match(/<skill[^>]*name="([^"]+)"/g); if (sk) for (const x of sk) skills.add(x.replace(/.*name="([^"]+)".*/, "$1"));
        if (t) messages.push({ role: "user", ts: r.timestamp, text: t });
      } else if (p.role === "assistant" && t) messages.push({ role: "assistant", ts: r.timestamp, text: t });
    } else if (p.type === "function_call" || p.type === "custom_tool_call") {
      let input = p.arguments ?? p.input ?? "";
      if (typeof input === "string") { try { input = JSON.parse(input); } catch { /* keep string */ } }
      callNames.set(p.call_id, p.name);
      const last = messages[messages.length - 1];
      const call = { id: p.call_id, name: p.name, input };
      if (last?.role === "assistant" && !last.text && last.tool_calls) last.tool_calls.push(call);
      else messages.push({ role: "assistant", ts: r.timestamp, text: "", tool_calls: [call] });
    } else if (p.type === "function_call_output" || p.type === "custom_tool_call_output") {
      const out = typeof p.output === "string" ? p.output : JSON.stringify(p.output ?? "");
      messages.push({ role: "tool", ts: r.timestamp, tool_use_id: p.call_id, tool_name: callNames.get(p.call_id), text: out });
    } else if (p.type === "reasoning") {
      const summ = (p.summary ?? []).map((s) => s?.text).filter(Boolean).join("\n");
      if (summ) messages.push({ role: "assistant", ts: r.timestamp, text: "", thinking: summ });
    }
  }
  return finish({ harness: "codex", session_id: sessionId, model, ...run.out(), cwd, started_at: started, ended_at: ended, messages, skills: [...skills], source: meta.source || "", source_files: meta.source ? [meta.source] : [], ...(gitMeta ? { git: gitMeta } : {}), ...(delegation ? { parent_session_id: delegation.parent_session_id, delegation } : {}) });
}

/** OpenAI-style {messages:[{role,content,tool_calls?}]} — Hermes sessions and most custom harnesses. */
export function normalizeChatMessages(obj, meta = {}) {
  const src = obj.messages || obj.history || [];
  const messages = [];
  const skills = new Set();
  const harness = obj.harness || (obj.platform || /^session_\d{8}_/.test(meta.source.split("/").pop() || "") ? "hermes" : "generic");
  const callNames = new Map();
  for (const m of src) {
    if (!m || typeof m !== "object") continue;
    const role = m.role;
    const t = typeof m.content === "string" ? m.content : text(m.content);
    if (role === "system" || role === "developer") continue;
    if (role === "user") { if (t) messages.push({ role: "user", ts: m.timestamp || m.ts, text: stripReminders(t) }); continue; }
    if (role === "assistant") {
      const tool_calls = (m.tool_calls || []).map((c) => { const name = c.function?.name || c.name || "tool"; let input = c.function?.arguments ?? c.arguments ?? c.input ?? ""; if (typeof input === "string") { try { input = JSON.parse(input); } catch { /* keep */ } } callNames.set(c.id || c.call_id, name); if (/^skill/.test(name) && input?.name) skills.add(String(input.name)); return { id: c.id || c.call_id, name, input }; });
      const thinking = m.reasoning_content || m.reasoning || "";
      if (t || tool_calls.length || (thinking && thinking.trim())) messages.push({ role: "assistant", ts: m.timestamp || m.ts, text: t, ...(thinking && thinking.trim() ? { thinking } : {}), ...(tool_calls.length ? { tool_calls } : {}) });
      continue;
    }
    if (role === "tool" || role === "function") messages.push({ role: "tool", ts: m.timestamp || m.ts, tool_use_id: m.tool_call_id, tool_name: m.name || callNames.get(m.tool_call_id), text: (t || "") });
  }
  return finish({ harness, session_id: obj.session_id || obj.id || "", model: obj.model || "", cwd: obj.cwd || "", started_at: obj.session_start || obj.started_at || null, ended_at: obj.last_updated || obj.ended_at || null, messages, skills: [...skills], source: meta.source || "", source_files: meta.source ? [meta.source] : [] });
}

export function normalizeCursor(rows, meta = {}) {
  const mapped = rows.map((r) => r?.message && ["user", "assistant"].includes(r.role || r.type) ? { ...r, type: r.role || r.type, message: { ...r.message, role: r.role || r.type } } : r);
  const t = normalizeClaudeCode(mapped, meta);
  const oldId = t.native_session_id || "";
  t.harness = "cursor";
  t.session_id = oldId || path.basename(meta.source || "", path.extname(meta.source || ""));
  return finish(t, [{ harness: "claude-code", seed: oldId || meta.source || "", native: !!oldId }]);
}

function runInfo() {
  const counts = new Map();
  const sum = { input: 0, output: 0, cache_read: 0, cache_write: 0 };
  const info = {
    version: "", client: "", provider: "", efforts: new Set(), seen: new Set(), total: null,
    model(m) { if (m && !/^<.*>$/.test(m)) counts.set(m, (counts.get(m) ?? 0) + 1); },
    add(u) { for (const k of Object.keys(sum)) sum[k] += Number(u[k]) || 0; },
    out() {
      const models = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([m]) => m);
      const usage = Object.fromEntries(Object.entries(info.total ?? sum).filter(([, v]) => Number(v) > 0).map(([k, v]) => [`${k}_tokens`, Number(v)]));
      return {
        ...(models.length ? { model: models[0], models } : {}),
        ...(info.version ? { harness_version: String(info.version) } : {}),
        ...(info.client ? { client: String(info.client) } : {}),
        ...(info.provider ? { model_provider: String(info.provider) } : {}),
        ...(info.efforts.size ? { effort: [...info.efforts].join(", ") } : {}),
        ...(Object.keys(usage).length ? { usage } : {}),
      };
    },
  };
  return info;
}

function finish(t, extraSeeds = []) {
  const user = t.messages.filter((m) => m.role === "user");
  const assistant = t.messages.filter((m) => m.role === "assistant");
  const tools = new Map();
  for (const m of assistant) for (const c of m.tool_calls ?? []) tools.set(c.name, (tools.get(c.name) ?? 0) + 1);
  const chars = t.messages.reduce((n, m) => n + (m.text?.length ?? 0) + (m.thinking?.length ?? 0), 0);
  const dur = t.started_at && t.ended_at ? Math.max(0, (Date.parse(t.ended_at) - Date.parse(t.started_at)) / 60000) : 0;
  t.stats = {
    turns: user.length + assistant.filter((m) => m.text).length,
    user_turns: user.length,
    assistant_turns: assistant.length,
    tool_calls: [...tools.values()].reduce((a, b) => a + b, 0),
    tools: [...tools.keys()],
    tool_counts: Object.fromEntries(tools),
    skills: t.skills,
    duration_min: Math.round(dur),
    chars,
    corrections: countCorrections(user),
    error_only: assistant.some((m) => m.text) && !assistant.some(modelReply),
    ...(t.harness_version ? { harness_version: t.harness_version } : {}),
    ...(t.models?.length ? { models: t.models } : {}),
    ...(t.ended_at ? { ended_at: t.ended_at } : {}),
    ...(t.usage ? { usage: t.usage } : {}),
  };
  t.format = FORMAT;
  const human = (m) => m.text && !/^\s*<[a-z_-]+[\s>]/i.test(m.text) && !/^\s*# AGENTS\.md/.test(m.text) && m.text.trim().length >= 8;
  t.title = (user.find(human)?.text || user.find((m) => m.text)?.text || "untitled session").replace(/<[^>]{0,80}>/g, " ").replace(/\s+/g, " ").trim().slice(0, 120) || "untitled session";
  const previous = t.source_identity;
  const opaque = previous?.version === 3 && previous.kind === "session" && /^[a-f0-9]{32}$/.test(previous.token || "") && t.session_id === previous.token && previous.key === nativeIdentity(t.harness, previous.token);
  const file = [2, 3].includes(previous?.version) && previous.kind === "file" && /^[a-f0-9]{32}$/.test(previous.token || "") && previous.key === fileIdentity(t.harness, previous.token);
  const nativeId = opaque ? "" : t.session_id || "";
  t.source_identity = opaque || (!nativeId && file) ? { ...previous, version: 3 } : sourceIdentity(t.harness, nativeId, t.source || "");
  t.source_hash = t.source_identity.key;
  t.session_id = t.source_identity.kind === "session" ? t.source_identity.token : "";
  Object.defineProperty(t, "native_session_id", { configurable: true, enumerable: false, value: nativeId || undefined });
  if (t.parent_session_id && !opaque) {
    Object.defineProperty(t, "native_parent_session_id", { configurable: true, enumerable: false, value: t.parent_session_id });
    t.parent_session_id = sourceIdentity(t.harness, t.parent_session_id).key;
    if (t.delegation) t.delegation = { ...t.delegation, parent_session_id: t.parent_session_id };
  }
  // Native identifiers and compatibility seeds stay on this computer, outside serialized traces.
  const seeds = opaque || (!nativeId && file) ? [] : [{ harness: t.harness, seed: nativeId || t.source, native: !!nativeId }, ...extraSeeds];
  Object.defineProperty(t, "legacy_identity", { configurable: true, enumerable: false, value: { count: t.messages.length, seeds } });
  return t;
}

const CORRECTION = /\b(no[,.]|not that|wrong|incorrect|actually|instead|don't|do not|undo|revert|that's not|should be|stop)\b|不对|不是|错了|不要|改成|重新|撤销|别/i;
export function countCorrections(userMsgs) { return userMsgs.slice(1).filter((m) => CORRECTION.test(m.text || "")).length; }

/** Converted sources store an attachment's text inline; give it the same shape as a native attachment so context collection reads it. */
function fileAttachments(m) {
  if (!m?.attachments?.some((a) => typeof a.text === "string" && !a.data)) return m;
  return { ...m, attachments: m.attachments.map((a) => (typeof a.text === "string" && !a.data ? attachment(a.kind || "document", a.media_type || "text/plain", Buffer.from(a.text, "utf8").toString("base64"), a.name || "") : a)) };
}

export function normalizeAny(raw, filePath = "") {
  const trimmed = raw.trimStart();
  if (trimmed.startsWith("{") && (filePath.endsWith(".json") || !trimmed.includes("\n{"))) {
    let obj = null; try { obj = JSON.parse(trimmed); } catch { /* fallthrough to jsonl */ }
    if (obj?.format === FORMAT && Array.isArray(obj.messages)) return finish({ ...obj, messages: obj.messages.map(fileAttachments), harness: obj.harness || "generic", session_id: obj.session_id || "", source: obj.source || filePath, skills: obj.stats?.skills ?? obj.skills ?? [] }, !obj.session_id && !obj.source ? [{ harness: obj.harness, seed: "undefined" }] : []);
    if (obj && Array.isArray(obj.messages || obj.history)) return normalizeChatMessages(obj, { source: filePath });
  }
  const rows = parseJsonl(raw);
  const h = detectHarness(rows, filePath);
  if (h === "cursor") return normalizeCursor(rows, { source: filePath });
  if (h === "codex") return normalizeCodex(rows, { source: filePath });
  if (h === "claude-code") return normalizeClaudeCode(rows, { source: filePath });
  throw new Error(`unrecognized trace format: ${filePath || "(input)"}`);
}

/** Short redacted preview for the listing page: first user ask + first assistant reply. */
export function makePreview(t, max = 1200) {
  const u = t.messages.find((m) => m.role === "user" && m.text)?.text ?? "";
  const a = t.messages.find(modelReply)?.text ?? "";
  return `USER: ${u.slice(0, max / 2)}\n\nASSISTANT: ${a.slice(0, max / 2)}`.trim();
}

/**
 * Up to 3 public sample excerpts for a listing (already-scrubbed trace in, short text out):
 * 1) the opening ask + first reply, 2) a user correction exchange (or the middle of the session),
 * 3) a tool-use step. Labs see only these before buying; the seller can replace them.
 */
export function makeSamples(t, max = 1200) {
  const msgs = t.messages;
  const cut = (s, n = max / 2) => (s || "").replace(/\s+/g, " ").trim().slice(0, n);
  const pairAt = (i) => { const u = msgs[i]; const a = msgs.slice(i + 1).find(modelReply); return u && a ? `USER: ${cut(u.text)}\n\nASSISTANT: ${cut(a.text)}` : ""; };
  const samples = [];
  const firstUser = msgs.findIndex((m) => m.role === "user" && m.text);
  if (firstUser >= 0) samples.push({ label: "Opening request", text: pairAt(firstUser) });
  const users = msgs.map((m, i) => [m, i]).filter(([m, i]) => m.role === "user" && m.text && i !== firstUser);
  const corr = users.find(([m]) => CORRECTION.test(m.text));
  const mid = users[Math.floor(users.length / 2)];
  const second = corr ?? mid;
  if (second) { const txt = pairAt(second[1]); if (txt) samples.push({ label: corr ? "User correction" : "Mid-session exchange", text: txt }); }
  const toolIdx = msgs.findIndex((m) => m.role === "assistant" && m.tool_calls?.length);
  if (toolIdx >= 0) {
    const a = msgs[toolIdx]; const res = msgs.slice(toolIdx + 1).find((m) => m.role === "tool");
    const calls = a.tool_calls.slice(0, 2).map((c) => `${c.name}(${cut(JSON.stringify(c.input ?? {}), 200)})`).join("\n");
    samples.push({ label: "Tool use", text: `${a.text ? `ASSISTANT: ${cut(a.text, 300)}\n` : ""}CALLS:\n${calls}${res ? `\n\nRESULT: ${cut(res.text, 400)}` : ""}` });
  }
  return samples.filter((s) => s.text).slice(0, 3);
}

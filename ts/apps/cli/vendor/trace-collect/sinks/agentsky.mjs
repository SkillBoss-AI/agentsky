// AgentSky workspace trace library (docs/asteroids/architecture/trace-library.md in SkillBoss-AI/guild).
// Uses the `sky` CLI's login and its trace-sync routing, so a session lands in the same workspace `sky trace sync`
// would pick. Claude Code and Codex are skipped while `sky trace sync` is on: it already uploads them.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";

const SKY = () => process.env.SKY_CONFIG_DIR ?? path.join(os.homedir(), ".config", "sky");
const readJson = (p, d) => { try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch { return d; } };
const skyConfig = () => readJson(path.join(SKY(), "config.json"), {});
const syncConfig = () => readJson(path.join(SKY(), "trace-sync.json"), { enabled: false, rules: [] });
const token = () => process.env.SKY_API_TOKEN ?? skyConfig().token;
const apiBase = () => (process.env.SKY_API_URL ?? skyConfig().apiBase ?? "https://api.agentsky.dev/v1").replace(/\/$/, "");

// Same limits the device side of `sky trace sync` applies.
const MESSAGE_MAX = 8 * 1024, TOOL_MAX = 2 * 1024, MESSAGES_MAX = 20_000, BODY_MAX = 7 * 1024 * 1024, CHECK_BATCH = 200, CONCURRENCY = 4;
const SKY_HARNESS = { "claude-code": "claude_code", codex: "codex" };

function up(dir, fn) { for (let d = dir; d && d !== path.dirname(d); d = path.dirname(d)) { const r = fn(d); if (r !== undefined) return r; } }
function remoteOf(cwd) {
  return up(cwd, (d) => {
    if (!fs.existsSync(path.join(d, ".git"))) return undefined;
    let cfg = path.join(d, ".git", "config");
    try { if (!fs.statSync(path.join(d, ".git")).isDirectory()) { const g = fs.readFileSync(path.join(d, ".git"), "utf8").match(/^gitdir:\s*(.+)$/m)?.[1]?.trim(); const gd = path.resolve(d, g); const common = fs.existsSync(path.join(gd, "commondir")) ? fs.readFileSync(path.join(gd, "commondir"), "utf8").trim() : "."; cfg = path.join(path.resolve(gd, common), "config"); } } catch { return null; }
    try { return fs.readFileSync(cfg, "utf8").match(/\[remote "origin"\][^[]*?url\s*=\s*(\S+)/)?.[1] ?? null; } catch { return null; }
  }) ?? "";
}
const pinnedWorkspace = (cwd) => up(cwd, (d) => { const f = path.join(d, ".agentsky.json"); if (fs.existsSync(f)) { const w = readJson(f, {}).workspace; if (w) return w; } if (fs.existsSync(path.join(d, ".git"))) return null; });
function ruleWorkspace(cwd, rules = []) {
  const hay = `${cwd}\n${remoteOf(cwd)}`.toLowerCase();
  return rules.find((r) => hay.includes(String(r.match).toLowerCase()))?.workspace ?? null;
}
/** .agentsky.json at the repo, then the first rule matching the folder or git remote, then the fallback. */
export function route(cwd, config) {
  if (cwd) {
    const named = pinnedWorkspace(cwd) ?? ruleWorkspace(cwd, config.rules);
    if (named) return named;
  }
  return config.fallback ?? null;
}

/**
 * The workspace that owns a folder's sessions on this device: the repository's .agentsky.json, or a sync rule
 * while `sky trace sync` is on. The fallback catches everything else and claims nothing. A session a workspace
 * owns belongs to that company and must not be sold.
 */
export function owningWorkspace(cwd, config = syncConfig()) {
  if (!cwd) return null;
  return pinnedWorkspace(cwd) ?? (config.enabled ? ruleWorkspace(cwd, config.rules) : null);
}

const gitCache = new Map();
/** Branch, commit and origin of the repository a session ran in, read from git (the session's own record wins). */
function gitOf(t) {
  const cwd = t.cwd;
  if (!cwd || !fs.existsSync(cwd)) return t.git ?? {};
  if (!gitCache.has(cwd)) {
    const run = (...a) => { const r = spawnSync("git", ["-C", cwd, ...a], { encoding: "utf8", timeout: 4000 }); return r.status === 0 ? r.stdout.trim() : ""; };
    gitCache.set(cwd, { branch: run("rev-parse", "--abbrev-ref", "HEAD"), commit: run("rev-parse", "HEAD"), remote: run("remote", "get-url", "origin").replace(/\/\/[^@/]+@/, "//") });
  }
  const g = gitCache.get(cwd);
  return { branch: t.git?.branch || g.branch, commit: t.git?.commit || g.commit, remote: t.git?.remote || g.remote };
}

const cap = (s, n) => { const b = Buffer.from(s, "utf8"); return b.length <= n ? [s, false] : [b.subarray(0, n).toString("utf8").replace(/�+$/, ""), true]; };
const home = (p) => (p && (p === os.homedir() || p.startsWith(os.homedir() + path.sep)) ? `~${p.slice(os.homedir().length)}` : p);

/** trace/v1 → the library's upload body. Tool calls and results are tool rows, reasoning and attachments ride as text. */
export function toLibrary(t, device) {
  const rows = [];
  let partial = false;
  const push = (role, text, at) => {
    const s = String(text ?? "").replace(/\u0000/g, "").trim();
    if (!s) return;
    if (rows.length >= MESSAGES_MAX) { partial = true; return; }
    const [c, cut] = cap(s, role === "tool" ? TOOL_MAX : MESSAGE_MAX);
    if (cut) partial = true;
    rows.push({ role, text: c, ...(at ? { at: new Date(at).toISOString() } : {}) });
  };
  for (const m of t.messages) {
    const at = m.ts && Number.isFinite(Date.parse(m.ts)) ? m.ts : undefined;
    if (m.role === "user") {
      push("user", m.text, at);
      for (const a of m.attachments ?? []) push("user", `[attachment ${a.name || a.kind}]${a.data && /^text\//.test(a.media_type || "") ? `\n${Buffer.from(a.data, "base64").toString("utf8")}` : ""}`, at);
    } else if (m.role === "assistant") {
      if (m.thinking) push("assistant", `[reasoning]\n${m.thinking}`, at);
      push("assistant", m.text, at);
      for (const c of m.tool_calls ?? []) push("tool", `${c.name} ${typeof c.input === "string" ? c.input : JSON.stringify(c.input ?? {})}`, at);
    } else if (m.role === "tool") push("tool", m.text, at);
  }
  const hash = createHash("sha256");
  hash.update(`${t.cwd ?? ""}\u0002${t.model ?? ""}\u0002`);
  for (const r of rows) hash.update(`${r.role}\u0000${r.text}\u0001`);
  const s = t.stats;
  const g = gitOf(t);
  const body = {
    sha256: hash.digest("hex"), ...(t.title ? { title: t.title.slice(0, 300) } : {}),
    ...(t.cwd ? { cwd: home(t.cwd).slice(0, 1024), project: path.basename(t.cwd).slice(0, 200) } : {}),
    ...(g.branch && g.branch !== "HEAD" ? { git_branch: g.branch.slice(0, 300) } : {}),
    ...(g.commit ? { git_commit: g.commit.slice(0, 80) } : {}),
    ...(g.remote ? { git_remote: g.remote.slice(0, 1024) } : {}),
    ...(t.model_provider ? { model_provider: String(t.model_provider).slice(0, 100) } : {}),
    ...(t.effort ? { effort: String(t.effort).slice(0, 100) } : {}),
    client: (t.client || t.harness).slice(0, 200),
    ...(t.model ? { model: t.model.slice(0, 200) } : {}),
    ...(s.models?.length ? { models: s.models.slice(0, 50) } : {}),
    ...(s.harness_version ? { harness_version: String(s.harness_version).slice(0, 80) } : {}),
    ...(s.usage && Object.keys(s.usage).length ? { usage: s.usage } : {}),
    device: device.slice(0, 200), ...(t.started_at ? { started_at: new Date(t.started_at).toISOString() } : {}),
    ...(t.ended_at ? { ended_at: new Date(t.ended_at).toISOString() } : {}),
    user_turns: s.user_turns, tool_calls: s.tool_calls, partial, messages: rows,
  };
  while (Buffer.byteLength(JSON.stringify(body)) > BODY_MAX && body.messages.length > 1) { body.messages = body.messages.slice(0, Math.floor(body.messages.length * 0.8)); body.partial = true; }
  return body;
}

async function call(method, p, workspace, body) {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(`${apiBase()}${p}`, { method, headers: { authorization: `Bearer ${token()}`, "x-universe": workspace, "user-agent": "trace-collect", ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined }).catch((e) => ({ ok: false, status: 0, statusText: e.message, json: async () => ({}) }));
    if (res.ok) return res.json();
    if ((res.status === 429 || res.status >= 500 || res.status === 0) && attempt < 3) { await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt)); continue; }
    const e = await res.json().catch(() => ({}));
    throw Object.assign(new Error(`${res.status} ${e.error?.code ?? res.statusText}`), { status: res.status });
  }
}

export default {
  id: "agentsky",
  name: "AgentSky workspace trace library",
  /** The library has no parent link, so subagent and helper sessions are uploaded as traces of their own. */
  children: true,
  ready: () => (token() ? { ok: true } : { ok: false, why: "not logged in to AgentSky — run `sky auth login`" }),
  /** `sky trace sync` owns Claude Code and Codex on a device where it is on. */
  skipHarness: (opts) => (opts.all || !syncConfig().enabled ? [] : Object.keys(SKY_HARNESS)),
  async push(list, { scrub, dry = false, workspace = null, log = () => {} }) {
    const config = syncConfig(), device = config.device ?? os.hostname();
    const out = { uploaded: 0, unchanged: 0, owned: 0, local: 0, failed: 0, by_workspace: {}, errors: [] };
    const ready = new Map();
    for (const { trace } of list) {
      const t = scrub(trace);
      const ws = workspace ?? route(trace.cwd, config);
      if (!ws) { out.local++; continue; }
      const harness = SKY_HARNESS[trace.harness] ?? trace.harness.replace(/[^a-z0-9_-]/g, "_").slice(0, 40);
      const id = String(trace.native_session_id || trace.session_id).slice(0, 200);
      ready.set(ws, [...(ready.get(ws) ?? []), { harness, id, body: toLibrary({ ...t, cwd: trace.cwd, stats: trace.stats }, device) }]);
    }
    for (const [ws, items] of ready) for (let i = 0; i < items.length; i += CHECK_BATCH) {
      const batch = items.slice(i, i + CHECK_BATCH);
      let st;
      try { st = (await call("POST", "/trace-library/check", ws, { sessions: batch.map((b) => ({ harness: b.harness, session_id: b.id, sha256: b.body.sha256 })) })).sessions; }
      catch (e) { out.failed += batch.length; out.errors.push(`${ws}: check ${e.message}`); if ([401, 403, 503].includes(e.status)) break; continue; }
      const send = batch.filter((b, k) => { const s = st[k]?.status; if (s === "unchanged") { out.unchanged++; return false; } if (s === "owned") { out.owned++; return false; } return true; });
      if (dry) { out.uploaded += send.length; out.by_workspace[ws] = (out.by_workspace[ws] ?? 0) + send.length; continue; }
      let next = 0;
      await Promise.all(Array.from({ length: Math.min(CONCURRENCY, send.length) }, async () => {
        while (next < send.length) {
          const b = send[next++];
          try { await call("PUT", `/trace-library/${b.harness}/${encodeURIComponent(b.id)}`, ws, b.body); out.uploaded++; out.by_workspace[ws] = (out.by_workspace[ws] ?? 0) + 1; log(`${b.harness}/${b.id} → ${ws}`); }
          catch (e) { out.failed++; out.errors.push(`${b.harness}/${b.id} → ${ws}: ${e.message}`); }
        }
      }));
    }
    return out;
  },
};

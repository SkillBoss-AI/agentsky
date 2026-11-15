// Replays each case's first turn as a cloud Claude Code session through the public API.
import fs from "node:fs"; import os from "node:os"; import path from "node:path";
const API = process.env.AGENTSKY_API ?? "https://api.agentsky.dev/v1";
const TOKEN = process.env.AGENTSKY_TOKEN ?? JSON.parse(fs.readFileSync(path.join(os.homedir(), "Library/Application Support/AgentSky/auth.json"), "utf8")).token;
const AGENT = process.env.CLOUD_AGENT; const LIMIT_MS = Number(process.env.LIMIT_MS ?? 600_000); const OUT = process.env.OUT ?? "results-cloud";
const ids = (process.env.CASES ?? "").split(",").filter(Boolean);
const suite = JSON.parse(fs.readFileSync(process.argv[2] ?? "suite.json", "utf8")).filter((c) => !ids.length || ids.some((i) => c.id.startsWith(i)));
fs.mkdirSync(OUT, { recursive: true });
async function api(method, p, body) {
  const r = await fetch(`${API}${p}`, { method, headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json", "user-agent": "curl/8.7.1" }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const t = await r.text(); if (!r.ok) throw new Error(`${method} ${p} → ${r.status} ${t.slice(0, 200)}`); return JSON.parse(t);
}
async function allEvents(id) { let out = [], after = null; for (let i = 0; i < 40; i++) { const page = await api("GET", `/sessions/${encodeURIComponent(id)}/events?limit=200${after ? `&cursor=${encodeURIComponent(after)}` : ""}`); const d = page.events ?? page.data ?? []; out.push(...d); after = page.hasMore ? page.cursor ?? page.next_cursor ?? null : null; if (!after || !d.length) break; } return out; }
await Promise.all(suite.map(async (c) => {
  const started = Date.now();
  const created = await api("POST", "/sessions", { agent: AGENT, title: `Replay ${c.id.slice(0, 8)}`, initial_events: [{ type: "user.message", content: [{ type: "text", text: c.prompt }] }] });
  const sessionId = created.session?.id ?? created.id;
  let events = [], firstVisible = null, done = false, status = null;
  while (Date.now() - started < LIMIT_MS) {
    await new Promise((r) => setTimeout(r, 5000));
    events = await allEvents(sessionId).catch(() => events);
    if (!firstVisible && events.some((e) => /^agent\./.test(e.type))) firstVisible = Date.now();
    status = (await api("GET", `/sessions/${encodeURIComponent(sessionId)}`).catch(() => ({}))).session?.status ?? status;
    if (firstVisible && status && status !== "running" && status !== "provisioning") { done = true; break; }
  }
  if (!done) await api("POST", `/sessions/${encodeURIComponent(sessionId)}/interrupt`, {}).catch(() => {});
  const tools = events.flatMap((e) => (e.parts ?? []).filter((p) => p.type === "tool_call").map((p) => p.tool_name)).concat(events.filter((e) => e.type === "agent.tool_use").map((e) => e.part?.tool_name ?? e.name ?? e.tool_name));
  const replies = events.filter((e) => e.type === "agent.message" && (e.text ?? "").trim()).map((e) => e.text);
  const r = { id: c.id, sessionId, status, done, seconds: Math.round((Date.now() - started) / 1000), firstVisibleSeconds: firstVisible ? Math.round((firstVisible - started) / 1000) : null, tools, finalText: (replies.at(-1) ?? "").slice(0, 1500), errors: events.filter((e) => /error/i.test(e.type)).map((e) => JSON.stringify(e).slice(0, 300)), types: [...new Set(events.map((e) => e.type))] };
  fs.writeFileSync(path.join(OUT, `${c.id.slice(0, 8)}.json`), JSON.stringify(r, null, 1));
  console.log(c.id.slice(0, 8), done ? "finished" : "TIMEOUT", r.seconds + "s", "first", r.firstVisibleSeconds + "s", "tools", tools.length, r.errors.length ? "ERR " + r.errors[0].slice(0, 150) : "");
}));

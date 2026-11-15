// Starts cloud chats the way the Mac app does (screen lent, optional Mac browser), then reads each one's events.
import fs from "node:fs"; import os from "node:os"; import path from "node:path";
const API = "https://api.agentsky.dev/v1";
const TOKEN = JSON.parse(fs.readFileSync(path.join(os.homedir(), "Library/Application Support/AgentSky/auth.json"), "utf8")).token;
const t = (await (await fetch(`http://127.0.0.1:${process.env.PORT ?? 9338}/json/list`)).json()).find((e) => e.type === "page" && e.url.startsWith("app://agentsky/index.html"));
const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise((r) => ws.addEventListener("open", r, { once: true }));
let n = 0; const send = (method, params) => new Promise((r) => { const i = ++n; ws.addEventListener("message", function f(e) { const m = JSON.parse(e.data); if (m.id === i) { ws.removeEventListener("message", f); r(m); } }); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (x) => { const a = await send("Runtime.evaluate", { expression: `(async()=>{${x}})()`, awaitPromise: true, returnByValue: true }); return a.result?.result?.value ?? a.result?.exceptionDetails?.exception?.description; };
async function api(p) { const r = await fetch(`${API}${p}`, { headers: { authorization: `Bearer ${TOKEN}`, "user-agent": "curl/8.7.1" } }); return r.json(); }
const cases = JSON.parse(fs.readFileSync(new URL("./suite.json", import.meta.url), "utf8")).cloudMac;
for (const c of cases) {
  const started = Date.now();
  const out = await ev(`const a = await window.agentsky.sessions.start(${JSON.stringify({ agentType: "claude_code", text: c.text, screen: c.screen, ...(c.browser ? { browser: true } : {}) })}); return JSON.stringify(a);`);
  let res; try { res = JSON.parse(out); } catch { console.log(c.id, "start failed", String(out).slice(0, 300)); continue; }
  if (!res.ok) { console.log(c.id, "start refused", JSON.stringify(res).slice(0, 300)); continue; }
  const id = res.value?.sessionId ?? res.value?.session?.id;
  let events = [], status = null;
  while (Date.now() - started < 480_000) {
    await new Promise((r) => setTimeout(r, 6000));
    const page = await api(`/sessions/${id}/events?limit=200`).catch(() => ({})); events = page.events ?? page.data ?? events;
    status = (await api(`/sessions/${id}`).catch(() => ({}))).session?.status ?? status;
    if (events.some((e) => e.type === "agent.message") && status && !["running", "provisioning"].includes(status)) break;
  }
  const tools = events.flatMap((e) => (e.parts ?? []).filter((p) => p.type === "tool_call").map((p) => p.tool_name));
  const reply = events.filter((e) => e.type === "agent.message").map((e) => e.text ?? (e.parts ?? []).filter((p) => p.type === "text").map((p) => p.text).join("")).at(-1) ?? "";
  console.log(c.id, status, Math.round((Date.now() - started) / 1000) + "s", id, JSON.stringify(tools.reduce((m, k) => (m[k] = (m[k] ?? 0) + 1, m), {})).slice(0, 200), "|", reply.replace(/\s+/g, " ").slice(0, 300));
}
process.exit(0);

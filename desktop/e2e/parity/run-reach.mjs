// Runs each browser / computer-use case of suite.json as a new local chat in the AgentSky app on CDP (PORT, default 9338), one after another, and records what happened.
import fs from "node:fs"; import os from "node:os"; import path from "node:path"; import { execSync } from "node:child_process";
const cases = JSON.parse(fs.readFileSync(new URL("./suite.json", import.meta.url))).reach;
const SANDBOX = process.env.SANDBOX ?? fs.mkdtempSync(path.join(os.tmpdir(), "parity-reach-"));
// The Finder, Preview and drag cases work in {sandbox}/drag-test: a box folder, a text file to move and an image.
const FIXTURE = path.join(SANDBOX, "drag-test");
fs.mkdirSync(path.join(FIXTURE, "box"), { recursive: true });
fs.writeFileSync(path.join(FIXTURE, "move-me.txt"), "move me\n");
fs.rmSync(path.join(FIXTURE, "box", "move-me.txt"), { force: true });
if (!fs.existsSync(path.join(FIXTURE, "sample.jpg"))) execSync(`sips -s format jpeg /System/Library/CoreServices/CoreTypes.bundle/Contents/Resources/GenericFolderIcon.icns --out ${JSON.stringify(path.join(FIXTURE, "sample.jpg"))}`, { stdio: "ignore" });
for (const c of cases) c.text = c.text.replaceAll("{sandbox}", SANDBOX);
const only = process.argv.slice(2); const OUT = `${process.env.OUT ?? "results-reach"}/`; fs.mkdirSync(OUT, { recursive: true }); const TURN_MS = 600_000;
const t = (await (await fetch(`http://127.0.0.1:${process.env.PORT ?? 9338}/json/list`)).json()).find((e) => e.type === "page" && e.url.startsWith("app://agentsky/index.html"));
const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise((r) => ws.addEventListener("open", r, { once: true }));
let n = 0; const send = (method, params) => new Promise((r) => { const i = ++n; ws.addEventListener("message", function f(e) { const m = JSON.parse(e.data); if (m.id === i) { ws.removeEventListener("message", f); r(m); } }); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (x) => { const a = await send("Runtime.evaluate", { expression: `(async()=>{${x}})()`, awaitPromise: true, returnByValue: true }); if (a.result?.exceptionDetails) throw new Error(a.result.exceptionDetails.exception?.description ?? "eval"); return a.result?.result?.value; };
const bridge = (g, c, p) => ev(`const a = await window.agentsky.${g}.${c}(${JSON.stringify(p ?? {})}); if (!a.ok) throw new Error(a.error?.message ?? "refused"); return a.value;`);
for (const c of cases.filter((c) => !only.length || only.includes(c.id))) {
  const chatId = `${Date.now()}-reach-${c.id}`; const started = Date.now();
  await bridge("local", "start", { chatId, agent: "claude_code", folder: SANDBOX, picked: true, text: c.text, cliSessionId: null, model: "claude-opus-5-5", effort: "medium" });
  await ev(`window.dispatchEvent(new CustomEvent("agentsky:navigate", { detail: { view: "local", id: ${JSON.stringify(chatId)} } }));`);
  let events = [], done = false, first = null, asked = null;
  while (Date.now() - started < TURN_MS) {
    await new Promise((r) => setTimeout(r, 3000));
    events = (await bridge("local", "open", { chatId }).catch(() => ({ events })))?.events ?? events;
    if (!first && events.some((e) => /^agent\./.test(e.type))) first = Date.now();
    if (events.some((e) => e.type === "session.status_idle" || e.type === "session.error")) { done = true; break; }
  }
  if (!done) await bridge("local", "stop", { chatId }).catch(() => {});
  await new Promise((r) => setTimeout(r, 2000));
  const shot = await send("Page.captureScreenshot", { format: "jpeg", quality: 60 });
  if (shot?.result?.data) fs.writeFileSync(`${OUT}${c.id}.jpg`, Buffer.from(shot.result.data, "base64"));
  const tools = events.filter((e) => e.type === "agent.tool_use").map((e) => (e.part?.tool_name ?? "?").replace(/^mcp__agentsky-/, ""));
  const results = events.filter((e) => e.type === "agent.tool_result").map((e) => ({ ok: e.part?.status, text: String(e.part?.result ?? "").slice(0, 160) }));
  const reply = events.filter((e) => e.type === "agent.message").map((e) => e.text ?? "").at(-1) ?? "";
  const rec = { ...c, chatId, done, seconds: Math.round((Date.now() - started) / 1000), firstSeconds: first ? Math.round((first - started) / 1000) : null, tools, errors: results.filter((r) => r.ok && r.ok !== "ok").slice(0, 5), sessionErrors: events.filter((e) => e.type === "session.error").map((e) => JSON.stringify(e.error).slice(0, 200)), reply };
  fs.writeFileSync(`${OUT}${c.id}.json`, JSON.stringify(rec, null, 1));
  console.log(c.id, done ? "done" : "TIMEOUT", rec.seconds + "s", "first " + rec.firstSeconds + "s", JSON.stringify(tools.reduce((m, k) => (m[k] = (m[k] ?? 0) + 1, m), {})).slice(0, 140), "|", reply.replace(/\s+/g, " ").slice(0, 120));
}
process.exit(0);

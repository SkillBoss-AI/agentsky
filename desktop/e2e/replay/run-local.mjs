// Replays each case's first turn as a local chat in the AgentSky Mac app (driven over CDP), N at a time.
import fs from "node:fs"; import os from "node:os"; import path from "node:path"; import { execSync } from "node:child_process";
const CDP = process.env.CDP ?? "http://127.0.0.1:9338";
const LIMIT_MS = Number(process.env.LIMIT_MS ?? 600_000);
const PARALLEL = Number(process.env.PARALLEL ?? 3);
const OUT = process.env.OUT ?? "results-local";
const suite = JSON.parse(fs.readFileSync(process.argv[2] ?? "suite.json", "utf8")).filter((c) => !process.env.ONLY || c.id.startsWith(process.env.ONLY));
fs.mkdirSync(OUT, { recursive: true });
const GUILD = process.env.REPO ?? execSync("git rev-parse --show-toplevel", { cwd: path.dirname(new URL(import.meta.url).pathname) }).toString().trim();

async function connect() {
  const t = (await (await fetch(`${CDP}/json/list`)).json()).find((e) => e.type === "page" && e.url.startsWith("app://agentsky/index.html"));
  const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise((r) => ws.addEventListener("open", r, { once: true }));
  let n = 0; const send = (method, params) => new Promise((r) => { const i = ++n; ws.addEventListener("message", function f(e) { const m = JSON.parse(e.data); if (m.id === i) { ws.removeEventListener("message", f); r(m); } }); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async (x) => { const a = await send("Runtime.evaluate", { expression: `(async()=>{${x}})()`, awaitPromise: true, returnByValue: true }); if (a.result?.exceptionDetails) throw new Error(a.result.exceptionDetails.exception?.description ?? "eval failed"); return a.result?.result?.value; };
  const bridge = (g, c, p) => ev(`const a = await window.agentsky.${g}.${c}(${JSON.stringify(p ?? {})}); if (!a.ok) throw new Error(a.error?.message ?? "refused"); return a.value;`);
  return { send, ev, bridge };
}

function sandbox(c) {
  const dir = path.join(process.env.SANDBOXES ?? path.join(os.tmpdir(), "agentsky-replay"), c.id.slice(0, 8));
  if (!fs.existsSync(path.join(dir, "guild"))) {
    fs.mkdirSync(dir, { recursive: true });
    execSync(`git -C ${GUILD} worktree add --detach ${JSON.stringify(path.join(dir, "guild"))} origin/main`, { stdio: "ignore" });
    execSync(`git -C ${GUILD} config extensions.worktreeConfig true`);
    execSync(`git -C ${JSON.stringify(path.join(dir, "guild"))} config --worktree remote.origin.pushurl no_push`);
  }
  return dir;
}

const CATEGORY = (name = "") => { const n = name.toLowerCase();
  if (/(^|__)(edit|multiedit|write|notebookedit|apply_patch)$/.test(n)) return "edit"; if (/(^|__)(bash|exec_command|shell)$/.test(n)) return "shell";
  if (/(^|__)(read|grep|glob)$/.test(n)) return "read"; if (/websearch|webfetch|web_search/.test(n)) return "web"; if (/browser/.test(n)) return "browser";
  if (/agentsky-mac|computer/.test(n)) return "computer"; if (/(^|__)(agent|task|spawn_agent)$/.test(n)) return "subagent"; if (/skill/.test(n)) return "skill";
  if (/todowrite|update_plan/.test(n)) return "plan"; if (/askuserquestion/.test(n)) return "ask"; return "other:" + n; };

async function runCase(app, c) {
  const dir = sandbox(c);
  const chatId = `${Date.now()}-replay-${c.id.slice(0, 8)}`;
  const started = Date.now();
  const result = { id: c.id, capability: c.capability, chatId, folder: dir, prompt: c.prompt, claude: { seconds: c.claudeFirstTurnSeconds, categories: c.categories, artifacts: c.artifacts, finalText: c.finalText } };
  try {
    await app.bridge("local", "start", { chatId, agent: c.harness ?? "claude_code", folder: dir, picked: true, text: c.prompt, cliSessionId: null, ...(c.harness === "codex" ? {} : { model: "claude-opus-5-5", effort: "high" }) });
  } catch (error) { return { ...result, error: `start: ${error.message}` }; }
  let events = [], firstVisible = null, done = false;
  while (Date.now() - started < LIMIT_MS) {
    await new Promise((r) => setTimeout(r, 3000));
    events = (await app.bridge("local", "open", { chatId }).catch(() => ({ events })))?.events ?? events;
    if (!firstVisible) { const e = events.find((x) => x.type === "agent.message" || x.type === "agent.tool_use" || x.type === "agent.thinking"); if (e) firstVisible = Date.now(); }
    if (events.some((x) => x.type === "session.status_idle" || x.type === "session.error")) { done = true; break; }
  }
  if (!done) await app.bridge("local", "stop", { chatId }).catch(() => {});
  const tools = events.filter((e) => e.type === "agent.tool_use").map((e) => e.part?.tool_name ?? e.name);
  const cats = {}; for (const t of tools) { const k = CATEGORY(t); cats[k] = (cats[k] ?? 0) + 1; }
  const replies = events.filter((e) => e.type === "agent.message").map((e) => e.text ?? (e.content ?? []).map((p) => p.text ?? "").join(""));
  const errors = events.filter((e) => /error|fail/i.test(e.type)).map((e) => JSON.stringify(e).slice(0, 300));
  let changed = ""; try { changed = execSync(`git -C ${JSON.stringify(path.join(dir, "guild"))} status --porcelain | head -40`).toString(); } catch {}
  const newFiles = fs.readdirSync(dir).filter((f) => f !== "guild");
  await app.ev(`window.dispatchEvent(new CustomEvent("agentsky:navigate", { detail: { view: "local", id: ${JSON.stringify(chatId)} } }));`).catch(() => {});
  await new Promise((r) => setTimeout(r, 3000));
  const shot = await Promise.race([app.send("Page.captureScreenshot", { format: "png" }), new Promise((r) => setTimeout(() => r(null), 8000))]);
  if (shot?.result?.data) fs.writeFileSync(path.join(OUT, `${c.id.slice(0, 8)}.png`), Buffer.from(shot.result.data, "base64"));
  return { ...result, agentsky: { done, seconds: Math.round((Date.now() - started) / 1000), firstVisibleSeconds: firstVisible ? Math.round((firstVisible - started) / 1000) : null, categories: cats, toolCount: tools.length, finalText: (replies.at(-1) ?? "").slice(0, 1500), replyCount: replies.length, errors, changedInRepo: changed.split("\n").filter(Boolean), newFiles, resultLinks: (replies.join("\n").match(/\/library\/results\/[A-Za-z0-9_-]+/g) ?? []).length, links: [...new Set(((replies.join("\n")).match(/https?:\/\/\S+|\/library\/results\/\S+/g) ?? []))].slice(0, 10) } };
}

const app = await connect();
const queue = [...suite]; const results = [];
await Promise.all(Array.from({ length: PARALLEL }, async () => {
  while (queue.length) {
    const c = queue.shift();
    console.log("start", c.id.slice(0, 8), c.capability);
    const r = await runCase(app, c).catch((e) => ({ id: c.id, error: e.message }));
    results.push(r); fs.writeFileSync(path.join(OUT, `${c.id.slice(0, 8)}.json`), JSON.stringify(r, null, 1));
    console.log("done ", c.id.slice(0, 8), r.error ?? `${r.agentsky.done ? "finished" : "TIMEOUT"} ${r.agentsky.seconds}s first ${r.agentsky.firstVisibleSeconds}s tools ${r.agentsky.toolCount}`);
  }
}));
process.exit(0);

// Replays whole real tasks turn by turn in the AgentSky Mac app: each of the person's messages is sent once the previous
// turn has ended, as they did in Claude Code. Turns that would act on production or money are skipped and recorded.
import fs from "node:fs"; import os from "node:os"; import path from "node:path"; import { execSync } from "node:child_process";
import { readNewEvents } from "./task-history.mjs";
const CDP = "http://127.0.0.1:9338"; const OUT = process.env.OUT ?? "out"; const TURN_MS = Number(process.env.TURN_MS ?? 900_000);
const MAX_TURNS = Number(process.env.MAX_TURNS ?? 12); const FROM = Number(process.env.FROM_TURN ?? 1); const GUILD = process.env.GUILD ?? path.join(os.homedir(), "AgentSky/guild");
const SKIP = /\b(deploy|deplo|merge)\b|^deplo|上线|部署|合并(到|进|入)?\s*(main|主干|主分支|PR|分支)|(PR|分支).{0,6}合并|Auto-fix|自动修复|credit|删掉.*workspace/i;
const SYS = /^(Your response above was stopped by a safety classifier|\[Image: source|\[Image: original|A session-scoped Stop hook|Stop hook feedback|Goal check-in|Continue from where|Task \(from the session|Base directory for this skill|Another Claude session sent|This session is being continued|Caveat:|<)/;
const ids = process.argv.slice(2);
fs.mkdirSync(OUT, { recursive: true });
function trace(id) {
  const f = execSync(`ls ${os.homedir()}/.claude/projects/*/${id}*.jsonl | head -1`).toString().trim();
  const turns = []; let cur = null;
  for (const line of fs.readFileSync(f, "utf8").split("\n")) {
    let r; try { r = JSON.parse(line); } catch { continue; }
    if (r.isSidechain) continue; const c = r.message?.content; const ts = Date.parse(r.timestamp);
    // A message typed while Claude was still working is saved as a queued_command attachment, not a user record.
    const queued = r.type === "attachment" && r.attachment?.type === "queued_command" && r.attachment.origin?.kind === "human" ? r.attachment.prompt : undefined;
    if (r.type === "user" || queued !== undefined) {
      const parts = queued !== undefined ? queued : c;
      const texts = typeof parts === "string" ? [parts] : Array.isArray(parts) ? parts.filter((p) => p.type === "text").map((p) => p.text) : [];
      const images = Array.isArray(parts) ? parts.filter((p) => p.type === "image" && p.source?.type === "base64").map((p) => p.source) : [];
      const own = texts.filter((t) => t && !SYS.test(t) && !t.startsWith("[Request interrupted"));
      if (own.length || images.length) { cur = { prompt: own.join("\n"), images, queued: queued !== undefined, at: ts, reply: "", tools: {}, end: ts }; turns.push(cur); }
    }
    if (r.type === "assistant" && cur && Array.isArray(c)) for (const p of c) { if (p.type === "text" && p.text.trim()) cur.reply = p.text; if (p.type === "tool_use") cur.tools[p.name] = (cur.tools[p.name] ?? 0) + 1; if (ts) cur.end = ts; }
  }
  return turns.map((t) => ({ ...t, seconds: Math.round((t.end - t.at) / 1000) }));
}
async function connect() {
  const t = (await (await fetch(`${CDP}/json/list`, { signal: AbortSignal.timeout(8000) })).json()).find((e) => e.type === "page" && e.url.startsWith("app://agentsky/index.html"));
  if (!t) throw new Error(`No AgentSky window on ${CDP}`);
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => { ws.close(); reject(new Error("Could not connect to the AgentSky window")); }, 8000);
    ws.addEventListener("open", () => { clearTimeout(timer); resolve(); }, { once: true });
    ws.addEventListener("error", () => { clearTimeout(timer); reject(new Error("Could not connect to the AgentSky window")); }, { once: true });
  });
  let n = 0; const send = (method, params, timeout = 30_000) => new Promise((resolve, reject) => {
    const id = ++n;
    const timer = setTimeout(() => {
      ws.removeEventListener("message", receive);
      reject(new Error(`${method} did not respond`));
    }, timeout);
    function receive({ data }) {
      const message = JSON.parse(data);
      if (message.id !== id) return;
      clearTimeout(timer);
      ws.removeEventListener("message", receive);
      if (message.error) reject(new Error(message.error.message));
      else resolve(message);
    }
    ws.addEventListener("message", receive);
    ws.send(JSON.stringify({ id, method, params }));
  });
  const ev = async (x) => { const a = await send("Runtime.evaluate", { expression: `(async()=>{${x}})()`, awaitPromise: true, returnByValue: true }); if (a.result?.exceptionDetails) throw new Error(a.result.exceptionDetails.exception?.description ?? "eval"); return a.result?.result?.value; };
  const bridge = (g, c, p) => ev(`const a = await window.agentsky.${g}.${c}(${JSON.stringify(p ?? {})}); if (!a.ok) throw new Error(a.error?.message ?? "refused"); return a.value;`);
  return { send, ev, bridge };
}
let screenshotQueue = Promise.resolve();
function captureChat(app, chatId, filename) {
  const capture = screenshotQueue.then(async () => {
    await app.ev(`window.dispatchEvent(new CustomEvent("agentsky:navigate", { detail: { view: "local", id: ${JSON.stringify(chatId)} } }));`);
    const deadline = Date.now() + 8000;
    const visible = `const row = document.querySelector('[data-local-chat="' + CSS.escape(${JSON.stringify(chatId)}) + '"] [aria-selected="true"]'); return !!row && !!document.querySelector('[role="log"]') && !document.querySelector('.messages-skeleton');`;
    while (Date.now() < deadline) {
      if (await app.ev(visible)) {
        const shot = await app.send("Page.captureScreenshot", { format: "jpeg", quality: 60 }, 8000);
        if (!shot.result?.data) throw new Error("The app returned no screenshot");
        fs.writeFileSync(filename, Buffer.from(shot.result.data, "base64"));
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    throw new Error("The replayed chat did not render");
  });
  screenshotQueue = capture.catch(() => {});
  return capture;
}
// The repository as it was when the conversation started: on today's main the owner's bug may already be fixed.
function startedAt(id) {
  const f = execSync(`ls ${os.homedir()}/.claude/projects/*/${id}*.jsonl | head -1`).toString().trim();
  for (const line of fs.readFileSync(f, "utf8").split("\n")) { try { const r = JSON.parse(line); if (r.timestamp) return r.timestamp; } catch {} }
  return null;
}
// The model and effort the person's own Claude Code turns ran with, the most common of each in the trace.
function traceEngine(id) {
  const f = execSync(`ls ${os.homedir()}/.claude/projects/*/${id}*.jsonl | head -1`).toString().trim();
  const text = fs.readFileSync(f, "utf8");
  const most = (re) => { const n = new Map(); for (const m of text.matchAll(re)) n.set(m[1], (n.get(m[1]) ?? 0) + 1); return [...n].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null; };
  // The family; the newest model of it that this Mac's picker offers is chosen once the app is connected.
  const family = most(/"model":"claude-([a-z]+)-[0-9-]+"/g) ?? "opus";
  return { model: family, effort: most(/"effort":"(low|medium|high|xhigh|max)"/g) ?? "high" };
}
function sandbox(id) {
  const dir = path.join(process.env.SANDBOXES ?? path.join(os.tmpdir(), "parity-sandboxes"), id);
  const at = startedAt(id);
  const base = at ? execSync(`git -C ${GUILD} rev-list -1 --before=${JSON.stringify(at)} origin/main`).toString().trim() || "origin/main" : "origin/main";
  if (!fs.existsSync(`${dir}/guild`)) { fs.mkdirSync(dir, { recursive: true }); execSync(`git -C ${GUILD} worktree add --detach ${dir}/guild ${base}`, { stdio: "ignore" }); execSync(`git -C ${dir}/guild config --worktree remote.origin.pushurl no_push`); }
  return dir;
}
// The Mac app's local start takes text only, so the person's screenshots are written next to the results and named in
// the message; the agent opens them with its file tools.
function withImages(id, n, turn) {
  if (!turn.images.length) return turn.prompt;
  const folder = path.resolve(OUT, "images"); fs.mkdirSync(folder, { recursive: true });
  const files = turn.images.map((image, k) => {
    const file = path.join(folder, `${id}-t${n}-${k + 1}.${(image.media_type ?? "image/png").split("/")[1] ?? "png"}`);
    fs.writeFileSync(file, Buffer.from(image.data, "base64"));
    return file;
  });
  return `${turn.prompt}\n\n[${files.length === 1 ? "Attached screenshot" : "Attached screenshots"}: ${files.join(", ")}]`.trim();
}
const terminalEvents = new Set(["session.status_idle", "session.error", "session.status_terminated", "user.interrupt"]);
const app = await connect();
if (!await app.ev(`return !!document.querySelector("#root > *");`)) {
  throw new Error("The AgentSky interface did not load. Build the desktop UI and reload the app before replaying.");
}
await Promise.all(ids.map(async (id) => {
  const turns = trace(id).slice(0, MAX_TURNS); const dir = sandbox(id); const engine = traceEngine(id);
  const offered = await app.bridge("local", "models", { agent: "claude_code" }).catch(() => []);
  engine.model = offered.find((m) => m.id.startsWith(`claude-${engine.model}-`))?.id ?? engine.model;
  console.log(id, "engine", engine.model, engine.effort); const chatId = process.env.CHAT_ID ?? `${Date.now()}-multi-${id}`;
  const log = { id, chatId, folder: dir, turns: [] }; const save = () => fs.writeFileSync(`${OUT}/${id}.json`, JSON.stringify(log, null, 1));
  for (const [i, t] of turns.entries()) {
    if (i + 1 < FROM) continue;
    const row = { n: i + 1, prompt: t.prompt, ...(t.queued ? { queued: true } : {}), ...(t.images.length ? { images: t.images.length } : {}), claude: { seconds: t.seconds, tools: t.tools, reply: t.reply.slice(0, 1500) } };
    if (SKIP.test(t.prompt)) { row.skipped = "acts on production, money or GitHub"; log.turns.push(row); save(); console.log(id, i + 1, "SKIP", t.prompt.slice(0, 40)); continue; }
    const entry = (await app.bridge("local", "list")).find((c) => c.chatId === chatId);
    const open = (before = null) => app.bridge("local", "open", { chatId, before });
    let after = (await open()).events.at(-1)?.rowId ?? 0;
    const started = Date.now();
    try { await app.bridge("local", "start", { chatId, agent: "claude_code", folder: dir, picked: true, text: withImages(id, i + 1, t), cliSessionId: entry?.cliSessionId ?? null, model: engine.model, effort: engine.effort }); }
    catch (e) { row.error = `start: ${e.message}`; log.turns.push(row); save(); continue; }
    const mine = [];
    let terminal = null, first = null;
    while (Date.now() - started < TURN_MS) {
      await new Promise((r) => setTimeout(r, 4000));
      let events;
      try { events = await readNewEvents(open, after); } catch (e) { if (!/did not respond/.test(e.message)) throw e; console.log(id, i + 1, "slow app, polling again"); continue; }
      after = events.at(-1)?.rowId ?? after;
      mine.push(...events);
      if (!first && events.some((e) => /^agent\./.test(e.type))) first = Date.now();
      terminal = events.find((e) => terminalEvents.has(e.type));
      if (terminal) break;
    }
    const seconds = Math.round((Date.now() - started) / 1000);
    if (!terminal) await app.bridge("local", "stop", { chatId }).catch(() => {});
    const failed = terminal?.type === "session.error" || terminal?.stop_reason?.type === "error";
    const done = terminal?.type === "session.status_idle" && !failed;
    const outcome = failed ? "session.error" : done ? "done" : terminal?.type ?? "TIMEOUT";
    const tools = {}; for (const e of mine.filter((e) => e.type === "agent.tool_use")) { const k = e.part?.tool_name ?? "?"; tools[k] = (tools[k] ?? 0) + 1; }
    const replies = mine.filter((e) => e.type === "agent.message").map((e) => e.text ?? "");
    let diff = ""; try { diff = execSync(`git -C ${dir}/guild diff --stat HEAD | tail -1; git -C ${dir}/guild log --oneline origin/main..HEAD | head -5`).toString().trim(); } catch {}
    const errors = mine.filter((e) => e.type === "session.error" || e.stop_reason?.type === "error" || e.parts?.some((part) => part.type === "error"));
    Object.assign(row, { agentsky: { done, outcome, seconds, firstSeconds: first ? Math.round((first - started) / 1000) : null, tools, reply: (replies.at(-1) ?? "").slice(0, 1500), errors: errors.map((e) => JSON.stringify(e).slice(0, 300)), asked: mine.some((e) => e.part?.tool_name === "AskUserQuestion"), resultLinks: (replies.join("\n").match(/\/library\/results\//g) ?? []).length, repo: diff } });
    log.turns.push(row); save();
    console.log(id, i + 1, outcome, seconds + "s", "claude", t.seconds + "s", JSON.stringify(tools).slice(0, 80));
    await captureChat(app, chatId, `${OUT}/${id}-t${i + 1}.jpg`).catch((error) => {
      row.agentsky.screenshotError = error.message;
      save();
    });
  }
}));
process.exit(0);

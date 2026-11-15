// Recounts each replayed turn from the chat's full file on disk: the events between one prompt and the next.
import fs from "node:fs";
const DIR = process.env.CHATS ?? `${process.env.HOME}/Library/Application Support/AgentSky E2E/local-chats`;
const out = {};
for (const f of fs.readdirSync(DIR).filter((f) => /multi-/.test(f))) {
  const id = f.match(/multi-(\w+)/)[1]; const turns = []; let cur = null;
  for (const line of fs.readFileSync(`${DIR}/${f}`, "utf8").split("\n")) {
    let r; try { r = JSON.parse(line); } catch { continue; } const e = r.event ?? r; const at = Date.parse(r.at ?? e.recordedAt ?? 0);
    if (e.type === "user.message") { cur = { prompt: (e.content?.[0]?.text ?? "").slice(0, 40), start: at, end: null, first: null, tools: {}, reply: "", ended: null, results: 0 }; turns.push(cur); continue; }
    if (!cur) continue;
    if (/^agent\./.test(e.type) && !cur.first) cur.first = at;
    if (e.type === "agent.tool_use") { const k = (e.part?.tool_name ?? e.name ?? "?").replace(/^mcp__agentsky-/, ""); cur.tools[k] = (cur.tools[k] ?? 0) + 1; }
    if (e.type === "agent.message") { cur.reply = e.text ?? cur.reply; cur.results += ((e.text ?? "").match(/\/library\/results\//g) ?? []).length; }
    if (e.type === "session.status_idle" || e.type === "session.error" || e.type === "session.status_terminated") { cur.ended ??= e.type + (e.stop_reason?.type ? ":" + e.stop_reason.type : ""); cur.end ??= at; }
  }
  out[id] = turns.map((t, i) => ({ n: i + 1, prompt: t.prompt, seconds: t.end && t.start ? Math.round((t.end - t.start) / 1000) : null, firstSeconds: t.first && t.start ? Math.round((t.first - t.start) / 1000) : null, ended: t.ended, tools: t.tools, results: t.results, reply: t.reply.slice(0, 200) }));
}
fs.writeFileSync("recount.json", JSON.stringify(out, null, 1));
for (const [id, ts] of Object.entries(out)) for (const t of ts) console.log(id, t.n, t.ended ?? "RUNNING/none", t.seconds + "s", "first " + t.firstSeconds + "s", JSON.stringify(t.tools).slice(0, 70), "|", t.reply.replace(/\n/g, " ").slice(0, 50));

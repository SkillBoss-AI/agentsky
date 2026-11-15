// Writes report.html: each replayed task side by side — Claude's original trace, AgentSky on this Mac, AgentSky in the cloud.
import fs from "node:fs"; import path from "node:path";
const [suiteFile = "suite.json", ...dirs] = process.argv.slice(2);
const local = dirs.length ? dirs : ["results-local"];
const cases = suiteFile.split(",").flatMap((f) => JSON.parse(fs.readFileSync(f, "utf8")));
const read = (dir, id) => { for (const d of [].concat(dir)) { const f = path.join(d, `${id.slice(0, 8)}.json`); if (fs.existsSync(f)) return { ...JSON.parse(fs.readFileSync(f, "utf8")), dir: d }; } return null; };
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const cats = (o) => Object.entries(o ?? {}).filter(([k]) => !/output/.test(k)).map(([k, v]) => `${k} ${v}`).join(" · ");
const verdict = (c, a) => {
  if (!a) return ["missing", "not run"];
  if (a.error || !a.done) return ["worse", a.error ?? "did not finish"];
  const notes = [];
  if (a.firstVisibleSeconds > 30) notes.push(`first step after ${a.firstVisibleSeconds}s`);
  const made = (c.artifacts ?? []).length > 0;
  if (made && !a.resultLinks) notes.push("made no result link the panel opens");
  if (a.errors?.length) notes.push(`${a.errors.length} error events`);
  return [notes.length ? "check" : "same", notes.join("; ") || "finished, answered, delivered"];
};
const rows = cases.map((c) => {
  const a = read(local, c.id)?.agentsky; const r = read(local, c.id); const cl = read("results-cloud", c.id);
  const [v, why] = verdict(c, a);
  const shot = r && fs.existsSync(path.join(r.dir, `${c.id.slice(0, 8)}.png`)) ? `<img src="${esc(path.join(r.dir, `${c.id.slice(0, 8)}.png`))}" loading="lazy">` : "";
  return `<tr><td><b>${esc(c.capability)}</b><br><small>${esc(c.harness ?? "claude_code")}</small></td><td>${esc(c.prompt.slice(0, 160))}</td>
<td>${c.claudeFirstTurnSeconds ?? "—"}s<br><small>${esc(cats(c.categories))}</small><br><small>${esc((c.artifacts ?? []).map((x) => path.basename(String(x))).join(", "))}</small></td>
<td>${a ? `${a.firstVisibleSeconds}s / ${a.seconds}s` : "—"}<br><small>${esc(cats(a?.categories))}</small><br><small>${a?.resultLinks ? `${a.resultLinks} result link(s)` : ""} ${esc((a?.newFiles ?? []).join(", "))}</small><details><summary>reply</summary>${esc(a?.finalText)}</details></td>
<td>${cl ? `${cl.firstVisibleSeconds}s / ${cl.seconds}s ${cl.done ? "" : "(timeout)"}` : "—"}<details><summary>reply</summary>${esc(cl?.finalText)}</details></td>
<td class="v ${v}">${v}<br><small>${esc(why)}</small></td><td>${shot}</td></tr>`;
}).join("\n");
fs.writeFileSync("report.html", `<!doctype html><meta charset="utf-8"><title>Replay report</title><style>body{font:14px -apple-system,sans-serif;margin:24px}table{border-collapse:collapse;width:100%}td,th{border-bottom:1px solid #ddd;padding:8px;vertical-align:top;text-align:left}img{width:280px;border:1px solid #ddd}.v.same{color:#1a7f37}.v.check{color:#9a6700}.v.worse,.v.missing{color:#cf222e}details{max-width:420px}</style>
<h1>Replay: Claude Code trace vs AgentSky</h1><p>First turn of each real task, replayed in AgentSky on this Mac and in the cloud. Times are first visible step / whole turn.</p>
<table><tr><th>Capability</th><th>Prompt</th><th>Claude (original)</th><th>AgentSky Mac</th><th>AgentSky cloud</th><th>Verdict</th><th>AgentSky screen</th></tr>${rows}</table>`);
console.log("wrote report.html with", cases.length, "cases");

// Scores every main Claude Code session on this Mac by how hard it was: turns, tool calls, kinds of work, length.
import fs from "node:fs"; import os from "node:os"; import path from "node:path";
const SYS = /^(\[Image|A session-scoped|Stop hook|Goal check-in|Continue from|Task \(from|Base directory|Another Claude|This session is being|Caveat:|<)/;
const KIND = (n) => /Browser|chrome/i.test(n) ? "browser" : /computer-use|agentsky-mac/.test(n) ? "computer" : /^(Edit|Write|MultiEdit|NotebookEdit)$/.test(n) ? "edit" : n === "Bash" ? "shell" : /^(Agent|Task)$/.test(n) ? "agents" : /Web(Search|Fetch)/.test(n) ? "web" : /Artifact/.test(n) ? "artifact" : /^mcp__/.test(n) ? "mcp" : "read";
const rows = [];
for (const dir of fs.readdirSync(path.join(os.homedir(), ".claude/projects"))) {
  const d = path.join(os.homedir(), ".claude/projects", dir);
  for (const f of fs.readdirSync(d).filter((f) => f.endsWith(".jsonl"))) {
    let turns = 0, tools = 0, kinds = new Set(), first = null, last = null, firstPrompt = "", skip = 0;
    for (const line of fs.readFileSync(path.join(d, f), "utf8").split("\n")) {
      let r; try { r = JSON.parse(line); } catch { continue; } if (r.isSidechain) continue;
      const ts = Date.parse(r.timestamp); if (ts) { first ??= ts; last = ts; }
      const c = r.message?.content;
      if (r.type === "user") { const t = typeof c === "string" ? c : Array.isArray(c) ? c.filter((p) => p.type === "text").map((p) => p.text).join("") : ""; if (t.trim() && !SYS.test(t.trim())) { turns++; if (!firstPrompt) firstPrompt = t.trim(); if (/\b(deploy|merge)\b|上线|部署|合并/i.test(t)) skip++; } }
      if (r.type === "assistant" && Array.isArray(c)) for (const p of c) if (p.type === "tool_use") { tools++; kinds.add(KIND(p.name)); }
    }
    if (turns < 2) continue;
    rows.push({ id: f.slice(0, 8), project: dir.replace(/^-Users-[^-]+-?/, "").slice(0, 30), turns, tools, kinds: [...kinds].sort().join(","), hours: +((last - first) / 3.6e6).toFixed(1), prodTurns: skip, score: tools + turns * 10 + kinds.size * 40, prompt: firstPrompt.replace(/\s+/g, " ").slice(0, 90) });
  }
}
rows.sort((a, b) => b.score - a.score);
fs.writeFileSync("rank.json", JSON.stringify(rows, null, 1));
for (const r of rows.slice(0, 15)) console.log(r.id, r.project, `turns ${r.turns} tools ${r.tools} ${r.hours}h prod ${r.prodTurns}`, `[${r.kinds}]`, "|", r.prompt);

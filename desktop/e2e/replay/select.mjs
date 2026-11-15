// Picks representative real tasks from local Claude Code and Codex traces, one or more per capability.
import fs from "node:fs"; import os from "node:os"; import path from "node:path";
const home = os.homedir();
const roots = [path.join(home, ".claude/projects"), path.join(home, "Library/Application Support/AgentSky/local-chats/native/claude/.claude/projects")];
const files = roots.flatMap((r) => { try { return fs.readdirSync(r).flatMap((d) => { try { return fs.readdirSync(path.join(r, d)).filter((f) => f.endsWith(".jsonl")).map((f) => path.join(r, d, f)); } catch { return []; } }); } catch { return []; } });
const CATEGORY = (name) => {
  const n = name.toLowerCase();
  if (/^(edit|multiedit|write|notebookedit)$/.test(n)) return "edit";
  if (n === "bash") return "shell";
  if (/^(read|grep|glob)$/.test(n)) return "read";
  if (/websearch|webfetch/.test(n)) return "web";
  if (/claude_browser|claude-in-chrome|browser/.test(n)) return "browser";
  if (/computer-use|computer_use/.test(n)) return "computer";
  if (/^(agent|task)$/.test(n)) return "subagent";
  if (/artifact|senduserfile|visualize/.test(n)) return "artifact";
  if (n === "skill") return "skill";
  if (/todowrite|update_plan/.test(n)) return "plan";
  if (/askuserquestion/.test(n)) return "ask";
  return null;
};
const OUTWARD = /\b(push|merge|deploy|release|publish|send|email|post)\b|上线|发布|合并|推送|发送|发邮件|部署|提交|删除|清理空间/i;
const SKIP = /^(Base directory for this skill|Another Claude session|Task \(from the session|Caveat:|<)/;
const cases = [];
for (const file of files) {
  const prompts = []; const cats = {}; let cwd = null; let first = null, last = null, finalText = ""; let artifacts = [];
  for (const line of fs.readFileSync(file, "utf8").split("\n")) {
    let r; try { r = JSON.parse(line); } catch { continue; }
    if (r.isSidechain) continue;
    cwd ??= r.cwd; const ts = Date.parse(r.timestamp); if (ts) { first ??= ts; last = ts; }
    const c = r.message?.content;
    if (r.type === "user") { const texts = typeof c === "string" ? [c] : Array.isArray(c) ? c.filter((p) => p.type === "text").map((p) => p.text) : []; for (const t of texts) if (!SKIP.test(t) && !t.startsWith("[Request interrupted")) prompts.push({ text: t, at: ts }); }
    if (r.type === "assistant" && Array.isArray(c)) for (const p of c) {
      if (p.type === "text" && p.text.trim()) finalText = p.text;
      if (p.type === "tool_use") { const name = p.name.startsWith("mcp__") ? p.name.split("__").slice(1).join(":") : p.name; const k = CATEGORY(name); if (k) cats[k] = (cats[k] ?? 0) + 1; if (/Write|Artifact|SendUserFile/.test(p.name)) artifacts.push(p.input?.file_path ?? p.input?.files?.[0] ?? p.input?.path ?? null); }
    }
  }
  if (!prompts.length) continue;
  const p0 = prompts[0];
  const firstTurnEnd = prompts[1]?.at ?? last;
  cases.push({ id: path.basename(file, ".jsonl"), harness: "claude_code", file, cwd, prompt: p0.text, followups: prompts.slice(1, 3).map((p) => p.text), turns: prompts.length, categories: cats, artifacts: artifacts.filter(Boolean).slice(0, 5), claudeFirstTurnSeconds: p0.at && firstTurnEnd ? Math.round((firstTurnEnd - p0.at) / 1000) : null, finalText: finalText.slice(0, 600), outward: OUTWARD.test(p0.text) });
}
const pick = []; const want = ["edit", "shell", "read", "web", "browser", "subagent", "artifact", "skill", "plan", "ask", "computer"];
for (const k of want) {
  const candidates = cases.filter((c) => !c.outward && c.categories[k] && c.prompt.length < 1500 && c.prompt.length > 12 && !c.prompt.startsWith("[Image") && !pick.includes(c)).sort((a, b) => (b.categories[k] - a.categories[k]) || (a.turns - b.turns));
  for (const c of candidates.slice(0, 6)) { c.capability = k; pick.push(c); }
}
fs.writeFileSync(process.env.OUT ?? "cases.json", JSON.stringify(pick, null, 1));
console.log(cases.length, "traces;", pick.length, "picked");
for (const c of pick) console.log(c.capability.padEnd(9), c.id.slice(0, 8), String(c.claudeFirstTurnSeconds).padStart(6) + "s", JSON.stringify(c.categories), "|", c.prompt.replace(/\s+/g, " ").slice(0, 70));

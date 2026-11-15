// Gemini CLI and Qwen Code name a project's folder under <config>/tmp by sha256(project root) (older) or by a short
// name with a .project_root file and a projects.json map (newer). Turn either back into the real folder, so the
// session's workspace, instruction files and touched files can be read. Never return the hash itself.

import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";

const sha = (s) => createHash("sha256").update(s).digest("hex");
const dirs = (d) => { try { return fs.readdirSync(d, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith(".")).map((e) => path.join(d, e.name)); } catch { return []; } };

/** sha256(folder) → folder over the places a project plausibly lives; `extra` adds known folders. Matches a hash prefix too. */
export function folderByHash(home, extra = []) {
  const candidates = new Set([home, ...extra]);
  for (const a of dirs(home)) { candidates.add(a); for (const b of dirs(a)) candidates.add(b); }
  for (const w of [path.join(home, ".agents", "worktrees"), path.join(home, ".claude", "worktrees")]) for (const d of dirs(w)) candidates.add(d);
  for (const repo of dirs(home)) for (const d of dirs(path.join(repo, ".claude", "worktrees"))) candidates.add(d);
  const full = [...candidates].map((c) => [sha(c), c]);
  return (h) => (h && /^[a-f0-9]{16,64}$/.test(h) ? full.find(([x]) => x.startsWith(h))?.[1] ?? "" : "");
}

export function projectRootResolver(configDir, home) {
  let byName = {};
  try { const p = JSON.parse(fs.readFileSync(path.join(configDir, "projects.json"), "utf8")).projects ?? {}; byName = Object.fromEntries(Object.entries(p).map(([root, name]) => [name, root])); } catch {}
  let byHash = null;
  const lookup = (h) => (byHash ??= folderByHash(home, Object.values(byName)))(h);
  return (projectDir, projectHash, messages = []) => {
    try { const r = fs.readFileSync(path.join(configDir, "tmp", projectDir, ".project_root"), "utf8").trim(); if (r) return r; } catch {}
    if (byName[projectDir]) return byName[projectDir];
    const h = /^[a-f0-9]{64}$/.test(projectHash || "") ? projectHash : /^[a-f0-9]{64}$/.test(projectDir) ? projectDir : "";
    const found = lookup(h);
    if (found) return found;
    // Last resort: the deepest folder every absolute file path in the session shares.
    const abs = messages.flatMap((m) => m.tool_calls ?? []).flatMap((c) => Object.values(c.input ?? {})).filter((v) => typeof v === "string" && v.startsWith("/") && v.length < 500);
    if (!abs.length) return "";
    let prefix = path.dirname(abs[0]);
    for (const p of abs) while (prefix !== "/" && !p.startsWith(prefix + "/")) prefix = path.dirname(prefix);
    return prefix === "/" || prefix === home ? "" : prefix;
  };
}

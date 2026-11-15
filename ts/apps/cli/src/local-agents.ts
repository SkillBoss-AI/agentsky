import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export type LocalAgentId = "claude_code" | "codex" | "cursor" | "grok";

/** One agent a person may have installed on this machine, and where it keeps
 *  what setup reads or writes. */
export type LocalAgent = {
  id: LocalAgentId;
  name: string;
  /** The agent's configuration directory; its presence is what "installed" means. */
  root: string;
  /** Where the agent loads a person's own skills from. */
  skillsDir: string;
};

/** Every agent setup knows about, whether or not it is installed. */
export function localAgents(env: NodeJS.ProcessEnv = process.env, home: string = homedir()): LocalAgent[] {
  const claude = env.CLAUDE_CONFIG_DIR || join(home, ".claude");
  const codex = env.CODEX_HOME || join(home, ".codex");
  const cursor = join(home, ".cursor");
  const grok = env.GROK_HOME || join(home, ".grok");
  return [
    { id: "claude_code", name: "Claude Code", root: claude, skillsDir: join(claude, "skills") },
    { id: "codex", name: "Codex", root: codex, skillsDir: join(codex, "skills") },
    { id: "cursor", name: "Cursor", root: cursor, skillsDir: join(cursor, "skills") },
    { id: "grok", name: "Grok", root: grok, skillsDir: join(grok, "skills") },
  ];
}

/** The agents installed on this machine. Only checks that each configuration
 *  directory exists; nothing inside one is read. */
export function detectLocalAgents(env: NodeJS.ProcessEnv = process.env, home: string = homedir()): LocalAgent[] {
  return localAgents(env, home).filter((agent) => existsSync(agent.root));
}

/** The agents named by `ids`, or every installed one when none is named. */
export function selectLocalAgents(ids: string[] | undefined, env: NodeJS.ProcessEnv = process.env, home: string = homedir()): LocalAgent[] {
  if (!ids?.length) return detectLocalAgents(env, home);
  const known = localAgents(env, home);
  return ids.map((id) => {
    const agent = known.find((candidate) => candidate.id === id);
    if (!agent) throw new Error(`unknown agent ${id} — expected ${known.map((candidate) => candidate.id).join(" | ")}`);
    return agent;
  });
}

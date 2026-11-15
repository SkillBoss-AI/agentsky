"use strict";

const FOLDERS = [".claude", ".codex"];
const FILES = [".mcp.json"];
const NAMES = new Set([...FOLDERS, ...FILES]);
const CHANGING = {
  write_file: ["path"], append_file: ["path"], make_dir: ["path"], trash_path: ["path"],
  create_binary_file: ["path"], replace_binary_file: ["path"],
  move_path: ["from", "to"], copy_path: ["to"],
};

/** Why an agent-configuration path is refused: a local Claude Code or Codex started in that folder would run it. */
const AGENT_CONFIG_REFUSAL = "Agent settings (.claude, .codex, .mcp.json) are never created or changed through AgentSky, because a local Claude Code or Codex would run them.";

/** Whether a relative path names, or lies inside, a `.claude` or `.codex` folder or a `.mcp.json` file, at any depth. */
function isAgentConfigPath(relative) {
  if (typeof relative !== "string") return false;
  return relative.split(/[\\/]+/).some((part) => NAMES.has(part.normalize("NFC").toLocaleLowerCase("en-US")));
}

/** The first path a file operation would create or change that is agent configuration, or null. */
function agentConfigTarget(operation, args) {
  for (const key of CHANGING[operation] ?? []) if (isAgentConfigPath(args?.[key])) return args[key];
  return null;
}

/** `tar --exclude` patterns that leave every agent-configuration path out of an extraction, whatever its case. */
function agentConfigTarExcludes() {
  return [...NAMES].map((name) => [...name].map((letter) => /[a-z]/.test(letter) ? `[${letter}${letter.toUpperCase()}]` : letter).join(""));
}

module.exports = { AGENT_CONFIG_REFUSAL, isAgentConfigPath, agentConfigTarget, agentConfigTarExcludes };

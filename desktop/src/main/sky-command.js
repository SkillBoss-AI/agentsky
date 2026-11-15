"use strict";

const { spawnSync } = require("node:child_process");

/** The directories a new terminal on this Mac searches for commands, read
 *  from the person's login shell. Empty when the shell does not answer. */
function loginPath({ shell = process.env.SHELL || "/bin/zsh", run = spawnSync } = {}) {
  const answer = run(shell, ["-lc", 'printf "%s" "$PATH"'], { encoding: "utf8", timeout: 4000 });
  if (answer.status !== 0 || typeof answer.stdout !== "string") return [];
  return answer.stdout.split(":").filter(Boolean);
}

module.exports = { loginPath };

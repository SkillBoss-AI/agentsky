import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { configPath } from "./config.js";

/** The environment variable that carries this computer's AgentSky API token
 *  in every new shell, the one the site's `curl` examples read. */
export const TOKEN_ENV = "AGENTSKY_API_KEY";

const HOOK_MARK = "# AgentSky API token, kept current by sky";

/** The files sky keeps the token in for shells to load: one for sh-like
 *  shells and one for fish, beside the CLI's own configuration. */
export function shellEnvFiles(): { sh: string; fish: string } {
  const dir = dirname(configPath());
  return { sh: join(dir, "env.sh"), fish: join(dir, "env.fish") };
}

function quoted(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

/** The startup files that load {@link shellEnvFiles}: `.zshenv` (under
 *  `ZDOTDIR`) for zsh, which every zsh reads, interactive or not, `.bashrc`
 *  and an existing `.bash_profile` for bash, and a `conf.d` file for fish.
 *  Only the shells this person uses or has set up are included. */
export function shellStartupFiles(env: NodeJS.ProcessEnv = process.env, home: string = homedir(), platform: NodeJS.Platform = process.platform): { path: string; kind: "sh" | "fish" }[] {
  const shell = basename(env.SHELL ?? "");
  const files: { path: string; kind: "sh" | "fish" }[] = [];
  const zshenv = join(env.ZDOTDIR || home, ".zshenv");
  if (shell === "zsh" || platform === "darwin" || existsSync(zshenv)) files.push({ path: zshenv, kind: "sh" });
  const bashrc = join(home, ".bashrc");
  if (shell === "bash" || existsSync(bashrc)) files.push({ path: bashrc, kind: "sh" });
  const bashProfile = join(home, ".bash_profile");
  if (existsSync(bashProfile)) files.push({ path: bashProfile, kind: "sh" });
  const fish = join(env.XDG_CONFIG_HOME || join(home, ".config"), "fish");
  if (shell === "fish" || existsSync(fish)) files.push({ path: join(fish, "conf.d", "agentsky.fish"), kind: "fish" });
  return files;
}

export type ShellEnvResult = {
  outcome: "written" | "cleared" | "planned" | "failed";
  /** The token files, then each startup file that was given the line that loads one. */
  files: string[];
  detail?: string;
};

/** Put `token` in {@link TOKEN_ENV} for every new shell on this machine, or
 *  unset it when there is none (after a logout). The token lives only in
 *  sky's own files (mode 600); each startup file gets one marked line that
 *  loads them, added once, so a later login or logout only rewrites sky's
 *  files and never edits the startup files again. */
export function writeShellEnv(token: string | undefined, opts: { dryRun?: boolean; env?: NodeJS.ProcessEnv; home?: string; platform?: NodeJS.Platform } = {}): ShellEnvResult {
  const { sh, fish } = shellEnvFiles();
  const startup = shellStartupFiles(opts.env, opts.home, opts.platform);
  if (opts.dryRun) return { outcome: "planned", files: [sh, fish, ...startup.map((file) => file.path)] };
  const header = "# Written by sky. `sky auth login` and `sky auth logout` rewrite this file.\n";
  const hooked: string[] = [];
  try {
    mkdirSync(dirname(sh), { recursive: true });
    writeFileSync(sh, `${header}${token ? `export ${TOKEN_ENV}=${quoted(token)}` : `unset ${TOKEN_ENV}`}\n`, { mode: 0o600 });
    writeFileSync(fish, `${header}${token ? `set -gx ${TOKEN_ENV} ${quoted(token)}` : `set -e ${TOKEN_ENV}`}\n`, { mode: 0o600 });
    for (const file of startup) {
      const existing = existsSync(file.path) ? readFileSync(file.path, "utf8") : "";
      if (existing.includes(HOOK_MARK)) continue;
      const line = file.kind === "fish"
        ? `${HOOK_MARK}\ntest -f ${quoted(fish)}; and source ${quoted(fish)}\n`
        : `${HOOK_MARK}\n[ -f ${quoted(sh)} ] && . ${quoted(sh)}\n`;
      mkdirSync(dirname(file.path), { recursive: true });
      appendFileSync(file.path, `${existing && !existing.endsWith("\n") ? "\n" : ""}${line}`);
      hooked.push(file.path);
    }
  } catch (err) {
    return { outcome: "failed", files: [sh, fish, ...hooked], detail: String(err) };
  }
  return { outcome: token ? "written" : "cleared", files: [sh, fish, ...hooked] };
}

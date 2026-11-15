// Identities a local session's raw records name, so its task can connect to the
// same pull request or mail thread recorded elsewhere. Only ids are kept.
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { dirname } from "node:path";

export type TraceObject = { type: "pr" | "gmail_message"; id: string; role: "authored" | "referenced" };

const PULL_URL = /github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/pull\/([1-9][0-9]{0,8})/g;
const GMAIL_ID = /(?:message_?id|thread_?id)\\*"?\s*[:=]\s*\\*"?([0-9a-f]{16})\b/gi;
const GMAIL_PATH = /(?:\/messages\/|\/threads\/|mail\.google\.com\/[^\s"\\]*[#/])([0-9a-f]{16})\b/g;
const OPENS_PULL = /"(?:command|cmd|input|arguments)\\*"\s*:.*\bgh\s+pr\s+create\b/;
/** `gh pr create` prints its URL in the tool result, which follows within a few records. */
const RESULT_WINDOW = 8;
const MAX_PULLS = 80;
const MAX_GMAIL = 100;

/** Collects what one session's raw JSONL lines name. A pull request is authored when its URL is the first one after the session's own `gh pr create`. */
export class TraceReferences {
  private pulls = new Map<string, TraceObject["role"]>();
  private gmail = new Set<string>();
  private opening = 0;

  scan(line: string): void {
    const awaiting = this.opening > 0;
    if (awaiting) this.opening--;
    let credited = false;
    for (const match of line.matchAll(PULL_URL)) {
      const id = `${match[1]}/${match[2]}#${match[3]}`.toLowerCase();
      if (id.startsWith("owner/repo#")) continue;
      if (awaiting && !credited) { this.pulls.set(id, "authored"); credited = true; this.opening = 0; }
      else if (!this.pulls.has(id)) this.pulls.set(id, "referenced");
    }
    if (OPENS_PULL.test(line)) this.opening = RESULT_WINDOW;
    if (/gmail|mail\.google\.com/i.test(line)) {
      for (const match of line.matchAll(GMAIL_ID)) this.gmail.add(match[1]!.toLowerCase());
      for (const match of line.matchAll(GMAIL_PATH)) this.gmail.add(match[1]!.toLowerCase());
    }
  }

  objects(): TraceObject[] {
    const pulls = [...this.pulls].sort((a, b) => Number(b[1] === "authored") - Number(a[1] === "authored")).slice(0, MAX_PULLS);
    return [
      ...pulls.map(([id, role]): TraceObject => ({ type: "pr", id, role })),
      ...[...this.gmail].slice(0, MAX_GMAIL).map((id): TraceObject => ({ type: "gmail_message", id, role: "referenced" })),
    ];
  }
}

const remotes = new Map<string, string | undefined>();

/** The `origin` of the repository holding `cwd`; a removed worktree folder resolves through the nearest folder that still exists. */
export function gitRemoteAt(cwd: string | undefined): string | undefined {
  if (!cwd) return undefined;
  if (remotes.has(cwd)) return remotes.get(cwd);
  let remote: string | undefined;
  const home = homedir();
  for (let folder = cwd; folder !== home && folder !== dirname(folder); folder = dirname(folder)) {
    if (!existsSync(folder)) continue;
    try { remote = execFileSync("git", ["-C", folder, "remote", "get-url", "origin"], { encoding: "utf8", timeout: 3000, stdio: ["ignore", "pipe", "ignore"] }).trim() || undefined; }
    catch { remote = undefined; }
    break;
  }
  remotes.set(cwd, remote);
  return remote;
}

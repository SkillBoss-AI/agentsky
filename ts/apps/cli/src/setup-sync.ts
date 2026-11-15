// What a background config sync remembers between runs, per account, so a run
// with nothing new makes no network call and an edit made in the workspace is
// never replaced by an older copy from this machine.

import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { configPath } from "./config.js";
import type { LocalSkill } from "./setup-local.js";

/** `local` is what this machine last handled; `fingerprint` and `sent` name the copy the workspace last accepted from it. */
export type SyncState = {
  skills: Record<string, { local: string; fingerprint?: string }>;
  instructions?: { local: string; sent?: string };
};

/** The hash of one text, the same one the workspace reports for its instructions. */
export function textDigest(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

/** The hash of a skill folder's paths and bytes. */
export function skillDigest(skill: LocalSkill): string {
  const hash = createHash("sha256");
  for (const file of [...skill.files].sort((a, b) => a.path.localeCompare(b.path))) {
    hash.update(file.path).update("\0").update(file.bytes).update("\0");
  }
  return hash.digest("hex");
}

/** What changed on this machine since the last sync. Removing something locally removes nothing from the workspace. */
export function pendingChanges(state: SyncState, skills: LocalSkill[], instructions: string): { skills: LocalSkill[]; instructions: string | null } {
  return {
    skills: skills.filter((skill) => state.skills[skill.name]?.local !== skillDigest(skill)),
    instructions: instructions.trim() && state.instructions?.local !== textDigest(instructions) ? instructions : null,
  };
}

function statePath(account: string): string {
  return join(dirname(configPath()), `setup-sync-${textDigest(account).slice(0, 16)}.json`);
}

/** The state of one account's earlier syncs on this machine; empty when there were none. */
export function loadSyncState(account: string): SyncState {
  try {
    const saved = JSON.parse(readFileSync(statePath(account), "utf8")) as Partial<SyncState>;
    return { skills: saved.skills ?? {}, ...(saved.instructions ? { instructions: saved.instructions } : {}) };
  } catch {
    return { skills: {} };
  }
}

/** Saves one account's sync state, readable only by this user. */
export function saveSyncState(account: string, state: SyncState): void {
  mkdirSync(dirname(statePath(account)), { recursive: true });
  writeFileSync(statePath(account), `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
}

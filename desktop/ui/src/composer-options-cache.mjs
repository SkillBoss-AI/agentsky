// The agents New chat last offered, kept per account and workspace so a launch or a new window shows them at once
// while the app asks the server again, instead of "Loading agents…" for the whole round trip.

export const COMPOSER_OPTIONS_KEY = "agentsky:composer-options";

const usable = (agents) => Array.isArray(agents) && agents.length > 0
  && agents.every((agent) => agent && typeof agent.agentType === "string" && Array.isArray(agent.models));

/** The agents last offered to this account and workspace, or null when none are kept or they are unreadable. */
export function readComposerOptions(storage, email, workspace = "") {
  if (!storage || !email || typeof workspace !== "string") return null;
  try {
    const saved = JSON.parse(storage.getItem(COMPOSER_OPTIONS_KEY) ?? "null");
    return saved?.email === email && saved.workspace === workspace && usable(saved.agents) ? saved.agents : null;
  } catch {
    return null;
  }
}

/** Keeps the agents just offered this account and workspace, replacing the previous snapshot. */
export function writeComposerOptions(storage, email, agents, workspace = "") {
  if (!storage || !email || typeof workspace !== "string" || !usable(agents)) return;
  try { storage.setItem(COMPOSER_OPTIONS_KEY, JSON.stringify({ email, workspace, agents })); } catch {}
}

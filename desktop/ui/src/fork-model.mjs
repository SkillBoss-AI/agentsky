const PREVIEW_TURNS = 4;

/** The last messages a fork carries, as the web's fork shows them before the new chat opens: the conversation up to `messageId` (or all of it), people's and agents' words only. */
export function carriedTurns(items, messageId = null, count = PREVIEW_TURNS) {
  const end = messageId ? items.findIndex((item) => item.kind === "agent" && item.messageId === messageId) : items.length - 1;
  const carried = items.slice(0, end < 0 ? items.length : end + 1).filter((item) => (item.kind === "user" || item.kind === "agent") && (item.summary ?? item.text)?.trim());
  return carried.slice(-count).map((item) => ({ key: item.key, who: item.kind, text: (item.summary ?? item.text).trim() }));
}

/** What the sheet's choices fork onto: a saved agent by its id and model, else the engine, model and thinking level. */
export function forkTarget(agent, llm, effort) {
  if (agent?.agentId) return { agentId: agent.agentId, llm };
  return { agentType: agent?.agentType ?? "", llm, ...(effort ? { reasoningEffort: effort } : {}) };
}

import { isLocalHarness } from "../../src/shared/local-run.cjs";

/** Whether a cloud chat can continue on this Mac: one known Claude Code or Codex session, that agent installed here (`detected`, the Mac's agent check). */
export function macCanContinue(chat, detected) {
  return Boolean(chat?.sessionId) && !chat.local && !chat.readOnly && (chat.agentCount ?? 1) <= 1
    && isLocalHarness(chat.agentType) && detected?.[chat.agentType]?.installed === true;
}

const HANDOFF_TURNS = 12;
const HANDOFF_TURN_CHARS = 2000;

/**
 * The first message of a chat that takes over another on this Mac with a different agent: where it came from, its
 * last turns (people's and agents' words only, each cut to a readable length) and the ask to carry on. The new agent
 * works in the same folder, so files need no copying.
 */
export function handoffText({ from, to, items }) {
  const turns = carriedTurns(items, null, HANDOFF_TURNS).map((turn) => {
    const text = turn.text.length > HANDOFF_TURN_CHARS ? `${turn.text.slice(0, HANDOFF_TURN_CHARS)}…` : turn.text;
    return `${turn.who === "user" ? "Me" : from}: ${text}`;
  });
  return [
    `This conversation was running in ${from} on this Mac; ${to} takes it over in the same folder.`,
    ...(turns.length ? ["", "Where it stands:", "", ...turns] : []),
    "",
    "Keep going from here.",
  ].join("\n");
}

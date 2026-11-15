/**
 * Where one message to a chat goes: the single decision every entry shares (the web composer, a phone, a chat app,
 * the public API, sky, MCP and Mac remote control). Pure: each caller gathers the facts and acts on the answer, so
 * the same facts always produce the same decision. It never looks at which entry sent the message, only at whether
 * that entry can ask anyone (owner decision D8, 2026-11-08):
 *
 * - The chat's owner sends to their Mac when the Mac can take it.
 * - A guest or a teammate never enters a Mac.
 * - When the Mac cannot take the message, or the message carries files, a person who can be asked is told why and
 *   asked; only their yes, or a routine's preset policy, moves the chat to the cloud. An entry that cannot ask
 *   anyone is refused with the reason, so no message is ever moved silently.
 */

/** Where a turn can run. */
export type RouteExecutor = "cloud" | "mac";

/** Why a message is not delivered to where it was headed: `not_owner`, `guest`, `has_files`, `empty`, `moved`,
 *  `imported`, or what the Mac itself answered (`no_mac_online`, `running`, `mac_did_not_answer`, ...). */
export type RouteReason = string;

/** Whether the Mac could take a message right now. A Mac is only known to refuse once it was offered the message. */
export type MacAvailability = { available: true } | { available: false; reason: RouteReason };

/** What the session says. `executor` reads the session's marks (`sessionExecutor` in ast-db). */
export type RouteInputSession = {
  executor: RouteExecutor | "moved" | "imported";
  mac: MacAvailability;
  /** Whether the cloud can carry this Mac chat on (`mirrorContinuesInCloud`). */
  continuable: boolean;
};

export type RouteInputContent = { hasText: boolean; hasFiles: boolean };

/**
 * Who sent it. `owner` is the chat's owner, including their routine; `teammate` anyone else signed in, including a
 * workspace key; `guest` a shared link's visitor. `continueInCloud` is the answer the decision needs: the person said
 * yes to the question, or the sender is a routine whose preset policy allows the move.
 */
export type RouteInputSender = { kind: "owner" | "teammate" | "guest"; continueInCloud?: boolean };

/** The one thing about an entry that matters: whether it can ask anyone. */
export type RouteInputEntry = { canAsk: boolean };

export const ENTRY_CAN_ASK: RouteInputEntry = { canAsk: true };
export const ENTRY_CANNOT_ASK: RouteInputEntry = { canAsk: false };

/** The answer `routeInput` gives: run it, move the chat, ask a person, or say no. */
export type RouteDecision =
  | { kind: "delivered"; executor: RouteExecutor }
  | { kind: "moved"; from: "mac"; to: "cloud"; reason: RouteReason }
  | { kind: "waiting"; reason: RouteReason }
  | { kind: "refused"; reason: RouteReason };

const refused = (reason: RouteReason): RouteDecision => ({ kind: "refused", reason });

/** Why a Mac chat's message does not run on the Mac, or null when it does. */
function macBlock(session: RouteInputSession, input: RouteInputContent, sender: RouteInputSender): RouteReason | null {
  if (sender.kind !== "owner") return "not_owner";
  if (input.hasFiles) return "has_files";
  if (!input.hasText) return "empty";
  return session.mac.available ? null : session.mac.reason;
}

/** The one decision about a message. `entry` is consulted only when the chat has to ask. */
export function routeInput(session: RouteInputSession, input: RouteInputContent, sender: RouteInputSender, entry: RouteInputEntry): RouteDecision {
  if (session.executor === "cloud") return { kind: "delivered", executor: "cloud" };
  if (session.executor !== "mac") return refused(session.executor);
  if (sender.kind === "guest") return refused("guest");
  const reason = macBlock(session, input, sender);
  if (reason === null) return { kind: "delivered", executor: "mac" };
  if (!session.continuable) return refused(reason);
  if (sender.continueInCloud) return { kind: "moved", from: "mac", to: "cloud", reason };
  return entry.canAsk ? { kind: "waiting", reason } : refused(reason);
}

const CONTINUABLE_HARNESSES = new Set(["claude_code", "codex"]);

/** Whether a chat synced from a Mac can go on in the cloud: one the Mac app runs (not an imported transcript), with
 *  an agent the cloud can carry on. */
export function mirrorContinuesInCloud(mirror: { harness: string; origin: string }): boolean {
  return mirror.origin !== "import" && CONTINUABLE_HARNESSES.has(mirror.harness);
}

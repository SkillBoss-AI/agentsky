// Driving a session's running sandbox browser over the CLI: one DevTools command on its page
// (POST /sessions/{id}/browser/commands), the operation `sky session browser command` and `screenshot` run.
import { api } from "./api.js";

export type BrowserCommandAnswer = { command_id: string; result: Record<string, unknown> };

/** One DevTools command on the session's running browser page; a command id makes a retry run it at most once. */
export async function browserCommand(sessionId: string, method: string, params: unknown = {}, commandId?: string): Promise<BrowserCommandAnswer> {
  return api<BrowserCommandAnswer>("POST", `/sessions/${encodeURIComponent(sessionId)}/browser/commands`, { method, params, ...(commandId ? { command_id: commandId } : {}) });
}

export type TakeOverAnswer = { held: boolean; asked: boolean; request_id: string | null; site: string | null };

/** Take over the session's cloud browser: the agent's turn is interrupted and the browser opens live for you. */
export async function takeOver(sessionId: string, reason?: string): Promise<TakeOverAnswer> {
  return api<TakeOverAnswer>("POST", `/sessions/${encodeURIComponent(sessionId)}/browser/take-over`, reason ? { reason } : {});
}

/** Hand the session's cloud browser back; the agent is told in the chat and carries on. */
export async function handBack(sessionId: string): Promise<{ finished: boolean; told: boolean }> {
  return api<{ finished: boolean; told: boolean }>("POST", `/sessions/${encodeURIComponent(sessionId)}/browser/hand-back`, {});
}

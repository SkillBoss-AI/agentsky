import { api } from "./api.js";

export type HistoryEvent = {
  type: string;
  text?: string;
  stop_reason?: { type?: string };
  error?: { message?: string; type?: string; retry_status?: string };
};

/** What an agent has said since the last message it was sent. */
export type TurnReading = {
  finished: boolean;
  messages: string[];
  errors: string[];
};

/** What starts a turn: a message sent to the agent, a goal being set, or a goal iteration the goal loop submits. */
const TURN_STARTS = new Set(["user.message", "goal.defined", "goal.iteration"]);

const TURN_TYPES = [...TURN_STARTS, "agent.message", "session.status_idle", "session.status_terminated", "session.error"];

/** Read the latest turn out of a session's history: the agent's messages after
 *  the last message sent to it (or the goal set on it), and whether the agent
 *  has stopped working. An idle mark that is waiting on an action does not end
 *  the turn, and an error that is being retried is not reported. */
export function latestTurn(events: HistoryEvent[]): TurnReading {
  let start = 0;
  for (let index = events.length - 1; index >= 0; index -= 1) {
    if (TURN_STARTS.has(events[index]!.type)) {
      start = index + 1;
      break;
    }
  }
  const reading: TurnReading = { finished: false, messages: [], errors: [] };
  for (const event of events.slice(start)) {
    if (event.type === "agent.message" && event.text?.trim()) reading.messages.push(event.text);
    else if (event.type === "session.error" && event.error?.retry_status !== "retrying") {
      reading.errors.push(event.error?.message ?? event.error?.type ?? "unknown error");
    } else if (event.type === "session.status_terminated") reading.finished = true;
    else if (event.type === "session.status_idle" && event.stop_reason?.type !== "requires_action") reading.finished = true;
  }
  return reading;
}

async function history(sessionId: string): Promise<HistoryEvent[]> {
  const events: HistoryEvent[] = [];
  let cursor: string | null = null;
  for (;;) {
    const query = new URLSearchParams({ limit: "500" });
    for (const type of TURN_TYPES) query.append("types[]", type);
    if (cursor) query.set("cursor", cursor);
    const page: { events: HistoryEvent[]; cursor: string | null; hasMore: boolean } = await api(
      "GET",
      `/sessions/${encodeURIComponent(sessionId)}/events?${query}`,
    );
    events.push(...page.events);
    if (!page.hasMore || !page.cursor) return events;
    cursor = page.cursor;
  }
}

/** Read a session's latest turn, optionally waiting for the agent to finish.
 *  A wait that runs out returns what there is with `finished` false. */
export async function readTurn(
  sessionId: string,
  opts: { wait?: boolean; timeoutSeconds?: number; intervalMs?: number } = {},
): Promise<TurnReading> {
  const deadline = Date.now() + (opts.timeoutSeconds ?? 600) * 1000;
  for (;;) {
    const reading = latestTurn(await history(sessionId));
    if (reading.finished || !opts.wait || Date.now() >= deadline) return reading;
    await new Promise((resolve) => setTimeout(resolve, opts.intervalMs ?? 3000));
  }
}

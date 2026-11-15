/** Where a chat stands for the person reading it, strongest first. Every list of chats shows one of these and no other. */
export const CHAT_STATES = ["needs_you", "failed", "running", "done", "idle"] as const;
export type ChatState = (typeof CHAT_STATES)[number];

/** The platform's attention for a chat: what its sessions ask of the person, before a failure is told apart. */
export type ChatAttention = "needs_you" | "working" | "done" | "idle";

/** Where a chat runs: the cloud, or an agent on one of the person's Macs. */
export type ChatOrigin = "cloud" | "mac";

/**
 * A chat's state from its attention and whether that attention comes from a run that failed.
 *
 * @param attention The chat's attention, or null when it could not be read.
 * @param failed True when the only thing asking for the person is a run that ran out of retries.
 * @returns The state, or null when the attention is unknown: a list must not claim a state it did not read.
 */
export function chatState(attention: ChatAttention | null | undefined, failed = false): ChatState | null {
  if (!attention) return null;
  if (attention === "needs_you") return failed ? "failed" : "needs_you";
  return attention === "working" ? "running" : attention;
}

/** The rank of a state in the status order: lower comes first. An unknown state goes last. */
export function chatStateRank(state: ChatState | null | undefined): number {
  const rank = state ? CHAT_STATES.indexOf(state) : -1;
  return rank === -1 ? CHAT_STATES.length : rank;
}

const time = (value: string | number | Date | null | undefined) =>
  value instanceof Date ? value.getTime() : typeof value === "number" ? value : Date.parse(value ?? "") || 0;

/**
 * The status order: Needs you, Failed, Running, Done, then the rest; inside a state the most recently updated first.
 *
 * @param rows The chats, in any order. Not changed.
 * @param read Reads a row's state and when it last changed.
 * @returns A new array in status order.
 */
export function inChatStatusOrder<T>(rows: readonly T[], read: (row: T) => { state: ChatState | null | undefined; updatedAt: string | number | Date | null | undefined }): T[] {
  return rows
    .map((row, index) => ({ row, index, ...read(row) }))
    .sort((a, b) => chatStateRank(a.state) - chatStateRank(b.state) || time(b.updatedAt) - time(a.updatedAt) || a.index - b.index)
    .map(({ row }) => row);
}

/** The headings a page of chats lists them under, in this order: what waits on the person, then the day each last changed. */
export const CHAT_GROUPS = [
  { id: "needs_you", label: "Needs you" },
  { id: "today", label: "Today" },
  { id: "yesterday", label: "Yesterday" },
  { id: "earlier", label: "Earlier" },
] as const;
export type ChatGroupId = (typeof CHAT_GROUPS)[number]["id"];

/**
 * A page of chats under its headings (the Chats page on the web and the Mac): a chat waiting on the person under Needs
 * you, every other one under the reader's local day it last changed. A failed run is not waiting on anyone; it sits
 * under its day with its Failed line. Order inside a heading is kept, and an empty heading is left out.
 *
 * @param rows The chats, usually in status order. Not changed.
 * @param read Reads a row's state and when it last changed.
 * @param now The moment "today" is read from.
 */
export function chatGroups<T>(
  rows: readonly T[],
  read: (row: T) => { state: ChatState | null | undefined; updatedAt: string | number | Date | null | undefined },
  now: number = Date.now(),
): { id: ChatGroupId; label: string; rows: T[] }[] {
  const midnight = new Date(now);
  midnight.setHours(0, 0, 0, 0);
  const today = midnight.getTime();
  midnight.setDate(midnight.getDate() - 1);
  const yesterday = midnight.getTime();
  const groupOf = (row: T): ChatGroupId => {
    const { state, updatedAt } = read(row);
    if (state === "needs_you") return "needs_you";
    const at = time(updatedAt);
    return at >= today ? "today" : at >= yesterday ? "yesterday" : "earlier";
  };
  return CHAT_GROUPS.map(({ id, label }) => ({ id, label, rows: rows.filter((row) => groupOf(row) === id) })).filter((group) => group.rows.length > 0);
}

/**
 * Splits a rail's chats into the Needs you list and the Chats list: a chat waiting on the person appears once, under
 * Needs you. Order inside each list is kept.
 *
 * @param rows The chats. Not changed.
 * @param needsYou Whether a row is waiting on the person.
 */
export function splitNeedsYou<T>(rows: readonly T[], needsYou: (row: T) => boolean): { needsYou: T[]; chats: T[] } {
  return { needsYou: rows.filter(needsYou), chats: rows.filter((row) => !needsYou(row)) };
}

/** The one mark at the end of a row in a list of chats, or none. */
export type RowMark = "running" | null;

/**
 * The one mark rule for rows in a list of chats, on the web and the Mac: the neutral spinner while a chat runs, and
 * nothing else. No colour says that a chat waits on the person or failed: it is listed under Needs you, and its second
 * line says what is needed or that it stopped. A finished result is its title in the primary ink ({@link rowHasNews}).
 *
 * @param state The row's state; the Mac's attention word `working` is read as `running`.
 */
export function rowMark(state: ChatState | "working" | null | undefined): RowMark {
  return state === "running" || state === "working" ? "running" : null;
}

/** Whether a row's title is in the primary ink: something in it the person has not seen. Every other row is in the secondary ink. */
export function rowHasNews(state: ChatState | "working" | null | undefined): boolean {
  return state === "done" || state === "needs_you" || state === "failed";
}

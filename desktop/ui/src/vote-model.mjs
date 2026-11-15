import { LANGUAGE, t } from "./i18n.mjs";
import { formatList } from "./web-list-format.mjs";
/** The reasons a voter can give for a pick and the ways a passed-over agent can fail, as the web's vote bar offers them. */
export const VOTE_REASONS = ["Correctness", "Speed", "Code quality", "Docs"];
export const FAILURE_TAGS = ["Misread the task", "Tool errors", "Lost context", "Didn't recover", "Stopped early"];
export const COMMENT_MAX = 280;

/** A comment's length as its limit counts it: code points once whitespace is collapsed. */
export const commentLength = (text) => [...String(text ?? "").replace(/\s+/g, " ").trim()].length;

/** "Agent B", "Agent B and Agent C", "Agent A, Agent B, and Agent C", in the page's language. */
export const listNames = (names) => formatList(names, LANGUAGE);

/** A seat's short form on a ranking chip: "Agent B" becomes "B", a named seat keeps its name. */
export const chipLabel = (label) => /^Agent ([A-Z])$/.exec(label)?.[1] ?? label;

/** Each seat's state while the vote waits: `asking` outranks `working`, and a seat with no turn yet has not started. */
export function seatState(seat) {
  if (seat.asking) return "asking";
  if (seat.working) return "working";
  return seat.ran ? "done" : "idle";
}

export const SEAT_STATUS = { working: "running", idle: "not started", asking: "needs your reply", done: "done" };

/** What the locked bar says it waits on, as the web words it; null once nothing is outstanding. */
export function waitingLine(seats, ended = false) {
  if (ended) return t("This match ended before every seat produced a result, so there is nothing to vote on.");
  const states = seats.map((seat) => ({ seat, state: seatState(seat) })).filter(({ state }) => state !== "done");
  if (states.length === 0) return t("Finishing up…");
  const names = (state) => listNames(states.filter((entry) => entry.state === state).map((entry) => entry.seat.label));
  return t("Waiting on {names}", { names: formatList([
    names("idle") ? t("{names} to start", { names: names("idle") }) : null,
    names("working") ? t("{names} to finish", { names: names("working") }) : null,
    names("asking") ? t("your reply to {names}", { names: names("asking") }) : null,
  ].filter(Boolean), LANGUAGE) });
}

/** The two-seat ballot: first agent, Tie, second agent. */
export const duelBallot = (seats) => [
  { value: seats[0]?.columnId ?? "", label: seats[0]?.label ?? "" },
  { value: "tie", label: t("Tie") },
  { value: seats[1]?.columnId ?? "", label: seats[1]?.label ?? "" },
];

/** The verdict a ballot answer stands for. */
export const selectionFor = (value) => (value === "tie" || value === "both_bad" ? { winnerColumnId: null, outcome: value } : { winnerColumnId: value, outcome: "win" });

/** Places a seat at a rank, best first; a seat already placed moves and the seat it lands on takes its old place. First place is the vote. */
export function place(ranking, count, columnId, rank) {
  const next = ranking.slice(0, count);
  while (next.length < count) next.push("");
  const from = next.indexOf(columnId);
  const displaced = next[rank] ?? "";
  if (from >= 0) next[from] = displaced;
  next[rank] = columnId;
  return next;
}

/** A tap ranks the way a reader counts: the seat takes the next open place. A seat already placed stays where it is. */
export function tap(ranking, count, columnId) {
  if (ranking.includes(columnId)) return ranking;
  const open = Array.from({ length: count }, (_, rank) => rank).find((rank) => !ranking[rank]);
  return place(ranking, count, columnId, open ?? 0);
}

/** Takes a seat off its place. */
export const unplace = (ranking, rank) => ranking.map((columnId, at) => (at === rank ? "" : columnId));

/** The vote a ranking makes: its first place wins, an empty first place is no vote yet. */
export const rankingSelection = (ranking) => (ranking[0] ? { winnerColumnId: ranking[0], outcome: "win" } : null);

/** What the vote sends, as the desktop vote route takes it: the order is kept only for a match of three or more seats won outright. */
export function ballotBody({ selection, ranking, why, failures, comment, seatCount, commentOpen }) {
  const passedOver = Object.fromEntries(Object.entries(failures).filter(([columnId, tags]) => columnId !== selection.winnerColumnId && tags.length > 0));
  return {
    winnerColumnId: selection.winnerColumnId,
    outcome: selection.outcome,
    why,
    failures: passedOver,
    ...(seatCount > 2 && selection.outcome === "win" ? { ranking: ranking.filter(Boolean) } : {}),
    ...(commentOpen && comment.trim() ? { comment } : {}),
  };
}

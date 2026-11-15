import { changedFiles as changedCodeFiles } from "./web-code-changes.mjs";

export { editFiles, shownLines } from "./web-code-changes.mjs";

const DRAFT_PREFIX = "review-draft:";

/**
 * Every file the conversation's completed edit and write calls changed, in the
 * order first touched, with the hunks of all its calls and its lines added and
 * removed: the web's code-changes model over this transcript's successful
 * calls. `sources[i]` names the call hunk `i` came from and whether that call
 * wrote the whole file.
 */
export function changedFiles(items) {
  const calls = items
    .filter((item) => item.kind === "tool" && item.outcome === "ok")
    .map((item) => ({ callId: String(item.key ?? "").replace(/^tool:/, ""), name: item.name, args: item.args }));
  return changedCodeFiles(calls);
}

/**
 * A hunk's shown lines as side-by-side rows: context on both sides, a run of
 * deletions paired in order with the additions that follow it, a note alone.
 */
export function splitRows(shown) {
  const rows = [];
  let at = 0;
  while (at < shown.length) {
    const entry = shown[at];
    if (entry.line.kind === "note") { rows.push({ kind: "note", text: entry.line.text }); at += 1; continue; }
    if (entry.line.kind === "ctx") { rows.push({ kind: "pair", left: entry, right: entry }); at += 1; continue; }
    const removed = [];
    while (at < shown.length && shown[at].line.kind === "del") removed.push(shown[at++]);
    const added = [];
    while (at < shown.length && shown[at].line.kind === "add") added.push(shown[at++]);
    for (let row = 0; row < Math.max(removed.length, added.length); row += 1) rows.push({ kind: "pair", left: removed[row] ?? null, right: added[row] ?? null });
  }
  return rows;
}

/** Where a review comment points, in the words the agent is given. */
export function reviewLocation(anchor) {
  return anchor.line === undefined
    ? `${anchor.path} (${anchor.side}, excerpt ${anchor.hunkIndex + 1}, row ${anchor.lineIndex + 1}; file line unknown)`
    : `${anchor.path}:${anchor.line} (${anchor.side})`;
}

/** The one message a review is sent as: each comment with its place, the recorded change and the reviewed line. */
export function reviewMessage(comments) {
  if (comments.length === 0) return "";
  return `Review comments:\n\n${comments.map(({ anchor, text }) => `${reviewLocation(anchor)}\nRecorded change: ${anchor.callId}\nReviewed text: ${JSON.stringify(anchor.excerpt)}\n${text.trim()}`).join("\n\n")}`;
}

/** Whether the change a comment was written on is still the file's latest. */
export function reviewCurrent(comment, files) {
  const file = files.find((entry) => entry.path === comment.anchor.path);
  return Boolean(file) && file.sources.at(-1)?.callId === comment.anchor.callId;
}

/** The review comments kept for a session in `storage`; anything malformed is dropped. */
export function readReview(storage, sessionId) {
  try {
    const parsed = JSON.parse(storage?.getItem(`${DRAFT_PREFIX}${sessionId}`) ?? "null");
    return (Array.isArray(parsed?.comments) ? parsed.comments : []).filter((comment) => typeof comment?.id === "string" && typeof comment.text === "string" && comment.text.trim()
      && typeof comment.anchor?.path === "string" && typeof comment.anchor.callId === "string" && typeof comment.anchor.excerpt === "string"
      && Number.isInteger(comment.anchor.hunkIndex) && Number.isInteger(comment.anchor.lineIndex));
  } catch {
    return [];
  }
}

/** Keeps a session's review comments; false when they could not be stored. */
export function writeReview(storage, sessionId, comments) {
  try {
    storage.setItem(`${DRAFT_PREFIX}${sessionId}`, JSON.stringify({ comments }));
    return true;
  } catch {
    return false;
  }
}

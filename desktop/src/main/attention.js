"use strict";

const RECENT_MS = 120000;
const WAITING_LINE = "An agent is waiting for you.";

const busy = (row) => row.working === true || row.attention === "working";

/** A chat the person did not start here: a routine's run, or a chat synced from a Mac. It is listed under Needs you, never popped up. */
const listedOnly = (row) => Boolean(row.routineId || row.mac);

/**
 * Follows the chat list between reads and says which chats changed in a way
 * the person should hear about while the window is in the background: an
 * agent started waiting on them, or a chat that was working finished. The
 * first read of a scope (after sign-in or a workspace switch) only records
 * where things stand, so opening the app never replays old news. A chat whose
 * finish was already announced from its live stream is not announced again,
 * and a chat waiting on the person is announced once per wait.
 */
class AttentionWatch {
  constructor({ now = () => Date.now() } = {}) {
    this.now = now;
    this.scope = null;
    this.rows = new Map();
    this.announced = new Map();
    this.asked = new Set();
  }

  /** Records that a chat's finish was just announced from elsewhere. */
  announcedFinish(chatId) {
    if (chatId) this.announced.set(String(chatId), this.now());
  }

  /** The status line of a chat the last read showed waiting on the person, or null. */
  waitingLine(chatId) {
    const row = chatId ? this.rows.get(String(chatId)) : null;
    return row?.attention === "needs_you" ? row.statusLine || WAITING_LINE : null;
  }

  /** Whether the last read shows a chat's finished turn is not news for the person: judged quiet, or not yet decided. */
  nothingToTell(chatId) {
    const row = chatId ? this.rows.get(String(chatId)) : null;
    return row ? row.working || row.attention === "idle" : false;
  }

  /** Records that the chat's current wait was announced; true when it already had been. */
  markAsked(chatId) {
    const id = String(chatId);
    if (this.asked.has(id)) return true;
    this.asked.add(id);
    return false;
  }

  /** Forgets everything, as after signing out. */
  reset() {
    this.scope = null;
    this.rows = new Map();
    this.announced = new Map();
    this.asked = new Set();
  }

  /**
   * Takes one read of the list for `scope` (rows with `id`, `title`,
   * `attention`, `working`, `statusLine`) and returns the changes worth a
   * notification, each `{ kind: "needs_you" | "done", id, title, body, failed? }`; a finish says nothing of its own,
   * since a line lifted from a reply means nothing out of context. `failed` marks a wait that is a run that failed.
   * A routine's run or a chat synced from a Mac is never news here, and a failure is news only for a run the last read
   * saw working: a failure found in a chat nobody was watching waits under Needs you.
   */
  observe(scope, rows) {
    const key = String(scope ?? "");
    const first = this.scope !== key;
    const previous = first ? new Map() : this.rows;
    this.scope = key;
    this.rows = new Map(rows.map((row) => [String(row.id), { attention: row.attention ?? null, working: busy(row), statusLine: row.statusLine ?? null }]));
    for (const row of rows) if (row.attention !== "needs_you") this.asked.delete(String(row.id));
    if (first) return [];
    const changes = [];
    const at = this.now();
    for (const row of rows) {
      const id = String(row.id);
      const before = previous.get(id);
      if (!before) continue;
      const title = row.title || "AgentSky";
      if (listedOnly(row)) continue;
      if (row.attention === "needs_you" && before.attention !== "needs_you") {
        if (row.failed === true && !before.working) continue;
        if (!this.markAsked(id)) changes.push({ kind: "needs_you", id, title, body: row.statusLine || WAITING_LINE, ...(row.failed === true ? { failed: true } : {}) });
      } else if (before.working && !busy(row) && row.attention !== "needs_you" && row.attention !== "idle") {
        const told = this.announced.get(id);
        if (told === undefined || at - told > RECENT_MS) changes.push({ kind: "done", id, title });
      }
    }
    for (const [id, when] of this.announced) if (at - when > RECENT_MS) this.announced.delete(id);
    return changes;
  }
}

const firstLine = (text) => {
  const line = text.replace(/[#*_`>]/g, "").split("\n").map((entry) => entry.trim()).find(Boolean) ?? "";
  return line.length > 140 ? `${line.slice(0, 139)}…` : line;
};

/**
 * Keeps the latest agent message of each session as it streams, so a
 * local chat's follow-up can read it. A message arrives either whole or as
 * numbered pieces of one stream, each piece its own event with its own id;
 * pieces are put back in order.
 */
class ReplyTracker {
  constructor() {
    this.sessions = new Map();
    this.questions = new Map();
  }

  /** Takes one event of a session's stream: agent messages, questions the agent asks, and the person's own messages. */
  add(sessionId, event) {
    if (event?.type === "user.message") {
      this.questions.delete(sessionId);
      return;
    }
    if (event?.type === "agent.tool_use" && event.part?.tool_name === "ask_user" && typeof event.part.args?.question === "string" && event.part.args.question.trim()) {
      this.questions.set(sessionId, firstLine(event.part.args.question));
      return;
    }
    if (event?.type === "agent.tool_use" && event.part?.tool_name === "request_secret" && typeof event.part.args?.name === "string" && event.part.args.name.trim()) {
      const host = typeof event.part.args.host === "string" ? event.part.args.host.trim() : "";
      this.questions.set(sessionId, { word: host ? "Add {name} for {host}" : "Add {name}", values: { name: event.part.args.name.trim(), host } });
      return;
    }
    if (event?.type !== "agent.message") return;
    const parts = Array.isArray(event.parts) ? event.parts.filter((part) => part?.type === "text") : [];
    if (!parts.length && typeof event.text !== "string") return;
    const streamed = parts.find((part) => typeof part.stream_id === "string")?.stream_id;
    const key = streamed ? `stream:${streamed}` : `message:${event.messageId ?? event.id ?? ""}`;
    let entry = this.sessions.get(sessionId);
    if (!entry || entry.key !== key) {
      entry = { key, whole: "", pieces: new Map() };
      this.sessions.set(sessionId, entry);
    }
    if (!parts.length) {
      entry.whole = event.text;
      return;
    }
    for (const part of parts) {
      if (typeof part.stream_id === "string" && Number.isSafeInteger(part.stream_index)) entry.pieces.set(part.stream_index, part.text ?? "");
      else entry.whole = parts.map((each) => each.text ?? "").join("");
    }
  }

  /** All of the session's latest message, left in place for `take`; empty when there is none. */
  latest(sessionId) {
    const entry = this.sessions.get(sessionId);
    if (!entry) return "";
    const streamed = [...entry.pieces].sort(([a], [b]) => a - b).map(([, text]) => text).join("");
    return streamed || entry.whole;
  }

  /** The first line of the session's latest message, cut for a notification, and forgets it; empty when there is none. */
  take(sessionId) {
    const latest = this.latest(sessionId);
    this.sessions.delete(sessionId);
    return latest ? firstLine(latest) : "";
  }

  /** The question the agent asked since the person last wrote, or the secret it asked for as `{ word, values }` to translate; empty when there is none. */
  question(sessionId) {
    return this.questions.get(sessionId) ?? "";
  }

  /** Forgets every session, as after signing out. */
  clear() {
    this.sessions.clear();
    this.questions.clear();
  }
}

/**
 * Follows the threads shared with this person between reads and says which arrived since the last one. The first read
 * after sign-in only records what is already there, so opening the app never replays old shares; a share that arrived
 * while the app was closed waits, unread, in the list.
 */
class ShareWatch {
  constructor() {
    this.known = null;
  }

  reset() {
    this.known = null;
  }

  /**
   * Takes one read of the shared threads (`null` when it failed) and returns the unread ones not seen before, as
   * changes of kind "shared" for the same announcement as the changes of {@link AttentionWatch}. `say` words the body.
   */
  observe(rows, say) {
    if (!Array.isArray(rows)) return [];
    const previous = this.known;
    this.known = new Set(rows.map((row) => row.id));
    if (!previous) return [];
    return rows.filter((row) => row.unread === true && !previous.has(row.id)).map((row) => ({ kind: "shared", id: `team:${row.id}`, title: row.title || "AgentSky", body: say(row) }));
  }
}

module.exports = { AttentionWatch, ReplyTracker, ShareWatch, WAITING_LINE };

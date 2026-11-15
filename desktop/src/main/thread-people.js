"use strict";

const SESSION_ID = /^[A-Za-z0-9_-]{1,120}$/;
const USER_ID = /^[A-Za-z0-9_-]{1,64}$/;

function refuse(code, message) {
  return Object.assign(new Error(message), { code });
}

function sessionIdOf(sessionId) {
  if (!SESSION_ID.test(String(sessionId ?? ""))) throw refuse("invalid_session", "That chat has no people to show.");
  return encodeURIComponent(sessionId);
}

const person = (entry) => ({
  userId: String(entry.user_id),
  name: typeof entry.name === "string" ? entry.name : null,
  email: typeof entry.email === "string" ? entry.email : null,
  avatarUrl: typeof entry.avatar_url === "string" ? entry.avatar_url : null,
});

const people = (body) => (Array.isArray(body?.people) ? body.people.filter((entry) => entry?.user_id).map(person) : []);
const assignee = (body) => (body?.assignee?.user_id ? { ...person(body.assignee), assignedAt: body.assignee.assigned_at ?? null, assignedBy: body.assignee.assigned_by ?? null } : null);

const outsider = (error) => error?.status === 403 || error?.status === 404;

/**
 * The people of a cloud chat's session, as the web thread shows them, read and
 * changed with the person's token on the public API: who has it open now (the
 * heartbeat also counts this Mac's viewer present), everyone who may send it
 * turns (for assigning it and for @mentions), and who it is assigned to.
 */
class ThreadPeople {
  constructor({ api }) {
    this.api = api;
  }

  /** Says the person has the chat open and answers who else has it open; nobody for someone who may not take part. */
  async present(sessionId) {
    try {
      return people(await this.api.request("POST", `/sessions/${sessionIdOf(sessionId)}/presence`, undefined, { background: true }));
    } catch (error) {
      if (outsider(error)) return [];
      throw error;
    }
  }

  /** Everyone who may send the session turns; nobody for someone who may not take part. */
  async list(sessionId) {
    try {
      return people(await this.api.request("GET", `/sessions/${sessionIdOf(sessionId)}/people`));
    } catch (error) {
      if (outsider(error)) return [];
      throw error;
    }
  }

  async assignee(sessionId) {
    return assignee(await this.api.request("GET", `/sessions/${sessionIdOf(sessionId)}/assign`));
  }

  /** Assigns the session to one of its people, or clears it with null; answers the assignee as it now is. */
  async assign(sessionId, userId) {
    if (userId !== null && !USER_ID.test(String(userId ?? ""))) throw refuse("invalid_request", "Choose someone to assign this chat to.");
    return assignee(await this.api.request("PUT", `/sessions/${sessionIdOf(sessionId)}/assign`, { user_id: userId }));
  }
}

/** Registers the people handlers of a cloud chat: presence, the people list, and assigning it. */
function register({ handle, api, authorized }) {
  const thread = new ThreadPeople({ api });
  handle("people:present", ({ sessionId }) => authorized(() => thread.present(sessionId)));
  handle("people:list", ({ sessionId }) => authorized(() => thread.list(sessionId)));
  handle("people:assignee", ({ sessionId }) => authorized(() => thread.assignee(sessionId)));
  handle("people:assign", ({ sessionId, userId = null }) => authorized(() => thread.assign(sessionId, userId)));
  return thread;
}

module.exports = { ThreadPeople, register };

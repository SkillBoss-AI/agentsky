"use strict";

const { linkFor } = require("../shared/link-places.cjs");

const SESSION_ID = /^[A-Za-z0-9_-]{1,120}$/;
const THREAD_ID = /^[A-Za-z0-9_-]{1,120}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const EMAIL_LIMIT = 100;

function refuse(code, message) {
  return Object.assign(new Error(message), { code });
}

function sessionRef(sessionId) {
  if (!SESSION_ID.test(String(sessionId))) throw refuse("invalid_session", "That thread cannot be shared.");
  return encodeURIComponent(sessionId);
}

function emails(list) {
  if (list === undefined) return undefined;
  const clean = (Array.isArray(list) ? list : []).map((entry) => String(entry).trim()).filter(Boolean);
  if (clean.length === 0 || clean.length > EMAIL_LIMIT) throw refuse("invalid_request", "Add between 1 and 100 email addresses.");
  const invalid = clean.filter((email) => !EMAIL.test(email));
  if (invalid.length) throw refuse("invalid_request", `Check these addresses: ${invalid.join(", ")}`);
  return clean;
}

function loginsChange(change) {
  if (change === undefined) return undefined;
  const sites = change?.sites;
  if (typeof change?.enabled !== "boolean" || (sites !== undefined && (!Array.isArray(sites) || sites.some((site) => typeof site !== "string")))) throw refuse("invalid_request", "That change is not valid.");
  return { enabled: change.enabled, ...(sites ? { sites } : {}) };
}

/**
 * The web share dialog's reads and changes for one thread, made with the
 * person's token through the consumer app: who may use the thread, the
 * read-only link, and the older public snapshot link.
 */
class ThreadSharing {
  constructor({ api, appBase }) {
    this.api = api;
    this.appBase = appBase;
  }

  access(sessionId) {
    return this.api.request("GET", `/consumer/sessions/${sessionRef(sessionId)}/access`);
  }

  /** `{visibility?, addViewers?, removeViewers?, loginsShared?}`; answers the access as it now is. */
  changeAccess(sessionId, { visibility, addViewers, removeViewers, browserVisible, loginsShared } = {}) {
    if (visibility !== undefined && visibility !== "workspace" && visibility !== "private") throw refuse("invalid_request", "That change is not valid.");
    const add = emails(addViewers);
    const remove = emails(removeViewers);
    const logins = loginsChange(loginsShared);
    return this.api.request("PATCH", `/consumer/sessions/${sessionRef(sessionId)}/access`, { ...(logins ? { logins_shared: logins } : {}), ...(visibility ? { visibility } : {}), ...(add ? { add_viewers: add, ...(browserVisible !== undefined ? { browser_visible: browserVisible === true } : {}) } : {}), ...(remove ? { remove_viewers: remove } : {}) });
  }

  /** The link, `{url, access}` (`view` or `prompt`) or null when it is off; "unavailable" when the person may not manage it. */
  async link(sessionId) {
    try {
      const body = await this.api.request("GET", `/consumer/sessions/${sessionRef(sessionId)}/link`);
      return body?.token ? { url: body.url, access: body.access === "prompt" ? "prompt" : "view" } : null;
    } catch (error) {
      if (error?.status === 404) return "unavailable";
      throw error;
    }
  }

  /** Turns the link on to read (`view`, the default) or to send messages (`prompt`); changing it replaces the URL. */
  async linkOn(sessionId, access = "view", browserVisible) {
    if (access !== "view" && access !== "prompt") throw refuse("invalid_request", "That change is not valid.");
    const body = await this.api.request("POST", `/consumer/sessions/${sessionRef(sessionId)}/link`, { access, ...(browserVisible !== undefined ? { browser_visible: browserVisible === true } : {}) });
    return { url: body.url, access };
  }

  async linkOff(sessionId) {
    await this.api.request("DELETE", `/consumer/sessions/${sessionRef(sessionId)}/link`);
    return null;
  }

  snapshot(threadId, sessionId, remove = false) {
    if (!THREAD_ID.test(String(threadId))) throw refuse("invalid_thread", "That thread cannot be shared.");
    return this.api.request(remove ? "DELETE" : "GET", `/sessions/${sessionRef(sessionId)}/snapshot?${new URLSearchParams({ thread: threadId })}`);
  }

  /** The address a person with access opens the thread at, as the web's Copy link gives it when no link is on. */
  threadUrl(access) {
    return linkFor("chat", { id: access.session_id, universe: access.workspace.slug }, this.appBase);
  }
}

/** Registers the share dialog's handlers. */
function register({ handle, api, authorized, appBase, clipboard }) {
  const sharing = new ThreadSharing({ api, appBase });
  handle("share:access", ({ sessionId }) => authorized(() => sharing.access(sessionId)));
  handle("share:change-access", ({ sessionId, visibility, addViewers, removeViewers, browserVisible, loginsShared }) => authorized(() => sharing.changeAccess(sessionId, { visibility, addViewers, removeViewers, browserVisible, loginsShared })));
  handle("share:link", ({ sessionId }) => authorized(() => sharing.link(sessionId)));
  handle("share:link-on", ({ sessionId, access, browserVisible }) => authorized(() => sharing.linkOn(sessionId, access, browserVisible)));
  handle("share:link-off", ({ sessionId }) => authorized(() => sharing.linkOff(sessionId)));
  handle("share:snapshot", ({ threadId, sessionId }) => authorized(() => sharing.snapshot(threadId, sessionId)));
  handle("share:snapshot-stop", ({ threadId, sessionId }) => authorized(() => sharing.snapshot(threadId, sessionId, true)));
  handle("share:copy", async ({ sessionId, url }) => {
    const text = typeof url === "string" && /^https?:\/\//.test(url) ? url : sharing.threadUrl(await authorized(() => sharing.access(sessionId)));
    clipboard.writeText(text);
    return { url: text };
  });
  return sharing;
}

module.exports = { ThreadSharing, register };

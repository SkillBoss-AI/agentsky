"use strict";

const { randomUUID } = require("node:crypto");
const { ApiError } = require("./api");
const SHA256 = /^[a-f0-9]{64}$/;
const failure = (message) => new ApiError(409, "required_action", message);

/** Owner administration of account-owned unsent recovery through the app's fixed renderer owner. */
class LegacyDraftRecovery {
  constructor({ renderer, identity, timeoutMs = 15_000, now = Date.now }) {
    Object.assign(this, { renderer, identity, timeoutMs, now });
    this.pending = new Map();
    this.acquiring = new Set();
    this.renderers = new Map();
    this.waiting = new Set();
    this.closed = false;
  }

  current(options, captured = null) {
    const identity = this.identity();
    const auth = options?.authorization;
    if (this.closed || typeof options?.isCurrent !== "function" || !options.isCurrent()
      || auth?.authority !== "owner-administration" || typeof identity?.userId !== "string" || !identity.userId
      || typeof identity.machineId !== "string" || !identity.machineId || typeof identity.machineWorkspaceId !== "string" || !identity.machineWorkspaceId
      || ["ownerId", "machineId", "machineWorkspaceId"].some(key => auth[key] !== (key === "ownerId" ? identity.userId : identity[key]))
      || !Object.hasOwn(auth, "workspace") || !options.context || !Object.hasOwn(options.context, "workspace")
      || typeof options.context.bearerToken !== "string" || !options.context.bearerToken || options.context.generation !== identity.generation
      || (auth.workspace ?? null) !== (options.context.workspace ?? null)
      || (captured && ["userId", "localCredentialId", "generation", "machineId", "machineWorkspaceId"].some(key => identity[key] !== captured[key]))) {
      throw failure("Owner administration or the current Mac account changed. Renew access before recovering drafts.");
    }
    return identity;
  }

  ready(sender, payload, frame) {
    const identity = this.identity();
    if (this.closed || !sender || sender.isDestroyed?.() || !frame || frame !== sender.mainFrame
      || !identity?.userId || payload?.userId !== identity.userId
      || payload.generation !== identity.generation
      || (payload.localCredentialId ?? null) !== (identity.localCredentialId ?? null)) return { ready: false };
    let record = this.renderers.get(sender);
    if (!record) {
      const invalidate = () => {
        this.renderers.delete(sender);
        sender.removeListener?.("destroyed", invalidate);
        sender.removeListener?.("did-start-navigation", invalidate);
        for (const item of [...this.waiting]) if (item.contents === sender) item.finish(failure("The recovery window changed before it became ready."));
      };
      record = { invalidate };
      this.renderers.set(sender, record);
      sender.once?.("destroyed", invalidate);
      sender.on?.("did-start-navigation", invalidate);
    }
    if (payload.ready === false) {
      record.identity = null;
      record.challenge = null;
      return { ready: false };
    }
    if (payload.challenge === undefined) {
      record.identity = null;
      record.challenge = randomUUID();
      record.principal = { ...identity };
      return { ready: false, challenge: record.challenge };
    }
    if (payload.challenge !== record.challenge || !record.principal
      || ["userId", "localCredentialId", "generation"].some(key => record.principal[key] !== identity[key])) return { ready: false };
    record.challenge = null;
    record.identity = { ...identity };
    for (const item of [...this.waiting]) if (item.contents === sender) item.finish();
    return { ready: true };
  }

  rendererReady(contents, captured) {
    const ready = this.renderers.get(contents)?.identity;
    // The installed listener belongs to an account and document. Machine
    // enrollment can arrive later; current() separately binds every request
    // and reply to the exact live machine authorization.
    return ready && ["userId", "localCredentialId", "generation"].every(key => ready[key] === captured[key]);
  }

  waitForRenderer(contents, captured, options, expiresAt) {
    if (this.rendererReady(contents, captured)) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const item = { contents, finish: error => {
        if (!this.waiting.delete(item)) return;
        clearTimeout(item.timer);
        contents.removeListener?.("destroyed", invalidated);
        contents.removeListener?.("did-start-navigation", invalidated);
        try {
          if (error) throw error;
          this.current(options, captured);
          if (!this.rendererReady(contents, captured)) throw failure("The recovery renderer belongs to a retired account.");
          resolve();
        } catch (cause) { reject(cause); }
      } };
      const invalidated = () => item.finish(failure("The recovery window changed before it became ready."));
      contents.once?.("destroyed", invalidated);
      contents.on?.("did-start-navigation", invalidated);
      item.timer = setTimeout(() => item.finish(failure("Your old drafts aren't ready yet. Try again in a moment.")), Math.max(1, expiresAt - this.now()));
      this.waiting.add(item);
    });
  }

  list(input = {}, options) {
    const { offset = 0, limit = 100, version } = input;
    if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isInteger(limit) || limit < 1 || limit > 100 || (version !== undefined && !SHA256.test(version))) throw new ApiError(400, "invalid_request", "Choose a valid recovery page.");
    return this.request("list", { offset, limit, ...(version ? { version } : {}) }, options);
  }

  adopt({ id } = {}, options) {
    if (typeof id !== "string" || !SHA256.test(id)) throw new ApiError(400, "invalid_request", "Choose an exact recovery item from the list.");
    return this.request("adopt", { id }, options);
  }

  async request(action, input, options) {
    options = { ...options, authorization: { ...options?.authorization }, context: { ...options?.context } };
    const captured = { ...this.current(options) };
    const expiresAt = this.now() + this.timeoutMs;
    let acquisitionTimer;
    const acquisition = {};
    let contents;
    try {
      contents = await Promise.race([Promise.resolve().then(() => { this.current(options, captured); return this.renderer(); }), new Promise((_resolve, reject) => {
        acquisition.reject = reject;
        this.acquiring.add(acquisition);
        acquisitionTimer = setTimeout(() => reject(failure("Your old drafts aren't ready yet. Try again in a moment.")), this.timeoutMs);
      })]);
    } finally { clearTimeout(acquisitionTimer); this.acquiring.delete(acquisition); }
    this.current(options, captured);
    if (this.now() >= expiresAt) throw failure("Your old drafts aren't ready yet. Try again in a moment.");
    if (!contents || contents.isDestroyed?.()) throw failure("Open AgentSky before recovering local drafts.");
    await this.waitForRenderer(contents, captured, options, expiresAt);
    this.current(options, captured);
    if (this.now() >= expiresAt || contents.isDestroyed?.() || !this.rendererReady(contents, captured)) throw failure("Your old drafts aren't ready yet. Try again in a moment.");
    const requestId = randomUUID();
    return new Promise((resolve, reject) => {
      const finish = (error, value) => {
        const item = this.pending.get(requestId);
        if (!item) return;
        clearTimeout(item.timer);
        contents.removeListener?.("destroyed", destroyed);
        contents.removeListener?.("did-start-navigation", navigated);
        this.pending.delete(requestId);
        if (error) reject(error); else resolve(value);
      };
      const destroyed = () => finish(failure("The recovery window closed. List recovery items again before retrying."));
      const navigated = () => finish(failure("The recovery window changed. List recovery items again before retrying."));
      const timer = setTimeout(() => finish(failure("Local recovery timed out. Refresh the list; an already saved draft will not be adopted twice.")), Math.max(1, expiresAt - this.now()));
      this.pending.set(requestId, { contents, action, options, captured, finish, timer, expiresAt });
      contents.once?.("destroyed", destroyed);
      contents.on?.("did-start-navigation", navigated);
      try {
        this.current(options, captured);
        contents.send("app:legacy-recovery-request", { requestId, action, input,
          owner: { userId: captured.userId, email: captured.email ?? null, localCredentialId: captured.localCredentialId ?? null },
          generation: captured.generation, workspace: options.context.workspace ?? null, expiresAt });
      } catch (error) { finish(error); }
    });
  }

  check(sender, payload) {
    const item = this.pending.get(payload?.requestId);
    if (!item || item.action !== "adopt" || sender !== item.contents || this.now() >= item.expiresAt) return { allowed: false };
    try {
      this.current(item.options, item.captured);
      return { allowed: payload.generation === item.captured.generation && (payload.workspace ?? null) === (item.options.context.workspace ?? null) };
    } catch { return { allowed: false }; }
  }

  reply(sender, payload) {
    const item = this.pending.get(payload?.requestId);
    if (!item || sender !== item.contents) return false;
    try {
      this.current(item.options, item.captured);
      if (this.now() >= item.expiresAt) throw failure("Local recovery expired. Refresh before retrying.");
      if (payload.generation !== item.captured.generation || (payload.workspace ?? null) !== (item.options.context.workspace ?? null)) throw failure("The recovery reply belongs to a retired account or request scope.");
      if (payload.error) throw failure("Local recovery could not finish. Refresh the recovery list and retry; saved drafts remain on this Mac.");
      const value = this.result(item.action, payload.value);
      item.finish(null, value);
    } catch (error) { item.finish(error); }
    return true;
  }

  result(action, value) {
    if (!value || value.scope !== "account" || value.sent !== false) throw failure("Your old drafts could not be read. Try again.");
    if (action === "adopt") {
      if (typeof value.key !== "string" || !/^new:[a-f0-9-]{36}$/.test(value.key) || typeof value.retired !== "boolean") throw failure("The saved recovery draft could not be confirmed.");
      return { scope: "account", sent: false, key: value.key, retired: value.retired, committed: true,
        receipt: { status: "draft_saved", scope: "account", sent: false }, ...(value.retired ? {} : { warning: "The draft is saved. The historical source remains; refresh and retry to finish recovery." }) };
    }
    if (!SHA256.test(value.version ?? "") || !Number.isSafeInteger(value.total) || value.total < 0 || !Array.isArray(value.entries) || value.entries.length > 100 || !Number.isSafeInteger(value.issueCount) || value.issueCount < 0
      || !(value.nextOffset === null || Number.isSafeInteger(value.nextOffset) && value.nextOffset >= 0)) throw failure("The recovery list could not be confirmed.");
    const entries = value.entries.map(entry => {
      if (!SHA256.test(entry?.id ?? "") || !["queue", "draft"].includes(entry.kind) || typeof entry.preview !== "string" || typeof entry.uncertain !== "boolean" || !Number.isSafeInteger(entry.attachmentCount) || entry.attachmentCount < 0) throw failure("The recovery list contained an invalid item.");
      return { id: entry.id, kind: entry.kind, preview: entry.preview.slice(0, 500), uncertain: entry.uncertain, attachmentCount: entry.attachmentCount };
    });
    return { scope: "account", sent: false, version: value.version, total: value.total, issueCount: value.issueCount, entries, nextOffset: value.nextOffset,
      ...(value.issueCount ? { warning: "Some historical records could not be read. Their originals remain on this Mac." } : {}) };
  }

  dispose() {
    this.closed = true;
    for (const item of this.acquiring) item.reject(failure("Your old drafts aren't ready yet. Try again in a moment."));
    this.acquiring.clear();
    for (const item of [...this.waiting]) item.finish(failure("Your old drafts aren't ready yet. Try again in a moment."));
    for (const record of [...this.renderers.values()]) record.invalidate();
    for (const item of [...this.pending.values()]) item.finish(failure("Local recovery stopped. Refresh after reopening AgentSky."));
  }
}

module.exports = { LegacyDraftRecovery };

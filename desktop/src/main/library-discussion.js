"use strict";

const ID = /^[A-Za-z0-9_-]{1,200}$/;
const safeInteger = (value, min = 1) => Number.isSafeInteger(value) && value >= min;
const object = (value) => value && typeof value === "object" && !Array.isArray(value);
const exact = (value, keys) => object(value) && Object.keys(value).every(key => keys.includes(key));
const validId = value => typeof value === "string" && ID.test(value);
const failure = (status, kind, outcome, code = kind) => ({ ok: false, outcome, error: { status, kind, code,
  message: outcome === "unknown" ? "The change may have been saved. Reload this discussion before sending again."
    : kind === "scope_changed" ? "Your account or workspace changed. Reopen this discussion."
    : kind === "cancelled" ? "The discussion request was cancelled."
    : kind === "unauthorized" ? "Sign in again to open this discussion."
    : kind === "forbidden" ? "This discussion is read-only with your current access."
    : kind === "not_found" ? "This discussion is no longer available."
    : kind === "conflict" ? "The result or discussion changed. Reload before trying again."
    : "The discussion request could not be completed." } });
const kindFor = status => ({ 401: "unauthorized", 403: "forbidden", 404: "not_found", 409: "conflict" })[status] ?? "request_failed";
function validComment(row) {
  return object(row) && validId(row.id) && typeof row.text === "string" && typeof row.target === "string" && Number.isSafeInteger(row.version)
    && typeof row.author_id === "string" && typeof row.author === "string" && typeof row.created_at === "string"
    && (row.parent_id === undefined || row.parent_id === null || validId(row.parent_id))
    && (row.resolution === undefined || object(row.resolution) && typeof row.resolution.resolved === "boolean" && safeInteger(row.resolution.version)
      && typeof row.resolution.updatedAt === "string" && object(row.resolution.updatedBy) && typeof row.resolution.updatedBy.id === "string" && typeof row.resolution.updatedBy.name === "string");
}

/** Registers the platform discussion projection on the existing Library bridge, with sender-bound cancellation and captured authority. */
function register({ handle, api, authorized, scope }) {
  const owners = new Map();
  const invalidate = (sender) => {
    for (const [owner, state] of owners) if (!sender || sender === owner) for (const request of state.requests.values()) request.controller.abort();
  };
  const ownerState = sender => {
    if (owners.has(sender)) return owners.get(sender);
    const state = { requests: new Map() };
    const retire = () => invalidate(sender);
    const navigate = (_event, _url, _inPlace, mainFrame) => { if (mainFrame) retire(); };
    sender.on("destroyed", retire); sender.on("render-process-gone", retire); sender.on("did-start-navigation", navigate);
    state.release = () => {
      if (state.requests.size) return;
      sender.removeListener("destroyed", retire); sender.removeListener("render-process-gone", retire); sender.removeListener("did-start-navigation", navigate);
      owners.delete(sender);
    };
    owners.set(sender, state);
    return state;
  };
  const run = async (input, event, operation) => {
    const write = operation === "add" || operation === "resolution";
    const keys = ["requestId", "id", ...(operation === "add" ? ["text", "base_version", "parent_id", "target"] : operation === "resolution" ? ["commentId", "resolved", "base_version", "base_resolution_version"] : [])];
    if (!exact(input, keys) || !validId(input.requestId) || !validId(input.id)
      || operation === "add" && (typeof input.text !== "string" || !input.text.trim() || input.text.trim().length > 4000 || !Number.isSafeInteger(input.base_version) || input.parent_id !== undefined && input.parent_id !== null && !validId(input.parent_id) || input.target !== undefined && (typeof input.target !== "string" || !input.target.trim() || input.target.length > 500))
      || operation === "resolution" && (!validId(input.commentId) || typeof input.resolved !== "boolean" || !Number.isSafeInteger(input.base_version) || !safeInteger(input.base_resolution_version, 0) || input.base_resolution_version >= Number.MAX_SAFE_INTEGER)) return failure(400, "invalid_request", "not_sent");
    const sender = event?.sender;
    if (!sender || sender.isDestroyed()) return failure(0, "cancelled", "not_sent");
    if (typeof scope !== "function") return failure(503, "unavailable", "not_sent");
    const captured = scope();
    if (!captured.bearerToken) return failure(401, "unauthorized", "not_sent");
    const state = ownerState(sender);
    if (state.requests.has(input.requestId) || state.requests.size >= 32) { state.release(); return failure(409, "request_in_progress", "not_sent"); }
    const controller = new AbortController(), record = { controller, sent: false, write };
    state.requests.set(input.requestId, record);
    const current = () => {
      const now = scope();
      return !controller.signal.aborted && !sender.isDestroyed() && now.generation === captured.generation && now.bearerToken === captured.bearerToken && now.workspace === captured.workspace;
    };
    const base = `/artifacts/${encodeURIComponent(input.id)}`;
    const path = operation === "metadata" ? base : operation === "resolution" ? `${base}/comments/${encodeURIComponent(input.commentId)}/resolution` : `${base}/comments`;
    const method = operation === "add" ? "POST" : operation === "resolution" ? "PUT" : "GET";
    const body = operation === "add" ? { text: input.text.trim(), base_version: input.base_version, ...(input.parent_id !== undefined ? { parent_id: input.parent_id } : {}), ...(input.target !== undefined ? { target: input.target } : {}) }
      : operation === "resolution" ? { resolved: input.resolved, base_version: input.base_version, base_resolution_version: input.base_resolution_version } : undefined;
    const refused = error => {
      if (!current()) return failure(0, controller.signal.aborted ? "cancelled" : "scope_changed", write && record.sent ? "unknown" : "not_sent");
      const status = Number.isInteger(error?.status) && error.status >= 400 && error.status <= 599 ? error.status : 0;
      return failure(status, kindFor(status), write && record.sent ? status >= 400 && status < 500 ? "rejected" : "unknown" : "not_sent",
        typeof error?.code === "string" && /^[a-z_]{1,80}$/.test(error.code) ? error.code : "request_failed");
    };
    try {
      return await authorized(async () => {
        try {
          if (!current()) return failure(0, "scope_changed", "not_sent");
          record.sent = true;
          const value = await api.request(method, path, body, { workspace: captured.workspace, bearerToken: captured.bearerToken, signal: controller.signal });
          if (!current()) return failure(0, controller.signal.aborted ? "cancelled" : "scope_changed", write ? "unknown" : "not_sent");
          const valid = operation === "metadata" ? object(value?.artifact) && value.artifact.id === input.id && typeof value.artifact.name === "string" && Number.isSafeInteger(value.artifact.version) && Array.isArray(value.artifact.revisions)
            : operation === "comments" ? Array.isArray(value?.comments) && value.comments.every(validComment) : validComment(value?.comment) && (operation === "add" ? value.comment.version === input.base_version && (value.comment.parent_id ?? null) === (input.parent_id ?? null)
              : value.comment.id === input.commentId && (value.comment.parent_id ?? null) === null && (value.comment.resolution?.resolved ?? false) === input.resolved);
          if (!valid) return failure(502, "invalid_response", write ? "unknown" : "not_sent");
          return { ok: true, outcome: write ? "saved" : "read", value };
        } catch (error) { return refused(error); }
      });
    } catch (error) { return refused(error); }
    finally { state.requests.delete(input.requestId); state.release(); }
  };
  handle("library:platform-artifact", (input, event) => run(input, event, "metadata"));
  handle("library:platform-comments", (input, event) => run(input, event, "comments"));
  handle("library:add-platform-comment", (input, event) => run(input, event, "add"));
  handle("library:set-platform-thread-resolution", (input, event) => run(input, event, "resolution"));
  handle("library:cancel-platform-discussion", (input, event) => {
    if (!exact(input, ["requestId"]) || !validId(input.requestId)) return { cancelled: false, error: { status: 400, kind: "invalid_request" } };
    const { requestId } = input;
    const record = owners.get(event?.sender)?.requests.get(requestId);
    if (!record) return { cancelled: false };
    record.controller.abort();
    return { cancelled: true, outcome: record.sent && record.write ? "unknown" : "not_sent" };
  });
  return { invalidate };
}

module.exports = { register };

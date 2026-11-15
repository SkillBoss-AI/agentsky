"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const { Readable } = require("node:stream");
const { pipeline } = require("node:stream/promises");
const { assertTransfer, transferHeaders, saveTransferStream } = require("./transfer-authorization");
const { markDownloaded } = require("./quarantine");

const SESSION_ID = /^[A-Za-z0-9_-]{1,80}$/;
const READABLE_BYTES = 1024 * 1024;

const REFUSALS = {
  session_parked: "This chat's computer is asleep, so its files cannot be read right now. Send the agent a message to wake it.",
  workspace_unsupported: "Files cannot be browsed on the kind of computer this chat runs on. What the agent wrote in this conversation is under Recorded.",
  workspace_unavailable: "This chat's computer could not read its files just now. Try again.",
  file_too_large: "This file is larger than 1 MB, which is the most that can be read from a chat's computer here.",
  path_escape: "That path is outside this chat's workspace.",
  invalid_path: "That path cannot be read.",
  not_a_file: "That is a folder, not a file.",
  not_a_directory: "That is a file, not a folder.",
};

function refuse(code, message) {
  return Object.assign(new Error(message), { code });
}

function sessionBase(sessionId) {
  if (!SESSION_ID.test(String(sessionId))) throw refuse("invalid_session", "That chat has no files.");
  return `/sessions/${encodeURIComponent(sessionId)}`;
}

function graphBodyPath(eventId, part) {
  if (!/^evt_[0-9a-f]{32}$/.test(String(eventId)) || !/^[a-z][a-z0-9_.:-]{0,79}$/.test(String(part))) {
    throw refuse("invalid_event", "Choose a recorded result to read.");
  }
  return `/events/${encodeURIComponent(eventId)}/body?${new URLSearchParams({ part })}`;
}

/** The plain words for a refused workspace read, keeping the platform's code. */
function explain(error) {
  const code = error?.code;
  return Object.hasOwn(REFUSALS, code) ? Object.assign(new Error(REFUSALS[code]), { code, status: error.status }) : error;
}

/**
 * How a file's bytes are shown: in the reader a saved file of the same name
 * opens in, as `view` (the artifact library's) builds it, with a page shown as
 * its source rather than run.
 */
function present(name, bytes, view) {
  const content = Buffer.from(bytes);
  const key = `workspace:${crypto.createHash("sha256").update(name).update("\0").update(content).digest("hex")}`;
  return view({ key, bytes: content, name, format: "file", mediaType: null }, { pages: false });
}

/** The file's own name, without the folders it sits in. */
function fileName(filePath) {
  const name = String(filePath).slice(String(filePath).lastIndexOf("/") + 1);
  return name.replace(/[\\:\0]/g, "_") || "file";
}

/** A shared file's path as URL segments, or null when a segment could leave the shared folder. */
function sharedSegments(filePath) {
  const segments = String(filePath).split("/");
  return segments.some((segment) => !segment || segment === "." || segment === ".." || segment.includes("\\")) ? null : segments.map(encodeURIComponent).join("/");
}

/** Who last changed each shared file: the person, or one of the conversation's agents. */
function sharedRows(files, sessions) {
  const agents = new Map((Array.isArray(sessions) ? sessions : []).filter((entry) => typeof entry?.id === "string" && typeof entry.agent_type === "string").map((entry) => [entry.id, entry.agent_type]));
  return (Array.isArray(files) ? files : []).flatMap((file) => {
    if (typeof file?.path !== "string" || !file.path || typeof file.updated_at !== "string") return [];
    const writer = file.updated_by_session;
    return [{
      path: file.path,
      sizeBytes: typeof file.size_bytes === "number" && file.size_bytes >= 0 ? file.size_bytes : 0,
      updatedAt: file.updated_at,
      changedBy: writer === null || writer === undefined ? "you" : agents.get(writer) ?? null,
    }];
  });
}

/**
 * Reads a chat's files with the person's own token: the workspace of its
 * computer, the git changes in it, and the files its agents share.
 */
class Workspace {
  constructor({ api, view }) {
    this.api = api;
    this.view = view;
  }

  async bytes(apiPath, options, stream = false) {
    assertTransfer(options);
    const response = await this.api.fetch(`${this.api.apiBase}${apiPath}`, { headers: transferHeaders(this.api, { accept: "application/octet-stream" }, apiPath, options) });
    assertTransfer(options);
    if (!response.ok) {
      const payload = await response.json().catch(() => null);
      throw explain(Object.assign(new Error(payload?.error?.message ?? "AgentSky had a problem. Try again."), { status: response.status, code: payload?.error?.code ?? "request_failed" }));
    }
    if (stream) {
      if (!response.body) throw refuse("request_failed", "This file could not be downloaded.");
      return response.body;
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    assertTransfer(options);
    return bytes;
  }

  async list({ sessionId, path: directory = "", hidden = false }) {
    const query = new URLSearchParams();
    if (directory) query.set("path", String(directory));
    if (hidden) query.set("hidden", "true");
    const listing = await this.api.request("GET", `${sessionBase(sessionId)}/workspace/files${query.size ? `?${query}` : ""}`).catch((error) => { throw explain(error); });
    return { path: listing.path, entries: listing.entries ?? [], truncated: listing.truncated === true, limit: listing.limit };
  }

  /** Files and folders in a running chat's workspace whose path contains `q`, best first, at most 50. A parked chat,
   *  or one with no computer, answers no matches rather than an error: the search never wakes a computer. */
  async search({ sessionId, q = "" }) {
    const query = new URLSearchParams({ q: String(q ?? "") });
    try {
      const answer = await this.api.request("GET", `${sessionBase(sessionId)}/workspace/search?${query}`);
      return { matches: Array.isArray(answer?.matches) ? answer.matches : [], truncated: answer?.truncated === true };
    } catch (error) {
      if (error?.status === 404 || error?.status === 409) return { matches: [], truncated: false };
      throw explain(error);
    }
  }

  async changes({ sessionId }) {
    const answer = await this.api.request("GET", `${sessionBase(sessionId)}/workspace/changes`).catch((error) => { throw explain(error); });
    return { root: answer.root, repos: answer.repos ?? [], limit: answer.limit };
  }

  async task(sessionId, options) {
    assertTransfer(options);
    sessionBase(sessionId);
    const { task } = await this.api.request("GET", `/tasks/${encodeURIComponent(sessionId)}?by=session`, undefined, options?.context);
    assertTransfer(options);
    if (typeof task?.id !== "string" || !task.id) throw refuse("not_found", "Shared files are not available for this chat.");
    return task;
  }

  /** The files the chat's agents share; `offered` is false for a chat that has no shared folder to read. */
  async shared({ sessionId }) {
    try {
      const task = await this.task(sessionId);
      const { files } = await this.api.request("GET", `/tasks/${encodeURIComponent(task.id)}/files`);
      return { offered: true, files: sharedRows(files, task.sessions) };
    } catch (error) {
      if (error?.status === 404 || error?.status === 503 || error?.code === "not_found") return { offered: false, files: [] };
      throw error;
    }
  }

  /** What happened in the chat's task and who did it: the newest page, or with `cursor` the older page before it,
   *  newest first. `offered` is false for a chat that has no task to read. */
  async story({ sessionId, cursor = null }) {
    try {
      const task = await this.task(sessionId);
      const page = typeof cursor === "string" && cursor ? `?${new URLSearchParams({ order: "desc", cursor })}` : "";
      const { story } = await this.api.request("GET", `/tasks/${encodeURIComponent(task.id)}/story` + page);
      return { offered: true, story };
    } catch (error) {
      if (error?.status === 404 || error?.code === "not_found") return { offered: false, story: null };
      throw error;
    }
  }

  /** Runs one command in the session's cloud sandbox for the panel's Terminal tab, as the sandbox exec operation
   *  answers it: `{ exit_code, stdout, stderr, truncated, timed_out }`. */
  async exec({ sessionId, command }) {
    if (typeof command !== "string" || !command.trim() || command.length > 100_000) throw refuse("invalid_command", "Type a command to run.");
    return this.api.request("POST", `${sessionBase(sessionId)}/sandbox/exec`, { command, timeout_seconds: 120 });
  }

  /** The Session overview of the chat's session, as the one overview operation answers it: where it stands, what
   *  needs the person, and what it used and spent. */
  async overview({ sessionId }) {
    return this.api.request("GET", `${sessionBase(sessionId)}/overview`, undefined, { headers: { "cache-control": "no-cache" } });
  }

  /** Related work the person can already read, without changing the original event's permissions. */
  async graph({ sessionId, cursor = null }) {
    try {
      const task = await this.task(sessionId);
      const query = new URLSearchParams({ related: "true" });
      if (typeof cursor === "string" && cursor) query.set("cursor", cursor);
      const graph = await this.api.request("GET", `/tasks/${encodeURIComponent(task.id)}/graph?${query}`);
      return { offered: true, graph };
    } catch (error) {
      if (error?.status === 404 || error?.code === "not_found") return { offered: false, graph: null };
      throw error;
    }
  }

  /** Correct one association using the version the person reviewed; conflicts are returned without retry. */
  async correctLink({ sessionId, eventId, action, expectedVersion, targetTaskId = null }) {
    if (!/^evt_[0-9a-f]{32}$/.test(String(eventId)) || !["confirm", "remove", "move"].includes(action)
      || !Number.isInteger(expectedVersion) || expectedVersion < 0 || (action === "move") !== Boolean(targetTaskId)) {
      throw refuse("invalid_link", "Choose an association and its current version.");
    }
    const task = await this.task(sessionId);
    return this.api.request("POST", `/tasks/${encodeURIComponent(task.id)}/graph/edges`, {
      event_id: eventId, action, expected_version: expectedVersion,
      ...(targetTaskId ? { target_task_id: String(targetTaskId) } : {}),
    });
  }

  /** Available tasks in the current workspace for moving an association. */
  async graphTargets({ sessionId }) {
    const current = await this.task(sessionId);
    const { tasks } = await this.api.request("GET", "/tasks?archived=false");
    return (Array.isArray(tasks) ? tasks : []).filter((task) => typeof task?.id === "string" && task.id !== current.id)
      .map((task) => ({ id: task.id, title: typeof task.title === "string" ? task.title : "Untitled task" }));
  }

  /** Preview a bounded amount of a result after its source event's own access check. */
  async graphBody({ sessionId, eventId, part = "response", mediaType = "text/plain" }) {
    const apiPath = graphBodyPath(eventId, part);
    await this.task(sessionId);
    const title = `${eventId}-${part.replace(/:/g, "-")}.${/json/i.test(mediaType) ? "json" : /^text\//i.test(mediaType) ? "txt" : "bin"}`;
    const stream = Readable.fromWeb(await this.bytes(apiPath, undefined, true));
    const chunks = [];
    let size = 0;
    for await (const chunk of stream) {
      size += chunk.length;
      if (size > READABLE_BYTES) return { kind: "large", title };
      chunks.push(chunk);
    }
    return present(title, Buffer.concat(chunks), this.view);
  }

  /** Download a complete result as a stream; no preview limit is applied to the saved bytes. */
  async saveGraphBody({ sessionId, eventId, part = "response" }, { choose }) {
    const apiPath = graphBodyPath(eventId, part);
    await this.task(sessionId);
    const target = await choose(`${eventId}-${part.replace(/:/g, "-")}.bin`);
    if (!target) return { saved: false };
    const temporary = `${target}.${crypto.randomUUID()}.partial`;
    try {
      await pipeline(Readable.fromWeb(await this.bytes(apiPath, undefined, true)), fs.createWriteStream(temporary, { flags: "wx", mode: 0o600 }));
      await markDownloaded(temporary);
      await fs.promises.rename(temporary, target);
      return { saved: true, file: target };
    } finally { await fs.promises.rm(temporary, { force: true }); }
  }

  /** Gmail threads the person can attach to the chat's task, through their own Gmail or one shared with its workspace. */
  async emailThreads({ sessionId, q = "", connectionId = null }) {
    const task = await this.task(sessionId);
    const query = new URLSearchParams();
    if (String(q).trim()) query.set("q", String(q).trim().slice(0, 500));
    if (connectionId) query.set("connection_id", String(connectionId));
    return this.api.request("GET", `/tasks/${encodeURIComponent(task.id)}/email-threads${query.size ? `?${query}` : ""}`);
  }

  /** Keeps one Gmail thread in the chat's task files as text; nothing is sent from Gmail. */
  async attachEmail({ sessionId, thread, connectionId = null }) {
    if (typeof thread !== "string" || !thread.trim()) throw refuse("invalid_thread", "Choose a thread to attach.");
    const task = await this.task(sessionId);
    const { attached } = await this.api.request("POST", `/tasks/${encodeURIComponent(task.id)}/email-threads`, { thread, ...(connectionId ? { connection_id: String(connectionId) } : {}) });
    return attached;
  }

  async fetchFile({ sessionId, source, path: filePath }, options, stream = false) {
    assertTransfer(options);
    if (source === "shared") {
      const segments = sharedSegments(filePath);
      if (!segments) throw refuse("invalid_path", REFUSALS.invalid_path);
      const task = await this.task(sessionId, options);
      assertTransfer(options);
      return this.bytes(`/tasks/${encodeURIComponent(task.id)}/files/${segments}`, options, stream);
    }
    return this.bytes(`${sessionBase(sessionId)}/workspace/files/content?path=${encodeURIComponent(String(filePath))}`, options, stream);
  }

  /** One file in the reader a saved file of its kind opens in; a shared file over 1 MB is not read, only offered as a download. */
  async read({ sessionId, source, path: filePath, sizeBytes }) {
    if (source === "shared" && Number(sizeBytes) > READABLE_BYTES) return { kind: "large", title: fileName(filePath), sizeBytes: Number(sizeBytes) };
    return present(fileName(filePath), await this.fetchFile({ sessionId, source, path: filePath }), this.view);
  }

  /** Saves every file the chat's agents share as one zip archive to a place the person picks; `saved` is false when they cancel. */
  async saveAll({ sessionId }, { choose }) {
    const task = await this.task(sessionId);
    const bytes = await this.bytes(`/tasks/${encodeURIComponent(task.id)}/export`);
    const target = await choose("shared-files.zip");
    if (!target) return { saved: false };
    await fs.promises.writeFile(target, bytes);
    await markDownloaded(target);
    return { saved: true, file: target };
  }

  /** Saves one file to a place the person picks; `saved` is false when they cancel. */
  async save({ sessionId, source, path: filePath }, { choose }, options) {
    assertTransfer(options);
    const bytes = await this.fetchFile({ sessionId, source, path: filePath }, options, !!options);
    assertTransfer(options);
    const target = await choose(fileName(filePath));
    assertTransfer(options);
    if (!target) return { saved: false };
    assertTransfer(options, target);
    if (options) await saveTransferStream(target, Readable.fromWeb(bytes), options);
    else {
      await fs.promises.writeFile(target, bytes);
      await markDownloaded(target);
    }
    return { saved: true, file: target, ...(options ? { committed: true, receipt: { status: "saved" } } : {}) };
  }
}

/**
 * Registers the Files and Changes handlers. `chooseFile(name)` asks the person
 * where to save and answers a path or null; `view(file, options)` is the
 * artifact library's reader for bytes in hand.
 */
function register({ handle, api, authorized, chooseFile, view }) {
  const workspace = new Workspace({ api, view });
  handle("workspace:list", (payload) => authorized(() => workspace.list(payload)));
  handle("workspace:changes", (payload) => authorized(() => workspace.changes(payload)));
  handle("workspace:search", (payload) => authorized(() => workspace.search(payload)));
  handle("workspace:shared", (payload) => authorized(() => workspace.shared(payload)));
  handle("workspace:story", (payload) => authorized(() => workspace.story(payload)));
  handle("workspace:overview", (payload) => authorized(() => workspace.overview(payload)));
  handle("workspace:exec", (payload) => authorized(() => workspace.exec(payload)));
  handle("workspace:graph", (payload) => authorized(() => workspace.graph(payload)));
  handle("workspace:correct-link", (payload) => authorized(() => workspace.correctLink(payload)));
  handle("workspace:graph-targets", (payload) => authorized(() => workspace.graphTargets(payload)));
  handle("workspace:graph-body", (payload) => authorized(() => workspace.graphBody(payload)));
  handle("workspace:save-graph-body", (payload) => authorized(() => workspace.saveGraphBody(payload, { choose: chooseFile })));
  handle("workspace:email-threads", (payload) => authorized(() => workspace.emailThreads(payload)));
  handle("workspace:attach-email", (payload) => authorized(() => workspace.attachEmail(payload)));
  handle("workspace:read", (payload) => authorized(() => workspace.read(payload)));
  handle("workspace:save", (payload) => authorized(() => workspace.save(payload, { choose: chooseFile })));
  handle("workspace:save-all", (payload) => authorized(() => workspace.saveAll(payload, { choose: chooseFile })));
  return workspace;
}

module.exports = { Workspace, register, present, fileName, sharedSegments, sharedRows, explain, READABLE_BYTES };

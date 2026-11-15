"use strict";

const crypto = require("node:crypto");
const { ApiError } = require("./api");
const { requireExternalOpen } = require("./external-browser");

const MAX_FILE_BYTES = 32 * 1024 * 1024;
const MAX_FILES = 20;

function fileRefs(files) {
  if (!Array.isArray(files)) return [];
  return files.slice(0, MAX_FILES)
    .filter((file) => file && typeof file.id === "string" && file.id)
    .map((file) => ({ id: file.id, name: typeof file.name === "string" ? file.name.slice(0, 255) : null, mediaType: typeof file.mediaType === "string" && file.mediaType ? file.mediaType : "application/octet-stream" }));
}

const MODES = new Set(["plan", "build"]);

/** What a message carries beyond its words, as the consumer app's message route takes it: its uploads, app-added context and the composer's Plan mode. */
function sendFields({ files, interactionMode, context } = {}) {
  const refs = fileRefs(files);
  const blocks = Array.isArray(context) && context.length <= 20 && context.every((part) => typeof part === "string" && part.length > 0 && part.length <= 100_000) ? context : [];
  return { ...(blocks.length ? { context: blocks } : {}), ...(refs.length ? { files: refs } : {}), ...(MODES.has(interactionMode) ? { interactionMode } : {}) };
}

const MOUNT_ID = /^dmt_[A-Za-z0-9]+$/;

/** A folder handed over live on this Mac, as the platform expects it on a new thread. */
function machineMountOf(project) {
  const mount = project?.live ? project.mount : null;
  if (!mount || typeof mount !== "object") return null;
  const { id, root, label, mcpUrl } = mount;
  if (typeof id !== "string" || !MOUNT_ID.test(id) || typeof root !== "string" || typeof label !== "string" || typeof mcpUrl !== "string") return null;
  return { id, root, label, mcpUrl };
}

function reachMountOf(mount, reserved) {
  if (!mount || typeof mount !== "object") return null;
  const { id, root, label, mcpUrl } = mount;
  if (typeof id !== "string" || !MOUNT_ID.test(id) || root !== reserved || typeof label !== "string" || typeof mcpUrl !== "string") return null;
  return { id, root, label, mcpUrl };
}

/** A private Mac reach belongs to one task; comparisons require an explicit single-agent choice first, and a new chat starts with one browser (the window or the person's Chrome tab). */
function assertMacReachChoice({ compare, browser, chromeTab, screen, project } = {}) {
  if (Array.isArray(compare) && compare.length && (browser === true || chromeTab === true || screen === true || project?.live)) throw new Error("Choose one agent before lending this Mac. Comparisons use separate tasks; remove the other agents or remove Mac access.");
  if (browser === true && chromeTab === true) throw new Error("Choose either a browser on this Mac or your Chrome tab for a new chat. Add the other once the chat has started.");
}

const PERMISSION_MODES = new Set(["ask", "allow"]);

/** What a new chat carries beyond its agent and words: uploads, the composer's Plan mode, its permission mode (Ask or Allow all), the tools its agent is granted, a repository or a live folder on this Mac to mount, and this Mac's browser window and screen. */
function startFields({ files, interactionMode, permissionMode, capabilities, project, browserMount, screenMount } = {}) {
  const machineMount = machineMountOf(project);
  const browser = reachMountOf(browserMount, "browser:");
  const screen = reachMountOf(screenMount, "screen:");
  return {
    ...sendFields({ files, interactionMode }),
    ...(PERMISSION_MODES.has(permissionMode) ? { permissionMode } : {}),
    ...(Array.isArray(capabilities) ? { capabilities: capabilities.map(String) } : {}),
    ...(project && typeof project.repoFullName === "string" && typeof project.branch === "string" ? { project: { repoFullName: project.repoFullName, branch: project.branch } } : {}),
    ...(machineMount ? { machineMount } : {}),
    ...(browser ? { browserMount: browser } : {}),
    ...(screen ? { screenMount: screen } : {}),
  };
}

/** One file as a multipart body with a single `file` field. */
function multipart({ name, mediaType, data }, boundary = `----agentsky${crypto.randomBytes(12).toString("hex")}`) {
  const filename = String(name).replace(/[\r\n]/g, " ").replace(/"/g, "%22");
  const head = Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: ${mediaType}\r\n\r\n`, "utf8");
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`, "utf8");
  return { contentType: `multipart/form-data; boundary=${boundary}`, body: Buffer.concat([head, data, tail]) };
}

function bytesOf(value) {
  if (Buffer.isBuffer(value)) return value;
  if (value instanceof ArrayBuffer) return Buffer.from(value);
  if (ArrayBuffer.isView(value)) return Buffer.from(value.buffer, value.byteOffset, value.byteLength);
  throw new Error("The file could not be read.");
}

const { assertTransfer, transferHeaders } = require("./transfer-authorization");

const PROGRESS_POLL_MS = 100;

/**
 * Posts a body through Electron's `net.request`, reporting as the web's
 * upload does the percent the network has sent: a whole percent from 0, held
 * at 99 until the platform answers, since bytes sent are not a stored file.
 * Answers a response with `ok`, `status` and `json()`.
 */
function postWithProgress(net, url, { headers, body }, onProgress) {
  return new Promise((resolve, reject) => {
    let said = -1;
    const say = (percent) => {
      if (percent <= said) return;
      said = percent;
      onProgress(percent);
    };
    const request = net.request({ method: "POST", url });
    for (const [name, value] of Object.entries(headers)) request.setHeader(name, value);
    say(0);
    const timer = setInterval(() => {
      const progress = request.getUploadProgress();
      if (progress.active && progress.total > 0) say(Math.min(99, Math.floor((progress.current / progress.total) * 100)));
    }, PROGRESS_POLL_MS);
    const fail = (error) => {
      clearInterval(timer);
      reject(error);
    };
    request.on("response", (response) => {
      const chunks = [];
      response.on("data", (chunk) => chunks.push(chunk));
      response.on("error", fail);
      response.on("end", () => {
        clearInterval(timer);
        const text = Buffer.concat(chunks).toString("utf8");
        resolve({ ok: response.statusCode >= 200 && response.statusCode < 300, status: response.statusCode, json: async () => JSON.parse(text) });
      });
    });
    request.on("error", fail);
    request.end(body);
  });
}

/** Stores one file with the platform and answers with the reference a message names it by; with `post` (`postWithProgress` bound to Electron's net), `onProgress` hears the percent sent, 0 to 99. `allowEmpty` stores an empty file, as a folder upload to the Drive may carry one. */
async function upload(api, { name, mediaType, bytes }, onProgress = null, post = null, { allowEmpty = false, ...options } = {}) {
  const guarded = options.authorization ? options : undefined;
  const uiContext = !guarded && options.uiOwner === true ? options.context : null;
  assertTransfer(guarded);
  if (uiContext && (typeof options.isCurrent !== "function" || !options.isCurrent())) throw new ApiError(409, "required_owner", "The upload account changed. Switch back and retry.");
  const data = bytesOf(bytes);
  const label = String(name || "file").slice(0, 255);
  if (data.length === 0 && !allowEmpty) throw new Error(`${label} is empty`);
  if (data.length > MAX_FILE_BYTES) throw new Error(`${label} is larger than 32 MB`);
  const { contentType, body } = multipart({ name: label, mediaType: String(mediaType || "application/octet-stream"), data });
  const url = `${api.apiBase}/files`;
  const headers = uiContext ? api.headers({ "content-type": contentType }, "/files", uiContext.workspace, uiContext.bearerToken) : transferHeaders(api, { "content-type": contentType }, "/files", guarded);
  const response = onProgress && post ? await post(url, { headers, body }, onProgress) : await api.fetch(url, { method: "POST", headers, body });
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const detail = payload?.error?.code === "internal_error" ? null : payload?.error?.message;
    throw new ApiError(response.status, payload?.error?.code ?? "upload_failed", detail || `Could not attach ${label}. Try again.`);
  }
  return { id: payload.id, name: payload.filename ?? label, mediaType: payload.mime_type ?? mediaType, sizeBytes: payload.size_bytes ?? data.length, ...(guarded ? { committed: true, receipt: { status: "uploaded", id: payload.id } } : {}) };
}

const sessionPath = (id) => `/sessions/${encodeURIComponent(String(id))}`;
const threadPath = (id) => `/threads/${encodeURIComponent(String(id))}`;

/**
 * Registers what the composer asks the main process for: uploading an
 * attachment, a chat's model and thinking level, its goal, its tools, the
 * person's connected plans and the repositories a new chat can start on.
 */
function register({ handle, api, authorized: checked, openOutside, appBase, shownColumn = () => null, sendToPage = () => {}, post = null, getDrive = () => null }) {
  const agentOf = (chatId) => {
    const column = shownColumn(chatId);
    return column ? `?${new URLSearchParams({ column })}` : "";
  };
  const authorized = async (work) => {
    if (!api.token()) throw new ApiError(401, "signed_out", "Sign in to AgentSky first.");
    return checked(work);
  };
  handle("composer:catalog", () => authorized(() => api.request("GET", "/threads/options").then((body) => ({ tools: body.tools ?? [], defaultCapabilities: body.defaultCapabilities ?? [] }))));
  handle("composer:upload", ({ uploadId, ...payload }) => authorized(async () => {
    const progress = typeof uploadId === "string" && uploadId ? (percent) => sendToPage("composer:upload-progress", { uploadId, percent }) : null;
    if (payload.path !== undefined) {
      if (payload.bytes !== undefined) throw new Error("Choose one file source.");
      const drive = getDrive();
      if (!drive) throw new Error("File uploads are not ready. Try again.");
      const stored = await drive.uploadFile(payload.path, progress);
      return { id: stored.id, name: stored.filename, mediaType: stored.mime_type, sizeBytes: stored.size_bytes };
    }
    return upload(api, payload, progress, post);
  }));

  handle("composer:engine", ({ chatId }) => authorized(() => api.request("GET", `${threadPath(chatId)}/engine${agentOf(chatId)}`)));
  handle("composer:set-engine", ({ chatId, llm, reasoningEffort }) => authorized(() => api.request("PATCH", `${threadPath(chatId)}/engine${agentOf(chatId)}`, {
    ...(llm === undefined ? {} : { llm: String(llm) }),
    ...(reasoningEffort === undefined ? {} : { reasoningEffort: reasoningEffort === null ? null : String(reasoningEffort) }),
  })));

  const permissionMode = (sessionId) => api.request("GET", `${sessionPath(sessionId)}?include=permission_mode`).then((body) => body?.session?.permission_mode ?? null);
  handle("composer:permission-mode", ({ sessionId }) => authorized(() => permissionMode(sessionId)));
  handle("composer:set-permission-mode", ({ sessionId, mode }) => authorized(async () => {
    if (mode !== "ask" && mode !== "allow") throw new Error("Choose Ask or Allow all.");
    await api.request("PATCH", sessionPath(sessionId), { metadata: { permission_mode: mode } });
    return permissionMode(sessionId);
  }));

  const goal = (work) => authorized(() => work().then((body) => body?.goal ?? null));
  handle("composer:goal", ({ sessionId }) => goal(() => api.request("GET", `${sessionPath(sessionId)}/goal`)));
  handle("composer:set-goal", ({ sessionId, objective, requestId }) => goal(() => api.request("POST", `${sessionPath(sessionId)}/goal`, { objective: String(objective) }, { idempotencyKey: typeof requestId === "string" && requestId ? requestId : crypto.randomUUID() })));
  handle("composer:pause-goal", ({ sessionId }) => goal(() => api.request("POST", `${sessionPath(sessionId)}/goal/pause`, undefined, { idempotencyKey: crypto.randomUUID() })));
  handle("composer:resume-goal", ({ sessionId }) => goal(() => api.request("POST", `${sessionPath(sessionId)}/goal/resume`, undefined, { idempotencyKey: crypto.randomUUID() })));
  handle("composer:clear-goal", ({ sessionId }) => goal(() => api.request("DELETE", `${sessionPath(sessionId)}/goal`, undefined, { idempotencyKey: crypto.randomUUID() })));


  handle("composer:plans-to-reconnect", () => authorized(() => api.request("GET", "/consumer/plans", undefined, { workspace: null }).then((body) => body.reconnect ?? [])));
  handle("composer:plans", () => authorized(() => api.request("GET", "/consumer/plans", undefined, { workspace: null }).then((body) => body.plans ?? [])));
  handle("composer:projects", () => authorized(() => api.request("GET", "/projects")));
  handle("composer:remember-project", ({ project }) => authorized(() => api.request("PUT", "/projects", { project: project ?? null })));
  handle("composer:connect-github", () => requireExternalOpen(openOutside, `${appBase}/connectors`));
  handle("composer:pull-status", ({ repo, number }) => api.request("GET", `/connectors/github/pulls/status?${new URLSearchParams({ repo: String(repo), number: String(number) })}`).catch(() => ({ pull: null })));
}

module.exports = { assertMacReachChoice, register, upload, multipart, postWithProgress, startFields, sendFields, MAX_FILE_BYTES };

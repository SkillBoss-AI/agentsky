"use strict";

const crypto = require("node:crypto");
const { ApiError } = require("./api");
const fail = (code, message) => new ApiError(409, code, message);
const ID = /^[a-zA-Z0-9_-]{1,200}$/;
const SHA = /^[a-f0-9]{64}$/;

/** A bounded PNG received from the fixed Result renderer, with native byte identity. */
function resultPng(dataUrl) {
  if (typeof dataUrl !== "string" || dataUrl.length > 90_000_000 || !/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(dataUrl)) throw fail("invalid_image", "The result image is invalid.");
  const bytes = Buffer.from(dataUrl.slice("data:image/png;base64,".length), "base64");
  if (bytes.length < 33 || !bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) || bytes.readUInt32BE(8) !== 13 || bytes.toString("ascii", 12, 16) !== "IHDR") throw fail("invalid_image", "The result image is invalid.");
  const width = bytes.readUInt32BE(16), height = bytes.readUInt32BE(20);
  if (!width || !height || width > 16384 || height > 16384 || width * height > 64_000_000) throw fail("invalid_image", "The result image is too large.");
  return { dataUrl, width, height, bytes: bytes.length, sha256: crypto.createHash("sha256").update(bytes).digest("hex") };
}

/** Captures an authorized thread Result through an ordinary visible app window. */
class ResultCapture {
  constructor({ readThread, createWindow, timeoutMs = 90_000 }) {
    Object.assign(this, { readThread, createWindow, timeoutMs });
    this.pending = new Map();
  }

  async capture(target, options) {
    if (!target || target.kind !== "thread-result" || !ID.test(target.threadId) || Object.keys(target).some(key => !["kind", "threadId"].includes(key))) throw new ApiError(400, "invalid_request", "Choose a thread Result target.");
    if (!options?.context || !Object.hasOwn(options.context, "workspace") || typeof options.isCurrent !== "function" || !options.isCurrent()) throw fail("required_action", "Device authorization changed.");
    const current = () => options.isCurrent() && options.lifetimeCurrent?.() !== false;
    const started = Date.now(), controller = new AbortController();
    const deadline = setTimeout(() => controller.abort(fail("result_unavailable", "The Result did not become available in time.")), this.timeoutMs);
    const guard = setInterval(() => { if (!current()) controller.abort(fail("required_action", "Device authorization changed.")); }, 100);
    let thread;
    try {
      thread = await Promise.race([
        this.readThread(target.threadId, { ...options.context, signal: controller.signal }),
        new Promise((_, reject) => controller.signal.addEventListener("abort", () => reject(controller.signal.reason), { once: true })),
      ]);
    } finally { clearTimeout(deadline); clearInterval(guard); }
    if (!current()) throw fail("required_action", "Device authorization changed.");
    const sessionIds = thread?.columns?.map(column => column.sessionId);
    if (thread?.id !== target.threadId || !sessionIds || sessionIds.length < 2 || sessionIds.some(id => typeof id !== "string" || !ID.test(id)) || new Set(sessionIds).size !== sessionIds.length) throw fail("result_unavailable", "This thread has no comparison Result.");
    if ((thread.comparison?.pending && thread.comparison.hidden) || thread.columns.some(column => column.blind)) throw fail("result_unavailable", "The comparison Result is not ready.");
    const requestId = crypto.randomUUID(), documentNonce = crypto.randomUUID();
    const bootstrap = { workspace: options.context.workspace || "", resultCapture: { requestId, documentNonce, threadId: target.threadId, sessionIds } };
    return new Promise((resolve, reject) => {
      const record = { bootstrap, current, window: null, frame: null, revision: null };
      const cleanup = [];
      record.finish = (error, value) => {
        if (!this.pending.delete(requestId)) return;
        for (const stop of cleanup) stop();
        if (error) reject(error); else resolve(value);
      };
      this.pending.set(requestId, record);
      try {
        this.createWindow({ view: { view: "chat", id: target.threadId }, bootstrap }, window => {
          record.window = window;
          const contents = window.webContents;
          let initialNavigation = true;
          const navigate = (_event, _url, _inPlace, isMainFrame) => {
            if (!isMainFrame) return;
            if (initialNavigation && !record.frame) { initialNavigation = false; return; }
            record.finish(fail("result_changed", "The Result window navigated. Try again."));
          };
          const closed = () => record.finish(fail("result_changed", "The Result window closed. Try again."));
          contents.on("did-start-navigation", navigate);
          contents.on("destroyed", closed);
          const timer = setTimeout(() => record.finish(fail("result_unavailable", "The Result did not become available in time.")), Math.max(0, this.timeoutMs - (Date.now() - started)));
          const lifetime = setInterval(() => { if (!current()) record.finish(fail("required_action", "Device authorization changed.")); }, 100);
          cleanup.push(() => { clearTimeout(timer); clearInterval(lifetime); contents.removeListener("did-start-navigation", navigate); contents.removeListener("destroyed", closed); });
        });
      } catch (error) { record.finish(error); }
    });
  }

  owner(payload, event) {
    const record = this.pending.get(payload?.requestId);
    if (!record || event.sender !== record.window?.webContents || event.senderFrame !== event.sender.mainFrame || payload.documentNonce !== record.bootstrap.resultCapture.documentNonce || !record.current()) throw fail("required_action", "The Result request is no longer current.");
    if (record.frame && record.frame !== event.senderFrame) throw fail("result_changed", "The Result document changed.");
    return record;
  }

  workspaceChanged(sender, workspace) {
    for (const record of this.pending.values()) {
      if (record.window?.webContents === sender && workspace !== record.bootstrap.workspace) record.finish(fail("result_changed", "The Result workspace changed."));
    }
  }

  ready(payload, event) {
    const record = this.owner(payload, event), target = record.bootstrap.resultCapture;
    if (payload.threadId !== target.threadId || !Array.isArray(payload.sessionIds) || JSON.stringify(payload.sessionIds) !== JSON.stringify(target.sessionIds) || !SHA.test(payload.dataRevision)) throw fail("result_changed", "The Result contents changed.");
    record.frame = event.senderFrame;
    record.revision = payload.dataRevision;
    return { dataRevision: record.revision };
  }

  reply(payload, event) {
    const record = this.owner(payload, event);
    if (payload.error) {
      record.finish(fail(payload.error === "result_changed" ? "result_changed" : "result_unavailable", "The Result could not be exported. Try again."));
      return { accepted: true };
    }
    if (!record.frame || payload.dataRevision !== record.revision) throw fail("result_changed", "The Result contents changed.");
    try { record.finish(null, resultPng(payload.dataUrl)); }
    catch (error) { record.finish(error); throw error; }
    return { accepted: true };
  }
}

module.exports = { ResultCapture, resultPng };

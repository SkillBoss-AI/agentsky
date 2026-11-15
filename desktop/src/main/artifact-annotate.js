"use strict";

const crypto = require("node:crypto");
const { CHANNEL, PICKER_SOURCE } = require("./web-picker");

const KINDS = new Set(["element", "region", "text"]);
const TO_PAGE = new Set(["enable", "disable", "freeze", "remove", "clear", "number", "active-selections", "original-view", "adopt"]);
const COMMENT_LIMIT = 20;
const SELECTION_LIMIT = 8;
const IMAGE_LIMIT = 4;
const SCREENSHOT_MAX = 20 * 1024 * 1024;
const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);
const SESSION_ID = /^[A-Za-z0-9_-]{1,120}$/;
const ARTIFACT_ID = /^[A-Za-z0-9_-]{1,80}$/;
const ID = /^[A-Za-z0-9_:.-]{1,120}$/;

function refuse(code, message) {
  return Object.assign(new Error(message), { code });
}

const text = (value, limit) => (typeof value === "string" && value ? value.slice(0, limit) : null);
const whole = (value) => (Number.isFinite(Number(value)) ? Math.round(Number(value)) : 0);
const point = (value) => (value && typeof value === "object" ? { x: whole(value.x), y: whole(value.y) } : null);

/**
 * One selection as the page reported it, reduced to the fields the web's
 * annotation brief reads and bounded, since the page is not trusted; null when
 * it reported nothing usable. `pageUrl` is the address the app shows the page at.
 */
function readSelection(raw, pageUrl) {
  if (!raw || typeof raw !== "object" || !KINDS.has(raw.kind) || typeof raw.id !== "string" || !ID.test(raw.id)) return null;
  const rect = raw.rect && typeof raw.rect === "object" ? raw.rect : {};
  const viewport = raw.viewport && typeof raw.viewport === "object" ? raw.viewport : {};
  const scroll = point(raw.captureScroll);
  return {
    id: raw.id,
    kind: raw.kind,
    label: text(raw.label, 200) ?? (raw.kind === "region" ? "Area" : "element"),
    role: text(raw.role, 80),
    selector: text(raw.selector, 600),
    path: text(raw.path, 600),
    nearbyText: text(raw.nearbyText, 400),
    selectedText: raw.kind === "text" ? text(raw.selectedText, 2000) : null,
    rect: { x: whole(rect.x), y: whole(rect.y), width: whole(rect.width), height: whole(rect.height) },
    viewport: { width: whole(viewport.width), height: whole(viewport.height) },
    ...(scroll ? { captureScroll: scroll } : {}),
    ...(pageUrl ? { pageUrl } : {}),
  };
}

/** A message from the picker in a previewed page, bounded; null when it is not one the app acts on. */
function readPageMessage(raw, pageUrl) {
  if (!raw || typeof raw !== "object" || raw.channel !== CHANNEL) return null;
  switch (raw.type) {
    case "ready":
      return { type: "ready", doc: text(raw.doc, 64) };
    case "select": {
      const selection = readSelection(raw.selection, pageUrl);
      return selection ? { type: "select", selection, additive: raw.additive === true } : null;
    }
    case "reopen":
      return typeof raw.id === "string" && ID.test(raw.id) ? { type: "reopen", id: raw.id } : null;
    case "exit":
      return { type: "exit" };
    case "add-modifier":
      return { type: "add-modifier", pressed: raw.pressed === true };
    case "request-mode":
      return { type: "request-mode", quick: raw.quick === true };
    default:
      return null;
  }
}

/** A message from the app to the picker, bounded to the commands it takes. */
function readHostMessage(raw) {
  if (!raw || typeof raw !== "object" || !TO_PAGE.has(raw.type)) return null;
  const message = { type: raw.type };
  if (typeof raw.id === "string") message.id = raw.id.slice(0, 120);
  if (raw.type === "number") message.number = Number.isSafeInteger(raw.number) ? raw.number : null;
  if (raw.type === "freeze") message.frozen = raw.frozen === true;
  if (raw.type === "original-view") message.enabled = raw.enabled === true;
  if (raw.type === "active-selections") message.ids = (Array.isArray(raw.ids) ? raw.ids : []).filter((id) => typeof id === "string").slice(0, 64);
  if (raw.type === "adopt") message.selections = (Array.isArray(raw.selections) ? raw.selections : []).map((entry) => readSelection(entry, entry?.pageUrl ?? null)).filter(Boolean).slice(0, 64);
  return message;
}

function imageBytes(value, limit) {
  const bytes = Buffer.isBuffer(value) ? value : value instanceof ArrayBuffer ? Buffer.from(value) : ArrayBuffer.isView(value) ? Buffer.from(value.buffer, value.byteOffset, value.byteLength) : null;
  if (!bytes || bytes.length === 0 || bytes.length > limit) throw refuse("invalid_image", "That picture cannot be attached.");
  return bytes;
}

/** A batch of comments as the consumer app takes it, the uploads still to be made beside it. */
function readBatch(annotations) {
  if (!Array.isArray(annotations) || annotations.length === 0) throw refuse("no_comments", "Add a comment first.");
  if (annotations.length > COMMENT_LIMIT) throw refuse("too_many", `Send at most ${COMMENT_LIMIT} comments at once.`);
  return annotations.map((entry) => {
    const selections = (Array.isArray(entry?.selections) ? entry.selections : []).slice(0, SELECTION_LIMIT).map((selection) => readSelection(selection, selection?.pageUrl ?? null)).filter(Boolean);
    if (selections.length === 0) throw refuse("no_selection", "Each comment needs something picked on the page.");
    const artifact = entry?.artifact && ARTIFACT_ID.test(String(entry.artifact.id)) && Number.isSafeInteger(entry.artifact.revision) && entry.artifact.revision > 0
      ? { id: entry.artifact.id, revision: entry.artifact.revision } : null;
    const images = (Array.isArray(entry?.images) ? entry.images : []).slice(0, IMAGE_LIMIT).map((image) => {
      const mediaType = String(image?.mediaType ?? "");
      if (!IMAGE_TYPES.has(mediaType)) throw refuse("invalid_image", "Only pictures can be attached to a comment.");
      return { name: String(image?.name || "image").slice(0, 120), mediaType, bytes: imageBytes(image?.bytes, SCREENSHOT_MAX) };
    });
    return { text: String(entry?.text ?? "").slice(0, 4000), selections, ...(artifact ? { artifact } : {}), images };
  });
}

/**
 * Comments on a page in the Preview, as the web preview takes them: the web's
 * picker runs in the page's own world and reports what the person points at
 * through the view's preload; the app keeps the comments, numbers the pins,
 * and sends the batch with a picture of the marked-up page.
 */
class PreviewAnnotation {
  constructor({ api, upload, send, pageOf, contentsOf, focusApp = () => {} }) {
    this.api = api;
    this.focusApp = focusApp;
    this.upload = upload;
    this.sendToPage = send;
    this.pageOf = pageOf;
    this.contentsOf = contentsOf;
  }

  /** Readies a preview view: the picker is added to every page it loads. */
  attach(contents) {
    contents.on("dom-ready", () => {
      contents.executeJavaScript(PICKER_SOURCE, true).catch(() => {});
    });
  }

  /** Handles a message a view's preload relayed, naming the preview it came from; ignored unless it came from a preview view. */
  fromPage(sender, raw) {
    const page = this.pageOf(sender);
    if (!page) return;
    const message = readPageMessage(raw && typeof raw === "object" ? { ...raw, channel: CHANNEL } : raw, sender.getURL());
    if (!message) return;
    if (message.type === "select" || message.type === "reopen") this.focusApp();
    this.sendToPage("artifacts:annotation", { ...message, page });
  }

  live(url) {
    const contents = typeof url === "string" ? this.contentsOf(url) : null;
    return contents && !contents.isDestroyed() ? contents : null;
  }

  /** Sends a command to the picker in the preview showing `url`. */
  post(url, raw) {
    const message = readHostMessage(raw);
    const contents = this.live(url);
    if (!message || !contents) return false;
    contents.send("artifacts:annotation-to-page", message);
    return true;
  }

  /** The preview showing `url` as it is now, outlines and pins included, as a PNG data URL. */
  async capture(url) {
    const contents = this.live(url);
    if (!contents) throw refuse("no_page", "There is no page to capture.");
    const png = (await contents.capturePage()).toPNG();
    if (png.length === 0) throw refuse("no_page", "The page could not be captured.");
    return { dataUrl: `data:image/png;base64,${png.toString("base64")}`, sizeBytes: png.length };
  }

  /** Uploads the marked-up page and the comments' pictures, then sends the batch to the session's agent. */
  async send({ sessionId, annotations, request, screenshot, timezone }) {
    if (!SESSION_ID.test(String(sessionId))) throw refuse("invalid_session", "This chat cannot take comments.");
    const batch = readBatch(annotations);
    let shot = null;
    const picture = typeof screenshot === "string" ? /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(screenshot) : null;
    if (picture) {
      try {
        const uploaded = await this.upload({ name: `review-${Date.now()}.png`, mediaType: "image/png", bytes: imageBytes(Buffer.from(picture[1], "base64"), SCREENSHOT_MAX) });
        shot = { id: uploaded.id, name: uploaded.name, mediaType: uploaded.mediaType };
      } catch (error) {
        if (error?.status === 401) throw error;
      }
    }
    const comments = [];
    for (const { images, ...comment } of batch) {
      const uploaded = [];
      for (const image of images) {
        const file = await this.upload(image);
        uploaded.push({ id: file.id, name: file.name, mediaType: file.mediaType });
      }
      comments.push({ ...comment, ...(uploaded.length ? { images: uploaded } : {}) });
    }
    return this.api.request("POST", `/sessions/${encodeURIComponent(sessionId)}/annotations`, {
      annotations: comments,
      request: String(request ?? "").slice(0, 8000),
      requestId: crypto.randomUUID(),
      ...(shot ? { screenshot: shot, screenshotMode: "full-screenshot" } : {}),
      ...(timezone ? { timezone } : {}),
    });
  }
}

module.exports = { PreviewAnnotation, readSelection, readPageMessage, readHostMessage, readBatch };

"use strict";

/**
 * The results a turn of one of the app's own chats on this Mac delivered, saved to that chat's synced copy as the
 * chat's artifacts, the way a cloud agent's published results are. Where a turn ran is only where it computed: a video
 * an agent rendered on this Mac is then listed with the chat's results, opened beside the chat, found in Files and seen
 * from the web or a phone, as the same video made in the cloud would be.
 *
 * A delivered file is one the turn made that the agent told the person about: its path appears in a tool call or a
 * reply of that turn, its name appears in one of the agent's replies, it changed after the person's message, and it
 * is a kind a person opens as a result (video, audio, image, PDF, Word, slides, spreadsheet, an HTML page). Scratch
 * locations, package and build folders and credential files never are, nor files over the upload limit, nor a page
 * inside a web project (a folder holding a package.json), which is source rather than a report. A page is saved
 * with the local images it shows (relative `src` and `href`) written into it as `data:` URIs, so it reads the same in
 * the web's sandboxed page reader, as long as the whole page stays under the upload limit.
 *
 * Nothing is sent from a Mac in Only on this Mac mode or from a chat that does not sync; each file version is saved
 * once, under a request id derived from the chat, the path, its size and its modification time, so a retry or a
 * second look at the same turn lands on the same save. A platform that does not yet save an upload into a conversation
 * (its answer names no session) stops these saves until the app restarts.
 */

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { previewKind, officeKind, contentTypeFor, effectiveType } = require("./artifact-formats");
const { isCredentialPath } = require("./file-activity");

const MAX_BYTES = 15 * 1024 * 1024;
const RESULT_KINDS = new Set(["video", "audio", "image", "pdf", "slides", "sheet", "site"]);
const LOCAL_REFERENCE = /(\s(?:src|href)\s*=\s*)(["'])([^"'<>]+)\2/gi;
const SCRATCH_ROOTS = ["/tmp/", "/private/tmp/", "/var/folders/", "/private/var/folders/"];
const REBUILT = new Set(["node_modules", ".git", ".venv", "venv", "__pycache__", ".next", ".nuxt", ".turbo", ".cache", "dist", "build", "out", "target", "DerivedData", "Library", ".Trash"]);
const PATH_LIKE = /(?:~\/|\.{1,2}\/|\/)?(?:[^\s'"`()<>|;&*?,:=]+\/)*[^\s'"`()<>|;&*?,:=/]+\.[A-Za-z0-9]{1,8}(?![A-Za-z0-9])/g;

function strings(value, into) {
  if (typeof value === "string") into.push(value);
  else if (Array.isArray(value)) for (const item of value) strings(item, into);
  else if (value && typeof value === "object") for (const item of Object.values(value)) strings(item, into);
  return into;
}

function resolved(candidate, { folder, home }) {
  const text = candidate.replace(/^file:\/\//, "");
  if (text.startsWith("~/")) return path.join(home, text.slice(2));
  if (path.isAbsolute(text)) return path.normalize(text);
  return folder ? path.resolve(folder, text) : null;
}

function resultType(name) {
  const mediaType = effectiveType(contentTypeFor(name).split(";", 1)[0], name);
  return RESULT_KINDS.has(previewKind({ format: "file", mediaType, name })) || officeKind(mediaType) ? mediaType : null;
}

function kept(file, home) {
  const inHome = file.startsWith(`${home}/`);
  if (!inHome && SCRATCH_ROOTS.some((root) => file.startsWith(root))) return false;
  const relative = inHome ? file.slice(home.length + 1) : file.replace(/^\//, "");
  return !isCredentialPath(relative) && !relative.split("/").slice(0, -1).some((part) => REBUILT.has(part));
}

/**
 * The files the last turn in `records` (a local chat's `{ event, at }` history) delivered, oldest mention first:
 * `[{ path, name, mediaType, size, mtimeMs }]`. `folder` resolves relative paths; empty until the turn has a reply.
 */
function inWebProject(file, home, stat) {
  const hasManifest = (dir) => { try { return stat(path.join(dir, "package.json")).isFile(); } catch { return false; } };
  for (let dir = path.dirname(file); dir.startsWith(`${home}/`); dir = path.dirname(dir)) if (hasManifest(dir)) return true;
  return false;
}

function turnDeliverables(records, { folder = null, home = os.homedir(), stat = fs.statSync } = {}) {
  let start = records.length - 1;
  while (start >= 0 && records[start]?.event?.type !== "user.message") start -= 1;
  if (start < 0) return [];
  const since = Date.parse(records[start].at);
  const turn = records.slice(start + 1).map((record) => record?.event).filter(Boolean);
  const said = turn.filter((event) => event.type === "agent.message").map((event) => String(event.text ?? "")).join("\n");
  if (!said) return [];
  const texts = turn.flatMap((event) => event.type === "agent.tool_use" ? strings(event.part?.args ?? {}, []) : event.type === "agent.message" ? [String(event.text ?? "")] : []);
  const seen = new Set();
  const found = [];
  for (const text of texts) {
    for (const match of text.matchAll(PATH_LIKE)) {
      const file = resolved(match[0], { folder, home });
      if (!file || seen.has(file)) continue;
      seen.add(file);
      const name = path.basename(file);
      const mediaType = resultType(name);
      if (!mediaType || !said.includes(name) || !kept(file, home)) continue;
      let info;
      try { info = stat(file); } catch { continue; }
      if (!info.isFile() || info.size === 0 || info.size > MAX_BYTES || !(info.mtimeMs >= since - 1000)) continue;
      if (isPage(mediaType) && inWebProject(file, home, stat)) continue;
      found.push({ path: file, name, mediaType, size: info.size, mtimeMs: Math.floor(info.mtimeMs) });
    }
  }
  return found;
}

function isPage(mediaType) {
  return mediaType.split(";", 1)[0].trim().toLowerCase() === "text/html";
}

/**
 * The page at `file` with each local image it references by a relative `src` or `href` written in as a `data:` URI;
 * the page as it was when there is none, or when writing them in would take it over the upload limit.
 */
async function pageWithImages(bytes, file, { home = os.homedir(), readFile = fs.promises.readFile } = {}) {
  const html = bytes.toString("utf8");
  const dir = path.dirname(file);
  const images = new Map();
  let total = bytes.length;
  for (const match of html.matchAll(LOCAL_REFERENCE)) {
    const reference = match[3].trim();
    if (images.has(reference) || /^(?:[a-z][a-z0-9+.-]*:|\/\/|#|\/)/i.test(reference)) continue;
    let target;
    try { target = path.resolve(dir, decodeURI(reference.split(/[?#]/, 1)[0])); } catch { continue; }
    const mediaType = contentTypeFor(target);
    if (!mediaType.startsWith("image/") || !kept(target, home)) continue;
    let image;
    try { image = await readFile(target); } catch { continue; }
    const uri = `data:${mediaType};base64,${image.toString("base64")}`;
    total += uri.length - reference.length;
    if (total > MAX_BYTES) return bytes;
    images.set(reference, uri);
  }
  if (!images.size) return bytes;
  return Buffer.from(html.replace(LOCAL_REFERENCE, (whole, lead, quote, reference) => images.has(reference.trim()) ? `${lead}${quote}${images.get(reference.trim())}${quote}` : whole), "utf8");
}

function requestIdFor(...parts) {
  const hex = crypto.createHash("sha256").update(JSON.stringify(parts)).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/**
 * Saves each turn's delivered files to the chat's synced copy. `chats()` lists the app's local chats, `history(chatId)`
 * reads one's records, `sharedThread(chat)` names its synced copy (null while it does not sync), `upload(file, options)`
 * saves one file as an artifact, and `onSaved({ chatId, artifacts })` hears what a turn saved.
 */
class TurnDeliverables {
  constructor({ chats, history, sharedThread, upload, macOnly = () => false, onSaved = () => {}, home = os.homedir(), readFile = fs.promises.readFile, log = (message, error) => console.warn(`[turn-deliverables] ${message}:`, error?.message ?? error) }) {
    Object.assign(this, { chats, history, sharedThread, upload, macOnly, onSaved, home, readFile, log });
    this.saved = new Set();
  }

  /** Saves what the turn that just synced (`{ sessionId, nativeId }`) delivered; resolves with the saved artifacts. */
  async turnSynced({ sessionId, nativeId } = {}) {
    if (this.unsupported || this.macOnly() || !sessionId || !nativeId) return [];
    const chat = this.chats().find((entry) => entry.cliSessionId === nativeId);
    const thread = chat ? this.sharedThread(chat) : null;
    if (!thread || thread.sessionId !== sessionId) return [];
    const artifacts = [];
    for (const file of turnDeliverables(this.history(chat.chatId), { folder: chat.folder, home: this.home })) {
      const version = [chat.chatId, file.path, file.size, file.mtimeMs];
      const key = JSON.stringify(version);
      if (this.saved.has(key)) continue;
      try {
        const read = await this.readFile(file.path);
        if (read.length !== file.size) continue;
        const bytes = isPage(file.mediaType) ? await pageWithImages(read, file.path, { home: this.home, readFile: this.readFile }) : read;
        const artifact = await this.upload({ name: file.name, mediaType: file.mediaType, bytes, sessionId }, { requestId: requestIdFor(...version) });
        this.saved.add(key);
        if (artifact?.sessionId !== sessionId) {
          this.unsupported = true;
          this.log("the platform does not save files into a conversation yet", artifact?.id ?? null);
          break;
        }
        artifacts.push(artifact);
      } catch (error) {
        this.log(`could not save ${file.name}`, error);
      }
    }
    if (artifacts.length) this.onSaved({ chatId: chat.chatId, artifacts });
    return artifacts;
  }
}

module.exports = { TurnDeliverables, turnDeliverables, pageWithImages, requestIdFor, MAX_BYTES };

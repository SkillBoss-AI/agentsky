"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs/promises");
const path = require("node:path");

const MAX_FILE_BYTES = 32 * 1024 * 1024;

/** A name that stays one path segment: no separators, no leading dot, at most 120 characters. */
function safeName(name) {
  const cleaned = String(name || "file").replace(/[/\\\0]/g, "_").replace(/^\.+/, "").trim().slice(0, 120);
  return cleaned || "file";
}

/**
 * Makes one attachment readable by an agent running on this Mac and answers with where it is.
 * A file that already has a path on this Mac stays where it is. A pasted file has no path, so its
 * bytes are written under a folder of `root` kept for that chat. The answer's `id` lets the composer drop it once sent.
 */
async function stageLocalAttachment(root, { chatId, path: given, name, bytes } = {}) {
  if (typeof chatId !== "string" || !chatId || chatId.length > 300) throw new Error("That chat is no longer on this Mac.");
  const id = crypto.randomUUID();
  if (typeof given === "string" && given) {
    if (!path.isAbsolute(given)) throw new Error("That file has no full path on this Mac.");
    const stat = await fs.stat(given).catch(() => null);
    if (!stat?.isFile()) throw new Error(`${path.basename(given)} is not a file on this Mac.`);
    return { id, name: path.basename(given), path: given };
  }
  const data = bytes instanceof Uint8Array ? bytes : bytes instanceof ArrayBuffer ? new Uint8Array(bytes) : null;
  const label = safeName(name);
  if (!data || data.length === 0) throw new Error(`${label} is empty`);
  if (data.length > MAX_FILE_BYTES) throw new Error(`${label} is larger than 32 MB`);
  // One folder per chat, named by a digest so any chat id stays a single safe segment.
  const directory = path.join(root, crypto.createHash("sha256").update(chatId).digest("hex").slice(0, 16));
  await fs.mkdir(directory, { recursive: true, mode: 0o700 });
  const target = path.join(directory, `${id.slice(0, 8)}-${label}`);
  await fs.writeFile(target, data, { mode: 0o600, flag: "wx" });
  return { id, name: label, path: target };
}

module.exports = { stageLocalAttachment, MAX_FILE_BYTES };

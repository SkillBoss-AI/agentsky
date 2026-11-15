"use strict";

const fs = require("node:fs");

const UPLOAD_EXPIRES_SECONDS = 86_400;
const CHUNK_ATTEMPTS = 6;
const refuse = (code, message) => Object.assign(new Error(message), { code });

/** Upload a held archive through the existing private Files resumable protocol. */
async function uploadPersonalFile(api, packed, name, mimeType, context) {
  const extension = mimeType === "application/zip" ? "zip" : mimeType === "application/x-ndjson" ? "jsonl" : "tar.gz";
  const session = await api.request("POST", "/files/uploads", { filename: `${name}.${extension}`, size_bytes: packed.size, mime_type: mimeType, expires_in_seconds: UPLOAD_EXPIRES_SECONDS }, context.options(null));
  context.assert();
  if (!Number.isSafeInteger(session.chunk_size) || session.chunk_size <= 0) throw refuse("upload_failed", "The folder upload returned an invalid chunk size.");
  const fd = fs.openSync(packed.archive, "r");
  try {
    let offset = 0;
    let failures = 0;
    while (offset < packed.size) {
      const length = Math.min(session.chunk_size, packed.size - offset);
      const chunk = Buffer.alloc(length);
      let read = 0;
      while (read < length) {
        const bytes = fs.readSync(fd, chunk, read, length - read, offset + read);
        if (bytes === 0) throw refuse("upload_failed", "The folder archive ended before its expected size.");
        read += bytes;
      }
      let response;
      try {
        response = await context.fetch(session.upload_url, { method: "PUT", headers: { "content-range": `bytes ${offset}-${offset + length - 1}/${packed.size}` }, body: chunk });
      } catch (error) {
        if (error?.code === "required_action" || ++failures >= CHUNK_ATTEMPTS) throw error;
        continue;
      }
      if (response.status === 200 || response.status === 201) break;
      if (response.status === 308) {
        const range = response.headers.get("range")?.match(/^bytes=0-(\d+)$/);
        const next = range ? Number(range[1]) + 1 : offset + length;
        if (!Number.isSafeInteger(next) || next > packed.size) throw refuse("upload_failed", "The folder upload returned an invalid byte position.");
        if (next <= offset) {
          if (++failures >= CHUNK_ATTEMPTS) throw refuse("upload_failed", "The folder upload stopped making progress.");
          continue;
        }
        offset = next;
        failures = 0;
        continue;
      }
      if ((response.status >= 500 || response.status === 429) && ++failures < CHUNK_ATTEMPTS) continue;
      throw Object.assign(refuse("upload_failed", `The folder upload was refused (${response.status}).`), { status: response.status });
    }
  } finally {
    fs.closeSync(fd);
  }
  const file = await api.request("POST", `/files/uploads/${encodeURIComponent(session.id)}/complete`, undefined, context.options(null));
  context.assert();
  if (typeof file?.id !== "string") throw refuse("upload_failed", "The folder upload did not finish.");
  return file.id;
}

module.exports = { uploadPersonalFile };

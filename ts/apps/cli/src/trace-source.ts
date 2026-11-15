// Lossless source retention for trace sync. The searchable library is a preview;
// this redacted JSONL archive is the source of truth in the existing file store.
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, closeSync, existsSync, fsyncSync, mkdirSync, openSync, realpathSync, renameSync, rmSync, statSync } from "node:fs";
import { once } from "node:events";
import { basename, dirname, join, resolve } from "node:path";
import { createGunzip } from "node:zlib";
import { redactImportLine, UnsafeImportError } from "@agent/spec";

export const SOURCE_CAPTURE_VERSION = 2;

/** Nonsecret endpoint identity for archive/queue binding, never a request URL. */
export function canonicalSourceApiBase(value: string): string {
  const url = new URL(value);
  url.username = ""; url.password = ""; url.search = ""; url.hash = "";
  return url.toString().replace(/\/$/, "");
}

export type SourceSession = { harness: string; sessionId: string; files: string[]; signature?: string; trace?: { source_files?: string[]; source_gaps?: string[] } };
export type SourceSnapshot = { path: string; sha256: string; bytes: number; records: number; sourceFiles: number; complete: boolean; gaps: string[] };

/** Keep every record, including system prompts, reasoning, intermediate tool
 * responses and attachment fields. Invalid/unsafe records fail the upload;
 * they are never silently skipped or sent without redaction. */
export async function captureTraceSource(
  session: SourceSession, directory: string, context?: { workspace: string; apiBase: string },
): Promise<SourceSnapshot> {
  const originals = session.trace?.source_files;
  const files = originals?.length ? originals : session.files;
  // A cached/imported trace is data, not authority to read an arbitrary path.
  // Only its own native file or the collector's same-session sidecar is valid.
  for (const file of files) {
    const allowed = session.files.some((collected) => resolve(file) === resolve(collected)
      || (resolve(file) === resolve(collected.replace(/\.json$/, ".source.jsonl"))
        && dirname(realpathSync(file)) === dirname(realpathSync(collected))));
    if (!allowed) throw new Error("Source reference is outside this collected session.");
  }
  const gaps = [...(session.trace?.source_gaps ?? []), ...(session.trace && !originals?.length ? ["Only the collector-normalized export is available; original source records were not retained."] : [])];
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const key = createHash("sha256").update(`${session.harness}\0${session.sessionId}`).digest("hex");
  const temporary = join(directory, `${key}.pending`);
  const output = createWriteStream(temporary, { mode: 0o600 });
  // Keep stream errors observable even before a backpressure wait.
  let streamError: Error | undefined;
  output.on("error", (error) => { streamError = error; });
  const hash = createHash("sha256");
  let bytes = 0, records = 0;
  const write = async (value: unknown) => {
    const line = `${JSON.stringify(value)}\n`;
    hash.update(line); bytes += Buffer.byteLength(line);
    if (!output.write(line)) await once(output, "drain");
    if (streamError) throw streamError;
  };
  // Keep the source JSON as text. Parsing into JS values before masking or
  // serializing again would round large numbers and collapse duplicate keys.
  // The import redactor preserves those tokens and masks credentials only.
  const redact = (text: string) => {
    const safe = redactImportLine(text, { requireStructured: true, preserveTraceSessionIds: true, expectedTraceSessionId: session.sessionId }).line;
    JSON.parse(safe); // Validation only; the parsed value never becomes the archive.
    return safe;
  };
  let omitted = 0;
  const writeRecord = async (sourceFile: number, text: string) => {
    let safe: string;
    try { safe = redact(text); }
    catch (error) {
      if (!(error instanceof UnsafeImportError)) throw error;
      omitted++;
      await write({ source_file: sourceFile, omitted_record: { reason: "redaction_not_provable" } });
      return;
    }
    await write({ source_file: sourceFile, record_json: safe });
    records++;
  };
  try {
    await write({ format: `agentsky.trace-source/v${SOURCE_CAPTURE_VERSION}`, record_encoding: "json-text", harness: session.harness, session_id: session.sessionId,
      ...(context ? { workspace: context.workspace, api_base: canonicalSourceApiBase(context.apiBase), source_signature: session.signature } : {}),
      redacted_before_upload: true, representation: session.trace && !originals?.length ? "collector-normalized" : "native", source_files: files.length, gaps });
    for (const [index, file] of files.entries()) {
      const before = statSync(file);
      const sourceHash = createHash("sha256");
      for await (const chunk of createReadStream(file)) sourceHash.update(chunk);
      await write({ source_file: index, name: basename(file), source_sha256: sourceHash.digest("hex"), source_bytes: before.size });
      const raw = createReadStream(file);
      const input = file.endsWith(".gz") ? raw.pipe(createGunzip()) : raw;
      const decoder = new TextDecoder("utf-8", { fatal: true });
      async function* textChunks() {
        for await (const chunk of input) yield decoder.decode(chunk as Uint8Array, { stream: true });
        yield decoder.decode();
      }
      try {
        if (/\.json(?:\.gz)?$/.test(file)) {
          let text = "";
          for await (const chunk of textChunks()) text += chunk;
          await writeRecord(index, text);
        } else {
          let pending = "";
          const recordLine = async (line: string) => {
            if (!line.trim()) return;
            await writeRecord(index, line);
          };
          for await (const chunk of textChunks()) {
            pending += chunk;
            let newline: number;
            while ((newline = pending.indexOf("\n")) !== -1) {
              await recordLine(pending.slice(0, newline));
              pending = pending.slice(newline + 1);
            }
          }
          await recordLine(pending);
        }
      } finally { raw.destroy(); input.destroy(); }
      const after = statSync(file);
      if (before.size !== after.size || before.mtimeMs !== after.mtimeMs) throw new Error("Transcript changed while capturing; retry on the next sync.");
    }
    if (omitted) gaps.push(`${omitted} record${omitted === 1 ? "" : "s"} omitted: redaction could not be proven safe.`);
    await write({ capture_summary: { records, complete: gaps.length === 0, gaps } });
    output.end(); await once(output, "finish");
    const descriptor = openSync(temporary, "r");
    try { fsyncSync(descriptor); } finally { closeSync(descriptor); }
    const sha256 = hash.digest("hex");
    const path = join(directory, `${sha256}.jsonl`);
    if (existsSync(path)) rmSync(temporary);
    else renameSync(temporary, path);
    const parent = openSync(directory, "r");
    try { fsyncSync(parent); } finally { closeSync(parent); }
    return { path, sha256, bytes, records, sourceFiles: files.length, complete: gaps.length === 0, gaps };
  } catch (error) {
    output.destroy(); rmSync(temporary, { force: true }); throw error;
  }
}

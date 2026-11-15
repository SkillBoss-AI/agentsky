// DSH (DeepSeek Harness) stores each session as a zstd-compressed JSONL file:
//   ~/.dsh/sessions/<encoded-cwd>/<session-id>/session.jsonl.zstd
//
// Each line in the decompressed JSONL is one event:
//   { type:"session",          id, createdAt, cwd, delegationDepth, parentSession? }
//   { type:"user/message",     seq, time, data:{content:[{type:"text",text}], role, id} }
//   { type:"assistant/message",seq, time, data:{turn,step,message:{role,content,id},usage?} }
//       content blocks: {type:"text",text} | {type:"reasoning",text}
//   { type:"tool/call",        seq, time, data:{callId,name,arguments} }
//   { type:"tool/result",      seq, time, data:{message:{content:[{type:"tool-result",
//       toolCallId,content:[{type:"text",text}],isError}]}} }
//   (other event types are structural markers and are skipped)
//
// Uses Node's built-in zstd (22.15+), or the `zstd` CLI on older Nodes.
// Performance: large sessions have 100k+ lines but only a small fraction are relevant.
// We fast-path by reading the type value directly from the raw line before JSON.parse.

import fs from "node:fs";
import { constants as bufferConstants } from "node:buffer";
import zlib from "node:zlib";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { FORMAT } from "../normalize.mjs";

// The synchronous parser needs a Buffer; exceeding the runtime limit is an error, never a partial session.
const MAX_BUF = bufferConstants.MAX_LENGTH;
// Only these event types carry data we need; everything else (hook/invoked, reasoning-chunks, etc.) is skipped.
const KEEP = new Set(["session", "user/message", "assistant/message", "tool/call", "tool/result"]);
// All DSH JSONL lines start with this prefix; type value starts at character index 9.
const TYPE_PREFIX = '{"type":"';

// DSH appends a zstd frame per write. Node's zstdDecompressSync stops after the first frame, so prefer the zstd CLI
// and, without it, decompress frame by frame (split at the frame magic; a false split just merges with the next piece).
const MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd]);
let hasCli = null;
function decompress(zstdFile) {
  if (hasCli !== false) {
    try { return execFileSync("zstd", ["-d", "-c", zstdFile], { stdio: ["ignore", "pipe", "ignore"], maxBuffer: MAX_BUF }); }
    catch (e) { if (e.code !== "ENOENT") throw new Error(`Cannot decompress DSH session: ${e.message}`); hasCli = false; }
  }
  if (!zlib.zstdDecompressSync) throw new Error("Reading DSH sessions requires Node with zstd support or the zstd command.");
  const buf = fs.readFileSync(zstdFile), out = [];
  let start = 0, pending = null;
  for (let i = buf.indexOf(MAGIC, 1); start < buf.length; i = buf.indexOf(MAGIC, i + 1)) {
    const end = i < 0 ? buf.length : i;
    const piece = pending ? Buffer.concat([pending, buf.subarray(start, end)]) : buf.subarray(start, end);
    try { out.push(zlib.zstdDecompressSync(piece)); pending = null; } catch { pending = piece; }
    start = end;
    if (i < 0) break;
  }
  if (pending) throw new Error("DSH session contains an incomplete or unreadable zstd frame.");
  return out.length ? Buffer.concat(out) : null;
}

function text(content) {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map((p) => (typeof p === "string" ? p : p?.type === "text" ? (p.text ?? "") : "")).filter(Boolean).join("\n");
  return "";
}

function* sessionsFromGroupDir(groupDir) {
  let sessIds; try { sessIds = fs.readdirSync(groupDir, { withFileTypes: true }); } catch { return; }
  for (const e of sessIds) {
    if (!e.isDirectory()) continue;
    const zstdPath = path.join(groupDir, e.name, "session.jsonl.zstd");
    if (!fs.existsSync(zstdPath)) continue;
    const buf = decompress(zstdPath);
    if (!buf) continue;

    const messages = [];
    const callNames = new Map();
    let sessionId = e.name, cwd = "", createdAt = null, parentSession = null, model = "";

    for (const line of buf.toString("utf8").split("\n")) {
      // Fast-path: extract the type value at a fixed offset before paying for JSON.parse.
      // All DSH lines start with {"type":"<value>", so the value begins at index 9.
      if (line.length < 10 || !line.startsWith(TYPE_PREFIX)) continue;
      const q = line.indexOf('"', 9);
      if (q < 0) continue;
      const type = line.slice(9, q);
      if (!KEEP.has(type)) continue;
      let ev; try { ev = JSON.parse(line); } catch { continue; }
      const { data = {}, time } = ev;
      const ts = time ? new Date(typeof time === "number" ? time : time).toISOString() : undefined;

      if (type === "session") {
        sessionId = ev.id || sessionId;
        cwd = ev.cwd || "";
        createdAt = ev.createdAt ? new Date(ev.createdAt).toISOString() : null;
        parentSession = ev.parentSession || null;
        continue;
      }
      if (type === "user/message") {
        const t2 = text(data.content);
        if (t2) messages.push({ role: "user", ts, text: t2 });
      } else if (type === "assistant/message") {
        const msg = data.message ?? {};
        model ||= msg.model || "";
        const content = Array.isArray(msg.content) ? msg.content : [];
        const t2 = content.filter((p) => p?.type === "text").map((p) => p.text ?? "").join("\n");
        const thinking = content.filter((p) => p?.type === "reasoning").map((p) => p.text ?? "").join("\n");
        if (t2 || thinking) messages.push({ role: "assistant", ts, text: t2, ...(thinking ? { thinking } : {}) });
        // Record usage
        if (data.usage) { /* usage is per-turn; aggregate if needed */ }
      } else if (type === "tool/call") {
        const id = data.callId ?? "";
        const name = data.name ?? "";
        let input = data.arguments ?? {};
        if (typeof input === "string") { try { input = JSON.parse(input); } catch { /* keep */ } }
        callNames.set(id, name);
        const last = messages[messages.length - 1];
        const call = { id, name, input };
        if (last?.role === "assistant" && !last.text) (last.tool_calls ||= []).push(call);
        else messages.push({ role: "assistant", ts, text: "", tool_calls: [call] });
      } else if (type === "tool/result") {
        const msg = data.message ?? {};
        const content = Array.isArray(msg.content) ? msg.content : [];
        for (const p of content) {
          if (p?.type !== "tool-result") continue;
          const id = p.toolCallId ?? "";
          const out = text(p.content);
          messages.push({ role: "tool", ts, tool_use_id: id, tool_name: callNames.get(id), is_error: !!p.isError, text: out });
        }
      }
    }

    yield {
      format: FORMAT, harness: "dsh", session_id: sessionId, model, title: "", started_at: createdAt, ended_at: null, cwd,
      ...(parentSession ? { parent_session_id: parentSession } : {}), source: zstdPath, raw_source: buf.toString("utf8"), messages,
    };
  }
}

export default {
  id: "dsh",
  name: "DeepSeek Harness (DSH)",
  kind: "local",
  roots: (home) => [path.join(home, ".dsh", "sessions")],
  *collect(root) {
    let groups; try { groups = fs.readdirSync(root, { withFileTypes: true }); } catch { return; }
    for (const g of groups) {
      if (!g.isDirectory()) continue;
      yield* sessionsFromGroupDir(path.join(root, g.name));
    }
  },
};

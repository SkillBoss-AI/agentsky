// Source registry. Every agent is one self-contained module in this folder; nothing else needs to know about it.
//
// A module default-exports:
//   {
//     id:   "gemini-cli",            // written as trace.harness; also the folder name under ~/.trace-market/sources/
//     name: "Gemini CLI",
//     kind: "native" | "local" | "export",
//       native: the scan reads its files in place (Claude Code, Codex, Cursor agent transcripts, Hermes) — roots only
//       local:  found on this computer in its own format; collect() converts it to trace/v1 files
//       export: a file the person downloads from a cloud service (claude.ai, ChatGPT, Muse…); import converts it
//     roots(home) -> string[]        // native/local: where it lives on this computer (missing paths are fine)
//     sniff(listing) -> boolean      // export: listing = { names: string[], read(name) -> string } over the zip or folder
//     *collect(input, ctx) -> trace/v1 sessions   // local: input is one existing root; export: the zip, folder or file
//   }
//
// A session is { format: "trace/v1", harness, session_id, model, title, started_at, ended_at, cwd, messages[] } where a
// message is user {text, attachments?} | assistant {text, thinking?, tool_calls?: [{id, name, input}]} | tool
// {tool_use_id, tool_name, is_error, text}. Keep everything the source recorded; scrubbing happens later, on upload.

import fs from "node:fs";
import { createHash } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
let cache = null;

export async function loadSources() {
  if (cache) return cache;
  const files = fs.readdirSync(HERE).filter((f) => f.endsWith(".mjs") && !f.startsWith("_") && f !== "index.mjs").sort();
  cache = [];
  for (const f of files) {
    const m = (await import(pathToFileURL(path.join(HERE, f)).href)).default;
    if (m?.id && m.kind) cache.push(m);
  }
  return cache;
}

/** Zip or folder as { names, read } so an export adapter can sniff without unpacking everything. */
export function listing(input) {
  const st = fs.statSync(input);
  if (st.isDirectory()) {
    const names = [];
    const walk = (d, rel) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const r = rel ? `${rel}/${e.name}` : e.name; if (e.isDirectory()) walk(path.join(d, e.name), r); else names.push(r); } };
    walk(input, "");
    return { names, read: (n) => fs.readFileSync(path.join(input, n), "utf8") };
  }
  if (/\.zip$/i.test(input)) {
    const names = execFileSync("unzip", ["-Z1", input], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 }).split("\n").filter((n) => n && !n.endsWith("/"));
    return { names, read: (n) => execFileSync("unzip", ["-p", input, n], { encoding: "utf8", maxBuffer: 2 * 1024 ** 3 }) };
  }
  return { names: [path.basename(input)], read: () => fs.readFileSync(input, "utf8") };
}

/** Write sessions as <dir>/<id>/<session_id>.json; unchanged sessions are not rewritten. */
export function writeSessions(sessions, dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  let written = 0, total = 0;
  for (const s of sessions) {
    if (!Array.isArray(s?.messages)) continue;
    total++;
    const name = String(s.session_id || "").replace(/[^\w.-]+/g, "_").slice(0, 120) || `session-${total}`;
    const p = path.join(dir, `${name}.json`);
    // Adapters keep original session records separate from the searchable projection.
    // Each sidecar belongs to this session; never persist a whole multi-session database.
    let sourceFiles = s.source_files;
    let sourceSha256;
    if (typeof s.raw_source === "string") {
      const sourcePath = path.join(dir, `${name}.source.jsonl`);
      if (!fs.existsSync(sourcePath) || fs.readFileSync(sourcePath, "utf8") !== s.raw_source) {
        fs.writeFileSync(sourcePath, s.raw_source, { mode: 0o600 });
      }
      sourceFiles = [sourcePath];
      sourceSha256 = createHash("sha256").update(s.raw_source).digest("hex");
    }
    const { raw_source: _raw, ...projection } = s;
    const body = JSON.stringify({ format: "trace/v1", ...projection, ...(sourceFiles ? { source_files: sourceFiles } : {}), ...(sourceSha256 ? { source_sha256: sourceSha256 } : {}) });
    if (fs.existsSync(p) && fs.readFileSync(p, "utf8") === body) continue;
    fs.writeFileSync(p, body, { mode: 0o600 });
    written++;
  }
  return { total, written };
}

function fingerprint(root) {
  // Cheap change detector: file count, sizes and newest mtime through four directory levels.
  let newest = 0, count = 0, bytes = 0;
  const visit = (p, depth) => { let st; try { st = fs.statSync(p); } catch { return; } newest = Math.max(newest, st.mtimeMs); count++; bytes += st.size; if (st.isDirectory() && depth < 4) { let ents = []; try { ents = fs.readdirSync(p); } catch {} for (const e of ents) visit(path.join(p, e), depth + 1); } };
  visit(root, 0);
  // SQLite commits may update only its WAL while the database file is unchanged.
  if (!fs.statSync(root).isDirectory()) visit(`${root}-wal`, 0);
  return `${count}:${newest}:${bytes}`;
}

/** Run every local adapter whose data exists; convert into <sourcesDir>/<id>/. Skips roots unchanged since last time. */
export async function collectLocal(sourcesDir, { home = os.homedir(), only = null, force = false, log = () => {} } = {}) {
  const statePath = path.join(sourcesDir, ".collect-state.json");
  let state = {}; try { state = JSON.parse(fs.readFileSync(statePath, "utf8")); } catch {}
  const report = [];
  for (const src of await loadSources()) {
    if (typeof src.collect !== "function" || src.kind === "export" || (only && !only.includes(src.id))) continue;
    const roots = (src.roots?.(home) ?? []).filter((r) => fs.existsSync(r));
    for (const root of roots) {
      const fp = fingerprint(root), key = `${src.id}:${root}`;
      if (!force && state[key] === fp) { report.push({ id: src.id, root, skipped: "unchanged" }); continue; }
      try {
        const res = writeSessions(src.collect(root, { home }), path.join(sourcesDir, src.id));
        state[key] = fp;
        report.push({ id: src.id, root, ...res });
      } catch (e) {
        report.push({ id: src.id, root, error: e.message });
        log(`${src.name}: ${e.message}`);
      }
    }
  }
  fs.mkdirSync(sourcesDir, { recursive: true, mode: 0o700 });
  fs.writeFileSync(statePath, JSON.stringify(state), { mode: 0o600 });
  return report;
}

/** Recognise a downloaded export and convert it into <sourcesDir>/<id>/. `as` forces an adapter. */
export async function importExport(input, sourcesDir, { as = null } = {}) {
  const sources = (await loadSources()).filter((s) => s.kind === "export");
  const l = listing(input);
  const src = as ? sources.find((s) => s.id === as) : sources.find((s) => { try { return s.sniff(l); } catch { return false; } });
  if (!src) return { error: `not a supported export. Supported: ${sources.map((s) => s.id).join(", ")}` };
  return { id: src.id, name: src.name, ...writeSessions(src.collect(input, { listing: l }), path.join(sourcesDir, src.id)) };
}

/** One row per known agent: is it on this computer, and where. */
export async function describeSources(home = os.homedir()) {
  return (await loadSources()).map((s) => ({ id: s.id, name: s.name, kind: s.kind, found: (s.roots?.(home) ?? []).filter((r) => fs.existsSync(r)) }));
}

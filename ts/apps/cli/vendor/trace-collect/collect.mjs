// The trace collector as a library: every agent in, one format out, any destination.
//
//   sources (lib/sources/*.mjs)  →  collect / import  →  trace/v1 sessions  →  sinks (lib/sinks/*.mjs)
//
// Nothing here knows about AgentGold or AgentSky; those are sinks. Any product that wants every agent's sessions
// imports this module (zero dependencies, Node 22) instead of writing its own readers.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { loadSources, collectLocal, importExport, describeSources } from "./sources/index.mjs";
import { normalizeAny } from "./normalize.mjs";
import { createScrubber } from "./scrub.mjs";

export { loadSources, describeSources };

const HOME = os.homedir();
/** Where converted sessions live. Shared with the AgentGold CLI so one conversion serves every destination. */
export const STORE = path.join(process.env.TRACE_MARKET_HOME || path.join(HOME, ".trace-market"), "sources");

export const collect = (opts = {}) => collectLocal(STORE, opts);
export const importFile = (input, opts = {}) => importExport(path.resolve(input), STORE, opts);

/** Every session on this computer, normalized: native agent folders read in place plus everything converted into STORE. */
export async function* sessions({ harness = null, since = 0, minBytes = 0, children = false } = {}) {
  // With a harness filter, only open the folders those agents write to.
  const natives = (await loadSources()).filter((s) => s.kind === "native" && (!harness || harness.includes(s.id)));
  const converted = harness ? harness.map((h) => path.join(STORE, h)) : [STORE];
  const roots = natives.flatMap((s) => s.roots(HOME)).filter((d) => fs.existsSync(d));
  const files = [];
  const walk = (d) => { let ents; try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { return; } for (const e of ents) { const p = path.join(d, e.name); if (e.isDirectory()) { if (e.name !== "subagents") walk(p); } else if (/\.jsonl?$/.test(e.name) && !e.name.startsWith(".") && !e.name.endsWith(".source.jsonl")) files.push(p); } };
  for (const r of [...roots, ...converted]) walk(r);
  for (const f of files) {
    let st; try { st = fs.statSync(f); } catch { continue; }
    if (st.size < minBytes || (since && st.mtimeMs < since)) continue;
    let t; try { t = normalizeAny(fs.readFileSync(f, "utf8"), f); } catch { continue; }
    if (harness && !harness.includes(t.harness)) continue;
    if (t.parent_session_id && !children) continue; // children travel with their parent unless a sink wants them on their own
    yield { file: f, trace: t, id: t.native_session_id || t.session_id };
  }
}

/** One scrubber per run, configured from the AgentGold config when present so both destinations redact the same names. */
export function scrubberFor(extra = {}) {
  let redact = {};
  try { redact = JSON.parse(fs.readFileSync(path.join(path.dirname(STORE), "config.json"), "utf8")).redact ?? {}; } catch {}
  const names = [...new Set([...(redact.names ?? []), os.userInfo().username, ...(extra.names ?? [])])].filter((s) => s && s.length >= 3);
  return createScrubber({ ...redact, names, terms: [...(redact.terms ?? []), ...(extra.terms ?? [])] });
}

const SINKS = path.join(path.dirname(fileURLToPath(import.meta.url)), "sinks");
export async function loadSinks() {
  const out = [];
  for (const f of fs.readdirSync(SINKS).filter((f) => f.endsWith(".mjs") && !f.startsWith("_")).sort()) {
    const m = (await import(pathToFileURL(path.join(SINKS, f)).href)).default;
    if (m?.id && typeof m.push === "function") out.push(m);
  }
  return out;
}

/** Send sessions to one destination. A sink gets raw sessions plus `scrub`; it must scrub before anything leaves the computer. */
export async function push(sinkId, opts = {}) {
  const sink = (await loadSinks()).find((s) => s.id === sinkId);
  if (!sink) throw new Error(`unknown destination ${sinkId}; available: ${(await loadSinks()).map((s) => s.id).join(", ")}`);
  const ready = await sink.ready?.(opts);
  if (ready && !ready.ok) return { sink: sink.id, error: ready.why };
  const sc = scrubberFor(opts.redact);
  const harness = opts.harness ?? sink.defaultHarness?.(opts) ?? null;
  const skip = new Set(sink.skipHarness?.(opts) ?? []);
  const list = [];
  for await (const s of sessions({ harness, since: opts.since || 0, children: !!sink.children })) if (!skip.has(s.trace.harness)) list.push(s);
  return { sink: sink.id, ...(await sink.push(list, { ...opts, scrub: (v) => sc.scrub(v), report: sc.report })) };
}

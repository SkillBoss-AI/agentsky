"use strict";

const fs = require("node:fs/promises");
const path = require("node:path");

/** The most matches one search answers, as in a cloud chat's workspace search. */
const MAX_RESULTS = 50;
/** The longest query a search takes. */
const MAX_QUERY = 200;
/** Folders never entered, besides every hidden one: installed dependencies and caches. */
const SKIPPED_DIRS = new Set(["node_modules", "bower_components", "__pycache__", "venv", "vendor"]);
const SCAN = 1000;
const VISIT = 50_000;

function rank(match, wanted) {
  if (!wanted) return 1;
  const name = match.name.toLowerCase();
  if (name.startsWith(wanted)) return 3;
  return name.includes(wanted) ? 2 : 1;
}

/**
 * Files and folders under `folder` whose path relative to it contains `query`, ignoring case, the way a cloud chat's
 * workspace search answers them: walked breadth first, hidden entries and `SKIPPED_DIRS` never entered, symbolic links
 * never followed or listed, at most 1,000 matches or 50,000 entries read. The best `limit` (at most 50) come back: a
 * name that starts with the query, one that contains it, a path that does, then the shallower, then by path. An empty
 * query answers everything, nearest the folder first. Paths use "/" and are relative to `folder`.
 */
async function searchLocalFolder(folder, query = "", { limit = MAX_RESULTS } = {}) {
  const wanted = String(query ?? "").toLowerCase();
  if (wanted.includes("\0") || wanted.length > MAX_QUERY) throw Object.assign(new Error("That search cannot be run."), { code: "invalid_query" });
  if (typeof folder !== "string" || !path.isAbsolute(folder)) return { matches: [], truncated: false };
  const found = [];
  const queue = [""];
  let seen = 0;
  let more = false;
  while (queue.length && !more) {
    const here = queue.shift();
    let entries;
    try { entries = await fs.readdir(here ? path.join(folder, ...here.split("/")) : folder, { withFileTypes: true }); } catch { continue; }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of entries) {
      if (entry.name.startsWith(".")) continue;
      if (++seen > VISIT) { more = true; break; }
      const relative = here ? `${here}/${entry.name}` : entry.name;
      let type;
      if (entry.isDirectory()) {
        if (SKIPPED_DIRS.has(entry.name)) continue;
        queue.push(relative);
        type = "directory";
      } else if (entry.isFile()) type = "file";
      else continue;
      if (!relative.toLowerCase().includes(wanted)) continue;
      if (found.length >= SCAN) { more = true; break; }
      found.push({ path: relative, name: entry.name, type });
    }
  }
  const depth = (match) => match.path.split("/").length;
  const ranked = found
    .map((match) => ({ match, score: rank(match, wanted) }))
    .sort((a, b) => b.score - a.score || depth(a.match) - depth(b.match) || (a.match.path < b.match.path ? -1 : a.match.path > b.match.path ? 1 : 0))
    .map((entry) => entry.match);
  const cap = Math.max(1, Math.min(Number.isInteger(limit) ? limit : MAX_RESULTS, MAX_RESULTS));
  return { matches: ranked.slice(0, cap), truncated: more || ranked.length > cap };
}

module.exports = { searchLocalFolder, MAX_RESULTS, MAX_QUERY, SKIPPED_DIRS };

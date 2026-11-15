"use strict";

// Before a Mac release: does every API path this build calls answer from a service on the live API host?
//
//   node scripts/api-route-probe.js [--base https://api.agentsky.dev/v1] [--list]
//
// It reads the paths from the app's own `api.request("<METHOD>", "<path>")` calls (a `${...}` part becomes a
// placeholder id, a query string is dropped), then sends each one GET without credentials. A routed path answers
// 401 (or 405, or a JSON 404 for the placeholder id); a path the edge does not route falls through to the web app
// and answers its HTML 404 page. Exit 1 names every such path and every 5xx or unreachable one. `--list` prints the
// paths and sends nothing.
//
// 2026-11-11: Mac 0.4.214 called /v1/consumer/market while the edge worker on api.agentsky.dev predated its
// consumer routes, so the Agents page answered "AgentSky had a problem" for hours. See docs/release.md.

const fs = require("node:fs");
const path = require("node:path");
const BRAND = require("../brand");

const SOURCE = path.join(__dirname, "..", "src", "main");
const CALL = /\.request\(\s*"(GET|POST|PUT|PATCH|DELETE)"\s*,\s*(["`])/g;
const PLACEHOLDER = "probe";
const HOLE = "\u0000";

/** The template or string literal starting at `start` (just after its opening quote), with each `${...}` as a hole. */
function literalAt(text, start, quote) {
  let out = "";
  for (let i = start; i < text.length; i += 1) {
    const char = text[i];
    if (char === "\\") { out += text[i + 1] ?? ""; i += 1; continue; }
    if (char === quote) return out;
    if (quote === "`" && char === "$" && text[i + 1] === "{") {
      let depth = 1;
      const from = i + 2;
      i = from;
      while (i < text.length && depth) {
        if (text[i] === "{") depth += 1;
        else if (text[i] === "}") depth -= 1;
        if (depth) i += 1;
      }
      // `${approve ? "approve" : "reject"}` names a fixed segment: probe its first choice.
      const choice = /\?\s*"([\w-]+)"\s*:/.exec(text.slice(from, i));
      out += choice ? choice[1] : HOLE;
      continue;
    }
    out += char;
  }
  return null;
}

/** The API paths called from `source` (one file's text), each as `{ method, path }`, without query strings. */
function callsIn(source) {
  const calls = [];
  for (const match of source.matchAll(CALL)) {
    const literal = literalAt(source, match.index + match[0].length, match[2]);
    if (!literal || !literal.startsWith("/")) continue;
    // A `${...}` that starts a segment is an id; one glued to text before it is a suffix such as `${query}`.
    const bare = literal.replace(/(?<!\/)\u0000+/g, "").replace(/\u0000+/g, PLACEHOLDER).split("?")[0];
    if (bare.length > 1) calls.push({ method: match[1], path: bare });
  }
  return calls;
}

function sourceFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return entry.name.endsWith(".js") ? [full] : [];
  });
}

/** Every distinct path the app calls, sorted. */
function probePaths(dir = SOURCE) {
  const paths = new Set();
  for (const file of sourceFiles(dir)) for (const call of callsIn(fs.readFileSync(file, "utf8"))) paths.add(call.path);
  return [...paths].sort();
}

/**
 * How one answer reads: null when the path is routed, otherwise why it is not. A JSON 404 came from a route handler
 * (the placeholder id is unknown, or the route has no GET); a path no service routes falls through to the web app,
 * whose own 404 is an HTML page.
 */
function verdict(status, contentType = "") {
  if (status === 404 && !/json/i.test(contentType)) return "404: no service answers this path on the API host";
  if (status === 0) return "unreachable";
  if (status >= 500) return `${status}: the service behind this path failed`;
  return null;
}

async function probe({ base, paths, fetchImpl = fetch }) {
  const results = [];
  for (const route of paths) {
    let status = 0;
    let contentType = "";
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const response = await fetchImpl(`${base}${route}`, { method: "GET", redirect: "manual", signal: AbortSignal.timeout(15_000) });
        status = response.status;
        contentType = response.headers.get("content-type") ?? "";
        await response.body?.cancel?.();
      } catch { status = 0; }
      if (status !== 0 && status < 500) break;
    }
    results.push({ path: route, status, problem: verdict(status, contentType) });
  }
  return results;
}

async function main(argv) {
  const at = argv.indexOf("--base");
  const base = (at >= 0 ? argv[at + 1] : BRAND.endpoints?.api ?? "https://api.agentsky.dev/v1").replace(/\/$/, "");
  const paths = probePaths();
  if (argv.includes("--list")) { console.log(paths.join("\n")); return 0; }
  const results = await probe({ base, paths });
  for (const { path: route, status, problem } of results) console.log(`${String(status).padStart(3)} ${route}${problem ? `  <- ${problem}` : ""}`);
  const failed = results.filter((result) => result.problem);
  console.log(`${results.length} paths on ${base}: ${failed.length ? `${failed.length} not served` : "every one served"}`);
  if (failed.length) {
    console.error(`::error::${failed.length} API path(s) this Mac build calls are not served on ${base}: ${failed.map((result) => result.path).join(", ")}. If they are new routes, release the services and the edge worker (docs/release.md) before this Mac build.`);
    return 1;
  }
  return 0;
}

if (require.main === module) main(process.argv.slice(2)).then((code) => process.exit(code), (error) => { console.error(error); process.exit(1); });

module.exports = { callsIn, probePaths, probe, verdict };

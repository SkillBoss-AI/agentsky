"use strict";

/**
 * What a chat's folder needs beyond its files to run in the cloud the way it ran here: the local PostgreSQL
 * databases its `.env` files point at, dumped, and the servers it had listening on this Mac, so the cloud agent can
 * bring both back. Written as `.agentsky-cloud/` beside the folder's files when the folder is stored
 * (`environment-mirror.js`), with a README telling the agent how.
 *
 * A database is dumped only when the server it reaches says it is this machine (`inet_server_addr()` empty, 127.0.0.1
 * or ::1): a tunnel or proxy listening on localhost, such as a Cloud SQL proxy, reaches a server that is not, and is
 * never dumped. Each dump is capped and time-limited; one that is too large or fails is left out and named in the
 * README. Readers take their system calls as arguments so this is tested without real servers.
 */

const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");
const { createHash } = require("node:crypto");
const { execFile, spawn } = require("node:child_process");
const { Transform } = require("node:stream");
const { pipeline } = require("node:stream/promises");

const MAX_DUMP_BYTES = 200 * 1024 ** 2;
const DUMP_TIMEOUT_MS = 120_000;
const ENV_FILE = /(^|\/)\.env(\.[A-Za-z0-9_-]+)?$/;
const POSTGRES_URL = /^postgres(?:ql)?:\/\//i;
const LOCAL_HOSTS = new Set(["", "localhost", "127.0.0.1", "[::1]", "::1"]);

function current(isCurrent) {
  if (!isCurrent()) throw Object.assign(new Error("Device authorization changed before the local service export finished."), { code: "required_action" });
}

function run(command, args, exec, timeout = 10_000, env = process.env, isCurrent = () => true) {
  current(isCurrent);
  return new Promise((resolve, reject) => {
    let child = null;
    let timer = null;
    let settled = false;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      clearInterval(timer);
      error ? reject(error) : resolve(value);
    };
    const check = () => {
      if (settled) return;
      try { current(isCurrent); } catch (error) {
        finish(error);
        child?.kill?.("SIGKILL");
      }
    };
    child = exec(command, args, { timeout, maxBuffer: 4 * 1024 * 1024, env }, (error, stdout) => {
      check();
      finish(null, error ? null : String(stdout));
    });
    if (!settled) timer = setInterval(check, 25);
    check();
  });
}

/** The authorized environment-file names read for local service export. */
function environmentFiles(files) {
  return files.filter((entry) => ENV_FILE.test(entry.path)).slice(0, 50);
}

function unquote(value) {
  const trimmed = value.trim();
  return /^(["']).*\1$/.test(trimmed) ? trimmed.slice(1, -1) : trimmed.replace(/\s+#.*$/, "");
}

/** The local PostgreSQL databases the folder's `.env` files name, one per server and database, with the variable that names each. */
function databaseUrls(folder, files, { isCurrent = () => true } = {}) {
  current(isCurrent);
  const found = new Map();
  for (const file of environmentFiles(files)) {
    current(isCurrent);
    let text;
    try { text = fs.readFileSync(path.join(folder, file.path), "utf8"); } catch { continue; }
    for (const line of text.split("\n")) {
      const match = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
      if (!match) continue;
      const value = unquote(match[2]);
      if (!POSTGRES_URL.test(value)) continue;
      let url;
      try { url = new URL(value); } catch { continue; }
      const database = decodeURIComponent(url.pathname.replace(/^\//, ""));
      if (!LOCAL_HOSTS.has(url.hostname) || !/^[A-Za-z0-9_.-]{1,63}$/.test(database)) continue;
      const key = `${url.hostname || "localhost"}:${url.port || "5432"}/${database}`;
      if (!found.has(key)) found.set(key, { key, url: value, database, port: url.port || "5432", variable: match[1], envFile: file.path });
    }
  }
  return [...found.values()];
}

// Keep secrets out of process arguments and ignore client-only Prisma URL parameters.
function postgresEnv(value) {
  const url = new URL(value);
  return { ...process.env, PGHOST: url.hostname.replace(/^\[|\]$/g, ""), PGPORT: url.port || "5432",
    PGDATABASE: decodeURIComponent(url.pathname.slice(1)), PGUSER: decodeURIComponent(url.username) || process.env.PGUSER || process.env.USER,
    ...(url.password ? { PGPASSWORD: decodeURIComponent(url.password) } : {}),
    PGCONNECT_TIMEOUT: "5", ...(url.searchParams.has("sslmode") ? { PGSSLMODE: url.searchParams.get("sslmode") } : {}),
  };
}

/** Whether the server `url` reaches is this machine, and a cheap signature of its data that changes when rows change. */
async function probe(url, exec, { isCurrent = () => true } = {}) {
  current(isCurrent);
  const out = await run("psql", ["-XAtq", "-v", "ON_ERROR_STOP=1", "-c",
    "SELECT coalesce(host(inet_server_addr()), 'local') || '|' || coalesce((SELECT sum(n_tup_ins + n_tup_upd + n_tup_del) FROM pg_stat_user_tables), 0)"], exec, 10_000, postgresEnv(url), isCurrent);
  current(isCurrent);
  if (!out) return null;
  const [server, changes] = out.trim().split("|");
  return { local: ["local", "127.0.0.1", "::1"].includes(server), signature: changes ?? "0" };
}

/** Dumps one database to `out` as gzipped plain SQL, within the size and time caps; answers its size, or a reason. */
async function dump(url, out, { spawnFn = spawn, maxBytes = MAX_DUMP_BYTES, timeoutMs = DUMP_TIMEOUT_MS, isCurrent = () => true } = {}) {
  current(isCurrent);
  let child;
  let timer;
  let reason = null;
  let authorizationTimer = null;
  try {
    child = spawnFn("pg_dump", ["--no-owner", "--no-privileges", "--format=plain"], { env: postgresEnv(url), stdio: ["ignore", "pipe", "ignore"] });
    const exited = new Promise((resolve, reject) => {
      child.once("error", () => reject(new Error("pg_dump is not installed")));
      child.once("close", (code) => code === 0 ? resolve() : reject(new Error("pg_dump failed")));
    });
    const stop = (why) => {
      reason ??= why;
      child.kill("SIGKILL");
      child.stdout.destroy(new Error(reason));
    };
    timer = setTimeout(() => stop("timed out"), timeoutMs);
    authorizationTimer = setInterval(() => {
      try { current(isCurrent); } catch { stop("Device authorization changed."); }
    }, 25);
    let bytes = 0;
    const limit = new Transform({ transform(chunk, _encoding, done) {
      try { current(isCurrent); } catch (error) { done(error); return; }
      bytes += chunk.length;
      done(bytes > maxBytes ? new Error("too large") : null, chunk);
    } });
    const transfer = pipeline(child.stdout, zlib.createGzip(), limit, fs.createWriteStream(out, { mode: 0o600 }));
    try {
      await Promise.all([exited, transfer]);
      current(isCurrent);
    } catch (error) {
      child.kill("SIGKILL");
      child.stdout.destroy(error);
      await transfer.catch(() => {});
      throw error;
    }
    return { bytes: fs.statSync(out).size };
  } catch (error) {
    child?.kill("SIGKILL");
    fs.rmSync(out, { force: true });
    current(isCurrent);
    return { reason: reason ?? (error.code === "ENOSPC" ? "not enough disk space" : error.message) };
  } finally {
    clearTimeout(timer);
    clearInterval(authorizationTimer);
  }
}

/** The servers listening on this Mac whose process runs in `folder`: their port and command. */
async function listeningServices(folder, exec, { isCurrent = () => true } = {}) {
  current(isCurrent);
  const out = await run("/usr/sbin/lsof", ["-nP", "-iTCP", "-sTCP:LISTEN", "-Fpcn"], exec, 10_000, process.env, isCurrent);
  current(isCurrent);
  if (!out) return [];
  const byPid = new Map();
  let pid = null;
  for (const line of out.split("\n")) {
    if (line.startsWith("p")) { pid = line.slice(1); if (!byPid.has(pid)) byPid.set(pid, { command: null, ports: new Set() }); }
    else if (line.startsWith("c") && pid) byPid.get(pid).command = line.slice(1);
    else if (line.startsWith("n") && pid) { const port = line.match(/:(\d+)$/)?.[1]; if (port) byPid.get(pid).ports.add(Number(port)); }
  }
  const root = path.resolve(folder);
  const pids = [...byPid.keys()].filter((id) => /^\d+$/.test(id)).slice(0, 500);
  if (!pids.length) return [];
  const cwds = new Map();
  let currentPid = null;
  const cwdOutput = await run("/usr/sbin/lsof", ["-a", "-d", "cwd", "-p", pids.join(","), "-Fpn"], exec, 10_000, process.env, isCurrent);
  current(isCurrent);
  for (const line of String(cwdOutput ?? "").split("\n")) {
    if (line.startsWith("p")) currentPid = line.slice(1);
    else if (line.startsWith("n") && currentPid) cwds.set(currentPid, line.slice(1));
  }
  const services = [];
  for (const [id, entry] of byPid) {
    const cwd = cwds.get(id);
    if (!cwd || !(cwd === root || cwd.startsWith(`${root}/`))) continue;
    for (const port of entry.ports) services.push({ port, command: entry.command, folder: path.relative(root, cwd) || "." });
  }
  return services.sort((a, b) => a.port - b.port);
}

function readme({ name, databases, services }) {
  const lines = [
    "# Restoring this folder's local environment",
    "",
    `This folder (\`${name}\`) came from the person's Mac, with what it ran there beyond its files.`,
    "",
  ];
  if (databases.length) {
    lines.push("## Databases", "", "Local PostgreSQL databases its `.env` files point at. Start PostgreSQL, then for each one:", "");
    for (const db of databases) {
      lines.push(db.file
        ? `- \`${db.database}\` (\`${db.variable}\` in \`${db.envFile}\`): \`createdb ${db.database} && gunzip -c .agentsky-cloud/${db.file} | psql ${db.database}\`, then point \`${db.variable}\` at it.`
        : `- \`${db.database}\` (\`${db.variable}\` in \`${db.envFile}\`) was not copied: ${db.reason}.`);
    }
    lines.push("");
  }
  if (services.length) {
    lines.push("## Servers that were running", "", "Start them again from the folder named (the project's own scripts say how):", "");
    for (const service of services) lines.push(`- port ${service.port}: \`${service.command}\` in \`${service.folder}\``);
    lines.push("");
  }
  return `${lines.join("\n")}\n`;
}

/**
 * Writes `.agentsky-cloud/` for `folder` under `outDir`: the dumps of its local databases, `services.json` and a
 * README. Answers the entries written (relative to `outDir`) and a signature of the databases' data, so a store
 * notices rows that changed without any file changing; nothing is written when there is nothing to carry.
 */
async function collect(folder, files, outDir, { name, exec = execFile, spawnFn = spawn, envFolder = folder, isCurrent = () => true } = {}) {
  current(isCurrent);
  const databases = [];
  const signatures = [];
  for (const db of databaseUrls(envFolder, files, { isCurrent }).slice(0, 10)) {
    current(isCurrent);
    const reached = await probe(db.url, exec, { isCurrent });
    current(isCurrent);
    if (!reached) { databases.push({ ...db, reason: "the database could not be reached" }); continue; }
    if (!reached.local) continue;
    signatures.push(`${db.key}=${reached.signature}`);
    const file = `databases/${db.database}-${createHash("sha256").update(db.key).digest("hex").slice(0, 8)}.sql.gz`;
    fs.mkdirSync(path.join(outDir, ".agentsky-cloud", "databases"), { recursive: true });
    const result = await dump(db.url, path.join(outDir, ".agentsky-cloud", file), { spawnFn, isCurrent });
    current(isCurrent);
    databases.push(result.reason ? { ...db, reason: result.reason } : { ...db, file, bytes: result.bytes });
  }
  current(isCurrent);
  const services = await listeningServices(folder, exec, { isCurrent });
  current(isCurrent);
  if (!databases.length && !services.length) return { entries: [], signature: "" };
  fs.mkdirSync(path.join(outDir, ".agentsky-cloud"), { recursive: true });
  fs.writeFileSync(path.join(outDir, ".agentsky-cloud", "services.json"), `${JSON.stringify({ databases: databases.map(({ url: _url, key: _key, ...rest }) => rest), services }, null, 2)}\n`);
  fs.writeFileSync(path.join(outDir, ".agentsky-cloud", "README.md"), readme({ name, databases, services }));
  const entries = [".agentsky-cloud/README.md", ".agentsky-cloud/services.json", ...databases.filter((db) => db.file).map((db) => `.agentsky-cloud/${db.file}`)];
  return { entries, signature: [...signatures, ...services.map((service) => `${service.port}:${service.command}`)].join(",") };
}

module.exports = { collect, environmentFiles, databaseUrls, probe, dump, listeningServices, readme, MAX_DUMP_BYTES };

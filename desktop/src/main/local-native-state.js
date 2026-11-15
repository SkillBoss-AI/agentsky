"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");

const CONFIGURATION = {
  claude_code: ["settings.json", "CLAUDE.md", "agents", "commands", "skills", "plugins"],
  codex: ["config.toml", "AGENTS.md", "AGENTS.override.md", "skills", "plugins", "rules"],
};

/** The app's native transcripts live with its own chat index, outside the terminal histories another profile scans. */
function nativeEnvironment(dataDir, env = process.env) {
  return { ...env,
    CLAUDE_CONFIG_DIR: path.join(dataDir, "local-chats", "native", "claude", ".claude"),
    CODEX_HOME: path.join(dataDir, "local-chats", "native", "codex"),
    CODEX_SQLITE_HOME: path.join(dataDir, "local-chats", "native", "codex"),
  };
}

/** Retain native-resolved configuration inputs while keeping writable native state in the profile. */
function codexConfigurationArgs(config = {}, root, args = []) {
  const projection = Object.create(null);
  const input = value => {
    if (typeof value !== "string" || !path.isAbsolute(value)) throw new Error("The native configuration contains an unresolved resource path.");
    return value;
  };
  const scalarPaths = ["model_instructions_file", "model_catalog_json", "experimental_compact_prompt_file"];
  for (const key of scalarPaths) if (config[key] != null) projection[key] = input(config[key]);
  for (const [name, value] of Object.entries(config.profiles ?? {})) {
    const fields = Object.fromEntries(scalarPaths.filter(key => value?.[key] != null).map(key => [key, input(value[key])]));
    if (Object.keys(fields).length) (projection.profiles ??= Object.create(null))[name] = fields;
  }
  for (const [name, value] of Object.entries(config.agents ?? {})) {
    if (value?.config_file != null) (projection.agents ??= Object.create(null))[name] = { config_file: input(value.config_file) };
  }
  for (const [name, value] of Object.entries(config.model_providers ?? {})) {
    if (value?.auth?.cwd != null) (projection.model_providers ??= Object.create(null))[name] = { auth: { cwd: input(value.auth.cwd) } };
  }
  if (config.skills?.config != null) projection.skills = { config: config.skills.config.map(value => {
    if (value.enabled != null && typeof value.enabled !== "boolean") throw new Error("The native skill configuration is invalid.");
    if (value.name != null && typeof value.name !== "string") throw new Error("The native skill configuration is invalid.");
    return { ...(value.path != null ? { path: input(value.path) } : {}), ...(value.name != null ? { name: value.name } : {}), ...(value.enabled != null ? { enabled: value.enabled } : {}) };
  }) };
  if (config.sandbox_workspace_write?.writable_roots != null) projection.sandbox_workspace_write = { writable_roots: config.sandbox_workspace_write.writable_roots.map(input) };
  for (const exporter of ["exporter", "metrics_exporter", "trace_exporter"]) {
    for (const protocol of ["otlp-http", "otlp-grpc"]) {
      const tls = config.otel?.[exporter]?.[protocol]?.tls;
      const fields = Object.fromEntries(["ca-certificate", "client-certificate", "client-private-key"].filter(key => tls?.[key] != null).map(key => [key, input(tls[key])]));
      if (Object.keys(fields).length) ((projection.otel ??= Object.create(null))[exporter] ??= Object.create(null))[protocol] = { tls: fields };
    }
  }
  const toml = value => typeof value === "string" || typeof value === "boolean" ? JSON.stringify(value)
    : Array.isArray(value) ? `[${value.map(toml).join(",")}]`
    : `{${Object.entries(value).map(([key, nested]) => `${JSON.stringify(key)}=${toml(nested)}`).join(",")}}`;
  return [...Object.entries(projection).flatMap(([key, value]) => ["-c", `${key}=${toml(value)}`]), ...args, "-c", `sqlite_home=${toml(root)}`, "-c", `log_dir=${toml(path.join(root, "log"))}`];
}

function nativeRoot(agent, env, home) {
  return agent === "codex" ? env.CODEX_HOME || path.join(home, ".codex") : env.CLAUDE_CONFIG_DIR || path.join(home, ".claude");
}

/** Create a native directory beneath its profile without following existing directory links. */
function privateDirectory(directory, profile) {
  const relative = path.relative(profile, directory);
  if (path.isAbsolute(relative) || relative.split(path.sep).some(part => part === "..")) throw new Error("The local chat's native directory moved. Choose its original profile.");
  fs.mkdirSync(profile, { recursive: true, mode: 0o700 });
  let current = fs.realpathSync(profile);
  for (const part of relative.split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    const existing = fs.lstatSync(current, { throwIfNoEntry: false });
    if (existing && !existing.isDirectory()) throw new Error("The local chat's native directory moved. Choose its original profile.");
    if (!existing) fs.mkdirSync(current, { mode: 0o700 });
    fs.chmodSync(current, 0o700);
  }
}

function assertHistoryDirectories(root, directories) {
  const pending = directories.map(directory => path.join(root, directory));
  while (pending.length) {
    const file = pending.pop();
    const existing = fs.lstatSync(file, { throwIfNoEntry: false });
    if (!existing) continue;
    if (existing.isSymbolicLink()) throw new Error("The local chat's native history is linked outside its profile. Restore its original directory.");
    if (existing.isDirectory()) for (const name of fs.readdirSync(file)) pending.push(path.join(file, name));
  }
}

function reference(source, target) {
  const existing = fs.lstatSync(target, { throwIfNoEntry: false });
  const original = fs.existsSync(source) ? fs.realpathSync(source) : null;
  if (existing) {
    if (!original && (existing.isFile() || existing.isDirectory())) return;
    if (!existing.isSymbolicLink() || !original || !fs.existsSync(target) || fs.realpathSync(target) !== original) throw new Error(`The local agent's ${path.basename(target)} configuration reference changed. Restore its original configuration.`);
    return;
  }
  if (!original) return;
  fs.symlinkSync(original, target);
}

function sameBytes(left, right, limit = null) {
  const digest = (file, end) => {
    const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
    try {
      const buffer = Buffer.alloc(64 * 1024), hash = crypto.createHash("sha256");
      let count, offset = 0;
      while ((count = fs.readSync(fd, buffer, 0, Math.min(buffer.length, end === null ? buffer.length : end - offset), offset))) {
        hash.update(buffer.subarray(0, count));
        offset += count;
      }
      if (end !== null && offset !== end) throw new Error("The native conversation is incomplete.");
      return hash.digest("hex");
    } finally { fs.closeSync(fd); }
  };
  return digest(left, limit) === digest(right, null);
}

function copyBytes(from, to, limit) {
  const source = fs.openSync(from, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  let target;
  try {
    const size = fs.fstatSync(source).size;
    const end = limit ?? size;
    if (!Number.isSafeInteger(end) || end < 0 || end > size) throw new Error("The native conversation is incomplete.");
    target = fs.openSync(to, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL, 0o600);
    const buffer = Buffer.alloc(64 * 1024);
    let offset = 0;
    while (offset < end) {
      const read = fs.readSync(source, buffer, 0, Math.min(buffer.length, end - offset), offset);
      if (!read) throw new Error("The native conversation changed during migration.");
      let written = 0;
      while (written < read) written += fs.writeSync(target, buffer, written, read - written);
      offset += read;
    }
    fs.fsyncSync(target);
    if (!sameBytes(from, to, limit)) throw new Error("The native conversation changed during migration.");
  } finally { fs.closeSync(source); if (target !== undefined) fs.closeSync(target); }
}

/** Prepare state before spawning, retaining references to the existing configuration and login rather than copying credentials. */
function prepareNativeState(agent, { dataDir, env = process.env, home = os.homedir(), nativeId = null, isolated = false, rolloutPath = null, rolloutPaths = {}, selectedFiles = null, historyEnv = env }) {
  if (!CONFIGURATION[agent]) throw new Error("Unsupported local agent");
  const canonical = nativeEnvironment(dataDir, env);
  const next = { ...canonical };
  const root = nativeRoot(agent, canonical, home);
  const claudeOriginal = nativeRoot("claude_code", env, home);
  const claudeGlobal = path.join(env.CLAUDE_CONFIG_DIR || home, ".claude.json");
  const configurationOwner = [fs.existsSync(claudeOriginal) ? fs.realpathSync(claudeOriginal) : path.resolve(claudeOriginal), path.resolve(claudeGlobal)];
  const context = crypto.createHash("sha256").update(JSON.stringify(configurationOwner)).digest("hex").slice(0, 32);
  next.CLAUDE_CONFIG_DIR = path.join(path.dirname(canonical.CLAUDE_CONFIG_DIR), "contexts", context, ".claude");
  privateDirectory(path.join(canonical.CLAUDE_CONFIG_DIR, "projects"), dataDir);
  assertHistoryDirectories(canonical.CLAUDE_CONFIG_DIR, ["projects"]);
  privateDirectory(root, dataDir);
  for (const engine of Object.keys(CONFIGURATION)) {
    const shared = nativeRoot(engine, env, home);
    const original = fs.existsSync(shared) ? fs.realpathSync(shared) : path.resolve(shared);
    const relative = path.relative(original, fs.realpathSync(root));
    if (!relative || (!relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative))) throw new Error("The app profile must be outside shared native history.");
  }
  for (const engine of Object.keys(CONFIGURATION)) {
    const original = nativeRoot(engine, env, home), owned = nativeRoot(engine, next, home);
    privateDirectory(owned, dataDir);
    const stored = fs.readdirSync(owned).filter(name => /\.(?:jsonl|sqlite(?:-.+)?|db(?:-.+)?)$/.test(name));
    assertHistoryDirectories(owned, [...(engine === "codex" ? ["sessions", "archived_sessions"] : []), ...stored]);
    if (engine === "claude_code") reference(path.join(canonical.CLAUDE_CONFIG_DIR, "projects"), path.join(owned, "projects"));
    for (const name of CONFIGURATION[engine]) reference(path.join(original, name), path.join(owned, name));
  }
  reference(claudeGlobal, path.join(next.CLAUDE_CONFIG_DIR, ".claude.json"));
  next.CLAUDE_SECURESTORAGE_CONFIG_DIR = env.CLAUDE_SECURESTORAGE_CONFIG_DIR ?? env.CLAUDE_CONFIG_DIR ?? "";
  const skySource = env.SKY_CONFIG_DIR ?? path.join(home, ".config", "sky");
  const skyOwner = fs.existsSync(skySource) ? fs.realpathSync(skySource) : path.resolve(skySource);
  const skyContext = crypto.createHash("sha256").update(skyOwner).digest("hex").slice(0, 32);
  next.SKY_CONFIG_DIR = path.join(dataDir, "local-chats", "native", "sky", skyContext);
  privateDirectory(next.SKY_CONFIG_DIR, dataDir);
  reference(path.join(skySource, "config.json"), path.join(next.SKY_CONFIG_DIR, "config.json"));
  const syncConfig = path.join(next.SKY_CONFIG_DIR, "trace-sync.json");
  const existingSync = fs.lstatSync(syncConfig, { throwIfNoEntry: false });
  if (existingSync && !existingSync.isFile()) throw new Error("The private trace sync configuration changed. Restore this app profile.");
  const syncTemporary = `${syncConfig}.${crypto.randomUUID()}.tmp`;
  try {
    fs.writeFileSync(syncTemporary, JSON.stringify({ enabled: false, rules: [] }) + "\n", { flag: "wx", mode: 0o600 });
    fs.renameSync(syncTemporary, syncConfig);
  } finally { fs.rmSync(syncTemporary, { force: true }); }

  if (nativeId) {
    const { sessionFiles } = require("./continue-in-cloud");
    if (isolated) sessionFiles(agent, nativeId, { env: canonical, home, rolloutPath, rolloutPaths });
    else {
      const found = selectedFiles ?? sessionFiles(agent, nativeId, { env: historyEnv, home, rolloutPath, rolloutPaths });
      for (const relative of found.files.filter(file => file !== found.transcript).concat(found.transcript)) {
        const from = path.join(found.root, relative), to = path.join(root, relative);
        if (!fs.lstatSync(from).isFile() || fs.realpathSync(from) !== path.join(fs.realpathSync(found.root), relative)) throw new Error("The native conversation moved. It was not copied.");
        privateDirectory(path.dirname(to), dataDir);
        if (fs.existsSync(to)) {
          if (!fs.lstatSync(to).isFile() || !sameBytes(from, to, found.byteLimits?.[relative] ?? null)) throw new Error("The native conversation changed during migration.");
          continue;
        }
        const temporary = `${to}.${crypto.randomUUID()}.tmp`;
        try {
          copyBytes(from, temporary, found.byteLimits?.[relative] ?? null);
          fs.linkSync(temporary, to);
        } finally { fs.rmSync(temporary, { force: true }); }
      }
    }
  }
  return next;
}

module.exports = { nativeEnvironment, prepareNativeState, privateDirectory, codexConfigurationArgs };

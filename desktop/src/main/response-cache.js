"use strict";

const fs = require("node:fs");
const crypto = require("node:crypto");
const path = require("node:path");

const FORMAT = 1;

const PLUGIN_WRITES = ["plugins", "connectors", "channels", "agents", "saved-agents", "vaults", "workspace-secrets", "browser", "library", "model-subscriptions", "hook_rules", "rules", "universes", "workspaces"];

/**
 * The GET answers pages draw from, by client and path. A read of one is answered
 * from the last body this account saw and refreshed in the background. A write,
 * on either client, whose first path segment is one of a route's `writes` drops
 * that route's whole family, so the page that made it reads the platform again.
 * A background write (a sync, a heartbeat) keeps the bodies and only sends the
 * next read to refresh behind them: it runs too often to cost every page its
 * kept answer. Nothing outside this list is kept: no sign-in, billing, wallet, vault or
 * secret answer, and no conversation.
 */
const ROUTES = [
  { family: "threads", client: "v1", path: /^\/threads\?view=rail(&scope=all_workspaces)?(&limit=\d+)?$/, writes: ["threads", "local-threads", "sessions", "workspaces", "continue", "arena", "tasks"] },
  { family: "threads", client: "v1", path: /^\/threads\/joinable(\?workspace=[^&]*)?$/, writes: ["threads", "local-threads", "sessions", "workspaces", "continue", "arena", "tasks"] },
  { family: "composer", client: "v1", path: /^\/consumer\/plans$/, writes: ["agents", "saved-agents", "market", "model-subscriptions", "subscriptions", "connectors", "projects", "workspaces"] },
  { family: "composer", client: "v1", path: /^\/(projects|threads\/options)$/, writes: ["agents", "saved-agents", "market", "model-subscriptions", "subscriptions", "connectors", "projects", "workspaces"] },
  { family: "agents", client: "v1", path: /^\/saved-agents(\?for=composer)?$/, writes: ["agents", "saved-agents", "market", "workspaces"] },
  { family: "market", client: "v1", path: /^\/consumer\/market$/, writes: ["agents", "saved-agents", "market", "workspaces"] },
  { family: "plugins", client: "v1", path: /^\/(plugins\?[^/]*|hook_rules)$/, writes: PLUGIN_WRITES },
  { family: "plugins", client: "v1", path: /^\/consumer\/connectors$/, writes: PLUGIN_WRITES },
  { family: "skills", client: "v1", path: /^\/library\/skills$/, writes: ["library", "skills", "plugins"] },
  { family: "files", client: "v1", path: /^\/(files(\?limit=100&expiring=false|\/usage)|artifacts(\?kind=design_system)?|library\/artifacts(\?[^/]*)?)$/, writes: ["files", "library", "artifacts"] },
  { family: "memory", client: "v1", path: /^\/memory$/, writes: ["memory", "memory_stores"] },
  { family: "settings", client: "v1", path: /^\/settings$/, writes: ["settings"] },
];

const rootOf = (route) => /^\/(?:consumer\/)?([a-z0-9_-]+)/i.exec(route)?.[1] ?? "";

class ResponseCache {
  /**
   * `owner()` names the signed-in account (null signed out); a body is only ever
   * answered to the account that read it. `onChange(family)` hears that a
   * background refresh brought a different body.
   */
  constructor({ file, owner, onChange = () => {}, routes = ROUTES, maxBytes = 12 * 1024 * 1024, maxEntryBytes = 4 * 1024 * 1024, freshMs = 5000, now = () => Date.now(), writeDelayMs = 1000 }) {
    this.file = file;
    this.owner = owner;
    this.onChange = onChange;
    this.routes = routes;
    this.maxBytes = maxBytes;
    this.maxEntryBytes = maxEntryBytes;
    this.freshMs = freshMs;
    this.now = now;
    this.writeDelayMs = writeDelayMs;
    this.entries = null;
    this.entriesOwner = null;
    this.pending = new Map();
    this.generations = new Map();
    this.epoch = 0;
    this.saveTimer = null;
  }

  route(client, route) {
    return this.routes.find((entry) => entry.client === client && entry.path.test(route)) ?? null;
  }

  /** A GET through the cache: the kept body at once (refreshed behind it once it is older than `freshMs`), or the platform's. */
  async get(client, route, universe, fetchFresh) {
    const rule = this.route(client, route);
    const owner = this.owner();
    if (!rule || !owner) return (await fetchFresh()).payload;
    const key = JSON.stringify([client, universe ?? "", route]);
    const kept = this.load(owner).get(key);
    if (kept) {
      kept.usedAt = this.now();
      if (this.now() - kept.validatedAt >= this.freshMs) this.refresh(key, rule, owner, fetchFresh).catch(() => {});
      return JSON.parse(kept.text);
    }
    return this.refresh(key, rule, owner, fetchFresh);
  }

  /** One platform read per key at a time; its answer replaces the kept body when it is still this account's. */
  refresh(key, rule, owner, fetchFresh) {
    const generationOf = () => `${this.epoch}:${this.generations.get(rule.family) ?? 0}`;
    const generation = generationOf();
    const running = this.pending.get(key);
    if (running?.generation === generation) return running.read;
    const read = (async () => {
      try {
        const { payload } = await fetchFresh();
        if (this.owner() !== owner || generationOf() !== generation) return payload;
        const entries = this.load(owner);
        const text = JSON.stringify(payload ?? null);
        const before = entries.get(key);
        if (text.length > this.maxEntryBytes) {
          if (before) { entries.delete(key); this.save(); }
          return payload;
        }
        entries.set(key, { family: rule.family, text, validatedAt: this.now(), usedAt: this.now() });
        if (before?.text === text) return payload;
        this.trim(entries);
        this.save();
        if (before) this.onChange(rule.family);
        return payload;
      } catch (error) {
        if ([401, 403, 404].includes(error?.status) && this.owner() === owner && this.load(owner).delete(key)) {
          this.save();
          this.onChange(rule.family);
        }
        throw error;
      } finally {
        if (this.pending.get(key)?.read === read) this.pending.delete(key);
      }
    })();
    this.pending.set(key, { generation, read });
    return read;
  }

  familiesWrittenBy(route) {
    const root = rootOf(route);
    return new Set(this.routes.filter((entry) => entry.writes.includes(root)).map((entry) => entry.family));
  }

  /** A background write to `route`: what it may change stays kept, and the next read of it refreshes behind the kept body. */
  aged(route) {
    const owner = this.owner();
    if (!owner) return;
    const families = this.familiesWrittenBy(route);
    for (const entry of this.load(owner).values()) if (families.has(entry.family)) entry.validatedAt = -Infinity;
  }

  /** A write to `route`: every family it may change is read from the platform next time, and a read already under way is not kept. */
  wrote(route) {
    const owner = this.owner();
    if (!owner) return;
    const families = this.familiesWrittenBy(route);
    if (!families.size) return;
    for (const family of families) this.generations.set(family, (this.generations.get(family) ?? 0) + 1);
    const entries = this.load(owner);
    let dropped = false;
    for (const [key, entry] of entries) if (families.has(entry.family)) { entries.delete(key); dropped = true; }
    if (dropped) this.save();
  }

  /** Forgets everything, on disk too: sign-out, or another account. */
  clear() {
    this.entries = new Map();
    this.entriesOwner = null;
    this.epoch += 1;
    this.pending.clear();
    clearTimeout(this.saveTimer);
    this.saveTimer = null;
    try { fs.rmSync(this.file, { force: true }); } catch {}
  }

  load(owner) {
    if (this.entries && this.entriesOwner === owner) return this.entries;
    if (this.entries && this.entriesOwner !== null) this.clear();
    this.entries = new Map();
    this.entriesOwner = owner;
    try {
      const saved = JSON.parse(fs.readFileSync(this.file, "utf8"));
      if (saved?.format === FORMAT && saved.owner === owner && Array.isArray(saved.entries)) {
        for (const [key, entry] of saved.entries) {
          if (typeof key === "string" && typeof entry?.text === "string" && this.routes.some((rule) => rule.family === entry.family)) this.entries.set(key, { family: entry.family, text: entry.text, validatedAt: -Infinity, usedAt: Number(entry.usedAt) || 0 });
        }
      } else if (saved) {
        fs.rmSync(this.file, { force: true });
      }
    } catch {}
    return this.entries;
  }

  trim(entries) {
    let total = 0;
    for (const entry of entries.values()) total += entry.text.length;
    if (total <= this.maxBytes) return;
    for (const [key, entry] of [...entries].sort((a, b) => a[1].usedAt - b[1].usedAt)) {
      if (total <= this.maxBytes) break;
      entries.delete(key);
      total -= entry.text.length;
    }
  }

  save() {
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.flush();
    }, this.writeDelayMs);
    this.saveTimer.unref?.();
  }

  flush() {
    if (!this.entries || !this.entriesOwner) return;
    const body = JSON.stringify({ format: FORMAT, owner: this.entriesOwner, entries: [...this.entries].map(([key, entry]) => [key, { family: entry.family, text: entry.text, usedAt: entry.usedAt }]) });
    const temporary = `${this.file}.${crypto.randomUUID()}.tmp`;
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
      fs.writeFileSync(temporary, body, { mode: 0o600, flag: "wx" });
      fs.renameSync(temporary, this.file);
    } catch {
      try { fs.rmSync(temporary, { force: true }); } catch {}
    }
  }
}

/** The account a cache belongs to, without the credential: a digest of who signed in and which sign-in it is. */
function cacheOwner(auth) {
  if (!auth?.token) return null;
  return crypto.createHash("sha256").update(JSON.stringify([auth.userId ?? null, auth.email ?? null, auth.localCredentialId ?? null])).digest("hex").slice(0, 32);
}

module.exports = { ResponseCache, ROUTES, cacheOwner };

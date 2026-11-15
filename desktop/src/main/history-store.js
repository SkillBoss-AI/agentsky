"use strict";

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { redactPlainText } = require("./import-redact");

const SEGMENT_MS = 10 * 60 * 1000;
const LOCAL_BUDGET_BYTES = 1024 * 1024 * 1024;
const KINDS = new Set(["screen.captured", "file.saved", "git.commit", "mouse.click", "mouse.drag", "mouse.context_menu", "mouse.scroll", "keyboard.text_input", "keyboard.shortcut", "keyboard.submit", "selection.changed", "window.changed", "ui.changed", "ui.capture_interrupted", "clipboard.copied", "app.activated", "app.launched", "app.quit", "user.active", "user.idle", "session.started", "session.ended"]);
const DEFAULT_OBSERVATION = { defaultApplicationBehavior: "do_not_observe", defaultURLBehavior: "do_not_observe", allowlist: [], blocklist: [] };
const EVERYTHING = { defaultApplicationBehavior: "observe", defaultURLBehavior: "observe", allowlist: [], blocklist: [] };
const SUMMARY_ID = /^\d{13}-(10min|6h)$/;
const CHAT_ID = /^[A-Za-z0-9_:.-]{1,160}$/;
const SESSION_GAP_MS = 5 * 60 * 1000;
const DAILY_AI_LIMITS = [0, 12, 48, 144];

function observation(value) {
  if (!value || !["observe", "do_not_observe"].includes(value.defaultApplicationBehavior) || !["observe", "do_not_observe"].includes(value.defaultURLBehavior)) throw new Error("Choose which apps and websites may contribute.");
  const rules = (entries) => {
    if (!Array.isArray(entries) || entries.length > 200) throw new Error("Use at most 200 app or website rules.");
    const seen = new Set();
    return entries.map((entry) => {
      if (entry?.scope === "app" && typeof entry.bundleID === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,254}$/.test(entry.bundleID)) {
        return { scope: "app", bundleID: entry.bundleID, ...(typeof entry.name === "string" && entry.name.trim() ? { name: entry.name.trim().slice(0, 120) } : {}) };
      }
      if (entry?.scope === "url" && typeof entry.urlDomain === "string" && /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i.test(entry.urlDomain)) return { scope: "url", urlDomain: entry.urlDomain.toLowerCase() };
      throw new Error("Use an app from the list or a website domain without a path.");
    }).filter((rule) => { const key = ruleKey(rule); if (seen.has(key)) return false; seen.add(key); return true; });
  };
  return { defaultApplicationBehavior: value.defaultApplicationBehavior, defaultURLBehavior: value.defaultURLBehavior, allowlist: rules(value.allowlist), blocklist: rules(value.blocklist) };
}

const ruleKey = (rule) => rule.scope === "app" ? `app:${rule.bundleID}` : `url:${rule.urlDomain}`;

/** Whether `next` could collect something `previous` would not: a wider default, a new inclusion or a removed exclusion. */
function widens(previous, next) {
  const before = observation(previous);
  const after = observation(next);
  if (before.defaultApplicationBehavior === "do_not_observe" && after.defaultApplicationBehavior === "observe") return true;
  if (before.defaultURLBehavior === "do_not_observe" && after.defaultURLBehavior === "observe") return true;
  const allowed = new Set(before.allowlist.map(ruleKey));
  if (after.allowlist.some((rule) => !allowed.has(ruleKey(rule)))) return true;
  const blocked = new Set(after.blocklist.map(ruleKey));
  return before.blocklist.some((rule) => !blocked.has(ruleKey(rule)));
}

function allows(policy, event) {
  const bundle = event.app?.bundleIdentifier;
  if (!bundle || event.app?.secureInput === true) return false;
  const appMatch = (rule) => rule.scope === "app" && rule.bundleID === bundle;
  if (policy.blocklist.some(appMatch) || policy.defaultApplicationBehavior !== "observe" && !policy.allowlist.some(appMatch)) return false;
  if (event.window?.url) {
    let host;
    try { const url = new URL(event.window.url); if (!["https:", "http:"].includes(url.protocol)) return false; host = url.hostname.toLowerCase(); } catch { return false; }
    const siteMatch = (rule) => rule.scope === "url" && (host === rule.urlDomain || host.endsWith(`.${rule.urlDomain}`));
    if (policy.blocklist.some(siteMatch) || policy.defaultURLBehavior !== "observe" && !policy.allowlist.some(siteMatch)) return false;
  }
  return true;
}

function privateDirectory(directory) {
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  if (fs.lstatSync(directory).isSymbolicLink()) throw new Error("History storage must not be a symbolic link.");
  fs.chmodSync(directory, 0o700);
}

function writeJson(file, value) {
  privateDirectory(path.dirname(file));
  const temporary = `${file}.${crypto.randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temporary, JSON.stringify(value, null, 2), { flag: "wx", mode: 0o600 });
    fs.renameSync(temporary, file);
  } finally { fs.rmSync(temporary, { force: true }); }
}

function readJson(file, fallback) {
  try { if (!fs.lstatSync(file).isFile()) throw new Error("Not a regular history file."); return JSON.parse(fs.readFileSync(file, "utf8")); }
  catch (error) { if (error.code === "ENOENT") return fallback; throw error; }
}

function scrub(value, key = "") {
  if (typeof value === "string") {
    if (key === "url") {
      try { const url = new URL(value); url.username = ""; url.password = ""; url.search = ""; url.hash = ""; return url.toString(); } catch { return ""; }
    }
    return redactPlainText(value).text;
  }
  if (Array.isArray(value)) return value.map((entry) => scrub(entry));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([name, entry]) => [name, scrub(entry, name)]));
  return value;
}

const localDay = (at) => { const date = new Date(at); return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`; };

/**
 * Activity events, summaries, links and opt-in receipts for one account. Nothing expires: a sealed segment's local copy
 * is removed only to keep this Mac under its disk budget, oldest first, and only once `isUploaded(segment)` confirms the
 * person's private cloud holds it.
 */
class HistoryStore {
  constructor(directory, { now = Date.now, isUploaded = () => false, budgetBytes = LOCAL_BUDGET_BYTES } = {}) {
    this.directory = directory;
    this.now = now;
    this.isUploaded = isUploaded;
    this.budgetBytes = budgetBytes;
    this.sequence = 0;
    this.segment = null;
    this.epoch = 0;
    this.rawBytes = null;
    this.sealed = new Map();
  }

  settings() {
    const saved = readJson(path.join(this.directory, "settings.json"), {});
    return { enabled: false, paused: false, cloudSummaries: false, dailyAiLimit: 0, observation: DEFAULT_OBSERVATION, revision: 0, consent: null, chatAccess: {}, revokedChats: {}, ...saved };
  }

  configure(patch, { expectedRevision } = {}) {
    const saved = this.settings();
    if (expectedRevision !== saved.revision) throw new Error("History settings changed. Reload before saving.");
    if (patch.dailyAiLimit !== undefined && !DAILY_AI_LIMITS.includes(patch.dailyAiLimit)) throw new Error("Choose a daily AI summary limit from the list.");
    const next = { ...saved, ...patch, observation: observation(patch.observation ?? saved.observation), revision: saved.revision + 1 };
    writeJson(path.join(this.directory, "settings.json"), next);
    this.epoch += 1;
    return next;
  }

  receipt(action, details) {
    privateDirectory(this.directory);
    const receipt = { id: crypto.randomUUID(), timestamp: new Date(this.now()).toISOString(), action, ...details };
    fs.appendFileSync(path.join(this.directory, "consent.jsonl"), `${JSON.stringify(receipt)}\n`, { mode: 0o600, flag: "a" });
    return receipt;
  }

  receipts() {
    const file = path.join(this.directory, "consent.jsonl");
    if (!fs.existsSync(file)) return [];
    return fs.readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line));
  }

  /** How many segments `segments()` lists, without reading their metadata. */
  segmentCount() {
    const root = path.join(this.directory, "segments");
    if (!fs.existsSync(root)) return 0;
    return fs.readdirSync(root, { withFileTypes: true }).filter((entry) => entry.isDirectory() && /^\d{13}$/.test(entry.name) && fs.existsSync(path.join(root, entry.name, "metadata.json"))).length;
  }

  segments() {
    const root = path.join(this.directory, "segments");
    if (!fs.existsSync(root)) return [];
    const now = this.now();
    const rows = [];
    for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
      if (!entry.isDirectory() || !/^\d{13}$/.test(entry.name)) continue;
      let row = this.sealed.get(entry.name);
      if (!row) {
        row = readJson(path.join(root, entry.name, "metadata.json"), null);
        if (row && row.id === entry.name && Date.parse(row.endedAt) <= now) this.sealed.set(entry.name, row);
      }
      if (row) rows.push({ ...row });
    }
    return rows.sort((a, b) => a.startedAt.localeCompare(b.startedAt));
  }

  append(event) {
    const settings = this.settings();
    if (!settings.enabled || settings.paused || !KINDS.has(event.kind)) return false;
    const lifecycle = ["session.started", "session.ended"].includes(event.kind);
    const contextFree = lifecycle || ["user.active", "user.idle"].includes(event.kind);
    if (!contextFree && !allows(settings.observation, event)) return false;
    const at = this.now();
    const start = Math.floor(at / SEGMENT_MS) * SEGMENT_MS;
    const directory = path.join(this.directory, "segments", String(start));
    privateDirectory(directory);
    const file = path.join(directory, "events.jsonl");
    const metadataFile = path.join(directory, "metadata.json");
    const metadata = readJson(metadataFile, { id: String(start), startedAt: new Date(start).toISOString(), endedAt: new Date(start + SEGMENT_MS).toISOString(), eventCount: 0, suppressedEventCount: 0, bytes: 0 });
    const record = scrub({ ...(lifecycle ? { kind: event.kind } : event), id: `${start}-${++this.sequence}-${crypto.randomUUID()}`, timestamp: new Date(at).toISOString() });
    const line = `${JSON.stringify(record)}\n`;
    if (this.rawBytes === null) this.rawBytes = this.segments().reduce((sum, row) => sum + row.bytes, 0);
    if (this.rawBytes + Buffer.byteLength(line) > this.budgetBytes) this.prune(Buffer.byteLength(line));
    fs.appendFileSync(file, line, { mode: 0o600 });
    metadata.eventCount += 1;
    metadata.bytes += Buffer.byteLength(line);
    this.rawBytes += Buffer.byteLength(line);
    writeJson(metadataFile, metadata);
    this.segment = String(start);
    return true;
  }

  /** Moves a window screenshot the helper wrote into the open segment and records it as a `screen.captured` event. */
  attachScreenshot(event, source) {
    const settings = this.settings();
    if (!settings.enabled || settings.paused || !allows(settings.observation, event)) { fs.rmSync(source, { force: true }); return false; }
    const at = this.now();
    const start = Math.floor(at / SEGMENT_MS) * SEGMENT_MS;
    const directory = path.join(this.directory, "segments", String(start), "screenshots");
    privateDirectory(directory);
    const bytes = fs.readFileSync(source);
    const name = `${at}-${crypto.randomUUID().slice(0, 8)}.jpg`;
    fs.writeFileSync(path.join(directory, name), bytes, { mode: 0o600 });
    fs.rmSync(source, { force: true });
    const { screenshot: _helper, ...rest } = event;
    const appended = this.append({ ...rest, kind: "screen.captured", screenshot: { file: `screenshots/${name}`, bytes: bytes.length, sha256: crypto.createHash("sha256").update(bytes).digest("hex"), width: _helper?.width, height: _helper?.height } });
    const metadataFile = path.join(this.directory, "segments", String(start), "metadata.json");
    const metadata = readJson(metadataFile, null);
    if (metadata) { metadata.bytes += bytes.length; writeJson(metadataFile, metadata); }
    if (this.rawBytes !== null) this.rawBytes += bytes.length;
    return appended;
  }

  /** The files of a segment, relative to its folder: its events, its metadata and every screenshot it holds. */
  segmentFiles(id) {
    if (!/^\d{13}$/.test(String(id))) throw new Error("Unknown history segment.");
    const directory = path.join(this.directory, "segments", String(id));
    const files = ["events.jsonl", "metadata.json"].filter((name) => fs.existsSync(path.join(directory, name)));
    const shots = path.join(directory, "screenshots");
    if (fs.existsSync(shots)) for (const name of fs.readdirSync(shots).filter((entry) => entry.endsWith(".jpg")).sort()) files.push(`screenshots/${name}`);
    return files.map((name) => ({ path: name, file: path.join(directory, name) }));
  }

  events(id) {
    if (!/^\d{13}$/.test(String(id))) throw new Error("Unknown history segment.");
    const file = path.join(this.directory, "segments", String(id), "events.jsonl");
    if (!fs.existsSync(file)) return [];
    if (!fs.lstatSync(file).isFile()) throw new Error("Invalid history segment.");
    return fs.readFileSync(file, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
  }

  /** Summaries newest first. `app`, `chat` and the `from`/`to` range narrow the set before `before`/`limit` page it. */
  summaries({ q = "", limit = 100, before = "", app = "", chat = "", from = 0, to = Infinity } = {}) {
    const root = path.join(this.directory, "memories");
    if (!fs.existsSync(root)) return [];
    const needle = String(q).toLowerCase().slice(0, 200);
    const links = this.links();
    const start = Number(from) || 0;
    const end = to === null || to === undefined || to === "" ? Infinity : Number(to);
    const count = Math.min(200, Math.max(1, Number(limit) || 100));
    if (!needle && !app && !chat && !start && end === Infinity) {
      const newest = [];
      const ids = fs.readdirSync(root).filter((name) => /^\d{13}-(10min|6h)\.json$/.test(name)).map((name) => name.slice(0, -".json".length))
        .filter((id) => !before || id < before).sort((a, b) => b.localeCompare(a));
      for (const id of ids) {
        const row = readJson(path.join(root, `${id}.json`), null);
        if (row && row.id === id && Date.parse(row.endedAt) > 0 && Date.parse(row.startedAt) < Infinity) newest.push({ ...row, links: linkView(row, links[row.id]) });
        if (newest.length === count) break;
      }
      return newest;
    }
    return fs.readdirSync(root).filter((name) => /^\d{13}-(10min|6h)\.json$/.test(name)).map((name) => readJson(path.join(root, name), null))
      .filter(Boolean)
      .map((row) => ({ ...row, links: linkView(row, links[row.id]) }))
      .filter((row) => (!before || row.id < before)
        && (!app || row.apps?.some((entry) => entry.bundleIdentifier === app))
        && (!chat || row.links.some((link) => link.id === chat && link.level !== "dismissed"))
        && Date.parse(row.endedAt) > start && Date.parse(row.startedAt) < end
        && (!needle || JSON.stringify(row).toLowerCase().includes(needle)))
      .sort((a, b) => b.id.localeCompare(a.id)).slice(0, count);
  }

  summary(id) {
    if (!SUMMARY_ID.test(String(id))) throw new Error("Unknown history item.");
    const row = readJson(path.join(this.directory, "memories", `${id}.json`), null);
    if (!row) throw new Error("History item no longer exists.");
    return { ...row, links: linkView(row, this.links()[row.id]) };
  }

  saveSummary(summary, epoch) {
    if (epoch !== this.epoch) return false;
    if (!SUMMARY_ID.test(summary.id)) throw new Error("Invalid summary id.");
    const root = path.join(this.directory, "memories");
    writeJson(path.join(root, `${summary.id}.json`), scrub(summary));
    const markdown = `# ${summary.title}\n\n${summary.startedAt} – ${summary.endedAt}\n\n${summary.summary}\n\n${(summary.tasks ?? []).map((task) => `- ${task.title}: ${task.status}\n  Evidence: ${(task.eventIds ?? []).join(", ")}`).join("\n")}\n`;
    fs.writeFileSync(path.join(root, `${summary.id}.md`), redactPlainText(markdown).text, { mode: 0o600 });
    return true;
  }

  links() { return readJson(path.join(this.directory, "links.json"), {}); }

  /** The person confirms a link to an existing chat or task, or dismisses one the history suggested. Neither changes the chat. */
  link({ summaryId, kind = "chat", id, title = "", dismiss = false }) {
    this.summary(summaryId);
    if (!["chat", "task", "session"].includes(kind) || !CHAT_ID.test(String(id))) throw new Error("Choose an existing chat or task.");
    const all = this.links();
    const entry = all[summaryId] ?? { confirmed: [], dismissed: [] };
    const key = `${kind}:${id}`;
    entry.confirmed = entry.confirmed.filter((row) => `${row.kind}:${row.id}` !== key);
    entry.dismissed = entry.dismissed.filter((row) => row !== key);
    if (dismiss) entry.dismissed.push(key);
    else entry.confirmed.push({ kind, id: String(id), title: String(title).slice(0, 200), at: new Date(this.now()).toISOString() });
    all[summaryId] = entry;
    writeJson(path.join(this.directory, "links.json"), all);
    return this.summary(summaryId);
  }

  aiUsage() {
    const usage = readJson(path.join(this.directory, "usage.json"), {});
    const today = localDay(this.now());
    return usage.day === today ? { day: today, aiSummaries: usage.aiSummaries ?? 0 } : { day: today, aiSummaries: 0 };
  }

  /** Counts one model call against today's limit; answers false, without counting, once the limit is reached. */
  takeAiSummary() {
    const limit = this.settings().dailyAiLimit;
    const usage = this.aiUsage();
    if (usage.aiSummaries >= limit) return false;
    writeJson(path.join(this.directory, "usage.json"), { day: usage.day, aiSummaries: usage.aiSummaries + 1 });
    return true;
  }

  grantChat(chatId, title = "") {
    if (!CHAT_ID.test(String(chatId))) throw new Error("Unknown chat.");
    const saved = this.settings();
    const { [chatId]: _allowedAgain, ...revokedChats } = saved.revokedChats;
    return this.configure({ revokedChats, chatAccess: { ...saved.chatAccess, [chatId]: { grantedAt: new Date(this.now()).toISOString(), title: String(title).slice(0, 200) } } }, { expectedRevision: saved.revision });
  }

  revokeChat(chatId) {
    const saved = this.settings();
    const { [chatId]: _removed, ...rest } = saved.chatAccess;
    return this.configure({ chatAccess: rest, revokedChats: { ...saved.revokedChats, [chatId]: new Date(this.now()).toISOString() } }, { expectedRevision: saved.revision });
  }

  /** Keeps this Mac under its disk budget by removing the oldest local copies the cloud already holds; never an unsent or open segment. */
  prune(neededBytes = 0) {
    const segments = this.segments();
    let bytes = segments.reduce((sum, row) => sum + row.bytes, 0);
    for (const segment of segments) {
      if (bytes + neededBytes <= this.budgetBytes) break;
      if (Date.parse(segment.endedAt) > this.now() || !this.isUploaded(segment)) continue;
      fs.rmSync(path.join(this.directory, "segments", segment.id), { recursive: true, force: true });
      this.sealed.delete(segment.id);
      bytes -= segment.bytes;
      const previous = this.evicted();
      writeJson(path.join(this.directory, "storage.json"), { at: new Date(this.now()).toISOString(), segments: (previous?.segments ?? 0) + 1, through: segment.endedAt });
    }
    this.rawBytes = bytes;
  }

  /** When local copies were removed to stay under the disk budget after they reached the cloud, or null. Nothing was lost. */
  evicted() {
    return readJson(path.join(this.directory, "storage.json"), null);
  }

  /** The time range of `app`'s most recent run of activity: events with no gap longer than five minutes. */
  lastSession(app) {
    const times = [];
    for (const segment of this.segments()) for (const event of this.events(segment.id)) if (event.app?.bundleIdentifier === app) times.push(Date.parse(event.timestamp));
    if (!times.length) {
      const latest = this.summaries({ app, limit: 1 })[0];
      return latest ? { start: Date.parse(latest.startedAt), end: Date.parse(latest.endedAt) } : null;
    }
    times.sort((a, b) => a - b);
    let start = times.at(-1);
    for (let index = times.length - 2; index >= 0 && start - times[index] <= SESSION_GAP_MS; index -= 1) start = times[index];
    return { start, end: times.at(-1) + 1 };
  }

  /** The range `clear(options)` acts on, or null when there is nothing to clear. */
  range({ since = 0, app = null, id = null, lastSession = false } = {}) {
    if (!Number.isFinite(since) || since < 0 || app !== null && (typeof app !== "string" || !app)) throw new Error("Invalid history deletion range.");
    if (id !== null && !SUMMARY_ID.test(id)) throw new Error("Unknown history item.");
    if (lastSession && !app) throw new Error("Choose the app whose last session to clear.");
    if (id) { const selected = this.summary(id); return { start: Date.parse(selected.startedAt), end: Date.parse(selected.endedAt), app }; }
    if (lastSession) { const session = this.lastSession(app); return session ? { ...session, app } : null; }
    return { start: since, end: Infinity, app };
  }

  /** What `clear(options)` would remove, without removing it. */
  preview(options = {}) {
    const range = this.range(options);
    if (!range) return { events: 0, summaries: 0, start: null, end: null };
    const { start, end, app } = range;
    let events = 0;
    for (const segment of this.segments()) {
      if (Date.parse(segment.endedAt) <= start || Date.parse(segment.startedAt) >= end) continue;
      events += this.events(segment.id).filter((event) => Date.parse(event.timestamp) >= start && Date.parse(event.timestamp) < end && (!app || event.app?.bundleIdentifier === app)).length;
    }
    const summaries = this.summaries({ limit: 200, from: start, to: end, ...(app ? { app } : {}) }).length;
    return { events, summaries, start: new Date(start).toISOString(), end: Number.isFinite(end) ? new Date(end).toISOString() : null };
  }

  clear(options = {}) {
    const range = this.range(options);
    this.epoch += 1;
    this.rawBytes = null;
    this.sealed.clear();
    const changes = { rewritten: [], removed: [] };
    if (!range) return changes;
    const { start, end, app } = range;
    for (const segment of this.segments()) {
      if (Date.parse(segment.endedAt) <= start || Date.parse(segment.startedAt) >= end) continue;
      const events = this.events(segment.id);
      const retained = events.filter((event) => Date.parse(event.timestamp) < start || Date.parse(event.timestamp) >= end || app && event.app?.bundleIdentifier !== app);
      if (retained.length === events.length) continue;
      const directory = path.join(this.directory, "segments", segment.id);
      if (!retained.length) { fs.rmSync(directory, { recursive: true, force: true }); changes.removed.push(segment); }
      else {
        const content = retained.map((event) => JSON.stringify(event)).join("\n") + "\n";
        fs.writeFileSync(path.join(directory, "events.jsonl"), content, { mode: 0o600 });
        const kept = new Set(retained.map((event) => event.screenshot?.file).filter(Boolean));
        const shots = path.join(directory, "screenshots");
        if (fs.existsSync(shots)) for (const name of fs.readdirSync(shots)) if (!kept.has(`screenshots/${name}`)) fs.rmSync(path.join(shots, name), { force: true });
        const screenshotBytes = fs.existsSync(shots) ? fs.readdirSync(shots).reduce((sum, name) => sum + fs.statSync(path.join(shots, name)).size, 0) : 0;
        writeJson(path.join(directory, "metadata.json"), { ...segment, eventCount: retained.length, bytes: Buffer.byteLength(content) + screenshotBytes, cleared: true });
        changes.rewritten.push(segment);
      }
    }
    this.sealed.clear();
    const root = path.join(this.directory, "memories");
    const links = this.links();
    let linksChanged = false;
    if (fs.existsSync(root)) for (const file of fs.readdirSync(root).filter((name) => /^\d{13}-(10min|6h)\.json$/.test(name))) {
      const row = readJson(path.join(root, file), null);
      if (row && Date.parse(row.endedAt) > start && Date.parse(row.startedAt) < end && (!app || row.apps?.some((entry) => entry.bundleIdentifier === app))) {
        fs.rmSync(path.join(root, file));
        fs.rmSync(path.join(root, file.replace(/\.json$/, ".md")), { force: true });
        if (links[row.id]) { delete links[row.id]; linksChanged = true; }
      }
    }
    if (linksChanged) writeJson(path.join(this.directory, "links.json"), links);
    return changes;
  }

  /** Copies everything retained into `target` with a manifest of what the snapshot covers and what it cannot. */
  exportTo(target, { account = null } = {}) {
    const segments = this.segments();
    const memoryRoot = path.join(this.directory, "memories");
    const summaryFiles = fs.existsSync(memoryRoot) ? fs.readdirSync(memoryRoot).filter((name) => /^\d{13}-(10min|6h)\.json$/.test(name)).sort() : [];
    const summaryBounds = (name) => readJson(path.join(memoryRoot, name), null);
    for (const name of ["segments", "memories", "consent.jsonl", "settings.json", "links.json"]) {
      const source = path.join(this.directory, name);
      if (fs.existsSync(source)) fs.cpSync(source, path.join(target, name), { recursive: true, filter: (file) => !fs.lstatSync(file).isSymbolicLink() && !file.endsWith(".tmp") });
    }
    const manifest = {
      exportedAt: new Date(this.now()).toISOString(),
      account,
      rawEvents: {
        count: segments.reduce((sum, row) => sum + row.eventCount, 0), segments: segments.length,
        earliest: segments[0]?.startedAt ?? null, latest: segments.at(-1)?.endedAt ?? null,
        suppressedEvents: segments.reduce((sum, row) => sum + (row.suppressedEventCount ?? 0), 0),
        partlyCleared: segments.filter((row) => row.cleared).length,
      },
      summaries: { count: summaryFiles.length, earliest: summaryFiles.length ? summaryBounds(summaryFiles[0])?.startedAt ?? null : null, latest: summaryFiles.length ? summaryBounds(summaryFiles.at(-1))?.endedAt ?? null : null },
      consentReceipts: this.receipts().length,
      gaps: [
        "Raw events whose local copy was removed to stay under this Mac's disk budget are not in this export; they were removed only after reaching your private AgentSky cloud, which still holds them.",
        "Activity from excluded apps and websites, private windows, secure inputs and unsupported browsers was never collected.",
        "Time while collection was paused, off, asleep, locked or without macOS permission has no events.",
      ],
      notes: "A snapshot: it is not updated and is not removed when you clear Computer History. Observations do not establish who performed an action or prove that a task is complete.",
    };
    writeJson(path.join(target, "manifest.json"), manifest);
    return manifest;
  }
}

/** Every link a summary carries, strongest evidence first: linked by the person, or matched by an exact AgentSky address or an agent's own run. */
function linkView(row, saved) {
  const dismissed = new Set(saved?.dismissed ?? []);
  const seen = new Set();
  const out = [];
  const add = (link) => {
    const key = `${link.kind}:${link.id}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(dismissed.has(key) && link.level !== "linked" ? { ...link, level: "dismissed" } : link);
  };
  for (const link of saved?.confirmed ?? []) add({ kind: link.kind, id: link.id, title: link.title, level: "linked", evidence: `Linked by you on ${link.at}` });
  for (const ref of row.references ?? []) {
    const kind = ref.kind === "tasks" ? "task" : ref.kind === "sessions" ? "session" : "chat";
    add({ kind, id: ref.id, title: ref.title ?? "", level: ref.source === "agent_run" ? "direct" : "matched", evidence: ref.source === "agent_run" ? "An agent in this chat was using this Mac" : "Same AgentSky address", eventIds: ref.eventId ? [ref.eventId] : [] });
  }
  return out;
}

module.exports = { HistoryStore, observation, widens, allows, linkView, DEFAULT_OBSERVATION, EVERYTHING, DAILY_AI_LIMITS, SEGMENT_MS, LOCAL_BUDGET_BYTES, SESSION_GAP_MS };

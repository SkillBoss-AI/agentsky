"use strict";

const fs = require("node:fs");
const path = require("node:path");

const MAX_ENTRIES = 2000;
const TRIM_AT_BYTES = 2 * 1024 * 1024;
const FIELDS = ["teammateId", "teammate", "email", "workspace", "tool", "target", "action"];
const DECISIONS = ["allowed", "denied", "no_answer", "removed"];

const text = (value) => typeof value === "string" ? value.slice(0, 300) : null;

/**
 * Who did what on this Mac and when: one line per teammate action, kept in a private file under the app's data folder
 * for the owner to read in Settings. It names the tool and the place, never the contents of a call.
 */
class MacTeammateActivity {
  constructor({ file, now = () => new Date() }) {
    this.file = file;
    this.now = now;
  }

  /** Adds one entry. Throws when it cannot be written, so the caller can refuse the action it describes. */
  record({ ownerId, decision, ...entry }) {
    if (typeof ownerId !== "string" || !ownerId || !DECISIONS.includes(decision)) throw new Error("Invalid activity entry.");
    const line = { at: this.now().toISOString(), ownerId, decision, ...Object.fromEntries(FIELDS.map((field) => [field, text(entry[field])])) };
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.appendFileSync(this.file, `${JSON.stringify(line)}\n`, { mode: 0o600 });
    if (fs.statSync(this.file).size > TRIM_AT_BYTES) this.trim();
    return line;
  }

  trim() {
    const kept = fs.readFileSync(this.file, "utf8").split("\n").filter(Boolean).slice(-MAX_ENTRIES);
    fs.writeFileSync(this.file, `${kept.join("\n")}\n`, { mode: 0o600 });
  }

  /** This owner's newest entries first. */
  list({ ownerId, limit = 200 }) {
    let raw;
    try { raw = fs.readFileSync(this.file, "utf8"); } catch { return []; }
    const entries = [];
    for (const line of raw.split("\n").reverse()) {
      if (!line || entries.length >= limit) continue;
      try {
        const { ownerId: entryOwner, ...entry } = JSON.parse(line);
        if (entryOwner === ownerId) entries.push(entry);
      } catch {}
    }
    return entries;
  }
}

module.exports = { MacTeammateActivity };

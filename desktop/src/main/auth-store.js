"use strict";

const fs = require("node:fs");
const crypto = require("node:crypto");
const path = require("node:path");

const FORMAT = 2;
const IMPORTED_KEY_FORMAT = 3;

class AuthStore {
  constructor({ file }) {
    this.file = file;
    this.memory = null;
  }

  read() {
    if (this.memory) return this.memory;
    try {
      const saved = JSON.parse(fs.readFileSync(this.file, "utf8"));
      if ((saved.format !== FORMAT && !(saved.format === IMPORTED_KEY_FORMAT && saved.credentialSource === "api-key")) || typeof saved.token !== "string" || !saved.token) return null;
      this.memory = { token: saved.token, email: typeof saved.email === "string" ? saved.email : null };
      if (typeof saved.userId === "string" && saved.userId) this.memory.userId = saved.userId;
      if (saved.credentialSource === "api-key") this.memory.credentialSource = "api-key";
      if (typeof saved.localCredentialId === "string" && saved.localCredentialId) this.memory.localCredentialId = saved.localCredentialId;
      else {
        this.memory.localCredentialId = crypto.randomUUID();
        try { this.write(this.memory); } catch {}
      }
      return this.memory;
    } catch {
      return null;
    }
  }

  write({ token, email, userId, localCredentialId, credentialSource }) {
    const saved = { token, email: email ?? null, localCredentialId: typeof localCredentialId === "string" && localCredentialId ? localCredentialId : crypto.randomUUID(), ...(typeof userId === "string" && userId ? { userId } : {}), ...(credentialSource === "api-key" ? { credentialSource } : {}) };
    fs.mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
    const temporary = `${this.file}.${crypto.randomUUID()}.tmp`;
    try {
      fs.writeFileSync(temporary, JSON.stringify({ format: credentialSource === "api-key" ? IMPORTED_KEY_FORMAT : FORMAT, ...saved }), { mode: 0o600, flag: "wx" });
      fs.chmodSync(temporary, 0o600);
      fs.renameSync(temporary, this.file);
    } finally {
      try { fs.rmSync(temporary, { force: true }); } catch {}
    }
    this.memory = saved;
    return true;
  }

  clear() {
    fs.rmSync(this.file, { force: true });
    this.memory = null;
  }
}

module.exports = { AuthStore };

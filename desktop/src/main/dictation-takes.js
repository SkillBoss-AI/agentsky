"use strict";

class DictationTakes {
  constructor() {
    this.owner = null;
    this.pending = null;
    this.active = null;
  }

  begin(id, owner = null) {
    if (typeof id !== "string" || !id || id.length > 128) return false;
    if (this.pending || this.active) return false;
    this.owner = owner;
    this.pending = id;
    return true;
  }

  activate(id) {
    if (this.pending !== id) return false;
    this.pending = null;
    this.active = id;
    return true;
  }

  cancel(id, owner = this.owner) {
    if (owner !== this.owner) return null;
    if (this.pending === id) {
      this.pending = null;
      this.owner = null;
      return "pending";
    }
    return this.active === id ? "active" : null;
  }

  end() {
    this.owner = null;
    this.pending = null;
    this.active = null;
  }
}

module.exports = { DictationTakes };

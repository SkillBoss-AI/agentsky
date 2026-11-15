"use strict";

const { StringDecoder } = require("node:string_decoder");

class LineStream {
  constructor() {
    this.buffer = "";
    this.decoder = new StringDecoder("utf8");
  }

  push(chunk) {
    this.buffer += this.decoder.write(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
    const lines = this.buffer.split("\n");
    this.buffer = lines.pop() || "";
    const messages = [];
    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        messages.push(JSON.parse(line));
      } catch {}
    }
    return messages;
  }
}

module.exports = { LineStream };

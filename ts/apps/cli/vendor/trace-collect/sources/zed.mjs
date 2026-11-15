// Zed editor AI assistant conversation history.
// Conversations are stored as JSON files in:
//   macOS: ~/Library/Application Support/Zed/conversations/*.json
//   Linux: ~/.local/share/zed/conversations/*.json
//
// Each file is one conversation:
//   { id, zed_version?, title?, timestamp (ISO string), model?,
//     messages: [{ id, role:"user"|"assistant", content (string), metadata? }] }
//
// Reference: https://github.com/zed-industries/zed – crates/ai/src/conversation.rs
//            and community-documented ~/.config/zed conversation exports.

import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { FORMAT } from "../normalize.mjs";

const ROOTS = [
  path.join("Library", "Application Support", "Zed", "conversations"),  // macOS
  path.join(".local", "share", "zed", "conversations"),                  // Linux
];

function readJson(p) {
  try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch { return null; }
}

export default {
  id: "zed",
  name: "Zed AI Assistant",
  kind: "local",
  roots: (home) => ROOTS.map((r) => path.join(home, r)),

  *collect(root) {
    let entries;
    try { entries = fs.readdirSync(root); } catch { return; }

    for (const f of entries) {
      if (!f.endsWith(".json")) continue;
      const filePath = path.join(root, f);
      const data = readJson(filePath);
      if (!data || !Array.isArray(data.messages)) continue;

      const messages = [];
      for (const msg of data.messages) {
        const role = msg.role;
        if (role !== "user" && role !== "assistant") continue;
        const text = typeof msg.content === "string" ? msg.content : "";
        if (text) messages.push({ role, text });
      }

      if (!messages.some((m) => m.role === "user")) continue;

      const convId = data.id || f.slice(0, -5);
      const sid = createHash("sha256").update(`zed:${convId}`).digest("hex").slice(0, 16);
      const started = data.timestamp ? new Date(data.timestamp).toISOString() : null;

      yield {
        format: FORMAT,
        harness: "zed",
        session_id: sid,
        model: data.model || "",
        title: data.title || "",
        started_at: started,
        ended_at: started,
        cwd: "",
        messages,
      };
    }
  },
};

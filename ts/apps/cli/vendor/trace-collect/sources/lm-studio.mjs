// LM Studio (LM Studio, Inc.) local conversation history.
// Conversations are stored as JSON files in:
//   ~/.lmstudio/conversations/*.json         (newer LM Studio ≥ 0.3)
//   ~/.cache/lm-studio/conversations/*.json  (older cache path)
//
// Each file is a single conversation object:
//   { id, title, createdAt (ms), lastInteraction? (ms), model?,
//     messages: [{ id, role:"user"|"assistant", content, timestamp (ms),
//                  modelIdentifier?, tokens?: {prompt, completion} }] }
//
// Reference: LM Studio desktop changelog and community-documented export formats.

import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { FORMAT } from "../normalize.mjs";

const ROOTS = [
  ".lmstudio/conversations",
  ".cache/lm-studio/conversations",
];

function readJson(p) {
  try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch { return null; }
}

function msgText(content) {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((p) => (typeof p === "string" ? p : p?.text || ""))
      .filter(Boolean)
      .join("\n");
  }
  return "";
}

export default {
  id: "lm-studio",
  name: "LM Studio",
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
        const text = msgText(msg.content);
        const ts = msg.timestamp ? new Date(Number(msg.timestamp)).toISOString() : undefined;
        if (text) messages.push({ role, ts, text });
      }

      if (!messages.some((m) => m.role === "user")) continue;

      const convId = data.id || f.slice(0, -5);
      const sid = createHash("sha256").update(`lm-studio:${convId}`).digest("hex").slice(0, 16);
      const started = data.createdAt ? new Date(Number(data.createdAt)).toISOString() : null;
      const ended = data.lastInteraction ? new Date(Number(data.lastInteraction)).toISOString() : null;
      const model = data.model || data.messages.find((m) => m.modelIdentifier)?.modelIdentifier || "";

      yield {
        format: FORMAT,
        harness: "lm-studio",
        session_id: sid,
        model,
        title: data.title || "",
        started_at: started,
        ended_at: ended,
        cwd: "",
        messages,
      };
    }
  },
};

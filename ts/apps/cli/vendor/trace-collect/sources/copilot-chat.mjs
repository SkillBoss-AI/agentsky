// GitHub Copilot Chat session files.
//
// Locations (macOS):
//   ~/Library/Application Support/<App>/User/workspaceStorage/*/chatSessions/*.json
//   ~/Library/Application Support/<App>/User/globalStorage/github.copilot-chat/emptyWindowChatSessions/*.json
//
// Apps: Code, Code - Insiders, Cursor, Windsurf, VSCodium (and Linux ~/.config equivalents)
//
// Format: each file is a CopilotChatSession JSON:
//   { requests: [{ message: string|{text?}, response: [{value}]?, result?: {errorDetails?} }]* }
// The session ID comes from the filename.  Workspace path comes from sibling workspace.json.
//
// The "cursor" and "claude-code" native sources read agent transcripts from different paths
// and never read chatSessions files — no deduplication needed.

import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { FORMAT } from "../normalize.mjs";

const VSCODE_APPS_MAC = [
  "Library/Application Support/Code/User",
  "Library/Application Support/Code - Insiders/User",
  "Library/Application Support/Cursor/User",
  "Library/Application Support/Windsurf/User",
  "Library/Application Support/VSCodium/User",
];
const VSCODE_APPS_LINUX = [
  ".config/Code/User",
  ".config/Code - Insiders/User",
  ".config/Cursor/User",
  ".config/Windsurf/User",
  ".config/VSCodium/User",
];

function appUserDirs(home) {
  return [...VSCODE_APPS_MAC, ...VSCODE_APPS_LINUX].map((p) => path.join(home, p));
}

function* chatSessionDirs(home) {
  for (const userDir of appUserDirs(home)) {
    // workspaceStorage/*/chatSessions
    const wsRoot = path.join(userDir, "workspaceStorage");
    try {
      for (const ws of fs.readdirSync(wsRoot)) {
        const csDir = path.join(wsRoot, ws, "chatSessions");
        if (fs.existsSync(csDir)) yield { dir: csDir, wsDir: path.join(wsRoot, ws) };
      }
    } catch { /* ok */ }
    // globalStorage/github.copilot-chat/emptyWindowChatSessions
    const ewDir = path.join(userDir, "globalStorage", "github.copilot-chat", "emptyWindowChatSessions");
    if (fs.existsSync(ewDir)) yield { dir: ewDir, wsDir: null };
  }
}

function readJson(p) {
  try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch { return null; }
}

function msgText(m) {
  if (!m) return "";
  if (typeof m === "string") return m;
  if (typeof m === "object") return m.text || m.content || JSON.stringify(m);
  return String(m);
}

function respText(parts) {
  if (!Array.isArray(parts)) return "";
  return parts.map((p) => {
    if (!p) return "";
    if (typeof p.value === "string") return p.value;
    if (p.value && typeof p.value === "object") return p.value.value || p.value.text || JSON.stringify(p.value);
    return "";
  }).filter(Boolean).join("");
}

function buildMessages(requests) {
  const messages = [];
  for (const req of (requests || [])) {
    const userText = msgText(req.message);
    if (userText) messages.push({ role: "user", text: userText });
    const asst = respText(req.response);
    const isError = !!req.result?.errorDetails;
    if (asst) {
      messages.push({ role: "assistant", text: asst, ...(isError ? { error: req.result.errorDetails.message || "" } : {}) });
    }
  }
  return messages;
}

export default {
  id: "copilot-chat",
  name: "GitHub Copilot Chat",
  kind: "local",
  roots: (home) => {
    const roots = [];
    for (const { dir } of chatSessionDirs(home)) {
      if (!roots.includes(dir)) roots.push(dir);
    }
    return roots;
  },

  *collect(root, ctx) {
    // root is one chatSessions dir; find workspace path from sibling workspace.json
    const wsDir = path.dirname(root);
    let workspacePath = "";
    const wsJson = readJson(path.join(wsDir, "workspace.json"));
    if (wsJson?.folder) {
      try { workspacePath = new URL(wsJson.folder).pathname; } catch { workspacePath = wsJson.folder; }
    }

    let entries;
    try { entries = fs.readdirSync(root); } catch { return; }

    for (const f of entries) {
      if (!f.endsWith(".json")) continue;
      const sessionId = f.slice(0, -5);
      const data = readJson(path.join(root, f));
      if (!data || !Array.isArray(data.requests)) continue;

      const messages = buildMessages(data.requests);
      if (!messages.some((m) => m.role === "user")) continue;

      let started = null, ended = null;
      try {
        const st = fs.statSync(path.join(root, f));
        ended = new Date(st.mtimeMs).toISOString();
        started = new Date(st.birthtimeMs).toISOString();
      } catch { }

      yield {
        format: FORMAT,
        harness: "copilot-chat",
        session_id: createHash("sha256").update(`copilot-chat:${sessionId}`).digest("hex").slice(0, 16),
        model: "",
        title: "",
        started_at: started,
        ended_at: ended,
        cwd: workspacePath,
        source: path.join(root, f),
        messages,
      };
    }
  },
};

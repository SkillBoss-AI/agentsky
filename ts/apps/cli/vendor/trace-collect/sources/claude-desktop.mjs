// Claude desktop app agent-mode sessions.
// Directory: ~/Library/Application Support/Claude/local-agent-mode-sessions
// Structure: <root>/<workspace-uuid>/<session-uuid>/local_<agent-uuid>/audit.jsonl
//
// The audit.jsonl files are in Claude Code JSONL format (type "user" / "assistant" / "system"
// with message.role and message.content) but written by the desktop app's native agent runner.
// They live at separate paths from ~/.claude/projects/ so they never overlap with the
// "claude-code" native source.
//
// We reuse normalizeClaudeCode from normalize.mjs and re-label the harness "claude-desktop".

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseJsonl, normalizeClaudeCode, FORMAT } from "../normalize.mjs";

const ROOT_REL = "Library/Application Support/Claude/local-agent-mode-sessions";

/** Collect audit.jsonl paths: <root>/<workspace>/<session>/local_<agent>/audit.jsonl */
function* findAuditFiles(root) {
  let workspaces;
  try { workspaces = fs.readdirSync(root); } catch { return; }
  for (const ws of workspaces) {
    const wsDir = path.join(root, ws);
    let sessions;
    try {
      if (!fs.statSync(wsDir).isDirectory()) continue;
      sessions = fs.readdirSync(wsDir);
    } catch { continue; }
    for (const sess of sessions) {
      const sessDir = path.join(wsDir, sess);
      let agents;
      try {
        if (!fs.statSync(sessDir).isDirectory()) continue;
        agents = fs.readdirSync(sessDir);
      } catch { continue; }
      // The session's own agent is <session>/local_<id>/; helper ("ditto") agents it starts live in <session>/agent/.
      let helpers = []; try { helpers = fs.readdirSync(path.join(sessDir, "agent")).map((h) => path.join("agent", h)); } catch {}
      const main = agents.find((a) => a.startsWith("local_") && !a.startsWith("local_ditto_"));
      for (const ag of [...agents, ...helpers]) {
        const name = path.basename(ag);
        if (!name.startsWith("local_")) continue;
        const auditPath = path.join(sessDir, ag, "audit.jsonl");
        try {
          if (fs.statSync(auditPath).isFile()) yield { auditPath, wsId: ws, sessId: sess, agentId: name, parent: name.startsWith("local_ditto_") && main ? main : null };
        } catch { /* skip */ }
      }
    }
  }
}

export default {
  id: "claude-desktop",
  name: "Claude Desktop (agent-mode sessions)",
  kind: "local",
  roots: (home) => [path.join(home, ROOT_REL)],

  *collect(root) {
    for (const { auditPath, wsId, sessId, agentId, parent } of findAuditFiles(root)) {
      let raw;
      try { raw = fs.readFileSync(auditPath, "utf8"); } catch { continue; }
      let rows;
      try { rows = parseJsonl(raw); } catch { continue; }
      if (!rows.length) continue;

      // normalizeClaudeCode reads type:user/assistant rows.
      // audit.jsonl rows also have _audit_timestamp / _audit_hmac / client_platform
      // but the core fields match claude-code format.
      let trace;
      try { trace = normalizeClaudeCode(rows, { source: auditPath }); } catch { continue; }
      if (!trace.messages.some((m) => m.role === "user")) continue;

      // Re-label harness.
      trace.harness = "claude-desktop";

      // The agent folder name is the one id unique per conversation (rows carry both it and an inner run id).
      trace.session_id = agentId;
      if (parent) trace.parent_session_id = parent;
      trace.cowork = { workspace_id: wsId, session_id: sessId };
      // Rows record the session's working folder (its outputs/ folder) only on some lines.
      trace.cwd = trace.cwd || rows.find((r) => typeof r.cwd === "string")?.cwd || "";
      trace.format = FORMAT;

      yield trace;
    }
  },
};

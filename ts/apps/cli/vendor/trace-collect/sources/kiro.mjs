// Kiro stores agent chat sessions as .chat files under
//   ~/Library/Application Support/Kiro/User/globalStorage/kiro.kiroagent/<workspace-hash>/
//
// Each .chat file is a JSON object:
//   { executionId, actionId, context, validations,
//     chat: [ {role:"human"|"bot"|"tool", content: string} ],
//     metadata: { modelId, modelProvider, workflow, workflowId, startTime, endTime } }
//
// The "chat" value is a plain JS array (but may deserialize as an object with numeric
// keys in some versions); messages use roles "human" (user), "bot" (assistant), "tool".
// Tool messages are context injections (workspace layout, etc.) not tool results — they
// have no structured id. Tool call structure is embedded as XML in bot content strings
// rather than as separate structured objects, so we cannot extract call/result pairs;
// we keep the full text of every bot turn.

import fs from "node:fs";
import path from "node:path";
import { FORMAT } from "../normalize.mjs";
import { folderByHash } from "./_project-root.mjs";

const KIRO_GLOBAL = ["Library", "Application Support", "Kiro", "User", "globalStorage", "kiro.kiroagent"];

export default {
  id: "kiro",
  name: "Kiro (AWS)",
  kind: "local",
  roots: (home) => [path.join(home, ...KIRO_GLOBAL)],
  *collect(root, ctx = {}) {
    // Each direct child directory is sha256(workspace folder) cut to 32 hex; .chat files are inside. Kiro also keeps
    // workspace-sessions/<base64url(folder)>, which names the folders to try first.
    let entries; try { entries = fs.readdirSync(root, { withFileTypes: true }); } catch { return; }
    let known = []; try { known = fs.readdirSync(path.join(root, "workspace-sessions")).map((n) => Buffer.from(n.replace(/_/g, "="), "base64url").toString("utf8")).filter((p) => p.startsWith("/")); } catch {}
    const folderOf = folderByHash(ctx.home || path.resolve(root, "../../../../../.."), known);
    for (const e of entries) {
      if (!e.isDirectory()) continue;
      const wsDir = path.join(root, e.name);
      let chatFiles; try { chatFiles = fs.readdirSync(wsDir); } catch { continue; }
      for (const cf of chatFiles) {
        if (!cf.endsWith(".chat")) continue;
        const filePath = path.join(wsDir, cf);
        let obj; try { obj = JSON.parse(fs.readFileSync(filePath, "utf8")); } catch { continue; }
        if (!obj) continue;

        // Normalise the chat field to an array
        const rawChat = obj.chat;
        const chat = Array.isArray(rawChat) ? rawChat : (rawChat && typeof rawChat === "object" ? Object.values(rawChat) : []);
        if (!chat.length) continue;

        const meta = obj.metadata || {};
        // One execution writes a .chat per step (each its own model call), so the step file names the session.
        const sessionId = obj.executionId ? `${obj.executionId}:${cf.replace(/\.chat$/, "")}` : cf.replace(/\.chat$/, "");
        const started_at = meta.startTime ? new Date(meta.startTime).toISOString() : null;
        const ended_at = meta.endTime ? new Date(meta.endTime).toISOString() : null;

        const messages = [];
        for (const m of chat) {
          const role = m.role;
          const t = typeof m.content === "string" ? m.content : "";
          if (role === "human") {
            if (t) messages.push({ role: "user", text: t });
          } else if (role === "bot") {
            if (t) messages.push({ role: "assistant", text: t });
          }
          else if (role === "tool" && t) {
            // Workspace context Kiro injected (file tree, open files…): kept as an attachment of the turn it precedes.
            const last = messages.at(-1);
            const doc = { kind: "document", media_type: "text/plain", name: "kiro context", text: t };
            if (last?.role === "user") (last.attachments ||= []).push(doc); else messages.push({ role: "user", text: "", attachments: [doc] });
          }
        }

        if (!messages.some((m) => m.role === "user")) continue;
        yield { format: FORMAT, harness: "kiro", session_id: sessionId, ...(obj.executionId ? { execution_id: obj.executionId } : {}), model: meta.modelId || "", ...(meta.modelProvider ? { model_provider: meta.modelProvider } : {}), title: "", started_at, ended_at, cwd: folderOf(e.name), messages };
      }
    }
  },
};

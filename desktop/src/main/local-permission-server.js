"use strict";

/**
 * Checks the caller-supplied approval handler before a local Claude Code Bash call.
 *
 * Claude Code runs a PreToolUse hook before every Bash call. The hook we hand
 * it (through `--settings`) is one curl to a loopback port served here: it
 * posts the hook's JSON, waits for the handler, and prints the decision Claude
 * Code reads back. The handler may reuse a current lent-folder grant or ask
 * the person. A hook "deny" wins over allow rules in the person's settings;
 * a failed handler or hook request blocks the command.
 *
 * Earlier this was an MCP server for `--permission-prompt-tool`; current
 * Claude Code negotiates a newer MCP protocol that a hand-written server did
 * not satisfy, the tool was reported missing, and commands ran unasked. The
 * hook contract is plain JSON over stdin/stdout and stable across versions.
 */

const http = require("node:http");
const { randomBytes } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");

// The question card can wait on a person for a while; Claude Code's default
// hook timeout is 60 seconds, so the hook gets ten minutes.
const HOOK_TIMEOUT_SECONDS = 600;

function decision(permissionDecision, reason) {
  return {
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision,
      permissionDecisionReason: reason,
    },
  };
}

/** The hook's stdin (PreToolUse JSON) → the hook's stdout (decision JSON). */
async function decide(hookInput, confirm) {
  const toolName = hookInput?.tool_name ?? "unknown";
  const input = hookInput?.tool_input ?? {};
  let allowed = false;
  try {
    allowed = await confirm({ tool: toolName, args: input, preview: input.command ? String(input.command).slice(0, 600) : null });
  } catch {
    allowed = false;
  }
  return allowed
    ? decision("allow", "Allowed by the person in AgentSky.")
    : decision("deny", "The person declined this command in AgentSky.");
}

/**
 * Start the loopback endpoint and write the settings file for `--settings`.
 *
 * @param {Function} confirm - async (details) => boolean, checks current approval; may reuse a lent-folder grant or ask the person
 * @returns {Promise<{ port: number, settingsPath: string, close: Function }>}
 */
function startPermissionServer(confirm, providerSettings = {}) {
  return new Promise((resolve, reject) => {
    // A per-run secret in the path, so another local process cannot answer.
    const secret = randomBytes(24).toString("hex");
    const route = `/approve/${secret}`;
    const server = http.createServer((req, res) => {
      if (req.method !== "POST" || req.url !== route) { res.writeHead(404); res.end(); return; }
      let body = "";
      req.on("data", (chunk) => { body += chunk; });
      req.on("end", async () => {
        let out;
        try { out = await decide(JSON.parse(body), confirm); }
        catch { out = decision("deny", "AgentSky could not read the request."); }
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify(out));
      });
    });
    server.requestTimeout = 0;

    server.listen(0, "127.0.0.1", () => {
      let configDir = null;
      const close = () => {
        server.close();
        if (configDir) try { fs.rmSync(configDir, { recursive: true, force: true }); } catch {}
      };
      try {
        const { port } = server.address();
        configDir = fs.mkdtempSync(path.join(os.tmpdir(), "agentsky-local-"));
        const settingsPath = path.join(configDir, "settings.json");
        // On a failed request curl prints nothing and exits non-zero; Claude
        // Code treats exit 2 as a block, so any failure denies the command.
        const command = `curl -sS --fail --max-time ${HOOK_TIMEOUT_SECONDS} -X POST -H 'content-type: application/json' --data-binary @- http://127.0.0.1:${port}${route} || exit 2`;
        const settings = {
          ...(providerSettings.env ? { env: providerSettings.env } : {}),
          ...(providerSettings.apiKeyHelper ? { apiKeyHelper: providerSettings.apiKeyHelper } : {}),
          hooks: {
            PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command, timeout: HOOK_TIMEOUT_SECONDS }] }],
          },
        };
        fs.writeFileSync(settingsPath, JSON.stringify(settings), { mode: 0o600 });

        resolve({ port, settingsPath, close });
      } catch (error) {
        close();
        reject(error);
      }
    });

    server.on("error", reject);
  });
}

module.exports = { startPermissionServer, decide };

#!/usr/bin/env node
// claude-coder example — an ACP server using claudeAgentSdk + serveAcp.
// Serves the Claude Agent SDK over stdio as an AgentSky workspace harness.
import { serveAcp, claudeAgentSdk } from "@agentsky/harness-kit";

const agent = claudeAgentSdk({
  systemPrompt: "You are running inside an AgentSky session; your working directory is the session's workspace.",
});

serveAcp({ agent }).catch((err: unknown) => {
  process.stderr.write(`fatal: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});

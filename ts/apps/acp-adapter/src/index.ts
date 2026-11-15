#!/usr/bin/env node
// agentsky-acp — run an AgentSky cloud agent as a local ACP agent over stdio.
// Designed for Kylon Custom (ACP), buzz-acp, Zed, and any ACP client.
// See README.md and docs/asteroids/architecture/acp-harnesses.md.
import { SkyApi } from "./api.js";
import { AcpAgent, VERSION } from "./agent.js";
import { loadConfig, log } from "./config.js";
import { RpcEndpoint } from "./rpc.js";

async function main(): Promise<void> {
  const config = loadConfig(process.argv.slice(2));
  const rpc = new RpcEndpoint();
  const agent = new AcpAgent(config, new SkyApi(config), rpc);
  agent.register();

  const shutdown = () => {
    agent.shutdown();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);

  log(
    `agentsky-acp ${VERSION} — agent ${config.agent} via ${config.apiBase} ` +
      `(session=${config.sessionMode}, context-block=${config.contextBlock})`,
  );
  await rpc.run(); // returns on stdin EOF = client hung up
  shutdown();
}

main().catch((error) => {
  log(`fatal: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
  process.exit(1);
});

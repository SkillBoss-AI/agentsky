// Copyright 2026 SkillBoss AI
// SPDX-License-Identifier: Apache-2.0
//
// The reference app for @agentsky/sdk: start a Session with an agent, give it one task, wait for the turn to end,
// and print what it cost. Everything goes through the typed client; nothing here knows a URL but the API base.
//
//   AGENTSKY_API_KEY=ast_… node examples/session-receipt.mjs claude_code "Summarise README.md in three lines"
//
// AGENTSKY_WORKSPACE picks a workspace; AGENTSKY_API_BASE another API (a fork's, or a local one).

import { pathToFileURL } from "node:url";
import { createClient } from "@agentsky/sdk";

const ENDED = ["session.status_idle", "session.error"];

/**
 * Runs one task in a new Session and returns its receipt.
 *
 * @param {import("@agentsky/sdk").AgentSkyClient} sky A client from createClient.
 * @param {{ agent: string, task: string, pollMs?: number, timeoutMs?: number, sleep?: (ms: number) => Promise<void> }} options
 * @returns {Promise<{ session: string, ended: string, stopReason: string | null, billedUsd: number, inputTokens: number, outputTokens: number }>}
 */
export async function runTask(sky, { agent, task, pollMs = 2_000, timeoutMs = 10 * 60_000, sleep = (ms) => new Promise((done) => setTimeout(done, ms)) }) {
  const created = await sky.POST("/sessions", { body: { agent } });
  if (!created.data) throw new Error(`Could not start a session: ${created.error?.error?.code ?? created.response.status}`);
  const session = created.data.session.id;

  const sent = await sky.POST("/sessions/{id}/events", {
    params: { path: { id: session } },
    body: { events: [{ type: "user.message", content: [{ type: "text", text: task }] }] },
  });
  if (!sent.data) throw new Error(`Could not send the task: ${sent.error?.error?.code ?? sent.response.status}`);
  const after = sent.data.data[0]?.rowId ?? 0;

  for (const deadline = Date.now() + timeoutMs; ; await sleep(pollMs)) {
    if (Date.now() > deadline) throw new Error(`The turn in ${session} did not end within ${timeoutMs} ms`);
    const page = await sky.GET("/sessions/{id}/events", { params: { path: { id: session }, query: { "types[]": ENDED, order: "desc", limit: 1 } } });
    const last = page.data?.events[0];
    if (!last || (last.rowId ?? 0) <= after) continue;
    const usage = await sky.GET("/sessions/{id}/usage", { params: { path: { id: session } } });
    if (!usage.data) throw new Error(`Could not read the receipt: ${usage.error?.error?.code ?? usage.response.status}`);
    const { totals } = usage.data;
    return {
      session,
      ended: last.type,
      stopReason: typeof last.stop_reason === "string" ? last.stop_reason : null,
      billedUsd: totals.billedCostUsd ?? 0,
      inputTokens: totals.inputTokens ?? 0,
      outputTokens: totals.outputTokens ?? 0,
    };
  }
}

async function main([agent, ...words]) {
  const task = words.join(" ").trim();
  if (!agent || !task || !process.env.AGENTSKY_API_KEY) {
    console.error('usage: AGENTSKY_API_KEY=ast_… node examples/session-receipt.mjs <agent id or @handle> "<task>"');
    return 2;
  }
  const sky = createClient({ apiKey: process.env.AGENTSKY_API_KEY, workspace: process.env.AGENTSKY_WORKSPACE, baseUrl: process.env.AGENTSKY_API_BASE });
  const receipt = await runTask(sky, { agent, task });
  console.log(JSON.stringify(receipt, null, 2));
  return receipt.ended === "session.error" ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then((code) => process.exit(code), (error) => {
    console.error(error.message);
    process.exit(1);
  });
}

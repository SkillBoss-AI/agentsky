/** Help Center instruction — injected into every session at provision time.
 *
 * Cloud sessions (MCP-capable harnesses) also receive `help_search` and
 * `help_get` as built-in MCP tools. This instruction tells the model to use
 * them. Image-bundled harnesses that cannot mount the MCP server receive this
 * instruction together with the py/skills/agentsky-help SKILL.md that covers
 * the curl-based fallback path. */
export const AGENTSKY_HELP_SKILL = `---
name: agentsky-help
description: Answer AgentSky platform questions using the built-in help tools.
---
For questions about AgentSky itself, use help_search and answer from the article with its link.
`;

/** Help Center instruction for an engine with no MCP client (`takesMcpServers`
 *  false): the same help_search and help_get, called over HTTP on the
 *  platform origin every pod already reaches. */
export const AGENTSKY_HELP_SKILL_HTTP = `---
name: agentsky-help
description: Answer AgentSky platform questions from the AgentSky Help Center.
---
For questions about AgentSky itself, search the Help Center and answer from the article with its link (agentsky.dev/help/<slug>). This session has no MCP tools, so call the help endpoint from the shell:

curl -s -X POST "$ACTL_BASE_URL/api/v1/help/mcp" -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"help_search","arguments":{"query":"<question>"}}}'

Read a whole article with the same call, the name "help_get" and the arguments {"slug":"<slug>"}. Queries can be English or Chinese.

To find something in your own history or the person's work (past chats, memory, files, artifacts, meeting notes, the work log), call the platform server with this session's token:

curl -s -X POST "$ACTL_BASE_URL/api/v1/mcp" -H "Authorization: Bearer $ACTL_AUTH_TOKEN" -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"search_context","arguments":{"query":"<words, \\"exact phrase\\" or /regex/>"}}}'

The same call reads a hit in full with "read_context" and {"ref":<the hit's ref>}, searches the work log with "search_events" and {"task_id":"<id>"} or {"session_id":"<id>"} (no arguments for the person's own log), and opens one event with "read_event" and {"event_id":"<id>"}. When someone other than the session's owner sends the turn, these reach only this session (scope "chats").
`;

/** The help instruction for an engine: the MCP tools where it has an MCP client, the HTTP call where it has none. */
export function agentskyHelpSkill(mcp: boolean): string {
  return mcp ? AGENTSKY_HELP_SKILL : AGENTSKY_HELP_SKILL_HTTP;
}

/** The platform tools instruction for a bridged engine (no MCP configuration of its own): the tool index, and how to
 *  reach the tools whether or not the agent was handed the platform server. */
export const AGENTSKY_TOOLS_BRIDGE_SKILL = `---
name: agentsky-tools
description: Call AgentSky platform tools (help, the catalog, the AgentSky API and this chat's plugins).
---
AgentSky's platform tools are on its MCP server agentsky. If your tools include ones from agentsky, call those directly. Otherwise call the same tools from the shell:

actl tool list                                   every tool this chat can call, with what it does
actl tool call <name> --json '<arguments JSON>'  call one; '-' reads the arguments from stdin

The platform's own tools: whoami (this session and the plugins it has off), help_search and help_get (the Help Center), search_context and read_context (search and read everything the person you act for can open), search_events and read_event (the work log of this task, this session or that person), search_catalog (agents that can be started), search_api and describe_api (the AgentSky API), call_api (run an API operation this session may call). A plugin's tools are named <plugin>__<tool>; run actl tool list to see which plugins this chat has on, since that can change while you work.
`;

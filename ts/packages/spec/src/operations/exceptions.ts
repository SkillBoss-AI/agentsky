// Tools that stay hand-written on purpose. Each is not a thin forward of one `/v1` route, and its definition does not fit
// a `toolOperation` either: the gate fails on any hand-written tool not listed here, and the ceiling in
// `agent-surface-map/settings.json` is the size of this list. A reason states what a reviewer can go and check.

export type ToolExceptionCategory = "bridge" | "binary" | "long-poll" | "multi-step" | "help-server" | "domain-schema";
export type ToolException = { tool: string; category: ToolExceptionCategory; reason: string };

export const TOOL_EXCEPTIONS: ToolException[] = [
  { tool: "search_api", category: "bridge", reason: "Not one operation: it searches every documented /v1 operation, which is what the table is the source of, so it cannot be an entry in it." },
  { tool: "describe_api", category: "bridge", reason: "Not one operation: it describes whichever documented /v1 operation the arguments name." },
  { tool: "call_api", category: "bridge", reason: "Not one operation: it runs whichever documented /v1 operation the arguments name; the table's own generic reach (GENERIC_MCP)." },
  { tool: "download_api_content", category: "binary", reason: "Binary, and it reaches any documented operation: returns a file as an embedded resource (base64), not a JSON answer the table can describe." },
  { tool: "upload_api_content", category: "binary", reason: "Binary, and it reaches any documented operation: sends a file in the request body, not a JSON input the table can describe." },
  { tool: "export_artifact", category: "binary", reason: "Binary: returns an artifact's bytes in the chosen format as an embedded resource (downloadFromApi), not a JSON answer the table can describe." },
  { tool: "read_session", category: "long-poll", reason: "A long-poll: the tool waits up to its wait_seconds in-process and pages a transcript stream until the turn's idle mark (readSession in mcp-server.ts), so one call is not one request." },
  { tool: "start_session", category: "multi-step", reason: "Several steps under one idempotency key: replayableProductOperation prepares a session and delivers the first message in the MCP server (see its handler), not one route." },
  { tool: "help_search", category: "help-server", reason: "Registered on the help-only server too (agentsky_help, no caller identity) and fetches the public Help Center (AGENT_USE_INTERNAL_BASE), not a /v1 operation." },
  { tool: "help_get", category: "help-server", reason: "Registered on the help-only server too and reads the public Help Center article by slug, not a /v1 operation." },
  { tool: "push_events", category: "domain-schema", reason: "Its argument is the ingest API's own zod schema (ingestSchema in lib/work-graph/ingest.ts, with refinements and limits); @agent/spec cannot import the app, and a second copy would publish a schema that can drift from the check that runs." },
];

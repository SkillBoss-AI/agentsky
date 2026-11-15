/**
 * The four tools an agent delegates with, on every harness. Each has one name and one meaning; it is reached
 * from inside a sandbox through `actl` and from outside the platform through the MCP server, and both bindings
 * run the same platform operation under the same delegation limit.
 */
export type DelegationTool = {
  name: "agents.hire" | "agents.message" | "agents.status" | "agents.collect";
  does: string;
  /** The `actl` command inside a session's sandbox, as the agent types it. */
  inSandbox: string;
  /** The MCP tool on `/v1/mcp` for an agent outside the platform. */
  mcpTool: "start_session" | "send_message" | "get_session" | "collect_result";
};

/** The delegation tools, in the order an agent uses them. */
export const DELEGATION_TOOLS: readonly DelegationTool[] = [
  {
    name: "agents.hire",
    does: "start an agent of any harness on a self-contained brief, with a budget taken from yours",
    inSandbox: "actl agents hire @handle --task \"Brief\" --budget 0.50",
    mcpTool: "start_session",
  },
  {
    name: "agents.message",
    does: "send an agent you hired a follow-up",
    inSandbox: "actl agents message HELPER \"Text\"",
    mcpTool: "send_message",
  },
  {
    name: "agents.status",
    does: "the recorded state of one agent you hired, or of all of them",
    inSandbox: "actl agents status [HELPER]",
    mcpTool: "get_session",
  },
  {
    name: "agents.collect",
    does: "an agent's proposed result and the files it wrote",
    inSandbox: "actl agents collect HELPER",
    mcpTool: "collect_result",
  },
];

/** The codes a hire is refused with when it would pass the delegation limit; `error.limit` names the part. */
export const DELEGATION_LIMIT_CODES = [
  "orchestration_depth_exceeded",
  "orchestration_children_exceeded",
  "orchestration_tree_exceeded",
] as const;

/** The delegation tools as Markdown table rows, for a skill or a help page. */
export function delegationToolRows(): string {
  return [
    "| Tool | Does | In a sandbox | Outside (MCP) |",
    "| --- | --- | --- | --- |",
    ...DELEGATION_TOOLS.map((tool) => `| \`${tool.name}\` | ${tool.does} | \`${tool.inSandbox}\` | \`${tool.mcpTool}\` |`),
  ].join("\n");
}

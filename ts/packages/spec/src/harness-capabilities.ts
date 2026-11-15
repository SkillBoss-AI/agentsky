/**
 * One capability table, keyed by harness x model family x billing source, derived
 * from the logic that decides today: the spec lists, pods provisioning,
 * model-gateway routing and api-gateway selection. The rows in
 * `harness-capability-rows.ts` are written and pinned by
 * `ts/apps/model-gateway/test/harness-capability-table.test.ts`, which fails when
 * any of those layers stops agreeing with a row.
 *
 * What a new agent is offered is read from here through `harnessOffers`: the
 * spec's `isSelectable`, `selectableLlms` and `offersCatalogModel` ask it, so the
 * model picker, agent creation and update, and the pool election follow the table
 * (RFC-0179 phase 2). The catalog's contents change at run time (sync, switches),
 * so for the catalog the table says only whether a harness offers catalog models;
 * the live catalog decides which. The gateways do not read it yet.
 */

import type { AgentType } from "./index";
import { CATALOG_MODELS } from "./catalog-models";
import { HARNESS_CAPABILITY_ROWS } from "./harness-capability-rows";
import { HARNESS_CONFORMANCE_ROWS } from "./harness-conformance-rows";

/** Model families. `catalog` is the OpenRouter-backed catalog; `account` is
 *  `harness-default`, the model the engine's own account picks. */
export const CAPABILITY_FAMILIES = [
  "claude", "gpt", "grok", "deepseek", "gemini", "glm", "kimi", "minimax", "muse", "jev", "catalog", "account",
] as const;
export type CapabilityFamily = (typeof CAPABILITY_FAMILIES)[number];

/**
 * Who pays for the model call:
 * - `credits`: platform-billed through the model gateway (its route may be the
 *   subscription pool or a vendor API).
 * - `plan`: the person's connected model subscription (Claude, ChatGPT, Cursor,
 *   Grok, Muse), by the harness's own login or the built-in adapter.
 * - `harness_account`: `harness-default` without a plan; the engine signs in
 *   with the person's own account or key.
 */
export const BILLING_SOURCES = ["credits", "plan", "harness_account"] as const;
export type BillingSource = (typeof BILLING_SOURCES)[number];

/** The layers whose answers the table is derived from. */
export const CAPABILITY_LAYERS = ["spec", "provisioning", "modelGateway", "apiGateway"] as const;
export type CapabilityLayer = (typeof CAPABILITY_LAYERS)[number];

/** Models on which the layers give different answers; `<model>` stands for each model id. */
export interface CapabilityDispute {
  models: readonly string[];
  answers: Partial<Record<CapabilityLayer, string>>;
}

export interface HarnessCapability {
  harness: AgentType;
  family: CapabilityFamily;
  billing: BillingSource;
  /** `disputed` when at least one model of the row gets different answers from different layers. */
  available: boolean | "disputed";
  /** Models of the family every layer runs and the spec offers to new agents. */
  models: readonly string[];
  /** Superseded models every layer still runs for existing agents. */
  legacy?: readonly string[];
  /** How the call is made: provider identity, then wire and supplier at the gateway. */
  route: string | null;
  /** Why the row, or a model of the family absent from `models`, is refused. */
  refusal: string | null;
  disputes?: readonly CapabilityDispute[];
}

const CATALOG_IDS: ReadonlySet<string> = new Set(CATALOG_MODELS.map((model) => model.id));

/** The capability family of a model id. */
export function capabilityFamily(llm: string): CapabilityFamily {
  if (llm === "harness-default") return "account";
  if (llm === "typesafe/jev-1.13") return "jev";
  if (CATALOG_IDS.has(llm)) return "catalog";
  const prefix = llm.split("-")[0];
  switch (prefix) {
    case "claude": return "claude";
    case "gpt": return "gpt";
    case "grok": return "grok";
    case "deepseek": return "deepseek";
    case "gemini": return "gemini";
    case "glm": return "glm";
    case "kimi": return "kimi";
    case "minimax": return "minimax";
    case "muse": return "muse";
    default: throw new Error(`harness capabilities: no family for model ${llm}`);
  }
}

export const HARNESS_CAPABILITIES: readonly HarnessCapability[] = HARNESS_CAPABILITY_ROWS;

/** The row for a harness, family and billing source, or undefined when no layer offers that combination. */
export function harnessCapability(harness: AgentType, family: CapabilityFamily, billing: BillingSource): HarnessCapability | undefined {
  return HARNESS_CAPABILITIES.find((row) => row.harness === harness && row.family === family && row.billing === billing);
}

let offered: ReadonlyMap<string, ReadonlySet<string>> | undefined;

/**
 * What the table offers a new agent on `harness`. With a model id: whether it is
 * one of the `models` of a row of that harness, under any billing source (a
 * superseded model existing agents keep, `legacy`, is not offered). With
 * `"catalog"`: whether the harness has an available catalog row, so it offers the
 * live catalog's models at all; which ones is the catalog's call at run time.
 */
export function harnessOffers(harness: AgentType, llm: string | "catalog"): boolean {
  if (llm === "catalog") return HARNESS_CAPABILITIES.some((row) => row.harness === harness && row.family === "catalog" && row.available === true);
  offered ??= HARNESS_CAPABILITIES.reduce((map, row) => {
    if (row.family === "catalog") return map;
    const models = map.get(row.harness) ?? new Set<string>();
    for (const model of row.models) models.add(model);
    return map.set(row.harness, models);
  }, new Map<string, Set<string>>());
  return offered.get(harness)?.has(llm) ?? false;
}

/**
 * The execution protocols on which a harness holds each native tool call for the platform's approval (the installed
 * native approval adapter: Claude Code's stdio permission callback, Codex's patched approval registry). A harness or
 * protocol absent here cannot enforce a native tool policy, so an Ask setting on it is refused.
 */
export const NATIVE_TOOL_APPROVAL_PROTOCOLS: Readonly<Partial<Record<AgentType, readonly string[]>>> = {
  claude_code: ["legacy"],
  codex: ["legacy", "runs"],
};

/** Whether `harness` on `executionProtocol` (default `legacy`) can hold its native tool calls for a person's approval. */
export function enforcesNativeToolApproval(harness: string, executionProtocol = "legacy"): boolean {
  return NATIVE_TOOL_APPROVAL_PROTOCOLS[harness.toLowerCase() as AgentType]?.includes(executionProtocol) ?? false;
}

/** The T17 conformance scenarios (py/tests/conformance). */
export const CONFORMANCE_SCENARIOS = ["start", "tool_loop", "memory", "skill", "cancel", "resume", "restart"] as const;
export type ConformanceScenario = (typeof CONFORMANCE_SCENARIOS)[number];

/**
 * What the T17 suite proved for a harness, generated from its matrix: `verified` scenarios run in CI against
 * fixture engines and the loopback model (the real-binary job adds `realBinaryGate`); `unsupported` is a contract
 * the platform refuses by name; `gap` is a stated hole. `runScoped` says whether the harness can own a Run.
 */
export interface HarnessConformance {
  harness: AgentType;
  runScoped: boolean;
  scenarios: Record<ConformanceScenario, "verified" | "gap" | "unsupported">;
  /** A newer binding of the same run continuing the native session (answering after a native turn ended). */
  sameRunContinuation: "verified" | "unsupported";
  realBinaryGate: string | null;
  /** Set on ACP profiles: the evidence is the one shared ACP runtime, run against fixture ACP agents. */
  sharedRuntime?: "acp";
}

export const HARNESS_CONFORMANCE: readonly HarnessConformance[] = HARNESS_CONFORMANCE_ROWS;

/** The conformance row of a harness, or undefined when the suite does not cover it. */
export function harnessConformance(harness: AgentType): HarnessConformance | undefined {
  return HARNESS_CONFORMANCE.find((row) => row.harness === harness);
}

/**
 * How a harness reaches the platform MCP server `agentsky`:
 * - `native`: it has an MCP client; its runtime writes one configuration entry for the server.
 * - `bridged`: it has none of its own; its runtime passes the server to the agent when the agent advertises HTTP MCP
 *   (ACP `mcpCapabilities.http`), and otherwise the agent reaches the same tools with `actl tool`.
 * Every harness is one or the other, so every harness reaches the same tools.
 */
export type PlatformMcpTier = "native" | "bridged";

/**
 * How much of the MCP surface a harness's own client honors: `none` (no MCP client), `servers` (connects but cannot
 * filter tools) or `servers_filtered` (both). Mirrored by `MCP_SUPPORT` in py `agent.core.spec`, which enforces it at
 * pod boot (`py/tests/test_mcp_matrix_contract.py`).
 */
export type McpClientSupport = "none" | "servers" | "servers_filtered";

/** The MCP client of every harness. Read it through the functions below. */
export const HARNESS_MCP_CLIENT: Readonly<Record<AgentType, McpClientSupport>> = {
  jev: "none",
  agoragentic_acp: "none",
  amp_acp: "none",
  auggie: "none",
  autohand: "none",
  cline: "none",
  codebuddy_code: "none",
  cortex_code: "none",
  corust_agent: "none",
  crow_cli: "none",
  cursor: "none",
  deepagents: "none",
  devin: "none",
  dimcode: "none",
  dirac: "none",
  factory_droid: "none",
  fast_agent: "none",
  gemini: "none",
  github_copilot_cli: "none",
  glm_acp_agent: "none",
  antigravity_acp: "none",
  goose: "none",
  grok_build: "none",
  harn: "none",
  junie: "none",
  kilo: "none",
  kimchi: "none",
  minimax_code: "none",
  minion_code: "none",
  mistral_vibe: "none",
  nova: "none",
  poolside: "none",
  qoder: "none",
  qwen_code: "none",
  sigit: "none",
  stakpak: "none",
  vtcode: "none",
  code_assistant: "none",
  docker_cagent: "none",
  kiro: "none",
  muse_code: "none",
  openhands: "none",

  claude_code: "servers_filtered",
  codex: "servers_filtered",
  openclaw: "servers_filtered",
  opencode: "servers_filtered",
  kimi_code: "servers_filtered",
  hermes: "servers_filtered",
  dsh: "servers",
  pi: "servers_filtered",
  workspace_acp: "none",
};


/** The platform MCP tier of a harness. */
export function platformMcpTier(harness: AgentType): PlatformMcpTier {
  return HARNESS_MCP_CLIENT[harness] === "none" ? "bridged" : "native";
}

/** Whether MCP servers can be written into a harness's own configuration: it has an MCP client. */
export function takesMcpServers(harness: AgentType): boolean {
  return HARNESS_MCP_CLIENT[harness] !== "none";
}

/** Whether a harness enforces a server's tool include and exclude lists. */
export function filtersMcpTools(harness: AgentType): boolean {
  return HARNESS_MCP_CLIENT[harness] === "servers_filtered";
}

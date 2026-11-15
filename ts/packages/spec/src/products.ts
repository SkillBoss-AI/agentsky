import { z } from "zod";
import {
  REASONING_EFFORT_VALUES, instructionFileSchema, mcpServersSchema,
  sessionResourcesParamSchema, skillsArraySchema, userMessageEventSchema,
  systemMessageEventSchema,
} from "./index";
import { capabilityInputsSchema } from "./compatibility";

/** Hard per-session spend cap. `amount` is a whole number of US cents as an
 *  integer decimal string with no leading zeros ("125" is $1.25); enforcement
 *  runs between units of work, so one in-flight unit may overshoot the cap. */
export const budgetSchema = z.object({
  type: z.literal("limit"),
  max_list_cost: z.object({
    amount: z
      .string()
      .min(1)
      .max(15)
      .describe('Whole US cents as an integer decimal string, e.g. "125" for $1.25'),
    currency: z.literal("USD"),
  }),
});

export const productRefSchema = z.string().min(1).max(240);

export const agentAddonsSchema = z.object({
  vault_ids: z.array(z.string().min(1)).max(10).optional(),
  environment_id: z.string().min(1).optional(),
  resources: sessionResourcesParamSchema.optional(),
  instructions: z.array(instructionFileSchema).max(20).optional(),
  skills: skillsArraySchema.optional(),
  mcp_servers: mcpServersSchema.optional(),
  capabilities: capabilityInputsSchema.optional(),
  model: z.string().min(1).optional(),
  reasoning_effort: z.enum(REASONING_EFFORT_VALUES).nullable().optional(),
  vcpus: z.number().int().positive().optional(),
  memory_mb: z.number().int().positive().optional(),
  model_billing: z.enum(["platform", "account"]).optional(),
  session_budget: budgetSchema.optional(),
}).strict();

export const modelAddonsSchema = z.object({
  max_output_tokens: z.number().int().positive().optional(),
  temperature: z.number().finite().optional(),
  top_p: z.number().finite().optional(),
  stop: z.union([z.string(), z.array(z.string())]).optional(),
  response_format: z.record(z.string(), z.unknown()).optional(),
  tools: z.array(z.record(z.string(), z.unknown())).optional(),
  tool_choice: z.union([z.string(), z.record(z.string(), z.unknown())]).optional(),
}).strict();

export const modelNativeEnvelopeSchema = z.discriminatedUnion("wire", [
  z.object({ wire: z.literal("openai"), path: z.enum(["/v1/chat/completions", "/v1/responses", "/v1/embeddings"]), body: z.record(z.string(), z.unknown()) }).strict(),
  z.object({ wire: z.literal("anthropic"), path: z.literal("/v1/messages"), body: z.record(z.string(), z.unknown()) }).strict(),
  z.object({ wire: z.literal("decisions"), path: z.literal("/api/alpha/decisions"), body: z.record(z.string(), z.unknown()) }).strict(),
]);

export const modelRunInputSchema = z.union([z.string().min(1), modelNativeEnvelopeSchema, z.record(z.string(), z.unknown())]).superRefine((input, context) => {
  if (typeof input === "object" && ["wire", "path", "body"].some(key => key in input) && !modelNativeEnvelopeSchema.safeParse(input).success) {
    context.addIssue({ code: "custom", message: "Native model envelopes require a registered wire, path and object body, with no additional fields" });
  }
});

export const createProductAgentSchema = z.object({
  product: productRefSchema,
  name: z.string().max(60).optional(),
  instructions: z.string().max(100_000).optional(),
  addons: agentAddonsSchema.optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
}).strict();

export const prepareProductSessionSchema = z.object({
  product: productRefSchema,
  addons: agentAddonsSchema.optional(),
  title: z.string().max(120).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
}).strict();

export const createRunSchema = z.object({
  product: productRefSchema,
  input: z.unknown().refine(value => value !== undefined && value !== null, "input is required"),
  addons: z.record(z.string(), z.unknown()).optional(),
  session_id: z.string().min(1).optional(),
  agent_id: z.string().min(1).max(200).optional(),
  stream: z.boolean().optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
  /** Run an Agent on a Mac instead of the cloud: your own Mac, or a teammate's Mac its owner lends you in this workspace. */
  executor: z.object({ kind: z.literal("mac"), machine_id: z.string().min(1).max(200) }).strict().optional(),
}).strict();

export const agentRunInputSchema = z.union([
  z.string().min(1).max(500_000),
  z.object({ events: z.array(z.union([userMessageEventSchema, systemMessageEventSchema])).min(1).max(2)
    .refine(events => events[0]?.type === "user.message" && (events.length === 1 || events[1]?.type === "system.message"), "A Run starts with one user message and an optional trailing system message") }).strict(),
]);

export const runEventsSchema = z.object({
  events: z.array(z.union([
    userMessageEventSchema, systemMessageEventSchema,
    z.object({ type: z.literal("user.interrupt") }).strict(),
  ])).min(1).max(2).refine(events =>
    (events.length === 1 && events[0]?.type === "user.interrupt") ||
    (events[0]?.type === "user.message" && (events.length === 1 || events[1]?.type === "system.message")),
    "Controls accept one interrupt or one user message with an optional trailing system message"),
}).strict();

export const publishProductSchema = z.object({
  slug: z.string().regex(/^[a-z0-9][a-z0-9-]*\/[a-z0-9][a-z0-9-]*$/).max(180).optional(),
  description: z.string().max(2000).optional(),
}).strict();

export const migrateSessionExecutionSchema = z.object({
  execution: z.object({ product: productRefSchema, expected_generation: z.number().int().min(0) }).strict(),
}).strict();

export const sessionAddonsPatchSchema = z.object({
  addons: z.object({ skills: skillsArraySchema.optional(), capabilities: capabilityInputsSchema.optional() }).strict()
    .refine(value => value.skills !== undefined || value.capabilities !== undefined, "Supply a skills or capabilities overlay"),
  expected_addons_revision: z.number().int().min(0),
  metadata: z.record(z.string(), z.unknown()).optional(),
}).strict();

export type AgentAddons = z.infer<typeof agentAddonsSchema>;
export type CreateProductAgentInput = z.infer<typeof createProductAgentSchema>;
export type PrepareProductSessionInput = z.infer<typeof prepareProductSessionSchema>;
export type CreateRunInput = z.infer<typeof createRunSchema>;

/**
 * Who stands behind a run when several people share a Session (RFC-0184 F66): who started it, the identity and
 * credential it acts with, whose account pays, and where it executes. Every field is fixed at admission except the
 * executor, which names the runtime the run holds now.
 */
export const runAttributionSchema = z.object({
  initiator: z.object({ user_id: z.string() }),
  acting: z.object({ user_id: z.string(), token_id: z.string().nullable(), memory_user_id: z.string().nullable(), channel: z.string() }),
  payer: z.object({ user_id: z.string(), kind: z.enum(["workspace", "personal"]) }),
  /**
   * Null until a runtime is bound. `cloud` names the pod provider; `mac` names the Mac that holds (or last held) the
   * run's lease and the device owner who authorized it, who may differ from the initiator on a lent Mac.
   */
  executor: z.object({ kind: z.enum(["cloud", "mac"]), provider: z.string().nullable(), machine_id: z.string().nullable(), device_owner_user_id: z.string().nullable() }).nullable(),
});
export type RunAttribution = z.infer<typeof runAttributionSchema>;

export const publicRunSchema = z.object({
  id: z.string(), product: z.string().nullable(), session_id: z.string().nullable(), agent_id: z.string().optional(),
  status: z.enum(["queued", "running", "waiting_input", "stopping", "completed", "interrupted", "failed", "blocked", "reconciling"]),
  output: z.unknown(), output_available: z.boolean().optional(), usage: z.unknown(), billing: z.unknown(), error: z.unknown(),
  artifact: z.object({ id: z.string(), mediaType: z.string(), url: z.string().url() }).optional(),
  source: z.object({ goal_id: z.string().optional(), iteration: z.number().int().optional(), routine_run_id: z.string().optional(), routine_id: z.string().optional() }).optional(),
  /** The run this one retried (`run.retry`). */
  retry_of: z.string().optional(),
  attribution: runAttributionSchema.optional(),
  created_at: z.string(), completed_at: z.string().nullable(),
});
export type PublicRun = z.infer<typeof publicRunSchema>;

// ---------------------------------------------------------------------------
// Per-turn usage report (RFC-0035 §6.2). Wire contract between agent pods
// (py/agent/core usage.py — hand-mirrored, keep in sync) and the platform's
// pod-plane usage route. camelCase on the wire.
//
// idempotencyKey is minted POD-SIDE as uuid4().hex, once per turn BEFORE the
// reporter's retry loop — it is the exactly-once token. The server namespaces
// it as `<agentInstanceId>:<idempotencyKey>`, so a pod can only ever collide
// with itself. costUsd is the RAW provider-reported cost; markup is applied
// host-side only.
// ---------------------------------------------------------------------------
import { z } from "zod";

/** One subscription allowance window as the vendor's own CLI last reported it. */
export const rateLimitWindowSchema = z.object({
  /** The vendor's window name: `five_hour`, `seven_day`, `primary`, ... */
  window: z.string().min(1).max(64),
  usedPercent: z.number().min(0).max(100),
  resetsAt: z.iso.datetime({ offset: true }).nullish(),
  windowMinutes: z.number().int().positive().nullish(),
});

export type RateLimitWindow = z.infer<typeof rateLimitWindowSchema>;

export const usageReportSchema = z.object({
  idempotencyKey: z.string().min(1).max(128),
  /** "turn" = pod self-report (one per turn); "model-gateway" = RFC-0071
   *  gateway-metered report (one per upstream model call). */
  source: z.enum(["turn", "model-gateway"]).default("turn"),

  inputTokens: z.number().int().min(0).default(0),
  outputTokens: z.number().int().min(0).default(0),
  cachedInputTokens: z.number().int().min(0).default(0),
  cacheCreationTokens: z.number().int().min(0).default(0),

  /** Anthropic cache-write TTL breakdown (1h writes price at 2×, 5m at
   *  1.25×); gateway-sourced only, null when the vendor gave no breakdown. */
  cacheCreation5mTokens: z.number().int().min(0).nullish(),
  cacheCreation1hTokens: z.number().int().min(0).nullish(),

  /** RAW provider-reported cost in USD; null/absent when the runner has none. */
  costUsd: z.number().finite().nullish(),
  model: z.string().max(200).nullish(),
  /** Echo of the pod's AGENT_LLM_PROVIDER env (pod reports) or the routed
   *  provider family (gateway reports); never guessed. */
  provider: z.string().max(100).nullish(),
  /** The supplier that actually served the call (gateway reports only), e.g.
   *  `subscription-pool` or `socheap` for the `socheap-anthropic` family. */
  supplier: z.string().max(100).nullish(),
  /** Subscription-pool account (its auth file name, never token material)
   *  that answered, when `supplier` is `subscription-pool`. */
  poolAccount: z.string().min(1).max(200).nullish(),
  /** Every subscription-pool account tried for the call, in order. */
  poolAttempts: z.array(z.string().min(1).max(200)).max(16).nullish(),

  basis: z.enum(["provider", "estimated"]).default("provider"),
  interrupted: z.boolean().default(false),
  durationMs: z.number().int().min(0).nullish(),
  /** Plan allowance windows observed during a subscription turn (pod reports only). */
  rateLimits: z.array(rateLimitWindowSchema).max(16).optional(),
  /** Supplier request start, set by the trusted model gateway. */
  occurredAt: z.iso.datetime({ offset: true }).nullish(),
  /** Trusted product origin captured by the model gateway at call start. */
  promotionScope: z.enum(["ANY", "PLAYGROUND"]).optional(),
  /** Gateway-owned request identity, independent of a recycled supplier id. */
  gatewayRequestId: z.string().min(1).max(200).nullish(),

  // RFC-0071 gateway-sourced fields; absent on pod reports.
  /** Vendor-assigned response id — auditable against the vendor. */
  upstreamRequestId: z.string().max(200).nullish(),
  wire: z.enum(["anthropic", "openai", "decisions", "cursor-native"]).nullish(),
  streamed: z.boolean().nullish(),
  metered: z.enum(["parsed", "unparsed", "aborted"]).nullish(),
  httpStatus: z.number().int().nullish(),
  /** The vendor's usage object verbatim, for reconciliation. */
  usageRaw: z.unknown().nullish(),
});

export type UsageReport = z.infer<typeof usageReportSchema>;

// The provider contract of each replaceable namespace (RFC-0183 section 15, RFC-0184 F54).
//
// A namespace is a set of operations on the operation table. Its contract is those operations' input and output
// schemas, read from the table itself, so there is no second registry: a namespace names the path prefixes it owns
// and the table supplies the rest. A person's provider implements every operation in the contract, answers under the
// platform's operation ids, and is reached through the same `/v1` routes, so MCP tools and `sky` (both clients of
// `/v1`) reach it unchanged. The control plane (identity, the payer, `PolicyRule`, audit) is never replaceable.
import { z } from "zod";
import type { AnyOperation } from "./operations/define";
import { OPERATION_GROUPS } from "./operations";

/** The version of the wire a provider speaks; a provider states it in its descriptor and every call carries it. */
export const PROVIDER_CONTRACT_VERSION = 1;
export const PROVIDER_CONTRACT_HEADER = "agentsky-provider-contract";

export type NamespaceId = "files" | "memory" | "browser" | "sandbox" | "schedules" | "search" | "media" | "db" | "channels" | "hosting" | "email" | "meetings";

/** What a namespace's provider must do, what it relies on, what it costs, and how a workspace moves to and from it. */
export type NamespaceContract = {
  namespace: NamespaceId;
  title: string;
  /** Path prefixes on the operation table this namespace owns; its operations are every table entry under them. */
  prefixes: string[];
  /** `implemented`: the platform routes this namespace to a bound provider today. `contract`: the contract is stated, routing is not built. `pending`: its operations are not on the table yet. */
  routing: "implemented" | "contract" | "pending";
  /** Why a pending namespace has no operations yet: the PR that puts them on the table. */
  pendingOn?: string;
  /** Capabilities the provider takes over from the platform when it is bound: the work the hosted service stops doing. */
  takesOver: string[];
  /** What still runs on the platform for every call, bound or not, and the namespaces the provider may call back. */
  dependsOn: { controlPlane: ("identity" | "policy" | "payer" | "audit")[]; namespaces: NamespaceId[]; note?: string };
  /** What a call costs. The platform charges only its own provider; a call to a person's own provider is audited, never charged. */
  cost: { platform: string; ownProvider: "not charged; audited" };
  /** How a workspace moves onto its own provider and back. */
  migration: string[];
};

const CONTROL_PLANE: NamespaceContract["dependsOn"]["controlPlane"] = ["identity", "policy", "payer", "audit"];
const OWN = "not charged; audited" as const;

export const NAMESPACE_CONTRACTS: readonly NamespaceContract[] = [
  {
    namespace: "meetings",
    title: "Meeting recorder",
    prefixes: ["/meeting-auto-join"],
    routing: "implemented",
    takesOver: ["reading the person's calendars for meetings to record", "booking, keeping and withdrawing recorders", "placing notes and videos"],
    dependsOn: { controlPlane: CONTROL_PLANE, namespaces: [], note: "The hosted recorder books through the gateway's `recall` endpoints; a bound provider brings its own recorder and calendar access." },
    cost: { platform: "Each hosted recorder is prepaid through the gateway's `recall/bot-create` run on the person's key, at the gateway's price.", ownProvider: OWN },
    migration: [
      "Read the current setting and bookings with GET /v1/meeting-auto-join and carry them into the provider.",
      "Turn hosted auto-join off with PUT /v1/meeting-auto-join {\"enabled\": false}: every recorder not yet in its meeting is withdrawn, so nothing is booked twice.",
      "Bind the namespace to the provider; from the next call every meeting operation goes there, and the hosted scheduler books nothing more.",
      "To return, bind the namespace back to \"platform\" and turn auto-join on again; hosted bookings start from the next calendar read.",
    ],
  },
  {
    namespace: "schedules",
    title: "Schedules",
    prefixes: ["/routines", "/routine-runs"],
    routing: "implemented",
    takesOver: ["keeping routines and their runs", "firing routines on their schedule, inbound URL and chat triggers"],
    dependsOn: { controlPlane: CONTROL_PLANE, namespaces: [], note: "Only the routine operations on the operation table are in the contract; the hand-written /routines routes answer 409 `namespace_bound` while the namespace is bound, until they move onto the table." },
    cost: { platform: "Each hosted routine run starts a session, charged as that session's model and compute use.", ownProvider: OWN },
    migration: [
      "Read the routines and their runs with GET /v1/routines and GET /v1/routine-runs and carry them into the provider.",
      "Bind the namespace; from the next call the routine operations go to the provider, and the platform fires none of the workspace's routines (each due fire is recorded as skipped, with no session and no charge).",
      "To return, unbind the namespace; the platform's routines fire again from their next occurrence, and missed fires are not backfilled.",
    ],
  },
  contract("browser", "Browser", ["/browser_profiles"], ["keeping browser profiles and their logins"], "Browser time is charged as session compute."),
  contract("memory", "Memory", ["/memory_stores"], ["storing, versioning and searching memory"], "Not charged per call today."),
  contract("files", "Storage and files", ["/files"], ["storing file bytes and serving signed links"], "Storage is charged by size and transfer where metered."),
  contract("channels", "Channels", ["/channels"], ["delivering and receiving chat-app messages"], "Not charged per message today."),
  contract("search", "Web search", ["/search"], ["web search and page reads in one result contract"], "Each search is a gateway run on the caller's key, at the gateway's price."),
  contract("media", "Media", ["/media"], ["image, video and speech generation and transcription jobs, and saving their media to Files"], "Each job is a gateway run on the caller's key, at the gateway's price."),
  contract("email", "Email", ["/emails"], ["sending and listing the workspace's transactional email"], "Not charged per message; sending is held to the workspace's rolling 24-hour limit."),
  pending("sandbox", "Sandbox", ["/sandbox"], "#5225 (sandbox exec, file write and ports on the table)", ["exec, file write and port sharing in the session's machine"]),
  contract("db", "Database", ["/db"], ["a key-value store per workspace"], "Values are files of the workspace's database task, stored and billed as the workspace's files."),
  contract("hosting", "Hosting", ["/sites"], ["publishing sites at a stable address"], "Not charged per call today."),
];

function contract(namespace: NamespaceId, title: string, prefixes: string[], takesOver: string[], platform: string): NamespaceContract {
  return {
    namespace, title, prefixes, routing: "contract", takesOver,
    dependsOn: { controlPlane: CONTROL_PLANE, namespaces: [] },
    cost: { platform, ownProvider: OWN },
    migration: ["Export with the namespace's read operations, implement the contract, bind the namespace, then switch the hosted work off. Routing for this namespace is not built yet."],
  };
}

function pending(namespace: NamespaceId, title: string, prefixes: string[], pendingOn: string, takesOver: string[]): NamespaceContract {
  return { ...contract(namespace, title, prefixes, takesOver, "Priced with its operations when they land."), routing: "pending", pendingOn, migration: [`Its operations are not on the table yet: ${pendingOn}.`] };
}

/** The namespaces the session owns as its own record and delivery, and the control plane: never bound to a provider. */
export const NOT_REPLACEABLE = ["artifacts", "agents", "secrets", "notify", "identity", "policy", "payer", "audit"] as const;

const underPrefix = (path: string, prefix: string) => path === prefix || path.startsWith(`${prefix}/`);

/** Every table operation a namespace owns, in table order. */
export function namespaceOperations(namespace: NamespaceId, groups = OPERATION_GROUPS): AnyOperation[] {
  const c = contractFor(namespace);
  return groups.flatMap((group) => group.operations).filter((op) => c.prefixes.some((prefix) => underPrefix(op.http.path, prefix)));
}

export function contractFor(namespace: NamespaceId): NamespaceContract {
  const c = NAMESPACE_CONTRACTS.find((entry) => entry.namespace === namespace);
  if (!c) throw new Error(`no provider contract for namespace ${namespace}`);
  return c;
}

/** The namespace a table operation belongs to, or null when it belongs to none (the control plane, the session record). */
export function namespaceOf(op: AnyOperation): NamespaceId | null {
  return NAMESPACE_CONTRACTS.find((c) => c.prefixes.some((prefix) => underPrefix(op.http.path, prefix)))?.namespace ?? null;
}

/**
 * The published contract of a namespace, as JSON: each operation's id, route, input JSON Schema and documented
 * responses. A provider implements against this; the platform checks a provider's descriptor against its ids.
 */
export function contractDocument(namespace: NamespaceId) {
  const c = contractFor(namespace);
  return {
    contract: `${namespace}@${PROVIDER_CONTRACT_VERSION}`,
    namespace,
    title: c.title,
    routing: c.routing,
    operations: namespaceOperations(namespace).map((op) => {
      const { $schema: _, ...input } = z.toJSONSchema(op.input, { io: "input", unrepresentable: "any" }) as Record<string, unknown>;
      return { id: op.id, method: op.http.method, path: op.http.path, scope: op.scope, effect: op.effect, input, responses: op.surfaces.openapi.responses };
    }),
    takesOver: c.takesOver,
    dependsOn: c.dependsOn,
    cost: c.cost,
    errors: PROVIDER_ERRORS,
    migration: c.migration,
  };
}

/**
 * The errors a bound namespace answers with when its provider fails, named in the gateway's provider vocabulary
 * (`@gateway/providers` errors). A refusal the provider states itself (`{error: {code, message}}` with 400, 404, 409
 * or 422) reaches the caller as it was sent. A bound namespace never falls back to the platform.
 */
export const PROVIDER_ERRORS = {
  provider_not_configured: { status: 503, when: "The namespace is bound but its provider's address or secret is missing." },
  provider_unavailable: { status: 502, when: "The provider could not be reached, or answered 5xx." },
  provider_timeout: { status: 504, when: "The provider did not answer in time; the call may have run there." },
  provider_auth: { status: 502, when: "The provider refused the platform's credential (401 or 403)." },
  provider_rate_limited: { status: 429, when: "The provider answered 429." },
  provider_rejected: { status: 400, when: "The provider refused the call with a status it may not pass through." },
  provider_contract_mismatch: { status: 502, when: "The provider's descriptor lacks an operation of the contract, or speaks another version." },
  provider_address_not_allowed: { status: 502, when: "The provider's host resolves to an address off the public internet: private, loopback, link-local, the metadata address, or an IPv4-mapped IPv6 form of one." },
  provider_invalid_response: { status: 502, when: "The provider's answer is not JSON, or does not match the operation's documented response for its status." },
} as const;
export type NamespaceProviderErrorCode = keyof typeof PROVIDER_ERRORS;
/** Statuses a provider's own refusal keeps, with its code and message. */
export const PASSTHROUGH_STATUSES = [400, 404, 409, 422] as const;

const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);
const providerUrl = z.string().url().refine((value) => {
  const url = new URL(value);
  return url.protocol === "https:" || (url.protocol === "http:" && LOOPBACK.has(url.hostname));
}, "a provider is reached over https, or over http on a loopback address");

/** One namespace's binding: the platform (the default), or a provider at `url` with its secret in `secret_env`. */
export const providerBindingSchema = z.union([
  z.literal("platform"),
  z.object({ url: providerUrl, secret_env: z.string().regex(/^[A-Z][A-Z0-9_]*$/).optional() }).strict(),
]);
export type ProviderBinding = z.infer<typeof providerBindingSchema>;

/**
 * Parses a deployment's `[providers]` table (`AGENTSKY_PROVIDERS`, JSON). Unknown namespaces, non-replaceable ones and a
 * namespace whose operations are not on the table yet are refused, so a typo never leaves a call on the platform.
 */
export function parseProviderBindings(text: string | undefined | null): Partial<Record<NamespaceId, ProviderBinding>> {
  if (!text?.trim()) return {};
  const raw = z.record(z.string(), providerBindingSchema).parse(JSON.parse(text));
  const out: Partial<Record<NamespaceId, ProviderBinding>> = {};
  for (const [name, binding] of Object.entries(raw)) out[(binding === "platform" ? knownNamespace(name) : bindableNamespace(name)).namespace] = binding;
  return out;
}

/** The contract of a namespace by name; throws, naming the namespaces, for anything else. */
export function knownNamespace(name: string): NamespaceContract {
  if ((NOT_REPLACEABLE as readonly string[]).includes(name)) throw new Error(`${name} is not replaceable: it is the hosted control plane or the session's own record`);
  const c = NAMESPACE_CONTRACTS.find((entry) => entry.namespace === name);
  if (!c) throw new Error(`${name} is not a namespace; the namespaces are ${NAMESPACE_CONTRACTS.map((entry) => entry.namespace).join(", ")}`);
  return c;
}

/** The contract of a namespace that can be bound to a provider today; throws with the reason otherwise. */
export function bindableNamespace(name: string): NamespaceContract {
  const c = knownNamespace(name);
  if (c.routing !== "implemented") throw new Error(`${name} cannot be bound to a provider yet: ${c.routing === "pending" ? `its operations are pending on ${c.pendingOn}` : "its routing is not built"}`);
  return c;
}

/** Why an address cannot be a provider's, or null when it can: https, or http on a loopback address. */
export function providerUrlProblem(url: string): string | null {
  const parsed = providerUrl.safeParse(url);
  return parsed.success ? null : (parsed.error.issues[0]?.message ?? "not a URL");
}

/**
 * Whether the platform's own service does a namespace's work in this deployment. The hosted service checks it before
 * doing work no call asked for (a scheduler), so a namespace bound to a provider is never served, or charged, twice.
 */
export function platformServes(namespace: NamespaceId, env: Record<string, string | undefined>): boolean {
  const binding = parseProviderBindings(env.AGENTSKY_PROVIDERS)[namespace];
  return !binding || binding === "platform";
}

/** What a provider answers at its address with GET: the contract it speaks and the operations it implements. */
export const providerDescriptorSchema = z.object({ contract: z.string(), operations: z.array(z.string()) }).passthrough();

/** The operations of a namespace a descriptor does not implement, or the version it gets wrong; empty when it fits. */
export function descriptorProblems(namespace: NamespaceId, descriptor: unknown): string[] {
  const parsed = providerDescriptorSchema.safeParse(descriptor);
  if (!parsed.success) return ["the descriptor is not {contract, operations}"];
  const problems: string[] = [];
  const want = `${namespace}@${PROVIDER_CONTRACT_VERSION}`;
  if (parsed.data.contract !== want) problems.push(`speaks ${parsed.data.contract}, not ${want}`);
  const have = new Set(parsed.data.operations);
  for (const op of namespaceOperations(namespace)) if (!have.has(op.id)) problems.push(`does not implement ${op.id}`);
  return problems;
}

/** The body the platform sends a provider for one call. */
export type ProviderCall = {
  contract: string;
  namespace: NamespaceId;
  operation: string;
  input: unknown;
  params: Record<string, string>;
  query: Record<string, unknown>;
  caller: { user: string; workspace: string | null };
};

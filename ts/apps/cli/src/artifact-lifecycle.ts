import { readFileSync, writeFileSync } from "node:fs";
import type { Command } from "commander";
import { z } from "zod";
import { api, apiBytes } from "./api.js";

const id = z.string().min(1).max(200);
const request = z.string().min(16).max(120);
const uuid = z.string().uuid();
const integer = (value: string) => z.number().int().nonnegative().safe().parse(Number(value));
const seg = (value: string) => encodeURIComponent(id.parse(value));
const output = (value: unknown) => console.log(JSON.stringify(value, null, 2));

/** Operates one explicit verified legacy file activation; resumes the exact owner request. */
export function artifactActivationOperation(operation: "read" | "prepare" | "import" | "revisions" | "activate" | "cancel", target: string, options: { requestId?: string; after?: string } = {}): Promise<unknown> {
  const path = `/artifacts/adoptions/${seg(target)}/activation`;
  if (operation === "read") return api("GET", path);
  if (operation === "revisions") return api("GET", `${path}/revisions${options.after === undefined ? "" : `?after=${integer(options.after)}`}`);
  return api("POST", operation === "prepare" ? path : `${path}/${operation}`, { request_id: request.parse(options.requestId) });
}

/** Reads or advances the existing source fence without activating a second writer. */
export function sourceArtifactActivationOperation(operation: "prepare" | "proof" | "history" | "forward" | "cancel", source: string, options: { target: string; requestId: string; after?: string }): Promise<unknown> {
  const selector = { target_id: id.parse(options.target), request_id: request.parse(options.requestId) };
  const path = `/consumer/artifact-activations/${seg(source)}`;
  if (operation === "proof" || operation === "history") return api("GET", `${path}${operation === "history" ? "/history" : ""}?${new URLSearchParams({ ...selector, ...(options.after === undefined ? {} : { after: String(integer(options.after)) }) })}`);
  return api("POST", operation === "prepare" ? path : `${path}/${operation}`, selector);
}

/** Reads and recovers the exact canonical content operation; never retries with a new identity. */
export function artifactContentOperation(operation: "prepare" | "read" | "commit" | "close", artifact: string, options: { requestId?: string; operation?: string; input?: unknown; content?: Uint8Array }): Promise<unknown> {
  const path = `/artifacts/${seg(artifact)}/mutations`;
  if (operation === "prepare") return api("POST", path, options.input);
  const concrete = `${path}/${seg(uuid.parse(options.requestId))}`;
  if (operation === "read") return api("GET", `${concrete}?operation=${z.enum(["status", "reserve", "claim", "settle", "close"]).parse(options.operation ?? "status")}`);
  if (operation === "close") return api("DELETE", concrete);
  if (!options.content) throw new Error("Exact raw bytes are required.");
  return api("PUT", concrete, { content_base64: Buffer.from(options.content).toString("base64") });
}

/** Discover only active adopted files using real scope and a bound opaque cursor. */
export function listAdoptedArtifacts(options: { origin?: string; limit?: string; cursor?: string; q?: string; visibility?: string; scope?: string; folder?: string; kind?: string }): Promise<unknown> {
  const selected = z.object({ origin: z.enum(["consumer_adopted", "execution"]).optional(), limit: z.number().int().min(1).max(50).optional(), cursor: z.string().optional(), q: z.string().max(120).optional(), visibility: z.enum(["all", "only_me", "public"]).optional(), scope: z.string().regex(/^(all|mine|workspace:[a-f0-9]{64})$/).optional(), folder: z.enum(["artifacts", "meetings"]).optional(), kind: z.literal("design_system").optional() }).strict().parse({ ...options, ...(options.limit === undefined ? {} : { limit: Number(options.limit) }) });
  const query = new URLSearchParams({ origin: "consumer_adopted" });
  for (const [key, value] of Object.entries(selected)) if (value !== undefined) query.set(key, String(value));
  return api("GET", `/artifacts?${query}`);
}

/** Reads or changes what a published page can spend. */
export function pageBackendOperation(operation: "get" | "limit" | "confirm", artifact: string, cents?: string) {
  const path = `/artifacts/${seg(artifact)}/page-backend`;
  if (operation === "get") return api("GET", path);
  return api("PATCH", path, operation === "confirm" ? { confirm_spends_owner_credits: true } : { spend_limit_cents: z.coerce.number().int().min(0).max(1_000_000).parse(cents) });
}

/** Registers activation, content and policy commands on the existing artifact owner. */
export function registerArtifactLifecycleCommands(artifact: Command): void {
  artifact.command("list-adopted").description("list canonical owner files; execution origin selects private generated meeting notes with read-only bodies")
    .option("--origin <origin>", "consumer_adopted (default) or execution; execution notes are private and generated-body read-only")
    .option("--limit <number>", "page size, 1 to 50").option("--cursor <cursor>", "exact prior opaque cursor")
    .option("--q <text>", "name search, at most 120 characters").option("--visibility <visibility>", "all, only_me or public")
    .option("--scope <scope>", "all, mine or workspace:<64-hex workspace key>").option("--folder <folder>", "artifacts or meetings")
    .option("--kind <kind>", "design_system")
    .action(async (options: Parameters<typeof listAdoptedArtifacts>[0]) => output(await listAdoptedArtifacts(options)));
  artifact.command("inspect <id>").description("read task, adopted owner or private execution identity/history; execution task_id=null, run_id, can_edit=false, separate can_discuss")
    .action(async (target: string) => output(await api("GET", `/artifacts/${seg(target)}`)));
  const activation = artifact.command("activation").description("explicit legacy file cutover: prepare, import all history, forward, activate; resume exact requests");
  for (const [operation, command] of [
    ["read", activation.command("read <target>")],
    ["prepare", activation.command("prepare <target>")],
    ["import", activation.command("import <target>")],
    ["revisions", activation.command("revisions <target>")],
    ["activate", activation.command("activate <target>")],
    ["cancel", activation.command("cancel <target>")],
  ] as const) {
    command.description(operation === "cancel" ? "cancel before import only; imported requests must finish forward/activate" : operation === "import" ? "import one retained revision per call; repeat same request until imported" : `${operation} the exact canonical activation (owner write bearer)`);
    if (operation === "revisions") command.option("--after <version>", "bounded history cursor");
    else if (operation !== "read") command.requiredOption("--request-id <id>", "stable activation request, 16 to 120 characters");
    command.action(async (target: string, options: { requestId?: string; after?: string }) => output(await artifactActivationOperation(operation, target, options)));
  }
  for (const [operation, command] of [
    ["prepare", activation.command("source-prepare <source>")],
    ["proof", activation.command("source-proof <source>")],
    ["history", activation.command("source-history <source>")],
    ["forward", activation.command("source-forward <source>")],
    ["cancel", activation.command("source-cancel <source>")],
  ] as const) {
    command.description(`${operation} the original source fence; exact owner/target/request only`)
      .requiredOption("--target <id>", "canonical target").requiredOption("--request-id <id>", "exact activation request");
    if (operation === "history") command.option("--after <version>", "bounded history cursor");
    command.action(async (source: string, options: { target: string; requestId: string; after?: string }) => output(await sourceArtifactActivationOperation(operation, source, options)));
  }
  activation.command("source-original <source> <version>").description("download exact retained raw source bytes during activation")
    .requiredOption("--target <id>", "canonical target").requiredOption("--request-id <id>", "exact activation request").requiredOption("-o, --out <path>", "raw bytes destination")
    .action(async (source: string, version: string, options: { target: string; requestId: string; out: string }) => {
      const selected = z.number().int().positive().safe().parse(Number(version));
      const query = new URLSearchParams({ target_id: id.parse(options.target), request_id: request.parse(options.requestId) });
      const result = await apiBytes("GET", `/consumer/artifact-activations/${seg(source)}/revisions/${selected}?${query}`);
      writeFileSync(options.out, result.bytes);
    });
  const content = artifact.command("content").description("canonical adopted-file revisions and original owner capacity recovery");
  content.command("prepare <id>").description("prepare immutable UUID/base/hash/size/media/site/restore facts from a JSON file")
    .requiredOption("--input <path>", "exact JSON request file; no owner/actor overrides")
    .action(async (target: string, options: { input: string }) => output(await artifactContentOperation("prepare", target, { input: JSON.parse(readFileSync(options.input, "utf8")) })));
  content.command("read <id>").requiredOption("--request-id <uuid>", "exact UUID content request").option("--operation <purpose>", "status, reserve, claim, settle or close", "status")
    .action(async (target: string, options: { requestId: string; operation: string }) => output(await artifactContentOperation("read", target, options)));
  content.command("commit <id>").description("commit exact raw bytes; hash/size, current edit policy and base CAS are checked")
    .requiredOption("--request-id <uuid>", "exact prepared UUID").requiredOption("--file <path>", "original raw bytes")
    .action(async (target: string, options: { requestId: string; file: string }) => output(await artifactContentOperation("commit", target, { requestId: options.requestId, content: readFileSync(options.file) })));
  content.command("close <id>").description("close uncommitted request; capacity stays charged until actual generation reclamation")
    .requiredOption("--request-id <uuid>", "exact UUID request")
    .action(async (target: string, options: { requestId: string }) => output(await artifactContentOperation("close", target, options)));
  for (const [operation, command] of [
    ["reserve", content.command("source-reserve <source>")],
    ["claim", content.command("source-claim <source>")],
    ["settle", content.command("source-settle <source>")],
    ["close", content.command("source-close <source>")],
  ] as const) command
    .description(`${operation} one purpose-bound source admission; same caller and exact request`)
    .requiredOption("--target <id>", "canonical target").requiredOption("--request-id <uuid>", "exact UUID content request")
    .action(async (source: string, options: { target: string; requestId: string }) => output(await api("POST", `/consumer/artifact-content/${seg(source)}/${operation}`, { target_id: id.parse(options.target), request_id: uuid.parse(options.requestId) })));
  const artifactReclamation = artifact.command("reclamation").description("retired owner files: durable actual-byte reclamation and original capacity release");
  artifactReclamation.command("read <id>").description("read exact reclamation progress; owner write scope required")
    .requiredOption("--request-id <uuid>", "exact reclamation request")
    .action(async (target: string, options: { requestId: string }) => output(await api("GET", `/artifacts/${seg(target)}/reclamation?${new URLSearchParams({ request_id: uuid.parse(options.requestId) })}`)));
  artifactReclamation.command("reclaim <id>").description("reclaim actual retained bytes after explicit retirement; resume the same UUID after any failure")
    .requiredOption("--request-id <uuid>", "stable reclamation request")
    .action(async (target: string, options: { requestId: string }) => output(await api("POST", `/artifacts/${seg(target)}/reclamation`, { request_id: uuid.parse(options.requestId) })));
  const artifactPolicy = artifact.command("policy").description("adopted-file owner policy, exact workspace/alias grants and public pins");
  artifactPolicy.command("read <id>").option("--alias-id <id>", "inspect only this exact managed alias; no other grants, placement or tokens")
    .action(async (target: string, options: { aliasId?: string }) => output(await api("GET", `/artifacts/${seg(target)}/policy${options.aliasId === undefined ? "" : `?${new URLSearchParams({ alias_id: id.parse(options.aliasId) })}`}`)));
  artifactPolicy.command("change <id>").description("apply one owner change using exact UUID/base_policy_version/base_version; conflicts require re-read")
    .requiredOption("--input <path>", "JSON request with share, place, alias or retire change")
    .action(async (target: string, options: { input: string }) => output(await api("POST", `/artifacts/${seg(target)}/policy`, JSON.parse(readFileSync(options.input, "utf8")))));
  artifact.command("original <id>").description("download exact retained original bytes of an adopted file")
    .option("--version <version>", "retained version; default current").requiredOption("-o, --out <path>", "raw bytes destination")
    .action(async (target: string, options: { version?: string; out: string }) => {
      const suffix = options.version === undefined ? "" : `?version=${z.number().int().positive().safe().parse(Number(options.version))}`;
      const result = await apiBytes("GET", `/artifacts/${seg(target)}/original${suffix}`);
      writeFileSync(options.out, result.bytes);
    });
}

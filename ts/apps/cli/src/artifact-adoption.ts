import type { Command } from "commander";
import { api } from "./api.js";
import { registerArtifactLifecycleCommands } from "./artifact-lifecycle.js";

function identifier(value: string, max = 200): string {
  if (!value || value.length > max) throw new Error(`An identifier of 1 to ${max} characters is required.`);
  return value;
}
function requestId(value: string): string {
  if (value.length < 16 || value.length > 120) throw new Error("request_id must contain 16 to 120 characters.");
  return value;
}

/** Operates the inactive owner handshake with the caller's own bearer; never transfers content or activates a writer. */
export function artifactAdoptionOperation(operation: "request" | "read" | "verify" | "cancel" | "prepare" | "proof" | "cancel-source", id: string, options: { requestId?: string; target?: string } = {}): Promise<unknown> {
  const encoded = encodeURIComponent(identifier(id, operation === "request" ? 128 : 200));
  if (operation === "request") return api("POST", "/artifacts/adoptions", { request_id: requestId(options.requestId ?? ""), source_namespace: "agent-use", source_id: id });
  if (operation === "read") return api("GET", `/artifacts/adoptions/${encoded}`);
  if (operation === "verify") return api("POST", `/artifacts/adoptions/${encoded}/verify`);
  if (operation === "cancel") return api("POST", `/artifacts/adoptions/${encoded}/cancel`, { request_id: requestId(options.requestId ?? "") });
  const selector = { target_id: identifier(options.target ?? ""), request_id: requestId(options.requestId ?? "") };
  const source = `/consumer/artifact-adoptions/${encoded}`;
  if (operation === "proof") return api("GET", `${source}/proof?${new URLSearchParams(selector)}`);
  return api("POST", operation === "cancel-source" ? `${source}/cancel` : source, selector);
}

/** Reads the platform gate and the caller's unfinished activations. */
export function listArtifactAdoptions(): Promise<unknown> {
  return api("GET", "/artifacts/adoptions");
}

/** Reads, advances by one step, or cancels one file's upgrade with the caller's own bearer. */
export function artifactUpgradeOperation(operation: "status" | "advance" | "cancel", source: string, options: { acceptOneWay?: boolean } = {}): Promise<unknown> {
  const path = `/consumer/artifact-adoptions/${encodeURIComponent(identifier(source))}/upgrade`;
  if (operation === "status") return api("GET", path);
  if (operation === "cancel") return api("POST", `${path}/cancel`);
  return api("POST", path, options.acceptOneWay ? { accept_one_way: true } : {});
}

/** Registers named commands for all canonical and source handshake operations. All require an unrestricted owner write bearer. */
export function registerArtifactAdoptionCommands(artifact: Command): void {
  registerArtifactLifecycleCommands(artifact);
  const adoption = artifact.command("adoption").description("inactive legacy artifact ownership handshake; write bearer required, no content transfer or activation");
  const print = (value: unknown) => console.log(JSON.stringify(value, null, 2));
  adoption.command("list").description("read whether new adoptions can start, and your unfinished ones")
    .action(async () => print(await listArtifactAdoptions()));
  const upgrade = artifact.command("upgrade").description("upgrade one older consumer file: its history, links and sharing move to canonical ownership");
  upgrade.command("status <source>").description("read where this file's upgrade stands")
    .action(async (id: string) => print(await artifactUpgradeOperation("status", id)));
  upgrade.command("advance <source>").description("run the next idempotent step; repeat until stage is active")
    .option("--accept-one-way", "accept that a complete copy cannot be undone; required to freeze and copy")
    .action(async (id: string, opts: { acceptOneWay?: boolean }) => print(await artifactUpgradeOperation("advance", id, opts)));
  upgrade.command("cancel <source>").description("cancel before copying finishes; resumes an interrupted cancel")
    .action(async (id: string) => print(await artifactUpgradeOperation("cancel", id)));
  adoption.command("request <source>").description("create an inactive intent; reuse request id on retry")
    .requiredOption("--request-id <id>", "stable request id, 16 to 120 characters")
    .action(async (id: string, opts: { requestId: string }) => print(await artifactAdoptionOperation("request", id, opts)));
  adoption.command("read <target>").description("read your immutable intent (write scope)")
    .action(async (id: string) => print(await artifactAdoptionOperation("read", id)));
  adoption.command("verify <target>").description("verify prepared source provenance; target stays inactive")
    .action(async (id: string) => print(await artifactAdoptionOperation("verify", id)));
  adoption.command("cancel <target>").description("retire the canonical intent before cancel-source")
    .requiredOption("--request-id <id>", "the intent's exact request id")
    .action(async (id: string, opts: { requestId: string }) => print(await artifactAdoptionOperation("cancel", id, opts)));
  adoption.command("prepare <source>").description("bind source provenance for your concrete intent")
    .requiredOption("--target <id>", "the canonical target id")
    .requiredOption("--request-id <id>", "the intent's exact request id")
    .action(async (id: string, opts: { target: string; requestId: string }) => print(await artifactAdoptionOperation("prepare", id, opts)));
  adoption.command("proof <source>").description("read current source proof (write scope)")
    .requiredOption("--target <id>", "the canonical target id")
    .requiredOption("--request-id <id>", "the intent's exact request id")
    .action(async (id: string, opts: { target: string; requestId: string }) => print(await artifactAdoptionOperation("proof", id, opts)));
  adoption.command("cancel-source <source>").description("clear retired intent binding; retains the epoch")
    .requiredOption("--target <id>", "the canonical target id")
    .requiredOption("--request-id <id>", "the intent's exact request id")
    .action(async (id: string, opts: { target: string; requestId: string }) => print(await artifactAdoptionOperation("cancel-source", id, opts)));
}

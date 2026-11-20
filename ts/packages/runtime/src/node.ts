import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ComputeProvider } from "./backend";
import { agentsPerMachineFromEnv, executionModeFromEnv, limitsFromEnv } from "./config";
import { FileStateStore } from "./file-store";
import { LocalComputeProvider } from "./providers/local";
import { MemoryComputeProvider } from "./providers/memory";
import { GcpComputeProvider, gcpConfigFromEnv } from "./providers/gcp";
import { createRuntime, type RuntimeOptions, type TeammateRuntime } from "./runtime";

export { FileStateStore } from "./file-store";
export { LocalComputeProvider } from "./providers/local";
export { GcpComputeProvider, GCP_STARTUP_SCRIPT, gcpConfigFromEnv, gcpInstanceBody, mintGoogleToken } from "./providers/gcp";
export type { GcpConfig } from "./providers/gcp";

export interface NodeRuntimeOptions extends RuntimeOptions {
  env?: Record<string, string | undefined>;
  /** Directory that holds local-machine disks. */
  root?: string;
  /** `local` (default), `memory`, or `gcp`. */
  vmProvider?: "local" | "memory" | "gcp";
}

/**
 * Node entry. The workspace defaults to one shared VM. `AGENTSKY_EXECUTION_MODE=sandbox`
 * keeps the ephemeral computer. `AGENTSKY_VM_PROVIDER=gcp` uses Compute Engine when a
 * project is configured; otherwise the machine is a directory on this host (`local`).
 */
export function createNodeRuntime(options: NodeRuntimeOptions): TeammateRuntime {
  const env = options.env ?? process.env;
  const root = options.root ?? env.AGENTSKY_VM_ROOT ?? join(tmpdir(), "agentsky-vms");
  const mode = options.mode ?? executionModeFromEnv(env);
  const provider = options.provider ?? providerFromEnv(env, root, options.vmProvider);
  return createRuntime({
    ...options,
    mode,
    provider,
    limits: { ...limitsFromEnv(env), ...options.limits },
    agentsPerMachine: options.agentsPerMachine ?? agentsPerMachineFromEnv(env),
  });
}

export function providerFromEnv(env: Record<string, string | undefined>, root: string, explicit?: "local" | "memory" | "gcp"): ComputeProvider {
  const kind = explicit ?? (env.AGENTSKY_VM_PROVIDER === "gcp" ? "gcp" : env.AGENTSKY_VM_PROVIDER === "memory" ? "memory" : "local");
  if (kind === "memory") return new MemoryComputeProvider();
  if (kind === "gcp") {
    const config = gcpConfigFromEnv(env);
    if (!config) throw new Error("GCP dedicated VM needs GCP_PROJECT or GOOGLE_CLOUD_PROJECT, plus GCP_ACCESS_TOKEN or GOOGLE_APPLICATION_CREDENTIALS.");
    return new GcpComputeProvider(config);
  }
  return new LocalComputeProvider(root, env.AGENTSKY_CGROUP_ROOT);
}

export function fileStore(file: string): FileStateStore {
  return new FileStateStore(file);
}

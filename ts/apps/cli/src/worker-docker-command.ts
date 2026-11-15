import { spawn } from "node:child_process";

/** A Docker command that did not succeed, with Docker's own reason. */
export class DockerCommandError extends Error {
  constructor(readonly args: string[], readonly exitCode: number | null, readonly stderr: string) {
    super(`Docker ${args[0]} failed with exit code ${exitCode}${stderr ? `: ${stderr}` : ""}`);
    this.name = "DockerCommandError";
  }
}

export function dockerCommand(args: string[], options: { stdoutFile?: number; signal?: AbortSignal; timeoutMs?: number } = {}): Promise<string> {
  if (options.signal?.aborted) return Promise.reject(new Error("Worker Docker command was cancelled"));
  return new Promise((resolve, reject) => {
    const child = spawn("docker", args, { stdio: ["ignore", options.stdoutFile ?? "pipe", "pipe"] });
    let output = "";
    let errors = "";
    child.stdout?.on("data", chunk => { output = (output + chunk.toString()).slice(-1024 * 1024); });
    child.stderr?.on("data", chunk => { errors = (errors + chunk.toString()).slice(-16 * 1024); });
    const abort = () => child.kill("SIGTERM");
    options.signal?.addEventListener("abort", abort, { once: true });
    const timer = options.timeoutMs ? setTimeout(() => child.kill("SIGKILL"), options.timeoutMs) : undefined;
    child.once("error", reject);
    child.once("close", code => {
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", abort);
      if (code === 0) resolve(output.trim());
      else reject(new DockerCommandError(args, code, errors.trim()));
    });
  });
}

const NO_SUCH_CONTAINER = /^Error(?: response from daemon)?: No such container: (\S+)$/i;
const REMOVAL_IN_PROGRESS = /^Error response from daemon: removal of container (\S+) is already in progress$/i;
const NO_SUCH_OBJECT = /No such (?:object|container)/i;

/** Whether Docker proves this container no longer exists. Any other inspect failure is not proof. */
async function containerGone(id: string, timeoutMs: number): Promise<boolean> {
  try {
    await dockerCommand(["inspect", "--type", "container", "--format", "{{.Id}}", id], { timeoutMs });
    return false;
  } catch (error) {
    if (error instanceof DockerCommandError && error.exitCode !== null && NO_SUCH_OBJECT.test(error.stderr)) return true;
    throw error;
  }
}

/**
 * `docker rm --force`, idempotent only where another remover (the VM watchdog, which
 * holds the Docker socket) got there first. A "No such container" refusal counts only
 * once `docker inspect` confirms each named container is gone; one that still exists is
 * removed strictly. A "removal … is already in progress" refusal counts only once
 * inspect reports every named container gone within `waitMs`; at that deadline the
 * original refusal fails. Any other failure fails, also when reported beside these.
 */
export async function removeContainers(ids: string[], options: { waitMs?: number; intervalMs?: number } = {}): Promise<void> {
  if (!ids.length) return;
  const deadline = Date.now() + (options.waitMs ?? 30_000);
  const remaining = () => Math.max(1, deadline - Date.now());
  let refusal: DockerCommandError;
  try {
    await dockerCommand(["rm", "--force", ...ids], { timeoutMs: remaining() });
    return;
  } catch (error) {
    if (!(error instanceof DockerCommandError) || error.exitCode === null) throw error;
    const lines = error.stderr.split("\n").map(line => line.trim()).filter(Boolean);
    if (!lines.length || !lines.every(line => NO_SUCH_CONTAINER.test(line) || REMOVAL_IN_PROGRESS.test(line))) throw error;
    refusal = error;
  }
  if (refusal.stderr.split("\n").some(line => REMOVAL_IN_PROGRESS.test(line.trim()))) {
    // Another remover is deleting it: wait, bounded, for Docker to prove it gone.
    let delay = Math.min(options.intervalMs ?? 100, 1_000);
    for (const id of ids) {
      while (true) {
        if (Date.now() >= deadline) throw refusal;
        try {
          if (await containerGone(id, remaining())) break;
        } catch (error) {
          if (error instanceof DockerCommandError && error.exitCode === null && Date.now() >= deadline) throw refusal;
          throw error;
        }
        if (Date.now() >= deadline) throw refusal;
        await new Promise(resolve => setTimeout(resolve, Math.min(delay, remaining())));
        delay = Math.min(delay * 2, 1_000);
      }
    }
    return;
  }
  for (const id of ids) {
    // A container that still exists was not removed by anyone: remove it, strictly.
    if (!(await containerGone(id, remaining()))) await dockerCommand(["rm", "--force", id], { timeoutMs: remaining() });
  }
}

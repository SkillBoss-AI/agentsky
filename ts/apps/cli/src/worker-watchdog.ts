import { parseWorkerLease, type WorkerLease } from "@agent/spec/worker-lease";
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createHash, randomBytes } from "node:crypto";

export function writeWorkerJson(path: string, value: unknown): void {
  const temporary = `${path}.${randomBytes(6).toString("hex")}.next`;
  const file = openSync(temporary, "w", 0o600);
  try { writeFileSync(file, JSON.stringify(value)); fsyncSync(file); }
  finally { closeSync(file); }
  renameSync(temporary, path);
  const directory = openSync(dirname(path), "r");
  try { fsyncSync(directory); } finally { closeSync(directory); }
}

export function recordRetiredWorkerLease(root: string, lease: WorkerLease): void {
  const directory = join(root, "retired");
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  writeWorkerJson(join(directory, createHash("sha256").update(lease.podId).digest("hex") + ".json"), lease);
}

export function retiredWorkerLease(root: string, podId: string): WorkerLease | null {
  const path = join(root, "retired", createHash("sha256").update(podId).digest("hex") + ".json");
  return existsSync(path) ? parseWorkerLease(JSON.parse(readFileSync(path, "utf8"))) : null;
}


/** The private machine identity a worker reconnects with, and the newest epoch it accepted. */
export interface WorkerIdentity {
  poolId: string;
  workerId: string;
  resumeToken: string;
  epoch: number;
}

export function readWorkerIdentity(root: string, poolId: string): WorkerIdentity | null {
  const path = join(root, "identity.json");
  if (!existsSync(path)) return null;
  const value = JSON.parse(readFileSync(path, "utf8")) as Partial<WorkerIdentity>;
  if (typeof value.poolId !== "string" || typeof value.workerId !== "string" || typeof value.resumeToken !== "string"
      || !Number.isSafeInteger(value.epoch) || Number(value.epoch) < 1) throw new Error("Worker identity file is invalid");
  // An identity of another pool is never presented to this one.
  return value.poolId === poolId ? value as WorkerIdentity : null;
}

export function writeWorkerIdentity(root: string, identity: WorkerIdentity): void {
  mkdirSync(root, { recursive: true, mode: 0o700 });
  writeWorkerJson(join(root, "identity.json"), identity);
}

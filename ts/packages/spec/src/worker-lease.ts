/** A server-owned execution lease delivered over the authenticated worker channel. */
export interface WorkerLease {
  runId: string;
  bindingId: string;
  podId: string;
  executorId: string;
  fence: number;
  generation: number;
  expiresAt: string;
}

export function parseWorkerLease(value: unknown): WorkerLease {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid worker lease");
  const lease = value as Record<string, unknown>;
  for (const field of ["runId", "bindingId", "podId", "executorId"] as const) {
    if (typeof lease[field] !== "string" || !lease[field].length || lease[field].length > 256) throw new Error("Invalid worker lease identity");
  }
  if (!Number.isSafeInteger(lease.fence) || Number(lease.fence) < 1
      || !Number.isSafeInteger(lease.generation) || Number(lease.generation) < 1
      || typeof lease.expiresAt !== "string" || !Number.isFinite(Date.parse(lease.expiresAt))) throw new Error("Invalid worker lease deadline");
  return { runId: String(lease.runId), bindingId: String(lease.bindingId), podId: String(lease.podId), executorId: String(lease.executorId),
    fence: Number(lease.fence), generation: Number(lease.generation), expiresAt: lease.expiresAt };
}

export function sameWorkerLeaseIdentity(left: WorkerLease, right: WorkerLease): boolean {
  return left.runId === right.runId && left.podId === right.podId && left.bindingId === right.bindingId
    && left.executorId === right.executorId && left.fence === right.fence && left.generation === right.generation;
}

export function workerLeaseIdentityFollows(current: WorkerLease, next: WorkerLease): boolean {
  return current.runId === next.runId && current.podId === next.podId
    && next.fence >= current.fence && next.generation >= current.generation
    && (next.fence > current.fence || next.executorId === current.executorId)
    && (next.generation > current.generation || next.bindingId === current.bindingId);
}

/** Renewal advances the existing runtime without granting an unrelated run its container. */
export function canRenewWorkerLease(current: WorkerLease, next: WorkerLease, now = Date.now()): boolean {
  return workerLeaseIdentityFollows(current, next) && Date.parse(current.expiresAt) > now
    && Date.parse(next.expiresAt) >= Date.parse(current.expiresAt) && Date.parse(next.expiresAt) > now;
}

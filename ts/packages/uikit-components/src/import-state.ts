export type ImportRecord = { status?: string; environment?: string | null; error?: string | null; title?: string | null; harness?: string; eventCount?: number };

/** Upload completion includes the working folder; an upload error always wins. */
export function importState(item: ImportRecord) {
  if (item.error) return { label: "Import failed", ready: false, busy: false };
  if (item.status === "COMPLETE" && item.environment === "uploading") return { label: "Uploading folder", ready: false, busy: true };
  if (item.status === "COMPLETE") return { label: "Ready to continue", ready: true, busy: false };
  if (item.status === "STREAMING") return { label: "Receiving conversation", ready: false, busy: true };
  if (item.status === "EXPIRED") return { label: "Expired", ready: false, busy: false };
  return { label: "Waiting for your local agent", ready: false, busy: false };
}

/** A source title when recorded, otherwise enough provenance to identify a chat. */
export function importLabel(item: ImportRecord, fallback: string) {
  return typeof item.title === "string" && item.title.trim() ? item.title.trim() : fallback;
}

/** A prompt is reusable only while its expiration is valid and in the future. */
export function importPromptLive(expiresAt: string, now: number) {
  const expires = Date.parse(expiresAt);
  return Number.isFinite(expires) && expires > now;
}

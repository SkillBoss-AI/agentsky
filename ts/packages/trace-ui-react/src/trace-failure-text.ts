import { redactCommandSecrets } from "./tool-summary-helpers";

export function payloadText(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) {
    return value
      .map((part) => {
        if (typeof part === "string") return part;
        const record = asRecord(part);
        return typeof record.text === "string" ? record.text : "";
      })
      .filter(Boolean)
      .join("\n");
  }
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    for (const key of ["output", "stdout", "content", "text", "message", "error"]) {
      const candidate = record[key];
      if (typeof candidate === "string" && candidate.trim()) return candidate;
      if (candidate && typeof candidate === "object") {
        const nested = payloadText(candidate);
        if (nested.trim()) return nested;
      }
    }
  }
  return "";
}

export function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

export function splitLines(text: string): string[] {
  return redactCommandSecrets(text)
    .replace(/\n+$/, "")
    .split("\n")
    .filter((line) => line.trim().length > 0);
}

export function errorLineText(text: string): string {
  let message = text
    .trim()
    .replace(/^\s*(?:error|failed|failure)\s*:\s*/i, "")
    .trim();
  try {
    const envelope: unknown = JSON.parse(message);
    message = payloadText(asRecord(envelope).error).trim() || payloadText(envelope).trim() || message;
  } catch {}
  const lines = splitLines(message);
  const summary = lines[0]?.startsWith("Traceback (most recent call last):")
    ? lines.at(-1)?.trim()
    : lines[0]?.trim();
  const reason = summary?.replace(/^(?:error|failed|failure)\s*:\s*/i, "").trim();
  return reason ? `Error: ${reason}` : "Error";
}

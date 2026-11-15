import { isCredentialKey, redactAuthorizationValue } from "./tool-summary-helpers";
import { publicPayloadText } from "./tool-payload-text";

export const PAYLOAD_PREVIEW_CHARS = 2400;

export const RESULT_TEXT_KEYS = [
  "message",
  "output",
  "text",
  "stdout",
  "content",
  "result",
  "error",
];

export function resultText(value: unknown): string {
  if (typeof value === "string") return value;
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const record = value as Record<string, unknown>;
    for (const key of RESULT_TEXT_KEYS) {
      const candidate = record[key];
      if (typeof candidate === "string" && candidate.trim()) return candidate;
    }
  }
  return "";
}

/**
 * Codex reports a shell step as its whole `commandExecution` item, with the
 * combined stdout and stderr under `aggregatedOutput` and the rest repeating
 * the command. Returns that output, or null for any other result shape.
 */
export function nativeCommandOutput(value: unknown): string | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (record.type !== "commandExecution") return null;
  return typeof record.aggregatedOutput === "string" ? record.aggregatedOutput : "";
}

export function leftoverResultFields(value: unknown, extracted: string): string | null {
  if (!extracted || !value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = { ...(value as Record<string, unknown>) };
  for (const key of RESULT_TEXT_KEYS) {
    if (record[key] === extracted) {
      delete record[key];
      break;
    }
  }
  if (Object.keys(record).length === 0) return null;
  return formatPayload(record);
}

function maskCredentialValue(key: string, value: unknown): string {
  return /authorization$/i.test(key) && typeof value === "string" ? redactAuthorizationValue(value) : "●●●";
}

/** Explicit HTTP header containers also support tuple and name/value entries. */
function projectHeaderEntries(value: unknown): unknown {
  if (!Array.isArray(value)) return value;
  return value.map((entry) => {
    if (Array.isArray(entry) && entry.length === 2 && typeof entry[0] === "string" && isCredentialKey(entry[0])) {
      return [entry[0], maskCredentialValue(entry[0], entry[1])];
    }
    if (entry && typeof entry === "object" && typeof entry.name === "string" && "value" in entry && isCredentialKey(entry.name)) {
      return { ...entry, value: maskCredentialValue(entry.name, entry.value) };
    }
    return entry;
  });
}

export function formatPayload(
  value: unknown,
  maxStringLength = Number.MAX_SAFE_INTEGER,
): string | null {
  if (value === undefined || value === null) return null;
  const projectString = (text: string): string => {
    const masked = publicPayloadText(text) ?? text;
    return masked.length > maxStringLength
      ? `${masked.slice(0, maxStringLength)}… (${masked.length - maxStringLength} more chars)`
      : masked;
  };
  if (typeof value === "string") return value.trim() ? projectString(value) : null;
  try {
    const serialized = JSON.stringify(
      value,
      (key, nested) => {
        if (isCredentialKey(key)) return maskCredentialValue(key, nested);
        if (typeof nested === "string") return projectString(nested);
        return key.toLowerCase() === "headers" ? projectHeaderEntries(nested) : nested;
      },
      2,
    );
    if (!serialized || serialized === "{}" || serialized === "null") return null;
    // Strings are projected before JSON escaping, preserving both masking and valid JSON.
    return serialized;
  } catch {
    return publicPayloadText(String(value));
  }
}

export function formatResultPayload(value: unknown): string | null {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record);
    const onlyKey = keys.length === 1 ? keys[0] : undefined;
    if (onlyKey && RESULT_TEXT_KEYS.includes(onlyKey) && typeof record[onlyKey] === "string") {
      return formatPayload(record[onlyKey]);
    }
  }
  return formatPayload(value);
}

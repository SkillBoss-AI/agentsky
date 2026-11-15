/**
 * What the State block means on every platform: the web's StatePanel and the
 * Mac's are thin renderers of this one table, and the Mac's copy is generated
 * from this file.
 */
export const STATE_KINDS = {
  empty: { role: null, mark: null, markTone: "muted" },
  loading: { role: "status", mark: "spinner", markTone: "muted" },
  error: { role: "alert", mark: "lucide-circle-alert", markTone: "danger" },
  forbidden: { role: "status", mark: "lucide-lock", markTone: "warning" },
  offline: { role: "status", mark: "lucide-wifi-off", markTone: "muted" },
} as const;

export type StateKind = keyof typeof STATE_KINDS;

/** What a value with nothing to show reads as. */
export const NO_VALUE = "—";

/**
 * A value as a person reads it: null, undefined, NaN, an infinity and blank
 * text all read as {@link NO_VALUE}, so a screen never shows "undefined",
 * "NaN", "null" or a hole.
 */
export function displayValue(value: unknown, empty: string = NO_VALUE): string {
  if (value === null || value === undefined) return empty;
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : empty;
  if (typeof value === "string") return value.trim() ? value : empty;
  return String(value);
}

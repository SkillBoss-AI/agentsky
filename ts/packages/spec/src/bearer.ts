/**
 * How strictly a route reads its Authorization header. `trimmed`, the default: exact `Bearer ` scheme, any whitespace
 * around the value ignored. `exact`: the same scheme, the value as sent. `single-token`: any case, any run of
 * whitespace, and a single value with no spaces. Each is what the routes that use it have always accepted.
 */
export type BearerForm = "trimmed" | "exact" | "single-token";

/** The credential an `Authorization: Bearer …` header carries, or `""` when it carries none in this form. */
export function parseBearer(header: string | null | undefined, form: BearerForm = "trimmed"): string {
  const value = header ?? "";
  if (form === "single-token") return /^Bearer\s+(\S+)$/i.exec(value)?.[1] ?? "";
  if (!value.startsWith("Bearer ")) return "";
  const credential = value.slice("Bearer ".length);
  return form === "exact" ? credential : credential.trim();
}

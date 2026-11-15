import { z } from "zod";

/** Optional host-admitted identity, not a client/native assertion. */
export const admittedInputScopeSchema = z.object({
  schema: z.literal("admitted-input.v1"),
  session_id: z.string().min(1), message_id: z.string(),
  text_sha256: z.string().regex(/^[a-f0-9]{64}$/),
}).strict();
export type AdmittedInputScope = z.infer<typeof admittedInputScopeSchema>;

/** Last candidate only: malformed trailing metadata never falls back to a quote.
 * Dynamic attachment/merged tails are not independently reconstructed here;
 * their ordinary execution continues, but this observation remains unknown. */
export function admittedInputEnvelope(text: string): { body: string; scope: [string, string, string]; offsetBytes: number } | null {
  const start = "\n\n<agentsky-input-scope>", end = "</agentsky-input-scope>";
  const index = text.lastIndexOf(start);
  if (index < 0 || !text.endsWith(end)) return null;
  try {
    const value = JSON.parse(text.slice(index + start.length, -end.length));
    if (!Array.isArray(value) || value.length !== 4 || !value.slice(0, 3).every(part => typeof part === "string")
        || !Number.isSafeInteger(value[3]) || value[3] < 0) return null;
    const bytes = new TextEncoder().encode(text.slice(0, index));
    const offset = bytes.byteLength - value[3];
    if (offset < 0) return null;
    const decoder = new TextDecoder("utf-8", { fatal: true });
    const prefix = decoder.decode(bytes.slice(0, offset));
    // The existing renderer has at most one system section before the user
    // body. An arbitrary earlier text substring is not a body boundary.
    if (prefix && !(prefix.startsWith("<system-reminder>\n") && prefix.endsWith("\n</system-reminder>\n\n"))) return null;
    return { body: decoder.decode(bytes.slice(offset)), scope: [value[0], value[1], value[2]], offsetBytes: offset };
  } catch { return null; }
}

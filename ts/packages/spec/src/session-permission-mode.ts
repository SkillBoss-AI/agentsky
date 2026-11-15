import { z } from "zod";
import type { NativeToolPolicy } from "./index";

/**
 * A cloud chat's own permission mode: `ask` holds every native tool call for the person's approval, `allow` runs
 * them as the agent's own setting says. Stored as the Session's `permission_mode` metadata key; absent reads as
 * `allow`.
 */
export const sessionPermissionModeSchema = z.enum(["ask", "allow"]);
export type SessionPermissionMode = z.infer<typeof sessionPermissionModeSchema>;
export const PERMISSION_MODE_METADATA_KEY = "permission_mode";

/** Read a Session's permission mode from its metadata; anything but `ask` is `allow`. */
export function sessionPermissionMode(metadata: unknown): SessionPermissionMode {
  const value = metadata && typeof metadata === "object" && !Array.isArray(metadata)
    ? (metadata as Record<string, unknown>)[PERMISSION_MODE_METADATA_KEY] : undefined;
  return value === "ask" ? "ask" : "allow";
}

/**
 * The native tool policy a Session runs under: the more restrictive of its agent's policy and its own mode. A
 * Session's mode can make the agent's policy stricter, never looser.
 */
export function effectiveNativeToolPolicy(agent: NativeToolPolicy, session: SessionPermissionMode): NativeToolPolicy {
  return agent === "always_ask" || session === "ask" ? "always_ask" : "always_allow";
}

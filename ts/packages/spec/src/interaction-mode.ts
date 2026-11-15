import { z } from "zod";
import { CODE_REVIEW_PR_METADATA_KEY, sessionCodeReviewPr } from "./code-review";
import { PERMISSION_MODE_METADATA_KEY, sessionPermissionModeSchema } from "./session-permission-mode";

export const interactionModeSchema = z.enum(["plan", "build"]);
export type InteractionMode = z.infer<typeof interactionModeSchema>;
export const INTERACTION_MODE_METADATA_KEY = "interaction_mode";

/** Read the Session's user-owned mode, preserving normal behavior for older metadata. */
export function sessionInteractionMode(metadata: unknown): InteractionMode {
  const value = metadata && typeof metadata === "object" && !Array.isArray(metadata)
    ? (metadata as Record<string, unknown>)[INTERACTION_MODE_METADATA_KEY] : undefined;
  return value === "plan" ? "plan" : "build";
}

/** Session metadata keeps its existing key-merge contract and validates the mode setting. */
export const sessionMetadataSchema = z.record(z.string(), z.unknown()).superRefine((metadata, context) => {
  const mode = metadata[INTERACTION_MODE_METADATA_KEY];
  if (mode !== undefined && mode !== null && !interactionModeSchema.safeParse(mode).success) {
    context.addIssue({ code: "custom", path: [INTERACTION_MODE_METADATA_KEY], message: "Choose plan or build" });
  }
  const permission = metadata[PERMISSION_MODE_METADATA_KEY];
  if (permission !== undefined && permission !== null && !sessionPermissionModeSchema.safeParse(permission).success) {
    context.addIssue({ code: "custom", path: [PERMISSION_MODE_METADATA_KEY], message: "Choose ask or allow" });
  }
  const pr = metadata[CODE_REVIEW_PR_METADATA_KEY];
  if (pr !== undefined && pr !== null && sessionCodeReviewPr(metadata) === null) {
    context.addIssue({ code: "custom", path: [CODE_REVIEW_PR_METADATA_KEY], message: "Use an exact GitHub pull request URL" });
  }
});

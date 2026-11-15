import { redactCommandSecrets } from "./tool-summary-helpers";

/** Redacts display text while preserving the nullable empty-payload contract. */
export function publicPayloadText(text: string): string | null {
  if (!text.trim()) return null;
  return redactCommandSecrets(text) || text;
}

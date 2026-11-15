// Show something in a session's right panel, for whoever is watching.
import { SHOW_KINDS } from "@agent/spec/session-show";
import { api } from "./api.js";

/** The kinds `--kind` takes, as the API names them: the one list the server, MCP and both panels read. */
export const SHOW_KIND_CHOICES: readonly string[] = SHOW_KINDS;

export type ShowOptions = { kind: string; id?: string; artifactVersion?: number; url?: string };

export function showBody(options: ShowOptions): { resource: Record<string, unknown> } {
  if (!SHOW_KIND_CHOICES.includes(options.kind)) throw new Error(`--kind must be one of ${SHOW_KIND_CHOICES.join(", ")}`);
  return {
    resource: {
      kind: options.kind,
      ...(options.id !== undefined ? { id: options.id } : {}),
      ...(options.artifactVersion !== undefined ? { version: options.artifactVersion } : {}),
      ...(options.url !== undefined ? { url: options.url } : {}),
    },
  };
}

export async function showInPanel(session: string, options: ShowOptions): Promise<{ shown: boolean; opens_on?: string[] }> {
  return api<{ shown: boolean; opens_on?: string[] }>("POST", `/sessions/${encodeURIComponent(session)}/show`, showBody(options));
}

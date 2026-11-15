// The one way this app reaches AgentSky: the typed SDK client over /v1, with the current credential on every
// request. An app token that has expired is refreshed once and the request repeated.
import { createClient, type AgentSkyClient, type components } from "@agentsky/sdk";
import { refusalWords } from "@agent/trace-store";
import { bearer, refreshCredential, type Credential } from "./auth";
import type { StarterConfig } from "./config";

export type Schemas = components["schemas"];
export type Session = Schemas["Session"];
export type SessionEvent = Schemas["Event"];
export type Universe = Schemas["Universe"];
export type Whoami = Schemas["Whoami"];
export type Task = Schemas["Task"];
export type TaskRequest = Task["requests"][number];
export type FileRow = Schemas["File"];
export type Artifact = Schemas["Artifact"];
export type SessionUsage = Schemas["SessionUsage"];

export interface Connection {
  config: StarterConfig;
  /** The current credential; replaced in place when an app token is refreshed. */
  credential: Credential;
  fetch: typeof fetch;
  onCredential(next: Credential | null): void;
  /** The refresh in flight, shared by every request that saw the same expired token. */
  refreshing?: Promise<Credential | null>;
}

/**
 * The fetch the SDK uses: sets the bearer from the live credential and refreshes an app token on 401. Requests that
 * fail together share one refresh (a refresh token is used once), and a request whose token was already replaced is
 * simply repeated with the new one.
 */
export function credentialFetch(connection: Connection): (request: Request) => Promise<Response> {
  return async (request) => {
    const retry = request.clone();
    const sent = connection.credential;
    request.headers.set("Authorization", `Bearer ${bearer(sent)}`);
    const response = await connection.fetch(request);
    if (response.status !== 401 || sent.kind !== "oauth") return response;
    if (connection.credential === sent) {
      connection.refreshing ??= refreshCredential(connection.config, sent, connection.fetch).then((next) => {
        connection.refreshing = undefined;
        if (next) connection.credential = next;
        connection.onCredential(next);
        return next;
      });
      if (!(await connection.refreshing)) return response;
    }
    retry.headers.set("Authorization", `Bearer ${bearer(connection.credential)}`);
    return connection.fetch(retry);
  };
}

/** A typed client; with `workspace`, every request names that workspace in `X-Universe`. */
export function apiClient(connection: Connection, workspace?: string): AgentSkyClient {
  return createClient({
    apiKey: bearer(connection.credential),
    baseUrl: connection.config.apiUrl,
    ...(workspace ? { workspace } : {}),
    fetch: credentialFetch(connection),
  });
}

/** The server's words for a refusal (`{ error: { code, message } }`), as every AgentSky client reads them. */
export function errorText(error: unknown, fallback = "The request failed."): string {
  return refusalWords(error, fallback);
}

export function errorCode(error: unknown): string | null {
  return (error as { error?: { code?: string } } | undefined)?.error?.code ?? null;
}

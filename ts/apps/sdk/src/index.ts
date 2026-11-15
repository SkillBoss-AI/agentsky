import createFetchClient, { type Client, type Middleware } from "openapi-fetch";
import type { paths } from "./schema.js";

export type { components, operations, paths } from "./schema.js";

/** The production address of the API, including its `/v1` prefix. */
export const DEFAULT_BASE_URL = "https://api.agentsky.dev/v1";

/** Options for {@link createClient}. */
export interface ClientOptions {
  /** An API key (`ast_…`), sent as `Authorization: Bearer <key>` on every request. */
  apiKey: string;
  /** API base including `/v1`. Defaults to {@link DEFAULT_BASE_URL}. */
  baseUrl?: string;
  /** Workspace slug, sent as `X-Universe` on every request. Omit to use the key's default workspace. */
  workspace?: string;
  /** Fetch implementation. Defaults to the global `fetch`. */
  fetch?: (request: Request) => Promise<Response>;
}

/**
 * A client whose methods (`GET`, `POST`, `PUT`, `PATCH`, `DELETE`) accept only the
 * paths, parameters and bodies the API documents, and return its documented
 * responses as `{ data, error, response }`.
 */
export type AgentSkyClient = Client<paths>;

/**
 * Creates a typed client for the `/v1` API.
 *
 * @example
 * const sky = createClient({ apiKey: process.env.AGENTSKY_API_KEY! });
 * const { data, error } = await sky.GET("/agents");
 *
 * @throws Error when `apiKey` is empty.
 */
export function createClient(options: ClientOptions): AgentSkyClient {
  if (!options.apiKey) throw new Error("createClient: apiKey is required");
  const client = createFetchClient<paths>({
    baseUrl: (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, ""),
    ...(options.fetch ? { fetch: options.fetch } : {}),
  });
  const credentials: Middleware = {
    onRequest({ request }) {
      request.headers.set("Authorization", `Bearer ${options.apiKey}`);
      if (options.workspace) request.headers.set("X-Universe", options.workspace);
      return request;
    },
  };
  client.use(credentials);
  return client;
}

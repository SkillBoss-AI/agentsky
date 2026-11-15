// Connectors over the CLI: the apps a person connects so their agents can call
// them, and the connections they share with a workspace. Authorization runs in
// the browser; the CLI only listens on a loopback port for the browser's return.
import { createServer } from "node:http";
import { api, ApiError } from "./api.js";
import { openBrowser } from "./login.js";
import { addPlugin, connectionsThroughPlugins, listPluginResources, type Plugin, type PluginAddAnswer } from "./plugins.js";

export type ConnectorApp = { slug: string; name: string; description: string };
export type Connection = { id: string; app: string; app_name: string; label: string; created_at: string };
export type ConnectionCredit = { earned_usd: number; cap_usd: number; granted_apps: string[]; eligible_apps: string[] };
export type WorkspaceConnection = {
  connection_id: string;
  app: string;
  app_name: string;
  label: string;
  shared_by?: { user_id: string; name: string | null };
  shared_at?: string;
  mine?: boolean;
  workspace_owned?: boolean;
};
export type WorkspaceConnections = { sharing: boolean; can_connect?: boolean; connections: WorkspaceConnection[] };

export async function listApps(query?: string, limit = 50): Promise<ConnectorApp[]> {
  const apps: ConnectorApp[] = [];
  let cursor: string | null = null;
  do {
    const params = new URLSearchParams();
    if (query) params.set("q", query);
    if (cursor) params.set("cursor", cursor);
    const qs = params.toString();
    const page: { apps: ConnectorApp[]; next_cursor: string | null } = await api("GET", `/connectors/apps${qs ? `?${qs}` : ""}`);
    apps.push(...page.apps);
    cursor = page.next_cursor;
  } while (cursor && apps.length < limit);
  return apps.slice(0, limit);
}

export function connectionLine(c: Connection): string {
  return `${c.id}  ${c.app_name} (${c.app})  ${c.label}  since ${c.created_at.slice(0, 10)}`;
}

export function workspaceConnectionLine(c: WorkspaceConnection): string {
  const owner = c.workspace_owned ? "the workspace" : c.mine ? "you" : (c.shared_by?.name ?? c.shared_by?.user_id ?? "someone");
  return `${c.connection_id}  ${c.app_name} (${c.app})  ${c.label}  shared by ${owner}`;
}

/** Waits for the browser to come back to a loopback address after the app's
 *  authorization; preserves the account id and optional provider provenance. */
export function browserReturn(
  start: (successUrl: string, errorUrl: string) => Promise<string>,
  opts: { open?: boolean; timeoutMs?: number } = {},
): Promise<{ account_id?: string; account_source?: "google_native" | "pipedream" }> {
  return new Promise((resolve, reject) => {
    const server = createServer((req, res) => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      if (url.pathname !== "/done" && url.pathname !== "/failed") {
        res.writeHead(404).end();
        return;
      }
      const ok = url.pathname === "/done";
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(ok ? "<p>Connected — you can close this tab and return to your terminal.</p>" : "<p>The app was not connected. Return to your terminal.</p>");
      server.close();
      if (ok) {
        const accountId = url.searchParams.get("account_id");
        const source = url.searchParams.get("account_source");
        resolve({ ...(accountId ? { account_id: accountId } : {}), ...(source === "google_native" || source === "pipedream" ? { account_source: source } : {}) });
      }
      else reject(new ApiError(400, "connect_failed", "the app was not connected"));
    });
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      const base = `http://127.0.0.1:${port}`;
      start(`${base}/done`, `${base}/failed`).then(
        (authorizeUrl) => {
          console.log(`Authorize access in your browser:\n  ${authorizeUrl}`);
          if (opts.open !== false) openBrowser(authorizeUrl);
        },
        (err: unknown) => {
          server.close();
          reject(err);
        },
      );
    });
    setTimeout(() => {
      server.close();
      reject(new ApiError(408, "connect_timeout", "nobody finished the authorization within 10 minutes"));
    }, opts.timeoutMs ?? 10 * 60_000).unref();
  });
}

/** Connects an app as the caller, or for a workspace itself when `workspace`
 *  is given (owner or admin). */
export async function connectApp(app: string, opts: { workspace?: string; open?: boolean } = {}): Promise<{ app_name: string; label: string }> {
  const base = opts.workspace ? `/universes/${encodeURIComponent(opts.workspace)}/connections` : "/connectors/connections";
  const account = await browserReturn(async (success_url, error_url) => {
    const { url } = await api<{ url: string }>("POST", base, { app, success_url, error_url });
    return url;
  }, { open: opts.open });
  const done = await api<{ connection: { app_name: string; label: string } }>("POST", `${base}/complete`, {
    app,
    ...(account.account_id ? { account_id: account.account_id } : {}),
    ...(!opts.workspace && account.account_source ? { account_source: account.account_source } : {}),
  });
  return done.connection;
}

/** The apps a person can connect, as `app:<slug>` plugins from the plugin catalog, searched by name. */
export async function listAppsThroughPlugins(query?: string, limit = 50): Promise<Plugin[]> {
  const apps: Plugin[] = [];
  let cursor: string | undefined;
  do {
    const page = await listPluginResources({ view: "discover", source: "app", q: query, cursor });
    apps.push(...page.data.filter((plugin) => plugin.id.startsWith("app:")));
    cursor = page.next_cursor ?? undefined;
  } while (cursor && apps.length < limit);
  return apps.slice(0, limit);
}

/** Start connecting an app as the `app:<slug>` plugin; the person finishes at `next.url`, which is opened unless `open` is false. */
export async function connectThroughPlugins(app: string, opts: { open?: boolean } = {}): Promise<PluginAddAnswer> {
  const answer = await addPlugin(`app:${app}`, {});
  if (answer.next?.url && opts.open !== false) openBrowser(answer.next.url);
  return answer;
}

/** The app slug of one of the caller's own connections, for the `app:<slug>` plugin it belongs to. */
export async function appOfConnection(connectionId: string): Promise<string> {
  const { connections } = await connectionsThroughPlugins();
  const found = connections.find((connection) => connection.id === connectionId);
  if (!found) throw new ApiError(404, "not_found", `connection ${connectionId} is not one of yours (sky connector list)`);
  return found.app;
}

/** The app slug of a connection shared with a workspace (yours or, for an owner or admin, a member's). */
export async function appOfSharedConnection(connectionId: string, workspace: string): Promise<string> {
  const { connections } = await connectionsThroughPlugins();
  const own = connections.find((connection) => connection.id === connectionId);
  if (own) return own.app;
  const page = await listPluginResources({ view: "yours", source: "app", workspace });
  const shared = page.data.find((plugin) => plugin.gives.some((gift) => gift.ref === connectionId));
  if (!shared) throw new ApiError(404, "not_found", `connection ${connectionId} is not shared with ${workspace}`);
  return shared.id.slice("app:".length);
}

# AgentSky Web Starter

A client-only web app on the AgentSky public API. Sign in, pick a workspace, start a Session with an agent, watch
the transcript stream, stop or retry a run, answer the agent's questions, see the files and artifacts it made,
and see usage and balance. There are no server routes and no database: the build is a static site that calls only
`/v1` and the AgentSky sign-in service.

Fork it, change it, and host it. It is Apache-2.0 (see `LICENSE`).

## What it is built on

| Package | Used for |
|---|---|
| `@agentsky/sdk` (`ts/apps/sdk`) | Every API call, typed from `openapi.json` |
| `@agent/trace-store` (`ts/packages/trace-store`) | The transcript fold the AgentSky Web and Mac apps share: events in, transcript rows out, run state |
| `@uikit/components` (`ts/packages/uikit-components`) | The question-card rules and token formatting |
| React 19, Vite 7 | Rendering and the static build |

`scripts/open-source/web-starter.test.mjs` walks the starter's whole import graph and fails if it reaches a
package outside the open-source export.

## 1. Get a key or register an app

Pick one:

- **API key (local development).** Buy credit and create a key on AgentSky (Developer → API keys), or run
  `sky auth login` and `sky keys create <name>`. Paste the `ast_…` key on the sign-in screen. The key is kept in this
  tab's session storage only. Use a key for local work, not for a site other people sign in to.
- **Registered app (people sign in with their own account).** Register an app with the page's address as its
  redirect URI:

  ```sh
  curl -X POST https://api.agentsky.dev/v1/oauth_clients \
    -H "Authorization: Bearer $AGENTSKY_API_KEY" -H "content-type: application/json" \
    -d '{"name":"My Starter","redirect_uris":["http://localhost:5173/"],"scopes":["read","write"]}'
  ```

  Set the returned `id` (`app_…`) as `VITE_AGENTSKY_CLIENT_ID`. "Sign in with AgentSky" then uses the authorization
  code flow with PKCE (S256) and a consent screen. A new app is unreviewed: only you and its `test_users` can use
  it. Sign-out revokes the refresh token.

  > Today the platform registers apps as confidential clients: its token endpoint expects a client secret, which a
  > static site cannot keep. Until public (PKCE-only) app clients are available, use an API key. See
  > [What the public API is missing](#what-the-public-api-is-missing).

## 2. Run locally

From `ts/` in the repository (or the open-source export):

```sh
npm ci
cd apps/web-starter
npm run dev                # http://localhost:5173
npm test                   # DOM tests of the whole journey against a loopback mock of the API
```

Build-time settings (`.env.local` or the environment):

| Variable | Default | Rule |
|---|---|---|
| `VITE_AGENTSKY_API_URL` | `https://api.agentsky.dev/v1` | Only AgentSky's API host, or a loopback backend (`localhost`, `127.0.0.1`, `[::1]`, `*.localhost`) |
| `VITE_AGENTSKY_ISSUER_URL` | `https://accounts.agentsky.dev` | Only AgentSky's sign-in host, or loopback |
| `VITE_AGENTSKY_CLIENT_ID` | none | A registered app id, `app_` and 24 hex characters |
| `VITE_AGENTSKY_BRAND_NAME` | `AgentSky Web Starter` | Any name for your fork |
| `VITE_AGENTSKY_STORAGE_KEY` | `agentsky-web-starter` | Browser storage prefix; give each fork its own |

A refused endpoint is not applied: the app falls back to AgentSky and shows a banner naming the refused setting.
The allowlist lives in `src/config.ts`. A stored credential is bound to the API, issuer and app it came from, and
is dropped instead of sent anywhere else. `index.html` carries a Content-Security-Policy with the same hosts.

## 3. Deploy

`npm run build` writes a static site to `dist/`:

```
dist/index.html          the page (relative asset paths, so any base path works)
dist/assets/index-*.js   the app
dist/assets/index-*.css  its styles
```

Serve `dist/` from any static host. There are no client routes, so no rewrite rules are needed. If people sign in
with your app, add the deployed page's exact address (with trailing `/`) to the app's `redirect_uris`
(`PATCH /v1/oauth_clients/{id}`).

**AgentSky hosting.** A one-command `sky hosting deploy` with the same key is in progress and is not available
yet. Until it lands, `dist/` is the artifact to upload; this section will name the command when it ships.

## Screenshots

`npm run screenshots -- <dir>` builds against the loopback mock, serves the build and captures light and dark
screenshots at 375px and 1440px with Playwright (uses the installed Google Chrome).

## What the public API is missing

The journey works end to end with an API key. With a registered app's sign-in, these steps are blocked by the
platform today:

| Step | Operation it needs | Today |
|---|---|---|
| Sign in from a static site | `POST /v1/oauth_clients` with `token_endpoint_auth_method: "none"` (public PKCE client), and `POST /api/auth/oauth2/token` and `/revoke` accepting it without `client_secret` | Every app is `client_secret_post` |
| Any call from a browser on another origin | CORS on `/v1/*` and the sign-in service's `/api/auth/oauth2/token` and `/revoke` for a registered app's redirect origins (and for loopback during development) | No `Access-Control-Allow-Origin` on `/v1` |
| Pick or create a workspace as an app | `GET /v1/universes` (and `POST` for auto-create) for app tokens | App tokens reach only `whoami`, `tasks`, `sessions`, `agents`, `catalog`; the app uses the one workspace chosen at consent |
| Stop and retry by run as an app | `GET /v1/runs?session_id=` and `POST /v1/runs/{id}/retry` for app tokens | 403 for apps (stop works through `POST /v1/sessions/{id}/interrupt`) |
| Files and artifacts as an app | `GET /v1/files?scope_id=sess_…`, `GET /v1/files/{id}/content`, `GET /v1/artifacts?task_id=` for app tokens | 403 for apps (`/sessions/{id}/workspace/files` works) |
| Balance as an app | `GET /v1/billing` (or `GET /v1/navigation-profile`) for app tokens | 403 for apps (`/sessions/{id}/usage` works) |
| Read a stream without a fetch body reader | `GET /v1/sessions/{id}/stream` with a short-lived stream ticket, so `EventSource` can be used | Bearer header only; the starter reads it with `fetch` |

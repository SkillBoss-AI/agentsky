# The API the app calls

AgentSky for Mac is a client of the AgentSky API. It holds one API token for
the signed-in person and sends it as `Authorization: Bearer …` on every
request; the token never reaches the interface. Nothing in the app talks to
anything else on the person's behalf.

Base addresses (`src/main/config.js`):

| Base | What it serves |
|---|---|
| `https://api.agentsky.dev/v1` | the public API, the same one the `sky` CLI uses: sessions, their history and live stream, agents, files, workspaces |
| `https://platform.agentsky.dev` | the console, opened in the browser for sign-in |

`AGENTSKY_API_BASE`, `AGENTSKY_APP_BASE` and `AGENTSKY_CONSOLE_BASE` point a
source run at a local platform; only loopback origins are accepted.

Every response is JSON. An error is `{ "error": { "code", "message" } }` with
the HTTP status; a `401` signs the app out. Writes that must not repeat carry
an `Idempotency-Key` header. Requests about a workspace carry an `x-universe`
header naming it.

## Sign-in

| Call | Use |
|---|---|
| `POST /v1/cli/token-exchange` | exchanges the browser authorisation code and PKCE verifier for the app's token |
| `GET /v1/api_keys` · `POST /v1/api_keys/{id}/revoke` | finds the key the app signed in with and revokes it on sign-out |

## Sessions

A session is one agent's running conversation. The app reads it and listens
to it through the public API.

| Call | Use |
|---|---|
| `GET /v1/sessions?limit=50` | the person's sessions |
| `GET /v1/sessions/{id}` | one session: its agent, model, status and workspace |
| `GET /v1/sessions/{id}/events?limit=…&cursor=…` | the conversation's history, oldest first, paged by cursor |
| `GET /v1/sessions/{id}/events?order=desc&limit=…&cursor=…` | the latest events, newest first |
| `GET /v1/sessions/{id}/stream` | the live conversation as server-sent events (`Accept: text/event-stream`); each event has the shape of a history event |
| `GET /v1/sessions/{id}/usage?limit=…` | what each turn cost |
| `GET /v1/sessions/{id}/overview` | the Session overview the right panel opens on: what needs the person, environments, outputs, changes, runs, members and plugins (avatars), spend (one line) |
| `GET /v1/sessions/{id}/goal` · `POST` · `DELETE` · `POST …/goal/pause` · `POST …/goal/resume` | a standing goal the agent works toward |
| `GET /v1/sessions/{id}/browser` · `DELETE` | the session's browser, for agents that browse |
| `GET /v1/sessions/{id}/workspace/files` · `GET …/workspace/changes` · `POST …/workspace/patch` | the files the session works on |
| `POST /v1/sessions/{id}/studio` | opens the session's work in the studio |

`POST /v1/sessions/{id}/events` is the public way to send to a session
(`{ "events": [ { "type": "user.message", "content": [ … ] } ] }`, or a
`user.interrupt` event). The app's Tools panel shows it in its code samples;
the app's own messages go through the chat routes below.

## Everything moved to `/v1`

Since RFC-0183 P1.5 the app's own views are public `/v1` operations on the
operation table (`ts/packages/spec/src/operations`), served by `ast-agent-use`
on the handler the desktop route ran, and called with the same token through
the `/v1` client (which states `x-agentsky-surface: mac`):

| Family | `/v1` |
|---|---|
| Chats | `GET /threads?view=rail`, `POST /threads`, `/threads/{id}` (read, organize, delete), `…/messages`, `…/interrupt`, `…/fork`, `…/agents[/{column}]`, `…/engine`, `…/artifacts`, `…/title`, `…/continue-mirrored`; `/threads/options`, `/threads/search`, `/threads/joinable`, `/threads/continue`, `/threads/local`, `/threads/experiences` |
| A chat's extras | `/sessions/{id}/(started-with\|secrets\|feedback\|side-chat\|spend-answer\|helpers\|annotations\|code-review\|snapshot)`; `/consumer/sessions/{id}/(access\|link\|completion-answer)` |
| Library and artifacts | `/library/(links\|artifacts\|todos\|skills\|upgrades)…`, `/skills/personal`, `/skills/{id}/(promote\|restore)`, `/consumer/artifact-adoptions/{id}/upgrade` |
| Account | `/consumer/workspaces`, `/consumer/billing[/account\|/topup]`, `/billing/usage`, `/billing/auto-topup`, `/consumer/plans`, `/model-subscriptions/{provider}/(logins…\|switch-to-credits)`, `/settings`, `/projects`, `/imports`, `/workspace-secrets/move` |
| Agents and Market | `/agents[/{id}]`, `/catalog/agents`, `/catalog/categories`, `/saved-agents[/{id}]`, `/consumer/market[/{handle}]`, `/gateway/prices`, `/arena/personal/{id}[/vote\|/comment]` |
| Everything else | `/consumer/connectors…`, `/consumer/sky[/follow-ups]`, `/sky/tracking…`, `/sky/follow-ups/{id}`, `/consumer/context/(search\|read)`, `/consumer/channels`, `/consumer/developer`, `/action-items` |

`node scripts/agent-surface/agent-surface.mjs --desktop-calls` lists every
place the app still reaches `/api/desktop`; `macDesktopCallCeiling` in the
agent-surface settings holds that count, and the check fails above it.

## Nothing calls `/api/desktop`

The app makes no `/api/desktop` call: the chat list reads `GET /v1/threads?view=rail` (with `limit` and
`scope=all_workspaces`), plan usage sends the credential `revision` it rendered, and acting on an action item posts to
`/v1/action-items/{id}/act`, which acts as the person for a key whose `whoami.sign_in_client` is `agentsky-mac`. A key
signed in before that client was recorded answers `person_required`, and the app asks the person to sign in again.
`macDesktopCallCeiling` is 0.

## Old app versions

The desktop routes stay, each marked `@deprecated` with the `/v1` operation
that replaced it, because installed Macs built before this move call them. A
route may be removed once the update feed has served a version without the
call for 30 days and `ast-agent-use` has logged no `agentsky-desktop/`
request to it for 7 days.

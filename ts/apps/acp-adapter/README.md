# @agentsky/acp

`agentsky-acp` runs an [AgentSky](https://agentsky.dev) cloud agent as a local
**ACP agent** (Agent Client Protocol v1, JSON-RPC over stdio). Any ACP client can
spawn it in place of a local harness; it proxies every turn to your AgentSky
session over the public `/api/v1` API. Built for
[Kylon Custom (ACP)](https://docs.kylon.io/agents/acp-agent-contract),
[block/buzz](https://github.com/block/buzz)'s `buzz-acp` harness, Zed, and any
other ACP v1 client.

Why: local ACP harnesses die with the laptop and forget on every session
rotation. An AgentSky agent is a persistent cloud pod — the bridge maps every
ACP session onto a durable cloud conversation, so your agent stays online and
never loses memory.

## Kylon setup

```sh
npm install -g @agentsky/acp
# get a token: https://agentsky.dev/settings?tab=tokens  (or `sky auth login`)

kylon agent configure <agent-id> --env SKY_API_TOKEN=ast_… -- agentsky-acp @handle
```

The agent defaults to `sky` (the Sky orchestrator). Pass any handle or
`sess_<id>` to target a specific agent.

## Buzz setup

```sh
export SKY_API_TOKEN=ast_…
export BUZZ_ACP_AGENT_COMMAND=agentsky-acp
export BUZZ_ACP_AGENT_ARGS=<your-agent-slug>
# then run buzz-acp as usual
```

Or as a buzz desktop custom harness (`<app-data>/custom_harnesses/agentsky.json`):

```json
{
  "name": "AgentSky",
  "command": "agentsky-acp",
  "args": ["<your-agent-slug>"],
  "env": { "SKY_API_TOKEN": "ast_…" }
}
```

## Configuration

| env | meaning |
|---|---|
| `SKY_API_TOKEN` | AgentSky API token (`ast_…`), required |
| `SKY_API_URL` | API base, default `https://api.agentsky.dev/v1` |
| `SKY_AGENT` | agent spec slug or `sess_…` session id (alternative to argv) |
| `SKY_UNIVERSE` | universe slug (sent as `X-Universe`) |
| `SKY_ACP_NO_REPLY_POST=1` | don't post replies to buzz channels via the buzz CLI |
| `SKY_ACP_BUZZ_BIN` | buzz CLI binary, default `buzz` |
| `SKY_ACP_TURN_TIMEOUT_MS` | per-turn safety timeout, default 3600000 |
| `SKY_ACP_REQUEST_TIMEOUT_MS` | how long to wait for a permission answer before applying the D5 fallback, default 120000 |
| `SKY_ACP_MCP_BRIDGE=0` | don't forward stdio MCP servers from `session/new` (they are forwarded through the relay bridge by default) |

## CLI flags

| flag | meaning |
|---|---|
| `--session per-acp` | one AgentSky session per ACP session (default for an agent handle outside buzz) |
| `--session agent` | all ACP sessions share one AgentSky session (default under buzz, and for a `sess_…` id) |
| `--context-block none` | send all prompt text blocks as `user.message` instead of treating the first block as `system.message` |
| `--budget-cents <n>` | root budget cap in US cents |

## Behavior notes

- **Protocol v1**: accepts `initialize` with `protocolVersion: 1` only; returns
  `-32000` for any other version or a missing `SKY_API_TOKEN`.
- **Session modes**:
  - `per-acp` (default outside buzz): one AgentSky session per ACP session,
    created lazily on the first prompt so the handshake stays inside 60 s.
  - `agent` (default under buzz, detected via `BUZZ_RELAY_URL`): all ACP sessions
    share one durable AgentSky session — channel context arrives in every prompt
    and the agent keeps one continuous memory.
- **Context block** (item 3): the first text block of the first prompt is sent as
  a `system.message` event right after the turn's `user.message`, in the same post (operating context per RFC-0149 §5 D6); subsequent
  blocks are `user.message`. `--context-block none` disables this.
- **MCP server forwarding** (item 2): HTTP entries in `session/new`.`mcpServers`
  are forwarded as a `mcp_servers` overlay on the created AgentSky session. Stdio entries
  (Kylon's `kylon` server among them) are spawned locally, registered as a
  bridge server via `POST /api/v1/bridges` and `POST /api/v1/bridges/{id}/servers`,
  and the relay long-poll (`GET /api/v1/desktop/requests?wait=25`) proxies
  MCP JSON-RPC to the local process. `SKY_ACP_MCP_BRIDGE=0` turns the stdio
  bridge off. Both degrade to a log note when the platform answers 404.
- **Task request forwarding** (item 4): open task requests are forwarded to the
  ACP client as `session/request_permission`, in ACP's shape: `toolCall` and
  `options` carrying the request's own option ids. The option the client selects
  is the answer. If it cancels, or doesn't answer within
  `SKY_ACP_REQUEST_TIMEOUT_MS`, the RFC-0149 D5 fallback is applied
  (`approval`/`spend` → its decline option; `question` → best-judgement instruction).
  A reply of `{granted: boolean}` still reads as that yes or no, and a yes takes
  the allow option for this one request, never Always on. Where no option fits
  (connecting an app or finishing a browser hand-off, which only a person can do;
  a question without free text) the adapter logs it and does not answer, so the
  request stays open for a person.
- **Cancel**: `session/cancel` interrupts the running turn and settles with
  `stopReason: "cancelled"` within 5 s.
- **loadSession**: advertised `true` in `agent` mode (session is always resumable);
  `false` in `per-acp` mode.
- **Reply posting** (buzz only): the adapter posts the completed reply to the
  buzz channel with `buzz messages send --channel <uuid>` (channel UUID parsed
  from the prompt's `[Context]` section).
- **Reliability**: `Idempotency-Key` on every message post, standing SSE with
  liveness watchdog + reconnect, events-ledger catch-up deduped by event id.

# @agentsky/sdk

Typed TypeScript client for every operation of the AgentSky `/v1` API. Apache-2.0 licensed.

```ts
import { createClient } from "@agentsky/sdk";

const sky = createClient({ apiKey: process.env.AGENTSKY_API_KEY!, workspace: "acme" });

const { data: agents, error } = await sky.GET("/agents");
const { data: session } = await sky.POST("/sessions", { body: { agent: "claude_code" } });
```

Every path, parameter, body and response is typed from the API's own OpenAPI document,
which ships in this package as `@agentsky/sdk/openapi.json`. Calls return
`{ data, error, response }` and never throw on an HTTP error.

- `apiKey`: an `ast_…` key from Developer › API keys, or `sky auth login`.
- `workspace`: a workspace slug, sent as `X-Universe`; omit it to use the key's default workspace.
- `baseUrl`: defaults to `https://api.agentsky.dev/v1`.
- `fetch`: your own fetch, for tests or another runtime.

Streaming endpoints (`.../stream`) return server-sent events: pass `parseAs: "stream"` and
read `response.body`.

## Reference app

[`examples/session-receipt.mjs`](examples/session-receipt.mjs) starts a Session with an agent, gives it one task,
waits for that turn to end and prints its receipt (billed dollars and tokens), all through this client:

```sh
AGENTSKY_API_KEY=ast_… node examples/session-receipt.mjs claude_code "Summarise README.md in three lines"
```

`test/session-receipt.test.ts` runs it against a recorded platform, so it is checked on every change.

## Releases

`.github/workflows/sdk-release.yml` releases this package and `@agentsky/harness-kit`. The version in
`package.json` is the release: it publishes only when it is above npm's, a pre-release goes out under `next`, and a
lower version is refused. Every run on main is a dry run; publishing is a dispatch the owner approves.

## For coding agents

Building your own workspace on AgentSky? Point your agent at this package's `openapi.json`
(or `https://agentsky.dev/llms.txt`): everything a person can do in AgentSky has an
operation there, and this client types all of them.

## Keeping it current

The API repository fails its tests when `openapi.json` differs from the document the API
serves, or when `src/schema.ts` differs from what `npm run generate` produces, so the client
never falls behind the API. To refresh both after an API change:

```sh
UPDATE_SDK_OPENAPI=1 npm exec -w asteroids -- vitest run src/lib/docs/__tests__/sdk-openapi-snapshot.test.ts
npm run generate -w @agentsky/sdk
```

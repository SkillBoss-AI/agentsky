// What `sky` does on the consumer app from a person's own computer, on /v1: bring a local chat in as an import (mint
// its key, stream the transcript, upload the working folder) and move a local agent's setup in (`sky setup`), plus the
// public Help Center `sky help` reads. `sky` called each of these on the app's private trace, setup and help
// routes; each /v1 route runs the handler that route ran, so the private route and the public one cannot
// drift. Agents reach the Help Center through the help_search and help_get tools, so none of these has its own tool.
import { z } from "zod";
import { noInput, operation, operationGroup, type AnyOperation } from "../define";

const ERR = (code: string) => ({ [code]: { description: "Error — { error }" } });
const JSON_OK = (description: string) => ({ "200": { description, content: { "application/json": { schema: { type: "object" } } } } });
const CREATED = (description: string) => ({ "201": { description, content: { "application/json": { schema: { type: "object" } } } } });

const mintTraceImport = operation({
  id: "consumer.trace.import.mint",
  host: "agent-use",
  http: { method: "POST", path: "/consumer/traces" },
  scope: "write",
  effect: "create",
  input: z.unknown(),
  surfaces: {
    openapi: {
      summary: "Start importing a local chat",
      description: "`{harness}` (the agent the chat was had with; default `claude_code`) answers `{traceId, key}`: the import and the short-lived key its transcript and working folder go up with. Called with your own key.",
      tags: ["imports"],
      operationId: "mintTraceImport",
      body: { type: "object", properties: { harness: { type: "string" } } },
      bodyRequired: false,
      responses: { ...CREATED("The import and its key"), ...ERR("400"), ...ERR("401") },
    },
  },
  agent: false,
  teach: "Start importing a local chat (POST /consumer/traces): answers the import and the key its transcript goes up with.",
  clients: [],
});

const ingestTraceImport = operation({
  id: "consumer.trace.import.ingest",
  host: "agent-use",
  http: { method: "POST", path: "/consumer/traces/ingest", body: "ignored" },
  scope: "write",
  effect: "change",
  input: z.unknown(),
  surfaces: {
    openapi: {
      summary: "Upload a local chat's transcript",
      description: "The transcript as NDJSON (`application/x-ndjson`), redacted on the computer it came from, with the import's own key as the bearer and the source agent in `X-Source-Harness`. Answers `{traceId, url}`; the platform decodes, redacts again and files the import in the Library.",
      tags: ["imports"],
      operationId: "ingestTraceImport",
      bodyRequired: null,
      responses: { ...JSON_OK("The import, filed"), ...ERR("400"), ...ERR("401"), ...ERR("413") },
    },
  },
  agent: false,
  teach: "Upload a local chat's transcript with its import key (POST /consumer/traces/ingest).",
  clients: [],
});

const openTraceEnvironment = operation({
  id: "consumer.trace.environment.open",
  host: "agent-use",
  http: { method: "POST", path: "/consumer/traces/{id}/environment" },
  scope: "write",
  effect: "create",
  input: z.unknown(),
  surfaces: {
    openapi: {
      summary: "Open the upload of an import's working folder",
      description: "`{name, size, sha256, files}` with the import's own key answers `{upload: {id, upload_url, chunk_size, size_bytes, expires_at}}`. Send the packed folder to `upload_url`, then call `complete`.",
      tags: ["imports"],
      operationId: "openTraceEnvironment",
      params: { id: "The import (trace) id" },
      responses: { ...JSON_OK("The resumable upload"), ...ERR("400"), ...ERR("401"), ...ERR("404") },
    },
  },
  agent: false,
  teach: "Open the upload of an import's working folder (POST /consumer/traces/{id}/environment).",
  clients: [],
});

const completeTraceEnvironment = operation({
  id: "consumer.trace.environment.complete",
  host: "agent-use",
  http: { method: "POST", path: "/consumer/traces/{id}/environment/complete", body: "optional" },
  scope: "write",
  effect: "change",
  input: z.unknown(),
  surfaces: {
    openapi: {
      summary: "Finish the upload of an import's working folder",
      description: "With the import's own key, after every byte went to the upload's `upload_url`: the folder becomes the import's environment.",
      tags: ["imports"],
      operationId: "completeTraceEnvironment",
      params: { id: "The import (trace) id" },
      bodyRequired: false,
      responses: { ...JSON_OK("The environment, attached"), ...ERR("401"), ...ERR("404"), ...ERR("409") },
    },
  },
  agent: false,
  teach: "Finish the upload of an import's working folder (POST /consumer/traces/{id}/environment/complete).",
  clients: [],
});

const setupGrants = operation({
  id: "consumer.setup.grants",
  host: "agent-use",
  http: { method: "POST", path: "/consumer/clone/grants", body: "ignored" },
  scope: "write",
  effect: "create",
  input: z.unknown(),
  surfaces: {
    openapi: {
      summary: "Trade your key for a setup key",
      description: "Your own key answers `{grantId, key, expiresAt}`: the short-lived setup key the other setup calls take. `{purpose: \"sync\"}` marks a background config sync, which the workspace does not announce as a move.",
      tags: ["imports"],
      operationId: "setupGrants",
      bodyRequired: null,
      responses: { ...CREATED("Trade your key for a setup key"), ...ERR("400"), ...ERR("401"), ...ERR("409") },
    },
  },
  agent: false,
  teach: "Trade your key for a setup key (POST /consumer/clone/grants), as `sky setup` does.",
  clients: [],
});

const setupClaim = operation({
  id: "consumer.setup.claim",
  host: "agent-use",
  http: { method: "POST", path: "/consumer/clone/claim", body: "ignored" },
  scope: "write",
  effect: "change",
  input: z.unknown(),
  surfaces: {
    openapi: {
      summary: "Claim a setup key",
      description: "The local agent's first call, with the setup key: marks the prompt used and lists what the workspace already holds (`skills`, `instructions`). `{setup}` reports what the run did on the machine, and may be sent again.",
      tags: ["imports"],
      operationId: "setupClaim",
      bodyRequired: null,
      responses: { ...JSON_OK("Claim a setup key"), ...ERR("400"), ...ERR("401"), ...ERR("409") },
    },
  },
  agent: false,
  teach: "Claim a setup key (POST /consumer/clone/claim), as `sky setup` does.",
  clients: [],
});

const setupInstructions = operation({
  id: "consumer.setup.instructions",
  host: "agent-use",
  http: { method: "POST", path: "/consumer/clone/instructions", body: "ignored" },
  scope: "write",
  effect: "change",
  input: z.unknown(),
  surfaces: {
    openapi: {
      summary: "Upload the agent's instructions",
      description: "The local agent's instructions file (multipart `file`), with the setup key: merged into the workspace's instructions.",
      tags: ["imports"],
      operationId: "setupInstructions",
      bodyRequired: null,
      responses: { ...JSON_OK("Upload the agent's instructions"), ...ERR("400"), ...ERR("401"), ...ERR("409") },
    },
  },
  agent: false,
  teach: "Upload the agent's instructions (POST /consumer/clone/instructions), as `sky setup` does.",
  clients: [],
});

const setupSkills = operation({
  id: "consumer.setup.skills",
  host: "agent-use",
  http: { method: "POST", path: "/consumer/clone/skills", body: "ignored" },
  scope: "write",
  effect: "change",
  input: z.unknown(),
  surfaces: {
    openapi: {
      summary: "Upload a skill",
      description: "One local skill (multipart `file`, a packed folder), with the setup key: added to or updated in the workspace's skills.",
      tags: ["imports"],
      operationId: "setupSkills",
      bodyRequired: null,
      responses: { ...JSON_OK("Upload a skill"), ...ERR("400"), ...ERR("401"), ...ERR("409") },
    },
  },
  agent: false,
  teach: "Upload a skill (POST /consumer/clone/skills), as `sky setup` does.",
  clients: [],
});

const setupFinish = operation({
  id: "consumer.setup.finish",
  host: "agent-use",
  http: { method: "POST", path: "/consumer/clone/finish", body: "ignored" },
  scope: "write",
  effect: "change",
  input: z.unknown(),
  surfaces: {
    openapi: {
      summary: "Finish a move",
      description: "With the setup key: the move is done and the setup key stops working. The workspace tab updates itself.",
      tags: ["imports"],
      operationId: "setupFinish",
      bodyRequired: null,
      responses: { ...JSON_OK("Finish a move"), ...ERR("400"), ...ERR("401"), ...ERR("409") },
    },
  },
  agent: false,
  teach: "Finish a move (POST /consumer/clone/finish), as `sky setup` does.",
  clients: [],
});

const setupCancel = operation({
  id: "consumer.setup.cancel",
  host: "agent-use",
  http: { method: "POST", path: "/consumer/clone/cancel", body: "ignored" },
  scope: "write",
  effect: "destructive",
  input: z.unknown(),
  surfaces: {
    openapi: {
      summary: "Stop a move",
      description: "With the setup key: stops the move it belongs to, as the local agent's decline. Answers `{replayed}` for a second call.",
      tags: ["imports"],
      operationId: "setupCancel",
      bodyRequired: null,
      responses: { ...JSON_OK("Stop a move"), ...ERR("400"), ...ERR("401"), ...ERR("409") },
    },
  },
  agent: false,
  teach: "Stop a move (POST /consumer/clone/cancel), as `sky setup` does.",
  clients: [],
});

const searchHelp = operation({
  id: "help.search",
  host: "agent-use",
  http: { method: "GET", path: "/help/search", credential: "none", query: { q: z.string().optional(), top_k: z.string().optional() } },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: {
    openapi: {
      summary: "Search the Help Center",
      description: "Help articles ranked for `q`, at most `top_k` (1 to 20, default 5): `{results: [{slug, title, summary?, snippet, category, score, tags}]}`. Public: no key.",
      tags: ["help"],
      operationId: "searchHelp",
      security: null,
      parameters: [
        { name: "q", in: "query", required: true, schema: { type: "string" } },
        { name: "top_k", in: "query", required: false, schema: { type: "integer", minimum: 1, maximum: 20 } },
      ],
      responses: { ...JSON_OK("The ranked articles"), ...ERR("400") },
    },
  },
  agent: false,
  teach: "Search the Help Center (GET /help/search?q=); agents use help_search.",
  clients: [],
});

const readHelp = operation({
  id: "help.read",
  host: "agent-use",
  http: { method: "GET", path: "/help/{slug}", credential: "none" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: {
    openapi: {
      summary: "Read a help article",
      description: "One article by its slug or an alias of it, with its Markdown body: `{slug, title, summary?, category, tags, aliases, lastEditAt, body}`. Public: no key.",
      tags: ["help"],
      operationId: "readHelp",
      security: null,
      params: { slug: "The article's slug or an alias" },
      responses: { ...JSON_OK("The article"), ...ERR("404") },
    },
  },
  agent: false,
  teach: "Read a help article by slug (GET /help/{slug}); agents use help_get.",
  clients: [],
});

export const localImports = { mintTraceImport, ingestTraceImport, openTraceEnvironment, completeTraceEnvironment, setupGrants, setupClaim, setupInstructions, setupSkills, setupFinish, setupCancel, searchHelp, readHelp };

export const CONSUMER_TRACES_GROUP = operationGroup({
  host: "agent-use",
  prefix: "/consumer/traces",
  operations: [mintTraceImport, ingestTraceImport, openTraceEnvironment, completeTraceEnvironment] as AnyOperation[],
  exceptions: [],
});

export const CONSUMER_SETUP_GROUP = operationGroup({
  host: "agent-use",
  prefix: "/consumer/clone",
  operations: [setupGrants, setupClaim, setupInstructions, setupSkills, setupFinish, setupCancel] as AnyOperation[],
  exceptions: [],
});

export const HELP_GROUP = operationGroup({
  host: "agent-use",
  prefix: "/help",
  operations: [searchHelp, readHelp] as AnyOperation[],
  exceptions: [],
});

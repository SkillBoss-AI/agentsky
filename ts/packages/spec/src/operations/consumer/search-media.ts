// Web search and media (RFC-0183 section 4: `search.web`, `media.*`), served by agent-use over the API gateway's run
// plane with the caller's own key, so the gateway's scope check, payer, price book and meter apply unchanged. The
// response schemas below are the namespaces' published contract (RFC-0183 section 15.2).
import { z } from "zod";
import { operation, operationGroup, type AnyOperation, noInput } from "../define";
import { jsonObjectBody } from "./input";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Args = Record<string, any>;
const seg = (value: unknown) => encodeURIComponent(String(value));

/** The `/media/{kind}` path segments, each one media domain of the gateway's run plane. */
export const MEDIA_KINDS = ["images", "videos", "speech", "transcriptions"] as const;
export type MediaKind = (typeof MEDIA_KINDS)[number];

/** The endpoint web search runs when the caller names none: the lowest-cost general search. */
export const DEFAULT_WEB_SEARCH_ENDPOINT = "exa/search";

const requestId = z.string().min(1).max(200).optional().describe("Stable retry identity, sent as Idempotency-Key: reuse it so a run is not started, or charged, twice");
const endpointId = (what: string) => z.string().trim().min(3).max(200).describe(what);
const endpointInput = z.record(z.string(), z.unknown());

const error = (description: string) => ({
  description,
  content: { "application/json": { schema: { type: "object", required: ["error"], properties: { error: { type: "object", required: ["code", "message"], properties: {
    code: { type: "string", description: "Stable machine-readable condition; branch on this." },
    message: { type: "string" },
    status: { type: "integer", description: "The gateway's HTTP status, for `gateway_refused`." },
    body: { description: "The gateway's own answer, for `gateway_refused`." },
    run_id: { type: "string", description: "The gateway run, for a run that failed." },
    request_id: { type: "string", description: "The Idempotency-Key the run went out with; reuse it on retry." },
  } } } } } },
});
const ERRORS = {
  "400": error("`invalid_request`: the body is not what the operation reads."),
  "401": error("`unauthorized`: no valid personal API key."),
  "402": error("`gateway_refused`: the gateway's balance gate refused the run; nothing was charged."),
  "403": error("`insufficient_scope`, `workspace_key` or `restricted_token`; or `gateway_refused` for the gateway's own refusal."),
  "422": error("`endpoint_not_in_domain`: the endpoint does not serve this operation's domain."),
  "429": error("`gateway_refused`: the gateway's rate limit; `Retry-After` says when to retry."),
  "502": error("`gateway_unreachable`, or a supplier failure under its gateway code (`provider_error`, `provider_unavailable`, …); a failed run is never charged."),
  "504": error("`gateway_timeout`: the gateway did not answer in time. The run may still finish and be charged: retry with the same request_id to read it."),
};
const MONEY = { type: "object", nullable: true, description: "What the gateway charged for the run, in USD; 0 for a run that failed. Null while it is still running.", properties: { amount: { type: "number" }, currency: { type: "string", enum: ["USD"] } } };

const WEB_RESULT = {
  type: "object",
  required: ["rank", "title", "url", "snippet", "content", "publishedAt", "source"],
  properties: {
    rank: { type: "integer" },
    title: { type: "string", nullable: true },
    url: { type: "string", description: "Always a public http(s) address." },
    snippet: { type: "string", nullable: true },
    content: { type: "string", nullable: true, description: "The page's text, when the endpoint read the page." },
    publishedAt: { type: "string", nullable: true },
    source: { type: "object", required: ["domain", "provider", "endpoint"], properties: { domain: { type: "string" }, provider: { type: "string" }, endpoint: { type: "string" } } },
  },
};

export const SEARCH_RESULT_SCHEMA = {
  type: "object",
  required: ["object", "id", "status", "endpoint", "request_id", "answer", "results", "sources", "filtered", "truncated", "cost"],
  properties: {
    object: { type: "string", enum: ["web_search"] },
    id: { type: "string", description: "The gateway run." },
    status: { type: "string", enum: ["completed", "running"], description: "`running` only for a supplier that answers later: send the same request again with the same request_id to read it." },
    endpoint: { type: "string" },
    request_id: { type: "string", description: "The Idempotency-Key the run went out with." },
    answer: { type: "string", nullable: true },
    results: { type: "array", items: WEB_RESULT },
    sources: { type: "array", items: { type: "object", properties: { domain: { type: "string" }, count: { type: "integer" } } }, description: "Each site the results come from, with how many." },
    filtered: { type: "integer", description: "Results dropped because their address is not a public web page." },
    truncated: { type: "boolean", description: "More results matched than `limit`." },
    cost: MONEY,
  },
};

export const MEDIA_JOB_SCHEMA = {
  type: "object",
  required: ["object", "id", "kind", "endpoint", "status", "run_id", "request_id", "created_at", "canceled_at", "cost", "files", "delivery", "error"],
  properties: {
    object: { type: "string", enum: ["media_job"] },
    id: { type: "string" },
    kind: { type: "string", enum: [...MEDIA_KINDS] },
    endpoint: { type: "string" },
    status: { type: "string", enum: ["running", "completed", "failed", "canceled"] },
    run_id: { type: "string", nullable: true, description: "The gateway run; null until the gateway has answered." },
    request_id: { type: "string" },
    created_at: { type: "string", format: "date-time" },
    canceled_at: { type: "string", format: "date-time", nullable: true },
    cost: MONEY,
    output: { nullable: true, description: "What the model answered besides its media, such as a transcript." },
    files: { type: "array", description: "The media, saved to the workspace's Files (on create, or by `POST /media/jobs/{job_id}/deliver`).", items: { type: "object", properties: { id: { type: "string" }, filename: { type: "string" }, mime_type: { type: "string" }, size_bytes: { type: "integer" } } } },
    delivery: { type: "string", enum: ["pending", "delivered", "failed", "none", "withdrawing"], description: "`pending`: running, or completed and not saved yet (save with `POST /media/jobs/{job_id}/deliver`). `none`: the job made no media (a transcript), failed, or was canceled and none of its media is in Files. `withdrawing`: canceled, with media still in Files that a cancel could not withdraw yet (they stay listed in `files`); cancel again." },
    error: { type: "object", nullable: true, properties: { code: { type: "string" }, message: { type: "string" } } },
  },
};

const searchWeb = operation({
  id: "search.web",
  host: "agent-use",
  http: { method: "POST", path: "/search/web" },
  scope: "write",
  effect: "create",
  input: jsonObjectBody({ endpoint: z.string().optional(), query: z.string().optional(), input: endpointInput.optional(), limit: z.number().optional() }),
  surfaces: {
    mcp: {
      name: "search_web",
      title: "Search the web",
      input: {
        query: z.string().trim().min(1).max(4000).optional().describe("The search text, for endpoints that take input.query"),
        endpoint: endpointId(`A web-search provider/endpoint id; default ${DEFAULT_WEB_SEARCH_ENDPOINT}`).optional(),
        input: endpointInput.optional().describe("The endpoint's own input object, used instead of query"),
        limit: z.number().int().min(1).max(50).optional().describe("At most this many results (default 10)"),
        request_id: requestId,
      },
      idempotent: false,
      noWorkspace: true,
      request: (a: Args) => ({
        method: "POST",
        path: "/search/web",
        body: { ...(a.endpoint === undefined ? {} : { endpoint: a.endpoint }), ...(a.input === undefined ? { query: a.query } : { input: a.input }), ...(a.limit === undefined ? {} : { limit: a.limit }) },
        idempotencyKey: a.request_id,
      }),
    },
    sky: "search web",
    openapi: {
      operationId: "searchWeb",
      summary: "Search the web",
      description: `Searches the web or reads pages through one \`search.web\` endpoint of the API gateway (Exa, DeepSeek, TinyFish search and fetch, DataForSEO SERP) and answers one result contract whatever the supplier: each result's title, URL, snippet, page text when read, date and source. \`endpoint\` defaults to \`${DEFAULT_WEB_SEARCH_ENDPOINT}\`; \`query\` is shorthand for \`input: {query}\`; \`limit\` (1 to 50, default 10) caps the results. A result whose address is not a public web page is dropped and counted in \`filtered\`. Any endpoint outside web search answers 422 \`endpoint_not_in_domain\` before the gateway is called. **This spends money**: the run goes to the gateway's \`POST /v1/run\` under the caller's own key, so the gateway's scope check, payer, balance gate, price book and meter apply unchanged, and \`cost\` is what it charged. Send \`Idempotency-Key\` and reuse it on retry.`,
      tags: ["Search"],
      security: [{ bearerAuth: [] }],
      parameters: [{ name: "Idempotency-Key", in: "header", schema: { type: "string", maxLength: 256 } }],
      body: { type: "object", properties: {
        endpoint: { type: "string", description: `A search.web provider/endpoint id; default \`${DEFAULT_WEB_SEARCH_ENDPOINT}\`.` },
        query: { type: "string" },
        input: { type: "object", additionalProperties: true, description: "The endpoint's input, as its gateway catalog entry lists it." },
        limit: { type: "integer", minimum: 1, maximum: 50 },
      } },
      responses: { "200": { description: "The results.", content: { "application/json": { schema: SEARCH_RESULT_SCHEMA } } }, ...ERRORS },
    },
  },
  agent: true,
  teach: `Search the web or read pages through one web-search endpoint of the API gateway (POST /search/web): ${DEFAULT_WEB_SEARCH_ENDPOINT} (the default), exa/contents, exa/answer, deepseek/search and fetch, tinyfish/search and fetch, or a dataforseo/serp_* endpoint. Every endpoint answers the same results: title, url, snippet, content when a page was read, publishedAt and source; filtered counts results dropped for not being public web pages. THIS SPENDS MONEY at the endpoint's gateway price on this connection's key; cost is what was charged. Balance, scope and rate-limit refusals come back as gateway_refused with the gateway's status. Reuse request_id on retry.`,
  clients: [],
});

const createMedia = operation({
  id: "media.create",
  host: "agent-use",
  http: { method: "POST", path: "/media/{kind}" },
  scope: "write",
  effect: "create",
  input: jsonObjectBody({ endpoint: z.string().optional(), input: endpointInput.optional() }),
  surfaces: {
    mcp: {
      name: "create_media",
      title: "Make an image, video or speech, or transcribe audio",
      input: {
        kind: z.enum(MEDIA_KINDS).describe("images, videos, speech (text to speech, sound and music) or transcriptions (speech to text)"),
        endpoint: endpointId("The model's provider/endpoint id, such as openai/gpt-image-2; it must be of this kind"),
        input: endpointInput.describe("The model's input object, as its gateway catalog entry lists it"),
        request_id: requestId,
      },
      idempotent: false,
      noWorkspace: true,
      request: (a: Args) => ({ method: "POST", path: `/media/${seg(a.kind)}`, body: { endpoint: a.endpoint, input: a.input }, idempotencyKey: a.request_id }),
    },
    sky: "media create",
    openapi: {
      operationId: "createMedia",
      summary: "Make media or transcribe a recording",
      description: "Starts a media job on one model of the named kind on the API gateway: `images`, `videos`, `speech` (text to speech, sound and music) or `transcriptions` (speech to text). `endpoint` must be a model of that kind; any other answers 422 `endpoint_not_in_domain` before the gateway is called. The answer is the job: `completed` with its media saved to the workspace's Files (`files`), or `running` (videos usually), read with `GET /media/jobs/{job_id}` and saved once complete with `POST /media/jobs/{job_id}/deliver`. **This spends money**: the run goes to the gateway's `POST /v1/run` under the caller's own key, so the gateway's scope check, payer, balance gate, price book and meter apply unchanged, and `cost` is what it charged. The same `Idempotency-Key` with the same request answers the same job, never a second run; with any other kind, model, input or workspace it answers 409 `idempotency_conflict`.",
      tags: ["Media"],
      security: [{ bearerAuth: [] }],
      parameters: [
        { name: "kind", in: "path", required: true, schema: { type: "string", enum: [...MEDIA_KINDS] } },
        { name: "Idempotency-Key", in: "header", schema: { type: "string", maxLength: 256 } },
      ],
      body: { type: "object", required: ["endpoint", "input"], properties: { endpoint: { type: "string", description: "A provider/endpoint id of this kind, such as `openai/gpt-image-2`." }, input: { type: "object", additionalProperties: true } } },
      responses: { "200": { description: "The job.", content: { "application/json": { schema: MEDIA_JOB_SCHEMA } } }, "404": error("`not_found`: no such media kind."), "409": error("`idempotency_conflict`: this Idempotency-Key already started a different media request."), ...ERRORS },
    },
  },
  agent: true,
  teach: "Start a media job on the API gateway (POST /media/{kind}): kind images or videos with an image or video model (such as openai/gpt-image-2, bytedance/seedance-2.0), speech with a text-to-speech, sound or music model (such as elevenlabs/eleven_v3), or transcriptions with a speech-to-text model (such as openai/whisper-1). THIS SPENDS MONEY at the model's gateway price on this connection's key; cost is what was charged. A completed job's media are saved to the workspace's Files (files); a running one (videos usually) is read with read_media_job, saved once complete with deliver_media_job, and can be withdrawn with cancel_media_job. Reuse request_id on retry with the same request: the same id answers the same job, and a different request under it is refused (idempotency_conflict).",
  clients: [],
});

const readJob = operation({
  id: "media.job.read",
  host: "agent-use",
  http: { method: "GET", path: "/media/jobs/{job_id}" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: {
    mcp: { name: "read_media_job", title: "Read a media job", input: { job_id: z.string().trim().min(1).max(200).describe("The id create_media answered") }, noWorkspace: true, request: (a: Args) => ({ method: "GET", path: `/media/jobs/${seg(a.job_id)}` }) },
    sky: "media show",
    openapi: {
      operationId: "readMediaJob",
      summary: "Read a media job",
      description: "Where a media job stands, read from the gateway under the caller's own key: `running`, `completed`, `failed` or `canceled`, with what it cost and the Files its media were saved as. Reading never saves anything and needs only `read` scope: a completed job whose media are not saved yet answers `delivery: \"pending\"`, saved by `POST /media/jobs/{job_id}/deliver`. Only the person who started the job can read it. Reading costs nothing.",
      tags: ["Media"],
      security: [{ bearerAuth: [] }],
      parameters: [{ name: "job_id", in: "path", required: true, schema: { type: "string" } }],
      responses: { "200": { description: "The job.", content: { "application/json": { schema: MEDIA_JOB_SCHEMA } } }, "404": error("`not_found`: no such job for this caller."), "401": ERRORS["401"], "403": ERRORS["403"], "502": ERRORS["502"], "504": ERRORS["504"] },
    },
  },
  agent: true,
  teach: "Read a media job create_media started (GET /media/jobs/{job_id}): running, completed, failed or canceled, its cost, and the Files its media were saved as. Reading never saves; when it answers completed with delivery pending, call deliver_media_job. Reading costs nothing.",
  clients: [],
});

const cancelJob = operation({
  id: "media.job.cancel",
  host: "agent-use",
  http: { method: "POST", path: "/media/jobs/{job_id}/cancel", body: "ignored" },
  scope: "write",
  effect: "change",
  input: z.unknown(),
  surfaces: {
    mcp: { name: "cancel_media_job", title: "Cancel a media job", input: { job_id: z.string().trim().min(1).max(200).describe("The id create_media answered") }, noWorkspace: true, noBody: true, request: (a: Args) => ({ method: "POST", path: `/media/jobs/${seg(a.job_id)}/cancel` }) },
    sky: "media cancel",
    openapi: {
      operationId: "cancelMediaJob",
      summary: "Cancel a media job",
      description: "Withdraws a media job whose media are not all saved yet, running or completed: it answers `canceled` from then on. A save in progress stops at its next step; a cancel that lands while Files is completing an upload waits (bounded) for it, and then every output already in Files is deleted, including one whose save lost its record. It answers `canceled` only once none of the job's media is in Files. When Files cannot confirm that (`withdraw_incomplete`: 403 if Files refused this key, 502 otherwise), or a save is still finishing (`cancel_busy`, 503), the job stays canceled with `delivery: \"withdrawing\"` and the outputs still recorded, and the next cancel finishes the withdrawal. The gateway has no way to stop a supplier task it already accepted, so the run itself may still finish and is charged as the gateway charges any run; `cost` keeps showing what it charged. Canceling a job that failed, made no media, or whose media are saved answers 409 `job_finished`; canceling twice answers the canceled job.",
      tags: ["Media"],
      security: [{ bearerAuth: [] }],
      parameters: [{ name: "job_id", in: "path", required: true, schema: { type: "string" } }],
      bodyRequired: null,
      responses: { "200": { description: "The canceled job.", content: { "application/json": { schema: MEDIA_JOB_SCHEMA } } }, "404": error("`not_found`: no such job for this caller."), "409": error("`job_finished`: the job failed, made no media, or its media are already saved."), "502": error("`withdraw_incomplete`: the job is canceled, but Files could not withdraw all of its media yet; cancel again."), "503": error("`cancel_busy`: the job is canceled, but a save of it is still finishing; cancel again."), "401": ERRORS["401"], "403": ERRORS["403"] },
    },
  },
  agent: true,
  teach: "Withdraw a media job whose media are not all saved yet (POST /media/jobs/{job_id}/cancel): it reads as canceled, and once it answers, none of its media is in Files. On withdraw_incomplete or cancel_busy the job stays canceled with delivery withdrawing: cancel it again. A supplier task the gateway already accepted is not stopped and may still be charged; cost shows it. A failed job, or one whose media are saved, answers 409 job_finished.",
  clients: [],
});

const deliverJob = operation({
  id: "media.job.deliver",
  host: "agent-use",
  http: { method: "POST", path: "/media/jobs/{job_id}/deliver", body: "ignored" },
  scope: "write",
  effect: "change",
  input: z.unknown(),
  surfaces: {
    mcp: { name: "deliver_media_job", title: "Save a media job's media to Files", input: { job_id: z.string().trim().min(1).max(200).describe("The id create_media answered") }, noWorkspace: true, noBody: true, request: (a: Args) => ({ method: "POST", path: `/media/jobs/${seg(a.job_id)}/deliver` }) },
    sky: "media save",
    openapi: {
      operationId: "deliverMediaJob",
      summary: "Save a media job's media to Files",
      description: "Saves a completed job's media to the workspace it was started in, through the platform's Files upload, under the caller's own key: only the person who started the job, with `write` scope. Saving again answers the same Files: each output's upload is recorded before its bytes are sent, so a save interrupted at any point, or taken over by another caller, completes that same upload rather than making a second File; a save whose claim was taken over writes nothing more. A job still running answers it as running; a canceled or failed job has nothing to save.",
      tags: ["Media"],
      security: [{ bearerAuth: [] }],
      parameters: [{ name: "job_id", in: "path", required: true, schema: { type: "string" } }],
      bodyRequired: null,
      responses: { "200": { description: "The job, with its saved files.", content: { "application/json": { schema: MEDIA_JOB_SCHEMA } } }, "404": error("`not_found`: no such job for this caller."), "401": ERRORS["401"], "403": ERRORS["403"], "502": ERRORS["502"], "504": ERRORS["504"] },
    },
  },
  agent: true,
  teach: "Save a completed media job's media to the workspace's Files (POST /media/jobs/{job_id}/deliver) with this connection's own write key. Saving again answers the same files, never a second copy. Costs nothing beyond the run itself.",
  clients: [],
});

export const searchMediaOps = { searchWeb, createMedia, readJob, cancelJob, deliverJob };

export const SEARCH_OPERATIONS: AnyOperation[] = [searchWeb];
export const MEDIA_OPERATIONS: AnyOperation[] = [createMedia, readJob, cancelJob, deliverJob];

export const SEARCH_GROUP = operationGroup({ host: "agent-use", prefix: "/search", operations: SEARCH_OPERATIONS, exceptions: [] });
export const MEDIA_GROUP = operationGroup({ host: "agent-use", prefix: "/media", operations: MEDIA_OPERATIONS, exceptions: [] });

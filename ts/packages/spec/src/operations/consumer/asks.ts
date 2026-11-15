// What waits on a person, and answering it from anywhere, served by agent-use.
import { z } from "zod";
import { operation, operationGroup, type AnyOperation, noInput, WORKSPACE } from "../define";
import { jsonResponse } from "../wording";
import { emptyBodyAsObject } from "./input";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Args = Record<string, any>;
const seg = (value: unknown) => encodeURIComponent(String(value));
const ERROR = { description: "Error — { error: { code, message } }", content: { "application/json": { schema: { type: "object", properties: { error: { type: "object", properties: { code: { type: "string" }, message: { type: "string" } } } } } } } };

const ASK = {
  type: "object",
  required: ["id", "kind", "who", "need", "answer", "notice", "source", "created_at", "updated_at"],
  properties: {
    id: { type: "string", description: "The Ask's id (ai_…), the same id the action-item list uses." },
    kind: { type: "string", description: "question, approval, spend, connect, browser_handoff, mention, failure, todo, document_proposal, reconnect, credits or signature." },
    who: { type: "object", properties: { name: { type: "string", description: "Who is waiting: the chat's readable name, its agent, the workspace or the document." }, agent: { type: ["string", "null"] } } },
    need: { type: "string", description: "What is needed, in one plain sentence." },
    detail: { type: ["string", "null"], description: "The whole text, when `need` shortened it." },
    why: { type: ["string", "null"], description: "Why, in one line, when there is a reason to give." },
    due_at: { type: ["string", "null"], description: "When it must be answered by, when it has a deadline." },
    answer: { type: "object", properties: {
      type: { type: "string", enum: ["answer", "start", "see", "complete", "open"] },
      label: { type: "string" },
      answered_by: { type: "string", enum: ["anyone", "person"], description: "`person`: payments, signatures, plugin installs and other approvals, sign-ins, credentials and billing. Only the person answers, in the app." },
      options: { type: "array", items: { type: "object", properties: { id: { type: "string" }, label: { type: "string" }, description: { type: "string" } } } },
      allow_free_text: { type: "boolean" },
      files: { type: ["object", "null"] },
      url: { type: ["string", "null"], description: "Where the person answers it in the app." },
    } },
    notice: { type: "object", properties: { title: { type: "string" }, line: { type: "string" } }, description: "The words of its notification, push, email or chat-app message." },
    source: { type: "object", properties: { type: { type: "string" }, id: { type: "string" }, url: { type: ["string", "null"] } } },
    created_at: { type: "string" },
    updated_at: { type: "string" },
  },
};

const list = operation({
  id: "asks.list",
  host: "agent-use",
  http: { method: "GET", path: "/asks", query: { "kind": z.string().optional(), "source_id": z.string().optional(), "limit": z.string().optional(), "cursor": z.string().optional(), "lang": z.string().optional() } },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { mcp: { name: "list_asks", title: "List what waits on the person", input: {
      kind: z.array(z.string().min(1).max(40)).optional(),
      source_id: z.string().trim().min(1).max(200).describe("Only this session's or document's asks").optional(),
      limit: z.number().int().min(1).max(100).optional(),
      cursor: z.string().max(4096).optional().describe("The cursor of the previous page."),
      workspace: WORKSPACE,
    }, noWorkspace: true, request: (a: Args) => ({ method: "GET", path: "/asks", workspace: a.workspace, query: { kind: a.kind, source_id: a.source_id, limit: a.limit, cursor: a.cursor } }) },
    openapi: {
      operationId: "listAsks",
      summary: "List what waits on the caller",
      description: "Everything waiting on the caller in this workspace, one Ask per thing: an open question, approval, payment, connection or browser hand-off; a mention; a turn that stopped; a plan to reconnect; no credits; a document to sign; a proposal or to-do waiting for Start. Running and finished work is not listed. Each Ask says who is waiting (`who`), what is needed in one sentence (`need`), why (`why`, optional) and how to answer (`answer`). Newest first. A source that could not be read is named in `partial`; it does not mean that source is empty. Served by the consumer app. Items true of one Mac are added by that Mac and are not listed here.",
      security: [{ bearerAuth: [] }],
      parameters: [
        { name: "kind", in: "query", schema: { type: "array", items: { type: "string" } }, description: "Repeat for several." },
        { name: "source_id", in: "query", schema: { type: "string" }, description: "Only asks of this session or document." },
        { name: "limit", in: "query", schema: { type: "integer", minimum: 1, maximum: 100, default: 50 } },
        { name: "cursor", in: "query", schema: { type: "string" }, description: "The previous next_cursor with identical filters; 400 `invalid_cursor` otherwise." },
        { name: "lang", in: "query", schema: { type: "string" }, description: "Words the fixed parts (`need` for a stopped run, `who` for the workspace or this Mac) in this site language, such as `zh`. English when left out or not spoken by the site." },
      ],
      responses: {
        "200": jsonResponse("`data`: the Asks. `next_cursor`, null at the end. `partial`, only when a source could not be read.", { type: "object", required: ["data", "next_cursor"], properties: { data: { type: "array", items: ASK }, next_cursor: { type: ["string", "null"] }, partial: { type: "array", items: { type: "string" } } } }),
        "400": ERROR, "401": ERROR, "403": ERROR, default: ERROR,
      },
    } },
  agent: true,
  teach: "Everything waiting on the person, one Ask each (GET /asks): who is waiting, what is needed in one sentence, why, and how to answer. " +
      "answer.answered_by person means a payment, a signature, a plugin install or another approval, a sign-in or billing: tell the person, do not answer it. " +
      "partial names a source that could not be read; it is not empty. Follow next_cursor with identical filters.",
  clients: ["web", "mac"],
});

const answer = operation({
  id: "asks.answer",
  host: "agent-use",
  http: { method: "POST", path: "/asks/{id}/answer" },
  scope: "write",
  effect: "change",
  input: emptyBodyAsObject(z.object({ option_id: z.string().min(1).max(200).optional(), text: z.string().trim().min(1).max(20_000).optional(), file_ids: z.array(z.string().min(1).max(120)).min(1).max(20).optional(), expected_question: z.unknown().optional(), agent_type: z.string().min(1).max(40).optional(), llm: z.string().min(1).max(120).optional() }).strict()),
  surfaces: { mcp: { name: "answer_ask", title: "Answer what waits on the person", input: {
      ask_id: z.string().trim().min(1).max(600).describe("Ask id from list_asks"),
      option_id: z.string().min(1).max(200).optional(),
      text: z.string().trim().min(1).max(20_000).optional(),
      file_ids: z.array(z.string().min(1).max(120)).min(1).max(20).optional(),
      expected_question: z.record(z.string(), z.unknown()).optional(),
      agent_type: z.string().min(1).max(40).optional(),
      llm: z.string().min(1).max(120).optional(),
      workspace: WORKSPACE,
    }, noWorkspace: true, request: (a: Args) => ({
      method: "POST", path: `/asks/${seg(a.ask_id)}/answer`, workspace: a.workspace,
      body: { option_id: a.option_id, text: a.text, file_ids: a.file_ids, expected_question: a.expected_question, agent_type: a.agent_type, llm: a.llm },
    }) },
    openapi: {
      operationId: "answerAsk",
      summary: "Answer an Ask",
      description: "Answers one Ask from anywhere; every other place it shows reads as answered. `answer` takes `option_id`, `text`, or `file_ids` with `expected_question`. `start` starts an agent with the document and the Ask in its first message (`agent_type` and `llm` choose who). `see` marks a result seen, `complete` ticks a to-do. An Ask whose `answered_by` is `person` (a payment, a signature, a plugin install or another approval, a sign-in, a credential, billing) is not answered here: 409 `person_required` with the `url` where the person answers, and it keeps waiting. A key minted at sign-in for the person's own Mac app acts as the person. 409 `stale` when it moved on; 409 `answer_in_app` for a credential.",
      security: [{ bearerAuth: [] }],
      parameters: [
        { name: "id", in: "path", required: true, schema: { type: "string" }, description: "Ask id from the list." },
        { name: "Idempotency-Key", in: "header", schema: { type: "string", maxLength: 200 } },
      ],
      body: { type: "object", properties: { option_id: { type: "string" }, text: { type: "string" }, file_ids: { type: "array", items: { type: "string" } }, expected_question: { type: "object" }, agent_type: { type: "string" }, llm: { type: "string" } } },
      bodyRequired: false,
      responses: {
        "200": jsonResponse("`answered`, what ran, and what it produced: `session_id`, `message_id`, `thread_id`, `url` or `revision`.", { type: "object", required: ["answered"], properties: { answered: { type: "string" }, session_id: { type: "string" }, message_id: { type: ["string", "null"] }, thread_id: { type: "string" }, url: { type: "string" }, revision: { type: "integer" } } }),
        "400": ERROR, "401": ERROR, "403": ERROR, "404": ERROR, "409": ERROR, default: ERROR,
      },
    } },
  agent: true,
  teach: "Answer one Ask (POST /asks/{id}/answer) with option_id, text, or file_ids with expected_question: only answer with what the person told you, or a plain question you can settle from what they already said. " +
      "409 person_required: a payment, signature, plugin install or other approval, sign-in or billing; tell the person, it keeps waiting for them. 409 stale: list again.",
  clients: ["web", "mac"],
});

export const asks = { list, answer };

export const ASKS_OPERATIONS: AnyOperation[] = [list, answer];

export const ASKS_GROUP = operationGroup({
  host: "agent-use",
  prefix: "/asks",
  operations: ASKS_OPERATIONS,
  exceptions: [],
});

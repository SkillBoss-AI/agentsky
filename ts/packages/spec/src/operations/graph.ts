// The graph over the work log: any object an event names is a node, read by its address; relationships and decisions
// are events written through POST /events, and a person settles what upkeep cannot.
import { z } from "zod";
import { noInput, operation, operationGroup, type AnyOperation, type ToolRequest } from "./define";
import { jsonResponse } from "./wording";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Args = Record<string, any>;

const ERRORS = {
  "400": { description: "Invalid address or answer" },
  "401": { description: "Authentication required" },
  "403": { description: "A person's identity is required, or the session reaches only itself" },
  "404": { description: "The work graph is off for this workspace, or the question is unavailable to the caller" },
  "503": { description: "The work graph is not migrated yet" },
};

const question = {
  type: "object",
  description: "type confirm carries from, relation, to, assertion, confidence, basis and quote; type choose carries from, relation and options",
  properties: {
    id: { type: "string" }, asked_at: { type: "string", format: "date-time" }, log: { type: "string", enum: ["person", "workspace"] },
    type: { type: "string", enum: ["confirm", "choose"] }, from: { type: "string" }, relation: { type: "string" }, to: { type: "string" },
    options: { type: "array", items: { type: "string" } }, assertion: { type: "string" }, confidence: { type: "number" },
    basis: { type: ["string", "null"] }, quote: { type: ["string", "null"] },
  },
};

const node = {
  type: "object",
  properties: {
    ref: { type: "string" },
    same_as: { type: "array", items: { type: "string" } },
    edges: { type: "array", items: { type: "object", properties: {
      from: { type: "string" }, relation: { type: "string" }, to: { type: "string" }, state: { type: "string", enum: ["current", "ended"] },
      valid_from: { type: "string", format: "date-time" }, valid_to: { type: ["string", "null"], format: "date-time" },
      confidence: { type: "number", minimum: 0, maximum: 1, description: "Under 0.8 is a guess" },
      confirmed: { type: "boolean", description: "A person's answer is the latest word" },
      conflict: { type: "boolean" }, single: { type: "boolean" }, basis: { type: ["string", "null"] }, quote: { type: ["string", "null"] },
      evidence: { type: "array", items: { type: "string" }, description: "The latest event ids behind the relationship" },
    } } },
    neighbors: { type: "array", items: { type: "object", properties: {
      ref: { type: "string" }, count: { type: "integer" }, first_at: { type: "string", format: "date-time" }, last_at: { type: "string", format: "date-time" }, last_event: { type: "string" },
    } } },
    decisions: { type: "array", items: { type: "object", properties: {
      event: { type: "string" }, at: { type: "string", format: "date-time" }, actor: { type: "object" }, action: { type: "string" }, reason: { type: "string" },
      subjects: { type: "array", items: { type: "string" } }, read: { type: "array", items: { type: "string" } },
      approved_by: { type: ["string", "null"] }, outcome: { type: ["string", "null"] },
    } } },
    questions: { type: "array", items: question },
    recent_events: { type: "array", items: { type: "object" } },
    truncated: { type: "boolean", description: "More events touch this node than one read folds" },
  },
};

const readNode = operation({
  id: "graph.node.read",
  host: "asteroids",
  http: { method: "GET", path: "/graph", query: { ref: z.string().min(3).max(600) } },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: {
    mcp: {
      name: "read_graph", title: "Read one node of the graph",
      input: { ref: z.string().min(3).max(600).describe("<type>:<id>, e.g. email:ada@example.com, crm:deal:42, pr:owner/repo#12, session:<id>.") },
      request: (a: Args): ToolRequest => ({ method: "GET", path: "/graph", workspace: a.workspace, query: { ref: a.ref } }),
    },
    sky: "graph show",
    openapi: {
      operationId: "readGraphNode",
      summary: "One node of the graph, by its address [read]",
      description: "Any object an event names is a node; its address is <type>:<id>. The answer is computed from events the caller can already read and never widens access: the addresses stated to be the same thing (graph.asserted with relation same_as and confidence of at least 0.8), the stated relationships it is part of, the objects seen in the same events, the decisions recorded about it (decision.recorded), the open questions about it and its latest events. Write relationships and decisions with POST /events.",
      tags: ["Events"],
      parameters: [{ name: "ref", in: "query", required: true, schema: { type: "string" }, description: "<type>:<id>, e.g. email:ada@example.com, crm:deal:42, session:<id>" }],
      responses: { "200": jsonResponse("The node", node), ...ERRORS },
    },
  },
  agent: true,
  teach: "One node of the graph: any object by its address <type>:<id> (GET /graph?ref=). Returns the addresses stated to be the same thing, the stated relationships with when they hold " +
    "and how sure they are, the objects seen in the same events, the decisions made about it with their reasons, the questions still open about it, and its latest events. Read it before " +
    "acting on a person, a company, a deal or any other object. A relationship with confidence under 0.8 is a guess: ask the person before relying on it. After acting, record what you " +
    "chose and why with push_events, kind decision.recorded (objects with role subject, payload action and reason, read listing what you read), and what you learned with kind " +
    "graph.asserted (one object with role from, one with role to, payload relation, and confidence when unsure); graph.retracted ends one.",
  clients: [],
});

const listQuestions = operation({
  id: "graph.questions.list",
  host: "asteroids",
  http: { method: "GET", path: "/graph/questions", query: { limit: z.string().regex(/^\d+$/, "limit must be a whole number").optional() } },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: {
    mcp: {
      name: "list_graph_questions", title: "List the graph's open questions",
      input: { limit: z.number().int().min(1).max(200).optional() },
      request: (a: Args): ToolRequest => ({ method: "GET", path: "/graph/questions", workspace: a.workspace, query: { limit: a.limit } }),
    },
    sky: "graph questions",
    openapi: {
      operationId: "listGraphQuestions",
      summary: "The graph's open questions [read]",
      description: "Questions the graph's upkeep asked about relationships it cannot settle: a guess (confidence under 0.8) nobody answered, or relationships marked single that disagree. A question is readable exactly where the statements behind it are.",
      tags: ["Events"],
      parameters: [{ name: "limit", in: "query", schema: { type: "integer", minimum: 1, maximum: 200, default: 50 } }],
      responses: { "200": jsonResponse("Open questions, newest first", { type: "object", properties: { data: { type: "array", items: question } } }), ...ERRORS },
    },
  },
  agent: true,
  teach: "The open questions about relationships nobody has settled, newest first (GET /graph/questions): a guess to confirm, or relationships that disagree. Put them to the person; " +
    "only a person answers, with answer_graph_question.",
  clients: [],
});

const answerInput = z.object({ choice: z.string().min(1).max(600), note: z.string().max(2000).optional() }).strict();

const answerQuestion = operation({
  id: "graph.questions.answer",
  host: "asteroids",
  http: { method: "POST", path: "/graph/questions/{id}/answer", invalid: "Expected { choice: string, note?: string }" },
  scope: "write",
  effect: "change",
  input: answerInput,
  surfaces: {
    mcp: {
      name: "answer_graph_question", title: "Answer one of the graph's questions", idempotent: false,
      input: {
        question_id: z.string().min(1).max(200),
        choice: z.string().min(1).max(600).describe("yes or no for a guess; an option's address, or all, for relationships that disagree."),
        note: z.string().max(2000).optional(),
      },
      args: { question_id: "id" },
    },
    sky: "graph answer",
    openapi: {
      operationId: "answerGraphQuestion",
      summary: "Answer one of the graph's questions as a person [write]",
      description: "Appends graph.question_answered and the statements that follow from it (graph.asserted or graph.retracted with basis answer) beside the question. An answer outranks every guess about the same relationship from then on. Agent sessions are refused with 403 person_required; 409 already_answered when it was answered before.",
      tags: ["Events"],
      params: { id: "The question's id, from GET /graph/questions" },
      body: z.toJSONSchema(answerInput),
      responses: { "200": jsonResponse("The answer and the statements it wrote", { type: "object", properties: { id: { type: "string" }, choice: { type: "string" }, statements: { type: "array", items: { type: "object" } } } }), ...ERRORS, "409": { description: "Already answered" } },
    },
  },
  agent: true,
  teach: "Record a person's answer to one open question (POST /graph/questions/{id}/answer): yes or no for a guess; one option's address, or all, for relationships that disagree. " +
    "Only with the person's own key: an agent session is refused. The answer outranks every later guess about the same relationship; 409 means it was already answered.",
  clients: [],
});

export const graph = { readNode, listQuestions, answerQuestion };

export const GRAPH_OPERATIONS: AnyOperation[] = [readNode, listQuestions, answerQuestion];

export const GRAPH_GROUP = operationGroup({
  host: "asteroids",
  prefix: "/graph",
  operations: GRAPH_OPERATIONS,
  exceptions: [],
});

// A person's own Arena: their matches, verdicts and comments, served by agent-use. The route's caller carries the arena-specific rules.
import { z } from "zod";
import { operation, operationGroup, type AnyOperation, noInput } from "../define";
import { jsonObjectBody, lenient } from "./input";

const workspace = z.string().min(1).max(200).optional().describe("Workspace slug; defaults to the connection's workspace.");
const match = z.string().min(1).max(200).describe("Your match/playground id");
const path = (id: string) => `/arena/personal/${encodeURIComponent(id)}`;
const id = (what: string) => z.string().trim().min(1).max(200).describe(what);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Args = Record<string, any>;

const boards = operation({
  id: "arena.personal.boards",
  host: "agent-use",
  http: { method: "GET", path: "/arena/personal/boards" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { mcp: { name: "read_personal_arena_boards", title: "Read Arena comparison presets and boards", input: { workspace }, noWorkspace: true, request: (a: Args) => ({ method: "GET", path: "/arena/personal/boards", workspace: a.workspace }) }, openapi: {"operationId":"readPersonalArenaBoards","summary":"Read runnable presets and harness boards [read]","description":"The same normally billed preset slugs, public quotes, same-model records, cost efficiency and failure profiles as the Mac. This read starts nothing. All current presets are unsponsored and use normal usage pricing.","tags":["Arena"],"security":[{"bearerAuth":[]}],"responses":{"200":{"description":"OK; private, no-store","content":{"application/json":{"schema":{"type":"object"}}}},"401":{"description":"Error — { error: { code, message } }"},"403":{"description":"Error — { error: { code, message } }"},"503":{"description":"Error — { error: { code, message } }"}}} },
  agent: true,
  teach: "Read normally billed runnable preset slugs, public quotes, same-model boards, cost efficiency and failure profiles (GET /arena/personal/boards). Preset note says normal usage pricing; this read starts nothing.",
  clients: ["web","mac"],
});

const state = operation({
  id: "arena.personal.state",
  host: "agent-use",
  http: { method: "GET", path: "/arena/personal" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { mcp: { name: "read_personal_arena", title: "Read your Arena state", input: { workspace }, noWorkspace: true, request: (a: Args) => ({ method: "GET", path: "/arena/personal", workspace: a.workspace }) }, openapi: {"operationId":"readPersonalArena","summary":"Read your Arena state [read]","description":"Read standings, reasons/failure tags, and your unfinished match restricted to the selected workspace. This is distinct from anonymous GET /arena. Free Arena starts are retired (open false).","tags":["Arena"],"security":[{"bearerAuth":[]}],"responses":{"200":{"description":"OK; private, no-store","content":{"application/json":{"schema":{"type":"object","properties":{"open":{"type":"boolean","const":false},"activeMatchId":{"type":["string","null"]},"taskMinLength":{"type":"integer"},"contestants":{"type":"integer"},"standings":{"type":"array","items":{"type":"object"}},"reasons":{"type":"array","items":{"type":"string"}},"failureTags":{"type":"array","items":{"type":"string"}}}}}}},"401":{"description":"Error — { error: { code, message } }"},"403":{"description":"Error — { error: { code, message } }"},"503":{"description":"Error — { error: { code, message } }"}}} },
  agent: true,
  teach: "Read Arena standings, allowed reasons/failure tags and your unfinished match in the selected workspace (GET /arena/personal). Free Arena starts are retired; use start_personal_arena_preset for a normally billed comparison.",
  clients: ["web","mac"],
});

const start = operation({
  id: "arena.personal.start",
  host: "agent-use",
  http: { method: "POST", path: "/arena/personal" },
  scope: "write",
  effect: "change",
  input: jsonObjectBody({ task: lenient(z.string()), preset: z.unknown().optional(), requestId: lenient(z.string()), billing: z.literal("normal"), timezone: z.unknown().optional() }),
  surfaces: { mcp: { name: "start_personal_arena_preset", title: "Start a paid comparison preset", input: { workspace, preset: z.string().min(1).max(200), task: z.string().trim().min(12).max(4000), request_id: z.string().regex(/^[a-zA-Z0-9_-]{16,100}$/), billing: z.literal("normal"), timezone: z.string().max(100).optional() }, idempotent: true, noWorkspace: true, request: (a: Args) => ({ method: "POST", path: "/arena/personal", workspace: a.workspace, body: { task: a.task, preset: a.preset, requestId: a.request_id, billing: a.billing, ...(a.timezone !== undefined ? { timezone: a.timezone } : {}) } }) }, openapi: {"operationId":"startPersonalArenaPreset","summary":"Start a normally billed preset comparison [write]","description":"Uses the Mac's existing runnable-preset owner. Set billing normal to acknowledge normal usage pricing; no free credit, waiver or quota bypass is created. Reuse requestId when retrying. Missing/formerly sponsored presets remain retired (410). A rejected admitted start can carry playgroundId: inspect it before starting another.","tags":["Arena"],"security":[{"bearerAuth":[]}],"body":{"type":"object","required":["task","preset","requestId","billing"],"properties":{"task":{"type":"string","minLength":12,"maxLength":4000},"preset":{"type":"string"},"requestId":{"type":"string","pattern":"^[a-zA-Z0-9_-]{16,100}$"},"billing":{"type":"string","const":"normal"},"timezone":{"type":"string"}}},"responses":{"201":{"description":"OK; private, no-store","content":{"application/json":{"schema":{"type":"object","properties":{"playgroundId":{"type":"string"},"columns":{"type":"array","items":{"type":"object"}}}}}}},"400":{"description":"Error — { error: { code, message } }"},"401":{"description":"Error — { error: { code, message } }"},"403":{"description":"Error — { error: { code, message } }"},"404":{"description":"Error — { error: { code, message } }"},"409":{"description":"Error — { error: { code, message } }"},"410":{"description":"Error — { error: { code, message } }"},"422":{"description":"Error — { error: { code, message } }"}}} },
  agent: true,
  teach: "Start an offered preset in your own workspace at normal usage pricing (POST /arena/personal). billing must be normal. Reuse request_id on retries; a 409/422 may carry an admitted playgroundId: read it before retrying. Free/sponsored starts remain retired (410); this tool cannot create credits or bypass quotas.",
  clients: ["web","mac"],
});

const matchRead = operation({
  id: "arena.personal.match",
  host: "agent-use",
  http: { method: "GET", path: "/arena/personal/{id}" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { mcp: { name: "read_personal_arena_match", title: "Read your Arena match", input: { workspace, match }, noWorkspace: true, request: (a: Args) => ({ method: "GET", path: path(a.match), workspace: a.workspace }) }, openapi: {"operationId":"readPersonalArenaMatch","summary":"Read your match [read]","description":"Own account and selected workspace only. Blind agent/model identities stay masked until a verdict. Coverage expiry is not a reveal. vote.sealed means waiver release needs recovery before continuation; the same existing owner retries release. This read grants no free usage.","tags":["Arena"],"security":[{"bearerAuth":[]}],"parameters":[{"name":"id","in":"path","required":true,"schema":{"type":"string"},"description":"Your match/playground id in the selected workspace."}],"responses":{"200":{"description":"OK; private, no-store","content":{"application/json":{"schema":{"type":"object"}}}},"401":{"description":"Error — { error: { code, message } }"},"403":{"description":"Error — { error: { code, message } }"},"404":{"description":"Error — { error: { code, message } }"},"409":{"description":"Error — { error: { code, message } }"}}} },
  agent: true,
  teach: "Read your owned match in this workspace (GET /arena/personal/{id}). Blind contestant agent/model identity stays masked until a verdict. Coverage expiry is not a reveal; sealed means a waiver release still needs recovery before paid continuation.",
  clients: ["web","mac"],
});

const vote = operation({
  id: "arena.personal.vote",
  host: "agent-use",
  http: { method: "POST", path: "/arena/personal/{id}/vote" },
  scope: "write",
  effect: "change",
  input: jsonObjectBody({ winnerColumnId: lenient(z.string()), outcome: z.unknown().optional(), why: z.array(z.string()).optional(), failures: z.unknown().optional(), ranking: z.array(z.string()).optional(), comment: z.string().optional(), commentConsent: z.unknown().optional() }),
  surfaces: { mcp: { name: "vote_personal_arena_match", title: "Record your Arena verdict", input: { workspace, match, winner_column_id: z.string().min(1).max(200).optional(), outcome: z.enum(["win", "tie", "both_bad"]).optional(), why: z.array(z.string()).optional(), failures: z.record(z.string(), z.array(z.string())).optional(), ranking: z.array(z.string()).optional(), comment: z.string().max(280).optional(), comment_consent: z.literal(true).optional() }, idempotent: false, noWorkspace: true, request: (a: Args) => ({ method: "POST", path: `${path(a.match)}/vote`, workspace: a.workspace, body: { winnerColumnId: a.winner_column_id, outcome: a.outcome, why: a.why, failures: a.failures, ranking: a.ranking, comment: a.comment, commentConsent: a.comment_consent } }) }, openapi: {"operationId":"votePersonalArenaMatch","summary":"Record your verdict [write]","description":"Same atomic castArenaVote writer as the Mac. Choose winnerColumnId or tie/both_bad. Optional ranking uses column ids best first. One verdict per owned pending match; 409 requires reading the match instead of recasting. Identity reveal, usage accounting and waiver release remain unchanged. A public inline comment additionally requires commentConsent true.","tags":["Arena"],"security":[{"bearerAuth":[]}],"parameters":[{"name":"id","in":"path","required":true,"schema":{"type":"string"},"description":"Your match/playground id in the selected workspace."}],"body":{"type":"object","properties":{"winnerColumnId":{"type":"string"},"outcome":{"type":"string","enum":["win","tie","both_bad"]},"why":{"type":"array","items":{"type":"string"}},"failures":{"type":"object","additionalProperties":{"type":"array","items":{"type":"string"}}},"ranking":{"type":"array","items":{"type":"string"}},"comment":{"type":"string","maxLength":280},"commentConsent":{"type":"boolean","const":true}}},"responses":{"200":{"description":"OK; private, no-store","content":{"application/json":{"schema":{"type":"object"}}}},"400":{"description":"Error — { error: { code, message } }"},"401":{"description":"Error — { error: { code, message } }"},"403":{"description":"Error — { error: { code, message } }"},"404":{"description":"Error — { error: { code, message } }"},"409":{"description":"Error — { error: { code, message } }"},"422":{"description":"Error — { error: { code, message } }"}}} },
  agent: true,
  teach: "Record a verdict on your own pending match through the same atomic owner as the Mac (POST /arena/personal/{id}/vote). Choose a winner column or tie/both_bad; ranking lists column ids best first. One verdict per match; 409 means read the match rather than voting again. Reveals identities and ends the existing waiver through the normal ledger; cannot vote on others' matches. A comment is public and additionally requires comment_consent true.",
  clients: ["web","mac"],
});

const comments = operation({
  id: "arena.personal.comments",
  host: "agent-use",
  http: { method: "GET", path: "/arena/personal/{id}/comment" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { mcp: { name: "read_personal_arena_comments", title: "Read match comments", input: { workspace, match }, noWorkspace: true, request: (a: Args) => ({ method: "GET", path: `${path(a.match)}/comment`, workspace: a.workspace }) }, openapi: {"operationId":"readPersonalArenaComments","summary":"Read match comments [read]","description":"Your match's own credited comment and decided-lineup public quotes. Public quotes expose neither another voter's account nor task.","tags":["Arena"],"security":[{"bearerAuth":[]}],"parameters":[{"name":"id","in":"path","required":true,"schema":{"type":"string"},"description":"Your match/playground id in the selected workspace."}],"responses":{"200":{"description":"OK; private, no-store","content":{"application/json":{"schema":{"type":"object"}}}},"401":{"description":"Error — { error: { code, message } }"},"403":{"description":"Error — { error: { code, message } }"},"404":{"description":"Error — { error: { code, message } }"}}} },
  agent: true,
  teach: "Read your credited comment and the public decided-lineup comments (GET /arena/personal/{id}/comment). Own match/workspace only; public quotes never expose another voter's account or task.",
  clients: ["web","mac"],
});

const comment = operation({
  id: "arena.personal.comment",
  host: "agent-use",
  http: { method: "POST", path: "/arena/personal/{id}/comment" },
  scope: "write",
  effect: "change",
  input: jsonObjectBody({ body: z.string(), consent: z.unknown().optional() }),
  surfaces: { mcp: { name: "post_personal_arena_comment", title: "Publish your match comment", input: { workspace, match, body: z.string().trim().min(1).max(280), consent: z.literal(true) }, idempotent: false, noWorkspace: true, request: (a: Args) => ({ method: "POST", path: `${path(a.match)}/comment`, workspace: a.workspace, body: { body: a.body, consent: a.consent } }) }, openapi: {"operationId":"postPersonalArenaComment","summary":"Publish your comment [write]","description":"One comment on your decided match. consent true explicitly permits public display under your credited name. Link, length and moderation rules are unchanged. On 409 read comments before retrying.","tags":["Arena"],"security":[{"bearerAuth":[]}],"parameters":[{"name":"id","in":"path","required":true,"schema":{"type":"string"},"description":"Your match/playground id in the selected workspace."}],"body":{"type":"object","required":["body","consent"],"properties":{"body":{"type":"string","minLength":1,"maxLength":280},"consent":{"type":"boolean","const":true}}},"responses":{"201":{"description":"OK; private, no-store","content":{"application/json":{"schema":{"type":"object"}}}},"400":{"description":"Error — { error: { code, message } }"},"401":{"description":"Error — { error: { code, message } }"},"403":{"description":"Error — { error: { code, message } }"},"404":{"description":"Error — { error: { code, message } }"},"409":{"description":"Error — { error: { code, message } }"},"422":{"description":"Error — { error: { code, message } }"},"503":{"description":"Error — { error: { code, message } }"}}} },
  agent: true,
  teach: "Publish one comment on your decided match (POST /arena/personal/{id}/comment). consent true explicitly authorizes public display under your credited name. Existing comment returns 409; read comments before retrying. Link/length validation and staff moderation apply.",
  clients: ["web","mac"],
});

const removeComment = operation({
  id: "arena.personal.removeComment",
  host: "agent-use",
  http: { method: "DELETE", path: "/arena/personal/{id}/comment" },
  scope: "write",
  effect: "destructive",
  input: noInput,
  surfaces: { mcp: { name: "remove_personal_arena_comment", title: "Remove your match comment", input: { workspace, match }, idempotent: true, noWorkspace: true, request: (a: Args) => ({ method: "DELETE", path: `${path(a.match)}/comment`, workspace: a.workspace }) }, openapi: {"operationId":"removePersonalArenaComment","summary":"Remove your comment [write]","description":"Only your own visible comment is removed. Staff-hidden comments remain hidden to prevent moderation evasion. This does not reset a vote or its usage.","tags":["Arena"],"security":[{"bearerAuth":[]}],"parameters":[{"name":"id","in":"path","required":true,"schema":{"type":"string"},"description":"Your match/playground id in the selected workspace."}],"responses":{"200":{"description":"OK; private, no-store","content":{"application/json":{"schema":{"type":"object","properties":{"removed":{"type":"boolean"}}}}}},"401":{"description":"Error — { error: { code, message } }"},"403":{"description":"Error — { error: { code, message } }"},"404":{"description":"Error — { error: { code, message } }"}}} },
  agent: true,
  teach: "Remove only your own publicly visible comment (DELETE /arena/personal/{id}/comment). Staff-hidden comments stay hidden and cannot be removed to evade moderation. Does not remove a vote or reset its quota.",
  clients: ["web","mac"],
});

export const personalArena = { boards, state, start, matchRead, vote, comments, comment, removeComment };

export const PERSONAL_ARENA_OPERATIONS: AnyOperation[] = [boards, state, start, matchRead, vote, comments, comment, removeComment];

export const PERSONAL_ARENA_GROUP = operationGroup({
  host: "agent-use",
  prefix: "/arena/personal",
  operations: PERSONAL_ARENA_OPERATIONS,
  exceptions: [

  ],
});

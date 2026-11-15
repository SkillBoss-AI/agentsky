// Answering a notice from the notification itself.
import { z } from "zod";
import { NOTICE_ACTION_IDS } from "../operation-schemas";
import { noInput, operation, operationGroup, type AnyOperation } from "./define";

const id = (what: string) => z.string().trim().min(1).max(200).describe(what);

const RUN_ERRORS = "409 `already_answered` once the request is closed (answered on another device or withdrawn), 410 `expired` past the token's deadline (a day, or the request's own), 401 `invalid_token` for a token this platform did not sign or whose device was signed out, 400 for an answer the token does not offer or a Reply without text.";

const NOTICE_ACTION = {
  type: "object",
  required: ["id", "label", "requires_unlock"],
  properties: {
    id: { type: "string", enum: ["allow", "deny", "reply"] },
    label: { type: "string", description: "The words on the button: Allow, Deny or Reply." },
    input: { type: "string", enum: ["text"], description: "Present when the answer is typed (Reply)." },
    requires_unlock: { type: "boolean", description: "The device asks to be unlocked before it runs." },
  },
};

const NOTICE_FIELDS = {
  task_id: { type: "string" },
  session_id: { type: "string", description: "The session that asked, or the chat a Reply goes to." },
  request_id: { type: ["string", "null"], description: "The request the answer closes; null for a Reply into a chat." },
  kind: { type: "string", enum: ["needs_you", "done"] },
  actions: { type: "array", items: NOTICE_ACTION },
  expires_at: { type: "string", format: "date-time" },
};
const ANSWERABLE_NOTICE = {
  type: ["object", "null"],
  required: ["task_id", "session_id", "request_id", "kind", "actions", "action_token", "expires_at"],
  properties: {
    ...NOTICE_FIELDS,
    action_token: { type: "string", description: "Runs one of `actions` on this notice as the person, until `expires_at`. Keep it secret." },
  },
};

const currentOperation = operation({
  id: "notification_action.current",
  host: "asteroids",
  http: { method: "GET", path: "/notification-actions", query: { session_id: z.string().optional() } },
  scope: "write",
  effect: "read",
  input: noInput,
  surfaces: {
    mcp: { name: "get_notification_actions", title: "Read what a notification can answer", input: { session_id: id("The chat") }, noWorkspace: true },
    sky: "notifications actions",
    openapi: {
      summary: "The answers a notification about a chat offers the caller [write]",
      description: "What the person's notification about this chat can answer, and a token minted for the caller's key that runs it: Allow and Deny for a permission prompt, Reply for a question asked in words or a finished chat. `notice` is null when the chat is working or what it waits on needs the app (a price, a start rule, a connection, a hand-off, a file). Only a person's own key may ask: a workspace key, a task pass, a restricted key or an app is refused 403 `person_required`. The Mac app asks this when it shows a notification.",
      tags: ["notifications"],
      parameters: [{ name: "session_id", in: "query", required: true, schema: { type: "string" } }],
      responses: { "200": { description: "OK", content: { "application/json": { schema: { type: "object", required: ["notice"], properties: { notice: ANSWERABLE_NOTICE } } } } }},
    },
  },
  agent: true,
  teach: "What the person's notification about a chat can answer from the notification itself (GET /notification-actions): Allow and Deny for a permission prompt, Reply for a question asked in words or a finished chat, with an action_token for act_on_notification. notice is null when the chat is working or what it waits on needs the app (a price, a start rule, a connection, a hand-off, a file). Needs the person's own key.",
  clients: ["mac"],
});

const runOperation = operation({
  id: "notification_action.run",
  host: "asteroids",
  http: { method: "POST", path: "/notification-actions", credential: "none", invalid: "Expected token, action (allow, deny or reply) and, for reply, text" },
  scope: "write",
  effect: "change",
  input: z.object({ token: z.string().min(1).max(2_000), action: z.enum(NOTICE_ACTION_IDS), text: z.string().trim().min(1).max(20_000).optional() }).strict(),
  surfaces: {
    mcp: { name: "act_on_notification", title: "Answer a notification", input: {
      token: z.string().min(1).max(2_000),
      action: z.enum(["allow", "deny", "reply"]),
      text: z.string().trim().min(1).max(20_000).optional(),
    }, scope: "read", noWorkspace: true, request: (a) => ({ method: "POST", path: "/notification-actions", body: { token: a.token, action: a.action, ...(a.text ? { text: a.text } : {}) } }) },
    sky: "notifications act",
    openapi: {
      summary: "Answer a notification with its action token",
      description: `Runs one answer of a notification, as the person it was sent to, through the same path as the card in the chat. No key: the \`token\` from the push (\`action_token\`) is the credential, so a phone's lock screen can answer. A retried or doubled press admits one turn. ${RUN_ERRORS}`,
      tags: ["notifications"],
      security: [],
      body: {
          type: "object",
          additionalProperties: false,
          required: ["token", "action"],
          properties: {
            token: { type: "string" },
            action: { type: "string", enum: ["allow", "deny", "reply"] },
            text: { type: "string", maxLength: 20000, description: "Required for reply." },
          },
        },
      responses: { "200": { description: "OK", content: { "application/json": { schema: { type: "object", required: ["session_id", "message_id", "line"], properties: { session_id: { type: "string" }, message_id: { type: ["string", "null"], description: "The turn the answer started." }, line: { type: "string", description: "What the notification says now: Allowed, Denied or Sent. A refusal's message is its line: Already answered, This request expired, or Not sent. Open the chat to answer." } } } } } }},
    },
  },
  agent: true,
  teach: "Run one answer of a notification with its action_token (POST /notification-actions), as the person it was sent to: allow or deny a permission prompt, or reply with text. It runs what the card in the chat runs, and a retry admits one turn. already_answered means it was answered elsewhere; expired means it is too late. " +
      "A permission prompt waits for the person: allow only when the person told you to, as with answer_request.",
  clients: ["mac"],
});

const stateOperation = operation({
  id: "notification_action.state",
  host: "asteroids",
  http: { method: "POST", path: "/notification-actions/state", credential: "none", invalid: "Expected token" },
  scope: "read",
  effect: "read",
  input: z.object({ token: z.string().min(1).max(2_000) }).strict(),
  surfaces: {
    openapi: {
      summary: "Whether a notification can still be answered",
      description: "What an action token's notice offers and where it stands: `open`, `answered` (here or on another device) or `expired`. No key: the token in the body is the credential. 401 `invalid_token` for a token this platform did not sign or whose device was signed out.",
      tags: ["notifications"],
      security: [],
      body: { type: "object", additionalProperties: false, required: ["token"], properties: { token: { type: "string" } } },
      responses: { "200": { description: "OK", content: { "application/json": { schema: { type: "object", required: ["notice"], properties: { notice: { type: "object", required: ["task_id", "session_id", "request_id", "kind", "actions", "expires_at", "state"], properties: { ...NOTICE_FIELDS, state: { type: "string", enum: ["open", "answered", "expired"] } } } } } } } }},
    },
  },
  agent: true,
  teach: "What a notification's answers are and whether they can still run (POST /notification-actions/state). The token in the body is the credential.",
  clients: ["mac"],
});

export const notificationActions = { current: currentOperation, run: runOperation, state: stateOperation };

export const NOTIFICATION_ACTION_OPERATIONS: AnyOperation[] = [currentOperation, runOperation, stateOperation];

export const NOTIFICATION_ACTIONS_GROUP = operationGroup({
  host: "asteroids",
  prefix: "/notification-actions",
  operations: NOTIFICATION_ACTION_OPERATIONS,
  exceptions: [],
});

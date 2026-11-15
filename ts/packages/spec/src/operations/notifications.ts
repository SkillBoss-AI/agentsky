// Telling a person something about a chat, and the notices they read.
import { z } from "zod";
import { PERSON_NOTICE_KINDS } from "../operation-schemas";
import { noInput, operation, operationGroup, type AnyOperation } from "./define";

const id = (what: string) => z.string().trim().min(1).max(200).describe(what);

const PERSON_NOTICE = {
  type: "object",
  required: ["id", "session_id", "kind", "title", "body", "created_at"],
  properties: {
    id: { type: "string" },
    session_id: { type: "string", description: "The chat it opens." },
    kind: { type: "string", enum: ["needs_you", "done"] },
    title: { type: "string" },
    body: { type: ["string", "null"] },
    created_at: { type: "string", format: "date-time" },
  },
};

const sendOperation = operation({
  id: "notification.send",
  host: "asteroids",
  http: { method: "POST", path: "/notifications", invalid: "Expected session_id, kind (needs_you or done), title and an optional body", bareIssue: true },
  scope: "write",
  effect: "create",
  input: z.object({ session_id: z.string().min(1).max(200), kind: z.enum(PERSON_NOTICE_KINDS), title: z.string().trim().min(1).max(120), body: z.string().trim().min(1).max(300).optional() }).strict(),
  surfaces: {
    mcp: { name: "notify_person", title: "Tell the person something", input: {
      session_id: id("The chat it opens"),
      kind: z.enum(["needs_you", "done"]),
      title: z.string().trim().min(1).max(120),
      body: z.string().trim().min(1).max(300).optional(),
    }, scope: "read", noWorkspace: true },
    sky: "notifications send",
    openapi: {
      tags: ["notifications"],
      summary: "Tell the caller's person something about a chat [write]",
      description: "Names what and which kind, never a channel. It shows in the app when the person is there, as a system notification when they are away, and by push and email a minute later if unseen, each as they chose. 429 `too_many_notices` past 30 in an hour; 503 `not_migrated` until the table exists.",
      body: {
          type: "object",
          additionalProperties: false,
          required: ["session_id", "kind", "title"],
          properties: {
            session_id: { type: "string", description: "A chat the caller may prompt." },
            kind: { type: "string", enum: ["needs_you", "done"] },
            title: { type: "string", maxLength: 120, description: "One line that stands alone." },
            body: { type: "string", maxLength: 300 },
          },
        },
      responses: { "201": { description: "Created", content: { "application/json": { schema: { type: "object", required: ["notice"], properties: { notice: PERSON_NOTICE } } } } }},
    },
  },
  agent: true,
  teach: "Tell the person about a chat when they are not reading it (POST /notifications). kind is needs_you when something waits on them, done when work finished. " +
      "Say what, never how: their choices and where they are decide the channel (a pop-up in the app, a system notification, then phone and email if unseen), and a click opens the chat. " +
      "title stands alone in one line; never paste a line of a reply. Use it for news they must not miss; a question you need answered in the chat belongs in ask_user. At most 30 an hour.",
  clients: [],
});

const listOperation = operation({
  id: "notification.list",
  host: "asteroids",
  http: { method: "GET", path: "/notifications", query: { after: z.string().optional() } },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: {
    mcp: { name: "list_notifications", title: "Read the latest notices", input: { after: z.string().max(200).optional().describe("Only notices after this one or this time") }, noWorkspace: true },
    sky: "notifications list",
    openapi: {
      tags: ["notifications"],
      summary: "The caller's latest notices [read]",
      description: "At most 20, oldest first, from the last day or after `after`.",
      parameters: [{ name: "after", in: "query", required: false, schema: { type: "string", format: "date-time" } }],
      responses: { "200": { description: "OK", content: { "application/json": { schema: { type: "object", required: ["data"], properties: { data: { type: "array", items: PERSON_NOTICE } } } } } }},
    },
  },
  agent: true,
  teach: "The person's latest notices, at most 20 oldest first from the last day or after after, as the app's notices show (GET /notifications).",
  clients: ["web", "mac"],
});

export const notifications = { send: sendOperation, list: listOperation };

export const NOTIFICATION_OPERATIONS: AnyOperation[] = [sendOperation, listOperation];

export const NOTIFICATIONS_GROUP = operationGroup({
  host: "asteroids",
  prefix: "/notifications",
  operations: NOTIFICATION_OPERATIONS,
  exceptions: [],
});

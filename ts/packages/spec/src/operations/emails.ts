// Transactional email a workspace sends: one message to up to five people from the workspace's sender identity,
// within the workspace's rolling daily limit.
import { z } from "zod";
import { noInput, operation, operationGroup, type AnyOperation } from "./define";

/** What one email may carry. */
export const WORKSPACE_EMAIL_LIMITS = { recipients: 5, subjectChars: 200, textChars: 20_000, defaultDailyMessages: 20, attachments: 5, attachmentBytes: 7 * 1024 * 1024 } as const;

/** The body of a send, as `POST /emails` and the in-sandbox route take it. */
export const emailDraftInput = z.object({
  to: z.array(z.string().trim().toLowerCase().email().max(254)).min(1).max(WORKSPACE_EMAIL_LIMITS.recipients),
  subject: z.string().trim().min(1).max(WORKSPACE_EMAIL_LIMITS.subjectChars).refine((s) => !/[\r\n]/.test(s), "subject is one line"),
  text: z.string().trim().min(1).max(WORKSPACE_EMAIL_LIMITS.textChars),
}).strict();

/** The body of `POST /emails`: a draft, and the workspace files to attach to it. */
export const emailSendInput = emailDraftInput.extend({
  attachments: z.array(z.string().trim().min(1).max(200)).max(WORKSPACE_EMAIL_LIMITS.attachments).optional(),
}).strict();

const DELIVERY = {
  type: "object",
  required: ["to", "status", "attempts", "error"],
  properties: {
    to: { type: "string" },
    status: { type: "string", enum: ["pending", "accepted", "failed", "bounced", "complained", "suppressed"], description: "accepted: the mail service took it for delivery. failed: it refused it, or did not answer; a retry with the same Idempotency-Key sends again to these only. bounced or complained: the mail service later reported a permanent bounce or a spam complaint, and the address is not mailed again. suppressed: the address bounced or complained before, so nothing was sent." },
    attempts: { type: "integer" },
    error: { type: ["string", "null"] },
  },
};

const EMAIL = {
  type: "object",
  required: ["id", "status", "to", "subject", "session_id", "sent_by", "error", "deliveries", "created_at"],
  properties: {
    id: { type: "string", description: "`email_` id." },
    status: { type: "string", enum: ["sending", "sent", "failed"], description: "sent when every recipient was accepted; failed when any was not; sending while a send is in flight, or when one stopped without an answer: that one is never sent again on its own, so check before sending a new one." },
    to: { type: "array", items: { type: "string" } },
    subject: { type: "string" },
    attachments: { type: "array", description: "The files that were attached.", items: { type: "object", required: ["file_id", "filename", "size_bytes"], properties: { file_id: { type: "string" }, filename: { type: "string" }, size_bytes: { type: "integer" } } } },
    session_id: { type: ["string", "null"], description: "The session whose agent sent it after the person approved, or null when a person sent it with a key." },
    sent_by: { type: "string", description: "The user it was sent for; replies go to their address." },
    error: { type: ["string", "null"] },
    deliveries: { type: "array", items: DELIVERY },
    created_at: { type: "string", format: "date-time" },
  },
};

const send = operation({
  id: "email.send",
  host: "asteroids",
  http: { method: "POST", path: "/emails", invalid: "expected {to, subject, text, attachments?}" },
  scope: "write",
  effect: "create",
  input: emailSendInput,
  surfaces: {
    mcp: { name: "send_email", title: "Send an email", input: {
      to: z.array(z.string().email()).min(1).max(WORKSPACE_EMAIL_LIMITS.recipients).describe("Recipient addresses"),
      subject: z.string().min(1).max(WORKSPACE_EMAIL_LIMITS.subjectChars).describe("One line"),
      text: z.string().min(1).max(WORKSPACE_EMAIL_LIMITS.textChars).describe("The plain-text body"),
      attachments: z.array(z.string().min(1).max(200)).max(WORKSPACE_EMAIL_LIMITS.attachments).optional().describe("File ids (file_…) of workspace files to attach: up to 5, 7 MiB together"),
    }, idempotent: false, noWorkspace: true },
    sky: "email send",
    openapi: {
      tags: ["email"],
      summary: "Send an email for the key's holder [write]",
      description: "One plain-text email from the workspace's sender identity: the workspace's name \"via AgentSky\" on the platform's verified mail domain, replies to the holder's own address, and a footer naming them and the workspace. Each recipient gets their own message. `attachments` names up to 5 files of the workspace by id (file_…), 7 MiB together, that you can download; each recipient gets them attached (413 `attachments_too_large` past that: make a link with POST /files/{id}/links and put it in the text; 400 `not_downloadable` or 404 for a file you cannot attach). Every send counts against the workspace's rolling 24-hour limit (429 `email_limit_reached`). A workspace key is refused (403 `workspace_key`). With an `Idempotency-Key`, a repeat answers the first send, and sends again only to recipients the mail service did not accept, at most three attempts each; the same key with a different email is 409 `idempotency_conflict`. 502 with the email when the mail service refused a recipient.",
      responses: {
        "201": { description: "Sent", content: { "application/json": { schema: { type: "object", required: ["email"], properties: { email: EMAIL } } } } },
        "502": { description: "The mail service refused at least one recipient", content: { "application/json": { schema: { type: "object", required: ["email"], properties: { email: EMAIL } } } } },
      },
    },
  },
  agent: true,
  teach: "Send one plain-text email for the person who owns this key, from their workspace (POST /emails): it leaves as \"<workspace> via AgentSky\" on the platform's mail domain, replies go to the person's own address, and a footer names them. THIS SENDS AT ONCE: show the person the recipients, subject and text and get their yes before calling. Up to 5 recipients, a one-line subject (200 characters) and 20,000 characters of text. attachments names up to 5 workspace files by id, 7 MiB together; list their names to the person too. For a larger file make a link with create_file_link and put it in the text. Counts against the workspace's daily limit (429 email_limit_reached; read it with list_emails). A workspace key is refused.",
  clients: [],
});

const list = operation({
  id: "email.list",
  host: "asteroids",
  http: { method: "GET", path: "/emails", query: { limit: z.string().optional() } },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: {
    mcp: { name: "list_emails", title: "List the workspace's emails", input: { limit: z.number().int().min(1).max(100).optional().describe("How many, newest first (default 20)") }, noWorkspace: true },
    sky: "email list",
    openapi: {
      tags: ["email"],
      summary: "The workspace's recent emails and its allowance [read]",
      description: "Newest first, with each recipient's delivery, and the rolling 24-hour allowance: `daily_limit`, `sent_last_24h` and `remaining`.",
      parameters: [{ name: "limit", in: "query", required: false, schema: { type: "integer", minimum: 1, maximum: 100, default: 20 } }],
      responses: { "200": { description: "OK", content: { "application/json": { schema: { type: "object", required: ["data", "daily_limit", "sent_last_24h", "remaining"], properties: { data: { type: "array", items: EMAIL }, daily_limit: { type: "integer" }, sent_last_24h: { type: "integer" }, remaining: { type: "integer" } } } } } } },
    },
  },
  agent: true,
  teach: "The workspace's recent emails, newest first, with each recipient's delivery, its daily limit, how many were sent in the last 24 hours and how many remain (GET /emails).",
  clients: [],
});

export const emails = { send, list };

export const EMAIL_OPERATIONS: AnyOperation[] = [send, list];

export const EMAILS_GROUP = operationGroup({
  host: "asteroids",
  prefix: "/emails",
  operations: EMAIL_OPERATIONS,
  exceptions: [],
});

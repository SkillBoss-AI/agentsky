// Routine settings and archive: one operation per route, so the MCP tools and the reference follow from this table.
import { z } from "zod";
import { noInput, operation, type AnyOperation } from "./define";

const id = (what: string) => z.string().trim().min(1).max(200).describe(what);
const seg = encodeURIComponent;

const archive = operation({
  id: "routine.archive",
  host: "asteroids",
  http: { method: "POST", path: "/routines/{id}/archive", body: "ignored" },
  scope: "write",
  effect: "change",
  input: noInput,
  surfaces: { mcp: { name: "archive_routine", title: "Archive a routine", input: { routine_id: id("Routine id from list_routines") }, args: { routine_id: "id" }, noBody: true, noWorkspace: true }, openapi: {"summary": "Archive — terminal; the schedule stops and the routine becomes immutable [write]", "params": {"id": "The routine id (rtn_…)"}, "responses": {"200": {"description": "OK", "content": {"application/json": {"schema": {"type": "object", "required": ["routine"], "properties": {"routine": {"$ref": "#/components/schemas/Routine"}}}}}}}} },
  agent: true,
  teach: "Archive a routine (POST /routines/{id}/archive): its schedule stops, nothing fires it again, and it stays listed as deleted. Idempotent.",
  clients: ["web", "mac"],
});

const inboundUrlRead = operation({
  id: "routine.inbound_url.read",
  host: "asteroids",
  http: { method: "GET", path: "/routines/{id}/inbound-url" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { mcp: { name: "get_routine_inbound_url", title: "Read a routine's inbound URL", input: { routine_id: id("Routine id from list_routines") }, args: { routine_id: "id" }, noWorkspace: true }, openapi: {"summary": "Whether the routine has an inbound URL [read]", "description": "`inbound_url` is null when there is none. The URL itself is never returned here, only the start of its secret.", "params": {"id": "The routine id (rtn_…)"}, "responses": {"200": {"description": "OK", "content": {"application/json": {"schema": {"type": "object", "properties": {"inbound_url": {"oneOf": [{"type": "object", "properties": {"routine_id": {"type": "string"}, "prefix": {"type": "string", "description": "The start of the secret in the URL"}, "created_at": {"type": "string", "format": "date-time"}, "last_used_at": {"type": ["string", "null"], "format": "date-time"}}, "required": ["routine_id", "prefix", "created_at", "last_used_at"]}, {"type": "null"}]}}, "required": ["inbound_url"]}}}}}} },
  agent: true,
  teach: "Whether a routine has an inbound URL (GET /routines/{id}/inbound-url): only the start of its secret, never the URL.",
  clients: ["web", "mac"],
});

const inboundUrlCreate = operation({
  id: "routine.inbound_url.create",
  host: "asteroids",
  http: { method: "POST", path: "/routines/{id}/inbound-url", body: "ignored" },
  scope: "write",
  effect: "create",
  input: noInput,
  surfaces: { mcp: { name: "create_routine_inbound_url", title: "Make a routine's inbound URL", input: { routine_id: id("Routine id from list_routines") }, args: { routine_id: "id" }, noBody: true, idempotent: false, noWorkspace: true }, openapi: {"summary": "Make the routine's inbound URL [write]", "description": "Returns a URL that starts a run of this routine when posted to, with no API token: for a service that can only call a URL. It replaces any earlier one, which stops working at once. The URL carries its own secret and is returned only in this response.", "params": {"id": "The routine id (rtn_…)"}, "responses": {"201": {"description": "Created", "content": {"application/json": {"schema": {"type": "object", "properties": {"inbound_url": {"type": "object", "properties": {"routine_id": {"type": "string"}, "prefix": {"type": "string", "description": "The start of the secret in the URL"}, "created_at": {"type": "string", "format": "date-time"}, "last_used_at": {"type": ["string", "null"], "format": "date-time"}, "url": {"type": "string"}}, "required": ["routine_id", "prefix", "created_at", "last_used_at", "url"]}}, "required": ["inbound_url"]}}}}}} },
  agent: true,
  teach: "Make a URL that starts a run of this routine when posted to, with no API token (POST /routines/{id}/inbound-url). It replaces any earlier one, which stops working, and is returned only here: give it to the person, never paste it in a chat.",
  clients: ["web", "mac"],
});

const inboundUrlRemove = operation({
  id: "routine.inbound_url.remove",
  host: "asteroids",
  http: { method: "DELETE", path: "/routines/{id}/inbound-url", body: "ignored" },
  scope: "write",
  effect: "destructive",
  input: noInput,
  surfaces: { mcp: { name: "remove_routine_inbound_url", title: "Remove a routine's inbound URL", input: { routine_id: id("Routine id from list_routines") }, args: { routine_id: "id" }, noWorkspace: true }, openapi: {"summary": "Remove the routine's inbound URL [write]", "params": {"id": "The routine id (rtn_…)"}, "responses": {"200": {"description": "OK", "content": {"application/json": {"schema": {"type": "object", "properties": {"removed": {"type": "boolean"}}, "required": ["removed"]}}}}}} },
  agent: true,
  teach: "Remove a routine's inbound URL (DELETE /routines/{id}/inbound-url); posting to it stops working.",
  clients: ["web", "mac"],
});

const resultEmailRead = operation({
  id: "routine.result_email.read",
  host: "asteroids",
  http: { method: "GET", path: "/routines/{id}/result-email" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { mcp: { name: "get_routine_result_email", title: "Read whether a routine emails its result", input: { routine_id: id("Routine id from list_routines") }, args: { routine_id: "id" }, noWorkspace: true }, openapi: {"summary": "Whether the routine emails its result [read]", "params": {"id": "The routine id (rtn_…)"}, "responses": {"200": {"description": "OK", "content": {"application/json": {"schema": {"type": "object", "properties": {"result_email": {"type": "object", "properties": {"enabled": {"type": "boolean"}}, "required": ["enabled"]}}, "required": ["result_email"]}}}}}} },
  agent: true,
  teach: "Whether a routine emails its creator each run's result (GET /routines/{id}/result-email).",
  clients: ["web", "mac"],
});

const resultEmailOn = operation({
  id: "routine.result_email.on",
  host: "asteroids",
  http: { method: "PUT", path: "/routines/{id}/result-email", body: "ignored" },
  scope: "write",
  effect: "change",
  input: noInput,
  surfaces: { mcp: { name: "set_routine_result_email", title: "Turn a routine's result email on or off", input: { routine_id: id("Routine id from list_routines"), enabled: z.boolean() }, noWorkspace: true, request: (a) => ({ method: a.enabled ? "PUT" : "DELETE", path: `/routines/${seg(String(a.routine_id))}/result-email` }) }, openapi: {"summary": "Email the routine's creator the result of each run [write]", "description": "When a run finishes, its creator gets one email with the last thing the agent said and a link to the run. It is sent whatever the person chose for finished-task emails, and every email carries a link that turns this routine's emails off. Only a routine whose target is `new_session` can have it (400 otherwise); an archived routine answers 409.", "params": {"id": "The routine id (rtn_…)"}, "responses": {"200": {"description": "OK", "content": {"application/json": {"schema": {"type": "object", "properties": {"result_email": {"type": "object", "properties": {"enabled": {"type": "boolean"}}, "required": ["enabled"]}}, "required": ["result_email"]}}}}}} },
  agent: true,
  teach: "enabled true emails the routine's creator the result of each run; false stops it (PUT or DELETE /routines/{id}/result-email).",
  clients: ["web", "mac"],
});

const resultEmailOff = operation({
  id: "routine.result_email.off",
  host: "asteroids",
  http: { method: "DELETE", path: "/routines/{id}/result-email", body: "ignored" },
  scope: "write",
  effect: "change",
  input: noInput,
  surfaces: { openapi: {"summary": "Stop emailing the routine's result [write]", "params": {"id": "The routine id (rtn_…)"}, "responses": {"200": {"description": "OK", "content": {"application/json": {"schema": {"type": "object", "properties": {"result_email": {"type": "object", "properties": {"enabled": {"type": "boolean"}}, "required": ["enabled"]}}, "required": ["result_email"]}}}}}} },
  agent: true,
  teach: "Stop emailing a routine's result (DELETE /routines/{id}/result-email).",
  clients: ["web", "mac"],
});

const precheckRead = operation({
  id: "routine.precheck.read",
  host: "asteroids",
  http: { method: "GET", path: "/routines/{id}/precheck" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { mcp: { name: "get_routine_precheck", title: "Read a routine's precheck", input: { routine_id: id("Routine id from list_routines") }, args: { routine_id: "id" }, noWorkspace: true }, openapi: {"summary": "The routine's precheck [read]", "description": "`precheck` is null when there is none. It carries what the last check before a scheduled fire found.", "params": {"id": "The routine id (rtn_…)"}, "responses": {"200": {"description": "OK", "content": {"application/json": {"schema": {"type": "object", "properties": {"precheck": {"oneOf": [{"type": "object", "properties": {"routine_id": {"type": "string"}, "url": {"type": "string"}, "created_at": {"type": "string"}, "last_checked_at": {"type": ["string", "null"], "description": "When the URL was last checked before a scheduled fire"}, "last_result": {"type": ["string", "null"], "enum": ["changed", "unchanged", "failed", null], "description": "changed: the fire ran. unchanged: the fire was skipped. failed: the check could not be completed and the fire ran anyway."}, "last_error": {"type": ["object", "null"], "description": "{type, message} when last_result is failed. Types: address_not_allowed · dns_failed · redirect · http_status · too_large · timeout · network."}}, "required": ["routine_id", "url", "created_at", "last_checked_at", "last_result", "last_error"]}, {"type": "null"}]}}, "required": ["precheck"]}}}}}} },
  agent: true,
  teach: "A routine's precheck and what the last check found (GET /routines/{id}/precheck).",
  clients: ["web", "mac"],
});

const precheckSet = operation({
  id: "routine.precheck.set",
  host: "asteroids",
  http: { method: "PUT", path: "/routines/{id}/precheck" },
  scope: "write",
  effect: "change",
  input: z.unknown(),
  surfaces: { mcp: { name: "set_routine_precheck", title: "Run a routine only when a page changed", input: { routine_id: id("Routine id from list_routines"), url: z.string().url().max(2000).describe("An https URL; scheduled fires run only when its content changed") }, args: { routine_id: "id" }, noWorkspace: true }, openapi: {"summary": "Run scheduled fires only when a URL's content changed [write]", "description": "Before each scheduled fire the platform GETs `url` and compares its content with the content at the last scheduled fire that ran. The same content skips the fire: it is recorded as a run with error.type `precheck_unchanged` and no session, and nothing is charged. New content, and the first check, run the fire. A check that cannot be completed (a redirect, a status outside 2xx, more than 256 KiB, more than 5 seconds, a host that is not on the public internet) never skips: the fire runs and the reason is kept in `last_error`. Manual runs, API runs and inbound-URL runs never consult it. The URL must be https on the default port, with no user name or password, and must not point at a private, loopback or link-local address (400 otherwise); it is fetched with no credentials. Setting a URL forgets what the earlier check remembered. An archived routine answers 409.", "params": {"id": "The routine id (rtn_…)"}, "body": {"type": "object", "properties": {"url": {"type": "string"}}, "required": ["url"]}, "responses": {"200": {"description": "OK", "content": {"application/json": {"schema": {"type": "object", "properties": {"precheck": {"type": "object", "properties": {"routine_id": {"type": "string"}, "url": {"type": "string"}, "created_at": {"type": "string"}, "last_checked_at": {"type": ["string", "null"], "description": "When the URL was last checked before a scheduled fire"}, "last_result": {"type": ["string", "null"], "enum": ["changed", "unchanged", "failed", null], "description": "changed: the fire ran. unchanged: the fire was skipped. failed: the check could not be completed and the fire ran anyway."}, "last_error": {"type": ["object", "null"], "description": "{type, message} when last_result is failed. Types: address_not_allowed · dns_failed · redirect · http_status · too_large · timeout · network."}}, "required": ["routine_id", "url", "created_at", "last_checked_at", "last_result", "last_error"]}}, "required": ["precheck"]}}}}}} },
  agent: true,
  teach: "Run a routine's scheduled fires only when the content at an https URL changed (PUT /routines/{id}/precheck).",
  clients: ["web", "mac"],
});

const precheckRemove = operation({
  id: "routine.precheck.remove",
  host: "asteroids",
  http: { method: "DELETE", path: "/routines/{id}/precheck", body: "ignored" },
  scope: "write",
  effect: "change",
  input: noInput,
  surfaces: { mcp: { name: "remove_routine_precheck", title: "Remove a routine's precheck", input: { routine_id: id("Routine id from list_routines") }, args: { routine_id: "id" }, noWorkspace: true }, openapi: {"summary": "Remove the routine's precheck [write]", "params": {"id": "The routine id (rtn_…)"}, "responses": {"200": {"description": "OK", "content": {"application/json": {"schema": {"type": "object", "properties": {"removed": {"type": "boolean"}}, "required": ["removed"]}}}}}} },
  agent: true,
  teach: "Remove a routine's precheck: every scheduled fire runs again (DELETE /routines/{id}/precheck).",
  clients: ["web", "mac"],
});

const chatTriggerRead = operation({
  id: "routine.chat_trigger.read",
  host: "asteroids",
  http: { method: "GET", path: "/routines/{id}/channel-trigger" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { mcp: { name: "get_routine_chat_trigger", title: "Read a routine's chat trigger", input: { routine_id: id("Routine id from list_routines") }, args: { routine_id: "id" }, noWorkspace: true }, openapi: {"summary": "The routine's chat trigger [read]", "description": "`channel_trigger` is null when there is none. `available` says whether messages of this workspace's connected chats are offered to routines in this deployment; where it is false a trigger can be stored and will never match.", "params": {"id": "The routine id (rtn_…)"}, "responses": {"200": {"description": "OK", "content": {"application/json": {"schema": {"type": "object", "properties": {"channel_trigger": {"oneOf": [{"type": "object", "properties": {"routine_id": {"type": "string"}, "connection_id": {"type": "string"}, "thread_id": {"type": ["string", "null"], "description": "The one conversation whose messages start a run; null for every conversation on the connection"}, "text_prefix": {"type": ["string", "null"], "description": "What a message has to start with to start a run; null for every message"}, "created_at": {"type": "string"}, "last_matched_at": {"type": ["string", "null"]}}, "required": ["routine_id", "connection_id", "thread_id", "text_prefix", "created_at", "last_matched_at"]}, {"type": "null"}]}, "available": {"type": "boolean"}}, "required": ["channel_trigger", "available"]}}}}}} },
  agent: true,
  teach: "A routine's chat trigger and whether chat triggers are available here (GET /routines/{id}/channel-trigger).",
  clients: ["web", "mac"],
});

const chatTriggerSet = operation({
  id: "routine.chat_trigger.set",
  host: "asteroids",
  http: { method: "PUT", path: "/routines/{id}/channel-trigger" },
  scope: "write",
  effect: "change",
  input: z.unknown(),
  surfaces: { mcp: { name: "set_routine_chat_trigger", title: "Start a routine from a chat message", input: { routine_id: id("Routine id from list_routines"), connection_id: id("The chat connection, from list_channel_connections"), thread_id: z.string().min(1).max(512).optional().describe("Only this conversation; default every conversation on the connection"), text_prefix: z.string().min(1).max(200).optional().describe("Only messages starting with this; the rest is the run's input") }, args: { routine_id: "id" }, noWorkspace: true }, openapi: {"summary": "Start the routine from a message in a connected chat [write]", "description": "A message starts a run when it is on the connection, in `thread_id` when one is given, and starts with `text_prefix` when one is given (leading mentions of the bot and letter case are ignored). Only messages from the person the routine belongs to start a run: the person who connected the chat, or a chat identity they linked to the same account. Anyone else's message is routed as if there were no trigger. The text after the prefix is added to the run's first message under the label \"Input for this run:\". The run is a task of the routine's creator (trigger_context {type:\"channel\", connection_id, thread_id}), and when its turn ends its last message is posted, once, in the conversation the message came from, with a link to the run. A message that started a run is sent nowhere else. One message starts at most one run; when several routines match, the one naming a thread and then the longest prefix wins. A paused or archived routine starts nothing, and more than 30 runs of one routine in a minute are dropped. Only the routine's creator can set the trigger (403 otherwise), on a connected chat of their own in this workspace (404 otherwise). `thread_id` must be a conversation on that connection and `text_prefix` 1 to 200 characters (400 otherwise). Setting a trigger replaces the earlier one. An archived routine answers 409.", "params": {"id": "The routine id (rtn_…)"}, "body": {"type": "object", "properties": {"connection_id": {"type": "string"}, "thread_id": {"type": "string"}, "text_prefix": {"type": "string"}}, "required": ["connection_id"]}, "responses": {"200": {"description": "OK", "content": {"application/json": {"schema": {"type": "object", "properties": {"channel_trigger": {"type": "object", "properties": {"routine_id": {"type": "string"}, "connection_id": {"type": "string"}, "thread_id": {"type": ["string", "null"], "description": "The one conversation whose messages start a run; null for every conversation on the connection"}, "text_prefix": {"type": ["string", "null"], "description": "What a message has to start with to start a run; null for every message"}, "created_at": {"type": "string"}, "last_matched_at": {"type": ["string", "null"]}}, "required": ["routine_id", "connection_id", "thread_id", "text_prefix", "created_at", "last_matched_at"]}}, "required": ["channel_trigger"]}}}}}} },
  agent: true,
  teach: "Start a routine from the owner's own message in a connected chat (PUT /routines/{id}/channel-trigger): on connection_id, in thread_id when given, starting with text_prefix when given.",
  clients: ["web", "mac"],
});

const chatTriggerRemove = operation({
  id: "routine.chat_trigger.remove",
  host: "asteroids",
  http: { method: "DELETE", path: "/routines/{id}/channel-trigger", body: "ignored" },
  scope: "write",
  effect: "change",
  input: noInput,
  surfaces: { mcp: { name: "remove_routine_chat_trigger", title: "Remove a routine's chat trigger", input: { routine_id: id("Routine id from list_routines") }, args: { routine_id: "id" }, noWorkspace: true }, openapi: {"summary": "Remove the routine's chat trigger [write]", "params": {"id": "The routine id (rtn_…)"}, "responses": {"200": {"description": "OK", "content": {"application/json": {"schema": {"type": "object", "properties": {"removed": {"type": "boolean"}}, "required": ["removed"]}}}}}} },
  agent: true,
  teach: "Remove a routine's chat trigger (DELETE /routines/{id}/channel-trigger).",
  clients: ["web", "mac"],
});

const resultChatRead = operation({
  id: "routine.result_chat.read",
  host: "asteroids",
  http: { method: "GET", path: "/routines/{id}/deliver-to" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { mcp: { name: "get_routine_result_chat", title: "Read where a routine posts its answers", input: { routine_id: id("Routine id from list_routines") }, args: { routine_id: "id" }, noWorkspace: true }, openapi: {"summary": "Where the routine's runs post their answer [read]", "description": "`deliver_to` is the chat the owner chose, or null. `effective_deliver_to` is where results go in effect: the chosen chat, else the conversation the routine runs in or was made in, else the owner notification alone.", "params": {"id": "The routine id (rtn_…)"}, "responses": {"200": {"description": "OK", "content": {"application/json": {"schema": {"type": "object", "properties": {"deliver_to": {"oneOf": [{"type": "object", "properties": {"routine_id": {"type": "string"}, "type": {"type": "string", "enum": ["channel_thread"]}, "connection_id": {"type": "string"}, "thread_id": {"type": "string"}, "created_at": {"type": "string"}}, "required": ["routine_id", "type", "connection_id", "thread_id", "created_at"]}, {"type": "null"}]}, "effective_deliver_to": {"type": "object", "description": "Where each run's result goes in effect. channel_thread: the chosen chat. session: a conversation — the one the routine runs in (source target) or the one it was made in (source origin, from metadata created_in_session or proposed_by_session). notification: no conversation. The owner is notified in every case.", "properties": {"type": {"type": "string", "enum": ["channel_thread", "session", "notification"]}, "connection_id": {"type": "string"}, "thread_id": {"type": "string"}, "session_id": {"type": "string"}, "source": {"type": "string", "enum": ["target", "origin"]}, "notify_owner": {"type": "boolean", "enum": [true]}}, "required": ["type", "notify_owner"]}}, "required": ["deliver_to", "effective_deliver_to"]}}}}}} },
  agent: true,
  teach: "Where a routine's runs post their answer: the chosen chat, and where results go in effect (GET /routines/{id}/deliver-to).",
  clients: ["web", "mac"],
});

const resultChatSet = operation({
  id: "routine.result_chat.set",
  host: "asteroids",
  http: { method: "PUT", path: "/routines/{id}/deliver-to" },
  scope: "write",
  effect: "change",
  input: z.unknown(),
  surfaces: { mcp: { name: "set_routine_result_chat", title: "Post a routine's answers to a chat", input: { routine_id: id("Routine id from list_routines"), connection_id: id("The chat connection, from list_channel_connections"), thread_id: z.string().min(1).max(512).optional().describe("The conversation; default the chat itself") }, args: { routine_id: "id" }, defaults: { type: "channel_thread" }, noWorkspace: true }, openapi: {"summary": "Post each run's answer to a conversation in a connected chat [write]", "description": "When a turn of a run's session ends and the run is not waiting on its owner, the last thing the agent said is posted in the conversation with a link to the run, once per run: at most 3,000 characters, or, where the routines chat experience is on, the whole answer up to the chat's limit (12,000 characters; WhatsApp 4,000, iMessage 3,000), split into messages by the chat app, with a line and the link for anything longer. `thread_id` defaults to the chat itself; a direct message is a connected chat like any other. A run a chat message started answers where that message was instead. On a person's routine only its creator can set this (403 otherwise); on a workspace-owned routine any member who may change it can. Either way the chat must be a connected chat of the caller's own in this workspace (404 otherwise), and answers are posted as that chat's owner. An answer the chat refuses for good (the conversation is gone, or WhatsApp's 24-hour window is closed and nothing was kept) is not retried, and that person gets a notice with the reason and the run's link. An archived routine answers 409.", "params": {"id": "The routine id (rtn_…)"}, "body": {"type": "object", "properties": {"type": {"type": "string", "enum": ["channel_thread"]}, "connection_id": {"type": "string"}, "thread_id": {"type": "string"}}, "required": ["type", "connection_id"]}, "responses": {"200": {"description": "OK", "content": {"application/json": {"schema": {"type": "object", "properties": {"deliver_to": {"type": "object", "properties": {"routine_id": {"type": "string"}, "type": {"type": "string", "enum": ["channel_thread"]}, "connection_id": {"type": "string"}, "thread_id": {"type": "string"}, "created_at": {"type": "string"}}, "required": ["routine_id", "type", "connection_id", "thread_id", "created_at"]}}, "required": ["deliver_to"]}}}}}} },
  agent: true,
  teach: "Post each run's answer to a conversation in a connected chat (PUT /routines/{id}/deliver-to): connection_id, and thread_id for one conversation.",
  clients: ["web", "mac"],
});

const resultChatRemove = operation({
  id: "routine.result_chat.remove",
  host: "asteroids",
  http: { method: "DELETE", path: "/routines/{id}/deliver-to", body: "ignored" },
  scope: "write",
  effect: "change",
  input: noInput,
  surfaces: { mcp: { name: "remove_routine_result_chat", title: "Stop posting a routine's answers to a chat", input: { routine_id: id("Routine id from list_routines") }, args: { routine_id: "id" }, noWorkspace: true }, openapi: {"summary": "Stop posting the routine's answers to a conversation [write]", "params": {"id": "The routine id (rtn_…)"}, "responses": {"200": {"description": "OK", "content": {"application/json": {"schema": {"type": "object", "properties": {"removed": {"type": "boolean"}}, "required": ["removed"]}}}}}} },
  agent: true,
  teach: "Stop posting a routine's answers to a conversation (DELETE /routines/{id}/deliver-to).",
  clients: ["web", "mac"],
});

export const routineSettings = { archive, inboundUrlRead, inboundUrlCreate, inboundUrlRemove, resultEmailRead, resultEmailOn, resultEmailOff, precheckRead, precheckSet, precheckRemove, chatTriggerRead, chatTriggerSet, chatTriggerRemove, resultChatRead, resultChatSet, resultChatRemove };

export const ROUTINE_SETTING_OPERATIONS: AnyOperation[] = [archive, inboundUrlRead, inboundUrlCreate, inboundUrlRemove, resultEmailRead, resultEmailOn, resultEmailOff, precheckRead, precheckSet, precheckRemove, chatTriggerRead, chatTriggerSet, chatTriggerRemove, resultChatRead, resultChatSet, resultChatRemove];

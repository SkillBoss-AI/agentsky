// Sessions. Most routes here read the session first and check the body after, so their input is `z.unknown()` in
// the table and the route parses it where it always did: an unknown session answers 404 before a bad body answers 400.
import { z } from "zod";
import { noInput, operation, operationGroup, type AnyOperation, type ToolRequest } from "./define";
import { jsonResponse } from "./wording";
import { REASONING_EFFORT_VALUES } from "../reasoning-efforts";
import { SHOW_KINDS, SHOW_KIND_WORDS } from "../session-show";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Args = Record<string, any>;
const id = (what: string) => z.string().trim().min(1).max(200).describe(what);
const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
/** The reference's bare error for the browser routes; the document fills in its body. */
const BROWSER_ERROR = { description: "Error — { error: { code, message } }" };
/** The error of the goal, resource and hand-off entries, as they state it; the document adds the request id. */
const STATED_ERROR = { description: "Error — { error: { code, message } }", content: { "application/json": { schema: { type: "object", properties: { error: { type: "object", properties: { code: { type: "string" }, message: { type: "string" } } } } } } } };

const accessRead = operation({
  id: "session.access.read",
  host: "asteroids",
  http: { method: "GET", path: "/sessions/{id}/access" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { openapi: { summary: "Who may use the session, and what you are to it [read]", description: "Members of the session's workspace may read and prompt a workspace session; a private session is the owner's alone. People whose verified email is listed may read its message history from any workspace. Viewer emails are returned to the owner only.", params: { id: "The session id" }, responses: { "200": jsonResponse("OK", ref("SessionAccess")) } } },
  agent: true,
  teach: "Who may use the session and what you are to it (GET /sessions/{id}/access).",
  clients: ["web", "mac"],
});

const accessSet = operation({
  id: "session.access.set", tier: "trust",
  host: "asteroids",
  http: { method: "PATCH", path: "/sessions/{id}/access", bareIssue: true },
  scope: "write",
  effect: "change",
  input: z.object({
    visibility: z.enum(["workspace", "private"]).optional(),
    browser_visible: z.boolean().optional(),
    add_viewers: z.array(z.string().max(320)).max(100).optional(),
    remove_viewers: z.array(z.string().max(320)).max(100).optional(),
    logins_shared: z.object({ enabled: z.boolean(), sites: z.array(z.string().max(253)).max(200).optional() }).strict().optional(),
  }).strict(),
  surfaces: { mcp: { name: "set_session_access", title: "Change who can see a session", input: { session_id: id("Session id"), visibility: z.enum(["workspace", "private"]).optional(), add_viewers: z.array(z.string().trim().min(1).max(320)).max(100).optional(), remove_viewers: z.array(z.string().trim().min(1).max(320)).max(100).optional(), logins_shared: z.object({ enabled: z.boolean(), sites: z.array(z.string().trim().min(1).max(253)).max(200).optional() }).optional().describe("enabled true shares the owner's logins with this session, sites limits it; enabled false stops and restarts its computer so none remain") }, args: { session_id: "id" }, noWorkspace: true }, sky: "session access", openapi: { summary: "Make the session private or workspace-visible, edit its viewers, and share the owner's logins with it [write, owner]", description: "Each address newly added to `add_viewers` is told once per session, by the `shared` notification (email, and push for someone with an account). A failed email never fails the change: that viewer answers `notification: \"not_sent\"`, and the owner sends them the link. One person's shares email at most 50 new addresses a day. `logins_shared` lets everyone who may send turns here act with the owner's saved browser logins: the same browser and computer stay across their turns, Google logins never go, and nothing is saved back. Only the owner may set it, themselves or with their own key: 403 `owner_required` for anyone else, a workspace key or an agent's task pass. 409 `invalid_scope` while the session starts signed out, uses someone else's browser, runs on a Mac or has a link that can send messages. Turning it on restarts a computer that holds the owner's whole browser; narrowing or turning it off restarts one that holds the grant, at once, even during a turn, so nothing of it remains. 503 `unavailable` means that restart has not happened yet: send the same change again.", params: { id: "The session id" }, body: { type: "object", properties: { visibility: { type: "string", enum: ["workspace", "private"] }, add_viewers: { type: "array", items: { type: "string" }, maxItems: 100 }, browser_visible: { type: "boolean", default: false, description: "Explicitly grant current browser pixels to add_viewers. Does not grant input, runtime start, or credentials. Omission never expands existing grants." }, remove_viewers: { type: "array", items: { type: "string" }, maxItems: 100 }, logins_shared: { type: "object", required: ["enabled"], additionalProperties: false, properties: { enabled: { type: "boolean" }, sites: { type: "array", items: { type: "string" }, maxItems: 200, minItems: 1, description: "Limit it to these domains. Omitted: every site except Google, including new sign-ins" } } } } }, responses: { "200": jsonResponse("OK", ref("SessionAccess")) } } },
  agent: true,
  teach: "Make a session private or visible to its workspace, add or remove viewers by email, and turn logins_shared on or off (PATCH /sessions/{id}/access). The session's owner only. Each newly added viewer is told once. logins_shared lets everyone who may send turns here act with the owner's saved browser logins, every site except Google or only the sites listed. A chat in a team workspace has it on by default; turn it off, or limit its sites, only when the owner asks. A key that belongs to a workspace or an agent's task pass is refused.",
  clients: ["web", "mac"],
});

const people = operation({
  id: "session.people",
  host: "asteroids",
  http: { method: "GET", path: "/sessions/{id}/people" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { mcp: { name: "list_session_people", title: "List a session's people", input: { session_id: id("Session id (sess_…)") }, args: { session_id: "id" }, noWorkspace: true }, sky: "session people", openapi: { summary: "Everyone who may send the session turns [read]", description: "The owner, the members of its workspace when the session is visible to the workspace, and people listed with the right to prompt. These are the people a turn can name with @ and the session can be assigned to. Requires the right to prompt the session.", params: { id: "The session id" }, responses: { "200": jsonResponse("OK", { type: "object", required: ["people"], properties: { people: { type: "array", items: ref("SessionPerson") } } }) } } },
  agent: true,
  teach: "Everyone who may send a session turns: its owner, its workspace's members when the workspace can see it, and people it was shared with to message (GET /sessions/{id}/people). These are the people a turn can name with @ (their name, or their email's local part) and the people it can be assigned to.",
  clients: ["web", "mac"],
});

const presence = operation({
  id: "session.presence.read",
  host: "asteroids",
  http: { method: "GET", path: "/sessions/{id}/presence" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { mcp: { name: "read_session_presence", title: "See who has a session open", input: { session_id: id("Session id (sess_…)") }, args: { session_id: "id" }, noWorkspace: true }, openapi: { summary: "People who have the session open right now [read]", description: "Everyone whose open view refreshed its presence within the last 30 seconds, most recent first. Requires the right to prompt the session.", params: { id: "The session id" }, responses: { "200": jsonResponse("OK", { type: "object", required: ["people"], properties: { people: { type: "array", items: { allOf: [ref("SessionPerson"), { type: "object", properties: { last_seen_at: { type: "string", format: "date-time" } } }] } } } }) } } },
  agent: true,
  teach: "The people who have a session open right now, seen in the last 30 seconds, as the thread header shows them (GET /sessions/{id}/presence). Reading it does not mark you present.",
  clients: ["web", "mac"],
});

const present = operation({
  id: "session.presence.mark",
  host: "asteroids",
  http: { method: "POST", path: "/sessions/{id}/presence", body: "ignored" },
  scope: "read",
  effect: "change",
  input: noInput,
  surfaces: { openapi: { summary: "Say that you have the session open [read]", description: "Repeat about every 15 seconds while the session is on screen. Answers who else has it open. Requires the right to prompt the session.", params: { id: "The session id" }, responses: { "200": jsonResponse("OK", { type: "object", required: ["people"], properties: { people: { type: "array", items: ref("SessionPerson") } } }) } } },
  agent: true,
  teach: "Say that you have the session open; answers who else does (POST /sessions/{id}/presence).",
  clients: ["web", "mac"],
});

const assignee = operation({
  id: "session.assign.read",
  host: "asteroids",
  http: { method: "GET", path: "/sessions/{id}/assign" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { openapi: { summary: "Who the session is assigned to [read]", description: "Requires the right to prompt the session.", params: { id: "The session id" }, responses: { "200": jsonResponse("OK", { type: "object", required: ["assignee"], properties: { assignee: { oneOf: [ref("SessionAssignee"), { type: "null" }] } } }) } } },
  agent: true,
  teach: "Who the session is assigned to (GET /sessions/{id}/assign).",
  clients: ["web", "mac"],
});

const assign = operation({
  id: "session.assign.set",
  host: "asteroids",
  http: { method: "PUT", path: "/sessions/{id}/assign" },
  scope: "write",
  effect: "change",
  input: z.unknown(),
  surfaces: { mcp: { name: "assign_session", title: "Assign a session to a teammate", input: { session_id: id("Session id (sess_…)"), user_id: z.string().trim().min(1).max(64).nullable().describe("A user_id from list_session_people, or null to clear") }, args: { session_id: "id" }, noWorkspace: true }, sky: "session assign", openapi: { summary: "Assign the session to someone who may use it, or clear it with null [write]", description: "Replaces any earlier assignment. The assignee sees the session as waiting on them until they open it and is sent a notice, unless they assigned it to themselves. Requires the right to prompt the session. 400 invalid_request when user_id is not someone who may use it; 503 not_available before the platform supports assignments.", params: { id: "The session id" }, body: { type: "object", required: ["user_id"], properties: { user_id: { type: "string", nullable: true } } }, responses: { "200": jsonResponse("OK", { type: "object", required: ["assignee"], properties: { assignee: { oneOf: [ref("SessionAssignee"), { type: "null" }] } } }) } } },
  agent: true,
  teach: "Assign a session to one of its people, as the thread's \"Assign to…\" does on the web and the Mac (PUT /sessions/{id}/assign): they see it waiting on them and are notified. user_id comes from list_session_people; null clears the assignment. Anyone else is refused. Only do this when the person asked.",
  clients: ["web", "mac"],
});

const unassign = operation({
  id: "session.assign.clear",
  host: "asteroids",
  http: { method: "DELETE", path: "/sessions/{id}/assign" },
  scope: "write",
  effect: "change",
  input: noInput,
  surfaces: { openapi: { summary: "Clear the session's assignment [write]", params: { id: "The session id" }, responses: { "200": jsonResponse("OK", { type: "object", required: ["assignee"], properties: { assignee: { oneOf: [ref("SessionAssignee"), { type: "null" }] } } }) } } },
  agent: true,
  teach: "Clear the session's assignment (DELETE /sessions/{id}/assign).",
  clients: [],
});

const mentions = operation({
  id: "session.mentions",
  host: "asteroids",
  http: { method: "POST", path: "/sessions/{id}/mentions" },
  scope: "write",
  effect: "change",
  input: z.unknown(),
  surfaces: { openapi: { summary: "Record the people your turn named with @ [write]", description: "Send the text of a turn you sent. Each \"@Name\" — a person's name or their email's local part — of someone who may use the session is recorded, asks for that person's attention in their task list until they open the session, and queues them a notice. Naming yourself is ignored. Requires the right to prompt the session.", params: { id: "The session id" }, body: { type: "object", required: ["text"], properties: { text: { type: "string", minLength: 1, maxLength: 100000 } } }, responses: { "200": jsonResponse("OK", { type: "object", required: ["mentioned"], properties: { mentioned: { type: "array", items: ref("SessionPerson") } } }) } } },
  agent: true,
  teach: "Record the people your turn named with @ (POST /sessions/{id}/mentions).",
  clients: [],
});

const browser = operation({
  id: "session.browser.read",
  host: "asteroids",
  http: { method: "GET", path: "/sessions/{id}/browser" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { openapi: { summary: "Read the session browser and live snapshots [read]", description: "Uses the session's existing universe and token restrictions. Viewing reconnects without restarting execution. Expired browsers are finalized; final screenshots and action history remain readable.", params: { id: "The session id" }, responses: { "200": jsonResponse("Authorized browser state, or null when the session has no browser. Provider credentials, interactive viewer links and browser connection URLs are never returned.", { type: "object", required: ["browser"], properties: { browser: { oneOf: [ref("SessionBrowser"), { type: "null" }] } } }) } } },
  agent: true,
  teach: "The session's browser and its live snapshots (GET /sessions/{id}/browser).",
  clients: ["web", "mac"],
});

const browserPrepare = operation({
  id: "session.browser.prepare",
  host: "asteroids",
  http: { method: "POST", path: "/sessions/{id}/browser" },
  scope: "write",
  effect: "create",
  input: z.unknown(),
  surfaces: { openapi: { summary: "Prepare an isolated browser for a session [write]", description: "Prepare before sending the task's first turn. Requires an active session, positive credit balance and remaining session budget. An identical repeated request reuses the browser; a different configuration or an ended browser returns 409. The browser has a 15-minute lifetime, fixed viewport and bounded actions. Structured Google Flights verification checks visible route, dates, passengers, cabin and results; tasks without verification remain unverified. Browser usage is billed separately from model and runtime usage.", params: { id: "The session id" }, body: ref("BrowserTask"), responses: { "201": jsonResponse("Authorized browser state, or null when the session has no browser. Provider credentials, interactive viewer links and browser connection URLs are never returned.", { type: "object", required: ["browser"], properties: { browser: { oneOf: [ref("SessionBrowser"), { type: "null" }] } } }), "400": BROWSER_ERROR, "402": BROWSER_ERROR, "409": BROWSER_ERROR, "502": BROWSER_ERROR, "503": BROWSER_ERROR } } },
  agent: true,
  teach: "Prepare an isolated browser for a session before its first turn (POST /sessions/{id}/browser).",
  clients: ["web", "mac"],
});

const browserStop = operation({
  id: "session.browser.stop",
  host: "asteroids",
  http: { method: "DELETE", path: "/sessions/{id}/browser" },
  scope: "write",
  effect: "destructive",
  input: noInput,
  surfaces: { mcp: { name: "stop_session_browser", title: "Stop a session's browser", input: { session_id: id("Session id") }, args: { session_id: "id" }, noWorkspace: true }, openapi: { summary: "Stop the session browser and release its resources [write]", description: "Fences new browser actions before capturing the final page and releasing the browser. Repeated requests retry unfinished cleanup; a session without a browser returns null. This operation stops browser access; use POST /sessions/{id}/interrupt to also interrupt the agent's turn.", params: { id: "The session id" }, responses: { "200": jsonResponse("Authorized browser state, or null when the session has no browser. Provider credentials, interactive viewer links and browser connection URLs are never returned.", { type: "object", required: ["browser"], properties: { browser: { oneOf: [ref("SessionBrowser"), { type: "null" }] } } }) } } },
  agent: true,
  teach: "Stop the session's browser and release it, as the browser panel's Stop does (DELETE /sessions/{id}/browser); new browser actions are refused and the final page is kept. Repeating retries an unfinished cleanup. To also stop the agent's turn, interrupt_session.",
  clients: ["web", "mac"],
});

const browserCommand = operation({
  id: "session.browser.command",
  host: "asteroids",
  http: { method: "POST", path: "/sessions/{id}/browser/commands" },
  scope: "write",
  effect: "change",
  input: z.unknown(),
  surfaces: { mcp: { name: "run_browser_command", title: "Drive a session's browser", input: { session_id: id("Session id"), method: z.string().min(1).max(100).describe("A DevTools method the session browser allows, such as Page.navigate, Runtime.evaluate, Input.dispatchMouseEvent or Page.captureScreenshot"), params: z.record(z.string(), z.unknown()).optional().describe("The method's params; {} when omitted"), command_id: z.string().regex(/^[A-Za-z0-9_-]{8,100}$/).optional().describe("A stable id, so a retry never runs the command twice") }, args: { session_id: "id" } }, sky: "session browser command", openapi: { summary: "Send one DevTools command to the session's running browser [write]", description: "Drives the session's running sandbox browser through the same operation the agent in the session uses: one command on its page. The command is recorded before it is sent, so a command_id runs at most once. Requires the right to manage the session. 400 unsupported_browser_command, invalid_browser_url or browser_viewport_fixed; 409 browser_unavailable, browser_ended, browser_action_replayed, browser_action_ambiguous or browser_limit_reached.", params: { id: "The session id" }, body: { type: "object", required: ["method"], properties: { method: { type: "string", maxLength: 100 }, params: { type: "object", additionalProperties: true }, command_id: { type: "string", pattern: "^[A-Za-z0-9_-]{8,100}$" } } }, responses: { "200": jsonResponse("The command's result", { type: "object", required: ["command_id", "result"], properties: { command_id: { type: "string" }, result: { type: "object", additionalProperties: true } } }), "400": BROWSER_ERROR, "409": BROWSER_ERROR } } },
  agent: true,
  teach: "Send one DevTools command to a session's running browser and read its result (POST /sessions/{id}/browser/commands): navigate, evaluate, click or capture a screenshot. Needs the right to manage the session; a command_id makes a retry safe.",
  clients: [],
});

const browserTabs = operation({
  id: "session.browser.tabs",
  host: "asteroids",
  http: { method: "POST", path: "/sessions/{id}/browser-tabs" },
  scope: "write",
  effect: "change",
  input: z.unknown(),
  surfaces: { mcp: { name: "open_browser_tabs", title: "Open pages in a session's browser", input: { session_id: id("Session id"), urls: z.array(z.string().url().max(2048)).min(1).max(20).describe("http or https addresses to open") }, args: { session_id: "id" }, noWorkspace: true }, openapi: { summary: "Open pages in a session's browser [write]", description: "Opens `urls` (at most 20 http or https addresses) in the browser of a session you own, as tabs the agent finds there: at once when its pod holds your browser (`opened`), else at the session's next start or wake (`pending`), for up to an hour. A page already open is not opened again. Answers 404 where `BROWSER_TWO_WAY_SYNC` is off for the workspace, 403 for anyone but the session's owner, and 409 for a session that cannot use your browser, such as a shared or Fresh one.", params: { id: "The session id" }, body: { type: "object", required: ["urls"], properties: { urls: { type: "array", minItems: 1, maxItems: 20, items: { type: "string", format: "uri", maxLength: 2048 } } } }, responses: { "200": jsonResponse("How many pages opened now, and whether they wait for the session's next start.", { type: "object", required: ["opened", "pending"], properties: { opened: { type: "integer" }, pending: { type: "boolean" } } }), "400": BROWSER_ERROR, "403": BROWSER_ERROR, "404": BROWSER_ERROR, "409": BROWSER_ERROR } } },
  agent: true,
  teach: "Open pages in the browser of a session you own (POST /sessions/{id}/browser-tabs): at once when its pod holds your browser, else at its next start or wake. Pages already open stay as they are; nothing is read back. Only when the person asked to see these pages there. Where the workspace does not have browser sync this answers 404.",
  clients: ["mac"],
});

/** "an artifact by id, …, or the shared files": every kind `show` takes, from the one list. */
const SHOW_WORDS = (() => {
  const words = SHOW_KINDS.map((kind) => SHOW_KIND_WORDS[kind]);
  return `${words.slice(0, -1).join(", ")} or ${words.at(-1)}`;
})();

const show = operation({
  id: "session.show",
  host: "asteroids",
  http: { method: "POST", path: "/sessions/{id}/show" },
  scope: "write",
  effect: "change",
  input: z.unknown(),
  surfaces: {
    mcp: { name: "show_in_panel", title: "Show something in a chat's right panel", input: { session_id: id("Session id"), kind: z.enum(SHOW_KINDS), id: z.string().min(1).max(200).optional(), version: z.number().int().positive().optional(), url: z.string().max(400).optional(), request_id: z.string().optional() }, noWorkspace: true, strict: true,
      request: (a: Args): ToolRequest => ({ method: "POST", path: `/sessions/${encodeURIComponent(String(a.session_id))}/show`, body: { resource: { kind: a.kind, ...(a.id !== undefined ? { id: a.id } : {}), ...(a.version !== undefined ? { version: a.version } : {}), ...(a.url !== undefined ? { url: a.url } : {}) }, ...(a.request_id ? { request_id: a.request_id } : {}) } }) },
    sky: "session show-in-panel",
    openapi: { summary: "Show something in a session's right panel [write]", description: `Asks whoever is watching this session on the web or the Mac to show ${SHOW_WORDS}. It reaches viewers connected now and is never replayed. The answer is {shown: true, opens_on}: opens_on names the surfaces that have a panel for this kind. A viewer whose window is too narrow, or who is reading a different chat, is not interrupted, and the panel takes no focus. \`request_id\` makes a retry one request. 404 when the artifact is not in the session's workspace.`, params: { id: "The session id" },
      body: { type: "object", required: ["resource"], additionalProperties: false, properties: {
        resource: { type: "object", required: ["kind"], properties: {
          kind: { type: "string", enum: [...SHOW_KINDS] },
          id: { type: "string", description: "The artifact id, for artifact." },
          version: { type: "integer", description: "An artifact's version; default the latest." },
          url: { type: "string", description: "The GitHub pull request URL, for pull_request." },
        } },
        request_id: { type: "string", description: "8 to 128 letters, digits, dashes or underscores." },
      } },
      responses: { "200": jsonResponse("The request was recorded for whoever is watching. `opens_on` names the surfaces that have a panel for this kind.", { type: "object", required: ["shown", "opens_on"], properties: { shown: { type: "boolean", enum: [true] }, opens_on: { type: "array", items: { type: "string", enum: ["web", "mac"] } } } }), "400": BROWSER_ERROR, "404": BROWSER_ERROR } },
  },
  agent: true,
  teach: `Show a finished result to whoever is watching a session, in its right panel on the web or the Mac (POST /sessions/{id}/show, answered {shown, opens_on}: which surfaces have a panel for that kind): ${SHOW_WORDS}. Use it when seeing the work would help; ordinary activity should not open the panel.`,
  clients: [],
});

const handoffParameters = [
  { name: "id", in: "path", required: true, description: "The session id", schema: { type: "string" } },
  { name: "request_id", in: "query", required: false,
    description: "Select the exact browser hand-off request when multiple requests are open.",
    schema: { type: "string", minLength: 1, maxLength: 200 } },
];

const handoffRead = operation({
  id: "session.browser_handoff.read",
  host: "asteroids",
  http: { method: "GET", path: "/sessions/{id}/browser-handoff", query: { request_id: id("Browser hand-off request id").optional() } },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { openapi: { summary: "See the agent's browser during a hand-off [read]", description: "While a `browser_handoff` request in this session is open and addressed to the caller, answers the page of its exact execution binding. Supply `request_id` when several requests are open; an omitted ambiguous request returns 409. A closed request or revoked execution denies further control. 404 `no_handoff` when none is open, 403 when it is not addressed to the caller or access ended, 409 when the selected request or binding changed, 503 `browser_unavailable` when the browser cannot be reached. Answer the same request (`done` or `skip`) to hand the browser back.", parameters: handoffParameters, responses: { "200": jsonResponse("The agent's browser: `open: false` when none is running, else the page as a JPEG (base64) with its CSS width and height, address and title, and the browser's tabs with the one in front.", { type: "object", properties: { browser: { type: "object", properties: { open: { type: "boolean" }, url: { type: "string" }, title: { type: "string" }, width: { type: "integer" }, height: { type: "integer" }, jpeg: { type: "string", description: "Base64 JPEG of the visible page." }, tabs: { type: "array", items: { type: "object", properties: { id: { type: "string" }, url: { type: "string" }, title: { type: "string" } } } }, activeTab: { type: ["string", "null"] } } } } }), "403": BROWSER_ERROR, "404": BROWSER_ERROR, "409": BROWSER_ERROR, "503": BROWSER_ERROR } } },
  agent: true,
  teach: "The page the agent's browser is on, for the person a hand-off is addressed to (GET /sessions/{id}/browser-handoff).",
  clients: ["web", "mac"],
});

const handoffAct = operation({
  id: "session.browser_handoff.act",
  host: "asteroids",
  http: { method: "POST", path: "/sessions/{id}/browser-handoff", query: { request_id: id("Browser hand-off request id").optional() } },
  scope: "write",
  effect: "change",
  input: z.unknown(),
  surfaces: { openapi: { summary: "Act in the agent's browser during a hand-off [write]", description: "One action by the caller in the browser of the selected hand-off request, under the same conditions as reading it. Supply `request_id` to select the exact request; an ambiguous request or changed binding returns 409: `{type: \"click\", x, y}` (CSS pixels of the frame), `{type: \"text\", text}` (at most 2,000 characters, typed where the focus is), `{type: \"key\", key}` (Enter, Tab, Backspace, Escape, the arrows or Space), `{type: \"scroll\", x, y, deltaY}`, `{type: \"tab_select\", tab}` (bring that tab to the front, for the agent too), `{type: \"tab_open\", url?}` (an http(s) address, or a blank tab) or `{type: \"tab_close\", tab}` (the last tab stays open). Answers the page afterwards with the browser's tabs, the same list the agent sees.", parameters: handoffParameters, body: { type: "object", required: ["type"], properties: { type: { type: "string", enum: ["click", "text", "key", "scroll", "tab_select", "tab_open", "tab_close"] }, x: { type: "number" }, y: { type: "number" }, text: { type: "string" }, key: { type: "string", enum: ["Enter", "Tab", "Backspace", "Escape", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space"] }, deltaY: { type: "number" }, tab: { type: "string", description: "A tab id from the frame's tabs." }, url: { type: "string", description: "http(s) address for tab_open; omit for a blank tab." } } }, responses: { "200": jsonResponse("The agent's browser: `open: false` when none is running, else the page as a JPEG (base64) with its CSS width and height, address and title, and the browser's tabs with the one in front.", { type: "object", properties: { browser: { type: "object", properties: { open: { type: "boolean" }, url: { type: "string" }, title: { type: "string" }, width: { type: "integer" }, height: { type: "integer" }, jpeg: { type: "string", description: "Base64 JPEG of the visible page." }, tabs: { type: "array", items: { type: "object", properties: { id: { type: "string" }, url: { type: "string" }, title: { type: "string" } } } }, activeTab: { type: ["string", "null"] } } } } }), "400": BROWSER_ERROR, "403": BROWSER_ERROR, "404": BROWSER_ERROR, "409": BROWSER_ERROR, "503": BROWSER_ERROR } } },
  agent: true,
  teach: "One click, text, key or scroll, or a tab switched to, opened or closed, in the agent's browser, by the person the hand-off is for (POST /sessions/{id}/browser-handoff).",
  clients: ["web", "mac"],
});

const liveBrowser = operation({
  id: "session.live_browser.read",
  host: "asteroids",
  http: { method: "GET", path: "/sessions/{id}/live-browser", query: { observe: z.string().optional() } },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { openapi: { summary: "The session's shared live browser [read]", params: { id: "The session id" }, responses: { "200": jsonResponse("OK", { type: "object" }) } } },
  agent: false,
  teach: "The session's shared live browser; observe=1 watches without acting (GET /sessions/{id}/live-browser).",
  clients: ["web", "mac"],
});

const liveBrowserStart = operation({
  id: "session.live_browser.start",
  host: "asteroids",
  http: { method: "POST", path: "/sessions/{id}/live-browser", body: "ignored" },
  scope: "write",
  effect: "create",
  input: noInput,
  surfaces: { openapi: { summary: "Share the session's live browser [write]", params: { id: "The session id" }, responses: { "201": jsonResponse("Created", { type: "object" }) } } },
  agent: false,
  teach: "The owner shares the session's browser (POST /sessions/{id}/live-browser).",
  clients: ["web", "mac"],
});

const liveBrowserStop = operation({
  id: "session.live_browser.stop",
  host: "asteroids",
  http: { method: "DELETE", path: "/sessions/{id}/live-browser" },
  scope: "write",
  effect: "change",
  input: noInput,
  surfaces: { openapi: { summary: "Take the session's live browser back [write]", params: { id: "The session id" }, responses: { "200": jsonResponse("OK", { type: "object" }) } } },
  agent: false,
  teach: "The owner takes the browser back, ending every viewer (DELETE /sessions/{id}/live-browser).",
  clients: ["web", "mac"],
});

const liveBrowserControl = operation({
  id: "session.live_browser.control",
  host: "asteroids",
  http: { method: "POST", path: "/sessions/{id}/live-browser/control" },
  scope: "write",
  effect: "change",
  input: z.unknown(),
  surfaces: { openapi: { summary: "Change who controls the shared browser [write]", params: { id: "The session id" }, responses: { "200": jsonResponse("OK", { type: "object" }) } } },
  agent: false,
  teach: "One change to who controls the shared browser (POST /sessions/{id}/live-browser/control).",
  clients: ["web", "mac"],
});

const liveBrowserTicket = operation({
  id: "session.live_browser.ticket",
  host: "asteroids",
  http: { method: "POST", path: "/sessions/{id}/live-browser/ticket", body: "ignored" },
  scope: "write",
  effect: "create",
  input: noInput,
  surfaces: { openapi: { summary: "A short ticket to watch the shared browser [write]", params: { id: "The session id" }, responses: { "200": jsonResponse("OK", { type: "object" }) } } },
  agent: false,
  teach: "A 30-second ticket to watch the shared browser (POST /sessions/{id}/live-browser/ticket).",
  clients: ["web", "mac"],
});

const takeoverFinish = operation({
  id: "session.takeover.finish",
  host: "asteroids",
  http: { method: "POST", path: "/sessions/{id}/takeover-stream/finish" },
  scope: "write",
  effect: "change",
  input: z.unknown(),
  surfaces: { openapi: { summary: "Hand the live browser back [write]", params: { id: "The session id" }, responses: { "200": jsonResponse("OK", { type: "object" }) } } },
  agent: false,
  teach: "The person hands the live browser back, answering the open hand-off if asked (POST /sessions/{id}/takeover-stream/finish).",
  clients: ["web"],
  clientsNote: "The takeover panel of the web app's live browser; the Mac uses its own stream.",
});

const takeoverTicket = operation({
  id: "session.takeover.ticket",
  host: "asteroids",
  http: { method: "POST", path: "/sessions/{id}/takeover-stream/ticket", body: "ignored" },
  scope: "write",
  effect: "create",
  input: noInput,
  surfaces: { openapi: { summary: "A short ticket to the live browser stream [write]", params: { id: "The session id" }, responses: { "200": jsonResponse("OK", { type: "object" }) } } },
  agent: false,
  teach: "A 30-second ticket to open the session's live browser stream (POST /sessions/{id}/takeover-stream/ticket).",
  clients: ["web", "mac"],
});

const takeOverInput = z.object({ reason: z.string().max(300).optional() }).strict();
const TAKE_OVER_ANSWER = { type: "object", required: ["held", "asked", "request_id", "site"], properties: { held: { type: "boolean", description: "true when you now hold the agent's browser" }, asked: { type: "boolean", description: "true when the call asked the person instead (a caller acting for an agent)" }, request_id: { type: ["string", "null"], description: "the browser hand-off request raised for the person, when asked" }, site: { type: ["string", "null"] } } };

const browserTakeOver = operation({
  id: "session.browser.take_over",
  host: "asteroids",
  http: { method: "POST", path: "/sessions/{id}/browser/take-over", body: "optional" },
  scope: "write",
  effect: "change",
  input: takeOverInput,
  surfaces: { mcp: { name: "take_over_session_browser", title: "Take over a session's browser", input: { session_id: id("Session id"), reason: z.string().max(300).optional().describe("Why the person should take over, shown to them") }, args: { session_id: "id" }, noWorkspace: true }, sky: "session browser take-over", openapi: { summary: "Take over the agent's cloud browser [write]", description: "A person who may manage the session takes its cloud browser over: the agent's running turn is interrupted so it stops driving, and the browser opens live for them (POST /sessions/{id}/takeover-stream/ticket opens the stream). Repeating it while they hold it answers the same. A caller acting for an agent (an MCP call, a task pass, a workspace, team or app key) takes nothing over: the person is asked with an ordinary browser hand-off, and the answer has asked: true. 404 not_enabled where live takeover is off; 409 no_browser, takeover_open, unsecured_runtime or private_session_required; 503 takeover_unavailable while the browser is shared live.", params: { id: "The session id" }, body: { type: "object", properties: { reason: { type: "string", maxLength: 300 } } }, responses: { "200": jsonResponse("Who holds the browser now, or that the person was asked.", TAKE_OVER_ANSWER) } } },
  agent: true,
  teach: "Take over the session's cloud browser, as the browser panel's Take over does (POST /sessions/{id}/browser/take-over): the agent's turn is interrupted and the browser opens live for the person. Called for an agent, it asks the person instead and answers asked: true.",
  clients: ["web", "mac"],
});

const browserHandBack = operation({
  id: "session.browser.hand_back",
  host: "asteroids",
  http: { method: "POST", path: "/sessions/{id}/browser/hand-back", body: "ignored" },
  scope: "write",
  effect: "change",
  input: noInput,
  surfaces: { mcp: { name: "hand_back_session_browser", title: "Hand a session's browser back", input: { session_id: id("Session id") }, args: { session_id: "id" }, noWorkspace: true }, sky: "session browser hand-back", openapi: { summary: "Hand the agent's cloud browser back [write]", description: "The person who took the browser over hands it back: the live browser stops and the agent is told in the chat, in their name, which starts its next turn (`told`). Repeating it answers finished: false. 403 not_holder for anyone else, person_required for a task pass, a workspace identity or a team or app key.", params: { id: "The session id" }, responses: { "200": jsonResponse("Whether the browser was handed back now and the agent told.", { type: "object", required: ["finished", "told"], properties: { finished: { type: "boolean" }, told: { type: "boolean" } } }) } } },
  agent: true,
  teach: "Hand the session's cloud browser back to the agent after taking it over (POST /sessions/{id}/browser/hand-back); the agent is told in the chat and carries on. Only the person holding it may.",
  clients: ["web", "mac"],
});

const shareRead = operation({
  id: "session.share.read",
  host: "asteroids",
  http: { method: "GET", path: "/sessions/{id}/share" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { mcp: { name: "get_session_share", title: "Read a session's share link", input: { session_id: id("Session id") }, args: { session_id: "id" }, noWorkspace: true }, openapi: { summary: "The session's share link, or {\"token\": null} when sharing is off (owner only) [read]", params: { id: "The session id" }, responses: { "200": jsonResponse("OK", ref("SessionShareLink")) } } },
  agent: true,
  teach: "The session's share link, or token null when sharing is off, as the Share dialog shows it (GET /sessions/{id}/share); the session's owner only. share_session turns it on or off.",
  clients: [],
});

const shareSet = operation({
  id: "session.share.set",
  host: "asteroids",
  http: { method: "POST", path: "/sessions/{id}/share", body: "ignored" },
  scope: "write",
  effect: "change",
  input: noInput,
  surfaces: { mcp: { name: "rotate_session_share", title: "Replace a session's share link", input: { session_id: id("Session id") }, args: { session_id: "id" }, defaults: { rotate: true }, idempotent: false, noWorkspace: true }, sky: "session share", openapi: { summary: "Turn sharing on and get the share link — idempotent; {\"access\": \"view\"} asks for a view-only link; {\"rotate\": true} replaces it [write]", description: "A guest link (access prompt, the default) has a shareUrl that opens the session's guest page for anyone holding it, with no account; turns sent through it bill the session's owner. A view-only link (access view) is read only. Anyone holding its token reads the conversation's text at GET /links/{token}/events; browser_visible explicitly adds browser observation for signed-in holders. A session has one link; asking for the other access level replaces it with a new token, so the old URL dies. Rotating keeps the level and kills the old URL immediately; rotate cannot be combined with access.", params: { id: "The session id" }, body: { type: "object", properties: { rotate: { type: "boolean", default: false }, browser_visible: { type: "boolean", default: false, description: "Explicitly include the same live browser, observation only. Changing this scope rotates the token. Historical links and omitted fields do not gain browser access. Cannot combine with rotate." }, access: { type: "string", enum: ["prompt", "view"], default: "prompt" } } }, responses: { "200": jsonResponse("OK", ref("SessionShareLink")) } } },
  agent: true,
  teach: "Replace the session's share link with a new one at the same access level, as the Share dialog's Reset link does (POST /sessions/{id}/share with rotate); the old URL stops working at once. Only when the person asked.",
  clients: [],
});

const shareOff = operation({
  id: "session.share.off",
  host: "asteroids",
  http: { method: "DELETE", path: "/sessions/{id}/share" },
  scope: "write",
  effect: "change",
  input: noInput,
  surfaces: { openapi: { summary: "Turn sharing off — the link stops working immediately [write]", params: { id: "The session id" }, responses: { "200": jsonResponse("OK", ref("Ok")) } } },
  agent: true,
  teach: "Turn the session's share link off; it stops working at once (DELETE /sessions/{id}/share).",
  clients: [],
});

const files = operation({
  id: "session.workspace.files",
  host: "asteroids",
  http: { method: "GET", path: "/sessions/{id}/workspace/files", query: { path: z.string().optional(), hidden: z.string().optional() } },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { mcp: { name: "list_session_files", title: "List a session's working folder", input: { session_id: id("Session id"), path: z.string().max(1024).optional().describe("Directory; the workspace root when omitted"), hidden: z.boolean().optional() }, args: { session_id: "id" } }, openapi: { summary: "List a directory in the session's workspace [read]", description: "Returns up to 200 entries (name, type, size, mtime) for a directory under /data/workspace. Dotfiles are excluded by default; pass ?hidden=true to include them. Only regular files and directories are listed: symlinks, FIFOs, sockets and devices never are. Paths are confined to the workspace root; '..' and absolute paths outside the root return 400 invalid_path. A parked or suspended pod returns 409 session_parked — send a message to wake it.", parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" }, description: "The session id" }, { name: "path", in: "query", schema: { type: "string" }, description: "Relative or absolute path under workspace root; defaults to root" }, { name: "hidden", in: "query", schema: { type: "boolean" }, description: "Include dotfiles (default false)" }], responses: { "200": jsonResponse("OK", { type: "object", properties: { path: { type: "string" }, entries: { type: "array", items: { type: "object", properties: { name: { type: "string" }, type: { type: "string", enum: ["file", "directory"] }, size: { type: "integer" }, mtime: { type: "string", format: "date-time" } } } }, truncated: { type: "boolean" }, limit: { type: "integer" } } }) } } },
  agent: true,
  teach: "One directory of a running session's workspace (GET /sessions/{id}/workspace/files).",
  clients: ["mac"],
});

const SEARCH_MATCH = { type: "object", required: ["path", "name", "type"], properties: { path: { type: "string", description: "Relative to the workspace root" }, name: { type: "string" }, type: { type: "string", enum: ["file", "directory"] } } };

const search = operation({
  id: "session.workspace.search",
  host: "asteroids",
  http: { method: "GET", path: "/sessions/{id}/workspace/search", query: { q: z.string().optional(), limit: z.string().optional() } },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { mcp: { name: "search_session_files", title: "Find files in a session's working folder", input: { session_id: id("Session id"), q: z.string().max(200).optional().describe("Part of a file or folder name or path; everything, nearest the root first, when omitted"), limit: z.number().int().min(1).max(50).optional() }, args: { session_id: "id" } }, sky: "session workspace search", openapi: { summary: "Find files and folders in the session's workspace by name [read]", description: "Matches `q` against every path under /data/workspace relative to it, ignoring case, and answers the best `limit` (at most 50, the default): a name that starts with q before one that contains it before a path that does, then the shallower. Hidden files and folders (`.git` among them) and dependency folders (node_modules, bower_components, __pycache__, venv, vendor) are skipped; symbolic links are never followed or listed. The walk stops after 1,000 matches or 50,000 entries, and `truncated` says so. Never wakes the pod: a parked or suspended pod returns 409 session_parked. 400 invalid_query for a NUL or a q over 200 characters.", parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" }, description: "The session id" }, { name: "q", in: "query", schema: { type: "string", maxLength: 200 }, description: "Part of a name or relative path; empty matches everything" }, { name: "limit", in: "query", schema: { type: "integer", minimum: 1, maximum: 50 }, description: "Most matches to answer (default 50)" }], responses: { "200": jsonResponse("OK", { type: "object", required: ["query", "matches", "truncated", "limit"], properties: { query: { type: "string" }, matches: { type: "array", items: SEARCH_MATCH }, truncated: { type: "boolean" }, limit: { type: "integer" } } }) } } },
  agent: true,
  teach: "Find files and folders in a running session's workspace by part of their name or path (GET /sessions/{id}/workspace/search?q=); never wakes it.",
  clients: ["web", "mac"],
});

const SANDBOX_REFUSALS = "400 invalid_request, invalid_path or session_archived; 402 budget_reached or insufficient_credit when waking a parked sandbox would be refused as a turn would; 404 when the session is not one the caller may manage or has no live sandbox; 409 runs_on_mac or continued_in_cloud when its turns run elsewhere, workspace_unsupported when the runtime has no exec; 429 rate_limited.";

const sandboxExec = operation({
  id: "session.sandbox.exec",
  host: "asteroids",
  http: { method: "POST", path: "/sessions/{id}/sandbox/exec" },
  scope: "write",
  effect: "change",
  input: z.unknown(),
  surfaces: { mcp: { name: "run_sandbox_command", title: "Run a command in a session's sandbox", input: { session_id: id("Session id"), command: z.string().min(1).max(100_000).describe("A shell command, run with sh -c"), cwd: z.string().max(500).optional().describe("Working folder relative to the workspace root"), timeout_seconds: z.number().int().min(1).max(600).optional().describe("Stop it after this long; default 60"), max_output_bytes: z.number().int().min(1).max(1_000_000).optional().describe("Keep at most this much of stdout and of stderr; default 64000"), run_id: z.string().min(1).max(200).optional().describe("One of your own executions in this session: run on its own pod instead of the session's") }, args: { session_id: "id" } }, sky: "session sandbox exec", openapi: { summary: "Run one command in the session's cloud sandbox [write]", description: `Runs \`sh -c command\` in the workspace as its owner and answers how it ended: a non-zero exit is an answer, not an error. stdout and stderr are each cut at max_output_bytes (truncated: true); a command still running after timeout_seconds is stopped (timed_out: true, exit_code 124). Requires the right to manage the session, the same for a person's key and for an agent acting for that person; with run_id, one of the caller's own executions runs it on its own pod instead. Wakes a parked sandbox when a turn would be admitted. ${SANDBOX_REFUSALS}`, params: { id: "The session id" }, body: { type: "object", required: ["command"], properties: { command: { type: "string" }, cwd: { type: "string" }, timeout_seconds: { type: "integer", minimum: 1, maximum: 600 }, max_output_bytes: { type: "integer", minimum: 1, maximum: 1000000 }, run_id: { type: "string", description: "One of the caller's own executions: run on its own pod, which needs only that the caller may prompt the session; another person's run answers 404" } } }, responses: { "200": jsonResponse("OK", { type: "object", required: ["exit_code", "stdout", "stderr", "truncated", "timed_out"], properties: { exit_code: { type: "integer" }, stdout: { type: "string" }, stderr: { type: "string" }, truncated: { type: "boolean" }, timed_out: { type: "boolean" } } }) } } },
  agent: true,
  teach: "Run one shell command in a session's cloud sandbox and read its exit code, stdout and stderr (POST /sessions/{id}/sandbox/exec). Needs the right to manage the session; wakes a parked sandbox.",
  clients: [],
});

const sandboxWrite = operation({
  id: "session.sandbox.files.write",
  host: "asteroids",
  http: { method: "PUT", path: "/sessions/{id}/sandbox/files" },
  scope: "write",
  effect: "change",
  input: z.unknown(),
  surfaces: { mcp: { name: "write_sandbox_file", title: "Write a file in a session's sandbox", input: { session_id: id("Session id"), path: z.string().min(1).max(1024).describe("File path relative to the workspace root"), content: z.string().optional().describe("The file's text"), content_base64: z.string().optional().describe("The file's bytes, base64; instead of content"), run_id: z.string().min(1).max(200).optional().describe("One of your own executions in this session: run on its own pod instead of the session's") }, args: { session_id: "id" } }, sky: "session sandbox write", openapi: { summary: "Write one file in the session's cloud sandbox [write]", description: `Body {path, content} for text or {path, content_base64} for bytes, at most 4 MB. Missing folders are made and the file is moved into place whole, so a reader never sees half of it. 400 not_a_file for a folder or a symbolic link, 403 path_escape when its folder resolves outside the workspace, 413 file_too_large. Requires the right to manage the session, as exec does. ${SANDBOX_REFUSALS}`, params: { id: "The session id" }, body: { type: "object", required: ["path"], properties: { path: { type: "string" }, content: { type: "string" }, content_base64: { type: "string" }, run_id: { type: "string", description: "As for exec" } } }, responses: { "200": jsonResponse("OK", { type: "object", required: ["path", "size"], properties: { path: { type: "string" }, size: { type: "integer" } } }) } } },
  agent: true,
  teach: "Write one file in a session's cloud sandbox from text or base64 (PUT /sessions/{id}/sandbox/files). Needs the right to manage the session; wakes a parked sandbox.",
  clients: [],
});

const changes = operation({
  id: "session.workspace.changes",
  host: "asteroids",
  http: { method: "GET", path: "/sessions/{id}/workspace/changes" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { openapi: { summary: "Git status and diff summary for each repo in the session's workspace [read]", description: "Finds up to 10 git repositories within three levels of the workspace root and, for each, runs `git status --porcelain=v1` and `git diff --stat HEAD` inside the pod as the workspace owner, with fsmonitor, hooks, external diff drivers and textconv disabled. Each output is bounded to 200 lines. `repos` is empty when the workspace has no repository. Never wakes the pod: 409 session_parked when it is not running, 409 workspace_unsupported when its runtime has no exec or resumes a parked sandbox on contact (E2B), 503 workspace_unavailable when the read cannot run as the workspace owner.", params: { id: "The session id" }, responses: { "200": jsonResponse("OK", { type: "object", properties: { root: { type: "string" }, repos: { type: "array", items: { type: "object", properties: { path: { type: "string", description: "repo directory relative to root; \".\" for the root itself" }, status: { type: ["string", "null"], description: "git status --porcelain=v1 output; null when clean" }, stat: { type: ["string", "null"], description: "git diff --stat HEAD output; null when no diff or no commit yet" } } } }, limit: { type: "integer", description: "most repos reported" } } }) } } },
  agent: true,
  teach: "The git status and diff summary of every repository in the session's workspace, without waking it (GET /sessions/{id}/workspace/changes).",
  clients: ["mac"],
});

const patch = operation({
  id: "session.workspace.patch",
  host: "asteroids",
  http: { method: "POST", path: "/sessions/{id}/workspace/patch" },
  scope: "write",
  effect: "change",
  input: z.unknown(),
  surfaces: { openapi: { summary: "The work in one workspace repo since its base branch, as a git patch [write]", description: "Runs inside the pod as the workspace owner and returns one binary-safe `git diff --binary` from the merge base of HEAD with the branch's upstream (or the remote's default branch, or else the base an imported folder recorded, with base_branch \"\") to the working tree: commits, uncommitted edits and new files that are not ignored. The repository's own index is left as it was. Wakes a parked pod. 400 not_a_repository, 409 no_base when there is no remote branch to compare against, 413 patch_too_large over 5 MB.", params: { id: "The session id" }, body: { type: "object", required: ["repo"], properties: { repo: { type: "string", description: "repo directory relative to the workspace root, as /workspace/changes lists it; \".\" for the root" } } }, responses: { "200": jsonResponse("OK", { type: "object", properties: { repo: { type: "string" }, base_branch: { type: "string", description: "the branch the work started from, as the remote names it" }, base_commit: { type: "string", description: "the commit the patch applies to" }, commits: { type: "array", items: { type: "string" }, description: "subjects of the commits since the base, oldest first" }, patch: { type: "string", description: "base64 of the patch; empty when nothing changed" } } }) } } },
  agent: true,
  teach: "The work in one repository of the session's workspace as one patch; wakes a parked pod (POST /sessions/{id}/workspace/patch).",
  clients: ["mac"],
});

const goalRead = operation({
  id: "session.goal.read",
  host: "asteroids",
  http: { method: "GET", path: "/sessions/{id}/goal" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { openapi: { summary: "The session's standing goal, or null [read]", description: "A goal is an objective the session works toward on its own: after each turn settles, the platform grades the work against the goal's criteria and either takes another turn or stops. At most one goal per session.", params: { id: "The session id" }, responses: { "200": jsonResponse("OK", { type: "object", required: ["goal"], properties: { goal: { oneOf: [ref("Goal"), { type: "null" }] } } }), default: STATED_ERROR } } },
  agent: true,
  teach: "The session's standing goal, or null when it has none (GET /sessions/{id}/goal).",
  clients: [],
});

const goalSet = operation({
  id: "session.goal.set",
  host: "asteroids",
  http: { method: "POST", path: "/sessions/{id}/goal" },
  scope: "write",
  effect: "change",
  input: z.unknown(),
  surfaces: { openapi: { summary: "Set the session's goal, replacing any existing one [write]", description: "Work starts immediately — no separate message is needed, and sending one is not how a goal begins. Criteria are optional: omitted, they are derived from the objective so completion is always judged against an explicit list, which the response returns and PATCH can correct. A criterion given as { text, command } is decided by running the command in the session's workspace (exit 0 = met) instead of by the grader. A person's message always outranks the loop: while a turn is running the goal waits, and takes the turn after it. Grading is a model call billed to the session; with an empty wallet deriving criteria is refused with 402 insufficient_credits. Setting a goal stops the run the goal it replaces had started.", parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" }, description: "The session id" }, { name: "Idempotency-Key", in: "header", required: false, schema: { type: "string", maxLength: 256 }, description: "Dedupes a retry of this mutation. The same key with a different body is refused with 409 idempotency_conflict." }], body: ref("GoalInput"), responses: { "201": jsonResponse("Created", { type: "object", required: ["goal"], properties: { goal: ref("Goal") } }), default: STATED_ERROR } } },
  agent: true,
  teach: "Set the session's standing goal, replacing any other; it starts working on it at once (POST /sessions/{id}/goal).",
  clients: [],
});

const goalEdit = operation({
  id: "session.goal.edit",
  host: "asteroids",
  http: { method: "PATCH", path: "/sessions/{id}/goal" },
  scope: "write",
  effect: "change",
  input: z.unknown(),
  surfaces: { openapi: { summary: "Edit the goal in place [write]", description: "A course correction for an active or paused goal, not a restart: the iteration count and spend already consumed carry over. Editing criteria marks them as the caller's. A completed or stopped goal returns 409; POST a new goal to start another outcome.", parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" }, description: "The session id" }, { name: "Idempotency-Key", in: "header", required: false, schema: { type: "string", maxLength: 256 }, description: "Dedupes a retry of this mutation. The same key with a different body is refused with 409 idempotency_conflict." }], body: ref("GoalPatch"), responses: { "200": jsonResponse("OK", { type: "object", required: ["goal"], properties: { goal: ref("Goal") } }), default: STATED_ERROR } } },
  agent: true,
  teach: "Edit the standing goal in place; what it has spent carries over (PATCH /sessions/{id}/goal).",
  clients: [],
});

const goalClear = operation({
  id: "session.goal.clear",
  host: "asteroids",
  http: { method: "DELETE", path: "/sessions/{id}/goal" },
  scope: "write",
  effect: "change",
  input: noInput,
  surfaces: { openapi: { summary: "Clear the goal [write]", description: "Stops the loop for good with stop_reason \"cleared\", and interrupts the run the goal itself started if one is going. The record stays readable so the session can still report what it was working on; setting a new goal replaces it.", parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" }, description: "The session id" }, { name: "Idempotency-Key", in: "header", required: false, schema: { type: "string", maxLength: 256 }, description: "Dedupes a retry of this mutation. The same key with a different body is refused with 409 idempotency_conflict." }], responses: { "200": jsonResponse("OK", { type: "object", required: ["goal"], properties: { goal: ref("Goal") } }), default: STATED_ERROR } } },
  agent: true,
  teach: "Stop the standing goal for good; the record stays readable (DELETE /sessions/{id}/goal).",
  clients: [],
});

const grade = operation({
  id: "session.grade",
  host: "asteroids",
  http: { method: "POST", path: "/sessions/{id}/grade" },
  scope: "write",
  effect: "read",
  input: z.unknown(),
  surfaces: { openapi: { summary: "Grade the session's work against a rubric [write]", description: "Judges what the session has done so far against `objective` and `criteria` (1–20 plain-language requirements), with the grader a goal uses, and returns `{verdict}`: `result` (`satisfied`, `needs_revision` or `failed`), an explanation and one line per criterion. Nothing about the session changes: no turn is sent, no goal is set, nothing is stored, and no command is run, so a criterion is judged only from the conversation and tool results. The call is billed to the session like its other model usage, so the caller must be able to manage the session. 402 `insufficient_credits`, 409 `budget_reached`, 503 `grader_unavailable`.", parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" }, description: "The session id" }], body: { type: "object", required: ["objective", "criteria"], properties: { objective: { type: "string", minLength: 1, maxLength: 4000 }, criteria: { type: "array", minItems: 1, maxItems: 20, items: { type: "string", minLength: 1, maxLength: 500 } } } }, responses: { "200": jsonResponse("The verdict", { type: "object", required: ["verdict"], properties: { verdict: { type: "object" } } }), default: STATED_ERROR } }, mcp: { name: "grade_session", title: "Grade a session's work against a rubric", input: { session_id: id("Session id (sess_…)"), objective: z.string().min(1).max(4000).describe("What the work was meant to achieve"), criteria: z.array(z.string().min(1).max(500)).min(1).max(20).describe("Independently checkable requirements") }, args: { session_id: "id" } } },
  agent: true,
  teach: "Grade what a session has done against an objective and criteria, changing nothing (POST /sessions/{id}/grade).",
  clients: [],
});

const replay = operation({
  id: "session.replay",
  host: "asteroids",
  http: { method: "POST", path: "/sessions/{id}/replay" },
  scope: "write",
  effect: "create",
  input: z.unknown(),
  surfaces: { openapi: { summary: "Run the session's task again in a new session [write]", description: "Starts a new session of the same agent and model with the first thing the person said in this one, and answers 201 `{session}`. `skill_revisions` (skill id → revision id) keeps named workspace skills at those revisions in the new session instead of their latest, so the same task can be run on an earlier or a candidate revision. The source session is only read. The new session is the caller's own: admitted, billed and limited like any session they start, and its `metadata.replayOf` names the source. Only the words of the first message are replayed, not its attachments, later turns or files. 409 `no_opener` when nobody has said anything, 409 `no_agent` when the agent is gone, 422 `skill_not_in_session` or `unknown_skill_revision` for a pin that does not fit.", parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" }, description: "The session whose task to run again" }], body: { type: "object", properties: { skill_revisions: { type: "object", additionalProperties: { type: "string" } } } }, responses: { "201": jsonResponse("The new session", { type: "object", required: ["session"], properties: { session: { type: "object" } } }), default: STATED_ERROR } }, mcp: { name: "replay_session", title: "Run a session's task again", idempotent: false, input: { session_id: id("The session whose task to run again (sess_…)"), skill_revisions: z.record(z.string(), z.string()).optional().describe("Skill id → revision id to keep in the new session instead of the latest") }, args: { session_id: "id" } } },
  agent: true,
  teach: "Run a session's task again in a new session, optionally keeping workspace skills at chosen revisions (POST /sessions/{id}/replay).",
  clients: [],
});

const goalPause = operation({
  id: "session.goal.pause",
  host: "asteroids",
  http: { method: "POST", path: "/sessions/{id}/goal/pause", body: "ignored" },
  scope: "write",
  effect: "change",
  input: noInput,
  surfaces: { openapi: { summary: "Stop driving the goal [write]", description: "Stops taking turns and interrupts the run the goal itself started, if one is going. A run a person started is left to finish; POST /sessions/{id}/interrupt stops that. Refused with 409 invalid_state unless the goal is active.", parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" }, description: "The session id" }, { name: "Idempotency-Key", in: "header", required: false, schema: { type: "string", maxLength: 256 }, description: "Dedupes a retry of this mutation. The same key with a different body is refused with 409 idempotency_conflict." }], responses: { "200": jsonResponse("OK", { type: "object", required: ["goal"], properties: { goal: ref("Goal") } }), default: STATED_ERROR } } },
  agent: true,
  teach: "Stop driving the standing goal; a run a person started finishes (POST /sessions/{id}/goal/pause).",
  clients: [],
});

const questionWithdraw = operation({
  id: "session.question.withdraw",
  host: "asteroids",
  http: { method: "POST", path: "/sessions/{id}/questions/{request_id}/withdraw", body: "ignored" },
  scope: "write",
  effect: "change",
  input: noInput,
  surfaces: {
    mcp: { name: "withdraw_question", title: "Withdraw a question", input: { session_id: id("Session id"), request_id: id("The question's request id") }, noWorkspace: true,
      request: (a: Args) => ({ method: "POST", path: `/sessions/${encodeURIComponent(String(a.session_id))}/questions/${encodeURIComponent(String(a.request_id))}/withdraw`, body: {} }) },
    openapi: { summary: "Withdraw an open question [write]", description: "Withdraws any open question in the Session (an agent's question or a platform request): no answer is admitted afterwards, and the run that asked is told in its next turn. The person whose run asked it, the Session owner or a workspace owner or admin may withdraw it; anyone else gets 403 withdraw_forbidden. 409 question_closed once it was answered or expired. Repeating a withdrawal answers with the same withdrawal.",
      parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" }, description: "The session id" }, { name: "request_id", in: "path", required: true, schema: { type: "string" }, description: "The question's request id" }],
      responses: { "200": jsonResponse("OK", { type: "object", required: ["question"], properties: { question: { type: "object", required: ["request_id", "withdrawn_at"], properties: { request_id: { type: "string" }, withdrawn_at: { type: "string" }, run_id: { type: ["string", "null"] } } } } }), default: STATED_ERROR } },
  },
  agent: true,
  teach: "Withdraw an open question so nobody is waiting on it (POST /sessions/{id}/questions/{request_id}/withdraw); the run that asked is told. For the person whose run asked it, the Session owner or a workspace owner or admin.",
  clients: ["web", "mac"],
});

const questionRemind = operation({
  id: "session.question.remind",
  host: "asteroids",
  http: { method: "POST", path: "/sessions/{id}/questions/{request_id}/remind", body: "ignored" },
  scope: "write",
  effect: "change",
  input: noInput,
  surfaces: {
    mcp: { name: "send_connect_link", title: "Send a fresh connect link to the person a request waits on", input: { session_id: id("Session id"), request_id: id("The connect request's id") }, noWorkspace: true,
      request: (a: Args) => ({ method: "POST", path: `/sessions/${encodeURIComponent(String(a.session_id))}/questions/${encodeURIComponent(String(a.request_id))}/remind`, body: {} }) },
    sky: "session remind",
    openapi: { summary: "Send the person a waiting connect request is for a fresh private link [write]", description: "For an open request to connect an app that waits on one person, anywhere in the Session: a new one-time link (15 minutes, works once, replaces their unopened one) goes to that person alone, in their own direct chats on the chat apps the Session is bound to. Anyone who can read the session may ask, for themselves when their link expired or was used, or to nudge the person it waits on; the link never reaches the caller. `chats` is how many chats took it, 0 when the Session is bound to none. 404 for a session the caller cannot read or no such waiting request; 429 after two links for the request in a minute.",
      parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" }, description: "The session id" }, { name: "request_id", in: "path", required: true, schema: { type: "string" }, description: "The connect request's id" }],
      responses: { "200": jsonResponse("Sent", { type: "object", required: ["sent_to", "app", "chats"], properties: { sent_to: { type: "string", description: "The name of the person the request waits on" }, app: { type: "string" }, chats: { type: "integer" } } }), default: STATED_ERROR } },
  },
  agent: true,
  teach: "Send the person a waiting connect request is for a fresh private link (POST /sessions/{id}/questions/{request_id}/remind); the link never reaches the caller.",
  clients: [],
});

const goalResume = operation({
  id: "session.goal.resume",
  host: "asteroids",
  http: { method: "POST", path: "/sessions/{id}/goal/resume", body: "ignored" },
  scope: "write",
  effect: "change",
  input: noInput,
  surfaces: { openapi: { summary: "Drive the goal again [write]", description: "Any wall-clock deadline moves out by the time the pause consumed. Refused with 409 invalid_state unless the goal is paused.", parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" }, description: "The session id" }, { name: "Idempotency-Key", in: "header", required: false, schema: { type: "string", maxLength: 256 }, description: "Dedupes a retry of this mutation. The same key with a different body is refused with 409 idempotency_conflict." }], responses: { "200": jsonResponse("OK", { type: "object", required: ["goal"], properties: { goal: ref("Goal") } }), default: STATED_ERROR } } },
  agent: true,
  teach: "Drive a paused goal again; a wall-clock limit moves out by the pause (POST /sessions/{id}/goal/resume).",
  clients: [],
});

const resourceList = operation({
  id: "session.resources.list",
  host: "asteroids",
  http: { method: "GET", path: "/sessions/{id}/resources", query: { limit: z.string().optional(), page: z.string().optional() } },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { openapi: { summary: "List the session's resources, oldest first [read]", description: "`limit` (1–1000) pages the list with an opaque `page` cursor; omitted lists every resource in one answer.", tags: ["sessions"], parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" }, description: "The session id (sess_…)" }, { name: "limit", in: "query", schema: { type: "integer", minimum: 1, maximum: 1000 } }, { name: "page", in: "query", schema: { type: "string" }, description: "A next_page cursor" }], responses: { "200": jsonResponse("OK", ref("SessionResourceList")), default: STATED_ERROR } } },
  agent: true,
  teach: "The files, repositories and memory stores mounted into the session, oldest first (GET /sessions/{id}/resources).",
  clients: [],
});

const resourceAdd = operation({
  id: "session.resources.add",
  host: "asteroids",
  http: { method: "POST", path: "/sessions/{id}/resources" },
  scope: "write",
  effect: "create",
  input: z.unknown(),
  surfaces: { openapi: { summary: "Add a file to a running session [write]", description: "Files only — repositories and memory stores can only be attached at session create. The file is copied read-only to `/workspace<mount_path>` before the session's next turn; `mount_path` follows the create rules (rooted under /workspace, no escape, no overlap with another resource). 400 too_many_resources past 500 per session; 400 session_archived on an archived session.", tags: ["sessions"], params: { id: "The session id (sess_…)" }, body: ref("AddSessionResource"), responses: { "200": jsonResponse("OK", ref("SessionResource")), default: STATED_ERROR } } },
  agent: true,
  teach: "Add a file to a running session, on disk before its next turn (POST /sessions/{id}/resources).",
  clients: [],
});

const resourceRead = operation({
  id: "session.resources.read",
  host: "asteroids",
  http: { method: "GET", path: "/sessions/{id}/resources/{rid}" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { openapi: { summary: "One resource [read]", tags: ["sessions"], params: { id: "The session id (sess_…)", rid: "The resource id (sesrsc_… or smsr_…)" }, responses: { "200": jsonResponse("OK", ref("SessionResource")), default: STATED_ERROR } } },
  agent: true,
  teach: "One resource of the session (GET /sessions/{id}/resources/{rid}).",
  clients: [],
});

const resourceUpdate = operation({
  id: "session.resources.update",
  host: "asteroids",
  http: { method: "POST", path: "/sessions/{id}/resources/{rid}" },
  scope: "write",
  effect: "change",
  input: z.unknown(),
  surfaces: { openapi: { summary: "Rotate a repository's token [write]", description: "Only `github_repository` resources accept an update, and the token is the only field: it is re-encrypted and the session's egress policy is recompiled and pushed to its live pod — nothing changes inside the sandbox. A file or memory store answers 400. A token that conflicts with another secret's Authorization header on github.com answers 400 egress_header_conflict.", tags: ["sessions"], params: { id: "The session id (sess_…)", rid: "The resource id (sesrsc_… or smsr_…)" }, body: ref("UpdateSessionResource"), responses: { "200": jsonResponse("OK", ref("SessionResource")), default: STATED_ERROR } } },
  agent: true,
  teach: "Rotate a repository resource's token, pushed to the session's live egress policy (POST /sessions/{id}/resources/{rid}).",
  clients: [],
});

const resourceDelete = operation({
  id: "session.resources.delete",
  host: "asteroids",
  http: { method: "DELETE", path: "/sessions/{id}/resources/{rid}" },
  scope: "write",
  effect: "destructive",
  input: noInput,
  surfaces: { openapi: { summary: "Remove a file from the session [write]", description: "Files only — the resource and its per-session copy are deleted and the pod unlinks the file before the session's next turn. A repository or memory store answers 400: neither can be removed mid-session.", tags: ["sessions"], params: { id: "The session id (sess_…)", rid: "The resource id (sesrsc_… or smsr_…)" }, responses: { "200": jsonResponse("OK", ref("SessionResourceDeleted")), default: STATED_ERROR } } },
  agent: true,
  teach: "Remove a file from the session before its next turn (DELETE /sessions/{id}/resources/{rid}).",
  clients: [],
});

const mirrorCheckpointSet = operation({
  id: "session.mirror.checkpoint.set",
  host: "asteroids",
  http: { method: "POST", path: "/sessions/{id}/mirror/checkpoint", invalid: "expected {file_id}" },
  scope: "write",
  effect: "change",
  input: z.object({ file_id: z.string().min(1).max(200), synced_at: z.string().datetime().optional() }).strict(),
  surfaces: { openapi: { summary: "Store the native session of a local mirror, so its owner's continuation resumes that exact conversation [write]", description: "Only for a session created with local_mirror, and only by its owner. Body {file_id, synced_at?}: synced_at is the syncedAt receipt from PUT /mirror before capturing the archive. Without it, continuation uses the synced messages. The file is an asteroids.native-checkpoint v1 ZIP of at most 16 MiB (the files Claude Code or Codex keep for the conversation) that the owner uploaded to their personal files. It is checked whole (400 checkpoint_invalid), must be this chat's own conversation on its own agent (409 checkpoint_mismatch), and replaces the checkpoint stored before. A continuation the owner starts on the same agent resumes it natively while nothing was synced after it; otherwise it continues from the synced messages. A file the caller did not upload personally answers 404; a session that is not a mirror 409 not_a_mirror_session, one already continued 409 continued_in_cloud, an archived one 410. Nothing runs and nothing is billed.", params: { id: "The session id" }, body: { type: "object", required: ["file_id"], properties: { file_id: { type: "string" }, synced_at: { type: "string", format: "date-time" } } }, responses: { "200": jsonResponse("Stored", { type: "object", properties: { sha256: { type: "string" }, size_bytes: { type: "integer" }, harness: { type: "string", enum: ["claude_code", "codex"] }, harness_version: { type: ["string", "null"] }, staged_at: { type: "string", format: "date-time" } } }) } } },
  agent: false,
  teach: "Store the native session of a chat synced from a Mac so it can continue in the cloud (POST /sessions/{id}/mirror/checkpoint).",
  clients: ["mac"],
});

const mirrorCheckpointRead = operation({
  id: "session.mirror.checkpoint.read",
  host: "asteroids",
  http: { method: "GET", path: "/sessions/{id}/mirror/checkpoint" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { openapi: { summary: "The native session stored for a local mirror [read]", description: "Answers the checkpoint its owner's computer last stored for this chat, to that owner only; 404 when none is stored.", params: { id: "The session id" }, responses: { "200": jsonResponse("The stored checkpoint", { type: "object", properties: { sha256: { type: "string" }, size_bytes: { type: "integer" }, harness: { type: "string", enum: ["claude_code", "codex"] }, harness_version: { type: ["string", "null"] }, staged_at: { type: "string", format: "date-time" } } }) } } },
  agent: true,
  teach: "What is stored as a synced chat's native session; the owner only (GET /sessions/{id}/mirror/checkpoint).",
  clients: [],
});

const mirrorEnvironmentSet = operation({
  id: "session.mirror.environment.set",
  host: "asteroids",
  http: { method: "POST", path: "/sessions/{id}/mirror/environment", invalid: "expected {file_id, name, files}" },
  scope: "write",
  effect: "change",
  input: z.object({ file_id: z.string().min(1).max(200), name: z.string().min(1).max(80), files: z.number().int().min(0).max(10_000_000) }).strict(),
  surfaces: { openapi: { summary: "Store the working folder of a local mirror, so its chat can continue in the cloud without the computer [write]", description: "Only for a session created with local_mirror, and only by its owner. Body {file_id, name, files}: file_id is a gzipped tar laid out as `<name>/…` that the owner uploaded to their personal files (POST /files/uploads without a workspace). It is copied into the session's private storage, checked against the upload's size and sha256 (422 environment_mismatch), and replaces the folder stored before; the same folder again is a no-op. The folder may hold secrets: it is never public, and it is restored into /workspace/<name> only in a continuation its owner starts. A file the caller did not upload personally answers 404; a session that is not a mirror 409 not_a_mirror_session, one already continued 409 continued_in_cloud, an archived one 410. Up to 2 GiB (413 archive_too_large). Nothing runs and nothing is billed.", params: { id: "The session id" }, body: { type: "object", required: ["file_id", "name", "files"], properties: { file_id: { type: "string" }, name: { type: "string", maxLength: 80, description: "The folder's name: 1 to 80 letters, digits, spaces, dots, dashes or underscores" }, files: { type: "integer", minimum: 0 } } }, responses: { "200": jsonResponse("Stored", { type: "object", properties: { sha256: { type: "string" }, size_bytes: { type: "integer" }, name: { type: "string" }, files: { type: "integer" }, staged_at: { type: "string", format: "date-time" } } }) } } },
  agent: false,
  teach: "Store the working folder of a chat synced from a Mac so it can continue in the cloud (POST /sessions/{id}/mirror/environment).",
  clients: ["mac"],
});

const mirrorEnvironmentRead = operation({
  id: "session.mirror.environment.read",
  host: "asteroids",
  http: { method: "GET", path: "/sessions/{id}/mirror/environment" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { openapi: { summary: "The working folder stored for a local mirror [read]", description: "Answers the folder its owner's computer last stored for this chat, to that owner only; 404 when none is stored.", params: { id: "The session id" }, responses: { "200": jsonResponse("The stored folder", { type: "object", properties: { sha256: { type: "string" }, size_bytes: { type: "integer" }, name: { type: "string" }, files: { type: "integer" }, staged_at: { type: "string", format: "date-time" } } }) } } },
  agent: true,
  teach: "What is stored as a synced chat's working folder; the owner only (GET /sessions/{id}/mirror/environment).",
  clients: [],
});

const mirrorComputers = operation({
  id: "session.mirror.computers",
  host: "asteroids",
  http: { method: "GET", path: "/sessions/mirror-computers" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { openapi: { summary: "The computers the caller's chats sync from [read]", description: "One entry per computer whose chats the caller syncs into this workspace, most recently synced first: how many of its chats are here, how many of those have their working folder stored in the cloud (so they continue in the cloud with their files), and how many already continued there. The caller's own chats only; one-time imports and archived chats are left out.", responses: { "200": jsonResponse("The computers", { type: "object", properties: { computers: { type: "array", items: { type: "object", properties: { machine: { type: "string", nullable: true }, chats: { type: "integer" }, with_files: { type: "integer" }, continued: { type: "integer" }, last_synced_at: { type: "string", format: "date-time", nullable: true } } } } } }) } } },
  agent: true,
  teach: "Which of your computers your chats sync from, and how many have their files in the cloud (GET /sessions/mirror-computers).",
  clients: ["mac"],
});

const handoffStart = operation({
  id: "session.handoff.start",
  host: "asteroids",
  http: { method: "POST", path: "/sessions/{id}/handoff" },
  scope: "write",
  effect: "create",
  input: z.unknown(),
  surfaces: { openapi: { summary: "Hand this session's next turn to another agent [write]", description: "Switches the agent and engine that take this session's next turn, in this same session. The caller's own most recent execution here is handed over and `message` becomes its next turn; the session id, the person and the payer the execution was admitted with stay the same, and no new session is created. The same engine, agent and settings continue their native conversation (`resolved_mode` `native_fork`, `resolution_reason` `same_engine_resume`); any other switch first stops the current runtime, then starts the target with the conversation and the session's memory as a written summary (`resolved_mode` `summary`). `target_agent` is an agent id or a catalog `@handle`; `llm` and `reasoningEffort` choose its model and thinking level. The answer is already `completed`, with `target_session` equal to this session. Refusals, before anything is written: 422 `harness_unsupported` (an engine with no run-scoped execution: anything but Claude Code, Codex, OpenClaw and Pi) or `product_not_certified`; 403 `execution_actor_mismatch` (only the person whose execution it is), `handoff_authority_revoked` (the credential the execution was admitted under no longer holds); 409 `no_execution`, `session_running` (the execution has not finished its turn), `handoff_in_progress`, `session_archived`, `idempotency_conflict`. The `Idempotency-Key` header is required and dedupes retries.", tags: ["sessions"], parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" }, description: "The source session id (sess_…)" }, { name: "Idempotency-Key", in: "header", required: true, schema: { type: "string" }, description: "Required; a retry with the same key returns the same hand-off instead of starting another." }], body: ref("RequestSessionHandoff"), responses: { "202": jsonResponse("Accepted — poll status_url", { type: "object", required: ["handoff"], properties: { handoff: ref("SessionHandoff") } }), default: STATED_ERROR } } },
  agent: true,
  teach: "Switch the agent and engine that take this session's next turn, in the same session (POST /sessions/{id}/handoff).",
  clients: [],
});

const fork = operation({
  id: "session.fork",
  host: "asteroids",
  http: { method: "POST", path: "/sessions/{id}/fork" },
  scope: "write",
  effect: "create",
  input: z.unknown(),
  surfaces: {
    mcp: { name: "fork_session", title: "Fork a session into a new one", noWorkspace: true,
      input: {
        session_id: id("The session to fork (sess_…)"),
        agent_id: z.string().min(1).max(256).describe("The new session's agent: from list_agents, or a catalog handle written with its @."),
        last_message_id: z.string().min(1).max(256).optional().describe("Copy the conversation up to and including this completed reply only."),
        model: z.string().min(1).max(256).optional().describe("The new session's model; omitted = the agent's."),
        thinking: z.enum(REASONING_EFFORT_VALUES).nullable().optional().describe("The new session's thinking level; null = the agent's."),
        idempotency_key: z.string().min(1).max(200).describe("A retry with the same key returns the same fork."),
      },
      request: (a: Record<string, unknown>): ToolRequest => ({ method: "POST", path: `/sessions/${encodeURIComponent(String(a.session_id))}/fork`, idempotencyKey: String(a.idempotency_key),
        body: { target_agent: a.agent_id, ...(a.last_message_id ? { last_message_id: a.last_message_id } : {}), ...(a.model ? { llm: a.model } : {}), ...(a.thinking !== undefined ? { reasoningEffort: a.thinking } : {}) } }),
    },
    sky: "session fork",
    openapi: { summary: "Fork this session into a new session [write]", description: "Creates a new session copied from this one, running `target_agent` (an agent id or a catalog `@handle`); this session is left as it was and keeps running on its own. Accepted immediately; the copy runs in the background. Poll the `status_url` in the response (also sent as the `Location` header) until `status` is terminal, then talk to `target_session`. `last_message_id` copies the conversation up to and including that completed reply and never anything after it; omitted, all of it. The same engine continues from a native copy of its conversation when it can (`resolved_mode` `native_fork`): that copy holds the conversation only, never the source's runtime, binding, browser or credentials. Otherwise the new session starts from a written summary of the conversation (`resolved_mode` `summary`). `llm` and `reasoningEffort` choose the new session's model and thinking level. The new session belongs to the caller and is paid as a session they create. To switch the engine of this same session instead, use `POST /sessions/{id}/handoff`. The `Idempotency-Key` header is required and dedupes retries.", tags: ["sessions"], parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" }, description: "The session to fork (sess_…)" }, { name: "Idempotency-Key", in: "header", required: true, schema: { type: "string" }, description: "Required; a retry with the same key returns the same fork instead of starting another." }], body: ref("RequestSessionFork"), responses: { "202": jsonResponse("Accepted — poll status_url", { type: "object", required: ["handoff"], properties: { handoff: ref("SessionHandoff") } }), default: STATED_ERROR } },
  },
  agent: true,
  teach: "Fork a session into a new one on an agent, optionally up to a chosen reply and on a chosen model and thinking level; the original stays as it is. Returns the operation: poll get_handoff until it completes, then use its target_session (POST /sessions/{id}/fork).",
  clients: ["web"],
  clientsNote: "the web app's Fork menu; agents use the fork_session tool and people the sky CLI",
});

const localHandoffStart = operation({
  id: "session.local_handoff.start",
  host: "asteroids",
  http: { method: "POST", path: "/sessions/{id}/local-handoff", body: "optional" },
  scope: "write",
  effect: "change",
  input: z.unknown(),
  surfaces: { openapi: { summary: "Continue this session on your own computer [write]", description: "For an idle Claude Code or Codex session, by its owner only. Accepted immediately; poll `status_url` until `status` is terminal. On `completed` the session's native conversation can be downloaded from `GET /session-handoffs/{id}/checkpoint` and, when `workspace_carried` is true, its workspace from `GET /session-handoffs/{id}/workspace`; resume it with the same CLI on that computer. The session is then marked `continuedOnMac`. Until a computer downloads the checkpoint the mark has no `claimedAt` and the session still belongs to the cloud: a request from another computer joins this move, and a new turn in the cloud releases it. The first download sets `claimedAt`; the session then refuses new turns with 409 `continued_on_mac` until `POST /sessions/{id}/return-to-cloud`. The `Idempotency-Key` header is required and dedupes retries. Refusals: 403 `owner_only`; 409 `harness_unsupported`, `runs_on_mac`, `continued_on_mac`, `session_archived`, `session_running`, `source_unavailable`.", tags: ["sessions"], parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" }, description: "The source session id (sess_…)" }, { name: "Idempotency-Key", in: "header", required: true, schema: { type: "string" }, description: "Required; a retry with the same key returns the same hand-off instead of starting another." }], body: ref("RequestLocalSessionHandoff"), bodyRequired: false, responses: { "202": jsonResponse("Accepted — poll status_url", { type: "object", required: ["handoff"], properties: { handoff: ref("SessionHandoff") } }), default: STATED_ERROR } } },
  agent: false,
  teach: "Continue this idle session on its owner's computer: its native conversation is kept to download (POST /sessions/{id}/local-handoff).",
  clients: ["mac"],
});

const returnToCloud = operation({
  id: "session.return_to_cloud",
  host: "asteroids",
  http: { method: "POST", path: "/sessions/{id}/return-to-cloud", body: "ignored" },
  scope: "write",
  effect: "change",
  input: noInput,
  surfaces: { openapi: { summary: "Bring a session continued on a computer back to the cloud [write]", description: "By the session's owner only. Removes the `continuedOnMac` mark, so the session takes turns again from where the cloud last left it. Anything done on the computer since stays there; AgentSky for Mac makes its copy read-only once it hears. To carry that work back instead, use Continue in the cloud in the Mac app. Idempotent: a session with no mark answers as it is. Refusals: 403 `owner_only`; 404 `not_found`; 409 `session_archived`.", tags: ["sessions"], params: { id: "The source session id (sess_…)" }, responses: { "200": jsonResponse("The session, back in the cloud", { type: "object", required: ["session"], properties: { session: ref("Session") } }), default: STATED_ERROR } } },
  agent: false,
  teach: "Bring a session continued on a computer back to the cloud (POST /sessions/{id}/return-to-cloud).",
  clients: ["mac"],
});

const importOpen = operation({
  id: "session.workspace.imports.open",
  host: "asteroids",
  http: { method: "POST", path: "/sessions/{id}/workspace/imports" },
  scope: "write",
  effect: "create",
  input: z.unknown(),
  surfaces: { openapi: { summary: "Start a resumable folder upload into the workspace [write]", description: "For folders over the single-request import's 25 MB: declare the folder's name, the gzipped tar's size (up to 2 GiB) and sha256, then send it in parts and complete. Answers the upload; its parts are numbered from 0. Or send {name, file_id}: a gzipped tar already stored as one of your files, which needs no parts and answers state verified, so complete unpacks it straight away (404 for a file you cannot see, 400 not_downloadable). 404 when resumable imports are not enabled for the workspace, 400 invalid_name or invalid_request (size, sha256 or part_size out of range).", params: { id: "The session id" }, body: { oneOf: [{ type: "object", required: ["name", "size", "sha256"], properties: { name: { type: "string", description: "the folder's name in the workspace, as for /workspace/import" }, size: { type: "integer", description: "bytes of the gzipped tar, at most 2 GiB" }, sha256: { type: "string", description: "hex sha256 of the whole tar" }, part_size: { type: "integer", description: "bytes per part, 1–16 MiB; default 8 MiB" } } }, { type: "object", required: ["name", "file_id"], properties: { name: { type: "string", description: "the folder's name in the workspace, as for /workspace/import" }, file_id: { type: "string", description: "one of your files holding the gzipped tar, at most 2 GiB" } } }] }, responses: { "201": jsonResponse("Created", { type: "object", properties: { id: { type: "string" }, name: { type: "string" }, size: { type: "integer" }, sha256: { type: "string" }, part_size: { type: "integer" }, parts: { type: "integer", description: "how many parts the upload has" }, received: { type: "array", items: { type: "integer" }, description: "part numbers already stored" }, state: { type: "string", enum: ["uploading", "verified", "importing", "imported", "failed"] }, path: { type: "string", description: "where the folder landed, once imported" }, files: { type: "integer", description: "files unpacked, once imported" }, error: { type: "object", properties: { code: { type: "string" }, message: { type: "string" } } } } }) } } },
  agent: true,
  teach: "Open a resumable upload of a folder into the session's workspace, or start one from a stored file (POST /sessions/{id}/workspace/imports).",
  clients: ["mac"],
});

const importRead = operation({
  id: "session.workspace.imports.read",
  host: "asteroids",
  http: { method: "GET", path: "/sessions/{id}/workspace/imports/{upload_id}" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { openapi: { summary: "Read a resumable folder upload: which parts arrived and its state [read]", description: "`received` lists the part numbers already stored, so an interrupted upload sends only the rest.", params: { id: "The session id" }, responses: { "200": jsonResponse("OK", { type: "object", properties: { id: { type: "string" }, name: { type: "string" }, size: { type: "integer" }, sha256: { type: "string" }, part_size: { type: "integer" }, parts: { type: "integer", description: "how many parts the upload has" }, received: { type: "array", items: { type: "integer" }, description: "part numbers already stored" }, state: { type: "string", enum: ["uploading", "verified", "importing", "imported", "failed"] }, path: { type: "string", description: "where the folder landed, once imported" }, files: { type: "integer", description: "files unpacked, once imported" }, error: { type: "object", properties: { code: { type: "string" }, message: { type: "string" } } } } }) } } },
  agent: true,
  teach: "One resumable workspace import: its parts received and its state (GET /sessions/{id}/workspace/imports/{upload_id}).",
  clients: ["mac"],
});

const importComplete = operation({
  id: "session.workspace.imports.complete",
  host: "asteroids",
  http: { method: "POST", path: "/sessions/{id}/workspace/imports/{upload_id}/complete", body: "ignored" },
  scope: "write",
  effect: "change",
  input: noInput,
  surfaces: { openapi: { summary: "Finish a resumable folder upload and unpack it into the workspace [write]", description: "Checks the parts' total size and sha256 against the declaration, then has the pod pull and unpack the folder in the background, exactly as /workspace/import would; poll the upload until its state is imported or failed. Calling it again is safe. 202 while importing. 409 parts_missing, 422 size_mismatch or checksum_mismatch, 409 import_unsupported when the session's runtime predates resumable imports (use /workspace/import).", params: { id: "The session id" }, responses: { "200": jsonResponse("OK", { type: "object", properties: { id: { type: "string" }, name: { type: "string" }, size: { type: "integer" }, sha256: { type: "string" }, part_size: { type: "integer" }, parts: { type: "integer", description: "how many parts the upload has" }, received: { type: "array", items: { type: "integer" }, description: "part numbers already stored" }, state: { type: "string", enum: ["uploading", "verified", "importing", "imported", "failed"] }, path: { type: "string", description: "where the folder landed, once imported" }, files: { type: "integer", description: "files unpacked, once imported" }, error: { type: "object", properties: { code: { type: "string" }, message: { type: "string" } } } } }), "202": jsonResponse("Importing", { type: "object", properties: { id: { type: "string" }, name: { type: "string" }, size: { type: "integer" }, sha256: { type: "string" }, part_size: { type: "integer" }, parts: { type: "integer", description: "how many parts the upload has" }, received: { type: "array", items: { type: "integer" }, description: "part numbers already stored" }, state: { type: "string", enum: ["uploading", "verified", "importing", "imported", "failed"] }, path: { type: "string", description: "where the folder landed, once imported" }, files: { type: "integer", description: "files unpacked, once imported" }, error: { type: "object", properties: { code: { type: "string" }, message: { type: "string" } } } } }) } } },
  agent: true,
  teach: "Finish a resumable workspace import: checks every part and unpacks it into the workspace in the background (POST /sessions/{id}/workspace/imports/{upload_id}/complete).",
  clients: ["mac"],
});

const destroy = operation({
  id: "session.delete",
  host: "asteroids",
  http: { method: "DELETE", path: "/sessions/{id}" },
  scope: "write",
  effect: "destructive",
  input: noInput,
  surfaces: { openapi: { summary: "Retire a Session and tear down its runtime [write]", description: "Marks the Session deleted and removes operational bindings; durable transcripts and accounting records are retained. GET Session answers 404 afterward. Active execution must stop before cleanup. Works on idle and archived Sessions.", params: { id: "The session id" }, responses: { "200": jsonResponse("OK", ref("Ok")) } } },
  agent: true,
  teach: "Delete the session; a running one answers session_running, interrupt it first (DELETE /sessions/{id}).",
  clients: [],
});

const archive = operation({
  id: "session.archive",
  host: "asteroids",
  http: { method: "POST", path: "/sessions/{id}/archive", body: "ignored" },
  scope: "write",
  effect: "destructive",
  input: noInput,
  surfaces: { openapi: { summary: "Archive the session — irreversible; blocks new events, history stays readable [write]", description: "Durably marks archived=true and sets status to terminated, tears down the pod and stored context after answering, and refuses further messages (400 session_archived); the record and its events remain readable. A running session is refused with 400 session_running: interrupt and wait for idle first. A changed active Session whose archive mark did not commit returns 409 session_changed. Idempotent when another request already archived it.", params: { id: "The session id" }, responses: { "200": jsonResponse("OK", { type: "object", required: ["session"], properties: { session: ref("Session") } }) } } },
  agent: true,
  teach: "Irreversibly archive the session: no new messages, its pod torn down, its history readable (POST /sessions/{id}/archive).",
  clients: [],
});

const traceArchive = operation({
  id: "session.trace.archive",
  host: "asteroids",
  http: { method: "POST", path: "/sessions/{id}/trace/archive", body: "ignored" },
  scope: "write",
  effect: "destructive",
  input: noInput,
  surfaces: { openapi: { summary: "Archive only after final trace upload [write]", description: "The existing archive writer, with a durable requirement to finalize the runtime trace before destroying compute. Refuses unsupported legacy runtimes or incomplete upload; the archived Session and sandbox remain available for operational recovery and retry. A distinct path prevents older deployments from ignoring the requirement. No training/export consent is granted.", params: { id: "The session id" }, responses: { "200": jsonResponse("Archived session with preserved trace", { type: "object", properties: { session: ref("Session") } }) } } },
  agent: true,
  teach: "Archive the session and keep its raw trace for its original owner (POST /sessions/{id}/trace/archive).",
  clients: [],
});

const trace = operation({
  id: "session.trace.read",
  host: "asteroids",
  http: { method: "GET", path: "/sessions/{id}/trace", query: { cursor: z.string().optional() } },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { openapi: { summary: "Private runtime trace objects [read, original owner only]", description: "Paginated original capture objects, including raw frames, native transcripts and model-call bodies. Retained operating evidence remains readable after soft deletion; this does not restore the Session. Requires session management authority and the caller to own both the Session and its Agent definition; a hire, shared transcript or pod credential is insufficient. Object URLs expire after 15 minutes and bind the listed generation. Never log or persist URLs. Capture may be partial or missing; this is operating evidence, not a training/export consent grant.", parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" }, description: "The session id" }, { name: "cursor", in: "query", schema: { type: "string" } }], responses: { "200": jsonResponse("Private trace page", { type: "object", required: ["sessionId", "objects", "cursor"], properties: { sessionId: { type: "string" }, cursor: { type: ["string", "null"] }, objects: { type: "array", items: { type: "object", required: ["path", "generation", "size", "crc32c", "url"], properties: { path: { type: "string" }, generation: { type: "string" }, size: { type: "string" }, crc32c: { type: "string" }, md5: { type: "string" }, url: { type: "string", format: "uri" } } } } } }) } } },
  agent: true,
  teach: "The raw trace of a session, for the session's and the agent's original owner (GET /sessions/{id}/trace).",
  clients: [],
});

const activity = operation({
  id: "session.activity",
  host: "asteroids",
  http: { method: "GET", path: "/sessions/{id}/activity" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { openapi: { summary: "How much a session has been used [read]", description: "What the Activity tab shows: every message on the session, how many in the last seven days, when a person or the agent last spoke (null when neither has), and the count by source, most first. Anyone who can view the session can read it; 404 not_found otherwise. Installed skills are on GET /agents/{id}.", params: { id: "The session id" }, responses: { "200": jsonResponse("OK", { type: "object", required: ["total_messages", "last_7_days", "last_active_at", "by_source"], properties: { total_messages: { type: "integer" }, last_7_days: { type: "integer" }, last_active_at: { type: "string", format: "date-time", nullable: true }, by_source: { type: "array", items: { type: "object", required: ["source", "label", "count"], properties: { source: { type: "string" }, label: { type: "string" }, count: { type: "integer" } } } } } }) } } },
  agent: true,
  teach: "How much the session has been used: message totals, the last seven days, last active (GET /sessions/{id}/activity).",
  clients: [],
});

const rawEvents = operation({
  id: "session.raw_events",
  host: "asteroids",
  http: { method: "GET", path: "/sessions/{id}/raw-events", query: { before: z.string().optional(), limit: z.string().optional() } },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { openapi: { summary: "The session's raw message ledger, for developer accounts [read]", description: "What the Events tab shows: every persisted message row as the record holds it, newest first, with its metadata and the rows GET /sessions/{id}/events leaves out. Developer accounts only, with a credential for the whole account: another account reads 404 not_found, as it does for a session it cannot view, and a workspace key or restricted credential is 403. Pass next_before back as before for older rows; it is null on the last page. A before or limit outside its range is 400 invalid_request.", parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" }, description: "The session id" }, { name: "before", in: "query", required: false, schema: { type: "integer", minimum: 1 }, description: "next_before from the previous page" }, { name: "limit", in: "query", required: false, schema: { type: "integer", minimum: 1, maximum: 200, default: 200 } }], responses: { "200": jsonResponse("OK", { type: "object", required: ["total", "events", "next_before"], properties: { total: { type: "integer", description: "Every row on the session." }, events: { type: "array", items: { type: "object", required: ["id", "uiMessageId", "role", "source", "createdAt", "text", "parts", "metadata"], properties: { id: { type: "integer" }, uiMessageId: { type: "string" }, role: { type: "string" }, source: { type: "string" }, createdAt: { type: "string", format: "date-time" }, text: { type: "string" }, parts: {}, metadata: { type: "object", nullable: true, additionalProperties: true } } } }, next_before: { type: "integer", nullable: true } } }) } } },
  agent: false,
  teach: "The session's persisted message ledger, for developer accounts (GET /sessions/{id}/raw-events).",
  clients: [],
});

const usage = operation({
  id: "session.usage",
  host: "asteroids",
  http: { method: "GET", path: "/sessions/{id}/usage", query: { cursor: z.string().optional(), limit: z.string().optional() } },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { openapi: { summary: "The session's charges and observed usage, oldest first [read]", description: "Totals plus ledger charges and authenticated subscription measurements (`native_usage`), with token breakdown, reported list value, billed dollars and duration. `limit` (default 100) pages with an opaque `cursor`; keep following `cursor` until it is null. Native measurements carry provenance and never create charges. Historical `authenticated_pod` measurements do not establish subscription funding (`coveredBy` is null). Missing duration stays unknown; `durationComplete` is not billing settlement. Dollar amounts here are numbers in USD, not the `{amount, currency}` cents object used elsewhere.", parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" }, description: "The session id" }, { name: "cursor", in: "query", schema: { type: "string" }, description: "A cursor from a previous page" }, { name: "limit", in: "query", schema: { type: "integer" }, description: "1–500, default 100" }], responses: { "200": jsonResponse("OK", ref("SessionUsage")) } } },
  agent: true,
  teach: "What the session has spent, from the ledger and subscription audits (GET /sessions/{id}/usage).",
  clients: ["mac"],
});

const overview = operation({
  id: "session.overview",
  host: "asteroids",
  http: { method: "GET", path: "/sessions/{id}/overview" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: {
    mcp: { name: "get_session_overview", title: "Read a session's overview", input: { session_id: id("Session id") }, args: { session_id: "id" }, noWorkspace: true },
    sky: "session overview",
    openapi: { summary: "The session's overview: what needs a person, where the work happens, what it produced and changed, what runs, and what it spent [read]", description: "What the right panel's overview page shows, as one read, for the Session this session belongs to (its root session and every helper or hand-off under it). `sections` come in a fixed order and a section with nothing in it is left out: `needs_you` (everything waiting on a person: an operation to confirm, a question, a plugin that needs a sign-in, an empty balance; `message_id` is its card in the conversation), `environments` (what is bound to the Session's sessions: the current pod, a cloud browser, folders a Mac lent; repo and branch), `outputs` (files and pages it produced), `changes` (pull requests with their checks), `runs` (one row per run that has not finished: agent, engine, model and whose it is, `machine` and `environments`; `finished` counts the rest and `finished_rows` lists them. `machine` is the run's own, from its binding; engine and model are its session's; `environments` are ids of that session's rows in `environments`, because the record does not say which of them one run used), `members_plugins` (people, agents and plugins; `online`, `needs_sign_in`; the panel draws the people as avatars when there is more than one) and `spend` (`total_usd`, split into model, machine and plugins; it is the sum of the Session's ledger charges, and the panel shows it as one line). The goal and the progress are not part of it: read them from the session's goal and its conversation. Amounts are decimal USD strings. Anyone who can read the session can read it; 404 `not_found` otherwise.", params: { id: "The session id" }, responses: { "200": jsonResponse("OK", { type: "object", required: ["session_id", "title", "sections"], properties: { session_id: { type: "string" }, title: { type: "string", nullable: true }, context_percent: { type: "integer", description: "Present only when the context is nearly full." }, sections: { type: "array", items: { type: "object", required: ["id", "rows"], properties: { id: { type: "string", enum: ["needs_you", "environments", "outputs", "changes", "runs", "members_plugins", "spend"] }, rows: { type: "array", items: { type: "object" } }, finished: { type: "integer", description: "On `runs`: how many runs have finished." }, finished_rows: { type: "array", items: { type: "object" }, description: "On `runs`: the finished runs themselves, newest first, as the running rows are but with `state` done, failed or stopped; at most as many as fit beside the running rows in 50, so `finished` may be larger." }, total_usd: { type: "string", description: "On `spend`: the total so far." } } } } } }) } },
  },
  agent: true,
  teach: "Where a session stands, in one read (GET /sessions/{id}/overview): what is waiting on a person, where the work happens (environments), outputs, pull requests, running runs, members and plugins, and what it has spent. It is what the person sees in the right panel. Read it before asking the person where things are; the goal and the steps are in the session's goal and its conversation.",
  clients: ["web", "mac"],
});

const preview = operation({
  id: "session.preview",
  host: "asteroids",
  http: { method: "GET", path: "/sessions/{id}/preview" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { openapi: { summary: "The session's live site preview [read]", description: "When the session's agent has published a site preview: the URL the web's Preview tab opens, its version (publish time) and when it expires. 404 when there is none.", params: { id: "The session id" }, responses: { "200": jsonResponse("OK", { type: "object", required: ["url", "version", "expires_at"], properties: { url: { type: "string", format: "uri" }, version: { type: "string" }, expires_at: { type: "string", format: "date-time" } } }) } } },
  agent: true,
  teach: "The session's live site preview: the URL, its version and when it expires (GET /sessions/{id}/preview).",
  clients: [],
});

const threads = operation({
  id: "session.threads",
  host: "asteroids",
  http: { method: "GET", path: "/sessions/{id}/threads" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { openapi: { summary: "The threads of this session's task [read]", description: "The root session first (relation primary, parent_id null), then every member the caller may see, oldest first: helper (a pod created it), handoff (a handoff branched it), child (a client recorded it). Each thread names its source (cloud, local_mirror, imported, tycoon), its agent's harness and model, its status, and what it has spent. A session nothing created is a task of one and lists itself. See docs/asteroids/architecture/session-record.md.", params: { id: "The session id" }, responses: { "200": jsonResponse("OK", { type: "object", properties: { threads: { type: "array", items: { type: "object", properties: { id: { type: "string" }, parent_id: { type: "string", nullable: true }, root_id: { type: "string" }, relation: { type: "string", enum: ["primary", "helper", "handoff", "child"] }, source: { type: "string", enum: ["cloud", "local_mirror", "imported", "tycoon"] }, agent: { type: "object", properties: { id: { type: "string", nullable: true }, harness: { type: "string" }, model: { type: "string" } } }, status: { type: "string" }, title: { type: "string", nullable: true }, usage: { type: "object", properties: { spent_usd_micros: { type: "string" }, tool_calls: { type: "integer" } } }, environment: { type: "object", nullable: true, description: "repo, commit, branch, instructions_hash, digest, cwd — as the creating client recorded them in metadata.environment", properties: { repo: { type: "string" }, commit: { type: "string" }, branch: { type: "string" }, instructions_hash: { type: "string" }, digest: { type: "string" }, cwd: { type: "string" } } }, created_at: { type: "string", format: "date-time" } } } } } }) } } },
  agent: true,
  teach: "The threads of the task this session belongs to, root first (GET /sessions/{id}/threads).",
  clients: [],
});

const recordRead = operation({
  id: "session.record.read",
  host: "asteroids",
  http: { method: "GET", path: "/sessions/{id}/record" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { openapi: { summary: "The session record: decisions and outcomes written about this session [read]", description: "The human.decision and outcome.observed events of this session, oldest first — the same rows GET /sessions/{id}/events returns with types[]=human.decision&types[]=outcome.observed, without the rest of the transcript.", params: { id: "The session id" }, responses: { "200": jsonResponse("OK", { type: "object", properties: { events: { type: "array", items: { type: "object" } } } }) } } },
  agent: true,
  teach: "The human decisions and observed outcomes recorded on the session (GET /sessions/{id}/record).",
  clients: [],
});

const recordAdd = operation({
  id: "session.record.add",
  host: "asteroids",
  http: { method: "POST", path: "/sessions/{id}/record" },
  scope: "write",
  effect: "create",
  input: z.unknown(),
  surfaces: { openapi: { summary: "Record a decision about this session's result, or what became of it [write]", description: "Writes one mark on the session; never a turn, never a status change. `type` human.decision takes payload {kind: adopt|rerun|revise|discard|vote|did_the_job|approve, target_session_id?, value? (required for did_the_job and approve), reason? (≤2000 chars), surface?}; a human.decision written with an API key comes back with `actor.agent: true` and never counts as a person's decision; For a Mac Create PR adoption, optional `payload.github_pr` takes {url, head_sha, export_receipt}; the receipt comes from workspace/patch with record_provenance: true and is verified against the exact GitHub result before storing provenance. `type` outcome.observed takes {kind: pr_merged|deployed|reopened|later_failure|shipped, ref? (≤500 chars), observer?}. An Idempotency-Key header makes a repeat answer 200 with the same event; without one, the same decision by the same caller within a minute lands once. 404 when the session, or a named target_session_id, is not one the caller can see. Nothing writes a decision on a person's behalf: a session without one is undecided.", parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" }, description: "The session id" }, { name: "Idempotency-Key", in: "header", required: false, schema: { type: "string" }, description: "Makes a repeated write return the first row" }], body: { type: "object", required: ["type", "payload"], properties: { type: { type: "string", enum: ["human.decision", "outcome.observed"] }, payload: { type: "object" } } }, responses: { "200": jsonResponse("Already recorded", { type: "object", properties: { event: { type: "object" } } }), "201": jsonResponse("Created", { type: "object", properties: { event: { type: "object" } } }) } } },
  agent: true,
  teach: "Record a human decision or an observed outcome on the session (POST /sessions/{id}/record).",
  clients: ["mac"],
});

const recoveryRead = operation({
  id: "session.subscription_recovery.read",
  host: "asteroids",
  http: { method: "GET", path: "/sessions/{id}/subscription-recovery" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { openapi: { summary: "Where a session blocked by its plan account stands [read]", description: "When a session's turn stops because the person's own Claude or ChatGPT plan account is exhausted, the platform tries their other accounts. This is the recovery generation, the account it selected, and the `revision` a paid continuation pins to.", params: { id: "The session id" }, responses: { "200": jsonResponse("OK", { type: "object" }) } } },
  agent: true,
  teach: "Where a session blocked by its plan account stands, and the revision a continuation pins to (GET /sessions/{id}/subscription-recovery).",
  clients: [],
});

const recoveryContinue = operation({
  id: "session.subscription_recovery.continue",
  host: "asteroids",
  http: { method: "POST", path: "/sessions/{id}/subscription-recovery" },
  scope: "write",
  effect: "change",
  input: z.unknown(),
  surfaces: { openapi: { summary: "Continue this one session on AgentSky credits [write]", description: "Consent to continue this session on platform credits from `revision` (from the GET), as the chat's blocked notice does. Only this session moves; `POST /model-subscriptions/{provider}/switch-to-credits` moves every agent on a plan. 402 `insufficient_credits` when the balance cannot cover it; 503 `continuation_pending` means the consent is saved and the continuation retries on its own. A workspace key is refused: this consent is the person's.", params: { id: "The session id" }, body: { type: "object", required: ["revision"], properties: { revision: { type: "string" } } }, responses: { "200": jsonResponse("OK", { type: "object" }) } } },
  agent: false,
  teach: "Consent to continue this blocked session on AgentSky credits from a revision; a person's choice (POST /sessions/{id}/subscription-recovery).",
  clients: [],
});

const effectivePolicy = operation({
  id: "session.effective_policy",
  host: "asteroids",
  http: { method: "GET", path: "/sessions/{id}/effective-policy" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { openapi: { summary: "Effective merged policy for a session across all layers [read]", description: "Returns all policy rules for workspace → agent → session, with a note when native tool policies prevent an unsupported runtime from starting.", params: { id: "The session id" }, responses: { "200": jsonResponse("OK", { type: "object", properties: { rules: { type: "array", items: ref("PolicyRule") }, note: { type: "string" } } }) } } },
  agent: true,
  teach: "The workspace, agent and session policies the session runs under (GET /sessions/{id}/effective-policy).",
  clients: [],
});

export const sessions = { accessRead: accessRead, accessSet: accessSet, people: people, presence: presence, present: present, assignee: assignee, assign: assign, unassign: unassign, mentions: mentions, browser: browser, browserPrepare: browserPrepare, browserStop: browserStop, browserCommand: browserCommand, browserTabs: browserTabs, show: show, handoffRead: handoffRead, handoffAct: handoffAct, liveBrowser: liveBrowser, liveBrowserStart: liveBrowserStart, liveBrowserStop: liveBrowserStop, liveBrowserControl: liveBrowserControl, liveBrowserTicket: liveBrowserTicket, takeoverFinish: takeoverFinish, takeoverTicket: takeoverTicket, browserTakeOver: browserTakeOver, browserHandBack: browserHandBack, shareRead: shareRead, shareSet: shareSet, shareOff: shareOff, files: files, search: search, sandboxExec: sandboxExec, sandboxWrite: sandboxWrite, changes: changes, patch: patch, goalRead: goalRead, goalSet: goalSet, goalEdit: goalEdit, goalClear: goalClear, grade: grade, replay: replay, goalPause: goalPause, goalResume: goalResume, questionWithdraw: questionWithdraw, questionRemind: questionRemind, resourceList: resourceList, resourceAdd: resourceAdd, resourceRead: resourceRead, resourceUpdate: resourceUpdate, resourceDelete: resourceDelete, mirrorCheckpointSet: mirrorCheckpointSet, mirrorCheckpointRead: mirrorCheckpointRead, mirrorEnvironmentSet: mirrorEnvironmentSet, mirrorEnvironmentRead: mirrorEnvironmentRead, mirrorComputers: mirrorComputers, handoffStart: handoffStart, fork: fork, localHandoffStart: localHandoffStart, returnToCloud: returnToCloud, importOpen: importOpen, importRead: importRead, importComplete: importComplete, destroy: destroy, archive: archive, traceArchive: traceArchive, overview: overview, trace: trace, activity: activity, rawEvents: rawEvents, usage: usage, preview: preview, threads: threads, recordRead: recordRead, recordAdd: recordAdd, recoveryRead: recoveryRead, recoveryContinue: recoveryContinue, effectivePolicy: effectivePolicy };

export const SESSION_OPERATIONS: AnyOperation[] = [accessRead, accessSet, people, presence, present, assignee, assign, unassign, mentions, browser, browserPrepare, browserStop, browserCommand, browserTabs, show, handoffRead, handoffAct, liveBrowser, liveBrowserStart, liveBrowserStop, liveBrowserControl, liveBrowserTicket, takeoverFinish, takeoverTicket, browserTakeOver, browserHandBack, shareRead, shareSet, shareOff, files, search, sandboxExec, sandboxWrite, changes, patch, goalRead, goalSet, goalEdit, goalClear, grade, replay, goalPause, goalResume, questionWithdraw, questionRemind, resourceList, resourceAdd, resourceRead, resourceUpdate, resourceDelete, mirrorCheckpointSet, mirrorCheckpointRead, mirrorEnvironmentSet, mirrorEnvironmentRead, mirrorComputers, handoffStart, fork, localHandoffStart, returnToCloud, importOpen, importRead, importComplete, destroy, archive, traceArchive, trace, activity, rawEvents, usage, overview, preview, threads, recordRead, recordAdd, recoveryRead, recoveryContinue, effectivePolicy];

export const SESSIONS_GROUP = operationGroup({
  host: "asteroids",
  prefix: "/sessions",
  operations: SESSION_OPERATIONS,
  exceptions: [
    { method: "DELETE", path: "/sessions/{id}/policies/{ruleId}", reason: "Part of the policy routes in the same file, moved with them." },
    { method: "GET", path: "/sessions", reason: "Answers a pod's token on its own path before the key check, and include=execution reads across sessions." },
    { method: "GET", path: "/sessions/{id}", reason: "Answers a pod's token on its own path before the key check, and include= switches several reads." },
    { method: "GET", path: "/sessions/{id}/assets/{assetId}", reason: "Binary: answers the asset's bytes, not a JSON answer the table can describe." },
    { method: "GET", path: "/sessions/{id}/events", reason: "Reads repeated types[] and include=execution with its own query handling; the hot catch-up path stays hand-written." },
    { method: "GET", path: "/sessions/{id}/policies", reason: "Reads and writes through the policy store; POST and PATCH read a size-limited body with readProductBody, which needs the request." },
    { method: "GET", path: "/sessions/{id}/policies/{ruleId}", reason: "Part of the policy routes in the same file, moved with them." },
    { method: "GET", path: "/sessions/{id}/workspace/files/content", reason: "Binary: answers a file's bytes with its own content headers, not a JSON answer." },
    { method: "PATCH", path: "/sessions/{id}", reason: "Dispatches on the body's shape between three writers, each with its own input." },
    { method: "PATCH", path: "/sessions/{id}/policies/{ruleId}", reason: "Reads a size-limited body with readProductBody, which needs the request." },
    { method: "POST", path: "/sessions", reason: "Answers a pod's token on its own path, then branches on product and idempotent delivery of initial events." },
    { method: "POST", path: "/sessions/{id}/policies", reason: "Reads a size-limited body with readProductBody, which needs the request." },
    { method: "POST", path: "/sessions/{id}/workspace/import", reason: "Binary: the body is a gzipped tar read with its size checked first, not a JSON input." },
    { method: "PUT", path: "/sessions/{id}/mirror", reason: "Reads the raw text to cap its size before parsing, and the cap, row quota and stream bus are the route's own." },
    { method: "PUT", path: "/sessions/{id}/workspace/imports/{upload_id}/parts/{part}", reason: "Binary: the body is one slice of the archive streamed to storage, not a JSON input." },
  ],
});

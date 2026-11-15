// Linking a second account of the same person into theirs. Only a browser with two fresh sign-ins can confirm a link;
// these operations start one and list what is linked. Neither acts on its own.
import { noInput, operation, operationGroup, type AnyOperation } from "./define";
import { jsonResponse } from "./wording";

const LINK_URL = {
  type: "object",
  required: ["url", "expires_at"],
  properties: {
    url: { type: "string", format: "uri", description: "The page on accounts.agentsky.dev to open in a browser" },
    expires_at: { type: "string", format: "date-time" },
  },
};

const LIST = {
  type: "object",
  required: ["sign_ins", "links"],
  properties: {
    sign_ins: {
      type: "array",
      items: {
        type: "object",
        required: ["id", "provider", "label", "created_at"],
        properties: {
          id: { type: "string" },
          provider: { type: "string", description: "google, apple, linkedin or password" },
          label: { type: ["string", "null"], description: "The sign-in's email address, when the provider gives one" },
          created_at: { type: "string", format: "date-time" },
        },
      },
    },
    links: {
      type: "array",
      items: {
        type: "object",
        required: ["id", "linked_email", "state", "moved_credit_micros", "created_at", "finished_at"],
        properties: {
          id: { type: "string" },
          linked_email: { type: ["string", "null"] },
          state: { type: "string", enum: ["confirmed", "platform_moved", "identity_moved", "done"] },
          moved_credit_micros: { type: "string", description: "Purchased credit moved into your default workspace, in micro-dollars" },
          created_at: { type: "string", format: "date-time" },
          finished_at: { type: ["string", "null"], format: "date-time" },
        },
      },
    },
  },
};

const WEB_AND_MAC = ["web", "mac"] as const;
const OFF = "404 while account linking is not turned on.";

const listOperation = operation({
  id: "account_link.list",
  host: "asteroids",
  http: { method: "GET", path: "/account_links" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: {
    mcp: { name: "list_account_links", title: "List your sign-ins and linked accounts", input: {}, noWorkspace: true },
    sky: "account links",
    openapi: {
      summary: "List your sign-in methods and the accounts linked into yours [read]",
      description: `A link that stopped part way is resumed first. ${OFF}`,
      responses: { "200": jsonResponse("OK", LIST) },
    },
  },
  agent: true,
  teach: "The person's sign-in methods (Google addresses, Apple, password) and the other accounts of theirs linked into this one (GET /account_links).",
  clients: [...WEB_AND_MAC],
});

const startOperation = operation({
  id: "account_link.start", tier: "trust",
  host: "asteroids",
  http: { method: "POST", path: "/account_links" },
  scope: "write",
  effect: "create",
  input: noInput,
  surfaces: {
    mcp: { name: "start_account_link", title: "Start linking another account of yours", input: {}, noWorkspace: true, idempotent: false },
    sky: "account link",
    openapi: {
      summary: "Start linking another account of yours; answers the page to open in a browser [write]",
      description: "The page asks for a fresh sign-in to this account, then a sign-in to the other one, and shows both before anything moves. " +
        "Nothing is linked until the person confirms there. The page expires after 15 minutes. " +
        `403 \`restricted_token\` for a workspace key, an app, a task pass or a session's own token; 403 \`impersonating\` during support. ${OFF}`,
      responses: { "201": jsonResponse("Created", LINK_URL) },
    },
  },
  agent: true,
  teach: "Start linking another AgentSky account of the person's into this one (POST /account_links): answers a URL the person must open in their own browser and sign in to both accounts there. Give them the URL; you cannot finish it.",
  clients: [...WEB_AND_MAC],
});

export const accountLinks = { list: listOperation, start: startOperation };

export const ACCOUNT_LINK_OPERATIONS: AnyOperation[] = [listOperation, startOperation];

export const ACCOUNT_LINKS_GROUP = operationGroup({ host: "asteroids", prefix: "/account_links", operations: ACCOUNT_LINK_OPERATIONS, exceptions: [] });

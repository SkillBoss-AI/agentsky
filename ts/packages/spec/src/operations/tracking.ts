// Tracking boards: every outcome on one delivery ladder, checked against evidence.
import { z } from "zod";
import { noInput, operation, operationGroup, type AnyOperation } from "./define";

export { TRACKING_STAGES, trackingItemWriteSchema, type TrackingItemWrite, type TrackingStage } from "../operation-schemas";
import { TRACKING_STAGES, trackingItemWriteSchema } from "../operation-schemas";

const id = (what: string) => z.string().trim().min(1).max(200).describe(what);
const BOARD_ID = id("The board id from list_tracking");
const VISIBILITY = z.enum(["personal", "team"]);
const VISIBILITY_NOTE = "personal: only they can read it. team: everyone in the workspace";
const LINKS = z.array(z.object({ label: z.string().max(100), url: z.string().max(2000) })).max(20).optional();
const NOT_A_PERSON = "A workspace key has no person and answers 403 person_required.";
const board = { $ref: "#/components/schemas/TrackingBoard" };
const trackingItem = { $ref: "#/components/schemas/TrackingItem" };
const json = (schema: object) => ({ "application/json": { schema } });
const ok = (schema: object) => ({ description: "OK", content: json(schema) });
const answersBoard = { type: "object", required: ["board"], properties: { board } };
const sky = { tags: ["sky"] };

const openOperation = operation({
  id: "tracking.open",
  host: "asteroids",
  http: { method: "POST", path: "/sky/tracking/default", body: "optional", invalid: "expected {visibility}: personal or team" },
  scope: "write",
  effect: "create",
  input: z.object({ visibility: VISIBILITY.default("personal") }).strict(),
  surfaces: {
    mcp: {
      name: "open_tracking_board",
      title: "Open your tracking board",
      input: { visibility: VISIBILITY.optional().describe("personal (default): only they can read it. team: everyone in the workspace") },
      defaults: { visibility: "personal" },
    },
    sky: "tracking open",
    openapi: {
      ...sky,
      summary: "Open your board or the team board [write]",
      description: `Answers the default board for this visibility, creating it if needed. It needs no scope and is outside the limit of five. Opening your personal board starts its paid check; until then it only collects reports. Creating a board starts no run. ${NOT_A_PERSON}`,
      responses: { "200": ok(answersBoard) },
    },
  },
  agent: true,
  teach: "Open the person's own tracking board, or the workspace's team board, making it on first use, as opening the Status board in the app does (POST /sky/tracking/default). It needs no scope and is outside the limit of five boards. Opening the personal board starts its paid check. To start a board about one scope, start_tracking.",
  clients: ["web", "mac"],
});

const startOperation = operation({
  id: "tracking.start",
  host: "asteroids",
  http: { method: "POST", path: "/sky/tracking", invalid: "expected {scope?, visibility?}: what the board covers, at most 200 characters, and personal or team" },
  scope: "write",
  effect: "create",
  input: z.object({ scope: z.string().trim().min(1).max(200).optional(), visibility: VISIBILITY.optional() }).strict(),
  surfaces: {
    mcp: {
      name: "start_tracking",
      title: "Start a tracking board",
      input: {
        scope: z.string().min(1).max(200).optional().describe("What the board covers, in the person's words"),
        visibility: VISIBILITY.optional().describe(VISIBILITY_NOTE),
      },
    },
    sky: "tracking start",
    openapi: {
      ...sky,
      summary: "Start tracking [write]",
      description: `One call creates the board and the routine that checks it every half hour on your balance, and teaches your new sessions to write to it. personal is the default: only you can read it and your credits pay. team is open to the workspace and its wallet pays, and the same scope there answers a teammate's board. The same scope answers the same board and resumes it if stopped. 409 too_many_boards past five running. ${NOT_A_PERSON}`,
      responses: { "201": { description: "Tracking", content: json(answersBoard) } },
    },
  },
  agent: true,
  teach: "Start a board in one call: creates it, the routine that checks it against PR and serving evidence every half hour on the person's balance, and teaches their new sessions to write to it (POST /sky/tracking). Use it when the person asks for a tracking doc or live board. personal is the default, only they can read it and it is paid from their credits; team is open to the workspace and paid from its wallet. With no scope it answers the default board. The same scope answers the same board.",
  clients: [],
});

const listOperation = operation({
  id: "tracking.list",
  host: "asteroids",
  http: { method: "GET", path: "/sky/tracking" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: {
    mcp: { name: "list_tracking", title: "List your tracking boards", input: {} },
    sky: "tracking list",
    openapi: {
      ...sky,
      summary: "Your boards and the workspace's team boards [read]",
      description: `Each board with its counts, and method: how a writer states an item. Another person's personal board is never listed. ${NOT_A_PERSON}`,
      responses: { "200": ok({ type: "object", required: ["boards", "method"], properties: { boards: { type: "array", items: board }, method: { type: "string" } } }) },
    },
  },
  agent: true,
  teach: "The person's boards and the workspace's team boards with their counts, and method: how to state an item (GET /sky/tracking). Read method before your first write.",
  clients: ["web", "mac"],
});

const readOperation = operation({
  id: "tracking.read",
  host: "asteroids",
  http: { method: "GET", path: "/sky/tracking/{board}" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: {
    mcp: { name: "read_tracking", title: "Read a tracking board", input: { board: BOARD_ID } },
    sky: "tracking show",
    openapi: {
      ...sky,
      summary: "One board with its items [read]",
      description: `Your own board or a team board of the workspace; anyone else's personal board answers 404. ${NOT_A_PERSON}`,
      responses: { "200": ok({ type: "object", required: ["board", "items", "log"], properties: { board, items: { type: "array", items: trackingItem }, log: { type: "array", items: { type: "object", required: ["at", "text"], properties: { at: { type: "string", format: "date-time" }, text: { type: "string" } } } } } }) },
    },
  },
  agent: true,
  teach: "One board's items on the delivery ladder and what changed lately (GET /sky/tracking/{board}). evidence says whether the routine checked an item or an agent stated it.",
  clients: [],
});

const setItemOperation = operation({
  id: "tracking.item.set",
  host: "asteroids",
  http: { method: "PUT", path: "/sky/tracking/{board}/items/{item}", fromPath: { id: "item" } },
  scope: "write",
  effect: "change",
  input: trackingItemWriteSchema,
  surfaces: {
    mcp: {
      name: "set_tracking_item",
      title: "State where an item stands",
      input: {
        board: BOARD_ID,
        item: id("A stable lowercase-with-hyphens id, one per outcome"),
        title: z.string().max(200).optional(),
        lane: z.string().max(60).optional(),
        stage: z.enum(["planned", "in_progress", "awaiting_merge", "merged", "live"]).optional(),
        needs_you: z.boolean().optional(),
        ask: z.string().max(500).optional(),
        stuck: z.boolean().optional(),
        now: z.string().max(1000).optional(),
        gap: z.string().max(1000).optional(),
        owner: z.string().max(200).optional(),
        links: LINKS,
      },
    },
    sky: "tracking set",
    openapi: {
      ...sky,
      summary: "State where an item stands [write]",
      description: `Fields left out stay. What you state reads as stated until the board's routine checks it: only the routine verifies (403 verified_by_routine_only) or closes (409 closed_needs_evidence). A new item needs title and stage. ${NOT_A_PERSON}`,
      responses: { "200": ok({ type: "object", required: ["item", "changed"], properties: { item: trackingItem, changed: { type: "boolean" } } }) },
      omit: ["verified", "proof"],
    },
  },
  agent: true,
  teach: "Write your own item on a real change: a PR opened or merged, deployed, blocked, or only the person can move it (PUT /sky/tracking/{board}/items/{item}). Fields left out stay; a new item needs title and stage. It reads as stated until the routine checks it, and only the routine closes an item.",
  clients: [],
});

const removeItemOperation = operation({
  id: "tracking.item.remove",
  host: "asteroids",
  http: { method: "DELETE", path: "/sky/tracking/{board}/items/{item}" },
  scope: "write",
  effect: "change",
  input: noInput,
  surfaces: {
    mcp: { name: "remove_tracking_item", title: "Take an item off a board", input: { board: BOARD_ID, item: id("The item id") } },
    sky: "tracking remove",
    openapi: { ...sky, summary: "Take an item off the board [write]", description: NOT_A_PERSON, responses: { "204": { description: "Removed" } } },
  },
  agent: true,
  teach: "Removes one item (DELETE /sky/tracking/{board}/items/{item}).",
  clients: [],
});

const reportOperation = operation({
  id: "tracking.report",
  host: "asteroids",
  http: { method: "POST", path: "/sky/tracking/report" },
  scope: "write",
  effect: "change",
  input: z.object({
    source_id: z.string().trim().min(1).max(300),
    title: z.string().trim().min(1).max(200),
    now: trackingItemWriteSchema.shape.now,
    links: trackingItemWriteSchema.shape.links,
  }).strict(),
  surfaces: {
    mcp: {
      name: "report_tracking",
      title: "Report a local session to the board",
      input: {
        source_id: z.string().min(1).max(300).describe("Stable id of this local session, such as codex:<session id>"),
        title: z.string().min(1).max(200),
        now: z.string().max(1000).optional(),
        links: LINKS,
      },
    },
    sky: "tracking report",
    openapi: {
      ...sky,
      summary: "Report a local session [write]",
      description: `For a session on a computer with no cloud task: puts it on your personal board, as stated, at no charge. source_id stays the same for one session, so reporting again updates its item. It never reaches a team board. reported is false when you have no Sky here or have stopped your boards. ${NOT_A_PERSON}`,
      responses: { "200": ok({ type: "object", required: ["reported", "item_id"], properties: { reported: { type: "boolean" }, item_id: { type: "string" } } }) },
    },
  },
  agent: true,
  teach: "From a session on a computer with no cloud task: put it on the person's own board (POST /sky/tracking/report). Cloud tasks report themselves when a turn ends. source_id stays the same for one session, so reporting again updates its item. It reads as stated and never reaches a team board. reported false means they have no Sky here or have stopped their boards.",
  clients: [],
});

const stopOperation = operation({
  id: "tracking.stop",
  host: "asteroids",
  http: { method: "DELETE", path: "/sky/tracking/{board}" },
  scope: "write",
  effect: "change",
  input: noInput,
  surfaces: {
    mcp: { name: "stop_tracking", title: "Stop a tracking board", input: { board: BOARD_ID } },
    sky: "tracking stop",
    openapi: {
      ...sky,
      summary: "Stop tracking [write]",
      description: `Pauses the check. The board stays; starting the same scope resumes it. 403 board_owner_only for anyone but the person who started it or the workspace's owner. ${NOT_A_PERSON}`,
      responses: { "200": ok(answersBoard) },
    },
  },
  agent: true,
  teach: "Pauses the board's check; the board and its page stay, and start_tracking with the same scope resumes it (DELETE /sky/tracking/{board}).",
  clients: [],
});

/** Each operation, by the name its route handler uses. */
export const tracking = { open: openOperation, start: startOperation, list: listOperation, read: readOperation, setItem: setItemOperation, removeItem: removeItemOperation, report: reportOperation, stop: stopOperation };

/** In the order the MCP server registers them. */
export const TRACKING_TOOL_OPERATIONS: AnyOperation[] = [openOperation, startOperation, listOperation, readOperation, setItemOperation, removeItemOperation, reportOperation, stopOperation];

/** In the order the OpenAPI document lists them. */
export const TRACKING_OPERATIONS: AnyOperation[] = [listOperation, startOperation, openOperation, reportOperation, readOperation, stopOperation, setItemOperation, removeItemOperation];

export const TRACKING_GROUP = operationGroup({
  host: "asteroids",
  prefix: "/sky/tracking",
  operations: TRACKING_OPERATIONS,
  exceptions: [
    { method: "POST", path: "/sky/tracking/{board}/items/{item}/move", reason: "A person moving an item between their board and a team board, deliberately not offered to agents (moveTrackingItem): no MCP tool or sky command to project; the pilot stays at five route files." },
  ],
});

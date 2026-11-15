// Meeting auto-join: a recorder joins the meetings on the person's calendars that none of their devices is recording.
import { z } from "zod";
import { noInput, operation, operationGroup, type AnyOperation } from "./define";
import { jsonResponse } from "./wording";

const id = (what: string) => z.string().trim().min(1).max(200).describe(what);

const MEETING_RECORDER_BOOKING = {
  type: "object",
  properties: {
    id: { type: "string" },
    calendar_event_id: { type: "string" },
    title: { type: "string", nullable: true },
    start: { type: "string", format: "date-time" },
    join_at: { type: "string", format: "date-time" },
    meeting_url: { type: "string" },
    state: { type: "string", enum: ["pending", "booked", "cancelled", "left", "failed", "skipped"] },
    reason: { type: "string", nullable: true, description: "Why it was skipped, withdrawn or failed, in plain words" },
    bot_id: { type: "string", nullable: true },
    booking_run_id: { type: "string", nullable: true },
  },
} as const;

const MEETING_AUTO_JOIN = {
  type: "object",
  properties: {
    enabled: { type: "boolean" },
    available: { type: "boolean", description: "False where the recorder service is not configured" },
    workspace: { type: "string", nullable: true, description: "Slug of the workspace notes and videos go to" },
    bot_name: { type: "string", description: "The name everyone in the meeting sees" },
    last_checked_at: { type: "string", format: "date-time", nullable: true },
    next_check_at: { type: "string", format: "date-time", nullable: true },
    last_error: { type: "string", nullable: true, description: "Why the last calendar read failed, in plain words" },
    bookings: { type: "array", items: MEETING_RECORDER_BOOKING },
  },
} as const;

const readOperation = operation({
  id: "meeting_auto_join.read",
  host: "asteroids",
  http: { method: "GET", path: "/meeting-auto-join" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: {
    mcp: { name: "read_meeting_auto_join", title: "Read meeting auto-join", input: { } },
    sky: "meetings auto-join",
    openapi: {
      summary: "Read your meeting auto-join setting and recorders [read]",
      description: "Whether a recorder joins the video meetings on your calendar, and your recorders from a day ago to two days ahead.",
      responses: { "200": jsonResponse("OK", MEETING_AUTO_JOIN)},
    },
  },
  agent: true,
  teach: "Whether a recorder joins the video meetings on your calendar, the workspace it writes to, why the last calendar read failed, and your recorders from a day ago to two days ahead, each with its state (GET /meeting-auto-join).",
  clients: ["web", "mac"],
});

const setOperation = operation({
  id: "meeting_auto_join.set",
  host: "asteroids",
  http: { method: "PUT", path: "/meeting-auto-join", invalid: "Send {\"enabled\": true} or {\"enabled\": false}." },
  scope: "write",
  effect: "change",
  input: z.object({ enabled: z.boolean() }).strict(),
  surfaces: {
    mcp: { name: "set_meeting_auto_join", title: "Turn meeting auto-join on or off", input: { enabled: z.boolean().describe("True to turn it on, false to turn it off") } },
    sky: "meetings auto-join",
    openapi: {
      summary: "Turn meeting auto-join on or off [write]",
      description: "On: a recorder joins every timed, undeclined video meeting on your connected calendars that none of your devices is recording. It records video, audio and a transcript, appears to everyone in the call and says so in the meeting chat. Notes and videos go to the workspace this call is made in; its wallet pays. Off withdraws every recorder not yet in its meeting. 409 calendar_not_connected without a calendar; 503 recorder_unavailable where no recorder is configured.",
      responses: { "200": jsonResponse("The setting as saved", MEETING_AUTO_JOIN)},
    },
  },
  agent: true,
  teach: "On, a recorder joins every video meeting on the person's calendars that none of their devices is recording: it records video, audio and a transcript, everyone in the call sees it and is told in the meeting chat, and the workspace wallet pays per recording. Off withdraws recorders not yet in a meeting. Tell the person this and have their go-ahead before turning it on (PUT /meeting-auto-join).",
  clients: ["web", "mac"],
});

const cancelOperation = operation({
  id: "meeting_auto_join.cancel_recorder",
  host: "asteroids",
  http: { method: "POST", path: "/meeting-auto-join/bookings/{id}/cancel", body: "ignored" },
  scope: "write",
  effect: "change",
  input: noInput,
  surfaces: {
    mcp: { name: "cancel_meeting_recorder", title: "Withdraw a meeting recorder", input: { booking_id: id("The recorder's id") }, args: { booking_id: "id" }, noBody: true },
    sky: "meetings cancel-recorder",
    openapi: {
      summary: "Withdraw one recorder [write]",
      description: "Deletes a recorder that has not joined and tells one that may have joined to leave. 404 when it is not yours; 409 when it is already closed.",
      responses: { "200": jsonResponse("The recorder as it now stands", { type: "object", properties: { booking: MEETING_RECORDER_BOOKING } })},
    },
  },
  agent: true,
  teach: "Stops one recorder from read_meeting_auto_join: deleted if it has not joined, told to leave if it may have (POST /meeting-auto-join/bookings/{id}/cancel).",
  clients: ["web", "mac"],
});

const liveOperation = operation({
  id: "meeting_auto_join.live",
  host: "asteroids",
  http: { method: "POST", path: "/meeting-auto-join/live", invalid: "calendar_event_id and device are required." },
  scope: "write",
  effect: "change",
  input: z.object({
    calendar_event_id: z.string().trim().min(1).max(1024),
    event_start: z.string().datetime({ offset: true }).nullish(),
    app: z.string().trim().min(1).max(100).nullish(),
    device: z.string().trim().min(1).max(100),
  }).strict(),
  surfaces: {
    sky: "meetings live",
    openapi: {
      summary: "Say a device is recording a calendar event [write]",
      description: "No recorder joins that event while this stands, and a booked one is withdrawn or told to leave. The Mac app calls this when it starts recording a call it matched to your calendar. A signal with no end stops counting after six hours.",
      responses: { "200": jsonResponse("The live signal and any recorders withdrawn", { type: "object", properties: {
            live: { type: "object", properties: { calendar_event_id: { type: "string" }, started_at: { type: "string", format: "date-time" } } },
            withdrawn: { type: "array", items: MEETING_RECORDER_BOOKING },
          } })},
    },
  },
  agent: true,
  teach: "Say a device is recording a calendar event, so no recorder joins it (POST /meeting-auto-join/live).",
  clients: ["mac"],
});

const liveEndOperation = operation({
  id: "meeting_auto_join.live_end",
  host: "asteroids",
  http: { method: "POST", path: "/meeting-auto-join/live/end", invalid: "calendar_event_id is required." },
  scope: "write",
  effect: "change",
  input: z.object({ calendar_event_id: z.string().trim().min(1).max(1024) }).strict(),
  surfaces: {
    sky: "meetings live",
    openapi: {
      summary: "Say a device stopped recording a calendar event [write]",
      description: "Ends the live signal for that event.",
      responses: { "200": jsonResponse("Whether a signal was open", { type: "object", properties: { ended: { type: "boolean" } } })},
    },
  },
  agent: true,
  teach: "Say a device stopped recording a calendar event (POST /meeting-auto-join/live/end).",
  clients: ["mac"],
});

export const meetingAutoJoin = { read: readOperation, set: setOperation, cancelRecorder: cancelOperation, live: liveOperation, liveEnd: liveEndOperation };

export const MEETING_AUTO_JOIN_OPERATIONS: AnyOperation[] = [readOperation, setOperation, cancelOperation, liveOperation, liveEndOperation];

export const MEETING_AUTO_JOIN_GROUP = operationGroup({
  host: "asteroids",
  prefix: "/meeting-auto-join",
  operations: MEETING_AUTO_JOIN_OPERATIONS,
  exceptions: [],
});

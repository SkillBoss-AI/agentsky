// Which task events a person is told about, and where. The choices belong to the person, not to a workspace.
import { z } from "zod";
import { noInput, operation, operationGroup, type AnyOperation, type ToolRequest } from "./define";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Args = Record<string, any>;
const POPUP_MODE = z.enum(["always", "away", "never"]).optional();
const NOTICE_CHAT_LIST = z.array(z.enum(["imessage", "slack", "telegram", "lark", "discord", "whatsapp"])).optional();
const CHATS = ["imessage", "slack", "telegram", "lark", "discord", "whatsapp"];

const OK = {
  description: "OK",
  content: {
    "application/json": {
      schema: {
        type: "object",
        required: ["notification_preferences"],
        properties: { notification_preferences: { $ref: "#/components/schemas/NotificationPreferences" } },
      },
    },
  },
};



const readOperation = operation({
  id: "notification_preference.read",
  host: "asteroids",
  http: { method: "GET", path: "/notification-preferences" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: {
    mcp: { name: "get_notification_preferences", title: "Read notification choices", input: {}, noWorkspace: true, request: () => ({ method: "GET", path: "/notification-preferences" }) },
    openapi: {
      summary: "Which task events the caller is emailed and pushed about [read]",
      description: "A person who has never chosen gets the defaults: for email `needs_you` and `shared` on and `done` off, for push all on. Every task email also carries a link that turns its kind off without signing in.",
      tags: ["notifications"],
      responses: { "200": OK},
    },
  },
  agent: true,
  teach: "What reaches this person and when (GET /notification-preferences): popup says when each kind (needs_you, done, shared) pops up on their Mac and browsers, always, away or never; " +
      "sound whether it makes a sound; email and push which kinds are sent; chat which chat apps (iMessage, Slack and others) each kind also goes to. The choices belong to the person and follow them across workspaces.",
  clients: ["web", "mac"],
});

const updateOperation = operation({
  id: "notification_preference.update",
  host: "asteroids",
  http: { method: "PATCH", path: "/notification-preferences" },
  scope: "write",
  effect: "change",
  input: z.unknown(),
  surfaces: {
    mcp: { name: "set_notification_preferences", title: "Change notification choices", input: {
      popup: z.object({ needs_you: POPUP_MODE, done: POPUP_MODE, shared: POPUP_MODE }).optional(),
      sound: z.boolean().optional(),
      email: z.object({ needs_you: z.boolean().optional(), done: z.boolean().optional(), shared: z.boolean().optional() }).optional(),
      push: z.object({ needs_you: z.boolean().optional(), done: z.boolean().optional(), shared: z.boolean().optional() }).optional(),
      chat: z.object({ needs_you: NOTICE_CHAT_LIST, done: NOTICE_CHAT_LIST, shared: NOTICE_CHAT_LIST }).optional().describe("Replaces the chat apps of each kind named"),
      attention_rules: z.string().max(2000).optional().describe("The person's own words on what deserves their attention, read when a turn they did not start is judged. Replaces what is there; empty removes it"),
      hold: z.object({
        quiet_hours: z.object({ start: z.string(), end: z.string(), time_zone: z.string() }).nullable().optional().describe("A daily window, HH:MM to HH:MM in an IANA time zone, in which news of finished tasks waits; null clears it"),
        snooze_until: z.string().datetime({ offset: true }).nullable().optional().describe("An ISO 8601 time with an offset, up to thirty days ahead, until which news of finished tasks waits; null ends the snooze"),
        digest: z.union([z.object({ every: z.literal("hour") }), z.object({ every: z.literal("day"), at: z.string(), time_zone: z.string() })]).nullable().optional().describe("Gather news of finished tasks into one message every hour, or once a day at HH:MM in an IANA time zone; null sends each as it comes"),
        mute: z.array(z.string()).max(50).optional().describe("Task ids whose news of finishing is dropped; a branch or helper session mutes its whole task"),
        unmute: z.array(z.string()).max(50).optional().describe("Task ids to stop muting"),
      }).optional().describe("What holds non-urgent news back; needs_you news is never held"),
    }, scope: "read", noWorkspace: true, request: (a: Args): ToolRequest => ({ method: "PATCH", path: "/notification-preferences", body: { popup: a.popup, sound: a.sound, email: a.email, push: a.push, chat: a.chat, attention_rules: a.attention_rules, hold: a.hold } }) },
    openapi: {
      summary: "Change which task events the caller is emailed and pushed about [write]",
      description: "Send `email`, `push` or both, each with only the kinds to change; the response holds all of them. `email.marketing: false` unsubscribes the caller's own address from marketing email, the same opt-out as the unsubscribe link in a marketing email; 409 `no_email` for an account without an address. Answers 503 `not_available` for task kinds until the platform's notification tables are in place.",
      tags: ["notifications"],
      body: {
              type: "object",
              additionalProperties: false,
              properties: {
                email: {
                  type: "object",
                  additionalProperties: false,
                  properties: {
                    needs_you: { type: "boolean" },
                    done: { type: "boolean" },
                    shared: { type: "boolean" },
                    seller: { type: "boolean", description: "503 not_migrated where seller notices are not available yet." },
                    workspace_balance: { type: "boolean", enum: [false], description: "false turns a workspace's low-balance emails off; true is refused (400), since no surface offers turning them back on. 503 not_migrated while they cannot be turned off yet." },
                    marketing: { type: "boolean", enum: [false], description: "false unsubscribes the caller's own address from marketing email; true is refused (400), since no surface offers subscribing" },
                  },
                },
                push: {
                  type: "object",
                  additionalProperties: false,
                  minProperties: 1,
                  properties: { needs_you: { type: "boolean" }, done: { type: "boolean" }, shared: { type: "boolean" } },
                },
                popup: {
                  type: "object",
                  additionalProperties: false,
                  minProperties: 1,
                  description: "When each kind pops up: `always`, `away` or `never`.",
                  properties: {
                    needs_you: { type: "string", enum: ["always", "away", "never"] },
                    done: { type: "string", enum: ["always", "away", "never"] },
                    shared: { type: "string", enum: ["always", "away", "never"] },
                  },
                },
                sound: { type: "boolean", description: "Whether a pop-up makes a sound." },
                attention_rules: { type: "string", maxLength: 2000, description: "Replaces the person's own words on what deserves their attention; empty removes them." },
                hold: {
                  type: "object",
                  additionalProperties: false,
                  minProperties: 1,
                  description: "What holds non-urgent news back. `needs_you` news is never held. 400 `invalid_quiet_hours`, `invalid_snooze`, `invalid_digest` or `too_many_muted_tasks` for a value that is refused; 503 `not_available` until the table exists.",
                  properties: {
                    quiet_hours: {
                      type: "object",
                      nullable: true,
                      additionalProperties: false,
                      required: ["start", "end", "time_zone"],
                      description: "A daily window in the person's own time zone in which `done` news waits; it may cross midnight. Notices that need the person always go. null clears it.",
                      properties: { start: { type: "string", example: "22:00" }, end: { type: "string", example: "08:00" }, time_zone: { type: "string", example: "America/Los_Angeles" } },
                    },
                    snooze_until: { type: "string", format: "date-time", nullable: true, description: "`done` news waits until this time, given with an offset, at most thirty days ahead. null ends a snooze and lets held news go at once." },
                    digest: {
                      type: "object",
                      nullable: true,
                      additionalProperties: false,
                      required: ["every"],
                      description: "Gathers `done` news into one message: `{ every: \"hour\" }` on each whole hour, or `{ every: \"day\", at, time_zone }` once a day at a local time. Every kind and source together is also limited to six messages of news an hour; past that, news waits for the next hour and is gathered the same way. 400 `invalid_digest` for a daily digest without a clock time and a known time zone. null sends news as it comes.",
                      properties: { every: { type: "string", enum: ["hour", "day"] }, at: { type: "string", example: "09:00" }, time_zone: { type: "string", example: "America/Los_Angeles" } },
                    },
                    mute: { type: "array", maxItems: 50, items: { type: "string" }, description: "Task ids whose `done` news is dropped; a branch or helper session mutes its whole task." },
                    unmute: { type: "array", maxItems: 50, items: { type: "string" }, description: "Task ids to stop muting." },
                  },
                },
                chat: {
                  type: "object",
                  additionalProperties: false,
                  minProperties: 1,
                  description: "Replaces the chat apps of each kind named.",
                  properties: {
                    needs_you: { type: "array", items: { type: "string", enum: CHATS } },
                    done: { type: "array", items: { type: "string", enum: CHATS } },
                    shared: { type: "array", items: { type: "string", enum: CHATS } },
                  },
                },
              },
            },
      responses: { "200": OK},
    },
  },
  agent: true,
  teach: "Change when things reach this person (PATCH /notification-preferences), naming only what changes. popup: always pops up in the app or as a system notification, away only while the app is not in front, " +
      "never leaves it in the rail. Changes the person's own choices on every device, so do it when they ask. Answers every choice.",
  clients: ["web", "mac"],
});

export const notificationPreferences = { read: readOperation, update: updateOperation };

export const NOTIFICATION_PREFERENCE_OPERATIONS: AnyOperation[] = [readOperation, updateOperation];

export const NOTIFICATION_PREFERENCES_GROUP = operationGroup({
  host: "asteroids",
  prefix: "/notification-preferences",
  operations: NOTIFICATION_PREFERENCE_OPERATIONS,
  exceptions: [],
});

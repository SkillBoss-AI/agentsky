// TS mirror of `py/agent/core/src/agent/core/events.py` — the session-events
// envelope. The chat-proxy validates the developer request with this schema,
// the OpenAPI document renders it, and the pod validates the forwarded body
// with the Python twin. Keep the two in lock-step; never let them drift.

import { z } from "zod";
import { interactionModeSchema } from "./interaction-mode";

export const textBlockSchema = z.object({ type: z.literal("text"), text: z.string().min(1) }).strict();

export const base64SourceSchema = z
  .object({ type: z.literal("base64"), media_type: z.string().min(1), data: z.string().min(1) })
  .strict();
export const urlSourceSchema = z.object({ type: z.literal("url"), url: z.string().min(1) }).strict();
export const fileSourceSchema = z.object({ type: z.literal("file"), file_id: z.string().min(1) }).strict();
export const plainTextSourceSchema = z
  .object({ type: z.literal("text"), media_type: z.literal("text/plain").default("text/plain"), data: z.string().min(1) })
  .strict();

export const imageSourceSchema = z.discriminatedUnion("type", [base64SourceSchema, urlSourceSchema, fileSourceSchema]);
export const documentSourceSchema = z.discriminatedUnion("type", [
  base64SourceSchema,
  plainTextSourceSchema,
  urlSourceSchema,
  fileSourceSchema,
]);

export const imageBlockSchema = z.object({ type: z.literal("image"), source: imageSourceSchema }).strict();
export const documentBlockSchema = z
  .object({
    type: z.literal("document"),
    source: documentSourceSchema,
    title: z.string().nullish(),
    context: z.string().nullish(),
  })
  .strict();

export const contentBlockSchema = z.discriminatedUnion("type", [textBlockSchema, imageBlockSchema, documentBlockSchema]);

/** `run_id` sends the message to that run of the Session, one an Agent was admitted to (`POST /runs` with `agent_id`),
 *  instead of the Session's own turn. Only a Session on the runs protocol takes it. */
export const userMessageEventSchema = z
  .object({ type: z.literal("user.message"), content: z.array(contentBlockSchema).min(1), interaction_mode: interactionModeSchema.nullish(),
    run_id: z.string().trim().min(1).max(200).optional() })
  .strict();
export const systemMessageEventSchema = z
  .object({ type: z.literal("system.message"), content: z.array(textBlockSchema).min(1).max(1000) })
  .strict();
/** `immediate` (the default) stops the open run now. `save` asks the run to stop
 *  starting new work, save what it has and end itself, and stops it only when
 *  that takes longer than the platform's grace window. */
export const interruptModeSchema = z.enum(["immediate", "save"]);
/** `run_id` stops one run of the Session; `all` stops every active run (Session owner and workspace owner/admin
 *  only). Neither stops the caller's own active run, else the Session's turn. */
export const userInterruptEventSchema = z
  .object({ type: z.literal("user.interrupt"), mode: interruptModeSchema.optional(),
    run_id: z.string().trim().min(1).max(200).optional(), all: z.boolean().optional() })
  .strict()
  .refine(event => !(event.run_id && event.all), "Name one run_id or all, not both.")
  .refine(event => !(event.mode === "save" && (event.run_id || event.all)), "A save stop applies to the Session's turn only.");

export const sessionEventSchema = z.discriminatedUnion("type", [
  userMessageEventSchema,
  systemMessageEventSchema,
  userInterruptEventSchema,
]);

export const MAX_EVENTS_PER_REQUEST = 50;

/** A system.message must be the last event and directly follow a user.message. */
export function systemPlacementError(events: { type: string }[]): string | null {
  for (let i = 0; i < events.length; i += 1) {
    if (events[i].type !== "system.message") continue;
    if (i !== events.length - 1) return "system.message must be the last event in the request";
    if (i === 0 || events[i - 1].type !== "user.message") {
      return "system.message must immediately follow a user.message";
    }
  }
  return null;
}

export const sendEventsSchema = z
  .object({ events: z.array(sessionEventSchema).min(1).max(MAX_EVENTS_PER_REQUEST), requireIdle: z.boolean().optional() })
  .strict()
  .superRefine((body, ctx) => {
    const error = systemPlacementError(body.events);
    if (error) ctx.addIssue({ code: "custom", message: error, path: ["events"] });
    if (body.requireIdle && (body.events[0]?.type !== "user.message"
      || body.events.filter(event => event.type === "user.message").length !== 1
      || body.events.some(event => event.type === "user.interrupt"))) {
      ctx.addIssue({ code: "custom", message: "requireIdle accepts one user.message and an optional system.message", path: ["events"] });
    }
  });

export type TextBlock = z.infer<typeof textBlockSchema>;
export type ImageBlock = z.infer<typeof imageBlockSchema>;
export type DocumentBlock = z.infer<typeof documentBlockSchema>;
export type ContentBlock = z.infer<typeof contentBlockSchema>;
export type FileSource = z.infer<typeof fileSourceSchema>;
export type UserMessageEvent = z.infer<typeof userMessageEventSchema>;
export type SystemMessageEvent = z.infer<typeof systemMessageEventSchema>;
export type UserInterruptEvent = z.infer<typeof userInterruptEventSchema>;
export type InterruptMode = z.infer<typeof interruptModeSchema>;
export type SessionEvent = z.infer<typeof sessionEventSchema>;
export type SendEvents = z.infer<typeof sendEventsSchema>;

/** The text blocks of a content list joined the way the pod's `user_text` joins them. */
export function textOfContent(blocks: ContentBlock[]): string {
  return blocks
    .map((b) => (b.type === "text" ? b.text : ""))
    .filter(Boolean)
    .join(" ")
    .trim();
}

/** The id a pod names a message by: what the host persisted the inbound row
 *  under, and the prefix of every status mark the run produces. Also a
 *  directory name on the pod, hence the alphabet; `:` is admitted for the ids
 *  a host names itself (a goal continuation is `goal:<goal>:<iteration>`). */
export const podMessageIdSchema = z.string().regex(/^[A-Za-z0-9._:-]{1,128}$/);

/** The body a pod receives for one turn: the message id, the user message and
 *  its trailing system message, plus the session's resources revision when it
 *  has any resources (the pod syncs its files when the revision moved). */
export const podTurnBodySchema = z
  .object({
    id: podMessageIdSchema.optional(),
    events: z.array(sessionEventSchema).min(1).max(2),
    resources_revision: z.number().int().min(1).optional(),
  })
  .refine(
    (body) =>
      body.events[0].type === "user.message" &&
      (body.events.length === 1 || body.events[1].type === "system.message"),
    { message: "a pod turn is one user.message optionally followed by one system.message" },
  );
export type PodTurnBody = z.infer<typeof podTurnBodySchema>;

// TS mirror of the canonical message model.
//
// SOURCE OF TRUTH: `py/` `agent.core.message` (pydantic). This file mirrors the
// wire JSON form (snake_case fields, discriminated on `type`) so gateways and
// the agent callback API can validate payloads without a `py/` round-trip.
// Keep it in lock-step with `py/`; never let it drift.

import {z} from 'zod';

// ---------------------------------------------------------------------------
// Message parts (discriminated union on `type`)
// ---------------------------------------------------------------------------

const basePart = z.object({
  /** Position of this part within its parent Message. */
  index: z.number().int().min(0),
});

export const textPartSchema = basePart.extend({
  type: z.literal('text'),
  text: z.string().default(''),
  stream_id: z.string().min(1).nullish(),
  stream_index: z.number().int().min(0).nullish(),
});

export const reasoningPartSchema = basePart.extend({
  type: z.literal('reasoning'),
  text: z.string().default(''),
  redacted: z.boolean().default(false),
  stream_id: z.string().min(1).nullish(),
  stream_index: z.number().int().min(0).nullish(),
});

export const toolCallPartSchema = basePart.extend({
  type: z.literal('tool_call'),
  call_id: z.string(),
  tool_name: z.string(),
  args: z.record(z.string(), z.unknown()).default({}),
  args_partial: z.string().nullish(),
});

export const toolResultPartSchema = basePart.extend({
  type: z.literal('tool_result'),
  call_id: z.string(),
  tool_name: z.string(),
  status: z.enum(['ok', 'error']).default('ok'),
  result: z.record(z.string(), z.unknown()).default({}),
});

export const filePartSchema = basePart.extend({
  type: z.literal('file'),
  name: z.string(),
  media_type: z.string(),
  uri: z.string().nullish(),
  data: z.string().nullish(), // base64
  size_bytes: z.number().int().min(0).nullish(),
});

export const imagePartSchema = basePart.extend({
  type: z.literal('image'),
  media_type: z.string(),
  uri: z.string().nullish(),
  data: z.string().nullish(), // base64
  alt: z.string().nullish(),
  width: z.number().int().min(0).nullish(),
  height: z.number().int().min(0).nullish(),
});

export const videoPartSchema = basePart.extend({
  type: z.literal('video'),
  media_type: z.string(),
  uri: z.string().nullish(),
  data: z.string().nullish(), // base64
  alt: z.string().nullish(),
  width: z.number().int().min(0).nullish(),
  height: z.number().int().min(0).nullish(),
  duration_ms: z.number().int().min(0).nullish(),
  size_bytes: z.number().int().min(0).nullish(),
  thumbnail_uri: z.string().nullish(),
});

export const statusPartSchema = basePart.extend({
  type: z.literal('status'),
  level: z.enum(['thinking', 'working', 'waiting', 'idle', 'done']),
  text: z.string().nullish(),
});

export const errorPartSchema = basePart.extend({
  type: z.literal('error'),
  code: z.string(),
  message: z.string(),
  retryable: z.boolean().default(false),
});

export const messagePartSchema = z.discriminatedUnion('type', [
  textPartSchema,
  reasoningPartSchema,
  toolCallPartSchema,
  toolResultPartSchema,
  filePartSchema,
  imagePartSchema,
  videoPartSchema,
  statusPartSchema,
  errorPartSchema,
]);

export type TextPart = z.infer<typeof textPartSchema>;
export type ReasoningPart = z.infer<typeof reasoningPartSchema>;
export type ToolCallPart = z.infer<typeof toolCallPartSchema>;
export type ToolResultPart = z.infer<typeof toolResultPartSchema>;
export type FilePart = z.infer<typeof filePartSchema>;
export type ImagePart = z.infer<typeof imagePartSchema>;
export type VideoPart = z.infer<typeof videoPartSchema>;
export type StatusPart = z.infer<typeof statusPartSchema>;
export type ErrorPart = z.infer<typeof errorPartSchema>;
export type MessagePart = z.infer<typeof messagePartSchema>;

// ---------------------------------------------------------------------------
// Messages
// ---------------------------------------------------------------------------

export const ROLES = ['user', 'agent', 'system'] as const;
export type Role = (typeof ROLES)[number];

export const messageSchema = z.object({
  id: z.string().min(1),
  role: z.enum(ROLES),
  /** ISO-8601, as serialized by the py model. */
  created_at: z.string(),
  parts: z.array(messagePartSchema).default([]),
  metadata: z.record(z.string(), z.unknown()).default({}),
});

export type Message = z.infer<typeof messageSchema>;

export function runMessageIdFromMetadata(metadata: unknown): string | undefined {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return undefined;
  const value = (metadata as Record<string, unknown>).runMessageId;
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

/** Builds a text-only message part list — the common case for gateways. */
export function textParts(text: string): MessagePart[] {
  return [{type: 'text', index: 0, text}];
}

/** Builds a canonical Message with id and timestamp filled in. */
export function buildMessage(role: Role, parts: MessagePart[]): Message {
  return {
    id: crypto.randomUUID().replaceAll('-', ''),
    role,
    created_at: new Date().toISOString(),
    parts,
    metadata: {},
  };
}

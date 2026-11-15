import { z } from "zod";

/** The requests the platform itself raises through a question. */
export const QUESTION_REQUEST_KINDS = ["connect_app", "connect_account", "spend", "start", "browser_handoff", "reflection", "confirm", "plugin_off"] as const;
export type QuestionRequestKind = (typeof QUESTION_REQUEST_KINDS)[number];

export const MAX_QUESTION_FILES = 20;

export const questionSchema = z.object({
  requestId: z.string().min(1),
  question: z.string().trim().min(1),
  options: z
    .array(
      z.object({
        id: z.string().min(1),
        label: z.string().trim().min(1),
        description: z.string().optional(),
      }),
    )
    .default([]),
  allowFreeText: z.boolean().default(true),
  allowMultiple: z.boolean().optional(),
  /** Explicit file input; absent questions keep their existing text/option behavior. */
  input: z.object({ type: z.literal("files"), multiple: z.boolean().optional() }).optional(),
  /** Authenticated platform user id; a share-link visitor cannot impersonate it. */
  requiredUserId: z.string().trim().min(1).optional(),
  /** Holds the current Goal until an authenticated answer is admitted. */
  blocksGoal: z.boolean().optional(),
  /** Informational deadline. Passing it never approves or answers the question. */
  dueAt: z.string().datetime({ offset: true }).optional(),
  /** Hard permission deadline; unlike dueAt, later answers are refused. */
  expiresAt: z.string().datetime({ offset: true }).optional(),
  /** The owner withdrew this question. Never a human answer or consent. */
  cancelledAt: z.string().datetime({ offset: true }).optional(),
  /** False when the request may only be answered where it was asked (a command waiting on the person's Mac),
   *  so a notification or a generic answer route offers no Allow or Deny for it. Absent means it may. */
  answerableRemotely: z.boolean().optional(),
  /** What the platform is asking for when the question is one of its own
   *  requests rather than an agent's free question. Absent on an ordinary question. */
  kind: z.enum(QUESTION_REQUEST_KINDS).optional(),
  /** What the request is about: the app to connect for `connect_app`, the vendor for `connect_account`, the agent's handle for `spend`, the rule that asks for `start`, the site the agent's browser is on for `browser_handoff`, the skill or lesson a finished task suggests changing for `reflection`, the tool an agent's held call is to for `confirm`, the plugin id to turn on for `plugin_off`. */
  subject: z.string().trim().min(1).max(200).optional(),
}).superRefine((value, context) => {
  if (value.input && value.kind) context.addIssue({ code: "custom", message: "File input cannot be combined with a platform request kind." });
  if (new Set(value.options.map((option) => option.id)).size !== value.options.length) {
    context.addIssue({ code: "custom", message: "Option identifiers must be unique." });
  }
  if (!value.options.length && !value.allowFreeText && value.input?.type !== "files") {
    context.addIssue({ code: "custom", message: "The question must allow an answer." });
  }
});

export type Question = z.infer<typeof questionSchema>;

/** The Session-stream events that report what became of a question other than an answer (RFC-0184 F29). They name
 *  the question by its request id and `<message>#<index>` id only, never its text or an answer. */
export const QUESTION_OUTCOME_EVENT_TYPES = ["question.expired", "question.withdrawn", "question.reassigned"] as const;
export type QuestionOutcomeEventType = (typeof QUESTION_OUTCOME_EVENT_TYPES)[number];

/** Whether a message id is one the platform reserves for a question-outcome mark (`<message>#<index>:question-<outcome>`). */
export function isQuestionOutcomeMarkId(id: string): boolean {
  return /#\d+:question-(expired|withdrawn|reassigned)$/.test(id);
}
export type QuestionReference = { sessionId: string; messageId: string; callId: string };
export type QuestionAnswer = { optionId: string } | { optionIds: string[] } | { text: string } | { fileIds: string[] };
export function questionDisposition(question: Question, now = Date.now()): "cancelled" | "expired" | null {
  if (question.cancelledAt) return "cancelled";
  return question.expiresAt && Date.parse(question.expiresAt) <= now ? "expired" : null;
}
// "support-view" is a read-only impersonation token that cannot POST messages
// (blocked at the HTTP layer in principal.ts). Listed here as defense-in-depth:
// even if a support-view-sourced row were somehow written, it cannot answer a
// human-gated question such as the off-tool approval card.
export const QUESTION_NON_ADMISSION_SOURCES = ["runtime", "actl", "proxy", "question-pending", "goal", "share", "delegated", "routine", "support-view"];

/** Pod callbacks, bookkeeping and anonymous input cannot certify human admission. */
export function isQuestionAdmissionSource(source: unknown): source is string {
  return typeof source === "string" && source.length > 0 && !QUESTION_NON_ADMISSION_SOURCES.includes(source);
}
/** Identifies native ACP questions whose tool result confirms delivery. */
export function isAcpQuestion(callId: string): boolean {
  return /^acp-question-[a-f0-9]{32}$/.test(callId);
}

/** Validates explicit answers; an option's position is never a selection. */
export function validateQuestionAnswer(question: Question, answer: QuestionAnswer): QuestionAnswer {
  if ("fileIds" in answer) {
    if (question.input?.type !== "files" || !answer.fileIds.length || answer.fileIds.length > MAX_QUESTION_FILES
      || (!question.input.multiple && answer.fileIds.length !== 1)
      || answer.fileIds.some(id => typeof id !== "string" || !/^file_[A-Za-z0-9_-]+$/.test(id))
      || new Set(answer.fileIds).size !== answer.fileIds.length)
      throw new Error("Choose the requested files.");
    return { fileIds: [...answer.fileIds] };
  }
  if ("optionIds" in answer) {
    if (!question.allowMultiple || !answer.optionIds.length || new Set(answer.optionIds).size !== answer.optionIds.length
      || answer.optionIds.some(id => !question.options.some(option => option.id === id)))
      throw new Error("Choose one or more available options.");
    return { optionIds: [...answer.optionIds] };
  }
  if ("optionId" in answer) {
    if (!question.options.some((option) => option.id === answer.optionId))
      throw new Error("Choose an available option.");
    return question.allowMultiple ? { optionIds: [answer.optionId] } : { optionId: answer.optionId };
  }
  if (question.input?.type === "files") throw new Error("Attach files to answer this question.");
  const text = answer.text.trim();
  if (!question.allowFreeText || !text) throw new Error("Enter an answer.");
  return { text };
}

/** Serializes selected labels through the existing question-answer message path. */
export function questionAnswerText(question: Question, answer: QuestionAnswer): string {
  if ("fileIds" in answer) return `${answer.fileIds.length} ${answer.fileIds.length === 1 ? "file" : "files"} attached.`;
  if ("text" in answer) return answer.text;
  const label = (id: string) => question.options.find(option => option.id === id)?.label ?? id;
  return "optionIds" in answer ? JSON.stringify(answer.optionIds.map(label)) : label(answer.optionId);
}

/** Restores and validates an answer from the existing question-answer message text. */
export function parseQuestionAnswerText(question: Question, text: string): QuestionAnswer {
  if (question.allowMultiple) {
    let labels: unknown;
    try {
      labels = JSON.parse(text);
    } catch {
      return validateQuestionAnswer(question, { text });
    }
    if (!Array.isArray(labels)) return validateQuestionAnswer(question, { text });
    if (labels.some(label => typeof label !== "string")) throw new Error("Choose available options.");
    const ids = labels.map(label => question.options.find(option => option.label === label)?.id);
    if (ids.some(id => id === undefined)) throw new Error("Choose available options.");
    return validateQuestionAnswer(question, { optionIds: ids as string[] });
  }
  const option = question.options.find(option => option.label === text);
  return validateQuestionAnswer(question, option ? { optionId: option.id } : { text });
}

const REPLY_MARKER = "\n\n<!-- ask_user_response_v1 ";
const replySchema = z.object({
  question: questionSchema,
  answer: z.union([z.object({ optionId: z.string() }), z.object({ optionIds: z.array(z.string()) }), z.object({ text: z.string() }), z.object({ fileIds: z.array(z.string()) })]),
});

export function questionReplyText(question: Question, input: QuestionAnswer): string {
  const answer = validateQuestionAnswer(question, input);
  const readable = `In response to "${question.question}" [${question.requestId}]:\n${questionAnswerText(question, answer)}`;
  return hasQuestionControls(question)
    ? `${readable}${REPLY_MARKER}${encodeURIComponent(JSON.stringify({ question: questionSchema.parse(question), answer }))} -->`
    : readable;
}

/** Untrusted wire input: the server must still compare this snapshot with its saved question. */
export function readControlledQuestionReply(text: string): { question: Question; answer: QuestionAnswer } | null {
  if (!text.startsWith('In response to "')) return null;
  const marker = text.lastIndexOf(REPLY_MARKER);
  if (marker < 0) return null;
  if (!text.endsWith(" -->")) throw new Error("Invalid question reply.");
  const parsed = replySchema.parse(JSON.parse(decodeURIComponent(text.slice(marker + REPLY_MARKER.length, -4))));
  if (!hasQuestionControls(parsed.question) || questionReplyText(parsed.question, parsed.answer) !== text)
    throw new Error("Invalid question reply.");
  return parsed;
}

/** Removes a valid reply envelope for presentation only; malformed or quoted text stays literal. */
export function questionReplyDisplayText(text: string): string {
  try {
    return readControlledQuestionReply(text) ? text.slice(0, text.lastIndexOf(REPLY_MARKER)) : text;
  } catch {
    return text;
  }
}

/** Splits a question reply, readable or controlled, into the question it
 *  quotes, its request id, and the answer the person gave, for presentation.
 *  Null for any text that is not a question reply. */
export function readQuestionReplyPresentation(text: string): { question: string; requestId: string; answer: string } | null {
  const match = /^In response to "([\s\S]*)" \[([^\]\n]+)\]:\n([\s\S]*)$/.exec(questionReplyDisplayText(text));
  return match ? { question: match[1], requestId: match[2], answer: match[3] } : null;
}

/** Restores an answer only for the exact question version the person saw. */
export function parseQuestionReplyText(question: Question, text: string): QuestionAnswer {
  if (hasQuestionControls(question)) {
    const controlled = readControlledQuestionReply(text);
    if (!controlled || JSON.stringify(controlled.question) !== JSON.stringify(questionSchema.parse(question)))
      throw new Error("This question has changed. Review it before answering.");
    return validateQuestionAnswer(question, controlled.answer);
  }
  let controlled;
  try { controlled = readControlledQuestionReply(text); } catch { controlled = null; }
  if (controlled) throw new Error("This question has changed.");
  const prefix = `In response to "${question.question}" [${question.requestId}]:\n`;
  if (!text.startsWith(prefix)) throw new Error("Answer does not belong to this question.");
  return parseQuestionAnswerText(question, text.slice(prefix.length));
}

export function hasQuestionControls(question: Question): boolean {
  return Boolean(question.input?.type === "files" || question.requiredUserId || question.blocksGoal || question.dueAt || question.expiresAt || question.cancelledAt);
}

/** Inline metadata in the existing question card, with no new status lifecycle. */
export function questionControlSummary(question: Question): string {
  return [question.blocksGoal ? "The goal waits for this answer." : "",
    question.dueAt ? `Reply due: ${new Date(question.dueAt).toISOString().replace("T", " ").replace(".000Z", " UTC")}. A late answer is still accepted.` : ""]
    .filter(Boolean).join(" ");
}

/** File replies bind every attached file to the answer; prose and remote URLs cannot stand in for uploads. */
export function questionAttachmentsMatch(answer: QuestionAnswer, parts: unknown): boolean {
  if (!("fileIds" in answer)) return true;
  if (!Array.isArray(parts)) return false;
  const files: string[] = [];
  for (const part of parts) {
    if (part?.type === "text") continue;
    if ((part?.type !== "image" && part?.type !== "document") || part.source?.type !== "file"
      || typeof part.source.file_id !== "string") return false;
    files.push(part.source.file_id);
  }
  return files.length === answer.fileIds.length && new Set(files).size === files.length
    && files.every((id, index) => answer.fileIds[index] === id);
}

/**
 * The one thing a person is waiting to give, in the four parts every card draws: who is waiting, what is needed, why
 * or by when, and the answer. Pure data and pure functions, no imports at run time: this file is copied to the Mac by
 * desktop/ui/scripts/sync-web-ask.js, and the server's `GET /v1/asks` builds its answer with {@link askOf}.
 */
import type { ActionItem, ActionItemAction, ActionItemKind } from "./action-items";

/** Who may answer an Ask: anyone holding the person's key, agents included, or the person only. */
export type AskAnsweredBy = "anyone" | "person";

/**
 * Who may answer each kind. Payments, signatures, plugin installs and every other approval, sign-ins, credentials and
 * billing are the person's own; a plain question, a Start, a to-do and an Open may be answered by an agent holding
 * the person's key.
 */
export const ASK_ANSWERED_BY: Record<ActionItemKind, AskAnsweredBy> = {
  question: "anyone",
  approval: "person",
  spend: "person",
  connect: "person",
  browser_handoff: "person",
  mention: "anyone",
  failure: "anyone",
  task: "anyone",
  todo: "anyone",
  document_proposal: "anyone",
  reconnect: "person",
  credits: "person",
  signature: "person",
  recording: "person",
  note: "anyone",
  reach: "person",
  computer_use: "person",
  disk: "person",
  update: "person",
};

/** The answer an Ask takes on the card itself. */
export type AskAnswer = {
  type: ActionItemAction["type"];
  label: string;
  answered_by: AskAnsweredBy;
  options: Array<{ id: string; label: string; description?: string }>;
  allow_free_text: boolean;
  files: { multiple?: boolean } | null;
  url: string | null;
};

/** One thing a person is waiting to give. */
export type Ask = {
  id: string;
  kind: ActionItemKind;
  who: { name: string; agent: string | null };
  need: string;
  detail: string | null;
  why: string | null;
  due_at: string | null;
  answer: AskAnswer;
  notice: { title: string; line: string };
  source: ActionItem["source"];
  created_at: string;
  updated_at: string;
};

/**
 * How a caller reads words: the readable chat name, and what is needed in one line, both from `notifications.ts`; and
 * `word`, which translates the fixed words of {@link ASK_COPY}. The server leaves `word` out and answers in English.
 */
export type AskReading = {
  chat: (title: string | null | undefined) => string | null;
  need: (line: string | null | undefined) => string | null;
  word?: (text: string) => string;
};

const fixed = (read: AskReading, text: string) => (read.word ? read.word(text) : text);

/** The fixed words an Ask may use, keyed by their English; the caller translates. */
export const ASK_COPY = {
  yourChat: "Your chat",
  workspace: "Your workspace",
  signature: "A signature request",
  thisMac: "This Mac",
  stopped: "It stopped before it finished",
  stoppedWithError: "Stopped with an error",
  waiting: "Waiting for your reply",
  openChat: "Open chat",
} as const;

/** Every state that waits on a person: a need, or a proposal waiting for Start. Running and finished work is not an Ask. */
export function isAsk(item: Pick<ActionItem, "state" | "primary_action">): boolean {
  return (item.state === "needs_you" || item.state === "proposed") && item.primary_action !== null;
}

const ACCOUNT: ReadonlySet<ActionItemKind> = new Set(["reconnect", "credits"]);
const MAC: ReadonlySet<ActionItemKind> = new Set(["recording", "note", "reach", "computer_use", "disk", "update"]);
const DOCUMENT: ReadonlySet<ActionItemKind> = new Set(["todo", "document_proposal", "signature"]);
const REQUEST: ReadonlySet<ActionItemKind> = new Set(["question", "approval", "spend", "connect", "browser_handoff"]);

function whoOf(item: ActionItem, read: AskReading, agent: string | null): string {
  if (ACCOUNT.has(item.kind)) return fixed(read, ASK_COPY.workspace);
  if (MAC.has(item.kind)) return fixed(read, ASK_COPY.thisMac);
  if (item.kind === "signature") return fixed(read, ASK_COPY.signature);
  const named = REQUEST.has(item.kind) || DOCUMENT.has(item.kind) ? item.detail : item.title;
  return read.chat(named) ?? agent ?? fixed(read, ASK_COPY.yourChat);
}

const SHORT = 120;
const oneSentence = (text: string) => text.length <= SHORT && !text.includes("\n") && !/[.?!。？！]\s*\S/.test(text.replace(/[.?!。？！]+$/, "")) && !/https?:\/\//.test(text);

function needOf(item: ActionItem, read: AskReading): { need: string; detail: string | null; why: string | null } {
  if (item.kind === "failure") return { need: fixed(read, ASK_COPY.stopped), detail: item.detail, why: read.need(item.detail) };
  if (item.kind === "mention" || item.kind === "task") {
    const said = read.need(item.detail);
    return { need: said ?? fixed(read, ASK_COPY.waiting), detail: said && said !== item.detail ? item.detail : null, why: null };
  }
  const asked = item.title.trim();
  const sentence = oneSentence(asked) ? asked : read.need(asked) ?? asked;
  const need = asked.startsWith(sentence) && /^[?？]/.test(asked.slice(sentence.length)) ? asked.slice(0, sentence.length + 1) : sentence;
  const why = ACCOUNT.has(item.kind) || item.kind === "signature" ? item.detail : null;
  return { need, detail: need !== asked ? asked : null, why };
}

/**
 * The Ask an action item is, or null when the item waits on nobody (it runs, it is done, or it has nothing to do).
 * `agent` names who asked when the caller knows it.
 */
export function askOf(item: ActionItem, read: AskReading, agent: string | null = null): Ask | null {
  const action = item.primary_action;
  if (!action || !isAsk(item)) return null;
  const name = whoOf(item, read, agent);
  const { need, detail, why } = needOf(item, read);
  return {
    id: item.id,
    kind: item.kind,
    who: { name, agent },
    need,
    detail,
    why,
    due_at: null,
    answer: {
      type: action.type,
      label: action.label,
      answered_by: action.requires_person ? "person" : ASK_ANSWERED_BY[item.kind],
      options: action.input?.options ?? [],
      allow_free_text: action.input?.allow_free_text ?? false,
      files: action.input?.files ?? null,
      url: action.url ?? item.source.url,
    },
    notice: { title: name, line: need },
    source: item.source,
    created_at: item.created_at,
    updated_at: item.updated_at,
  };
}

/**
 * The second line of a row under Needs you, on the web and the Mac: what is needed, or that it stopped. It is the row's
 * only sign that it waits on the person; no dot says so.
 */
export function askRowNeed(line: string | null | undefined, failed: boolean, read: AskReading["need"], translate: (word: string) => string = (word) => word): string {
  return read(line) ?? translate(failed ? ASK_COPY.stoppedWithError : ASK_COPY.waiting);
}

/** Which of the three forms a surface draws: the whole card in its chat, a short card in a list or pop-up, or words. */
export type AskForm = "full" | "compact" | "text";

/** What the compact card's buttons are: the answer on the card when it can be given there, else Open chat. At most two. */
export function askCompactActions(ask: Pick<Ask, "answer">, options: { person: boolean }): Array<{ kind: "option"; id: string; label: string } | { kind: "act"; label: string } | { kind: "open"; label: string }> {
  const { answer } = ask;
  const mine = answer.answered_by === "anyone" || options.person;
  if (answer.type === "answer") {
    if (!mine || answer.files || answer.allow_free_text || answer.options.length === 0 || answer.options.length > 2) return [{ kind: "open", label: ASK_COPY.openChat }];
    return answer.options.map((option) => ({ kind: "option" as const, id: option.id, label: option.label }));
  }
  if (answer.type === "open" || answer.type === "see") return [{ kind: "open", label: answer.label }];
  return mine ? [{ kind: "act", label: answer.label }] : [{ kind: "open", label: ASK_COPY.openChat }];
}

/** Newest first: what waits longest is not shouted, it is simply where it is. */
export function compareAsks(a: Pick<Ask, "id" | "updated_at">, b: Pick<Ask, "id" | "updated_at">): number {
  return b.updated_at.localeCompare(a.updated_at) || a.id.localeCompare(b.id);
}

/** The kinds of news a person chooses about. Every notice about work is one of these. */
export const NOTICE_KINDS = ["needs_you", "done", "shared"] as const;
export type NoticeKind = (typeof NOTICE_KINDS)[number];

/** When a kind pops up: with the app in front or not, only when the person is away from it, or never. */
export const POPUP_MODES = ["always", "away", "never"] as const;
export type PopupMode = (typeof POPUP_MODES)[number];

/** The chat apps a notice can also go to: the person's own direct chat there, once they connected it. */
export const NOTICE_CHATS = ["imessage", "slack", "telegram", "lark", "discord", "whatsapp"] as const;
export type NoticeChat = (typeof NOTICE_CHATS)[number];

/** What one person chose: when each kind pops up, whether it makes a sound, which kinds reach email and push, and which chat apps each kind also goes to. */
export type NoticeChoices = {
  popup: Record<NoticeKind, PopupMode>;
  sound: boolean;
  email: Record<NoticeKind, boolean>;
  push: Record<NoticeKind, boolean>;
  chat: Record<NoticeKind, NoticeChat[]>;
};

/** What a person who has never chosen gets. */
export const DEFAULT_NOTICE_CHOICES: NoticeChoices = {
  popup: { needs_you: "always", done: "away", shared: "always" },
  sound: true,
  email: { needs_you: true, done: false, shared: true },
  push: { needs_you: true, done: true, shared: true },
  chat: { needs_you: [], done: [], shared: [] },
};

export type NoticeTone = "default" | "info" | "success" | "warning" | "danger";

/** A kind's colour and how long its pop-up stays; 0 stays until it is opened or dismissed. No kind is coloured: where a pop-up sits and what it says tell the person it needs them. */
export const NOTICE_LOOK: Record<NoticeKind, { tone: NoticeTone; holdMs: number }> = {
  needs_you: { tone: "default", holdMs: 0 },
  done: { tone: "default", holdMs: 6000 },
  shared: { tone: "default", holdMs: 6000 },
};

/** How long the result of something the person just did stays: a neutral confirmation, or red for a failure. */
export const RESULT_HOLD_MS = 4000;

/** Where a notice opens: the chat it is about, a dialog already on screen, one Settings section or page, or the invitation link it carries. */
export type NoticeTarget = "chat" | "dialog" | "settings:plans" | "settings:billing" | "note" | "invite";

/**
 * How a row's email follows the person's choices. With none written, the kind's email choice governs it.
 * `own_switch`: it has its own turn-off link and row, and the kind's choice does not govern it.
 * `required`: a person must receive it, so no choice governs it and it carries no turn-off link; only an address that bounced or complained stops it.
 */
export type NoticeEmailRule = "own_switch" | "required";

/**
 * Everything that tells a person about work: one row per trigger. A new trigger is a new row here and nothing else decides how it reaches them.
 * `item` is the action-item kind the notice reports, named from the one list of action-item kinds; null for news that is no action item.
 * A row may report a kind for more than its own trigger (Mac pressure lists only a full disk); a kind may be reported by several rows.
 */
export const NOTICES = {
  question: { kind: "needs_you", opens: "chat", item: "question" },
  approval: { kind: "needs_you", opens: "chat", item: "approval" },
  spend: { kind: "needs_you", opens: "chat", item: "spend" },
  connect: { kind: "needs_you", opens: "chat", item: "connect" },
  browser_handoff: { kind: "needs_you", opens: "chat", item: "browser_handoff" },
  mention: { kind: "needs_you", opens: "chat", item: "mention" },
  assignment: { kind: "needs_you", opens: "chat", item: "mention" },
  failed: { kind: "needs_you", opens: "chat", item: "failure" },
  reconnect: { kind: "needs_you", opens: "settings:plans", item: "reconnect" },
  credits: { kind: "needs_you", opens: "settings:billing", item: "credits", email: "required" },
  workspace_credits: { kind: "needs_you", opens: "settings:billing", item: "credits", email: "own_switch" },
  mac_pressure: { kind: "needs_you", opens: "chat", item: "disk" },
  mac_moved: { kind: "needs_you", opens: "chat", item: null, tone: "default", holdMs: 6000 },
  mac_question: { kind: "needs_you", opens: "dialog", item: "reach" },
  finished: { kind: "done", opens: "chat", item: "task" },
  note_ready: { kind: "done", opens: "note", item: "note" },
  shared: { kind: "shared", opens: "chat", item: null },
  workspace_invite: { kind: "shared", opens: "invite", item: null, email: "required" },
} as const satisfies Record<string, { kind: NoticeKind; opens: NoticeTarget; item: string | null; tone?: NoticeTone; holdMs?: number; email?: NoticeEmailRule }>;

export type NoticeId = keyof typeof NOTICES;

/** The rows whose email no choice governs. A notice may skip the person's choices only by naming one of these. */
export type RequiredNoticeId = { [Id in NoticeId]: (typeof NOTICES)[Id] extends { email: "required" } ? Id : never }[NoticeId];

/** One trigger's colour, how long it stays, and where it opens. */
export function noticeLook(id: NoticeId): { kind: NoticeKind; opens: NoticeTarget; tone: NoticeTone; holdMs: number } {
  const notice: { kind: NoticeKind; opens: NoticeTarget; tone?: NoticeTone; holdMs?: number } = NOTICES[id];
  return { ...NOTICE_LOOK[notice.kind], ...notice };
}

/**
 * Which of a device's channels one notice takes. The one rule, on every device: a person looking at the very chat is
 * told nothing, in front of the app they get the pop-up, away from it the system notification, each as they chose.
 */
export function noticeDelivery(kind: NoticeKind, { choices, inFront, looking = false }: { choices: Pick<NoticeChoices, "popup" | "sound">; inFront: boolean; looking?: boolean }): { popup: boolean; system: boolean; sound: boolean } {
  const mode = choices.popup[kind];
  return {
    popup: mode === "always" && inFront && !looking,
    system: mode !== "never" && !inFront,
    sound: mode !== "never" && choices.sound,
  };
}

/** What a notification says once it was answered from the notification, or could not be: the same words on every device. */
export const NOTICE_ANSWER_LINES = {
  allow: "Allowed",
  deny: "Denied",
  reply: "Sent",
  already_answered: "Already answered",
  expired: "This request expired",
  not_sent: "Not sent. Open the chat to answer.",
} as const;

/** Fills a word's `{name}` slots; the default for callers that do not translate. */
export type NoticeTranslate = (word: string, values?: Record<string, string>) => string;
const fill: NoticeTranslate = (word, values = {}) => word.replace(/\{(\w+)\}/g, (slot, name: string) => values[name] ?? slot);

const URL_TEXT = /\bhttps?:\/\/[^\s<>"'()（）【】「」，。、；：！？]+/gi;
const RUN_STAMP_TEXT = /\s+[—–-]\s+\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?Z?$/;
const SENTENCE_END = /[.!?。！？](?=\s|$)|[。！？]/;
const CLAUSE_BREAK = /[,;:，；：、]\s*/g;
const CUT_TAIL = /\s*\S*…$/;

/** A URL as a person says it: its host. */
function hostOf(url: string): string {
  try {
    return new URL(url).host.replace(/^www\./, "");
  } catch {
    return "";
  }
}

/** One line of plain words: the first line that says something, Markdown marks and URLs reduced, spaces collapsed. */
function plainLine(text: string): string {
  const line = text.split("\n").map((entry) => entry.trim()).find(Boolean) ?? "";
  return line.replace(URL_TEXT, hostOf).replace(/^(?:#+|>)\s*/, "").replace(/`|\*\*|__/g, "").replace(/(^|\s)[*_]([^*_\s][^*_]*)[*_](?=[\s.,;:!?]|$)/g, "$1$2").replace(/\s+/g, " ").trim();
}

const wordChar = (char: string | undefined) => Boolean(char && /[\p{L}\p{N}./@-]/u.test(char) && !/[　-鿿＀-￯]/.test(char));

/**
 * Text no longer than `max`, cut where a reader expects a break: the end of the first sentence, then a clause, then
 * a space. Never inside a word, a host or a number; a cut ends in "…". Text without spaces (Chinese, Japanese) may
 * break between any two of its characters, but still not inside a Latin word.
 */
export function shortenAtWord(text: string, max: number): string {
  const whole = text.trim();
  if (whole.length <= max) return whole;
  const window = whole.slice(0, max);
  const floor = Math.floor(max / 3);
  let cut = -1;
  for (const match of window.matchAll(CLAUSE_BREAK)) if ((match.index ?? 0) >= floor) cut = match.index ?? 0;
  if (cut < 0) {
    const space = window.lastIndexOf(" ");
    if (space > 0) cut = space;
  }
  if (cut < 0) {
    cut = max - 1;
    while (cut > floor && wordChar(whole[cut - 1]) && wordChar(whole[cut])) cut--;
  }
  return `${whole.slice(0, cut).replace(/[\s,;:，；：、]+$/, "")}…`;
}

/**
 * A chat's title as a person reads it in a list or a notice: its first sentence, Markdown and URLs reduced (a URL
 * reads as its host), a run's time stamp dropped, cut at a word. Null when the title is empty, so the caller names
 * the chat another way.
 */
export function readableChatTitle(title: string | null | undefined, max = 60): string | null {
  const raw = (title ?? "").trim().replace(RUN_STAMP_TEXT, "");
  const line = plainLine(raw);
  const end = SENTENCE_END.exec(line);
  const sentence = end && end.index >= 8 ? line.slice(0, end.index).trim() : line;
  return sentence ? shortenAtWord(sentence, max) : null;
}

const HANDOFF = /^(?:the|your) agent needs you in its browser(?: on ([^\s:：—]+))?\s*[:：—-]\s*(.*)$/i;
const WAITING_WORDS = new Set(["An agent is waiting for you.", "Needs you"]);

/** What a notice or a Needs you row says is needed, with the kind of need it is. */
export type NoticeNeed = { kind: "browser" | "words"; text: string };

/**
 * What is needed, in one short line, from what the platform or an agent said: a browser hand-off becomes "Sign in to
 * Google in the agent's browser", anything else its first sentence, cut at a word and never inside a URL (a URL
 * reads as its host). A line someone else already cut ("…so the login is s…") loses its broken tail. Null when it
 * says nothing beyond "waiting for you".
 */
export function readableNeed(line: string | null | undefined, translate: NoticeTranslate = fill, max = 80): NoticeNeed | null {
  const said = plainLine((line ?? "").replace(/^\*\*|\*\*/g, "")).replace(CUT_TAIL, "").trim();
  if (!said || WAITING_WORDS.has(said)) return null;
  const handoff = HANDOFF.exec(said);
  if (handoff) {
    const [, site, reason = ""] = handoff;
    const step = reason.replace(/\s*[（(][^)）]*[)）]?/g, "").replace(/\s*Take over, finish that step.*$/i, "").split(/[.。!?！？;；]|\s+so\s+|\s+and then\s+|\s+then\s+/i)[0].trim();
    if (step.length >= 3 && step.length <= 48) return { kind: "browser", text: translate("{need} in the agent's browser", { need: step.replace(/^./, (first) => first.toUpperCase()) }) };
    return { kind: "browser", text: site ? translate("Finish a step in the agent's browser on {site}", { site }) : translate("Finish a step in the agent's browser") };
  }
  const end = SENTENCE_END.exec(said);
  const sentence = end && end.index >= 8 ? said.slice(0, end.index) : said.replace(/[.。]$/, "");
  return { kind: "words", text: shortenAtWord(sentence, max) };
}

/** The one action a notice offers, named by where it lands; null for a notice whose dialog is already on screen. */
export function noticeAction(opens: NoticeTarget): string | null {
  return { chat: "Open chat", note: "Open note", invite: "Open invitation", "settings:plans": "Open Settings", "settings:billing": "Open Settings", dialog: null }[opens];
}

/** Everything one notice says, the same on the pop-up and the system notification: who, then what is needed, then its action. */
export type NoticeWords = { id: NoticeId; title: string; line: string; action: string | null };

/**
 * The words of a notice about a chat, built one way for every kind. The title says who: the chat's readable name,
 * else its agent, else "Your chat"; never the request glued on. The line says what is needed in one short line
 * ("Sign in to Google in the agent's browser"); a finish says "Finished" or "Stopped" unless the caller gives its own
 * line. A browser hand-off told as a question takes its own row. `need` is what the platform or the agent said is
 * needed, never a line lifted from a reply; `translate` words the fixed parts.
 */
export function noticeWords(
  id: NoticeId,
  { chat = null, agent = null, need = null, stopped = false }: { chat?: string | null; agent?: string | null; need?: string | null; stopped?: boolean },
  translate: NoticeTranslate = fill,
): NoticeWords {
  const said = readableNeed(need, translate);
  const row: NoticeId = id === "question" && said?.kind === "browser" ? "browser_handoff" : id;
  const look = noticeLook(row);
  const title = readableChatTitle(chat, 48) ?? (agent?.trim() || translate("Your chat"));
  const line = look.kind === "needs_you"
    ? said?.text ?? translate(row === "failed" ? "Stopped with an error" : "Waiting for your reply")
    : look.kind === "shared" ? said?.text ?? translate("Shared with you")
    : stopped ? translate("Stopped") : said?.text ?? translate("Finished");
  const action = noticeAction(look.opens);
  return { id: row, title, line, action: action && translate(action) };
}

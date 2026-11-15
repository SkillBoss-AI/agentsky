/**
 * The next step a finished reply offers, read from the reply's own words: the harness gives none as data, so this
 * reads, conservatively, a section the reply ends with. Either a lead line ("Next steps", "Suggested next steps",
 * "下一步", "后续", "接下来…") followed by a list, or a last question offering to act ("Want me to …?", "Should I …?",
 * "要我…吗？", "需要我…吗？"), or a question asking the person to choose followed by two to five numbered options
 * ("你选哪种？ 1. … 2. …", "Which should I fix first: 1. … 2. …"), each option its own button. Anything else (a list in the middle of the reply, a list or question inside a code block,
 * a question with alternatives) offers nothing.
 *
 * The model is shared: this file is copied to the Mac by desktop/ui/scripts/sync-web-next-steps.js, and no framework
 * reads it but the two that draw it (React on the web, Preact on the Mac).
 */

/** One suggestion: the short words on its button and the whole message a click sends as the person's own. */
export type NextStep = { label: string; message: string };

/** A button under the reply: `send` sends `message` into this chat; `new-chat` opens a new chat with `message` in its composer. */
export type NextStepButton = { kind: "send" | "new-chat"; label: string; message: string };

/** The widest a button's label is, in Latin characters (a CJK character counts as two). */
export const NEXT_STEP_LABEL_MAX = 40;

const LIST_ITEM = /^(?:[-*+•]\s+|\d{1,2}[.)]\s+|\d{1,2}、\s*|[(（]\d{1,2}[)）]\s*)(.+)$/;
const LEAD_EN = /^(?:(?:suggested|possible|recommended|proposed|optional)\s+)?next\s+steps?\b[^.!?]{0,30}$/i;
const LEAD_ZH = /^(?:建议的?|可选的?)?(?:下一步|后续|接下来)[^。！？.!?]{0,16}$/;
const ASK_EN = /^(?:(?:do\s+you\s+)?want\s+me\s+to|would\s+you\s+like\s+me\s+to|should\s+i|shall\s+i)\s+(.+?)\s*\?$/i;
const ASK_ZH = /^(?:是否)?(?:需要|要不要|要|想让|希望)我(.+?)(?:吗|么|嘛)?\s*[？?]$/;
const ALTERNATIVES = /\s(?:or|vs\.?)\s|还是|或者/i;
const PRONOUNS_EN: Record<string, string> = { you: "me", your: "my", yours: "mine", yourself: "myself" };

function inline(text: string): string {
  return text
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/(\*\*|__)(.+?)\1/g, "$2")
    .replace(/(^|[^\w*])\*(?!\s)([^*]+?)\*(?!\w)/g, "$1$2")
    .replace(/\s+/g, " ")
    .trim();
}

function leadText(line: string): string {
  return inline(line.replace(/^\s*#{1,6}\s+/, "")).replace(/[:：]\s*$/, "").trim();
}

function isLead(line: string): boolean {
  const text = leadText(line);
  return LEAD_EN.test(text) || LEAD_ZH.test(text);
}

function width(text: string): number {
  let total = 0;
  for (const char of text) total += /[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦]/.test(char) ? 2 : 1;
  return total;
}

/** The words of a button: `text` cut to `max` (a CJK character counts as two), ending in "…" when cut. */
export function nextStepLabel(text: string, max = NEXT_STEP_LABEL_MAX): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (width(clean) <= max) return clean;
  let kept = "";
  for (const char of clean) {
    if (width(kept + char) > max - 1) break;
    kept += char;
  }
  return `${kept.trimEnd()}…`;
}

function proseAfterCode(text: string): string[] | null {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  let open = false;
  let after = 0;
  lines.forEach((line, index) => {
    if (/^\s*(?:```|~~~)/.test(line)) {
      open = !open;
      after = index + 1;
    }
  });
  if (open) return null;
  const tail = lines.slice(after);
  while (tail.length && !tail[tail.length - 1]!.trim()) tail.pop();
  return tail;
}

function stepFromItem(item: string): NextStep | null {
  const message = inline(item).replace(/[.。;；]\s*$/, "").trim();
  if (!message || message.length < 2) return null;
  return { label: nextStepLabel(message), message };
}

function listSteps(lines: string[]): NextStep[] {
  let end = lines.length;
  const last = lines[end - 1]?.trim() ?? "";
  if (last && !LIST_ITEM.test(last) && /[?？]$/.test(last)) {
    end -= 1;
    while (end > 0 && !lines[end - 1]!.trim()) end -= 1;
  }
  const items: string[] = [];
  let index = end - 1;
  let pending: string[] = [];
  for (; index >= 0; index -= 1) {
    const line = lines[index]!;
    if (!line.trim()) continue;
    if (/^\s{2,}|^\t/.test(line)) {
      if (!LIST_ITEM.test(line.trim())) pending.unshift(line.trim());
      continue;
    }
    const match = LIST_ITEM.exec(line.trim());
    if (!match) break;
    items.unshift([match[1]!, ...pending].join(" "));
    pending = [];
  }
  if (!items.length || pending.length || index < 0 || !isLead(lines[index]!)) return [];
  return items.map(stepFromItem).filter((step): step is NextStep => step !== null).slice(0, 2);
}

function lastSentence(line: string): string {
  const text = inline(line);
  const parts = text.split(/(?<=[.!?])\s+|(?<=[。！？])/).map((part) => part.trim()).filter(Boolean);
  return parts[parts.length - 1] ?? "";
}

function questionStep(lines: string[]): NextStep | null {
  const last = lines[lines.length - 1]?.trim() ?? "";
  if (!last || LIST_ITEM.test(last) || /^#/.test(last)) return null;
  const sentence = lastSentence(last);
  if (ALTERNATIVES.test(sentence)) return null;
  const en = ASK_EN.exec(sentence);
  if (en) {
    const action = en[1]!.replace(/\b(you|your|yours|yourself)\b/gi, (word) => {
      const swapped = PRONOUNS_EN[word.toLowerCase()]!;
      return word[0] === word[0]!.toUpperCase() ? swapped[0]!.toUpperCase() + swapped.slice(1) : swapped;
    }).replace(/[\s,;:]+$/, "");
    if (!action) return null;
    return { label: nextStepLabel(action[0]!.toUpperCase() + action.slice(1)), message: `Yes, ${action}` };
  }
  const zh = ASK_ZH.exec(sentence);
  if (zh) {
    const action = zh[1]!.replace(/[你您]/g, "我").replace(/[，,、\s]+$/, "").trim();
    if (!action) return null;
    return { label: nextStepLabel(action), message: `好的，${action}` };
  }
  return null;
}

const NUMBERED = /^(?:\d{1,2}[.)]\s+|\d{1,2}、\s*|[(（]\d{1,2}[)）]\s*)(.+)$/;
const ASKS_CHOICE = /[?？]\s*$|(?:which|choose|pick|prefer|option)\b.*[:：]\s*$|(?:哪|选|挑).*[:：]\s*$/i;
const PICK = /哪|选|挑|\b(?:which|choose|pick|prefer)\b/i;
/** The most options a choice offers as buttons. */
export const CHOICES_MAX = 5;

/** The words that name an option: its text before a colon or dash that explains it, or all of it. */
function optionHead(item: string): string {
  const text = inline(item).replace(/[.。;；]\s*$/, "").trim();
  const head = text.split(/\s*[:：]\s+|\s*[:：](?=\S)|\s+[—–-]\s+|——/)[0]!.trim();
  return head.length >= 1 ? head : text;
}

/**
 * The options a reply asks the person to choose between: a question (or "which …:") line, then a numbered list of
 * two to five options, and at most a closing question after it. A click sends "<n>. <option>", so the agent reads
 * both the number and the words.
 */
function choiceSteps(lines: string[]): NextStep[] {
  let end = lines.length;
  const last = lines[end - 1]?.trim() ?? "";
  const closing = Boolean(last) && !NUMBERED.test(last) && /[?？]$/.test(last);
  if (closing) {
    end -= 1;
    while (end > 0 && !lines[end - 1]!.trim()) end -= 1;
  }
  const items: string[] = [];
  let index = end - 1;
  for (; index >= 0; index -= 1) {
    const line = lines[index]!;
    if (!line.trim()) continue;
    if (/^\s{2,}|^\t/.test(line)) continue;
    const match = NUMBERED.exec(line.trim());
    if (!match) break;
    items.unshift(match[1]!);
  }
  if (items.length < 2 || items.length > CHOICES_MAX || index < 0) return [];
  const lead = inline(lines[index]!.replace(/^\s*#{1,6}\s+/, ""));
  const picks = closing && PICK.test(last) && !ASK_EN.test(last) && !ASK_ZH.test(last);
  if (isLead(lines[index]!) || !(ASKS_CHOICE.test(lead) || picks)) return [];
  return items.map((item, at) => {
    const head = optionHead(item);
    return head ? { label: nextStepLabel(head), message: `${at + 1}. ${head}` } : null;
  }).filter((step): step is NextStep => step !== null);
}

/** The suggestions `reply` ends with (at most two), the options it asks the person to choose between (at most five), or none when it does not clearly end with either. */
export function nextSteps(reply: string): NextStep[] {
  const lines = proseAfterCode(reply ?? "");
  if (!lines || !lines.length) return [];
  const chosen = choiceSteps(lines);
  if (chosen.length) return chosen;
  const listed = listSteps(lines);
  if (listed.length) return listed;
  const asked = questionStep(lines);
  return asked ? [asked] : [];
}

/**
 * The buttons under a finished reply: two suggestions are two sends; one is a send and a `new-chat` button that
 * starts a new chat with the same message in its composer. None when the reply offers nothing.
 */
export function nextStepButtons(reply: string): NextStepButton[] {
  const steps = nextSteps(reply);
  if (!steps.length) return [];
  if (steps.length > 1) return steps.map((step) => ({ kind: "send", ...step }));
  return [{ kind: "send", ...steps[0]! }, { kind: "new-chat", ...steps[0]! }];
}

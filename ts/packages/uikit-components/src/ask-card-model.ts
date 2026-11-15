/**
 * What the one Ask card is doing, as plain data: the web's React card and the
 * Mac's Preact card read these answers and only draw them. Words and answer
 * endpoints stay with the caller. No framework, no imports: this file is
 * copied to the Mac by desktop/ui/scripts/sync-web-ask-card-model.js.
 */

/** The four ways a person answers, or no form at all. */
export type AskCardFormName = "options" | "fill" | "file" | "confirm" | null;

/** A value a card draws as a line: nothing, `false` and the empty string are all no line. */
export function askHasLine(value: unknown): boolean {
  return value != null && value !== false && value !== "";
}

/** A title too long to read in one glance folds behind "Show more". */
export function askTitleFolds(title: string): boolean {
  return title.length > 280 || title.split("\n").length > 4;
}

/** A fill form's field and buttons are held while the card is disabled or the answer is on its way. */
export function askFillLocked(state: { disabled?: boolean; busy?: boolean }): boolean {
  return Boolean(state.disabled || state.busy);
}

/** Whether a fill form can submit: unlocked, the caller's gate open, and something typed. */
export function askFillCanSubmit(state: { value: string; disabled?: boolean; busy?: boolean; submitDisabled?: boolean }): boolean {
  return !askFillLocked(state) && !state.submitDisabled && Boolean(state.value.trim());
}

/** Whether a button is held by the card or by itself. */
export function askActionDisabled(cardDisabled: boolean | undefined, action: { disabled?: boolean; busy?: boolean }): boolean {
  return Boolean(cardDisabled || action.disabled || action.busy);
}

/** The picks after one option is ticked or unticked. `checked` is the new state when the caller already knows it. */
export function askTogglePick(picks: readonly string[], value: string, checked: boolean = !picks.includes(value)): string[] {
  const others = picks.filter((pick) => pick !== value);
  return checked ? [...others, value] : others;
}

/** What the card body shows: the given answer replaces the form. */
export function askBody(answer: unknown, form: AskCardFormName): AskCardFormName | "answer" {
  return askHasLine(answer) ? "answer" : form;
}

/** A card's place in its life: waiting for a person, answered, or closed without an answer. */
export type AskLifecycle = "open" | "answered" | "closed";

/** Answered wins over closed, and closed over open. */
export function askLifecycle(state: { answer: unknown; closed: unknown }): AskLifecycle {
  return askHasLine(state.answer) ? "answered" : askHasLine(state.closed) ? "closed" : "open";
}

/** Whether a question's deadline has passed, by its flag or its timestamp. */
export function askExpired(question: { expired?: boolean; expiresAt?: string | null }, now: number): boolean {
  return Boolean(question.expired || (typeof question.expiresAt === "string" && Date.parse(question.expiresAt) <= now));
}

/** Why a question can no longer be answered, or null while it can. */
export function askClosure(question: { cancelled?: boolean; expired?: boolean; expiresAt?: string | null }, now: number): "cancelled" | "expired" | null {
  if (question.cancelled) return "cancelled";
  return askExpired(question, now) ? "expired" : null;
}

const MAX_TIMER_MS = 2_147_483_647;

/** How long to wait before re-reading a deadline, clamped to what a timer can hold; null when there is nothing to wait for. */
export function askDeadlineDelay(expiresAt: string | null | undefined, now: number): number | null {
  const at = typeof expiresAt === "string" ? Date.parse(expiresAt) : Number.NaN;
  const delay = at - now;
  return delay > 0 ? Math.min(delay, MAX_TIMER_MS) : null;
}

/** Where a spend, start or reflection request stands. */
export type AskSpendStatus = "idle" | "sending" | "confirm" | "raise" | "approve" | "decline" | "undo" | "closed";

const SPEND_ANSWERED: ReadonlySet<string> = new Set(["confirm", "raise", "approve", "decline", "undo", "closed"]);

/** A spend request closes on any answer given here, or when the conversation already closed it. */
export function askSpendClosed(status: AskSpendStatus, alreadyClosed: boolean): boolean {
  return alreadyClosed || SPEND_ANSWERED.has(status);
}

/** The answer an option sends: every option that is not an approval declines. */
export function askSpendAnswer(optionId: string): "confirm" | "raise" | "approve" | "undo" | "decline" {
  return optionId === "confirm" || optionId === "raise" || optionId === "approve" || optionId === "undo" ? optionId : "decline";
}

/** Declining and undoing are the quiet button. */
export function askSpendSecondary(optionId: string): boolean {
  return optionId === "decline" || optionId === "undo";
}

/** A refusal that means the request is over rather than that it should be retried. */
export function askSpendTerminalRefusal(reflection: boolean, code: string | null | undefined): boolean {
  return reflection && ["stale_target", "not_pending", "not_found"].includes(code ?? "");
}

/** Which sentence a spend request's status line says; the caller words it. Null is no line. */
export type AskSpendLine = "undone" | "approved" | "dismissed" | "raised" | "confirmed" | "declined" | "closed" | "saving" | "prompt" | null;

/**
 * The status line of a spend, start or reflection request. `undoable` keeps a
 * still-open undo card silent; `prompting` asks for the prompt line while
 * nothing has happened yet.
 */
export function askSpendLine(state: { status: AskSpendStatus; closed: boolean; reflection?: boolean; undoable?: boolean; prompting?: boolean }): AskSpendLine {
  const { status, closed, reflection = false, undoable = false, prompting = false } = state;
  if (status === "undo") return "undone";
  if (undoable && !closed) return null;
  if (status === "approve") return "approved";
  if (status === "decline" && reflection) return "dismissed";
  if (status === "raise") return "raised";
  if (status === "confirm") return "confirmed";
  if (status === "decline") return "declined";
  if (closed) return "closed";
  if (status === "sending") return "saving";
  return prompting ? "prompt" : null;
}

/** Every option of a connect request other than Connected itself. */
export function askConnectOthers<Option extends { id: string }>(options: readonly Option[]): Option[] {
  return options.filter((option) => option.id !== "connected");
}

/** The connection a connect request asks to repair (its `reconnect:<connection id>` option), or null when it asks to
 *  connect an app. Its action reconnects exactly that connection, `POST /v1/plugins/app:{app}/add {connection_id}`,
 *  instead of adding a second one. */
export function askReconnect<Option extends { id: string }>(options: readonly Option[]): { option: Option; connectionId: string } | null {
  const option = options.find((candidate) => candidate.id.startsWith("reconnect:"));
  return option ? { option, connectionId: option.id.slice("reconnect:".length) } : null;
}

/** Whether a file request's controls are held. */
export function askFileLocked(state: { busy?: boolean; sending?: boolean; closed?: unknown; controlled?: unknown; answer?: unknown; readOnly?: boolean; sessionId?: string | null }): boolean {
  return Boolean(state.busy || state.sending || state.closed || state.controlled || askHasLine(state.answer) || state.readOnly || !state.sessionId);
}

/** Which part of a credential request is drawn. */
export type AskSecretView = "sent" | "stored" | "read-only" | "skipped" | "fill";

/** The Mac's reading of a credential request, from where its value has got to. */
export function askSecretView(state: { phase: "pending" | "stored" | "sent"; readOnly?: boolean; skipped?: boolean }): AskSecretView {
  if (state.phase === "sent") return "sent";
  if (state.phase === "stored") return "stored";
  if (state.readOnly) return "read-only";
  return state.skipped ? "skipped" : "fill";
}

/** Whether a credential field is held: the chat is busy, the value is being saved, no vault can take it, or its name is taken. */
export function askSecretLocked(state: { busy?: boolean; saving?: boolean; vaultAvailable?: boolean; taken?: boolean }): boolean {
  return Boolean(state.busy || state.saving || !state.vaultAvailable || state.taken);
}

/** Who a question waits for, as the reader sees it: them, anyone, or another person (F29: one user or anyone). */
export type AskAddressee = "you" | "anyone" | "someone-else";

/** A question addressed to someone other than the reader is theirs to answer; an unknown reader is not told otherwise. */
export function askAddressee(requiredUserId: string | null | undefined, viewerUserId: string | null | undefined): AskAddressee {
  if (!requiredUserId) return "anyone";
  if (!viewerUserId || requiredUserId === viewerUserId) return "you";
  return "someone-else";
}

/** An open question addressed to someone else reads as waiting for them, without a form. */
export function askReadOnlyWaiting(state: { addressee: AskAddressee; open: boolean }): boolean {
  return state.open && state.addressee === "someone-else";
}

/**
 * Who may withdraw an open question (F29): the person whose run asked it, the Session owner, or a workspace
 * owner/admin. The server enforces it; this decides whether the card offers Withdraw.
 */
export function askMayWithdraw(state: { viewerUserId: string | null | undefined; askerUserId?: string | null; sessionOwnerId?: string | null; workspaceRole?: string | null }): boolean {
  const viewer = state.viewerUserId;
  if (!viewer) return false;
  return viewer === state.askerUserId || viewer === state.sessionOwnerId || state.workspaceRole === "owner" || state.workspaceRole === "admin";
}

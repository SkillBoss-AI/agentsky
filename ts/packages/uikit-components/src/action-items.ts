/** Where something stands for a person. Every client shows one of these and no other. */
export const ACTION_ITEM_STATES = ["needs_you", "working", "proposed", "done"] as const;
export type ActionItemState = (typeof ACTION_ITEM_STATES)[number];

export const ACTION_ITEM_KINDS = [
  "question", "approval", "spend", "connect", "browser_handoff", "mention", "failure", "task", "todo",
  "document_proposal", "reconnect", "credits", "signature",
  "recording", "note", "reach", "computer_use", "disk", "update",
] as const;
export type ActionItemKind = (typeof ACTION_ITEM_KINDS)[number];

export type ActionItemSource = { type: "session" | "document" | "mac" | "workspace"; id: string; url: string | null };

export type ActionItemInput = {
  options: Array<{ id: string; label: string; description?: string }>;
  allow_free_text: boolean;
  files?: { multiple?: boolean };
  expected_question?: unknown;
};

/** The one thing to do about an item. `requires_person` means an agent's key cannot run it. */
export type ActionItemAction = {
  type: "answer" | "start" | "see" | "complete" | "open";
  label: string;
  requires_person: boolean;
  input?: ActionItemInput;
  url?: string;
};

export type ActionItem = {
  id: string;
  kind: ActionItemKind;
  title: string;
  detail: string | null;
  source: ActionItemSource;
  state: ActionItemState;
  primary_action: ActionItemAction | null;
  created_at: string;
  updated_at: string;
};

const RANK: Record<ActionItemState, number> = { needs_you: 0, working: 1, proposed: 2, done: 3 };

/** Needs you first, then running, proposed and done, newest first within each. */
export function compareActionItems(a: Pick<ActionItem, "id" | "state" | "updated_at">, b: Pick<ActionItem, "id" | "state" | "updated_at">): number {
  return RANK[a.state] - RANK[b.state] || b.updated_at.localeCompare(a.updated_at) || a.id.localeCompare(b.id);
}

/** What a rail row shows for its items: the strongest of them. A proposal is not shown. */
export function railState(items: ReadonlyArray<Pick<ActionItem, "state">>): Exclude<ActionItemState, "proposed"> | null {
  const shown = items.map(item => item.state).filter((state): state is Exclude<ActionItemState, "proposed"> => state !== "proposed");
  return shown.sort((a, b) => RANK[a] - RANK[b])[0] ?? null;
}

/** The one vocabulary of Status, for every list of items. */
export const ACTION_ITEM_STATE_LABELS: Record<ActionItemState, string> = { needs_you: "Needs you", working: "Running", proposed: "Proposed", done: "Done" };

export const ACTION_ITEM_LIST_COPY = {
  title: "Needs you",
  failed: "Some of this could not be loaded. Try again.",
  retry: "Try again",
  actionFailed: "That did not work. Try again.",
  person: "Waiting for you",
} as const;

/**
 * Whether a kind of item belongs on a to-do list above its document to-dos. The to-dos it already lists are left out,
 * and so is a run that stopped: that is its chat's own row (Needs you in the rail, "Stopped with an error"), not a
 * thing to do.
 */
export function onTodoList(kind: string): boolean {
  return kind !== "todo" && kind !== "failure";
}

/** What a to-do list shows above its document to-dos: what stands now, of the kinds `onTodoList` keeps. */
export function listedActionItems<T extends Pick<ActionItem, "id" | "kind" | "state" | "updated_at">>(items: readonly T[]): T[] {
  return items.filter(item => onTodoList(item.kind) && item.state !== "done").sort(compareActionItems);
}

/** Whether a read left out something `listedActionItems` would show. Document to-dos are listed on their own, so missing them leaves this list whole. */
export function actionItemListIncomplete(partial: readonly string[] | undefined): boolean {
  return (partial ?? []).some(part => part !== "todos");
}

/** What pressing an item's button does: run it, or go to where it can be done. An answer takes the question's own card. */
export function actionItemPress(item: Pick<ActionItem, "primary_action">): "act" | "go" | null {
  const action = item.primary_action;
  if (!action) return null;
  return action.type === "answer" || action.type === "open" ? "go" : "act";
}

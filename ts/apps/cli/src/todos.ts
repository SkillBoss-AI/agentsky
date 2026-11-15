// To-dos from the checklist items of the person's Library documents
// (/v1/library/todos), served by ast-agent-use like the rest of the Library.
import { api } from "./api.js";

export type DocTodo = {
  id: string; text: string; done: boolean; assignee: string | null; forAgent: boolean; mine: boolean;
  due: string | null; overdue: boolean; line: number;
  source: { id: string; name: string; owned: boolean; workspace: { name: string } | null };
};

export type TodoQuery = { scope?: "mine" | "workspace"; status?: "open" | "done" | "all"; due?: string; source?: string; cursor?: string; today?: string };

/** The to-dos as Library › todos lists them; the reader's date decides overdue. */
export async function listTodos(query: TodoQuery = {}): Promise<{ todos: DocTodo[]; sources: { id: string; name: string; open: number; total: number }[]; truncated: boolean; next_cursor: string | null; sources_partial: boolean; unavailable_sources: { id: string; code: string }[]; unavailable_source_count: number }> {
  const today = query.today ?? new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
  const params = new URLSearchParams(Object.entries({ ...query, today }).filter((entry): entry is [string, string] => Boolean(entry[1])));
  return api("GET", `/library/todos?${params}`);
}

/** Ticks or unticks one to-do, which saves a new version of its document. */
export async function setTodoDone(id: string, done: boolean): Promise<{ todo: DocTodo; revision: string }> {
  return api("PATCH", `/library/todos/${encodeURIComponent(id)}`, { done });
}

/** One line per to-do: id, checkbox, text, assignee, due date and where it is. */
export function renderTodo(todo: DocTodo): string {
  const facts = [todo.assignee ? `@${todo.assignee}` : null, todo.due ? (todo.overdue ? `${todo.due} overdue` : todo.due) : null, `${todo.source.name}:${todo.line}`].filter(Boolean).join("  ");
  return `${todo.id}  [${todo.done ? "x" : " "}] ${todo.text}  ${facts}`;
}

// sky task find-email / attach-email — bring a Gmail thread into a task's files (GET|POST /tasks/{id}/email-threads).
import { api } from "./api.js";

export type EmailThread = { id: string; subject: string; from: string | null; date: string | null; snippet: string; messages: number };
export type EmailConnection = { id: string; label: string; shared_by: string | null };
export type AttachedEmail = { task_id: string; thread_id: string; subject: string; messages: number; file: { path: string }; changed: boolean };

export async function findTaskEmailThreads(taskRef: string, query: string, connectionId?: string): Promise<{ connection: EmailConnection; connections: EmailConnection[]; threads: EmailThread[] }> {
  const params = new URLSearchParams();
  if (query) params.set("q", query);
  if (connectionId) params.set("connection_id", connectionId);
  return api("GET", `/tasks/${encodeURIComponent(taskRef)}/email-threads${params.size ? `?${params}` : ""}`);
}

export async function attachTaskEmail(taskRef: string, thread: string, connectionId?: string): Promise<AttachedEmail> {
  return (await api<{ attached: AttachedEmail }>("POST", `/tasks/${encodeURIComponent(taskRef)}/email-threads`, { thread, ...(connectionId ? { connection_id: connectionId } : {}) })).attached;
}

/** One found thread as one terminal line: id, latest date, sender, subject and message count. */
export function renderEmailThread(thread: EmailThread): string {
  return `${thread.id}  ${(thread.date ?? "").slice(0, 10)}  ${thread.from ?? "?"}  ${thread.subject} (${thread.messages})`;
}

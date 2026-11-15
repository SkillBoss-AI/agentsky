// `sky manager progress` — one sentence per thread, as GET /v1/sky/progress answers it.

export type ProgressThread = {
  task_id: string;
  title: string;
  sentence: string;
  stage: "assigned" | "in_progress" | "delivered" | "landed";
  needs_you: boolean;
  owner: { user_id: string; name: string | null } | null;
  updated_at: string;
  facts_hash: string;
  fallback: boolean;
  link: string;
};

export type ProgressPage = { threads: ProgressThread[]; next_cursor: string | null };

const STAGE: Record<ProgressThread["stage"], string> = { assigned: "assigned", in_progress: "in progress", delivered: "delivered", landed: "landed" };

/** One thread per line: whether it needs you, its stage, its title and its sentence, then the next page's cursor. */
export function renderProgressPage(page: ProgressPage): string {
  const lines = page.threads.map((thread) =>
    `${thread.needs_you ? "needs you  " : "           "}${STAGE[thread.stage].padEnd(12)}${thread.title} — ${thread.sentence}${thread.owner?.name ? ` (${thread.owner.name})` : ""}  ${thread.task_id}`);
  if (!lines.length) lines.push("no threads");
  if (page.next_cursor) lines.push(`more: --cursor ${page.next_cursor}`);
  return lines.join("\n");
}

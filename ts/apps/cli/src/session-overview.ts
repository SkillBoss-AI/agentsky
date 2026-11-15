// `sky session overview`: the Session's overview as text, section by section in the order the right panel shows them.

type Row = Record<string, unknown>;
export type SessionOverview = { session_id: string; title: string | null; context_percent?: number; sections: Array<{ id: string; rows: Row[]; finished?: number; total_usd?: string }> };

const TITLES: Record<string, string> = {
  goal: "Goal", needs_you: "Needs you", progress: "Progress", runs: "Runs", environments: "Environments",
  outputs: "Outputs", changes: "Changes", members_plugins: "Members and plugins", spend: "Spend",
};

const STATES: Record<string, string> = { working: "working", waiting: "waiting on you", done: "done", error: "error" };

const text = (value: unknown): string => (typeof value === "string" ? value : value == null ? "" : String(value));
const joined = (parts: unknown[]): string => parts.map(text).filter(Boolean).join(" · ");
const usd = (amount: unknown): string => `$${Number(text(amount) || 0).toFixed(2)}`;

function line(section: string, row: Row): string {
  switch (section) {
    case "goal": return joined([row.goal, row.status_line, STATES[text(row.state)]]);
    case "needs_you": return joined([row.kind, row.text]);
    case "progress": return joined([row.actor, row.text]);
    case "runs": return joined([row.agent, row.engine, row.model_source === "account" ? `${text(row.model)} (your ${text(row.model_source_name) || "own"} plan)` : row.model, row.state, row.id]);
    case "environments": return joined([row.kind, row.machine, row.repo, row.branch]);
    case "outputs": return joined([row.name, row.kind, row.path]);
    case "changes": {
      const checks = row.checks as { passed: number; total: number } | null;
      const lines = row.additions == null && row.deletions == null ? "" : `+${text(row.additions ?? 0)} -${text(row.deletions ?? 0)}`;
      return joined([row.title, row.repo, row.state, lines, checks ? `${checks.passed} of ${checks.total} checks passed` : "", row.url]);
    }
    case "members_plugins": return joined([row.kind, row.name, row.needs_sign_in ? "needs sign-in" : row.online ? "online" : ""]);
    case "spend": return joined([row.id, usd(row.amount_usd)]);
    default: return JSON.stringify(row);
  }
}

/** The overview as lines of text: a heading per section, a line per row. */
export function renderSessionOverview(overview: SessionOverview): string {
  const lines: string[] = [overview.title ? `${overview.title}  (${overview.session_id})` : overview.session_id];
  if (overview.context_percent !== undefined) lines.push(`context ${overview.context_percent}% full`);
  for (const section of overview.sections) {
    lines.push("", section.id === "spend" ? `${TITLES.spend}  ${usd(section.total_usd)}` : TITLES[section.id] ?? section.id);
    for (const row of section.rows) lines.push(`  ${line(section.id, row)}`);
    if (section.id === "runs" && section.finished) lines.push(`  ${section.finished} finished`);
  }
  return lines.join("\n");
}

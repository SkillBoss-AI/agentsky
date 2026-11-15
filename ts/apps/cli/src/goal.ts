// `sky goal` — a session's standing goal: an objective the platform keeps the
// session working toward, graded against a rubric after every turn. The
// command builds request bodies and prints goals; the loop itself runs on the
// platform.

export type GoalCriterion = { id: string; text: string; command?: string };

export type Goal = {
  id: string;
  session: string;
  objective: string;
  criteria: GoalCriterion[];
  criteria_source: "user" | "derived";
  status: "active" | "paused" | "completed" | "stopped";
  stop_reason: string | null;
  iteration: number;
  max_iterations: number;
  max_spend: { amount: string; currency: "USD" } | null;
  consumed_spend: { amount: string; currency: "USD" };
  max_tokens: number | null;
  consumed_tokens: number;
  deadline_at: string | null;
  last_evaluation: {
    result: string;
    explanation: string;
    criteria: { id: string; met: boolean; reason: string; judged_by?: string }[];
    iteration: number;
  } | null;
};

/** The limit flags as commander hands them over: raw strings, "none" clears. */
export interface GoalLimitOptions {
  maxIterations?: string;
  maxSpendCents?: string;
  maxTokens?: string;
  maxMinutes?: string;
}

export interface GoalWriteOptions extends GoalLimitOptions {
  criterion?: string[];
  check?: string[];
}

const CHECK_SEPARATOR = " :: ";

/**
 * One `--check` value as a criterion. `"<text> :: <command>"` names what the
 * command proves; a bare command stands for itself.
 */
export function checkCriterion(value: string): { text: string; command: string } {
  const at = value.indexOf(CHECK_SEPARATOR);
  const text = at === -1 ? "" : value.slice(0, at).trim();
  const command = (at === -1 ? value : value.slice(at + CHECK_SEPARATOR.length)).trim();
  if (!command) throw new Error(`--check needs a command: ${JSON.stringify(value)}`);
  return { text: text || `\`${command}\` succeeds`, command };
}

function wholeNumber(flag: string, value: string, min: number): number {
  if (!/^\d+$/.test(value.trim())) throw new Error(`${flag} must be a whole number, got ${JSON.stringify(value)}`);
  const parsed = Number(value.trim());
  if (!Number.isSafeInteger(parsed) || parsed < min) throw new Error(`${flag} must be at least ${min}`);
  return parsed;
}

function clearable(value: string | undefined): value is string {
  return value !== undefined;
}

/** The limit fields of a request body. "none" lifts a limit; an absent flag
 *  leaves it alone. */
export function limitFields(opts: GoalLimitOptions): Record<string, unknown> {
  const body: Record<string, unknown> = {};
  if (opts.maxIterations !== undefined) body.max_iterations = wholeNumber("--max-iterations", opts.maxIterations, 1);
  if (clearable(opts.maxSpendCents)) {
    body.max_spend =
      opts.maxSpendCents === "none"
        ? null
        : { amount: String(wholeNumber("--max-spend-cents", opts.maxSpendCents, 1)), currency: "USD" };
  }
  if (clearable(opts.maxTokens)) {
    body.max_tokens = opts.maxTokens === "none" ? null : wholeNumber("--max-tokens", opts.maxTokens, 1);
  }
  if (clearable(opts.maxMinutes)) {
    body.max_duration_minutes = opts.maxMinutes === "none" ? null : wholeNumber("--max-minutes", opts.maxMinutes, 1);
  }
  return body;
}

/** The criteria a command line gave, in the order given: `--criterion`s first,
 *  then `--check`s. Null when it gave none. */
export function criteriaFields(opts: GoalWriteOptions): Array<string | { text: string; command: string }> | null {
  const criteria = [...(opts.criterion ?? []), ...(opts.check ?? []).map(checkCriterion)];
  return criteria.length ? criteria : null;
}

/** POST body for `sky goal set`. */
export function setGoalBody(objective: string, opts: GoalWriteOptions): Record<string, unknown> {
  const text = objective.trim();
  if (!text) throw new Error("an objective is required");
  const criteria = criteriaFields(opts);
  return { objective: text, ...(criteria ? { criteria } : {}), ...limitFields(opts) };
}

/** PATCH body for `sky goal edit`; refuses an edit that changes nothing. */
export function editGoalBody(opts: GoalWriteOptions & { objective?: string }): Record<string, unknown> {
  const criteria = criteriaFields(opts);
  const body = {
    ...(opts.objective !== undefined ? { objective: opts.objective.trim() } : {}),
    ...(criteria ? { criteria } : {}),
    ...limitFields(opts),
  };
  if (!Object.keys(body).length) throw new Error("nothing to change — pass --objective, --criterion, --check, or a limit");
  return body;
}

function dollars(cents: string): string {
  return `$${(Number(cents) / 100).toFixed(2)}`;
}

/** A goal as the terminal shows it. */
export function renderGoal(goal: Goal | null): string {
  if (!goal) return "No goal. Set one: sky goal set <session> \"<objective>\"";
  const lines: string[] = [];
  const state = goal.status === "stopped" && goal.stop_reason ? `stopped (${goal.stop_reason})` : goal.status;
  lines.push(`${goal.id}  ${state}  iteration ${goal.iteration}/${goal.max_iterations}`);
  lines.push(`objective: ${goal.objective}`);
  const spend = goal.max_spend
    ? `${dollars(goal.consumed_spend.amount)} of ${dollars(goal.max_spend.amount)}`
    : dollars(goal.consumed_spend.amount);
  const tokens = goal.max_tokens === null ? `${goal.consumed_tokens}` : `${goal.consumed_tokens} of ${goal.max_tokens}`;
  lines.push(`spent: ${spend}   tokens: ${tokens}${goal.deadline_at ? `   deadline: ${goal.deadline_at}` : ""}`);
  const verdicts = new Map((goal.last_evaluation?.criteria ?? []).map((c) => [c.id, c]));
  lines.push(`criteria${goal.criteria_source === "derived" ? " (written from the objective)" : ""}:`);
  for (const criterion of goal.criteria) {
    const verdict = verdicts.get(criterion.id);
    const mark = verdict ? (verdict.met ? "[x]" : "[ ]") : "[?]";
    lines.push(`  ${mark} ${criterion.id} ${criterion.text}`);
    if (criterion.command) lines.push(`        $ ${criterion.command}`);
    if (verdict && !verdict.met && verdict.reason) lines.push(`        ${verdict.reason}`);
  }
  if (goal.last_evaluation && goal.last_evaluation.result !== "satisfied") {
    lines.push(`last check (iteration ${goal.last_evaluation.iteration}): ${goal.last_evaluation.explanation}`);
  }
  return lines.join("\n");
}

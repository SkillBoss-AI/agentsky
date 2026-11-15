// sky routine edit: the PATCH /routines/{id} body from the command's flags.
// An omitted flag keeps the routine's value; --manual and --no-budget clear.
import { ApiError } from "./api.js";

/** The flags `sky routine edit` takes. */
export type RoutineEditOptions = {
  name?: string;
  description?: string;
  message?: string;
  cron?: string;
  timezone?: string;
  manual?: boolean;
  budgetCents?: string;
  budget?: boolean;
};

/** Builds the routine update body from `sky routine edit` flags; throws when
 *  nothing would change or two flags contradict each other. */
export function routinePatchBody(opts: RoutineEditOptions): Record<string, unknown> {
  if (opts.manual && opts.cron) throw new ApiError(400, "invalid_request", "pass --cron or --manual, not both");
  if (opts.timezone && !opts.cron) throw new ApiError(400, "invalid_request", "--timezone needs --cron");
  if (opts.budget === false && opts.budgetCents) throw new ApiError(400, "invalid_request", "pass --budget-cents or --no-budget, not both");
  const body: Record<string, unknown> = {
    ...(opts.name !== undefined ? { name: opts.name } : {}),
    ...(opts.description !== undefined ? { description: opts.description === "" ? null : opts.description } : {}),
    ...(opts.message !== undefined ? { initial_events: [{ type: "user.message", content: [{ type: "text", text: opts.message }] }] } : {}),
    ...(opts.cron ? { schedule: { type: "cron", expression: opts.cron, timezone: opts.timezone ?? "UTC" } } : {}),
    ...(opts.manual ? { schedule: null } : {}),
    ...(opts.budgetCents ? { budget: { type: "limit", max_list_cost: { amount: opts.budgetCents, currency: "USD" } } } : {}),
    ...(opts.budget === false ? { budget: null } : {}),
  };
  if (!Object.keys(body).length) {
    throw new ApiError(400, "invalid_request", "nothing to change: pass --name, --description, --message, --cron, --manual, --budget-cents or --no-budget");
  }
  return body;
}

// `sky billing coding-plan`, `sky billing requests` and `sky billing
// referral-links` — the coding plan, per-request API history and customer
// discount links the console's Billing and Gateway pricing pages show. The
// commands build requests and print answers; every rule is the platform's.
import { api } from "./api.js";
import { usageQuery } from "./account.js";

export type CodingPlan = {
  active: boolean;
  monthly_credit_usd: number | null;
  current_period_end: string | null;
  renews: boolean;
  charge_failure: string | null;
  enrollment: "open" | "full" | "closed";
  amounts_usd: number[];
};

export type RequestUsageRow = {
  id: string;
  requestId: string;
  apiKeyName: string;
  at: string;
  model: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
  billedCostUsd: number | null;
  httpStatus: number | null;
};

export type RequestUsagePage = { rows: RequestUsageRow[]; nextCursor: string | null };

export type ReferralLink = {
  id: string;
  url: string;
  customer_multiplier: number;
  custom_price_count: number;
  audience_email: string | null;
  email_status: string;
  max_redemptions: number;
  redeemed_count: number;
  expires_at: string;
  disabled_at: string | null;
};

export type ReferralDashboard = {
  source_plan: { id: string; name: string; multiplier: number };
  links: ReferralLink[];
  earnings: { enrollment_id: string; amount_usd: number; referred_user: { name: string | null; email: string | null } }[];
};

export const readCodingPlan = () => api<CodingPlan>("GET", "/billing/coding-plan");

/** Join with the saved card, or change a current member's monthly amount. */
export function joinCodingPlan(dollars: string, requestId: string): Promise<CodingPlan> {
  const amount = Number(dollars.trim().replace(/^\$/, ""));
  if (!Number.isInteger(amount) || amount <= 0) throw new Error(`<dollars> must be whole dollars, got ${JSON.stringify(dollars)}`);
  return api<CodingPlan>("POST", "/billing/coding-plan", { amount_usd: amount, request_id: requestId });
}

export const cancelCodingPlan = () => api<CodingPlan>("DELETE", "/billing/coding-plan");

export function renderCodingPlan(plan: CodingPlan): string {
  if (!plan.active) {
    const lines = [`coding plan: not a member (enrollment ${plan.enrollment}; monthly amounts $${plan.amounts_usd.join(", $")})`];
    if (plan.charge_failure) lines.push(`  last charge failed: ${plan.charge_failure}`);
    return lines.join("\n");
  }
  const until = plan.current_period_end?.slice(0, 10) ?? "?";
  const lines = [`coding plan: $${plan.monthly_credit_usd}/month, paid until ${until}, ${plan.renews ? "renews" : "does not renew"}`];
  if (plan.charge_failure) lines.push(`  last charge failed: ${plan.charge_failure}`);
  return lines.join("\n");
}

export function readRequestUsage(opts: { from?: string; to?: string; key?: string; cursor?: string }): Promise<RequestUsagePage> {
  const query = usageQuery(opts);
  const cursor = opts.cursor ? `${query ? "&" : "?"}cursor=${encodeURIComponent(opts.cursor)}` : "";
  return api<RequestUsagePage>("GET", `/billing/usage/requests${query}${cursor}`);
}

export function renderRequestUsage(page: RequestUsagePage): string {
  const lines = page.rows.map((row) =>
    `${row.at.slice(0, 19).replace("T", " ")}  ${(row.apiKeyName ?? "").padEnd(16).slice(0, 16)} ${(row.model ?? "-").padEnd(28).slice(0, 28)} ${String(row.httpStatus ?? "-").padStart(3)} ${String(row.inputTokens ?? 0).padStart(9)} in ${String(row.outputTokens ?? 0).padStart(8)} out ${`$${(row.billedCostUsd ?? 0).toFixed(6)}`.padStart(11)}`);
  if (!lines.length) lines.push("no API requests in this range");
  if (page.nextCursor) lines.push(`more: --cursor ${page.nextCursor}`);
  return lines.join("\n");
}

export const readReferralLinks = () => api<ReferralDashboard>("GET", "/billing/referral-links");

export interface ReferralLinkOptions { price?: string; sku?: string[]; email?: string; uses?: string; days?: string }

/** The POST body for `sky billing referral-links create`: one --price for every model, or --sku id=multiplier per SKU. */
export function referralLinkBody(opts: ReferralLinkOptions): Record<string, unknown> {
  if ((opts.price === undefined) === !opts.sku?.length) throw new Error("pass --price for every model, or --sku id=multiplier for each SKU, not both");
  const body: Record<string, unknown> = {};
  if (opts.price !== undefined) body.customer_multiplier = multiplier("--price", opts.price);
  if (opts.sku?.length) {
    body.sku_prices = opts.sku.map((pair) => {
      const at = pair.lastIndexOf("=");
      if (at <= 0) throw new Error(`--sku must be id=multiplier, got ${JSON.stringify(pair)}`);
      return { sku_id: pair.slice(0, at), multiplier: multiplier("--sku", pair.slice(at + 1)) };
    });
  }
  if (opts.email) body.audience_email = opts.email;
  if (opts.uses) body.max_redemptions = wholeNumber("--uses", opts.uses);
  if (opts.days) body.expires_in_days = wholeNumber("--days", opts.days);
  return body;
}

export const createReferralLink = (opts: ReferralLinkOptions) =>
  api<{ url: string; email_status: string | null }>("POST", "/billing/referral-links", referralLinkBody(opts));

export const disableReferralLink = (id: string) =>
  api<{ id: string; disabled: boolean }>("POST", `/billing/referral-links/${encodeURIComponent(id)}/disable`);

export function renderReferralLinks(dashboard: ReferralDashboard): string {
  const lines = [`priced from ${dashboard.source_plan.name}: customers pay at least ${Math.round(dashboard.source_plan.multiplier * 100)}% of public price`];
  for (const link of dashboard.links) {
    const state = link.disabled_at ? "disabled" : `expires ${link.expires_at.slice(0, 10)}`;
    const audience = link.audience_email ? ` for ${link.audience_email} (${link.email_status})` : "";
    lines.push(`  ${link.id}  ${Math.round(link.customer_multiplier * 100)}%  ${link.redeemed_count}/${link.max_redemptions} used  ${state}${audience}`);
    lines.push(`    ${link.url}`);
  }
  if (!dashboard.links.length) lines.push("  no links yet");
  const earned = dashboard.earnings.reduce((sum, earning) => sum + earning.amount_usd, 0);
  lines.push(`earned $${earned.toFixed(2)} from ${dashboard.earnings.length} customer${dashboard.earnings.length === 1 ? "" : "s"}`);
  return lines.join("\n");
}

function multiplier(flag: string, value: string): number {
  const trimmed = value.trim();
  const percent = trimmed.endsWith("%");
  const number = Number(percent ? trimmed.slice(0, -1) : trimmed);
  if (!Number.isFinite(number) || number <= 0) throw new Error(`${flag} must be a share of public price like 0.8 or 80%, got ${JSON.stringify(value)}`);
  return percent ? number / 100 : number;
}

function wholeNumber(flag: string, value: string): number {
  if (!/^\d+$/.test(value.trim())) throw new Error(`${flag} must be a whole number, got ${JSON.stringify(value)}`);
  return Number(value.trim());
}

// `sky billing` and `sky keys` — the person's wallet and their API keys. The
// commands build request bodies and print answers; every rule (amounts,
// thresholds, which credential may do what) is the platform's.

export type Money = { amount: string; currency: "USD"; amount_usd?: string };

export type AutoTopup = {
  enabled: boolean;
  opted_out?: boolean;
  threshold_usd: number;
  amount_usd: number;
  card_on_file?: boolean;
  failure: { reason: string; paused: boolean } | null;
};

export type UsageMeasure = {
  calls: number;
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens: number;
  billedCostUsd: number;
};

export type UsageSummary = {
  range: { from: string; to: string };
  groupBy: string;
  totals: UsageMeasure & { bySource: Record<string, UsageMeasure> };
  groups: (UsageMeasure & { key: string | null; label: string; source: string })[];
};

export type ApiKey = {
  id: string;
  name: string;
  token_prefix: string;
  scopes: string[];
  universe: string | null;
  status: "active" | "revoked" | "expired";
  current: boolean;
  last_used_at: string | null;
  expires_at: string | null;
  created_at: string;
};

const DOLLARS = /^\d+(?:\.\d{1,2})?$/;

/** A dollar amount typed on the command line, as the API's whole US cents. */
export function dollarsToCents(flag: string, value: string): string {
  const trimmed = value.trim().replace(/^\$/, "");
  if (!DOLLARS.test(trimmed)) throw new Error(`${flag} must be a dollar amount like 20 or 20.00, got ${JSON.stringify(value)}`);
  const [whole, fraction = ""] = trimmed.split(".");
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  if (cents <= 0) throw new Error(`${flag} must be more than $0`);
  return String(cents);
}

function wholeDollars(flag: string, value: string): number {
  const trimmed = value.trim().replace(/^\$/, "");
  if (!/^\d+$/.test(trimmed)) throw new Error(`${flag} must be whole dollars, got ${JSON.stringify(value)}`);
  return Number(trimmed);
}

export interface AutoTopupOptions {
  on?: boolean;
  off?: boolean;
  threshold?: string;
  amount?: string;
}

/** The PATCH body for `sky billing auto-topup`; null when nothing is asked to change. */
export function autoTopupBody(opts: AutoTopupOptions): Record<string, unknown> | null {
  if (opts.on && opts.off) throw new Error("pass --on or --off, not both");
  const body: Record<string, unknown> = {};
  if (opts.on) body.enabled = true;
  if (opts.off) body.enabled = false;
  if (opts.threshold !== undefined) body.threshold_usd = wholeDollars("--threshold", opts.threshold);
  if (opts.amount !== undefined) body.amount_usd = wholeDollars("--amount", opts.amount);
  return Object.keys(body).length ? body : null;
}

const usd = (value: number) => `$${value.toFixed(2)}`;
/** API money in dollars, retaining exact sub-cent costs when supplied. */
export const centsUsd = (money: Money) => money.amount_usd !== undefined
  ? `$${Number(money.amount_usd).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 6, useGrouping: false })}`
  : `$${(Number(money.amount) / 100).toFixed(2)}`;

export function renderAutoTopup(settings: AutoTopup): string {
  const state = settings.enabled
    ? `on — below ${usd(settings.threshold_usd)}, the saved card adds ${usd(settings.amount_usd)}`
    : `off${settings.opted_out ? " (you turned it off)" : ""} — would add ${usd(settings.amount_usd)} below ${usd(settings.threshold_usd)}`;
  const lines = [`auto top-up: ${state}`];
  if (settings.card_on_file === false) lines.push("  no saved card — `sky billing card` adds one");
  if (settings.failure) lines.push(`  last charge failed${settings.failure.paused ? " (paused)" : ""}: ${settings.failure.reason}`);
  return lines.join("\n");
}

export function renderBalance(balance: { balance_usd: number; card_on_file: boolean }): string {
  return `balance: ${usd(balance.balance_usd)}   card on file: ${balance.card_on_file ? "yes" : "no"}`;
}

/** What `POST /billing/topups` answers: the saved-card purchase, or the payment page an Alipay or WeChat Pay purchase opens. */
export type TopupResult =
  | { charged: boolean; balance: Money }
  | { charged: false; payment_method: "alipay" | "wechat_pay"; checkout_url: string };

/** The payment methods `sky billing topup --method` takes. */
export const TOPUP_METHODS = ["card", "alipay", "wechat_pay"] as const;

export function renderTopup(result: TopupResult): string {
  if ("checkout_url" in result) {
    const name = result.payment_method === "alipay" ? "Alipay" : "WeChat Pay";
    return `Open this page and pay with ${name}; the credit lands once the payment settles (sky billing show):\n${result.checkout_url}`;
  }
  return result.charged
    ? `Charged your saved card. Balance: ${centsUsd(result.balance)}`
    : `Already bought with this request id — not charged again. Balance: ${centsUsd(result.balance)}`;
}

function measureLine(m: UsageMeasure): string {
  return `${String(m.calls).padStart(6)} calls  ${String(m.inputTokens).padStart(10)} in  ${String(m.outputTokens).padStart(9)} out  ${`$${m.billedCostUsd.toFixed(4)}`.padStart(10)}`;
}

export function renderUsage(summary: UsageSummary): string {
  const lines = [`usage ${summary.range.from} → ${summary.range.to} (end exclusive), by ${summary.groupBy}`];
  for (const group of summary.groups) {
    lines.push(`  ${group.label.padEnd(28).slice(0, 28)} ${group.source.padEnd(8)} ${measureLine(group)}`);
  }
  if (!summary.groups.length) lines.push("  no usage in this range");
  lines.push(`  ${"total".padEnd(37)} ${measureLine(summary.totals)}`);
  return lines.join("\n");
}

/** The query string for `/billing/usage` and its export; flags left out keep the API's defaults. */
export function usageQuery(opts: { from?: string; to?: string; groupBy?: string; source?: string; key?: string; format?: string }): string {
  const params = new URLSearchParams();
  if (opts.from) params.set("from", opts.from);
  if (opts.to) params.set("to", opts.to);
  if (opts.groupBy) params.set("group_by", opts.groupBy);
  if (opts.source) params.set("source", opts.source);
  if (opts.key) params.set("api_key_id", opts.key);
  if (opts.format) params.set("format", opts.format);
  const query = params.toString();
  return query ? `?${query}` : "";
}

/** The POST body for `sky keys create`. `--workspace personal` makes a key not fixed to any workspace. */
export function apiKeyBody(name: string, opts: { scopes?: string; workspace?: string; expires?: string }): Record<string, unknown> {
  const scopes = (opts.scopes ?? "read,write").split(",").map((scope) => scope.trim()).filter(Boolean);
  const unknown = scopes.find((scope) => !["read", "write", "admin"].includes(scope));
  if (unknown) throw new Error(`--scopes takes read, write and admin, got ${JSON.stringify(unknown)}`);
  if (!scopes.length) throw new Error("--scopes needs at least one scope");
  return {
    name: name.trim(),
    scopes,
    ...(opts.workspace !== undefined ? { universe: opts.workspace === "personal" ? null : opts.workspace } : {}),
    ...(opts.expires !== undefined ? { expires_at: opts.expires } : {}),
  };
}

export function renderApiKey(key: ApiKey): string {
  const where = key.universe ? `workspace ${key.universe}` : "any workspace";
  const used = key.last_used_at ? `used ${key.last_used_at.slice(0, 10)}` : "never used";
  return `${key.id}  ${key.token_prefix}…  ${key.status.padEnd(7)} ${key.scopes.join(",").padEnd(16)} ${where}  ${used}  ${key.name}${key.current ? "  (this key)" : ""}`;
}

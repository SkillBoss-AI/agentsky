import type { Command } from "commander";
import { api } from "./api.js";

type Kind = "model" | "tool";
type Preview = { kind: Kind; id: string; request: { path: string; body: unknown }; costNote: string };
type Prices = { available: boolean; models: { id: string; price: string; discount: string | null }[]; tools: { id: string; price: string }[] };
type Discounts = { available: boolean; upToPercent: number; discounts: { id: string; discountLabel: string }[] };
type TryResult = { status: number; body: string; costUsd: number | null; ms: number; runId: string | null };

const UNAVAILABLE = "prices are unavailable right now";

function kindOf(value: string): Kind {
  if (value !== "model" && value !== "tool") throw new Error(`kind must be model or tool, got ${value}`);
  return value;
}

export function renderPrices(prices: Prices): string {
  if (!prices.available) return UNAVAILABLE;
  return [...prices.models.map((model) => `${model.id}\t${model.price}${model.discount ? `\t${model.discount}` : ""}`), ...prices.tools.map((tool) => `${tool.id}\t${tool.price}`)].join("\n");
}

export function renderDiscounts(result: Discounts): string {
  if (!result.available) return UNAVAILABLE;
  if (!result.discounts.length) return "no discounts on your plan";
  return [`up to ${result.upToPercent}% off`, ...result.discounts.map((entry) => `${entry.id}\t${entry.discountLabel}`)].join("\n");
}

function renderTry(result: TryResult): string {
  const cost = result.costUsd === null ? "" : `, cost $${result.costUsd}`;
  return [`${result.status} in ${result.ms} ms${cost}`, result.body, ...(result.runId ? [`still running: sky gateway run <id> ${result.runId}`] : [])].join("\n");
}

/** Registers the Market's prices, the caller's discounts and trying a catalog item. */
export function registerGatewayCommands(gatewayCommand: Command): void {
  const print = (value: unknown) => console.log(JSON.stringify(value, null, 2));
  gatewayCommand.command("prices").description("model and tool prices at the rates your key pays")
    .option("--json", "print as JSON")
    .action(async (opts: { json?: boolean }) => {
      const prices = await api<Prices>("GET", "/gateway/prices");
      if (opts.json) print(prices); else console.log(renderPrices(prices));
    });
  gatewayCommand.command("discounts").description("your prices against the standard ones, largest discount first")
    .option("--json", "print as JSON")
    .action(async (opts: { json?: boolean }) => {
      const discounts = await api<Discounts>("GET", "/gateway/discounts");
      if (opts.json) print(discounts); else console.log(renderDiscounts(discounts));
    });
  gatewayCommand.command("try <kind> <id>").description("try a catalog item's sample request (kind: model or tool). Without --yes it only shows the request and its cost; with it the call is billed to your balance")
    .option("-y, --yes", "run it and be billed")
    .option("--request-id <id>", "reuse on retry so a tool run is not started twice")
    .option("--json", "print as JSON")
    .action(async (kind: string, id: string, opts: { yes?: boolean; requestId?: string; json?: boolean }) => {
      const chosen = kindOf(kind);
      if (!opts.yes) {
        const preview = await api<Preview>("GET", `/gateway/try?${new URLSearchParams({ kind: chosen, id })}`);
        if (opts.json) print(preview);
        else console.log(`${preview.costNote}\nPOST ${preview.request.path}\n${JSON.stringify(preview.request.body, null, 2)}\nNothing was sent. Add --yes to run it.`);
        return;
      }
      const result = await api<TryResult>("POST", "/gateway/try", { kind: chosen, id }, opts.requestId ? { idempotencyKey: opts.requestId } : {});
      if (opts.json) print(result); else console.log(renderTry(result));
    });
  gatewayCommand.command("run <id> <run_id>").description("read a tool run a try started; costs nothing")
    .option("--json", "print as JSON")
    .action(async (id: string, runId: string, opts: { json?: boolean }) => {
      const result = await api<TryResult>("GET", `/gateway/try/${encodeURIComponent(runId)}?${new URLSearchParams({ id })}`);
      if (opts.json) print(result); else console.log(renderTry(result));
    });
}

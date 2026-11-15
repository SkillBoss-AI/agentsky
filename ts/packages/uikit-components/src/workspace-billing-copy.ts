/** Shared words for the one workspace wallet model on web and Mac. */
export const workspaceBillingCopy = {
  balanceMethod: "Default workspace credits",
  fundSubmit: "Move from default workspace",
  fundHelp: "Moves purchased credit from your default workspace. Bonus credit stays in that workspace.",
  cardLabel: "Amount to buy with the workspace card",
  cardSubmit: "Buy with workspace card",
  cardHelp: "Charges this workspace’s saved card, including the processing fee.",
  priceChangeDate: "2026-12-12",
  priceChangeTitle: "Prices from December 12, 2026",
  priceChangeNotice: "From December 12, 2026, nothing sells for less than twice what it costs us. Claude and GPT stay at 30% off the maker’s price. DeepSeek bills at the maker’s price plus 20%, and every other model at twice its listed price. Image, video and speech models, meeting recording ($1.00 per recorder hour, $0.30 per recorded hour) and API gateway calls never bill below twice their supplier’s cost, and email an agent sends costs $0.0002 a message. Credit you already hold keeps its value, and work started before then keeps today’s price.",
} as const;

/** Whether the price-change notice is still ahead of its date, so web and Mac show it on the same days. */
export function priceChangeAhead(now: number = Date.now()): boolean {
  return now < Date.parse(`${workspaceBillingCopy.priceChangeDate}T00:00:00Z`);
}

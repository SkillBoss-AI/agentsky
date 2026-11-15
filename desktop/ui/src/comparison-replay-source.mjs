import { buildTimeline } from "./replay-model.mjs";
import { emptyThread, mergeHistory } from "./thread.mjs";

/** History remains usable when the shell cannot read costs, including an older
 * shell returning its duration-only array. Only the ledger snapshot can say a
 * price is known; no totals are inferred from the conversation. */
export async function loadComparisonReplay(columns, { history, turnReceipts }) {
  const read = await Promise.all(columns.map(async (column) => {
    const [recorded, usage] = await Promise.all([
      history({ id: column.sessionId }),
      Promise.resolve().then(() => turnReceipts({ sessionId: column.sessionId, includeCosts: true })).catch(() => null),
    ]);
    return { id: column.id, label: column.name, items: mergeHistory(emptyThread(), recorded.events, recorded.session).items, usage };
  }));
  return { timeline: buildTimeline(read), prompt: read[0]?.items.find((item) => item.kind === "user")?.text ?? "" };
}

import type { ElementType, HTMLAttributes, ReactNode } from "react";

type Money = { amount: string; currency: string };
export type CatalogEarningsData = {
  totals: { gross: Money; earned: Money; paid: Money; unpaid: Money };
  listings: Array<{ handle: string; tasks: number; gross: Money; earned: Money }>;
  lines: Array<{ id: string; handle: string; kind: string; created_at: string; fee: Money; earned: Money; share_percent: number; status: "waiting" | "disputed" | "refunded" | "payable" | "in_payout" | "paid" }>;
};
type Classes = { heading?: string; totals?: string; term?: string; value?: string; sectionHeading?: string; list?: string; note?: string; summary?: string; disclosure?: string };
type Props = { earnings: CatalogEarningsData; handle: string; compact?: boolean; classes?: Classes; formatMoney: (cents: string | number) => string; formatDay: (iso: string) => string; frame?: ElementType; frameProps?: HTMLAttributes<HTMLElement> };
const STATUS: Record<CatalogEarningsData["lines"][number]["status"], string> = {
  waiting: "Waiting out the 72 hours the buyer has to dispute",
  disputed: "Disputed by the buyer; a reviewer is deciding",
  refunded: "Refunded to the buyer",
  payable: "In the next payout",
  in_payout: "In a payout that is on its way",
  paid: "Paid",
};

function EarningsBody({ earnings, handle, compact, classes = {}, formatMoney, formatDay: day }: Props) {
  const SectionHeading = compact ? "h4" : "h3";
  const money = (value: Money) => value.amount.startsWith("-") ? `-${formatMoney(value.amount.slice(1))}` : formatMoney(value.amount);
  const lines = earnings.lines.filter(line => line.handle === handle && !line.kind.startsWith("referral"));
  const brought = earnings.lines.filter(line => line.kind.startsWith("referral"));
  return <>
      <dl className={classes.totals} data-market-earnings-totals>
        <div><dt className={classes.term}>Fees paid for your agents</dt><dd className={classes.value}>{money(earnings.totals.gross)}</dd></div>
        <div><dt className={classes.term}>Your share</dt><dd className={classes.value} data-market-earned>{money(earnings.totals.earned)}</dd></div>
        <div><dt className={classes.term}>Paid to you</dt><dd className={classes.value}>{money(earnings.totals.paid)}</dd></div>
        <div><dt className={classes.term}>Not yet paid</dt><dd className={classes.value}>{money(earnings.totals.unpaid)}</dd></div>
      </dl>
      {earnings.listings.length > 0 && (
        <div>
          <SectionHeading className={classes.sectionHeading}>By agent</SectionHeading>
          <ul className={classes.list}>
            {earnings.listings.map((listing) => (
              <li key={listing.handle} data-market-earnings-listing={listing.handle}>
                @{listing.handle}: {listing.tasks} {listing.tasks === 1 ? "task" : "tasks"}, {money(listing.gross)} in fees, {money(listing.earned)} yours
              </li>
            ))}
          </ul>
        </div>
      )}
      {lines.length > 0 && (
        <div>
          <SectionHeading className={classes.sectionHeading}>Tasks that paid for this agent</SectionHeading>
          <ul className={classes.list}>
            {lines.map((line) => (
              <li key={line.id} data-market-earnings-line={line.status}>
                {day(line.created_at)}: {money(line.fee)} fee, {money(line.earned)} yours ({line.share_percent}%). {line.kind === "reversal" ? "Taken back: the fee was refunded after it had been paid to you." : `${STATUS[line.status]}.`}
              </li>
            ))}
          </ul>
        </div>
      )}
      {brought.length > 0 && (
        <div data-market-earnings-referrals>
          <SectionHeading className={classes.sectionHeading}>From people you brought, on other makers&apos; agents</SectionHeading>
          <ul className={classes.list}>
            {brought.map((line) => (
              <li key={line.id} data-market-earnings-referral={line.status}>
                {day(line.created_at)}: @{line.handle}, {money(line.fee)} fee, {money(line.earned)} yours ({line.share_percent}%). {line.kind === "referral_reversal" ? "Taken back: the fee was refunded after it had been paid to you." : `${STATUS[line.status]}.`}
              </li>
            ))}
          </ul>
        </div>
      )}
      <p className={classes.note}>Payouts are made once a month for fees whose 72 hours have passed.</p>
  </>;
}

function EarningsFrame({ frame: Frame, frameProps, children }: Pick<Props, "frame" | "frameProps"> & { children: ReactNode }) {
  return Frame ? <Frame {...frameProps} aria-label="Earnings" data-market-earnings>{children}</Frame> : children;
}

/** A maker's income, with the native overview and the same complete ledger available on demand. */
export function CatalogEarnings(props: Props) {
  const { earnings, handle, compact, classes = {}, formatMoney } = props;
  if (!compact && earnings.lines.length === 0) return null;
  const Heading = compact ? "h4" : "h2";
  const money = (value: Money) => value.amount.startsWith("-") ? `-${formatMoney(value.amount.slice(1))}` : formatMoney(value.amount);
  const mine = earnings.listings.find(listing => listing.handle === handle);
  return <EarningsFrame {...props}>
    <Heading className={classes.heading}>Earnings</Heading>
    {compact ? <>
      <dl className={classes.summary} data-listing-earnings>
        <div><dt>This agent</dt><dd>{mine ? `${money(mine.earned)} from ${mine.tasks} ${mine.tasks === 1 ? "task" : "tasks"}` : "Nothing yet"}</dd></div>
        <div><dt>All your agents</dt><dd>{money(earnings.totals.earned)} earned · {money(earnings.totals.paid)} paid · {money(earnings.totals.unpaid)} to come</dd></div>
      </dl>
      {earnings.lines.length ? <details className={classes.disclosure} data-listing-earnings-details><summary>Income details</summary><EarningsBody {...props} /></details> : null}
    </> : <EarningsBody {...props} />}
  </EarningsFrame>;
}

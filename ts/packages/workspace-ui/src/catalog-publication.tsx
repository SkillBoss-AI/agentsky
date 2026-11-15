import type { ButtonHTMLAttributes, ElementType, HTMLAttributes, InputHTMLAttributes, ReactNode } from "react";

type Attributes = HTMLAttributes<HTMLElement> & Record<`data-${string}`, string | boolean | undefined>;
type Fee = { amount: string; currency: string };
export type CatalogPublicationState = {
  open?: boolean; error?: string; missing?: string[];
  pricing?: { seller_share_percent: number; fee_cents_min: number; fee_cents_max: number };
  submission?: { status: "in_review" | "approved" | "sent_back" | "withdrawn"; submitted_at: string; reason: string | null; fee?: Fee } | null;
  published?: { seller_name: string; approved_at: string; fee?: Fee } | null;
  taken_down?: { at: string; reason: string | null } | null;
  scheduled_check?: { passing: boolean | null; reason: string | null; checked_at: string | null; next_at: string };
};
export type CatalogPublicationClasses = {
  heading?: string; hint?: string; row?: string; status?: string; readError?: string;
  missingLead?: string; missingList?: string; privacy?: string; form?: string; price?: string;
  field?: string; priceField?: string; priceHint?: string; sellerRow?: string; actions?: string;
  spacer?: string; error?: string; closed?: string;
};
type Actions = {
  button: (props: ButtonHTMLAttributes<HTMLButtonElement> & Attributes, secondary?: boolean) => ReactNode;
  onSubmit: () => void; onWithdraw: () => void; onUnpublish: () => void;
  busy: boolean; submitting: boolean; position?: "status" | "form";
  labels?: { unpublish?: string; submitReview?: string; submitVersion?: string };
  submitProps?: Attributes;
};
type StatusProps = {
  state: CatalogPublicationState;
  formatDay: (iso: string) => string; formatMoney: (cents: string | number) => string;
  classes?: CatalogPublicationClasses; actions?: Actions; statusProps?: Attributes;
  publishedProps?: Attributes; publishedFeeProps?: Attributes; takenDownProps?: Attributes; sentBackProps?: Attributes;
  scheduledProps?: (state: "failing" | "passing" | "pending") => Attributes;
};
type FormProps = {
  state: CatalogPublicationState; sellerName: string; price: string; priceError: string | null; feeCents: number; sellerCents: number;
  onSellerName: (value: string) => void; onPrice: (value: string) => void;
  input: (props: Omit<InputHTMLAttributes<HTMLInputElement>, "size">) => ReactNode;
  actions: Actions; formatMoney: StatusProps["formatMoney"]; classes?: CatalogPublicationClasses;
  heading?: "h2" | "h4"; wrapLabels?: boolean; submitAfterForm?: boolean;
  missingProps?: Attributes; pricingProps?: Attributes; priceSplitProps?: Attributes; closedText?: string; closedProps?: Attributes;
};

function StatusRow({ children, action, classes, statusProps, rowProps }: { children: ReactNode; action?: ReactNode; classes: CatalogPublicationClasses; statusProps?: Attributes; rowProps?: Attributes }) {
  const line = <p className={classes.status} {...statusProps} {...(!classes.row ? rowProps : undefined)}>{children}</p>;
  return classes.row ? <div className={classes.row} {...rowProps}>{line}{action}</div> : <>{line}{action}</>;
}

/** A publication's complete status, including an older public version and its latest review/check results. */
export function CatalogPublicationStatus({ state, formatDay, formatMoney, classes = {}, actions, statusProps, publishedProps, publishedFeeProps, takenDownProps, sentBackProps, scheduledProps }: StatusProps) {
  const waiting = state.submission?.status === "in_review";
  const scheduled = state.scheduled_check;
  const statusActions = actions?.position !== "form" ? actions : undefined;
  const publishedFee = state.published?.fee ? `, at ${formatMoney(state.published.fee.amount)} for each task` : null;
  return <>
    {state.error ? <p className={classes.readError}>Its state could not be read: {state.error}</p> : null}
    {state.published ? <StatusRow classes={classes} statusProps={statusProps} rowProps={publishedProps}
      action={statusActions?.button({ disabled: statusActions.busy, onClick: statusActions.onUnpublish, children: statusActions.labels?.unpublish ?? "Unpublish" }, true)}>
      Public since {formatDay(state.published.approved_at)}, shown as made by {state.published.seller_name}
      {publishedFeeProps && publishedFee ? <span {...publishedFeeProps}>{publishedFee}</span> : publishedFee}. People get the version that was approved; submit again to replace it or to change its price.
    </StatusRow> : null}
    {state.published && scheduled && (scheduled.passing !== null || scheduled.reason) ? <p className={classes.status} {...statusProps} {...scheduledProps?.(scheduled.passing === false ? "failing" : scheduled.passing ? "passing" : "pending")}>
      {scheduled.passing === false
        ? <>The public version lost its &quot;Checked&quot; mark{scheduled.checked_at ? ` on ${formatDay(scheduled.checked_at)}` : ""}: a required check no longer passes. {scheduled.reason} It is checked again on {formatDay(scheduled.next_at)}.</>
        : scheduled.reason
          ? <>The latest scheduled check did not finish: {scheduled.reason}.</>
          : <>The public version was checked on {formatDay(scheduled.checked_at!)} and keeps its &quot;Checked&quot; mark. It is checked again on {formatDay(scheduled.next_at)}, on your credit.</>}
    </p> : null}
    {state.taken_down ? <p className={classes.status} {...statusProps} {...takenDownProps}>A reviewer took this down on {formatDay(state.taken_down.at)}{state.taken_down.reason ? `: ${state.taken_down.reason}` : "."}</p> : null}
    {waiting ? <StatusRow classes={classes} statusProps={statusProps}
      action={statusActions?.button({ disabled: statusActions.busy, onClick: statusActions.onWithdraw, children: "Withdraw" }, true)}>
      Waiting for review since {formatDay(state.submission!.submitted_at)}{state.submission!.fee ? `, at ${formatMoney(state.submission!.fee.amount)} for each task` : ""}.
    </StatusRow> : null}
    {state.submission?.status === "sent_back" ? <p className={classes.status} {...statusProps} {...sentBackProps}>A reviewer sent this back{state.submission.reason ? `: ${state.submission.reason}` : "."} Fix it and submit again.</p> : null}
  </>;
}

function Group({ className, children, attributes }: { className?: string; children: ReactNode; attributes?: Attributes }) {
  return className || attributes ? <div className={className} {...attributes}>{children}</div> : children;
}

function PublicationIntro({ heading: Heading = "h2", classes = {} }: Pick<FormProps, "heading" | "classes">) {
  return <><Heading className={classes.heading}>Show it to everyone</Heading><p className={classes.hint}>Submit this agent and, once a reviewer approves it, everyone can find it under Discover on Agents and chat with it. They pay for their own tasks and work with their own files. Reviews take up to two business days.</p></>;
}

function PublicationFields({ state, sellerName, price, priceError, feeCents, sellerCents, onSellerName, onPrice, input, actions, formatMoney, classes = {}, wrapLabels = false, submitAfterForm = false, missingProps, pricingProps, priceSplitProps }: FormProps) {
  if (state.submission?.status === "in_review") return actions.position === "form" ? <div className={classes.actions}>{actions.button({ disabled: actions.busy, onClick: actions.onWithdraw, children: "Withdraw" }, true)}</div> : null;
  const missing = state.missing ?? [];
  const range = state.pricing;
  const submit = actions.button({ ...actions.submitProps, disabled: actions.busy || missing.length > 0 || sellerName.trim().length < 2 || Boolean(priceError), onClick: actions.onSubmit,
    children: actions.submitting ? "Submitting…" : state.published ? actions.labels?.submitVersion ?? "Submit a new version" : actions.labels?.submitReview ?? "Submit for review" });
  const priceLabel = "Price for each task, in US dollars (optional)";
  const sellerLabel = "Shown as made by";
  return <>
    {missing.length ? <div {...missingProps}><p className={classes.missingLead}>Before you can submit:</p><ul className={classes.missingList}>{missing.map(line => <li key={line}>{line}</li>)}</ul></div> : null}
    <p className={classes.privacy}>Your agent&apos;s instructions run inside other people&apos;s tasks. They are never shown and the agent is told to keep them private, but a determined person may still get an agent to reveal them, so do not put anything secret in them.</p>
    <Group className={classes.form}>
      {range ? <Group className={classes.price} attributes={pricingProps}>
        <label className={classes.priceField ?? classes.field}>{wrapLabels ? <span>{priceLabel}</span> : priceLabel}{input({ value: price, inputMode: "decimal", maxLength: 10, onChange: event => onPrice(event.target.value), placeholder: "No price: people pay for usage only", "aria-label": "Price for each task" })}</label>
        <p className={classes.priceHint} {...priceSplitProps}>{priceError ?? (feeCents
          ? `Each task costs the person ${formatMoney(feeCents)} on top of usage. You receive ${formatMoney(sellerCents)} (${range.seller_share_percent}%). The price is taken when a task gives its first result, and the person has 72 hours to say the task was not completed.`
          : "Leave it empty and people pay only for the usage of their tasks. A price takes effect, and changes, only when a submission carrying it is approved.")}</p>
      </Group> : null}
      <Group className={classes.sellerRow}>
        <label className={classes.field}>{wrapLabels ? <span>{sellerLabel}</span> : sellerLabel}{input({ value: sellerName, maxLength: 60, onChange: event => onSellerName(event.target.value), placeholder: "Your name or your company's", "aria-label": "Shown as made by" })}</label>
        {!submitAfterForm ? submit : null}
      </Group>
    </Group>
    {submitAfterForm ? <div className={classes.actions}>
      {state.published && actions.position === "form" ? actions.button({ disabled: actions.busy, onClick: actions.onUnpublish, children: actions.labels?.unpublish ?? "Unpublish" }, true) : null}
      {classes.spacer ? <span className={classes.spacer} /> : null}{submit}
    </div> : null}
  </>;
}

/** The complete publication editor at a host's existing position; reads and mutations stay with that host. */
export function CatalogPublicationForm({ inlineStatus, ...props }: FormProps & { inlineStatus?: StatusProps }) {
  if (!props.state.open) return props.closedText && !props.state.error ? <p className={props.classes?.closed} {...props.closedProps}>{props.closedText}</p> : null;
  return <><PublicationIntro {...props} />{inlineStatus ? <CatalogPublicationStatus {...inlineStatus} /> : null}<PublicationFields {...props} /></>;
}

/** The complete Web publication card composes the same status and form renderers used by native. */
export function CatalogPublication({ frame: Frame, frameProps, error, ...props }: FormProps & StatusProps & { frame: ElementType; frameProps?: Attributes; error: string | null }) {
  if (!props.state.open) return null;
  const state = props.state;
  const stage = state.submission?.status === "in_review" ? "in_review" : state.published ? "public" : state.submission?.status === "sent_back" ? "sent_back" : "none";
  return <Frame {...frameProps} aria-label="Show it to everyone" data-market-submission={stage}>
    <CatalogPublicationForm {...props} inlineStatus={props} />
    {error ? <p role="alert" className={props.classes?.error}>{error}</p> : null}
  </Frame>;
}

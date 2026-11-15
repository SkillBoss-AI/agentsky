import type { ElementType, HTMLAttributes, ReactNode } from "react";

export type CatalogCheck = { id: string; status: "pass" | "fail" | "skipped"; required: boolean; reason: string | null };
export type CatalogCheckRun = { status: "running" | "finished" | "failed"; required_passed: boolean; reason: string | null; report: { checks: CatalogCheck[] } | null };
type Attributes = HTMLAttributes<HTMLElement> & Record<`data-${string}`, string | boolean | undefined>;
export type CatalogChecksClasses = { header?: string; heading?: string; hint?: string; error?: string; running?: string; failed?: string; finished?: string; empty?: string; list?: string; name?: string; outcome?: string; reason?: string; actions?: string };

/** A listing's complete checks view; its host retains reads, polling, permissions and run actions. */
export function CatalogChecks({ run, error, action, checkLabel, checkOutcome, classes = {}, heading: Heading = "h2", frame: Frame, frameProps, reportProps, statusProps, checkProps, actionPosition = "header", nameElement: Name = "span", reasonElement: Reason = "p", wrapOutcome = true, reasonPrefix = "", runningMark, runningPrefix = "", emptyText }: {
  run: CatalogCheckRun | null;
  error?: string | null;
  action: ReactNode;
  checkLabel: (id: string) => string;
  checkOutcome: (status: CatalogCheck["status"]) => string;
  classes?: CatalogChecksClasses;
  heading?: "h2" | "h4";
  frame?: ElementType;
  frameProps?: Attributes;
  reportProps?: Attributes;
  statusProps?: Attributes;
  checkProps?: (check: CatalogCheck) => Attributes;
  actionPosition?: "header" | "after";
  nameElement?: "span" | "strong";
  reasonElement?: "p" | "span";
  wrapOutcome?: boolean;
  reasonPrefix?: string;
  runningMark?: ReactNode;
  runningPrefix?: string;
  emptyText?: string;
}) {
  const title = <Heading className={classes.heading}>Checks</Heading>;
  const report = <>
    {run?.status === "running" ? <p className={classes.running} {...statusProps}>{runningMark}{runningPrefix}The checks are running. This takes several minutes; you can leave this page.</p> : null}
    {run?.status === "failed" ? <p className={classes.failed} {...statusProps}>The last run did not finish: {run.reason ?? "no reason was recorded"}.</p> : null}
    {run?.status === "finished" ? <>
      <p className={classes.finished} {...statusProps}>{run.required_passed ? "Every required check passed." : "A required check did not pass."}</p>
      <ul className={classes.list}>{(run.report?.checks ?? []).map((check) => {
        const outcome = <> · {checkOutcome(check.status)}{check.required ? " · Required" : ""}</>;
        return <li key={check.id} {...checkProps?.(check)}><Name className={classes.name}>{checkLabel(check.id)}</Name>{wrapOutcome ? <span className={classes.outcome}>{outcome}</span> : outcome}{check.reason ? <Reason className={classes.reason}>{reasonPrefix}{check.reason}</Reason> : null}</li>;
      })}</ul>
    </> : null}
    {!run && emptyText ? <p className={classes.empty}>{emptyText}</p> : null}
  </>;
  const content = <>
    {actionPosition === "header" ? <div className={classes.header}>{title}{action}</div> : title}
    <p className={classes.hint}>Uses this agent the way a customer would and reports what worked. It starts a few short tasks on your account and removes them afterwards.</p>
    {error ? <p role="alert" className={classes.error}>{error}</p> : null}
    {reportProps ? <div {...reportProps}>{report}</div> : report}
    {actionPosition === "after" ? <div className={classes.actions}>{action}</div> : null}
  </>;
  return Frame ? <Frame {...frameProps}>{content}</Frame> : content;
}

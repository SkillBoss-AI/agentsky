import type { ButtonHTMLAttributes, ElementType, HTMLAttributes, InputHTMLAttributes, ReactNode } from "react";

export type CatalogHostingState = { hosting: "platform" } | { hosting: "seller"; endpoint_url: string; secret?: string };
export type CatalogHostingClasses = { heading?: string; description?: string; addressRow?: string; addressLabel?: string; saveAction?: string; secret?: string; secretHeading?: string; note?: string; actions?: string; error?: string };

/** The complete maker hosting form; hosts retain authorization, transient secrets and API mutations. */
export function CatalogHosting({ state, address, secret, busy, error, onAddress, onSave, onReplace, onSandbox, input, button, classes = {}, heading: Heading = "h2", frame: Frame, frameProps }: {
  state: CatalogHostingState | null; address: string; secret: string | null; busy: boolean; error: string | null;
  onAddress: (value: string) => void; onSave: () => void; onReplace: () => void; onSandbox: () => void;
  input: (props: Omit<InputHTMLAttributes<HTMLInputElement>, "size">) => ReactNode;
  button: (props: ButtonHTMLAttributes<HTMLButtonElement>, outline?: boolean) => ReactNode;
  classes?: CatalogHostingClasses; heading?: "h2" | "h4"; frame?: ElementType; frameProps?: HTMLAttributes<HTMLElement>;
}) {
  if (!state) return null;
  const hosted = state.hosting === "seller";
  const changed = hosted && address.trim() !== state.endpoint_url;
  const save = button({ disabled: busy || address.trim().length === 0 || (hosted && !changed), onClick: onSave, children: busy ? "Saving…" : hosted ? "Change address" : "Run on my server" });
  const content = <>
    <Heading className={classes.heading}>Where it runs</Heading>
    <p className={classes.description}>{hosted
      ? "Tasks given to this agent are sent to your own server instead of a sandbox. People are told so, and where, before their first task."
      : "This agent runs in a sandbox. If it runs on a server of your own instead, enter its address and each task is sent there with a pass for that one task."}</p>
    <div className={classes.addressRow}>
      <label className={classes.addressLabel}>Your server&apos;s address
        {input({ value: address, maxLength: 2000, inputMode: "url", onChange: event => onAddress(event.target.value), placeholder: "https://agent.example.com/tasks", "aria-label": "Your server's address" })}
      </label>
      {classes.saveAction ? <div className={classes.saveAction}>{save}</div> : save}
    </div>
    {secret ? <div className={classes.secret} data-market-hosting-secret>
      <p role="status" className={classes.secretHeading}>Copy now. Only shown once.</p>
      {input({ readOnly: true, value: secret, "aria-label": "Secret key", onFocus: event => event.currentTarget.select() })}
      <p className={classes.note}>Verify request signatures with this key.</p>
    </div> : null}
    {hosted ? <>
      <div className={classes.actions}>
        {button({ disabled: busy, onClick: onReplace, children: "Replace key" }, true)}
        {button({ disabled: busy, onClick: onSandbox, children: "Run in a sandbox again" }, true)}
      </div>
      <p className={classes.note}>A version that is already public keeps running where it was approved to run. A new address reaches other people when a new submission is approved.</p>
    </> : null}
    {error ? <p role="alert" className={classes.error}>{error}</p> : null}
  </>;
  return Frame ? <Frame {...frameProps}>{content}</Frame> : content;
}

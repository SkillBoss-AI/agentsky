"use client";

import { useEffect, useId, useRef, useState, type ComponentType, type HTMLAttributes, type KeyboardEvent, type ReactNode } from "react";
import { RadioGroup } from "@base-ui/react/radio-group";
import { Radio } from "@base-ui/react/radio";
import { ArrowRight, Check, CircleHelp, Link2, Pencil, Upload } from "lucide-react";
import { Card } from "./card";
import { Button } from "./button";
import { Checkbox } from "./checkbox";
import { DropZone, type DropZoneHandle } from "./drop-zone";
import { Input } from "./input";
import { NumberBadge } from "./number-badge";
import { askActionDisabled, askBody, askFillCanSubmit, askFillLocked, askHasLine, askTitleFolds, askTogglePick } from "./ask-card-model";
import { cn } from "./utils";

/** One choice in an options ask. */
export type AskCardOption = { value: string; label: string; description?: string; disabled?: boolean };

/** One button in an ask. A secondary action is drawn outlined beside the primary one. */
export type AskCardAction = { label: string; onClick: () => void; secondary?: boolean; disabled?: boolean; busy?: boolean; title?: string };

/** One line of a confirm ask's summary. */
export type AskCardSummaryRow = { label: string; value: ReactNode };

/** Pick one (or several) of the agent's options. */
export type AskCardOptionsForm = {
  form: "options";
  options: AskCardOption[];
  value: string | null;
  onValueChange: (value: string) => void;
  multiple?: { values: string[]; onChange: (values: string[]) => void };
  /** A trailing row that belongs to the option list, such as "Write your own answer". */
  afterOptions?: ReactNode;
};

/** Type a value; `secret` masks it and keeps the browser from remembering it. */
export type AskCardFillForm = {
  form: "fill";
  value: string;
  onValueChange: (value: string) => void;
  onSubmit: () => void;
  label: string;
  placeholder?: string;
  secret?: boolean;
  submitLabel: string;
  /** Extra gating the submit button needs beyond a non-empty value (for example a consent tick). */
  submitDisabled?: boolean;
  busy?: boolean;
  /** Shown between the field and its buttons, such as a consent checkbox. */
  consent?: ReactNode;
  secondary?: AskCardAction[];
};

/** Drop or pick a file, or paste a link to it. */
export type AskCardFileForm = {
  form: "file";
  onFiles: (files: File[]) => void;
  accept?: string;
  multiple?: boolean;
  dropLabel?: string;
  link?: { value: string; onValueChange: (value: string) => void; onSubmit: () => void; placeholder?: string; submitLabel?: string };
};

/** Approve or decline what the summary says. */
export type AskCardConfirmForm = {
  form: "confirm";
  summary?: AskCardSummaryRow[];
  actions: AskCardAction[];
};

/** A card with nothing to answer, such as a request seen in a read-only conversation. */
export type AskCardNoForm = { form?: undefined };

/** Which of the four ways the person answers. */
export type AskCardForm = AskCardOptionsForm | AskCardFillForm | AskCardFileForm | AskCardConfirmForm | AskCardNoForm;

/** Props shared by every form of {@link AskCard}. */
export type AskCardProps = AskCardForm & Omit<HTMLAttributes<HTMLElement>, "title" | "children"> & {
  /** One line naming what is asked. Long text folds behind "Show more". */
  title: string;
  icon?: ComponentType<{ className?: string; "aria-hidden"?: boolean }>;
  /** The given answer. When set it replaces the form's controls. */
  answer?: ReactNode;
  /** One quiet line about what happens next. */
  status?: ReactNode;
  error?: string | null;
  disabled?: boolean;
  /** Anything the request needs after its form, such as a free-text composer or a live view. */
  children?: ReactNode;
};

/**
 * The last row of an options ask that also takes free text: drawn as one more option, with a pencil where the others
 * have their number, so it reads as a way to answer and not a caption. Pressing it opens the caller's answer field.
 */
export function AskCardWriteRow({ label, onClick, disabled = false }: { label: string; onClick: () => void; disabled?: boolean }) {
  return <Button type="button" variant="ghost" disabled={disabled} onClick={onClick} data-ask-write
    className="h-auto! min-h-11 w-full justify-start whitespace-normal rounded-control! px-2 py-1.5 text-left font-normal">
    <span className="flex min-w-0 flex-1 items-start gap-3">
      <span aria-hidden className="grid size-6 shrink-0 place-items-center rounded-full border border-line/70 bg-muted/30 text-muted-ink"><Pencil className="size-3" /></span>
      <span className="min-w-0 flex-1 break-words py-0.5 text-ui text-muted-ink">{label}</span>
    </span>
  </Button>;
}

/**
 * The one card an agent uses to ask the person for something inside the
 * conversation: pick an option, fill a value or secret, give a file, or
 * confirm. The caller owns persistence and the answer endpoint.
 */
export function AskCard(props: AskCardProps) {
  const { title, icon: Icon = CircleHelp, answer, status, error, disabled = false, children, className, form: _form, ...rest } = props;
  const titleId = useId();
  const long = askTitleFolds(title);
  const [open, setOpen] = useState(false);
  const attributes = stripFormProps(rest);
  const answered = askBody(answer, props.form ?? null) === "answer";
  const answerRef = useRef<HTMLParagraphElement>(null);
  const wasAnswered = useRef(answered);
  // Answering removes the control that had focus. Focus then lands on the answer, so the keyboard keeps its
  // place in the conversation; an answer that arrives while focus is elsewhere leaves it there.
  useEffect(() => {
    if (answered && !wasAnswered.current && (!document.activeElement || document.activeElement === document.body)) answerRef.current?.focus({ preventScroll: true });
    wasAnswered.current = answered;
  }, [answered]);
  return <Card variant="panel" role="group" aria-labelledby={titleId} data-ask-form={props.form ?? "none"} {...attributes}
    className={cn("flex w-full flex-col gap-3 p-3 sm:p-4", className)}>
    <div className="flex items-start gap-2">
      <Icon className="mt-0.5 size-4 shrink-0 text-muted-ink" aria-hidden />
      <div className="flex min-w-0 flex-1 flex-col items-start gap-1">
        <p id={titleId} className={cn("whitespace-pre-wrap break-words text-ui font-medium leading-relaxed text-ink", long && !open && "line-clamp-4")}>{title}</p>
        {long && <Button type="button" variant="ghost" size="xs" className="-ml-2.5 text-meta text-muted-ink" aria-expanded={open} aria-controls={titleId} onClick={() => setOpen(value => !value)}>{open ? "Show less" : "Show more"}</Button>}
      </div>
    </div>
    {answered
      ? <p ref={answerRef} tabIndex={-1} role="status" data-ask-answer className="flex items-start gap-2 break-words text-ui text-ink outline-none"><Check className="mt-0.5 size-4 shrink-0 text-muted-ink" aria-hidden /><span className="min-w-0">{answer}</span></p>
      : <AskBody props={props} labelledBy={titleId} disabled={disabled} />}
    {error && <p role="alert" className="text-meta text-destructive">{error}</p>}
    {children}
    {askHasLine(status) && <p role="status" className="text-ui text-muted-foreground">{status}</p>}
  </Card>;
}

const FORM_KEYS = ["options", "value", "onValueChange", "multiple", "afterOptions", "onSubmit", "label", "placeholder", "secret", "submitLabel", "submitDisabled", "busy", "consent", "secondary", "onFiles", "accept", "dropLabel", "link", "summary", "actions"];

function stripFormProps(rest: Record<string, unknown>): HTMLAttributes<HTMLElement> {
  return Object.fromEntries(Object.entries(rest).filter(([key]) => !FORM_KEYS.includes(key))) as HTMLAttributes<HTMLElement>;
}

function AskBody({ props, labelledBy, disabled }: { props: AskCardForm; labelledBy: string; disabled: boolean }) {
  switch (props.form) {
    case "options": return <OptionsBody {...props} labelledBy={labelledBy} disabled={disabled} />;
    case "fill": return <FillBody {...props} disabled={disabled} />;
    case "file": return <FileBody {...props} disabled={disabled} />;
    case "confirm": return <ConfirmBody {...props} disabled={disabled} />;
    default: return null;
  }
}

function ActionButton({ action, disabled, type = "button" }: { action: AskCardAction; disabled: boolean; type?: "button" | "submit" }) {
  return <Button type={type} variant={action.secondary ? "outline" : undefined} disabled={askActionDisabled(disabled, action)} aria-busy={action.busy || undefined} title={action.title} onClick={action.onClick}>
    {action.label}
  </Button>;
}

function OptionsBody({ options, value, onValueChange, multiple, afterOptions, labelledBy, disabled }: AskCardOptionsForm & { labelledBy: string; disabled: boolean }) {
  if (!options.length) return afterOptions ? <>{afterOptions}</> : null;
  const onDigit = (event: KeyboardEvent<HTMLElement>) => {
    if (disabled || event.metaKey || event.ctrlKey || event.altKey || !/^[1-9]$/.test(event.key)) return;
    if (event.target instanceof Element && event.target.closest("input:not([type=checkbox]):not([type=radio]), textarea, [contenteditable]")) return;
    const option = options[Number(event.key) - 1];
    if (!option || option.disabled) return;
    event.preventDefault();
    if (multiple) multiple.onChange(askTogglePick(multiple.values, option.value, !multiple.values.includes(option.value)));
    else onValueChange(option.value);
  };
  if (multiple) return <fieldset className="space-y-2" disabled={disabled} aria-labelledby={labelledBy} onKeyDown={onDigit}>
    <legend className="text-ui text-muted-foreground">Choose all that apply</legend>
    {options.map((option, index) => <label key={option.value} className="flex items-start gap-2 text-ui">
      <Checkbox disabled={disabled || option.disabled} aria-keyshortcuts={index < 9 ? String(index + 1) : undefined} checked={multiple.values.includes(option.value)}
        onCheckedChange={checked => multiple.onChange(askTogglePick(multiple.values, option.value, Boolean(checked)))} />
      <span><span>{option.label}</span>{option.description && <span className="block text-muted-foreground">{option.description}</span>}</span>
    </label>)}
    {afterOptions}
  </fieldset>;
  return <div className="flex flex-col gap-0.5" onKeyDown={onDigit}>
    <RadioGroup<string | null> value={value} onValueChange={next => { if (next !== null) onValueChange(next); }} disabled={disabled} aria-labelledby={labelledBy} className="flex flex-col gap-0.5">
      {options.map((option, index) => <Radio.Root key={option.value} value={option.value} disabled={option.disabled}
        render={<Button variant="ghost" />} nativeButton aria-label={option.label} aria-keyshortcuts={index < 9 ? String(index + 1) : undefined} aria-describedby={option.description ? `${labelledBy}-option-${index}` : undefined}
        className="group/choice h-auto! min-h-11 w-full justify-start whitespace-normal rounded-control! px-2 py-1.5 text-left font-normal data-checked:bg-muted/40 data-checked:text-ink">
        <span className="flex min-w-0 flex-1 items-start gap-3">
          <NumberBadge count={index + 1} decorative className="size-6 min-w-6 shrink-0 border-line/70 bg-muted/30 px-0 font-normal text-muted-ink" />
          <span className="min-w-0 flex-1 break-words py-0.5 text-ui"><span>{option.label}</span>{option.description && <span id={`${labelledBy}-option-${index}`} className="mt-0.5 block text-meta text-muted-ink">{option.description}</span>}</span>
          <ArrowRight className="my-1 size-4 shrink-0 text-muted-ink opacity-0 group-data-checked/choice:opacity-100" aria-hidden />
        </span>
      </Radio.Root>)}
    </RadioGroup>
    {afterOptions}
  </div>;
}

function FillBody({ value, onValueChange, onSubmit, label, placeholder, secret, submitLabel, submitDisabled, busy, consent, secondary = [], disabled }: AskCardFillForm & { disabled: boolean }) {
  const locked = askFillLocked({ disabled, busy });
  const canSubmit = askFillCanSubmit({ value, disabled, busy, submitDisabled });
  return <form className="flex flex-col gap-2" onSubmit={event => { event.preventDefault(); if (canSubmit) onSubmit(); }}>
    <Input type={secret ? "password" : "text"} value={value} onChange={event => onValueChange(event.target.value)} disabled={locked}
      autoComplete="off" spellCheck={secret ? false : undefined} placeholder={placeholder} aria-label={label}
      className={cn("min-w-0 flex-1", secret && "font-mono")} />
    {consent}
    <div className="flex flex-wrap items-center justify-end gap-2">
      {secondary.map(action => <Button key={action.label} type="button" variant={action.secondary ? "outline" : "ghost"} disabled={askActionDisabled(locked, action)} aria-busy={action.busy || undefined} title={action.title} onClick={action.onClick}>{action.label}</Button>)}
      <Button type="submit" disabled={!canSubmit} aria-busy={busy || undefined}>{submitLabel}</Button>
    </div>
  </form>;
}

function FileBody({ onFiles, accept, multiple = false, dropLabel = "Drop a file here, or choose one", link, disabled }: AskCardFileForm & { disabled: boolean }) {
  const picker = useRef<DropZoneHandle>(null);
  return <div className="flex flex-col gap-2">
    <DropZone ref={picker} accept={accept} multiple={multiple} overlay="inline" onFiles={onFiles} disabled={disabled}
      className="relative flex min-h-20 items-center justify-center rounded-control border border-dashed border-line bg-muted/20 p-3">
      <Button type="button" variant="ghost" disabled={disabled} onClick={() => picker.current?.openPicker()} className="text-ui font-normal text-muted-ink">
        <Upload aria-hidden />{dropLabel}
      </Button>
    </DropZone>
    {link && <form className="flex items-center gap-2" onSubmit={event => { event.preventDefault(); if (!disabled && link.value.trim()) link.onSubmit(); }}>
      <Link2 className="size-4 shrink-0 text-muted-ink" aria-hidden />
      <Input type="url" value={link.value} onChange={event => link.onValueChange(event.target.value)} disabled={disabled}
        placeholder={link.placeholder ?? "Or paste a link"} aria-label={link.placeholder ?? "Or paste a link"} className="min-w-0 flex-1" />
      <Button type="submit" variant="outline" disabled={disabled || !link.value.trim()}>{link.submitLabel ?? "Send"}</Button>
    </form>}
  </div>;
}

function ConfirmBody({ summary, actions, disabled }: AskCardConfirmForm & { disabled: boolean }) {
  return <div className="flex flex-col gap-3">
    {summary && summary.length > 0 && <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-ui">
      {summary.map(row => <div key={row.label} className="contents"><dt className="text-muted-ink">{row.label}</dt><dd className="min-w-0 break-words text-ink">{row.value}</dd></div>)}
    </dl>}
    {actions.length > 0 && <div className="flex flex-wrap items-center gap-2">
      {actions.map(action => <ActionButton key={action.label} action={action} disabled={disabled} />)}
    </div>}
  </div>;
}

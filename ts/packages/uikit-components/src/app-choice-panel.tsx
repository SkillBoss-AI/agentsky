"use client";

import { useId, useState, type ReactNode } from "react";
import { RadioGroup } from "@base-ui/react/radio-group";
import { Radio } from "@base-ui/react/radio";
import { ArrowRight, CircleHelp, X } from "lucide-react";
import { Card } from "./card";
import { Checkbox } from "./checkbox";
import { Button } from "./button";
import { Tooltip, TooltipTrigger, TooltipContent } from "./tooltip";
import { NumberBadge } from "./number-badge";
import { cn } from "./utils";

export type AppChoiceOption = { value: string; label: string; description?: string; disabled?: boolean };

/** Explicit choice card. Selection and submission are separate; the caller owns the footer and persistence. */
export function AppChoicePanel({ title = "Question", question, options, value, onValueChange, multiple, disabled = false, afterOptions, footer, error, onClose, closeLabel = "Close question", className }: {
  title?: string;
  question: string;
  options: AppChoiceOption[];
  value: string | null;
  onValueChange: (value: string) => void;
  multiple?: { values: string[]; onChange: (values: string[]) => void };
  disabled?: boolean;
  /** A trailing row that belongs to the option list (an "other" affordance), spaced like an option rather than like the footer. */
  afterOptions?: ReactNode;
  footer?: ReactNode;
  error?: string | null;
  onClose?: () => void;
  closeLabel?: string;
  className?: string;
}) {
  const questionId = useId();
  const longQuestion = question.length > 280 || question.split("\n").length > 4;
  const [questionOpen, setQuestionOpen] = useState(false);
  return <Card variant="panel" className={cn("flex w-full flex-col gap-4 border-line/70 bg-panel p-3 shadow-[var(--shadow-control)] sm:p-4", className)}>
    <div className="flex items-center gap-2 text-ui text-muted-ink">
      <CircleHelp className="size-4" aria-hidden />
      <span>{title}</span>
      {onClose && <Tooltip className="ml-auto"><TooltipTrigger render={<Button variant="ghost" size="icon-sm" disabled={disabled} aria-label={closeLabel} onClick={onClose} />}><X aria-hidden /></TooltipTrigger><TooltipContent>{closeLabel}</TooltipContent></Tooltip>}
    </div>
    <div className="flex flex-col items-start gap-1">
      <p id={questionId} className={cn("whitespace-pre-wrap break-words text-ui font-medium leading-relaxed text-ink", longQuestion && !questionOpen && "line-clamp-4")}>{question}</p>
      {longQuestion && <Button type="button" variant="ghost" size="xs" className="-ml-2.5 text-meta text-muted-ink" aria-expanded={questionOpen} aria-controls={questionId} onClick={() => setQuestionOpen(open => !open)}>{questionOpen ? "Show less" : "Show more"}</Button>}
    </div>
    {options.length === 0 ? null : multiple ? <fieldset className="space-y-2" disabled={disabled} aria-labelledby={questionId}>
      <legend className="text-ui text-muted-foreground">Choose all that apply</legend>
      {options.map(option => <label key={option.value} className="flex items-start gap-2 text-ui">
        <Checkbox disabled={disabled || option.disabled} checked={multiple.values.includes(option.value)}
          onCheckedChange={checked => multiple.onChange(checked
            ? [...multiple.values.filter(value => value !== option.value), option.value]
            : multiple.values.filter(value => value !== option.value))} />
        <span><span>{option.label}</span>{option.description && <span className="block text-muted-foreground">{option.description}</span>}</span>
      </label>)}
    </fieldset> : <div className="flex flex-col gap-0.5">
      <RadioGroup<string | null> value={value} onValueChange={next => { if (next !== null) onValueChange(next); }} disabled={disabled} aria-labelledby={questionId} className="flex flex-col gap-0.5">
        {/* Rows share the card's text rhythm: a 13/20 label with 2px of padding sits
            on the 24px badge's centre line. The inner block is centred in the row
            (44px on touch), and inside it the badge aligns with the label's first
            line, so a wrapped label or a description starts beside the badge. */}
        {options.map((option, index) => <Radio.Root key={option.value} value={option.value} disabled={option.disabled}
          render={<Button variant="ghost" />} nativeButton aria-label={option.label} aria-describedby={option.description ? `${questionId}-option-${index}` : undefined}
          className="group/choice h-auto! min-h-11 w-full justify-start whitespace-normal rounded-control! px-2 py-1.5 text-left font-normal data-checked:bg-muted/40 data-checked:text-ink">
          <span className="flex min-w-0 flex-1 items-start gap-3">
            <NumberBadge count={index + 1} decorative className="size-6 min-w-6 shrink-0 border-line/70 bg-muted/30 px-0 font-normal text-muted-ink" />
            <span className="min-w-0 flex-1 break-words py-0.5 text-ui"><span>{option.label}</span>{option.description && <span id={`${questionId}-option-${index}`} className="mt-0.5 block text-meta text-muted-ink">{option.description}</span>}</span>
            <ArrowRight className="my-1 size-4 shrink-0 text-muted-ink opacity-0 group-data-checked/choice:opacity-100" aria-hidden />
          </span>
        </Radio.Root>)}
      </RadioGroup>
      {afterOptions}
    </div>}
    {error && <p role="alert" className="text-meta text-destructive">{error}</p>}
    {footer}
  </Card>;
}

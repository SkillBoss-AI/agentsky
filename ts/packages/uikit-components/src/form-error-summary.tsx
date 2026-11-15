"use client";

import { CircleAlert } from "lucide-react";
import { useEffect, useRef, type HTMLAttributes } from "react";
import { cn } from "./utils";

/** One field that failed its check: the field's element id, its label as the form shows it, and what to fix. */
export type FormFieldError = { field: string; label: string; message: string };

export type FormErrorSummaryTranslate = (english: string, values?: Record<string, string | number>) => string;

const english: FormErrorSummaryTranslate = (text, values) =>
  values ? text.replace(/\{(\w+)\}/g, (match, name: string) => (name in values ? String(values[name]) : match)) : text;

export type FormErrorSummaryProps = {
  /** The fields to fix, in the form's order. Nothing is drawn while it is empty. */
  errors: readonly FormFieldError[];
  /** Changes on every failed submit; each change puts the keyboard on the summary. */
  attempt: number;
  /** Shows a field that is out of view (in a closed dialog or section) and puts the keyboard on it. Without it the
   *  field with that id is focused where it is. */
  onFocusField?: (field: string) => void;
  t?: FormErrorSummaryTranslate;
} & Omit<HTMLAttributes<HTMLDivElement>, "role" | "tabIndex" | "children">;

/**
 * The error summary of a long form: drawn above the form after a failed submit when the form holds four fields or
 * more, or when a field in error is out of view. One line says how many fields need a fix, then each one as
 * "Field: what to fix", a link that takes the keyboard to its field. It is an `alert`, and the keyboard moves to it on
 * each failed submit; each field still carries its own error under it. Mirrors the Mac's `FormErrorSummary`.
 */
export function FormErrorSummary({ errors, attempt, onFocusField, t = english, className, ...props }: FormErrorSummaryProps) {
  const box = useRef<HTMLDivElement>(null);
  const shown = errors.length > 0;
  useEffect(() => {
    if (attempt > 0 && shown) box.current?.focus();
  }, [attempt, shown]);
  if (!shown) return null;
  const focusField = (field: string) => {
    if (onFocusField) { onFocusField(field); return; }
    document.getElementById(field)?.focus();
  };
  return (
    <div
      {...props}
      ref={box}
      role="alert"
      tabIndex={-1}
      data-form-error-summary
      className={cn("flex items-start gap-3 rounded-card border border-destructive/25 bg-destructive/8 px-3 py-3 text-ui leading-5 text-ink outline-none focus-visible:ring-[3px] focus-visible:ring-ring/24", className)}
    >
      <CircleAlert className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="font-medium">{errors.length === 1 ? t("1 field needs a fix") : t("{count} fields need a fix", { count: errors.length })}</p>
        <ul className="mt-1 flex flex-col gap-0.5">
          {errors.map((error) => (
            <li key={error.field}>
              <a
                href={`#${error.field}`}
                data-form-error-field={error.field}
                className="underline decoration-destructive/40 underline-offset-2 hover:decoration-destructive"
                onClick={(event) => { event.preventDefault(); focusField(error.field); }}
              >
                {t("{label}: {message}", { label: error.label, message: error.message })}
              </a>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

"use client";

import { useEffect, useState, type CSSProperties } from "react";
import { RadioGroup } from "@base-ui/react/radio-group";
import { Radio } from "@base-ui/react/radio";

import { ACCENTS, accentLabel, applyAccent, readStoredAccent, type AccentValue } from "./accent";
import { Tooltip, TooltipContent, TooltipTrigger } from "./tooltip";

type Translate = (english: string, values?: Readonly<Record<string, string | number>>) => string;

const identity: Translate = (english, values) => (values ? english.replace(/\{(\w+)\}/g, (match, name) => String(values[name] ?? match)) : english);

/** The accent swatches: one radio per accent, the chosen one ringed in its
 *  own colour. Each shows its Pantone colour and, on hover or focus, its
 *  Pantone Color of the Year. `translate` turns its English words into the
 *  page's language. */
export function AccentPicker({ translate = identity }: { translate?: Translate }) {
  const [accent, setAccent] = useState<AccentValue | null>(null);
  useEffect(() => { setAccent(readStoredAccent()); }, []);
  return (
    <div>
      <p className="mb-2 text-xs text-muted-ink">{translate("Accent color")}</p>
      <RadioGroup<string | null>
        aria-label={translate("Accent color")}
        value={accent}
        onValueChange={(value) => {
          if (value === null) return;
          setAccent(value as AccentValue);
          applyAccent(value as AccentValue);
        }}
        className="flex flex-wrap gap-1"
      >
        {ACCENTS.map((a) => {
          const color = a.pantone;
          const tipId = `accent-tip-${a.value}`;
          // The trigger is a span around the radio, not the radio itself: the
          // radio keeps its own ref, and sharing one element left the tooltip
          // without an anchor, so it closed as soon as it opened. Focus on the
          // radio bubbles to the span; the radio names the tooltip itself.
          return (
            <Tooltip key={a.value}>
              <TooltipTrigger>
              <Radio.Root
                value={a.value}
                aria-label={accentLabel(a, translate)}
                aria-describedby={tipId}
                className="group/swatch flex min-h-11 w-16 cursor-pointer flex-col items-center gap-1 rounded-card px-1 py-1.5 outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span
                  aria-hidden="true"
                  className="size-7 shrink-0 rounded-full ring-1 ring-inset ring-border transition-shadow group-data-checked/swatch:shadow-[0_0_0_2px_var(--ast-canvas),0_0_0_4px_var(--swatch)]"
                  style={{ backgroundColor: color, "--swatch": color } as CSSProperties}
                />
                <span aria-hidden="true" className="text-center text-meta leading-tight text-secondary-ink group-data-checked/swatch:font-medium group-data-checked/swatch:text-ink">{accentLabel(a, translate)}</span>
              </Radio.Root>
              </TooltipTrigger>
              <TooltipContent id={tipId} side="bottom">{a.year ? translate("Pantone Color of the Year {year}", { year: a.year }) : translate(a.pantoneName)}</TooltipContent>
            </Tooltip>
          );
        })}
      </RadioGroup>
    </div>
  );
}

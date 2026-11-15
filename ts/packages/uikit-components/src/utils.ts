import { clsx, type ClassValue } from "clsx"
import { extendTailwindMerge } from "tailwind-merge"

/**
 * The design system renames the font-size scale to product words (`text-ui`,
 * `text-subhead`, …). tailwind-merge cannot tell those from text COLOUR
 * utilities (`text-ink`, `text-faint`, …) — both are `text-*` — so in any
 * cn() call carrying a size and a colour it treats them as one group and keeps
 * only the last, silently dropping the other.
 *
 * That is why the agent page's tabs rendered at the browser default 16px:
 * `cn("… text-ui …", active ? "text-ink" : "text-muted-ink")` merged down to
 * the colour alone. It is also why call sites reach for Tailwind's `text-xs` /
 * `text-sm` instead of the scale — those survive the merge, so the scale looks
 * broken and the default looks like it works.
 *
 * Declaring the scale here restores two groups, so a size and a colour can
 * coexist in one cn() again. Keep this list in sync with the `--text-*` tokens
 * in `tokens.css`. A test derives the canonical set from that file at test time
 * and fails in both directions when the two drift.
 */
export const FONT_SIZE_STEPS = [
  "eyebrow",
  "caption",
  "meta",
  "ui",
  "cta",
  "prose",
  "reading",
  "trace",
  "subhead",
  "title",
  "display",
  "metric",
  "number",
  "hero",
  "item",
  "question",
  "code",
] as const

/**
 * The design system's corner names (`rounded-control`, `rounded-card`, …).
 * Unknown to tailwind-merge, an override such as `rounded-pill` on a control
 * did not replace its `rounded-control` — both survived and CSS order picked
 * the corner. Declaring them makes the later corner win, as for any other
 * utility. Keep in sync with the `--radius-*` tokens in `tokens.css`.
 */
export const RADIUS_STEPS = ["tiny", "control", "card", "bubble", "composer", "menu", "context", "pill"] as const

const twMerge = extendTailwindMerge({
  extend: {
    classGroups: {
      "font-size": [{ text: [...FONT_SIZE_STEPS] }],
    },
    theme: {
      radius: [...RADIUS_STEPS],
    },
  },
})

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

/** A persisted sidebar width is data, never an arbitrary CSS value. */
export function parseSidebarWidth(value: string | undefined): number | undefined {
  if (!value || !/^\d{3}$/.test(value)) return undefined;
  const width = Number(value);
  return width >= 220 && width <= 900 ? width : undefined;
}

/** Reveal a horizontal option without scrolling its vertical ancestors. */
export function revealStripOption(list: HTMLElement | null, option: HTMLElement | undefined) {
  if (!list || !option) return;
  const viewport = list.getBoundingClientRect();
  const item = option.getBoundingClientRect();
  const style = list.ownerDocument.defaultView?.getComputedStyle(list);
  const paddingLeft = Number.parseFloat(style?.paddingLeft ?? "0") || 0;
  const paddingRight = Number.parseFloat(style?.paddingRight ?? "0") || 0;
  const innerLeft = viewport.left + list.clientLeft;
  const left = innerLeft + paddingLeft;
  const right = innerLeft + list.clientWidth - paddingRight;
  const delta = item.left < left ? item.left - left : item.right > right ? item.right - right : 0;
  if (!delta || (item.left < left && item.right > right)) return;
  const reducedMotion = list.ownerDocument.defaultView?.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  list.scrollTo?.({ left: list.scrollLeft + delta, behavior: reducedMotion ? "instant" : "smooth" });
}

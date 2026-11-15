// The accents and how they are stored. No "use client" here on purpose: a
// server layout reads ACCENTS to build its boot script, and a client module's
// exports reach the server only as references.

import { ACCENT_COOKIE, writeAppearanceCookie } from "./appearance-sync";

/** localStorage key the accent is kept in, per app; the domain cookie is the
 *  copy every app shares. */
export const ACCENT_STORAGE_KEY = "agentsky-accent";

/** Every accent the stylesheet has a ramp for, in display order: AgentSky's own
 *  blue, then Pantone Colors of the Year around the colour wheel. Each is
 *  labelled with one word; `pantoneName` is Pantone's own name and `year` its
 *  Color of the Year, shown in the tooltip, and 0 for the brand's own colour. `pantone` is the Pantone hex: the swatch, and the
 *  accent's brand colour in both themes. "blue" keeps its stored value but is
 *  Classic Blue now, not the old brand blue. */
export const ACCENTS = [
  { value: "sky", label: "Sky", pantoneName: "Sky", year: 0, pantone: "#1683f3" },
  { value: "blue", label: "Blue", pantoneName: "Classic Blue", year: 2020, pantone: "#0f4c81" },
  { value: "ultraviolet", label: "Violet", pantoneName: "Ultra Violet", year: 2018, pantone: "#5f4b8b" },
  { value: "vivamagenta", label: "Magenta", pantoneName: "Viva Magenta", year: 2023, pantone: "#bb2649" },
  { value: "peachfuzz", label: "Peach", pantoneName: "Peach Fuzz", year: 2024, pantone: "#ffbe98" },
  { value: "mochamousse", label: "Mocha", pantoneName: "Mocha Mousse", year: 2025, pantone: "#a47864" },
  { value: "greenery", label: "Greenery", pantoneName: "Greenery", year: 2017, pantone: "#88b04b" },
  { value: "emerald", label: "Emerald", pantoneName: "Emerald", year: 2013, pantone: "#009473" },
  { value: "clouddancer", label: "Cloud", pantoneName: "Cloud Dancer", year: 2026, pantone: "#f0eee9" },
] as const;

/** An accent's name in the page's language. Pantone's name is the lookup key, because a short label such as "Cloud" also means other things in a shared dictionary. */
export function accentLabel(accent: { label: string; pantoneName: string }, translate: (english: string) => string): string {
  const translated = translate(accent.pantoneName);
  return translated === accent.pantoneName ? accent.label : translated;
}

export type AccentValue = (typeof ACCENTS)[number]["value"];

/** The accent for anyone who has not chosen one. It is applied, never saved,
 *  so changing it here reaches everyone who never chose. */
export const DEFAULT_ACCENT: AccentValue = "sky";

/** Accent names from earlier palettes, mapped to the nearest current one. */
export const LEGACY_ACCENTS: Readonly<Record<string, AccentValue>> = {
  violet: "ultraviolet", pink: "vivamagenta", red: "vivamagenta", orange: "peachfuzz", green: "greenery", teal: "emerald", graphite: "clouddancer",
  livingcoral: "peachfuzz", illuminating: "greenery",
};

/** The saved accent; the default when nothing valid is saved. */
export function readStoredAccent(): AccentValue {
  try {
    const raw = localStorage.getItem(ACCENT_STORAGE_KEY);
    const stored = raw ? (LEGACY_ACCENTS[raw] ?? raw) : null;
    if (stored && ACCENTS.some((a) => a.value === stored)) return stored as AccentValue;
  } catch {
    // localStorage unavailable (private browsing): the default applies.
  }
  return DEFAULT_ACCENT;
}

/** Applies an accent to the document root and persists it for this app
 *  (localStorage) and for every app on the domain (cookie). */
export function applyAccent(value: AccentValue): void {
  document.documentElement.setAttribute("data-accent", value);
  try {
    localStorage.setItem(ACCENT_STORAGE_KEY, value);
  } catch {
    // A write that fails leaves the accent applied for this session.
  }
  writeAppearanceCookie(ACCENT_COOKIE, value);
}

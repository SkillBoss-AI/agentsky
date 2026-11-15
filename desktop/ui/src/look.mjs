import { ACCENTS, DEFAULT_ACCENT } from "./web-accents.mjs";

const DARK = "(prefers-color-scheme: dark)";

/** Sets the web's accent on this page (`data-accent`, none for the default) and returns the accent it set. */
export function applyAccent(value) {
  const known = ACCENTS.some((entry) => entry.value === value) ? value : DEFAULT_ACCENT;
  if (known === DEFAULT_ACCENT) delete document.documentElement.dataset.accent;
  else document.documentElement.dataset.accent = known;
  return known;
}

/**
 * Calls `listener` whenever this page's colours change: light or dark (the
 * Appearance setting or the system), or the accent. Returns the function that
 * stops listening.
 */
export function onLookChange(listener) {
  const scheme = window.matchMedia(DARK);
  const accent = new MutationObserver(() => listener());
  scheme.addEventListener("change", listener);
  accent.observe(document.documentElement, { attributes: true, attributeFilter: ["data-accent"] });
  return () => {
    scheme.removeEventListener("change", listener);
    accent.disconnect();
  };
}

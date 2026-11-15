/**
 * Layer 1 locale resolver — pure mechanism, no JSON imports, no hardcoded
 * locale list. Locale bundles are registered at startup via `registerLocale()`,
 * called by the auto-generated `locales/index.ts`. External consumers may call
 * `registerLocale()` to add languages at any point before the first translate call.
 *
 * Adding a language:
 *   1. Drop a `locales/<bcp47>.json` file with the same key set as en.json.
 *   2. Add an import + registration call to `locales/index.ts`.
 *   3. No other code change required.
 *
 * Fallback chain: zh-TW → zh → en → raw key (never model prose, never blank)
 *
 * Key stability: a key never changes meaning once published. Add a new key to
 * extend; keep the old one for compatibility.
 */

type LocaleBundle = Record<string, string>;

/** The registry backing all translate calls. */
const REGISTRY: Map<string, LocaleBundle> = new Map();

/**
 * Register a locale bundle.
 *
 * Called by `locales/index.ts` at startup and by external consumers adding
 * languages. Safe to call multiple times for the same locale (last write wins).
 *
 * @param bcp47 - BCP-47 language tag, e.g. "en", "zh", "zh-TW".
 * @param bundle - Flat map of locale keys to template strings.
 */
export function registerLocale(bcp47: string, bundle: LocaleBundle): void {
  REGISTRY.set(bcp47, bundle);
}

/**
 * Return the set of currently registered locale tags.
 */
export function getRegisteredLocales(): readonly string[] {
  return [...REGISTRY.keys()];
}

/**
 * Resolve a BCP-47 tag to the best available registered tag.
 *
 * Fallback chain:
 *   1. Exact match (e.g. "zh-TW" if registered)
 *   2. Primary subtag (e.g. "zh-TW" → "zh")
 *   3. "en" if available
 *   4. First registered locale (last resort)
 */
export function resolveLocale(locale: string): string {
  if (REGISTRY.has(locale)) return locale;
  const primary = locale.split("-")[0] ?? "";
  if (primary && REGISTRY.has(primary)) return primary;
  if (REGISTRY.has("en")) return "en";
  const first = REGISTRY.keys().next().value;
  return first ?? locale;
}

/**
 * Interpolate `{placeholder}` occurrences in a template string.
 *
 * Simple named placeholder substitution only — no ICU, no plural forms
 * beyond the optional `_plural` key suffix for count > 1. ICU-grade
 * formatting is the host i18n runtime's responsibility.
 */
function interpolate(
  template: string,
  params?: Record<string, string | number>,
): string {
  if (!params)
    return template
      .replace(/\s*\{[^}]+\}\s*/g, " ")
      .replace(/\s{2,}/g, " ")
      .trim();
  return template
    .replace(/\{(\w+)\}/g, (_, key: string) => {
      const v = params[key];
      return v !== undefined ? String(v) : "";
    })
    .replace(/\s{2,}/g, " ")
    .trim();
}

/**
 * Create a translate function backed by the registered bundle for `locale`.
 *
 * The returned function signature mirrors a minimal subset of next-intl's
 * `t(key, params?)` so callers can swap it out with their own i18n runtime.
 *
 * @param locale - BCP-47 tag. Never pass `navigator.language` — locale is a
 *   product decision, not a browser preference.
 */
export function createTranslate(
  locale: string,
): (key: string, params?: Record<string, string | number>) => string {
  return function translate(
    key: string,
    params?: Record<string, string | number>,
  ): string {
    const primary = locale.split("-")[0] ?? "";
    const localeChain = [locale, primary, "en"].filter(
      (tag, index, tags) => tag.length > 0 && tags.indexOf(tag) === index,
    );
    const bundles = localeChain
      .map((tag) => REGISTRY.get(tag))
      .filter((bundle): bundle is LocaleBundle => bundle !== undefined);
    if (bundles.length === 0) {
      const lastResort = REGISTRY.get(resolveLocale(locale));
      if (lastResort !== undefined) bundles.push(lastResort);
    }

    if (params?.count !== undefined && Number(params.count) > 1) {
      const pluralKey = `${key}_plural`;
      const pluralTemplate = bundles
        .map((bundle) => bundle[pluralKey])
        .find((template) => template !== undefined);
      if (pluralTemplate !== undefined) return interpolate(pluralTemplate, params);
    }

    const template = bundles
      .map((bundle) => bundle[key])
      .find((candidate) => candidate !== undefined);
    if (template !== undefined) return interpolate(template, params);
    // Last resort: return the key itself — never model prose, never blank.
    return key;
  };
}

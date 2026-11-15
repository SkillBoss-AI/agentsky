/**
 * Locale bundle registration.
 *
 * English is the only bundled locale. Everything in this repository is written
 * in English (review rule E13), so translated bundles are not committed here;
 * a host application ships its own translations by calling `registerLocale()`
 * with the same key set as en.json before its first translate call.
 *
 * To bundle another language (owner decision required under E13):
 *   1. Drop a `locales/<bcp47>.json` file with the same key set as en.json.
 *   2. Add an import + registration call to this file.
 *   3. No other code change required.
 */

import { registerLocale } from "../locale-resolver";
import en from "./en.json";

/** All bundled locale data, keyed by BCP-47 tag. Exported for test parity checks. */
export const LOCALE_BUNDLES: Readonly<Record<string, Record<string, string>>> = {
  en,
} as const;

for (const [locale, bundle] of Object.entries(LOCALE_BUNDLES)) {
  registerLocale(locale, bundle as Record<string, string>);
}

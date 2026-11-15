// The Mac app's interface language: the same English / Chinese choice, and the
// same dictionary, as agentsky.dev. The dictionary is keyed by the English
// text (ts/apps/agent-use/src/lib/site-messages.ts explains the format), so the
// app's chrome writes its English and looks the translation up; a string with
// no entry stays in English. web-messages-zh.json is the web's zh.json, copied by
// scripts/sync-web-messages.js so desktop/ builds on its own.
//
// The language comes in on the page's address (`index.html?lang=zh`): the
// app's shell resolves it from Settings, or from macOS's preferred languages
// when nothing was chosen, before the page loads. Reading it from the address
// keeps it synchronous, so constants and the first render are already in the
// right language. Changing it saves the choice and reloads the page.

import zh from "./web-messages-zh.json" with { type: "json" };

/** The interface languages, English first. */
export const LANGUAGES = [
  { code: "en", name: "English", htmlLang: "en" },
  { code: "zh", name: "中文", htmlLang: "zh-CN" },
];

const CATALOGS = { zh };

/** A value as one of the interface languages, or null. Accepts region and script forms (`zh-Hans-CN`). */
export function parseLanguage(value) {
  const primary = String(value ?? "").trim().toLowerCase().split(/[-_]/)[0];
  return LANGUAGES.find((entry) => entry.code === primary)?.code ?? null;
}

function addressLanguage() {
  try {
    return parseLanguage(new URLSearchParams(globalThis.location?.search ?? "").get("lang")) ?? "en";
  } catch {
    return "en";
  }
}

/** The language this page renders in. */
export const LANGUAGE = addressLanguage();

/** The locale dates and times are written in: the Mac's own in English, Chinese on a Chinese page. */
export const LOCALE = LANGUAGE === "zh" ? "zh-CN" : undefined;

/** A time of day as this page's language writes it: `9:00 AM`, `09:00`. */
export function clockTime(hour, minute) {
  const minutes = String(minute).padStart(2, "0");
  return LANGUAGE === "zh" ? `${String(hour).padStart(2, "0")}:${minutes}` : `${hour % 12 || 12}:${minutes} ${hour < 12 ? "AM" : "PM"}`;
}

/** What separates the items of a short list in this page's language. */
export const LIST_SEPARATOR = LANGUAGE === "zh" ? "、" : ", ";

/** A translate function over one language's dictionary; `{name}` placeholders are filled from `values`. */
export function translator(language) {
  const catalog = CATALOGS[language] ?? null;
  return (english, values) => {
    const text = catalog?.[english] ?? english;
    return values ? text.replace(/\{(\w+)\}/g, (match, name) => (name in values ? String(values[name]) : match)) : text;
  };
}

/** Translates English chrome text into the page's language. */
export const t = translator(LANGUAGE);

if (globalThis.document?.documentElement) {
  globalThis.document.documentElement.lang = LANGUAGES.find((entry) => entry.code === LANGUAGE)?.htmlLang ?? "en";
}

/**
 * A list of words as a person reads it in their language, joined by `Intl.ListFormat`: "Ann", "Ann and Bob",
 * "Ann, Bob, and Eve" in English, "Ann、Bob和Eve" in Chinese; `type` "disjunction" joins with "or". `locale` is a
 * language tag ("en", "zh", "zh-CN"); a runtime without `Intl.ListFormat` gets the English form. The web uses this
 * module and the Mac's copy is generated from it, so a list reads the same on both.
 */
export function formatList(items: readonly string[], locale = "en", type: "conjunction" | "disjunction" = "conjunction"): string {
  const words = items.filter((item) => item !== "");
  if (typeof Intl !== "undefined" && typeof Intl.ListFormat === "function") {
    try {
      return new Intl.ListFormat(locale, { style: "long", type }).format(words);
    } catch {
      if (locale !== "en") return formatList(words, "en", type);
    }
  }
  const word = type === "disjunction" ? "or" : "and";
  if (words.length <= 2) return words.join(` ${word} `);
  return `${words.slice(0, -1).join(", ")}, ${word} ${words[words.length - 1]}`;
}

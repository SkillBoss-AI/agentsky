// Markdown emphasis that ends or starts on full-width punctuation next to a CJK letter ("**推荐人：**是一个人") is
// not emphasis under CommonMark's flanking rules, so its asterisks would show. The punctuation moves outside the
// markers, which reads the same and parses. Code spans and fences are left alone.
const CLOSING = /\*\*([^*\n]*?[^\s*])([：:，,。；;！!？?、）)」』”’》〉】])\*\*(?=[^\s*\p{P}])/gu;
const OPENING = /(?<=[^\s*\p{P}])\*\*([（(「『“‘《〈【])([^*\n]*?[^\s*])\*\*/gu;

/** `text` with emphasis that touches full-width punctuation moved so CommonMark reads it. */
export function fixCjkEmphasis(text) {
  if (typeof text !== "string" || !text.includes("**")) return text;
  return text.split(/(```[\s\S]*?```|`[^`\n]*`)/).map((part, index) => (index % 2 ? part : part.replace(CLOSING, "**$1**$2").replace(OPENING, "$1**$2**"))).join("");
}

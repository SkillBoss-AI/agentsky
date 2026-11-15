"use strict";

/** `t` for tests that run a slice of a source file without its imports: the page's English, with its placeholders filled. */
function englishText(english, values) {
  return values ? english.replace(/\{(\w+)\}/g, (match, name) => (name in values ? String(values[name]) : match)) : english;
}

module.exports = { englishText };

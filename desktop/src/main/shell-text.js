"use strict";

const fs = require("node:fs");
const path = require("node:path");

const catalogs = new Map();

function catalog(dist, language) {
  const key = `${dist}:${language}`;
  if (!catalogs.has(key)) {
    let read = null;
    try { read = JSON.parse(fs.readFileSync(path.join(dist, "messages", `${language}.json`), "utf8")); } catch {}
    catalogs.set(key, read);
  }
  return catalogs.get(key);
}

/**
 * A translate function for the words the shell itself shows (notifications, notices it composes), in `language`,
 * over the dictionary the interface package ships (`dist/messages/<language>.json`), so the shell and the windows
 * speak one language. Keyed by the English text; a string with no entry, English, or a package without the
 * dictionary stays in English. `{name}` placeholders are filled from `values` after the lookup.
 */
function shellTranslator(language, dist) {
  const words = language && language !== "en" ? catalog(dist, language) : null;
  return (english, values) => {
    const text = words?.[english] ?? english;
    return values ? text.replace(/\{(\w+)\}/g, (match, name) => (name in values ? String(values[name]) : match)) : text;
  };
}

module.exports = { shellTranslator };

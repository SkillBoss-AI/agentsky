"use strict";

/**
 * The names and identifiers this app ships under, read from brand.json: the
 * product name, the bundle and helper ids, the URL scheme and app:// host, the
 * keychain and queue identifiers, the Chrome extension, the update feed and
 * the copyright. Code requires these instead of writing them; files that
 * cannot require them are written from brand.json by scripts/sync-brand.js.
 */
const BRAND = deepFreeze(require("./brand.json"));

function deepFreeze(value) {
  for (const inner of Object.values(value)) if (inner && typeof inner === "object") deepFreeze(inner);
  return Object.freeze(value);
}

module.exports = BRAND;

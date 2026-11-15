"use strict";

/** The first reads of the pages worth warming, exactly as their handlers send them, so the page finds them kept. */
const PAGES = {
  plugins: [["v1", "/plugins?view=yours"], ["v1", "/plugins?view=discover"]],
  files: [["v1", "/library/artifacts"], ["v1", "/files?limit=100&expiring=false"], ["v1", "/artifacts?kind=design_system"], ["v1", "/artifacts"]],
  market: [["v1", "/consumer/market"], ["v1", "/saved-agents"]],
  settings: [["v1", "/settings"]],
};

/**
 * Reads a page's first requests ahead of it, through the clients' response cache,
 * at most once per `minIntervalMs` for each page and workspace. Answers at once;
 * the reads finish behind it and a failure is left for the page to meet.
 */
function createPagePrefetch({ clients, scope = () => "", now = () => Date.now(), minIntervalMs = 30_000 }) {
  const last = new Map();
  return ({ pages } = {}) => {
    const started = [];
    for (const page of Array.isArray(pages) ? pages : []) {
      if (!Object.hasOwn(PAGES, page)) continue;
      const key = JSON.stringify([scope(), page]);
      if (now() - (last.get(key) ?? -Infinity) < minIntervalMs) continue;
      last.set(key, now());
      for (const [client, route] of PAGES[page]) clients[client].request("GET", route).catch(() => {});
      started.push(page);
    }
    return { started };
  };
}

module.exports = { createPagePrefetch, PAGES };

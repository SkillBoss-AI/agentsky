"use strict";

const FAILURE = "Couldn't open the browser. Try again.";

/** One safe OS hand-off. A receipt means the OS accepted the link, not that a
 * page loaded. Navigation listeners may ignore it without losing a rejection. */
function createExternalOpener(shell) {
  return async (url) => {
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return { opened: false };
      await shell.openExternal(parsed.href);
      return { opened: true };
    } catch {
      return { opened: false };
    }
  };
}

/** Owners with a success result must wait for the same hand-off, and keep OS
 * details and potentially private URLs out of their failure response. */
async function requireExternalOpen(openOutside, url) {
  let answer;
  try { answer = await openOutside(url); } catch {}
  if (answer?.opened !== true) throw Object.assign(new Error(FAILURE), { code: "browser_open_failed" });
}

/** The renderer's own hand-off: it answers a refusal as a failure, so a screen
 * that waits for the browser can say the browser never opened. */
function registerExternalOpen(handle, openOutside) {
  handle("app:open-external", ({ url }) => requireExternalOpen(openOutside, url));
}

module.exports = { createExternalOpener, requireExternalOpen, registerExternalOpen };

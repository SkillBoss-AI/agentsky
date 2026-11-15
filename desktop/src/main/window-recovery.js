"use strict";

const LIMIT = 3;
const WINDOW_MS = 60_000;

/**
 * Reloads a window whose page process died, which otherwise leaves it blank until the app is restarted. A page that
 * dies `LIMIT` times in a minute is left alone, so a crash at load does not spin.
 */
function reloadWhenPageDies(webContents, { now = Date.now } = {}) {
  let deaths = [];
  webContents.on("render-process-gone", (_event, details) => {
    if (details?.reason === "clean-exit" || webContents.isDestroyed()) return;
    const at = now();
    deaths = [...deaths.filter((time) => at - time < WINDOW_MS), at];
    if (deaths.length <= LIMIT) webContents.reload();
  });
}

module.exports = { reloadWhenPageDies };

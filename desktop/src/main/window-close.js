"use strict";

const crypto = require("node:crypto");

/** Continues a real native close only after the renderer confirms its pending local edits are durable. */
function guardWindowClose({ window, quitting, quit, failed, timeoutMs = 30000 }) {
  let intent = null;
  let pending = null;
  let replaying = false;
  const cancel = () => {
    if (pending) clearTimeout(pending.timer);
    pending = null;
    intent = null;
    replaying = false;
  };
  const fail = (message) => {
    cancel();
    if (!window.isDestroyed()) failed(message);
  };
  window.on("close", (event) => {
    if (event.defaultPrevented || replaying) return;
    intent = quitting() ? "quit" : "close";
  });
  window.webContents.on("will-prevent-unload", () => {
    if (!intent || pending) return;
    if (replaying) {
      fail("This editor still needs attention. Keep it open and copy your draft or retry saving before closing.");
      return;
    }
    const requestId = crypto.randomUUID();
    const timer = setTimeout(() => fail("Your edits are taking longer to keep on this Mac. Keep this window open and copy your draft or retry saving before closing."), timeoutMs);
    pending = { requestId, timer };
    window.webContents.send("app:prepare-close", { requestId });
  });
  window.once("closed", cancel);
  return {
    /** True while this window is keeping the person's edits before it closes. */
    waiting: () => pending !== null,
    reply({ requestId, ready, error }) {
      if (!pending || requestId !== pending.requestId) return false;
      clearTimeout(pending.timer);
      pending = null;
      if (ready !== true) {
        fail(typeof error === "string" && error ? error : "Your draft could not be kept on this Mac. Keep this editor open and copy or download your draft before leaving.");
        return true;
      }
      replaying = true;
      if (intent === "quit") quit();
      else window.close();
      return true;
    },
  };
}

module.exports = { guardWindowClose };

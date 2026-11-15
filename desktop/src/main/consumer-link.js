"use strict";

const { requireExternalOpen } = require("./external-browser");

const { ApiError } = require("./api");

/**
 * Finishes linking an account that has only signed in through this app. The
 * app's chats and workspaces are served by the consumer site, which knows a
 * person only once they have signed in there; until then every such request
 * answers `not_linked`. One probe right after sign-in finds that out, and the
 * browser, already signed in from the app's sign-in, opens the page that
 * links the account in one step. Returns whether it opened the page.
 */
async function finishLinking({ api, openOutside, appBase }) {
  try {
    await api.request("GET", "/consumer/workspaces", undefined, { workspace: null });
    return false;
  } catch (error) {
    if (!(error instanceof ApiError) || error.code !== "not_linked") return false;
    await requireExternalOpen(openOutside, `${appBase}/desktop/linked`);
    return true;
  }
}

/**
 * Watches for an unlinked account to become linked once the browser half is
 * done. `expect` starts watching, `stop` ends it when the account changes, and
 * `check` probes while watching: run on window focus, it costs nothing once the
 * account is linked. `onLinked` runs only when the account was seen unlinked, so
 * an account that was always linked refreshes nothing.
 */
class LinkWatch {
  constructor({ api, onLinked }) {
    this.api = api;
    this.onLinked = onLinked;
    this.waiting = false;
    this.unlinked = false;
    this.probing = false;
    this.turn = 0;
  }

  expect({ unlinked }) {
    this.waiting = true;
    this.unlinked = unlinked;
    this.turn += 1;
  }

  stop() {
    this.waiting = false;
    this.turn += 1;
  }

  async check() {
    if (!this.waiting || this.probing) return false;
    const turn = this.turn;
    this.probing = true;
    try {
      await this.api.request("GET", "/consumer/workspaces", undefined, { workspace: null });
    } catch (error) {
      if (turn === this.turn && error instanceof ApiError && error.code === "not_linked") this.unlinked = true;
      return false;
    } finally {
      this.probing = false;
    }
    if (turn !== this.turn) return false;
    this.waiting = false;
    if (!this.unlinked) return false;
    this.onLinked();
    return true;
  }
}

module.exports = { LinkWatch, finishLinking };

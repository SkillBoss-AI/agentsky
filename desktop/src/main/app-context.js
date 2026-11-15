"use strict";

const APP_CONTEXT = /\s*<(app_context|agentsky-input-scope)>[\s\S]*?(<\/\1>|$)/g;

/** The words a person wrote, without the context blocks the app sends along with them. */
function withoutAppContext(text) {
  return String(text ?? "").replace(APP_CONTEXT, "").trim();
}

module.exports = { withoutAppContext };

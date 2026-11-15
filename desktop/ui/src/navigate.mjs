const EVENT = "agentsky:navigate";

/** Asks the app to open a page, as a menu or the main process does: `{ view: "settings", section }` and the other targets app.mjs's `go` takes. */
export function navigate(target) {
  window.dispatchEvent(new CustomEvent(EVENT, { detail: target }));
}

/** Runs `go` for every navigate() request; returns the unsubscribe. */
export function onNavigateRequest(go) {
  const listener = (event) => go(event.detail);
  window.addEventListener(EVENT, listener);
  return () => window.removeEventListener(EVENT, listener);
}

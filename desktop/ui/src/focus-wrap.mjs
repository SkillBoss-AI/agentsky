const TABBABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"]), [contenteditable="true"]';

/**
 * Where Tab goes from the window's last control (or Shift-Tab from its first): round to the other end, so focus never
 * lands on the page itself between them, as it does in a browser tab. Null anywhere else, where Tab goes on as usual.
 * `tabbable` is the window's controls in tab order.
 */
export function wrapTarget(tabbable, active, backwards) {
  if (tabbable.length < 2) return null;
  if (backwards) return active === tabbable[0] ? tabbable.at(-1) : null;
  return active === tabbable.at(-1) ? tabbable[0] : null;
}

const shown = (element) => element.tabIndex >= 0 && element.getClientRects().length > 0 && !element.closest("[inert], [hidden], [aria-hidden='true']") && getComputedStyle(element).visibility !== "hidden";

/** Keeps Tab inside the window: past the last control it comes back to the first, and Shift-Tab the other way. A
 *  dialog keeps its own order. */
export function keepTabInWindow(target = document) {
  target.addEventListener("keydown", (event) => {
    if (event.key !== "Tab" || event.defaultPrevented || event.altKey || event.metaKey || event.ctrlKey) return;
    if (document.querySelector("dialog[open], [aria-modal='true']")) return;
    const edge = wrapTarget([...document.querySelectorAll(TABBABLE)].filter(shown), document.activeElement, event.shiftKey);
    if (!edge) return;
    event.preventDefault();
    edge.focus();
  });
}

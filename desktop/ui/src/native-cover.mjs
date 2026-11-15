const SHEETS = ".scrim, .ui-scrim, .palette-backdrop";
const FLOATS = ".menu-layer .menu, .status-layer [data-toast]";

function overlaps(a, b) {
  return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
}

/**
 * Whether something this document draws above everything covers `box`: a
 * sheet (a dialog's scrim or the command palette) always does; an open menu
 * or a pop-up notice does where it overlaps. A native page sits above this
 * document, so it has to step aside while one is open, or it hides it and
 * takes the clicks meant for its buttons.
 */
export function coveredAt(box, root = document) {
  if (root.querySelector(SHEETS)) return true;
  return [...root.querySelectorAll(FLOATS)].some((element) => overlaps(element.getBoundingClientRect(), box));
}

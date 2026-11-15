let current = () => null;

/** Lets the app menu name the connected host that owns input, so a dialog can ask without loading the menu. */
export function registerOpenMenu(read) { current = read; }

/** The connected host of the current app menu, or null when no menu owns input. */
export function getOpenMenu() { return current(); }

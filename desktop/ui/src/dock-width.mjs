/** The key the panel's dragged width is kept under, the web's own. */
export const DOCK_WIDTH_KEY = "panel-dock-width";
/** The narrowest the panel is dragged to. */
export const DOCK_MIN_PX = 360;
/** The narrowest the conversation beside the panel is left. */
export const CHAT_MIN_PX = 420;
/** How far one arrow key press moves the panel's edge. */
export const DOCK_STEP_PX = 16;

/**
 * The widest the panel may be in a row `rowPx` wide: the conversation keeps
 * its minimum, and the panel never goes below its own.
 */
export function dockMaxWidth(rowPx) {
  return Math.max(DOCK_MIN_PX, Math.round(rowPx) - CHAT_MIN_PX);
}

/** `widthPx` held between the panel's minimum and what the row leaves it. */
export function clampDockWidth(widthPx, rowPx) {
  return Math.min(dockMaxWidth(rowPx), Math.max(DOCK_MIN_PX, Math.round(widthPx)));
}

/**
 * The width after a key press on the separator, or `null` when the key does
 * not resize it, or `"reset"` for Home. ArrowLeft moves the edge left and so
 * widens the panel; ArrowRight narrows it.
 */
export function steppedDockWidth(key, currentPx, rowPx) {
  if (key === "Home") return "reset";
  if (key !== "ArrowLeft" && key !== "ArrowRight") return null;
  return clampDockWidth(currentPx + (key === "ArrowLeft" ? DOCK_STEP_PX : -DOCK_STEP_PX), rowPx);
}

/** The width kept in `storage`, or `null` when there is none worth using. */
export function readDockWidth(storage) {
  try {
    const value = Number(storage?.getItem(DOCK_WIDTH_KEY));
    return Number.isFinite(value) && value >= DOCK_MIN_PX ? Math.round(value) : null;
  } catch {
    return null;
  }
}

/** Keeps `widthPx` in `storage`, or forgets it when `widthPx` is `null`. */
export function writeDockWidth(storage, widthPx) {
  try {
    if (widthPx == null) storage?.removeItem(DOCK_WIDTH_KEY);
    else storage?.setItem(DOCK_WIDTH_KEY, String(Math.round(widthPx)));
  } catch {}
}

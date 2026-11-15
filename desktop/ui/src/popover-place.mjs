const POPOVER_GAP = 6;
const POPOVER_MARGIN = 8;

/** Where a popover opened from `anchor` fits in a window `height` tall: the side it opened on when it fits there, else
 *  the side with more room. Limits only content that exceeds that room; natural CSS sizing stays in control otherwise. Null when it already fits. */
export function popoverPlace(box, anchor, height) {
  const below = height - anchor.bottom - POPOVER_GAP - POPOVER_MARGIN;
  const above = anchor.top - POPOVER_GAP - POPOVER_MARGIN;
  const opensBelow = box.top >= anchor.bottom - 1;
  if (box.top >= POPOVER_MARGIN && box.bottom <= height - POPOVER_MARGIN) return null;
  const down = opensBelow ? box.height <= below || below >= above : box.height > above && below > above;
  const cap = (room) => room < box.height ? { maxHeight: `${Math.max(120, room)}px` } : {};
  return down
    ? { top: `calc(100% + ${POPOVER_GAP}px)`, bottom: "auto", ...cap(below) }
    : { top: "auto", bottom: `calc(100% + ${POPOVER_GAP}px)`, ...cap(above) };
}

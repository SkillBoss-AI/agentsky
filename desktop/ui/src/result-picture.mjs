import { pictureOf } from "./web-dom-picture.mjs";

/** Expands only the exported Result table; the live card keeps its scroll and focus. */
export function prepareResultPicture(clone) {
  for (const [selector, display] of [["table", "table"], ["thead", "table-header-group"], ["tbody", "table-row-group"], ["tr", "table-row"], ["th,td", "table-cell"]]) {
    for (const node of clone.querySelectorAll(selector)) node.style.display = display;
  }
}

/** The complete Result PNG from the shared resource-verified DOM picture owner. */
export async function resultPicture(card) {
  if (!card?.isConnected) throw new Error("The result is unavailable.");
  const blob = await pictureOf(card, { prepareClone: prepareResultPicture });
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("The image is unavailable."));
    reader.readAsDataURL(blob);
  });
}

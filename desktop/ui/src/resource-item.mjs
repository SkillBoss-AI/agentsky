import { html } from "htm/preact/standalone";

function rowMenuOnRightClick(event) {
  const menu = event.currentTarget.querySelector("[data-row-menu]:not(:disabled)");
  if (!menu) return;
  event.preventDefault();
  menu.click();
}

/** One resource surface. Callers supply their existing open control, content and
 * actions; object type never changes the layout, focus or hover treatment.
 * `as` keeps native list and button semantics in directories and transcripts.
 * A right-click opens the row's own More menu, when it has one. */
export function ResourceItem({ as: Tag = "li", class: className = "", children, ...attrs }) {
  return html`<${Tag} class=${`resource-item ${className}`} onContextMenu=${rowMenuOnRightClick} ...${attrs}>${children}</${Tag}>`;
}

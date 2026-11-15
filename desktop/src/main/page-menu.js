"use strict";

/**
 * Pop-up menus drawn by the page in the web's menu design instead of the
 * native macOS menu. It takes the same template Electron's Menu does, so a
 * caller written for `Menu.buildFromTemplate(template).popup({ callback })`
 * passes this instead and keeps its code: the page shows the items at the
 * pointer, and the chosen item's `click` runs here before `callback`.
 *
 * An item may also name a `glyph`, an icon the page's Icon draws ("pencil" or
 * "lucide-<name>"), and `danger`. A native menu ignores both. Labels stay in
 * English here: the page translates each one as it draws it.
 */
function createPageMenu({ handle, sendToPage }) {
  const pending = new Map();
  let next = 1;

  handle("menu:chosen", ({ token, index } = {}) => {
    const settle = pending.get(token);
    if (!settle) return;
    pending.delete(token);
    settle(Number.isInteger(index) ? index : null);
  });

  const describe = (item) => {
    if (!item || item.type === "separator") return { separator: true };
    return {
      label: String(item.label ?? ""),
      ...(item.sublabel ? { detail: String(item.sublabel) } : {}),
      ...(item.glyph ? { glyph: String(item.glyph) } : {}),
      ...(item.checked ? { checked: true } : {}),
      ...(item.danger ? { danger: true } : {}),
      ...(item.enabled === false ? { disabled: true } : {}),
      ...(item.enabled === false && !item.click ? { heading: true } : {}),
    };
  };

  return {
    buildFromTemplate(template) {
      const items = Array.isArray(template) ? template : [];
      return {
        popup({ callback } = {}) {
          const token = next;
          next += 1;
          pending.set(token, (index) => {
            const item = index === null ? null : items[index];
            try {
              if (item && item.enabled !== false && typeof item.click === "function") item.click();
            } finally {
              if (typeof callback === "function") callback();
            }
          });
          sendToPage("menu:show", { token, items: items.map(describe) });
        },
      };
    },
  };
}

module.exports = { createPageMenu };

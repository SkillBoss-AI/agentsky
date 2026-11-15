import { html, render, useEffect, useLayoutEffect, useRef, useState } from "htm/preact/standalone";
import * as bridge from "./bridge.mjs";
import { t } from "./i18n.mjs";
import { Icon } from "./icons.mjs";
import { registerOpenMenu } from "./menu-state.mjs";

// One menu for the whole app, drawn as the web's (uikit menu.tsx and
// select.tsx): a rounded panel with the overlay shadow, 32px rows, a soft
// highlight and a check on the chosen row. Every <select> opens it instead of
// the native macOS list, and the pop-up menus the main process builds
// (page-menu.js) show here too.

const CHECK = html`<svg class="menu-check" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5" /></svg>`;

let host = null;
let showing = null;
let menuCount = 0;

/** The connected host of the current app menu, or null when no menu owns input. */
export function getOpenMenu() { return showing && host?.isConnected ? host : null; }
registerOpenMenu(getOpenMenu);

/** A row of a menu the main process built (page-menu.js): its words in this page's language, its glyph drawn. */
export function shellMenuRow(item) {
  if (item.separator) return { separator: true };
  if (item.heading) return { heading: true, label: t(item.label) };
  return {
    label: t(item.label),
    detail: item.detail ? t(item.detail) : undefined,
    disabled: item.disabled,
    checked: item.checked,
    danger: item.danger,
    glyph: item.glyph ? html`<${Icon} name=${item.glyph} size=${16} />` : undefined,
  };
}

const CHEVRON = html`<svg class="menu-chevron" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6" /></svg>`;

function place(anchor, menu, align, fixedWidth, within = null) {
  const margin = 6;
  const width = Math.min(fixedWidth ?? Math.max(anchor.width, 200), fixedWidth ? Infinity : 360, window.innerWidth - margin * 2);
  const below = window.innerHeight - anchor.bottom - margin;
  const above = anchor.top - margin;
  const height = Math.min(menu?.scrollHeight ?? 0, Math.max(below, above) - 4);
  const flip = below < Math.min(menu?.scrollHeight ?? 0, 240) && above > below;
  const drawn = Math.min(Math.max(width, menu?.offsetWidth ?? 0), window.innerWidth - margin * 2);
  const floor = Math.max(margin, within ? within.left : margin);
  const left = Math.max(Math.min(align === "end" ? anchor.right - drawn : anchor.left, window.innerWidth - drawn - margin), floor);
  return { left, width, top: flip ? anchor.top - height - 4 : anchor.bottom + 4, maxHeight: Math.max(below, above) - 4 };
}

/** A submenu beside the row that opens it: to its right, or to its left when the window has no room, kept on screen. */
function placeBeside(row, menu, fixedWidth) {
  const margin = 6;
  const width = Math.min(fixedWidth ?? 256, window.innerWidth - margin * 2);
  const height = Math.min(menu?.scrollHeight ?? 0, window.innerHeight - margin * 2);
  const right = row.right + 4;
  const left = right + width + margin <= window.innerWidth ? right : Math.max(margin, row.left - width - 4);
  const top = Math.max(margin, Math.min(row.top - 4, window.innerHeight - height - margin));
  return { left, width, top, maxHeight: window.innerHeight - margin * 2 };
}

const pickableIn = (rows) => (index) => rows[index] && !rows[index].heading && !rows[index].separator && !rows[index].disabled;

function stepIn(rows, from, by) {
  const pickable = pickableIn(rows);
  for (let index = from + by; index >= 0 && index < rows.length; index += by) if (pickable(index)) return index;
  return from;
}

function typeahead(typed, rows, key) {
  const now = Date.now();
  typed.current = { text: (now - typed.current.at < 700 ? typed.current.text : "") + key.toLowerCase(), at: now };
  const pickable = pickableIn(rows);
  return rows.findIndex((row, index) => pickable(index) && String(row.label).toLowerCase().startsWith(typed.current.text));
}

/** One panel of rows. The controller (Menu) owns the keyboard for the panel and its submenu, so this only draws and hears the pointer. */
function Panel({ rows, active, selected, box, label, inlineDetail = false, panelRef, rowId, onHover, onPick }) {
  return html`
    <div ref=${panelRef} class=${`menu ${box ? "is-open" : ""} ${inlineDetail ? "is-inline-detail" : ""}`} role="menu" aria-label=${label}
      aria-activedescendant=${active >= 0 && rows[active] && !rows[active].separator && !rows[active].heading ? rowId(active) : undefined}
      style=${box ? `left:${box.left}px;top:${box.top}px;min-width:${box.width}px;${box.fixed ? `width:${box.width}px;` : ""}max-height:${box.maxHeight}px` : "visibility:hidden"}>
      ${rows.map((row, index) => row.separator
        ? html`<div class="menu-separator" key=${index} role="separator"></div>`
        : row.heading
          ? html`<div class="menu-heading" key=${index}>${row.label}</div>`
          : html`
            <div key=${index} id=${rowId(index)} data-index=${index} role="menuitem" aria-disabled=${row.disabled ? "true" : undefined}
              aria-haspopup=${row.submenu ? "menu" : undefined} aria-expanded=${row.submenu ? String(Boolean(row.open)) : undefined} aria-current=${row.checked ? "true" : undefined}
              aria-label=${row.ariaLabel}
              class=${`menu-item ${index === active ? "is-active" : ""} ${row.disabled ? "is-disabled" : ""} ${row.indent ? "is-indented" : ""} ${row.danger ? "is-danger" : ""} ${row.checked ? "is-current" : ""}`}
              ...${row.attrs ?? {}}
              onMouseMove=${() => { if (!row.disabled) onHover(index); }}
              onMouseUp=${() => { if (!row.disabled) onPick(index); }}
              onClick=${() => { if (!row.disabled) onPick(index); }}>
              ${row.glyph ? html`<span class="menu-icon">${row.glyph}</span>` : row.icon ? html`<img class=${`menu-icon ${row.invert ? "is-inverted" : ""}`} src=${row.icon} alt="" />` : null}
              <span class="menu-label"><span>${row.label}</span>${row.detail ? html`<small>${row.detail}</small>` : null}</span>
              ${row.trail !== undefined && row.trail !== null ? html`<span class="menu-trail">${row.trail}</span>` : null}
              ${row.submenu ? CHEVRON : selected === index || row.checked ? CHECK : row.trail !== undefined && row.trail !== null ? null : html`<span class="menu-check"></span>`}
            </div>`)}
    </div>
  `;
}

function Menu({ anchor, rows, selected, align, width, within, label, inlineDetail, onPick, onClose }) {
  const layer = useRef(null);
  const main = useRef(null);
  const side = useRef(null);
  const pickable = pickableIn(rows);
  const [active, setActive] = useState(() => Math.max(0, rows.findIndex((row, index) => pickable(index) && (selected === null ? true : index === selected))));
  const [box, setBox] = useState(null);
  const [sub, setSub] = useState(null);
  const [subActive, setSubActive] = useState(-1);
  const [subBox, setSubBox] = useState(null);
  const typed = useRef({ text: "", at: 0 });
  const subRows = sub === null ? null : rows[sub].submenu;
  const [ids] = useState(() => `menu-${++menuCount}`);
  const mainRowId = (index) => `${ids}-row-${index}`;
  const subRowId = (index) => `${ids}-sub-${index}`;
  const owner = useRef(null);
  useLayoutEffect(() => {
    const focused = document.activeElement;
    if (!focused || focused === document.body || layer.current?.contains(focused)) return undefined;
    owner.current = { node: focused, before: focused.getAttribute("aria-activedescendant") };
    return () => {
      const { node, before } = owner.current;
      if (before === null) node.removeAttribute("aria-activedescendant");
      else node.setAttribute("aria-activedescendant", before);
      owner.current = null;
    };
  }, []);
  useLayoutEffect(() => {
    const node = owner.current?.node;
    if (!node) return;
    const current = subRows && subActive >= 0 ? subRowId(subActive) : pickable(active) ? mainRowId(active) : null;
    if (current) node.setAttribute("aria-activedescendant", current);
    else node.removeAttribute("aria-activedescendant");
  }, [active, sub, subActive, rows]);
  useLayoutEffect(() => { setBox({ ...place(anchor, main.current, align, width, within), fixed: Boolean(width) }); }, [anchor, rows]);
  useLayoutEffect(() => {
    if (sub === null) { setSubBox(null); return; }
    const row = main.current?.querySelector(`[data-index="${sub}"]`)?.getBoundingClientRect();
    if (row) setSubBox({ ...placeBeside(row, side.current, rows[sub].submenuWidth ?? width), fixed: true });
  }, [sub, box]);
  useEffect(() => { main.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" }); }, [active, box]);
  useEffect(() => { side.current?.querySelector(`[data-index="${subActive}"]`)?.scrollIntoView({ block: "nearest" }); }, [subActive, subBox]);
  const openSub = (index, withKeys) => {
    if (!rows[index]?.submenu) return;
    setSub(index);
    setSubActive(withKeys ? stepIn(rows[index].submenu, -1, 1) : -1);
  };
  const pick = (index) => {
    if (rows[index]?.submenu) { openSub(index, true); return; }
    onPick(index, null);
  };
  useLayoutEffect(() => {
    const handle = (event) => {
      if (event.key === "Tab") { event.preventDefault(); onClose(); return; }
      if (subRows && subActive >= 0) {
        const pickableSub = pickableIn(subRows);
        if (event.key === "Escape" || event.key === "ArrowLeft") { event.preventDefault(); event.stopPropagation(); setSub(null); setSubActive(-1); }
        else if (event.key === "ArrowDown") { event.preventDefault(); setSubActive((at) => stepIn(subRows, at, 1)); }
        else if (event.key === "ArrowUp") { event.preventDefault(); setSubActive((at) => stepIn(subRows, at, -1)); }
        else if (event.key === "Home") { event.preventDefault(); setSubActive(stepIn(subRows, -1, 1)); }
        else if (event.key === "End") { event.preventDefault(); setSubActive(stepIn(subRows, subRows.length, -1)); }
        else if (event.key === "Enter" || event.key === " ") { event.preventDefault(); if (pickableSub(subActive)) onPick(sub, subActive); }
        else if (event.key.length === 1 && !event.metaKey && !event.ctrlKey) { const found = typeahead(typed, subRows, event.key); if (found >= 0) setSubActive(found); }
        return;
      }
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); onClose(); }
      else if (event.key === "ArrowDown") { event.preventDefault(); setActive((at) => stepIn(rows, at, 1)); setSub(null); }
      else if (event.key === "ArrowUp") { event.preventDefault(); setActive((at) => stepIn(rows, at, -1)); setSub(null); }
      else if (event.key === "Home") { event.preventDefault(); setActive(stepIn(rows, -1, 1)); setSub(null); }
      else if (event.key === "End") { event.preventDefault(); setActive(stepIn(rows, rows.length, -1)); setSub(null); }
      else if (event.key === "ArrowRight") { if (rows[active]?.submenu) { event.preventDefault(); openSub(active, true); } }
      else if (event.key === "Enter" || event.key === " ") { event.preventDefault(); if (pickable(active)) pick(active); }
      else if (event.key.length === 1 && !event.metaKey && !event.ctrlKey) { const found = typeahead(typed, rows, event.key); if (found >= 0) setActive(found); }
    };
    const key = (event) => {
      handle(event);
      if (event.defaultPrevented) event.stopPropagation();
    };
    const outside = (event) => { if (!layer.current?.contains(event.target)) onClose(); };
    const gone = () => onClose();
    window.addEventListener("keydown", key, true);
    window.addEventListener("mousedown", outside, true);
    window.addEventListener("blur", gone);
    window.addEventListener("resize", gone);
    return () => {
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("mousedown", outside, true);
      window.removeEventListener("blur", gone);
      window.removeEventListener("resize", gone);
    };
  }, [rows, active, sub, subActive, onPick, onClose]);
  const shown = rows.map((row, index) => (row.submenu ? { ...row, open: index === sub } : row));
  return html`
    <div ref=${layer} class="menu-layer">
      <${Panel} rows=${shown} active=${active} selected=${selected} box=${box} label=${label} inlineDetail=${inlineDetail} panelRef=${main} rowId=${mainRowId}
        onHover=${(index) => { setActive(index); if (rows[index].submenu) openSub(index, false); else setSub(null); }}
        onPick=${pick} />
      ${subRows ? html`<${Panel} rows=${subRows} active=${subActive} selected=${null} box=${subBox} label=${rows[sub].label} panelRef=${side} rowId=${subRowId}
        onHover=${(index) => setSubActive(index)}
        onPick=${(index) => onPick(sub, index)} />` : null}
    </div>
  `;
}

/**
 * Shows the menu at `anchor` (a DOMRect), its left edge on the anchor's or,
 * with `align: "end"`, its right edge, `width` px wide when given; resolves
 * with the chosen row's index, or null. A row is
 * `{ label, detail, glyph, icon, trail, checked, danger, disabled, attrs, action, submenu }`,
 * a `{ heading: true, label }` or a `{ separator: true }`. `trail` is drawn at
 * the row's end (a balance, "Connected"); `attrs` are extra attributes for the
 * row; `action` runs when the row is chosen. A row with `submenu` (rows of
 * its own) opens them beside it on hover, → or Enter; choosing one of them
 * runs its `action` and resolves with the parent row's index. `inlineDetail`
 * sets each row's detail beside its label instead of under it. `within` (a DOMRect) keeps the menu's left edge inside it.
 */
export function showMenu({ anchor, rows, selected = null, align = "start", width = null, within = null, label = undefined, inlineDetail = false }) {
  if (!host) {
    host = document.createElement("div");
    host.className = "menu-host";
    document.body.append(host);
  }
  showing?.(null);
  return new Promise((resolve) => {
    const done = (index, subIndex = null) => {
      if (showing !== done) return;
      showing = null;
      render(null, host);
      const row = index === null ? null : subIndex === null ? rows[index] : rows[index]?.submenu?.[subIndex];
      row?.action?.();
      resolve(index);
    };
    showing = done;
    render(html`<${Menu} anchor=${anchor} rows=${rows} selected=${selected} align=${align} width=${width} within=${within} label=${label} inlineDetail=${inlineDetail} onPick=${done} onClose=${() => done(null)} />`, host);
  });
}

/** A select's options as menu rows: group labels as headings, their options indented under them; a group without a label is set apart by a separator instead. */
function rowsOf(select) {
  const rows = [];
  const options = [];
  for (const child of select.children) {
    if (child.tagName === "OPTGROUP") {
      rows.push(child.label ? { heading: true, label: child.label } : { separator: true });
      for (const option of child.children) {
        options.push([rows.length, option]);
        rows.push({ label: option.textContent, icon: option.dataset.icon, invert: option.dataset.invert === "true", checked: option.dataset.checked === "true", disabled: option.disabled || child.disabled, indent: Boolean(child.label) });
      }
    } else if (child.tagName === "OPTION") {
      // A select used as an action list carries an empty first option as its resting value; the menu leaves it out.
      if (child.value === "" && child.disabled === false && child === select.firstElementChild && select.dataset.keepEmpty === undefined && select.value === "") continue;
      options.push([rows.length, child]);
      rows.push({ label: child.textContent, icon: child.dataset.icon, invert: child.dataset.invert === "true", disabled: child.disabled });
    }
  }
  return { rows, options };
}

/** Opens a select through the same app menu used by pointer and keyboard input. */
export async function openSelect(select) {
  if (select.disabled || select.multiple) return;
  const { rows, options } = rowsOf(select);
  if (!rows.length) return;
  const chosen = options.find(([, option]) => option.selected && option.value === select.value);
  select.classList.add("is-menu-open");
  const below = select.closest("[data-composer-below]");
  const column = below?.closest(".composer-stack") ?? below;
  const index = await showMenu({ anchor: select.getBoundingClientRect(), rows, selected: chosen ? chosen[0] : null, ...(below ? { align: "end", within: column.getBoundingClientRect() } : {}) });
  select.classList.remove("is-menu-open");
  select.focus({ preventScroll: true });
  const picked = options.find(([at]) => at === index)?.[1];
  if (!picked) return;
  select.value = picked.value;
  select.dispatchEvent(new Event("input", { bubbles: true }));
  select.dispatchEvent(new Event("change", { bubbles: true }));
}

/** Every <select> in the page opens the app's menu, and pop-ups from the main process show it too. Returns the uninstall. */
export function installMenus() {
  const press = (event) => {
    const select = event.target.closest?.("select");
    if (!select || event.button !== 0) return;
    event.preventDefault();
    void openSelect(select);
  };
  const key = (event) => {
    const select = event.target;
    if (event.defaultPrevented || select?.tagName !== "SELECT" || showing) return;
    if ([" ", "Enter", "ArrowDown", "ArrowUp"].includes(event.key)) {
      event.preventDefault();
      void openSelect(select);
    }
  };
  let pointer = { x: 0, y: 0 };
  const track = (event) => { pointer = { x: event.clientX, y: event.clientY }; };
  document.addEventListener("mousedown", press, true);
  document.addEventListener("keydown", key, true);
  document.addEventListener("pointerdown", track, true);
  document.addEventListener("contextmenu", track, true);
  const stop = bridge.on("menu:show", async ({ token, items }) => {
    const index = await showMenu({ anchor: new DOMRect(pointer.x, pointer.y, 0, 0), rows: items.map(shellMenuRow) });
    await bridge.menu.chosen({ token, index });
  });
  return () => {
    document.removeEventListener("mousedown", press, true);
    document.removeEventListener("keydown", key, true);
    document.removeEventListener("pointerdown", track, true);
    document.removeEventListener("contextmenu", track, true);
    stop();
  };
}

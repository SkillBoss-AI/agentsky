/*
 * The web's tooltip for every control in a window, without wrapping each one.
 *
 * A control's tooltip is its `data-tooltip`; else, when it shows no text of
 * its own (an icon button), its accessible name; else, when its text is cut
 * off, its `data-tooltip-overflow` or the whole text. A label the control
 * already shows in full (a chat's title in the rail) goes in
 * `data-tooltip-overflow`, so it is not repeated on every hover. Native `title` tooltips are not used: they wait about
 * a second and ignore the theme. As on the web, the tooltip opens on the first
 * hover or keyboard focus, with no delay, above the control (below near the
 * top edge). A control wrapped in the `Tooltip` part shows the part's text
 * instead. Both open the one tooltip of the window (`openTooltip`), so every
 * tooltip looks and behaves the same.
 */

const CONTROLS = "button, a[href], label, summary, [role='button'], [role='tab'], [role='switch'], [role='menuitem'], [role='option'], [role='treeitem'], [role='separator'], [data-tooltip], [data-tooltip-overflow]";

/**
 * The explanation a row gives on its label (`<strong data-tooltip>` in a settings row) for the control beside it.
 * The label cannot take focus, so without this its tooltip appeared only under a pointer; it now also appears,
 * and is announced, when the row's control has keyboard focus.
 */
export function rowHint(control) {
  const row = control.closest?.(".setting");
  if (!row) return null;
  const hint = [...row.querySelectorAll("[data-tooltip]")].find((element) => element !== control && !element.contains(control) && !element.matches(CONTROLS_WITHOUT_HINTS) && element.getAttribute("data-tooltip")?.trim());
  return hint ?? null;
}
const ROW_FIELDS = "input, select, textarea, [role='switch'], .switch, .ui-switch";
const CONTROLS_WITHOUT_HINTS = "button, a[href], input, select, textarea, summary, [role='button'], [role='switch'], [tabindex]";

/** The text a control's tooltip shows, or null when it needs none. */
export function tooltipText(control) {
  const own = control.getAttribute("data-tooltip");
  if (own != null) return own.trim() || null;
  const text = (control.innerText ?? control.textContent ?? "").trim();
  if (!text) return control.getAttribute("aria-label")?.trim() || null;
  if (!cutOff(control)) return null;
  return control.getAttribute("data-tooltip-overflow")?.trim() || text;
}

function cutOff(control) {
  const elements = [control, ...control.querySelectorAll("*")];
  return elements.some((element) => element.scrollWidth > element.clientWidth + 1 && getComputedStyle(element).textOverflow === "ellipsis");
}

/** Where a `width`-wide tooltip for `box` goes in a `viewport`-wide window: centred above, or below when that
 *  would leave the top or when `side` is "bottom", and kept 8px inside the window's sides. */
export function tooltipPlace(box, viewport, width = 0, side = "top") {
  const above = side !== "bottom" && box.top > 40;
  const half = Math.min(width / 2 + 8, viewport / 2);
  const x = Math.min(Math.max(box.left + box.width / 2, half), viewport - half);
  return { left: x, top: above ? box.top - 6 : box.bottom + 6, above };
}

/** Where a `size` hover card for `box` goes in a `viewport` window, as the web's HoverCard: 8px to the right of the
 *  row with their tops aligned, to the left when the right has no room, and kept 8px inside the window. */
export function hoverCardPlace(box, viewport, size) {
  const right = box.right + 8;
  const left = right + size.width + 8 <= viewport.width ? right : Math.max(8, box.left - 8 - size.width);
  const top = Math.min(Math.max(8, box.top), Math.max(8, viewport.height - size.height - 8));
  return { left, top };
}

const layers = new WeakMap();

function layerOf(doc) {
  let layer = layers.get(doc);
  if (!layer) {
    const tip = doc.createElement("span");
    tip.className = "ui-tooltip";
    tip.id = "ui-tooltip-global";
    tip.setAttribute("role", "tooltip");
    doc.body.append(tip);
    layer = { tip, owner: null, watch: null };
    layers.set(doc, layer);
  }
  return layer;
}

/**
 * Opens the window's one tooltip for `control`, showing `content`: a string, or a function that
 * fills the element it is given (the `Tooltip` part renders rich text into it). It sits centred
 * above `box` (the control's own box by default), below it near the window's top or when `side`
 * is "bottom". It closes by itself when the control leaves the page.
 */
export function openTooltip(control, content, { box = control.getBoundingClientRect(), side = "top" } = {}) {
  const doc = control.ownerDocument;
  const view = doc.defaultView;
  const layer = layerOf(doc);
  if (layer.owner === control) return;
  closeTooltip(doc);
  const { tip } = layer;
  const body = doc.createElement("span");
  body.style.display = "contents";
  tip.replaceChildren(body);
  if (typeof content === "function") content(body);
  else body.textContent = content;
  layer.owner = control;
  const place = tooltipPlace(box, view.innerWidth, tip.offsetWidth, side);
  Object.assign(tip.style, { left: `${place.left}px`, top: `${place.top}px`, translate: `-50% ${place.above ? "-100%" : "0"}` });
  tip.classList.add("is-open");
  // A re-render can take the control away under a still pointer.
  layer.watch = view.setInterval(() => !control.isConnected && closeTooltip(doc, control), 250);
  layer.escape = (event) => { if (event.key === "Escape") closeTooltip(doc); };
  doc.addEventListener("keydown", layer.escape, true);
  // A tooltip that only repeats the control's name adds nothing for a screen reader.
  if (content !== control.getAttribute("aria-label") && !control.hasAttribute("aria-describedby")) control.setAttribute("aria-describedby", tip.id);
}

/** Closes the tooltip `doc` shows, or only when it is `control`'s. Returns whether it closed one. */
export function closeTooltip(doc, control = null) {
  const layer = layers.get(doc);
  if (!layer?.owner || (control && layer.owner !== control)) return false;
  doc.defaultView.clearInterval(layer.watch);
  if (layer.escape) doc.removeEventListener("keydown", layer.escape, true);
  layer.escape = null;
  if (layer.owner.getAttribute("aria-describedby") === layer.tip.id) layer.owner.removeAttribute("aria-describedby");
  layer.owner = null;
  layer.tip.classList.remove("is-open");
  return true;
}

/** Shows tooltips for every control in `doc` until the returned function is called. */
export function installTooltips(doc = document) {
  const view = doc.defaultView;
  layerOf(doc);
  let anchor = null;

  const hide = () => {
    if (anchor) closeTooltip(doc, anchor);
    anchor = null;
  };
  const show = (control, source = control) => {
    if (control === anchor) return;
    hide();
    const text = tooltipText(source);
    if (!text) return;
    anchor = control;
    openTooltip(control, text, { box: source.getBoundingClientRect() });
  };
  const hideAny = () => {
    anchor = null;
    closeTooltip(doc);
  };
  const controlFor = (target) => {
    const control = target instanceof view.Element ? target.closest(CONTROLS) : null;
    if (!control || control.closest(".ui-tooltip-anchor, [data-no-tooltip]")) return null;
    return control;
  };

  const onOver = (event) => {
    const control = controlFor(event.target);
    if (control) show(control);
    else hide();
  };
  const onOut = (event) => {
    if (anchor && !anchor.contains(event.relatedTarget)) hide();
  };
  const onFocus = (event) => {
    const target = event.target instanceof view.Element ? event.target : null;
    // A row's field or switch shows the row's explanation; any other control keeps its own tooltip.
    const field = target?.matches(ROW_FIELDS) && !target.hasAttribute("data-tooltip") ? target : null;
    const hint = field ? rowHint(field) : null;
    if (field && hint) {
      if (field.matches(":focus-visible")) show(field, hint);
      return;
    }
    const control = controlFor(event.target);
    if (control && control.matches(":focus-visible")) show(control);
  };
  const onKey = (event) => {
    if (event.key === "Escape") hideAny();
  };
  const listeners = [["mouseover", onOver], ["mouseout", onOut], ["focusin", onFocus], ["focusout", hide], ["mousedown", hide], ["keydown", onKey], ["scroll", hideAny], ["wheel", hideAny]];
  for (const [type, listener] of listeners) doc.addEventListener(type, listener, true);
  view.addEventListener("blur", hideAny);
  return () => {
    hideAny();
    for (const [type, listener] of listeners) doc.removeEventListener(type, listener, true);
    view.removeEventListener("blur", hideAny);
    layers.get(doc)?.tip.remove();
    layers.delete(doc);
  };
}

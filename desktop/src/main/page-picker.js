"use strict";

const TEXT_CAP = 160;
const SELECTOR_DEPTH = 4;

/**
 * The script that lets a person point at part of a page: it resolves to one
 * selection (an element under a click, or a dragged area) in the shape the
 * web's annotation brief reads, or to null when the person presses Escape or
 * the pick is cancelled with `cancelSource()`. It runs in the page's own world
 * and removes everything it added when it settles.
 */
function pickerSource() {
  return `new Promise(function (resolve) {
  if (window.__agentskyPick) window.__agentskyPick(null);
  var TEXT_CAP = ${TEXT_CAP};
  var SELECTOR_DEPTH = ${SELECTOR_DEPTH};
  var PLAIN_CLASS = /^[a-zA-Z0-9_-]+$/;
  var shade = document.createElement("div");
  shade.style.cssText = "position:fixed;inset:0;z-index:2147483646;cursor:crosshair;background:transparent;";
  var box = document.createElement("div");
  box.style.cssText = "position:fixed;z-index:2147483647;pointer-events:none;border:2px solid #0069FB;background:rgba(0,105,251,0.12);border-radius:3px;display:none;";
  var hint = document.createElement("div");
  hint.textContent = "Click an element or drag an area. Esc to cancel.";
  hint.style.cssText = "position:fixed;z-index:2147483647;pointer-events:none;top:10px;left:50%;transform:translateX(-50%);padding:6px 12px;border-radius:14px;background:rgba(20,20,20,0.86);color:#fff;font:12px -apple-system,system-ui,sans-serif;";
  var start = null;
  var hovered = null;

  function compact(value) { return String(value || "").replace(/\\s+/g, " ").trim().slice(0, TEXT_CAP); }
  function show(rect) {
    box.style.display = "block";
    box.style.left = rect.x + "px"; box.style.top = rect.y + "px"; box.style.width = rect.width + "px"; box.style.height = rect.height + "px";
  }
  function under(x, y) {
    var list = document.elementsFromPoint(x, y);
    for (var i = 0; i < list.length; i++) if (list[i] !== shade && list[i] !== box && list[i] !== hint && list[i] !== document.documentElement) return list[i];
    return document.body;
  }
  function selectorPart(node) {
    var part = node.tagName.toLowerCase();
    if (node.id) return part + "#" + CSS.escape(node.id);
    var classes = (node.getAttribute("class") || "").trim().split(/\\s+/).filter(function (c) { return c && PLAIN_CLASS.test(c); }).slice(0, 2);
    for (var i = 0; i < classes.length; i++) part += "." + CSS.escape(classes[i]);
    var parent = node.parentElement;
    if (parent) {
      var same = Array.prototype.filter.call(parent.children, function (c) { return c.tagName === node.tagName; });
      if (same.length > 1) part += ":nth-of-type(" + (same.indexOf(node) + 1) + ")";
    }
    return part;
  }
  function walk(element, depth) {
    var parts = [];
    var node = element;
    while (node && node.nodeType === 1 && node !== document.documentElement) {
      parts.unshift(selectorPart(node));
      if (node.id) break;
      node = node.parentElement;
      if (depth && parts.length >= depth) break;
    }
    return parts.join(" > ");
  }
  function labelOf(element) {
    var named = element.getAttribute("aria-label") || element.getAttribute("alt");
    if (named) return compact(named);
    var text = compact(element.innerText || element.textContent || "");
    return text ? text.slice(0, 60) : element.tagName.toLowerCase();
  }
  function viewport() { return { width: window.innerWidth, height: window.innerHeight }; }
  function finish(selection) {
    window.removeEventListener("keydown", onKey, true);
    shade.remove(); box.remove(); hint.remove();
    delete window.__agentskyPick;
    resolve(selection);
  }
  function onKey(event) {
    if (event.key !== "Escape") return;
    event.preventDefault(); event.stopPropagation();
    finish(null);
  }
  shade.addEventListener("pointermove", function (event) {
    if (start) {
      var dx = event.clientX - start.x, dy = event.clientY - start.y;
      if (Math.abs(dx) > 6 || Math.abs(dy) > 6) {
        start.dragged = true;
        show({ x: Math.min(start.x, event.clientX), y: Math.min(start.y, event.clientY), width: Math.abs(dx), height: Math.abs(dy) });
      }
      return;
    }
    hovered = under(event.clientX, event.clientY);
    var r = hovered.getBoundingClientRect();
    show({ x: r.left, y: r.top, width: r.width, height: r.height });
  });
  shade.addEventListener("pointerdown", function (event) {
    event.preventDefault();
    start = { x: event.clientX, y: event.clientY, dragged: false };
  });
  shade.addEventListener("pointerup", function (event) {
    event.preventDefault();
    if (start && start.dragged) {
      var rect = { x: Math.min(start.x, event.clientX), y: Math.min(start.y, event.clientY), width: Math.abs(event.clientX - start.x), height: Math.abs(event.clientY - start.y) };
      finish({ kind: "region", label: "Area", role: null, selector: null, path: null, nearbyText: null, selectedText: null, rect: rect, viewport: viewport() });
      return;
    }
    var element = under(event.clientX, event.clientY);
    var r = element.getBoundingClientRect();
    finish({
      kind: "element", label: labelOf(element), role: element.getAttribute("role") || element.tagName.toLowerCase(),
      selector: walk(element, SELECTOR_DEPTH), path: walk(element, 0), nearbyText: compact(element.innerText || element.textContent || "") || null, selectedText: null,
      rect: { x: r.left, y: r.top, width: r.width, height: r.height }, viewport: viewport(),
    });
  });
  window.addEventListener("keydown", onKey, true);
  window.__agentskyPick = finish;
  document.documentElement.appendChild(shade);
  document.documentElement.appendChild(box);
  document.documentElement.appendChild(hint);
})`;
}

/** The script that ends a pick in progress with no selection. */
function cancelSource() {
  return "window.__agentskyPick && window.__agentskyPick(null)";
}

const text = (value, limit) => (typeof value === "string" && value ? value.slice(0, limit) : null);
const whole = (value) => (Number.isFinite(Number(value)) ? Math.round(Number(value)) : 0);

/**
 * What a page reported for a pick, reduced to the fields a selection carries
 * and bounded, since the page is not trusted; null when it reported nothing
 * usable. `pageUrl` is the address the app knows the page by.
 */
function readSelection(raw, pageUrl) {
  if (!raw || typeof raw !== "object" || (raw.kind !== "element" && raw.kind !== "region")) return null;
  const rect = raw.rect && typeof raw.rect === "object" ? raw.rect : {};
  const viewport = raw.viewport && typeof raw.viewport === "object" ? raw.viewport : {};
  return {
    kind: raw.kind,
    label: raw.kind === "region" ? "Area" : text(raw.label, 200) ?? "element",
    role: text(raw.role, 80),
    selector: text(raw.selector, 600),
    path: text(raw.path, 600),
    nearbyText: text(raw.nearbyText, 400),
    selectedText: null,
    rect: { x: whole(rect.x), y: whole(rect.y), width: whole(rect.width), height: whole(rect.height) },
    viewport: { width: whole(viewport.width), height: whole(viewport.height) },
    pageUrl,
  };
}

module.exports = { pickerSource, cancelSource, readSelection };

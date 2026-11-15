import { t } from "./i18n.mjs";
const FONT = '-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
const FONT_SIZE = "14px";
const SECURE = ["secure", "securityLevel", "startOnLoad", "maxTextSize", "maxEdges", "suppressErrorRendering", "htmlLabels", "flowchart", "theme", "themeVariables", "themeCSS", "fontFamily"];
const CHART_TYPES = new Set(["bar", "line", "pie"]);

const drawn = new Map();
let library = null;
let serial = 0;

function loadLibrary() {
  library ??= new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "/vendor/mermaid.js";
    script.onload = () => (globalThis.mermaid ? resolve(globalThis.mermaid) : reject(new Error("The diagram library did not load.")));
    script.onerror = () => {
      library = null;
      reject(new Error("The diagram library did not load."));
    };
    document.head.append(script);
  });
  return library;
}

function palette() {
  const probe = document.createElement("span");
  probe.hidden = true;
  document.body.append(probe);
  const context = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  const colour = (token, over) => {
    probe.style.color = `var(${token})`;
    const value = getComputedStyle(probe).color;
    context.clearRect(0, 0, 1, 1);
    if (over) {
      context.fillStyle = over;
      context.fillRect(0, 0, 1, 1);
    }
    context.fillStyle = value;
    context.fillRect(0, 0, 1, 1);
    const [red, green, blue] = context.getImageData(0, 0, 1, 1).data;
    return `#${[red, green, blue].map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;
  };
  try {
    const surface = colour("--surface");
    const panel = colour("--panel", surface);
    const ink = colour("--ink", surface);
    const muted = colour("--muted-ink", surface);
    const brand = colour("--brand", surface);
    return { background: surface, primaryColor: panel, primaryBorderColor: brand, primaryTextColor: ink, secondaryColor: surface, secondaryBorderColor: muted, secondaryTextColor: ink, tertiaryColor: surface, tertiaryBorderColor: muted, tertiaryTextColor: ink, lineColor: muted, textColor: ink, fontSize: FONT_SIZE };
  } finally {
    probe.remove();
  }
}

function measuringHost() {
  let host = document.querySelector(".diagram-measure");
  if (!host) {
    host = document.createElement("div");
    host.className = "diagram-measure";
    host.setAttribute("aria-hidden", "true");
    document.body.append(host);
  }
  return host;
}

function sized(markup) {
  const root = new DOMParser().parseFromString(markup, "image/svg+xml").documentElement;
  if (root.nodeName !== "svg" || root.querySelector("parsererror")) return null;
  const box = (root.getAttribute("viewBox") ?? "").split(/[\s,]+/).map(Number);
  if (box.length !== 4 || !(box[2] > 0) || !(box[3] > 0)) return null;
  root.setAttribute("width", String(Math.ceil(box[2])));
  root.setAttribute("height", String(Math.ceil(box[3])));
  root.removeAttribute("style");
  return { markup: new XMLSerializer().serializeToString(root), width: Math.ceil(box[2]), height: Math.ceil(box[3]) };
}

const themeKey = () => {
  const style = getComputedStyle(document.documentElement);
  return ["--surface", "--brand"].map((token) => style.getPropertyValue(token).trim()).join(" ");
};

/** A diagram already drawn for this source in the current appearance and accent, or undefined when it has not been tried. */
export function drawnDiagram(source) {
  return drawn.get(`${themeKey()}\n${source.trim()}`);
}

/**
 * Draws Mermaid source as a picture: `{url, width, height}` with the SVG as a
 * data address, or null when the source is not a diagram. The picture is shown
 * as an image, so nothing in it can run, load or be clicked.
 */
export async function drawDiagram(source) {
  const code = source.trim();
  const key = `${themeKey()}\n${code}`;
  if (drawn.has(key)) return drawn.get(key);
  let picture = null;
  try {
    const mermaid = await loadLibrary();
    mermaid.initialize({ startOnLoad: false, securityLevel: "strict", htmlLabels: false, flowchart: { htmlLabels: false }, secure: SECURE, theme: "base", themeVariables: palette(), fontFamily: FONT, suppressErrorRendering: true });
    if (code && await mermaid.parse(code, { suppressErrors: true })) {
      const host = measuringHost();
      const result = await mermaid.render(`diagram-${serial += 1}`, code, host);
      host.replaceChildren();
      const fitted = sized(result.svg);
      if (fitted) picture = { url: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(fitted.markup)}`, width: fitted.width, height: fitted.height };
    }
  } catch {
    picture = null;
  }
  drawn.set(key, picture);
  return picture;
}

/** The element a drawn diagram is shown as. */
export function diagramFigure(picture) {
  const figure = document.createElement("figure");
  figure.className = "diagram";
  const image = document.createElement("img");
  image.src = picture.url;
  image.width = picture.width;
  image.height = picture.height;
  image.alt = "Diagram";
  figure.append(image);
  return figure;
}

/** A fenced chart block's specification (`{type, title?, x?, y?, data: [{label, value}]}`), or null when it is not one. */
export function chartSpec(code) {
  let raw;
  try {
    raw = JSON.parse(String(code ?? "").trim());
  } catch {
    return null;
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw) || !CHART_TYPES.has(raw.type) || !Array.isArray(raw.data)) return null;
  const data = raw.data.filter((point) => point && typeof point.label === "string" && typeof point.value === "number" && Number.isFinite(point.value));
  if (!data.length || data.some((point) => point.value < 0)) return null;
  const label = (axis) => (axis && typeof axis === "object" && typeof axis.label === "string" ? axis.label : null);
  return { type: raw.type, title: typeof raw.title === "string" ? raw.title : null, xLabel: label(raw.x), yLabel: label(raw.y), data };
}

const SVG = "http://www.w3.org/2000/svg";

function shape(name, attributes, text) {
  const element = document.createElementNS(SVG, name);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, String(value));
  if (text !== undefined) element.textContent = text;
  return element;
}

const short = (label, limit = 14) => (label.length > limit ? `${label.slice(0, limit - 1)}…` : label);
const amount = (value) => (Number.isInteger(value) ? String(value) : value.toFixed(2).replace(/0+$/, "").replace(/\.$/, ""));

function plot(spec) {
  const width = 560;
  const height = 260;
  const left = 44;
  const right = 12;
  const top = 14;
  const bottom = spec.xLabel ? 50 : 34;
  const inner = { width: width - left - right, height: height - top - bottom };
  const peak = Math.max(...spec.data.map((point) => point.value)) || 1;
  const svg = shape("svg", { viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": spec.title ?? `${spec.type} chart`, class: "chart-plot" });
  for (const fraction of [0, 0.5, 1]) {
    const y = top + inner.height * (1 - fraction);
    svg.append(shape("line", { x1: left, x2: width - right, y1: y, y2: y, class: "chart-grid" }), shape("text", { x: left - 6, y: y + 4, "text-anchor": "end", class: "chart-tick" }, amount(peak * fraction)));
  }
  const step = inner.width / spec.data.length;
  const labelEvery = Math.ceil(spec.data.length / 10);
  const points = spec.data.map((point, index) => ({ ...point, x: left + step * (index + 0.5), y: top + inner.height * (1 - point.value / peak) }));
  if (spec.type === "line") svg.append(shape("polyline", { points: points.map((point) => `${point.x},${point.y}`).join(" "), class: "chart-line" }));
  points.forEach((point, index) => {
    const mark = spec.type === "bar"
      ? shape("rect", { x: point.x - Math.min(step * 0.35, 22), y: point.y, width: Math.min(step * 0.7, 44), height: Math.max(top + inner.height - point.y, 0), rx: 3, class: "chart-bar" })
      : shape("circle", { cx: point.x, cy: point.y, r: 4, class: "chart-dot" });
    mark.append(shape("title", {}, `${point.label}: ${amount(point.value)}`));
    svg.append(mark);
    if (spec.data.length <= 8) svg.append(shape("text", { x: point.x, y: point.y - 6, "text-anchor": "middle", class: "chart-value" }, amount(point.value)));
    if (index % labelEvery === 0) svg.append(shape("text", { x: point.x, y: top + inner.height + 16, "text-anchor": "middle", class: "chart-tick" }, short(point.label)));
  });
  if (spec.xLabel) svg.append(shape("text", { x: left + inner.width / 2, y: height - 8, "text-anchor": "middle", class: "chart-axis" }, spec.xLabel));
  if (spec.yLabel) svg.append(shape("text", { x: 12, y: top + inner.height / 2, "text-anchor": "middle", transform: `rotate(-90 12 ${top + inner.height / 2})`, class: "chart-axis" }, spec.yLabel));
  return svg;
}

function pie(spec) {
  const total = spec.data.reduce((sum, point) => sum + point.value, 0) || 1;
  const slices = spec.data.slice(0, 6);
  const rest = spec.data.slice(6).reduce((sum, point) => sum + point.value, 0);
  if (rest > 0) slices.push({ label: t("Other"), value: rest });
  const wrap = document.createElement("div");
  wrap.className = "chart-pie";
  const svg = shape("svg", { viewBox: "0 0 200 200", role: "img", "aria-label": spec.title ?? "pie chart", class: "chart-plot" });
  let turned = 0;
  const legend = document.createElement("ul");
  slices.forEach((slice, index) => {
    const share = slice.value / total;
    const from = turned * 2 * Math.PI - Math.PI / 2;
    turned += share;
    const to = turned * 2 * Math.PI - Math.PI / 2;
    const at = (angle) => `${100 + 90 * Math.cos(angle)} ${100 + 90 * Math.sin(angle)}`;
    const mark = share >= 0.9999
      ? shape("circle", { cx: 100, cy: 100, r: 90, class: `chart-slice chart-shade-${index}` })
      : shape("path", { d: `M100 100 L${at(from)} A90 90 0 ${share > 0.5 ? 1 : 0} 1 ${at(to)} Z`, class: `chart-slice chart-shade-${index}` });
    mark.append(shape("title", {}, `${slice.label}: ${amount(slice.value)} (${Math.round(share * 100)}%)`));
    svg.append(mark);
    const row = document.createElement("li");
    const key = document.createElement("span");
    key.className = `chart-key chart-shade-${index}`;
    const words = document.createElement("span");
    words.textContent = `${slice.label} — ${amount(slice.value)} (${Math.round(share * 100)}%)`;
    row.append(key, words);
    legend.append(row);
  });
  wrap.append(svg, legend);
  return wrap;
}

/** A chart block drawn as a figure: bars, a line or a pie, each mark naming its value on hover. */
export function chartFigure(spec) {
  const figure = document.createElement("figure");
  figure.className = "chart";
  figure.dataset.chart = spec.type;
  if (spec.title) {
    const caption = document.createElement("figcaption");
    caption.textContent = spec.title;
    figure.append(caption);
  }
  figure.append(spec.type === "pie" ? pie(spec) : plot(spec));
  return figure;
}

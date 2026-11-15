import { html, render, useEffect, useMemo, useRef, useState } from "htm/preact/standalone";
import { marked } from "marked";
import { markdownPieces } from "./markdown-pieces.mjs";
import { fixCjkEmphasis } from "./cjk-emphasis.mjs";
import DOMPurify from "dompurify";
import { app, artifacts, on } from "./bridge.mjs";
import katex from "katex";
import { loadImage, openDocument } from "./artifacts.mjs";
import { chartFigure, chartSpec, diagramFigure, drawDiagram, drawnDiagram } from "./diagrams.mjs";
import { PullChip } from "./pull-status.mjs";
import { githubChip, splitMath } from "./rich-text.mjs";
import { resultLink } from "./result-link.mjs";
import { artifactForPath, fileLinkPath, linkFilePaths } from "./web-chat-artifacts.mjs";
import { onLookChange } from "./look.mjs";
import { WEB_ICONS } from "./web-icons.mjs";

marked.setOptions({ gfm: true, breaks: false });
const MESSAGE = { breaks: true };
const DOCUMENT = { breaks: false };

const HASH_COMMENTS = new Set(["python", "py", "bash", "sh", "shell", "zsh", "yaml", "yml", "ruby", "rb", "toml", "dockerfile", "makefile", "r", "perl", "ini"]);
const PLAIN = new Set(["", "text", "txt", "plaintext", "markdown", "md", "html", "xml", "svg", "csv", "mermaid", "chart", "table"]);
const KEYWORDS = new Set("abstract and as async await break case catch class const continue def default defer del do elif else enum except export extends false False finally fn for from func function go if impl implements import in instanceof interface is lambda let match mod mut new nil None not null or package pass private protected pub public raise return self static struct super switch this throw trait true True try type typeof use var void while with yield then fi done esac echo".split(" "));
const FILE_RELAY = /^\/api\/files\/(file_[A-Za-z0-9]+)\/content/;

function tokens(source, language) {
  if (language === "diff" || language === "patch") {
    return source.split(/(?<=\n)/).map((line) => ({ kind: line.startsWith("+") ? "added" : line.startsWith("-") ? "removed" : line.startsWith("@@") ? "comment" : null, text: line }));
  }
  const comment = HASH_COMMENTS.has(language) ? "#[^\\n]*" : language === "json" ? "(?!)" : language === "sql" ? "--[^\\n]*|/\\*[\\s\\S]*?\\*/" : language === "css" ? "/\\*[\\s\\S]*?\\*/" : "//[^\\n]*|/\\*[\\s\\S]*?\\*/";
  const pattern = new RegExp(`(${comment})|("(?:\\\\.|[^"\\\\\\n])*"|'(?:\\\\.|[^'\\\\\\n])*'|\`(?:\\\\.|[^\`\\\\])*\`)|(\\b\\d[\\d_]*(?:\\.\\d+)?(?:e[+-]?\\d+)?\\b)|([A-Za-z_$][\\w$]*)`, "gi");
  const found = [];
  let at = 0;
  for (const match of source.matchAll(pattern)) {
    const kind = match[1] ? "comment" : match[2] ? "string" : match[3] ? "number" : KEYWORDS.has(match[4]) ? "keyword" : null;
    if (!kind) continue;
    if (match.index > at) found.push({ kind: null, text: source.slice(at, match.index) });
    found.push({ kind, text: match[0] });
    at = match.index + match[0].length;
  }
  if (at < source.length) found.push({ kind: null, text: source.slice(at) });
  return found;
}

function paint(code, language) {
  if (PLAIN.has(language) || code.textContent.length > 60000) return;
  const parts = tokens(code.textContent, language);
  code.textContent = "";
  for (const part of parts) {
    if (!part.kind) code.append(part.text);
    else {
      const span = document.createElement("span");
      span.className = `tok-${part.kind}`;
      span.textContent = part.text;
      code.append(span);
    }
  }
}

function typeset({ source, display }) {
  try {
    return katex.renderToString(source, { output: "mathml", displayMode: display, throwOnError: false, trust: false, strict: "ignore" });
  } catch {
    return null;
  }
}

function special(pre, code, language) {
  const source = code.textContent;
  if (language === "mermaid") {
    const picture = drawnDiagram(source);
    if (picture) {
      pre.replaceWith(diagramFigure(picture));
      return true;
    }
    if (picture === undefined) pre.dataset.diagram = "pending";
    return false;
  }
  if (language === "chart") {
    const spec = chartSpec(source);
    if (spec) pre.replaceWith(chartFigure(spec));
    return Boolean(spec);
  }
  if (language === "table") {
    const table = document.createElement("template");
    table.innerHTML = DOMPurify.sanitize(marked.parse(source), SAFE);
    if (!table.content.querySelector("table")) return false;
    pre.replaceWith(table.content);
    return true;
  }
  return false;
}

function frame(pre, code, language) {
  if (code) paint(code, language);
  const block = document.createElement("div");
  block.className = "code-block";
  const head = document.createElement("div");
  // A block with no language reads as plain output, as Claude shows it: no "CODE" header, only Copy on hover.
  head.className = language ? "code-head" : "code-head is-bare";
  const label = document.createElement("span");
  label.textContent = language ? language.toUpperCase() : "";
  const copy = document.createElement("button");
  copy.type = "button";
  copy.className = "code-copy";
  copy.textContent = "Copy";
  head.append(label, copy);
  pre.replaceWith(block);
  block.append(head, pre);
  if (pre.dataset.diagram) {
    block.dataset.diagram = pre.dataset.diagram;
    delete pre.dataset.diagram;
  }
  return block;
}

const SAFE = { FORBID_TAGS: ["style", "form", "input", "button", "iframe"], FORBID_ATTR: ["style"] };

function build(text, options = MESSAGE, files = null) {
  const holder = document.createElement("template");
  const linked = files?.length ? linkFilePaths(text ?? "", (filePath) => artifactForPath(filePath, files) !== null) : text;
  const { text: prose, maths } = splitMath(linked ?? "");
  holder.innerHTML = DOMPurify.sanitize(marked.parse(fixCjkEmphasis(prose), options), SAFE);
  const root = holder.content;
  for (const slot of root.querySelectorAll("span[data-math]")) {
    const formula = maths[Number(slot.dataset.math)];
    const markup = formula ? typeset(formula) : null;
    if (!markup) {
      slot.replaceWith(formula ? formula.source : "");
      continue;
    }
    slot.className = formula.display ? "math math-display" : "math";
    slot.removeAttribute("data-display");
    slot.innerHTML = markup;
  }
  for (const pre of root.querySelectorAll("pre")) {
    const code = pre.querySelector("code");
    const language = /language-([\w+-]+)/.exec(code?.className ?? "")?.[1]?.toLowerCase() ?? "";
    if (code && special(pre, code, language)) continue;
    frame(pre, code, language);
  }
  for (const anchor of root.querySelectorAll("a[href]")) {
    const chip = anchor.children.length === 0 ? githubChip(anchor.getAttribute("href"), anchor.textContent) : null;
    if (!chip) continue;
    if (chip.kind === "pull") {
      anchor.dataset.pullLabel = chip.label;
      continue;
    }
    anchor.className = "github-chip";
    anchor.dataset.github = chip.kind;
    anchor.textContent = chip.label;
  }
  for (const table of root.querySelectorAll("table")) {
    const scroll = document.createElement("div");
    scroll.className = "table-scroll";
    table.replaceWith(scroll);
    scroll.append(table);
  }
  for (const image of root.querySelectorAll("img")) {
    const source = image.getAttribute("src") ?? "";
    const relayed = FILE_RELAY.exec(source);
    if (source.startsWith("data:image/")) continue;
    if (relayed) {
      image.removeAttribute("src");
      image.dataset.fileId = relayed[1];
      image.classList.add("md-image");
    } else if (remoteHost(source)) {
      image.replaceWith(remoteImageCard(source, image.getAttribute("alt") || "Image", "ask"));
    } else {
      const link = document.createElement("a");
      link.href = source;
      link.textContent = image.getAttribute("alt") || "Image";
      image.replaceWith(link);
    }
  }
  return holder.innerHTML;
}

function remoteHost(source) {
  try {
    const url = new URL(source);
    return url.protocol === "https:" || url.protocol === "http:" ? url.hostname : null;
  } catch {
    return null;
  }
}

function remoteImageCard(source, label, state) {
  const card = document.createElement("span");
  card.className = `remote-media ${state === "failed" ? "is-failed" : ""}`;
  card.dataset.remoteMedia = "image";
  card.dataset.src = source;
  const glyph = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  glyph.setAttribute("class", "remote-media-glyph");
  glyph.setAttribute("viewBox", "0 0 24 24");
  glyph.setAttribute("aria-hidden", "true");
  for (const [tag, attributes] of WEB_ICONS[state === "failed" ? "lucide-triangle-alert" : "lucide-image-off"] ?? []) {
    const part = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [name, value] of Object.entries(attributes)) part.setAttribute(name, value);
    glyph.append(part);
  }
  const name = document.createElement("span");
  name.className = "remote-media-name";
  name.textContent = label;
  const host = document.createElement("span");
  host.className = "remote-media-host";
  host.textContent = state === "failed" ? `couldn’t load from ${remoteHost(source)}` : remoteHost(source);
  const load = document.createElement("button");
  load.type = "button";
  load.className = "remote-media-load";
  load.textContent = state === "failed" ? "Try again" : "Load";
  const open = document.createElement("a");
  open.href = source;
  open.className = "remote-media-open";
  open.textContent = "Open";
  card.append(glyph, name, host, load, open);
  return card;
}

function loadRemoteImage(card) {
  const source = card.dataset.src;
  const label = card.querySelector(".remote-media-name")?.textContent || "Image";
  const image = document.createElement("img");
  image.className = "md-image";
  image.alt = label;
  image.addEventListener("error", () => image.replaceWith(remoteImageCard(source, label, "failed")), { once: true });
  image.src = source;
  card.replaceWith(image);
}

function onClick(event, files = null) {
  const copy = event.target.closest?.(".code-copy");
  if (copy) {
    const code = copy.closest(".code-block")?.querySelector("pre")?.textContent ?? "";
    void artifacts.copy({ text: code }).then(() => {
      copy.textContent = "Copied";
      setTimeout(() => { copy.textContent = "Copy"; }, 1400);
    }, () => {});
    return;
  }
  const load = event.target.closest?.(".remote-media-load");
  if (load) {
    loadRemoteImage(load.closest(".remote-media"));
    return;
  }
  const image = event.target.closest?.("img[data-file-id]");
  if (image) {
    openDocument({ fileId: image.dataset.fileId, name: image.getAttribute("alt") || "Image", mediaType: "image/*" });
    return;
  }
  const anchor = event.target.closest?.("a[href]");
  if (!anchor) return;
  event.preventDefault();
  const linkedPath = fileLinkPath(anchor.getAttribute("href"));
  if (linkedPath) {
    const artifact = files ? artifactForPath(linkedPath, files) : null;
    if (artifact) openDocument({ artifactId: artifact.artifactId, version: artifact.version }, { label: artifact.name });
    return;
  }
  const result = resultLink(anchor.href, appBase);
  if (result) {
    openDocument({ platformArtifactId: result, name: anchor.textContent?.trim() || "Result" }, { label: anchor.textContent?.trim() || "" });
    return;
  }
  void app.openExternal({ url: anchor.href }).catch(() => {});
}

// The app's web address, so a link to one of its own Library results opens in the panel (result-link.mjs).
let appBase = null;
void app.info?.().then((info) => { appBase = info?.appBase ?? null; }, () => {});

/** A number that changes whenever the page's colours do, while `watching`; 0 otherwise. */
function useLook(watching) {
  const [look, setLook] = useState(0);
  useEffect(() => {
    if (!watching) return undefined;
    const changed = () => setLook((count) => count + 1);
    const stops = [onLookChange(changed), on("appearance:changed", changed)];
    return () => stops.forEach((stop) => stop());
  }, [watching]);
  return watching ? look : 0;
}

const FONT_SAMPLES = ["<p>{}</p>", "<p><strong>{}</strong></p>", "<p><em>{}</em></p>", "<p><code>{}</code></p>", "<h2>{}</h2>", "<table><tr><th>{}</th><td>{}</td></tr></table>", "<pre><code>{}</code></pre>"];
const FONT_TEXT = "A 字 あ 한 é — 😀";

/**
 * Lays out each kind of text once while the app is idle. The first use of a
 * fallback font costs tens of milliseconds in layout, which would otherwise land
 * on the frame a person is scrolling through.
 */
export function warmFonts(whenIdle = requestIdleCallback) {
  const holder = document.createElement("div");
  holder.className = "message message-agent";
  holder.setAttribute("aria-hidden", "true");
  holder.style.cssText = "position:absolute;left:-9999px;top:0;width:400px;visibility:hidden";
  document.body.append(holder);
  const next = (index) => {
    if (index === FONT_SAMPLES.length) return holder.remove();
    holder.innerHTML = `<div class="markdown">${FONT_SAMPLES[index].replaceAll("{}", FONT_TEXT)}</div>`;
    holder.getBoundingClientRect();
    return whenIdle(() => next(index + 1));
  };
  whenIdle(() => next(0));
}

/** Sanitised Markdown: a single line break in a message stays a line break (a `document` follows Markdown and joins it into the paragraph), code blocks carry their language and a Copy button, tables scroll sideways, links open in the browser, and a path of one of `files` (the chat's saved results) opens that result in the panel. Diagrams are drawn again in the new colours when the appearance or accent changes. */
export function Markdown({ text, document: asDocument = false, files = null }) {
  const look = useLook(String(text ?? "").includes("mermaid"));
  const split = useRef(undefined);
  if (split.current === undefined) split.current = asDocument ? null : { text, pieces: markdownPieces(text) };
  const pieces = split.current?.text === text && split.current.pieces.length > 1 ? split.current.pieces : null;
  const options = asDocument ? DOCUMENT : MESSAGE;
  const markup = useMemo(() => build(pieces ? pieces.at(-1) : text, options, files), [text, look, options, files]);
  const root = useRef(null);
  useEffect(() => {
    if (!pieces) return undefined;
    let next = pieces.length - 2;
    let timer = null;
    const drawEarlier = () => {
      root.current?.insertAdjacentHTML("afterbegin", build(pieces[next], options, files));
      next -= 1;
      if (next >= 0) timer = setTimeout(drawEarlier);
      else setDrawn((count) => count + 1);
    };
    timer = setTimeout(drawEarlier);
    return () => clearTimeout(timer);
  }, [markup, look]);
  const [drawn, setDrawn] = useState(0);
  useEffect(() => {
    let live = true;
    const chips = setTimeout(() => {
      for (const anchor of root.current?.querySelectorAll("a[data-pull-label]") ?? []) {
        const slot = document.createElement("span");
        anchor.replaceWith(slot);
        render(html`<${PullChip} href=${anchor.getAttribute("href")} label=${anchor.dataset.pullLabel} text=${anchor.textContent} />`, slot);
      }
    });
    for (const image of root.current?.querySelectorAll("img[data-file-id]:not([src])") ?? []) {
      loadImage({ fileId: image.dataset.fileId }).then((dataUrl) => { if (live) image.src = dataUrl; }, () => { image.replaceWith(image.getAttribute("alt") || "Image"); });
    }
    for (const block of root.current?.querySelectorAll('.code-block[data-diagram="pending"]') ?? []) {
      block.dataset.diagram = "drawing";
      drawDiagram(block.querySelector("pre")?.textContent ?? "").then((picture) => {
        if (!live || !block.isConnected) return;
        if (picture) block.replaceWith(diagramFigure(picture));
        else block.dataset.diagram = "source";
      });
    }
    return () => { live = false; clearTimeout(chips); };
  }, [markup, look, drawn]);
  // Keyed by the look: a drawn diagram replaced its placeholder outside Preact, so the same markup must still be set again.
  return html`<div key=${look} ref=${root} class=${`markdown ${asDocument ? "markdown-document" : ""}`} onClick=${(event) => onClick(event, files)} dangerouslySetInnerHTML=${{ __html: markup }} />`;
}

/** A whole file of code or data as one highlighted block in `language`, with the same Copy button a code block in a message has. */
export function Code({ text, language }) {
  const markup = useMemo(() => {
    const holder = document.createElement("template");
    const pre = document.createElement("pre");
    const code = document.createElement("code");
    code.textContent = text ?? "";
    pre.append(code);
    holder.content.append(pre);
    frame(pre, code, String(language ?? "").toLowerCase());
    return holder.innerHTML;
  }, [text, language]);
  return html`<div class="markdown markdown-code" onClick=${onClick} dangerouslySetInnerHTML=${{ __html: markup }} />`;
}

/** Already-built document HTML (a converted Word file), sanitised the same way. */
export function Document({ markup }) {
  const safe = useMemo(() => DOMPurify.sanitize(markup ?? "", { FORBID_TAGS: ["style", "form", "input", "button", "iframe", "img", "a"], FORBID_ATTR: ["style"] }), [markup]);
  return html`<div class="markdown markdown-document" dangerouslySetInnerHTML=${{ __html: safe }} />`;
}

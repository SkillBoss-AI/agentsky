/*! PDF.js: Copyright Mozilla Foundation, Apache-2.0. License: vendor/pdfjs.LICENSE.txt */
import { html, useEffect, useRef, useState } from "htm/preact/standalone";
import { artifacts as bridge } from "./bridge.mjs";
import { Button, IconButton, Input, StatePanel } from "./parts.mjs";
import { Spinner } from "./icons.mjs";
import { pdfSearchView, pdfSearchLabel, updatePdfSearchHighlights } from "./web-pdf-search.mjs";
import { t } from "./i18n.mjs";

/** PDF Preview uses the web's PDF.js version, text layer and page-search semantics.
 * The main process supplies bytes from an already-open artifact, never credentials. */
export function PdfReader({ url, original }) {
  const document = useRef(null);
  const canvas = useRef(null);
  const layer = useRef(null);
  const field = useRef(null);
  const latestQuery = useRef("");
  const [native, setNative] = useState(false);
  useEffect(() => { setNative(false); }, [url]);
  const [round, setRound] = useState(0);
  const [state, setState] = useState("loading");
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(0);
  const [scale, setScale] = useState(1);
  const [query, setQuery] = useState("");
  const [scan, setScan] = useState({ needle: "", status: "idle", matches: [] });
  const [match, setMatch] = useState(0);
  const needle = query.trim().toLocaleLowerCase();
  const search = pdfSearchView(scan, needle);
  latestQuery.current = query;

  useEffect(() => {
    if (native) return undefined;
    let canceled = false;
    let task;
    setState("loading"); setPages(0); setPage(1); setScale(1); setQuery(""); setMatch(0);
    setScan({ needle: "", status: "idle", matches: [] });
    void (async () => {
      const pdfjs = await import("pdfjs-dist");
      const bytes = await bridge.pdfData({ url });
      if (canceled) return;
      pdfjs.GlobalWorkerOptions.workerSrc = new URL("./vendor/pdf.worker.min.mjs", import.meta.url).toString();
      task = pdfjs.getDocument({
        data: new Uint8Array(bytes), isEvalSupported: false,
        cMapUrl: new URL("./vendor/pdfjs/cmaps/", import.meta.url).toString(), cMapPacked: true,
        standardFontDataUrl: new URL("./vendor/pdfjs/standard_fonts/", import.meta.url).toString(),
        wasmUrl: new URL("./vendor/pdfjs/wasm/", import.meta.url).toString(),
      });
      const pdf = await task.promise;
      if (canceled) return;
      document.current = pdf;
      setPages(pdf.numPages); setState("ready");
    })().catch(() => { if (!canceled) setState("error"); });
    return () => { canceled = true; document.current = null; void task?.destroy(); };
  }, [url, round, native]);

  useEffect(() => {
    const pdf = document.current;
    if (native || !pdf || !canvas.current || !layer.current || state !== "ready") return undefined;
    canvas.current.removeAttribute("data-pdf-rendered");
    layer.current.replaceChildren();
    let canceled = false;
    let rendering;
    let textLayer;
    void (async () => {
      const pdfjs = await import("pdfjs-dist");
      const pdfPage = await pdf.getPage(page);
      if (canceled) return;
      const viewport = pdfPage.getViewport({ scale });
      const ratio = window.devicePixelRatio || 1;
      const element = canvas.current;
      element.width = Math.floor(viewport.width * ratio); element.height = Math.floor(viewport.height * ratio);
      element.style.width = `${viewport.width}px`; element.style.height = `${viewport.height}px`;
      rendering = pdfPage.render({ canvas: null, canvasContext: element.getContext("2d"), viewport, transform: [ratio, 0, 0, ratio, 0, 0] });
      await rendering.promise;
      const content = await pdfPage.getTextContent();
      if (canceled) return;
      layer.current.replaceChildren();
      layer.current.style.setProperty("--scale-factor", String(viewport.scale));
      layer.current.style.setProperty("--total-scale-factor", String(viewport.scale));
      textLayer = new pdfjs.TextLayer({ textContentSource: content, container: layer.current, viewport });
      await textLayer.render();
      if (!canceled) { updatePdfSearchHighlights(layer.current, latestQuery.current); element.dataset.pdfRendered = String(page); element.dataset.pdfUrl = url; }
    })().catch((error) => { if (!canceled && error.name !== "RenderingCancelledException") setState("error"); });
    return () => { canceled = true; rendering?.cancel(); textLayer?.cancel(); };
  }, [page, scale, state, url, native]);

  useEffect(() => { if (layer.current) updatePdfSearchHighlights(layer.current, query); }, [query]);
  useEffect(() => {
    const pdf = document.current;
    if (native || !pdf || !needle) return undefined;
    let canceled = false;
    void (async () => {
      const matches = [];
      for (let number = 1; number <= pdf.numPages; number += 1) {
        const content = await (await pdf.getPage(number)).getTextContent();
        if (canceled) return;
        if (content.items.map((item) => "str" in item ? item.str : "").join("").toLocaleLowerCase().includes(needle)) matches.push(number);
      }
      if (canceled) return;
      setScan({ needle, status: "done", matches }); setMatch(0);
      if (matches[0]) setPage(matches[0]);
    })().catch(() => { if (!canceled) setScan({ needle, status: "error", matches: [] }); });
    return () => { canceled = true; };
  }, [pages, needle, url, native]);
  const move = (delta) => {
    if (search.status !== "done" || !search.matches.length) return;
    const next = (match + delta + search.matches.length) % search.matches.length;
    setMatch(next); setPage(search.matches[next]);
  };
  const clear = () => { setQuery(""); field.current?.focus(); };
  return html`
    <div class="pdf-reader">
      ${native ? html`<div class="pdf-find"><span class="preview-meta">${t("Original PDF viewer")}</span><span class="toolbar-space"></span><${Button} variant="ghost" size="sm" onClick=${() => setNative(false)}>${t("Search PDF")}</${Button}></div>` : html`
      <div class="pdf-find" role="search" aria-label=${t("Find in PDF")}>
        <${Input} inputRef=${field} size="sm" type="search" aria-label=${t("Search PDF")} placeholder=${t("Find in PDF…")} value=${query} disabled=${state !== "ready"}
          onInput=${(event) => setQuery(event.target.value)} onKeyDown=${(event) => {
            if (event.key === "Enter") { event.preventDefault(); move(event.shiftKey ? -1 : 1); }
            if (event.key === "Escape") { event.preventDefault(); clear(); }
          }} />
        <span class="preview-meta" role="status">${needle ? pdfSearchLabel(search.status, search.matches, match) : ""}</span>
        <${IconButton} icon="lucide-chevron-up" label=${t("Previous matching page")} disabled=${search.status !== "done" || !search.matches.length} onClick=${() => move(-1)} />
        <${IconButton} icon="lucide-chevron-down" label=${t("Next matching page")} disabled=${search.status !== "done" || !search.matches.length} onClick=${() => move(1)} />
        <${IconButton} icon="lucide-x" label=${t("Clear PDF search")} disabled=${!query} onClick=${clear} />
        <${IconButton} icon="lucide-file-text" label=${t("Original PDF viewer")} onClick=${() => setNative(true)} />
      </div>`}
      ${native ? original : state === "error" ? html`<${StatePanel} kind="error" action=${html`<${Button} size="sm" onClick=${() => setRound(round + 1)}>${t("Try again")}</${Button}><${Button} variant="ghost" size="sm" onClick=${() => setNative(true)}>${t("Use original viewer")}</${Button}>`}>${t("Couldn’t render this PDF.")}</${StatePanel}>` : state === "loading" ? html`<${StatePanel} kind="loading">${t("Loading PDF…")}</${StatePanel}>` : html`
        <div class="pdf-controls">
          <${IconButton} icon="lucide-chevron-left" label=${t("Previous page")} disabled=${page <= 1} onClick=${() => setPage(page - 1)} />
          <span class="preview-meta" data-pdf-page>${page}/${pages}</span>
          <${IconButton} icon="lucide-chevron-right" label=${t("Next page")} disabled=${page >= pages} onClick=${() => setPage(page + 1)} />
          <span class="toolbar-space"></span>
          <${IconButton} icon="lucide-minus" label=${t("Zoom out")} disabled=${scale <= 0.25} onClick=${() => setScale(Math.max(0.25, scale - 0.25))} />
          <span class="preview-meta">${Math.round(scale * 100)}%</span>
          <${IconButton} icon="lucide-plus" label=${t("Zoom in")} disabled=${scale >= 3} onClick=${() => setScale(Math.min(3, scale + 0.25))} />
        </div>
        <div class="pdf-viewport"><div class="pdf-page"><canvas ref=${canvas} aria-label=${t("Page {page}", { page })} /><div ref=${layer} class="pdf-text-layer textLayer"></div></div></div>
      `}
    </div>
  `;
}

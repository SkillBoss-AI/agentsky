import { t } from "./i18n.mjs";
import { html, useEffect, useRef, useState } from "htm/preact/standalone";
import { artifacts as bridge, on } from "./bridge.mjs";
import { Icon } from "./icons.mjs";
import { PdfReader } from "./pdf-reader.mjs";
import { useNativeStage } from "./native-stage.mjs";
import { Code, Document, Markdown } from "./markdown.mjs";
import { formatFileSize, NO_PREVIEW } from "./web-file-readers.mjs";
import { OfficeReader, ZoomableImage } from "./artifact-editor.mjs";
import { isOfficeView } from "./artifact-editor-model.mjs";
import { Button, StatePanel } from "./parts.mjs";
import { StatusBar } from "./status-bar.mjs";
import { popupSite } from "./panel-model.mjs";

const NUMERIC = /^-?[\d,]*\.?\d+(?:e[+-]?\d+)?%?$/i;

/**
 * A page, video or sound the shell draws in a native view over the stage. The stage holds a loading state until the
 * view is placed, and a finished one when it cannot be: the preview never waits on a spinner that cannot end.
 */
function NativeView({ url, covered, view = null }) {
  const stage = useRef(null);
  const [failed, setFailed] = useState(false);
  const [round, setRound] = useState(0);
  useEffect(() => setFailed(false), [url]);
  useNativeStage(stage, {
    shown: !covered && !failed,
    place: (bounds) => Promise.resolve(bridge.place({ url, bounds })).catch((cause) => {
      if (bounds) setFailed(true);
      throw cause;
    }),
    snapshot: () => bridge.snapshot({ url }),
  }, [url, round]);
  if (failed) {
    return html`<${StatePanel} kind="error" title=${view?.title || null}
      action=${html`<${Button} variant="secondary" size="sm" onClick=${() => { setFailed(false); setRound((value) => value + 1); }}>${t("Try again")}<//>`}>${t("Couldn't open preview.")}<//>`;
  }
  const [popup, setPopup] = useState(null);
  useEffect(() => {
    setPopup(null);
    return on("artifacts:popup", (event) => { if (event.url === url) setPopup(event.popup); });
  }, [url]);
  return html`
    ${popup ? html`<${StatusBar} placement="composer" role="status" data-preview-popup label=${t("Pop-up from this page: {site}", { site: popupSite(popup.url) })}><${Button} variant="ghost" size="sm" onClick=${() => void bridge.closePopup({ url }).catch(() => {})}>${t("Close")}<//><//>` : null}
    <div class="preview-stage" ref=${stage} data-preview-url=${url}>
      <${StatePanel} kind="loading" class="preview-stage-hold" title=${view?.title || null}>${Number.isFinite(view?.sizeBytes) ? formatFileSize(view.sizeBytes) : null}<//>
    </div>
  `;
}

function SheetGrid({ view }) {
  const [active, setActive] = useState(0);
  const sheet = view.tables[Math.min(active, view.tables.length - 1)];
  const [head, ...body] = sheet.rows;
  const more = sheet.truncatedRows > 0 || sheet.truncatedColumns > 0;
  return html`
    <div class="preview-sheet">
      ${sheet.rows.length === 0 ? html`<${StatePanel} title=${t("This sheet is empty")}>${t("It has no rows yet.")}</${StatePanel}>` : html`
        <div class="grid-scroll">
          <table class="grid">
            <thead><tr><th class="grid-number"><span class="sr-only">${t("Row")}</span></th>${head.map((cell, index) => html`<th key=${index} title=${cell}>${cell}</th>`)}</tr></thead>
            <tbody>
              ${body.map((row, index) => html`<tr key=${index}><td class="grid-number">${index + 2}</td>${row.map((cell, column) => html`<td key=${column} class=${NUMERIC.test(cell) ? "is-number" : ""} title=${cell}>${cell}</td>`)}</tr>`)}
            </tbody>
          </table>
        </div>
      `}
      ${more ? html`<p class="panel-foot">${t("Showing {count} rows. {truncatedRows} more rows", { count: sheet.rows.length, truncatedRows: sheet.truncatedRows })}${sheet.truncatedColumns ? t(" and {truncatedColumns} more columns", { truncatedColumns: sheet.truncatedColumns }) : ""} ${t("are in the file — download it to see everything.")}</p>` : null}
      ${view.tables.length > 1 || view.truncatedSheets > 0 ? html`
        <div class="grid-tabs" role="tablist" aria-label=${t("Sheets")}>
          ${view.tables.map((table, index) => html`<button type="button" role="tab" key=${index} aria-selected=${index === active} class=${index === active ? "is-on" : ""} onClick=${() => setActive(index)}>${table.name}</button>`)}
          ${view.truncatedSheets > 0 ? html`<span class="quiet">${t("+{truncatedSheets} more in the file", { truncatedSheets: view.truncatedSheets })}</span>` : null}
        </div>
      ` : null}
    </div>
  `;
}

function FileCard({ view, onSave }) {
  return html`
    <${StatePanel} icon="file" title=${view.title || t("File")}
      action=${onSave ? html`<button type="button" class="ui-button" data-variant="secondary" data-size="sm" onClick=${onSave}>${t("Download")}</button>` : null}>
      ${[Number.isFinite(view.sizeBytes) ? formatFileSize(view.sizeBytes) : null, t(view.reason ?? NO_PREVIEW)].filter(Boolean).join(" · ")}
    </${StatePanel}>
  `;
}

function OfficeOrCard({ view, onSave }) {
  const [unopened, setUnopened] = useState(false);
  useEffect(() => setUnopened(false), [view]);
  return unopened ? html`<${FileCard} view=${view} onSave=${onSave} />` : html`<${OfficeReader} view=${view} onUnopened=${() => setUnopened(true)} />`;
}

function SourceLines({ text, line }) {
  const target = useRef(null);
  useEffect(() => { target.current?.scrollIntoView?.({ block: "center" }); }, [text, line]);
  return html`<pre class="preview-plain" aria-label=${t("Source, match at line {line}", { line })}>${text.split("\n").map((value, index) => html`<span class=${index + 1 === line ? "source-line is-match" : "source-line"} ref=${index + 1 === line ? target : null} data-source-line=${index + 1}><span class="source-line-number" aria-hidden="true">${index + 1}</span>${value || "\u00a0"}</span>`)}</pre>`;
}


/**
 * The reader for a file's view, as the main process's artifact library builds
 * it: a page, video or audio in its native view, a searchable PDF, a spreadsheet or
 * presentation in its editor read-only, a table, a picture, a document, code
 * or data highlighted, and anything else as a card with Download (`onSave`).
 */

export function FileReader({ view, covered = false, onSave }) {
  if (view.kind === "pdf") return html`<${PdfReader} url=${view.url} original=${html`<${NativeView} url=${view.url} covered=${covered} view=${view} />`} />`;
  if (view.kind === "site" || view.kind === "video" || view.kind === "audio") return html`<${NativeView} url=${view.url} covered=${covered} view=${view} />`;
  if (isOfficeView(view)) return html`<${OfficeOrCard} view=${view} onSave=${onSave} />`;
  if (view.kind === "sheet") return html`<${SheetGrid} view=${view} />`;
  if (view.kind === "image") return html`<${ZoomableImage} view=${view} />`;
  if (view.kind === "code") return html`<div class="preview-document">${view.sourceLine ? html`<${SourceLines} text=${view.text} line=${view.sourceLine} />` : html`<${Code} text=${view.text} language=${view.language} />`}</div>`;
  if (view.kind === "markdown") {
    return html`
      <div class="preview-document">
        ${view.sourceLine ? html`<${SourceLines} text=${view.text} line=${view.sourceLine} />` : view.html !== undefined ? html`<${Document} markup=${view.html} />` : view.plain ? html`<pre class="preview-plain">${view.text}</pre>` : html`<${Markdown} text=${view.text} document />`}
      </div>
    `;
  }
  return html`<${FileCard} view=${view} onSave=${onSave} />`;
}

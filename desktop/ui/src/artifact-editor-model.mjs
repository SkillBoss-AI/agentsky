const HTML_TYPES = new Set(["text/html", "application/xhtml+xml"]);
const DOCX_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const OFFICE_KINDS = {
  [DOCX_TYPE]: "word",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "sheet",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": "slides",
};

const PROSE_TYPES = new Set(["text/markdown", "text/plain"]);
const TABLE_TYPES = new Set(["text/csv", "text/tab-separated-values"]);
const DATA_TYPES = new Set([
  "application/json", "application/x-ndjson", "application/geo+json", "application/yaml", "application/x-yaml",
  "application/toml", "application/xml", "application/sql", "application/javascript", "application/x-sh",
]);

/** The editors that change a file's bytes rather than its text: Word, spreadsheet and presentation. */
export const BINARY_KINDS = new Set(Object.values(OFFICE_KINDS));

/** A media type without its parameters, lower-cased. */
export const typeOf = (mediaType) => String(mediaType ?? "").split(";", 1)[0].trim().toLowerCase();

/** Whether a media type is code or data (JSON, YAML, CSV, Python, TypeScript…): text that is not prose, a page or a picture. */
export function isCodeType(mediaType) {
  const type = typeOf(mediaType);
  if (PROSE_TYPES.has(type) || HTML_TYPES.has(type) || type.startsWith("image/")) return false;
  return type.startsWith("text/") || DATA_TYPES.has(type) || type.endsWith("+json") || type.endsWith("+xml");
}

/** Whether a reader's view is something the editor can change: a page, Markdown, plain text, code or data, a CSV or TSV table (as its text), a Word document, a spreadsheet or a presentation. */
export function canEdit(view) {
  if (!view?.artifactId || view.version !== view.currentVersion) return false;
  if (view.office !== undefined) return true;
  return view.kind === "site" || view.kind === "code" || isTableView(view) || (view.kind === "markdown" && (view.html === undefined || typeOf(view.mediaType) === DOCX_TYPE));
}

/** Editable document bodies open directly; interactive pages and table readers keep their native mode. */
export function opensDocumentEditor(view) {
  return Boolean(view && !view.sourceLine && view.owned !== false && view.kind !== "site" && !isTableView(view) && (!view.artifactId || view.version === view.currentVersion) && (view.documentSource ? view.documentSource.editable !== false : canEdit(view)));
}

/** Whether a reader's view is a CSV or TSV shown as a table: it stays a table until its owner asks to edit its text. */
export function isTableView(view) {
  return view?.kind === "sheet" && view.office === undefined && TABLE_TYPES.has(typeOf(view.mediaType));
}

/** Which editor a source read opens in: word, sheet, slides, text (prose), code (code and data, as monospace text) or page. */
export function kindOf(read) {
  const office = OFFICE_KINDS[typeOf(read.mediaType)];
  if (office) return office;
  if (read.format !== "file" || HTML_TYPES.has(typeOf(read.mediaType))) return "page";
  return isCodeType(read.mediaType) ? "code" : "text";
}

/** Whether a reader's view is shown in the spreadsheet or presentation editor rather than as tables or a file card. */
export function isOfficeView(view) {
  return view?.office !== undefined && (view.kind === "sheet" || view.kind === "slides");
}

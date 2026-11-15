export const DOCX_MEDIA_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
export const XLSX_MEDIA_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
export const PPTX_MEDIA_TYPE = "application/vnd.openxmlformats-officedocument.presentationml.presentation";

const MIB = 1024 * 1024;

const BY_EXTENSION: Record<string, string> = {
  md: "text/markdown", markdown: "text/markdown", txt: "text/plain", log: "text/plain", text: "text/plain",
  html: "text/html", htm: "text/html", pdf: "application/pdf",
  docx: DOCX_MEDIA_TYPE, xlsx: XLSX_MEDIA_TYPE, pptx: PPTX_MEDIA_TYPE,
  csv: "text/csv", tsv: "text/tab-separated-values",
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", avif: "image/avif",
  svg: "image/svg+xml", bmp: "image/bmp", ico: "image/x-icon",
  mp4: "video/mp4", m4v: "video/mp4", webm: "video/webm", mov: "video/quicktime", ogv: "video/ogg",
  mp3: "audio/mpeg", wav: "audio/wav", m4a: "audio/mp4", aac: "audio/aac", ogg: "audio/ogg", oga: "audio/ogg",
  opus: "audio/ogg", flac: "audio/flac",
  json: "application/json", jsonl: "application/x-ndjson", ndjson: "application/x-ndjson", geojson: "application/geo+json",
  yaml: "application/yaml", yml: "application/yaml", toml: "application/toml", xml: "application/xml",
  ini: "text/plain", cfg: "text/plain", conf: "text/plain", env: "text/plain",
  js: "text/javascript", mjs: "text/javascript", cjs: "text/javascript", jsx: "text/javascript",
  ts: "text/x-typescript", tsx: "text/x-typescript", mts: "text/x-typescript", cts: "text/x-typescript",
  py: "text/x-python", rb: "text/x-ruby", go: "text/x-go", rs: "text/x-rust", java: "text/x-java",
  kt: "text/x-kotlin", swift: "text/x-swift", c: "text/x-c", h: "text/x-c", cpp: "text/x-c++", cc: "text/x-c++",
  hpp: "text/x-c++", cs: "text/x-csharp", php: "text/x-php", lua: "text/x-lua", r: "text/x-r", scala: "text/x-scala",
  sh: "text/x-shellscript", bash: "text/x-shellscript", zsh: "text/x-shellscript", sql: "application/sql",
  css: "text/css", scss: "text/x-scss", less: "text/x-less", vue: "text/plain", svelte: "text/plain",
  diff: "text/x-diff", patch: "text/x-diff", graphql: "text/plain", proto: "text/plain", dockerfile: "text/plain",
};

const LANGUAGE: Record<string, string> = {
  json: "json", jsonl: "json", ndjson: "json", geojson: "json", yaml: "yaml", yml: "yaml", toml: "ini", xml: "xml",
  ini: "ini", cfg: "ini", conf: "ini", env: "bash", js: "javascript", mjs: "javascript", cjs: "javascript",
  jsx: "javascript", ts: "typescript", tsx: "typescript", mts: "typescript", cts: "typescript", py: "python",
  rb: "ruby", go: "go", rs: "rust", java: "java", kt: "kotlin", swift: "swift", c: "c", h: "c", cpp: "cpp", cc: "cpp",
  hpp: "cpp", cs: "csharp", php: "php", lua: "lua", r: "r", scala: "scala", sh: "bash", bash: "bash", zsh: "bash",
  sql: "sql", css: "css", scss: "scss", less: "less", vue: "xml", svelte: "xml", diff: "diff", patch: "diff",
  graphql: "graphql", proto: "protobuf", dockerfile: "dockerfile", log: "plaintext",
};

const TEXT_APPLICATION_TYPES = new Set([
  "application/json", "application/x-ndjson", "application/geo+json", "application/yaml", "application/x-yaml",
  "application/toml", "application/xml", "application/sql", "application/javascript", "application/x-sh",
]);

const DELIMITED_TYPES = new Set(["text/csv", "application/csv", "text/tab-separated-values", "text/tsv"]);
const DELIMITED_EXTENSIONS = new Set(["csv", "tsv", "tab"]);
const WORKBOOK_TYPES = new Set([XLSX_MEDIA_TYPE, "application/vnd.ms-excel.sheet.macroenabled.12"]);
const WORKBOOK_EXTENSIONS = new Set(["xlsx", "xlsm"]);
const OFFICE_KINDS: Record<string, OfficeKind> = { [DOCX_MEDIA_TYPE]: "word", [XLSX_MEDIA_TYPE]: "sheet", [PPTX_MEDIA_TYPE]: "slides" };

/** The editor that owns an Office media type: Word, spreadsheet or presentation. */
export type OfficeKind = "word" | "sheet" | "slides";

/**
 * The one reader a file opens in, everywhere a file is shown: the app's preview
 * pane, the Library, a share page, an embed and the Mac app.
 *
 * - `page`: HTML or a published site, in a sandboxed frame
 * - `document`: Markdown or plain prose
 * - `code`: any other text, code or data, highlighted
 * - `word`, `slides`, `workbook`: the Office document readers
 * - `table`: CSV, TSV and other workbooks as a grid
 * - `pdf`, `image`, `video`, `audio`: their own readers
 * - `file`: no reader; the file card with its size and a download
 *
 * There is no size limit: a file of any size opens in its reader.
 */
export type FileReaderKind = "page" | "document" | "code" | "word" | "slides" | "workbook" | "table" | "pdf" | "image" | "video" | "audio" | "file";

/** A file as far as choosing its reader goes: its name, its declared type, and whether it is a published site. */
export type FileReaderInput = { name: string; mediaType?: string | null; site?: boolean };

/** The reader a file opens in and the media type it was judged as. */
export type FileReaderChoice = { reader: FileReaderKind; mediaType: string };

function bare(mediaType: string | null | undefined): string {
  return (mediaType ?? "").split(";", 1)[0]!.trim().toLowerCase();
}

function extensionOf(name: string): string {
  const base = (name.split(/[?#]/, 1)[0] ?? "").split("/").pop() ?? "";
  if (/^dockerfile$/i.test(base)) return "dockerfile";
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : "";
}

/** The media type a file name implies, or null when its extension is not one AgentSky knows. */
export function mediaTypeForName(name: string): string | null {
  return BY_EXTENSION[extensionOf(name)] ?? null;
}

/** Whether `mediaType` is text a person can read and edit as characters (prose, code or data); HTML and images (SVG) are not. */
export function isTextFile(mediaType: string | null | undefined): boolean {
  const type = bare(mediaType);
  if (type === "text/html" || type.startsWith("image/")) return false;
  return type.startsWith("text/") || TEXT_APPLICATION_TYPES.has(type) || type.endsWith("+json") || type.endsWith("+xml");
}

/**
 * The media type to treat a file as: the declared one, without parameters and
 * lowercased, unless it says nothing (missing, `application/octet-stream`, a
 * wildcard, or the plain-text default of a file whose name says more), in which
 * case the name decides. Falls back to `application/octet-stream`.
 */
export function effectiveMediaType(name: string, declared?: string | null): string {
  const type = bare(declared);
  const named = mediaTypeForName(name);
  const vague = !type || type === "application/octet-stream" || type.endsWith("/*")
    || (type === "text/plain" && !!named && (isTextFile(named) || named === "text/html"));
  return (vague ? named : null) ?? (type || "application/octet-stream");
}

/** The highlighting language for a code or data file named `name`; null for prose (Markdown, plain text) and non-text files. */
export function codeLanguage(name: string, mediaType?: string | null): string | null {
  const type = bare(mediaType);
  if (type === "text/markdown" || (type === "text/plain" && !LANGUAGE[extensionOf(name)])) return null;
  if (mediaType !== undefined && mediaType !== null && !isTextFile(type)) return null;
  return LANGUAGE[extensionOf(name)] ?? (type === "application/json" ? "json" : type === "application/xml" ? "xml" : null);
}

/** Which Office editor opens `mediaType`, ignoring parameters and case; null when it is not an editable Office file. */
export function officeKind(mediaType: string | null | undefined = ""): OfficeKind | null {
  return OFFICE_KINDS[bare(mediaType)] ?? null;
}

/** How a spreadsheet's bytes are laid out: delimited text or a workbook; null when the file is not a spreadsheet. */
export function sheetKindOf(mediaType: string | null | undefined, name = ""): "delimited" | "workbook" | null {
  const type = bare(mediaType);
  if (DELIMITED_TYPES.has(type)) return "delimited";
  if (WORKBOOK_TYPES.has(type)) return "workbook";
  if (type && type !== "application/octet-stream" && type !== "text/plain" && type !== "application/x-zip-compressed") return null;
  const extension = extensionOf(name);
  if (DELIMITED_EXTENSIONS.has(extension)) return "delimited";
  return WORKBOOK_EXTENSIONS.has(extension) ? "workbook" : null;
}

/** The reader `file` opens in, chosen by its format alone: a file of any size opens in its reader. */
export function fileReader(file: FileReaderInput): FileReaderChoice {
  const mediaType = file.site ? bare(file.mediaType) : effectiveMediaType(file.name, file.mediaType);
  return { reader: readerKind(mediaType, file.name, file.site === true), mediaType };
}

function readerKind(mediaType: string, name: string, site: boolean): FileReaderKind {
  if (site || mediaType === "text/html") return "page";
  const office = officeKind(mediaType);
  if (office === "word") return "word";
  if (office === "slides") return "slides";
  if (office === "sheet") return "workbook";
  if (mediaType.startsWith("image/")) return "image";
  if (mediaType.startsWith("video/")) return "video";
  if (mediaType.startsWith("audio/")) return "audio";
  if (mediaType === "application/pdf") return "pdf";
  if (sheetKindOf(mediaType, name)) return "table";
  if (mediaType === "text/markdown" || mediaType === "text/plain") return codeLanguage(name, mediaType) ? "code" : "document";
  return isTextFile(mediaType) ? "code" : "file";
}

/** A byte count as a person reads it: 900 B, 12 KB, 3.4 MB, 25 MB, 1.2 GB. */
export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < MIB) return `${Math.round(bytes / 1024)} KB`;
  const tenths = (value: number) => value.toFixed(1).replace(/\.0$/, "");
  return bytes < 1024 * MIB ? `${tenths(bytes / MIB)} MB` : `${tenths(bytes / (1024 * MIB))} GB`;
}

/** Why a file no reader opens is shown as the file card. */
export const NO_PREVIEW = "No preview for this file type";

"use strict";

const path = require("node:path");
const zlib = require("node:zlib");

const readers = require("./web-file-readers");

const { DOCX_MEDIA_TYPE: DOCX_TYPE, XLSX_MEDIA_TYPE: XLSX_TYPE, PPTX_MEDIA_TYPE: PPTX_TYPE } = readers;
const BLOCK = 512;
const SITE_COMPRESSED_MAX = 15 * 1024 * 1024;
const SITE_UNPACKED_MAX = 25 * 1024 * 1024;
const SITE_ENTRIES_MAX = 2000;
const SITE_PATH_MAX = 200;
const SHEET_ROWS_MAX = 5000;
const SHEET_COLUMNS_MAX = 256;
const SHEET_CELL_MAX = 512;
const SHEETS_MAX = 32;
const ZIP_INFLATED_MAX = 48 * 1024 * 1024;

const CONTENT_TYPES = {
  ".html": "text/html; charset=utf-8", ".htm": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8", ".txt": "text/plain; charset=utf-8", ".md": "text/markdown; charset=utf-8",
  ".csv": "text/csv; charset=utf-8", ".xml": "application/xml", ".svg": "image/svg+xml", ".png": "image/png",
  ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".avif": "image/avif",
  ".ico": "image/x-icon", ".woff": "font/woff", ".woff2": "font/woff2", ".ttf": "font/ttf", ".otf": "font/otf",
  ".mp4": "video/mp4", ".webm": "video/webm", ".mov": "video/quicktime", ".mp3": "audio/mpeg", ".wav": "audio/wav",
  ".ogg": "audio/ogg", ".m4a": "audio/mp4", ".pdf": "application/pdf", ".wasm": "application/wasm",
};

const bare = (mediaType) => String(mediaType ?? "").split(";", 1)[0].trim().toLowerCase();

function extension(name) {
  const base = path.basename(String(name ?? "").split(/[?#]/, 1)[0]);
  return /^dockerfile$/i.test(base) ? ".dockerfile" : path.extname(base).toLowerCase();
}

/** The type a served file is announced as, from its name. */
function contentTypeFor(name) {
  return CONTENT_TYPES[extension(name)] ?? "application/octet-stream";
}

/** Whether a media type is text a person reads and edits as characters (prose, code or data); HTML and SVG are not. */
const isTextType = readers.isTextFile;

/** The media type to read a file as, exactly as the web judges it. */
function effectiveType(mediaType, name) {
  return readers.effectiveMediaType(String(name ?? ""), mediaType);
}

/** The bytes as UTF-8 text, or null when they are not text. */
function textOf(bytes) {
  if (bytes.includes(0)) return null;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

/** The highlighting language for a code or data file, or null for prose (Markdown, plain text) and anything that is not text. */
function codeLanguage(name, mediaType) {
  const type = bare(mediaType);
  if (!isTextType(type)) return null;
  return readers.codeLanguage(String(name ?? ""), type) ?? (type === "text/markdown" || type === "text/plain" ? null : "plaintext");
}

/** How a spreadsheet's bytes are laid out, or null when the file is not one. */
function sheetKind(mediaType, name = "") {
  return readers.sheetKindOf(mediaType, String(name ?? ""));
}

const READER_VIEWS = { page: "site", document: "markdown", word: "markdown", code: "code", slides: "slides", workbook: "sheet", table: "sheet", pdf: "pdf", image: "image", video: "video", audio: "audio", file: "file" };

/** Which of the ten readers shows a saved file: site, markdown, code, pdf, sheet, slides, image, video, audio or file, from the web's one choice of reader. */
function previewKind({ format, mediaType, name }) {
  return READER_VIEWS[readers.fileReader({ name: String(name ?? ""), mediaType, site: format === "site" }).reader];
}

/** Which Office editor opens a file of this media type: word, sheet or slides; null for any other type. */
const officeKind = readers.officeKind;

function refuse(message) {
  throw Object.assign(new Error(message), { code: "unreadable" });
}

function octal(header, offset, length) {
  const text = header.subarray(offset, offset + length).toString("latin1").replace(/\0.*$/, "").trim();
  if (text === "") return 0;
  if (!/^[0-7]+$/.test(text)) refuse("This site's archive is damaged.");
  return Number.parseInt(text, 8);
}

function sitePath(raw) {
  let entry = raw;
  while (entry.startsWith("./")) entry = entry.slice(2);
  if (entry.endsWith("/")) entry = entry.slice(0, -1);
  if (entry === "" || entry === ".") return "";
  const segments = entry.split("/");
  if (entry.length > SITE_PATH_MAX || entry.startsWith("/") || entry.includes("\\")
    || segments.some((segment) => segment === "" || segment === "." || segment === ".." || /[\x00-\x1f]/.test(segment))) refuse("This site's archive holds an unsafe path.");
  return segments.join("/");
}

/**
 * The files of a published site, from its `.tar.gz`. Only regular files and
 * directories with relative paths are accepted, within the size and count the
 * platform accepts at publish, and `index.html` must sit at the root.
 */
function unpackSite(archive) {
  if (archive.length === 0 || archive.length > SITE_COMPRESSED_MAX) refuse("This site is too large to open here.");
  let tar;
  try {
    tar = zlib.gunzipSync(archive, { maxOutputLength: SITE_UNPACKED_MAX + (SITE_ENTRIES_MAX + 4) * 1024 });
  } catch {
    refuse("This site's archive could not be read.");
  }
  const files = new Map();
  let unpacked = 0;
  let entries = 0;
  for (let offset = 0; offset + BLOCK <= tar.length;) {
    const header = tar.subarray(offset, offset + BLOCK);
    if (header.every((byte) => byte === 0)) break;
    const sum = header.reduce((total, byte, index) => total + (index >= 148 && index < 156 ? 32 : byte), 0);
    if (octal(header, 148, 8) !== sum) refuse("This site's archive is damaged.");
    offset += BLOCK;
    const size = octal(header, 124, 12);
    const span = Math.ceil(size / BLOCK) * BLOCK;
    if (offset + span > tar.length) refuse("This site's archive is cut short.");
    const flag = String.fromCharCode(header[156] ?? 0);
    const name = header.subarray(0, 100).toString("utf8").replace(/\0.*$/, "");
    const prefix = header.subarray(257, 263).toString("latin1").startsWith("ustar") ? header.subarray(345, 500).toString("utf8").replace(/\0.*$/, "") : "";
    const entry = sitePath(prefix ? `${prefix}/${name}` : name);
    entries += 1;
    if (entries > SITE_ENTRIES_MAX) refuse("This site has too many files to open here.");
    if (flag === "0" || flag === "\0") {
      unpacked += size;
      if (!entry || files.has(entry) || unpacked > SITE_UNPACKED_MAX) refuse("This site's archive could not be read.");
      files.set(entry, Buffer.from(tar.subarray(offset, offset + size)));
    } else if (flag !== "5") {
      refuse("This site's archive holds something that is not a file.");
    }
    offset += span;
  }
  if (!files.has("index.html")) refuse("This site has no index.html.");
  return files;
}

/** The file inside an unpacked site that a request path names, or null when it names none or reaches outside. */
function siteFile(root, pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  if (decoded.includes("\0")) return null;
  const file = path.join(root, decoded.endsWith("/") ? `${decoded}index.html` : decoded);
  return file.startsWith(`${root}${path.sep}`) ? file : null;
}

/** The named members of a zip archive, inflated; refuses archives it cannot read whole. */
function readZip(bytes, wanted) {
  let end = -1;
  for (let at = bytes.length - 22; at >= Math.max(0, bytes.length - 65557); at -= 1) {
    if (bytes.readUInt32LE(at) === 0x06054b50) { end = at; break; }
  }
  if (end < 0) refuse("This file is not a readable archive.");
  const count = bytes.readUInt16LE(end + 10);
  let at = bytes.readUInt32LE(end + 16);
  const members = new Map();
  let inflated = 0;
  for (let index = 0; index < count; index += 1) {
    if (at + 46 > bytes.length || bytes.readUInt32LE(at) !== 0x02014b50) refuse("This file is not a readable archive.");
    const method = bytes.readUInt16LE(at + 10);
    const packed = bytes.readUInt32LE(at + 20);
    const size = bytes.readUInt32LE(at + 24);
    const nameLength = bytes.readUInt16LE(at + 28);
    const local = bytes.readUInt32LE(at + 42);
    const name = bytes.subarray(at + 46, at + 46 + nameLength).toString("utf8");
    at += 46 + nameLength + bytes.readUInt16LE(at + 30) + bytes.readUInt16LE(at + 32);
    if (!wanted(name)) continue;
    inflated += size;
    if (packed === 0xffffffff || inflated > ZIP_INFLATED_MAX || local + 30 > bytes.length) refuse("This file is too large to open here.");
    const start = local + 30 + bytes.readUInt16LE(local + 26) + bytes.readUInt16LE(local + 28);
    const data = bytes.subarray(start, start + packed);
    if (method === 0) members.set(name, Buffer.from(data));
    else if (method === 8) members.set(name, zlib.inflateRawSync(data, { maxOutputLength: ZIP_INFLATED_MAX }));
    else refuse("This file is not a readable archive.");
  }
  return members;
}

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const unescapeXml = (text) => text.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (whole, name) => {
  if (name[0] !== "#") return ENTITIES[name.toLowerCase()] ?? whole;
  const code = name[1].toLowerCase() === "x" ? Number.parseInt(name.slice(2), 16) : Number(name.slice(1));
  return Number.isFinite(code) && code <= 0x10ffff ? String.fromCodePoint(code) : "";
});
const escapeHtml = (text) => text.replace(/[&<>"]/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[character]));
const attribute = (tag, name) => new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1] ?? null;

function table(name, rows, totalRows, totalColumns) {
  const width = Math.min(SHEET_COLUMNS_MAX, totalColumns);
  return {
    name: String(name).slice(0, 128),
    rows: rows.map((row) => Array.from({ length: width }, (_unused, column) => String(row[column] ?? "").slice(0, SHEET_CELL_MAX))),
    truncatedRows: Math.max(0, totalRows - rows.length),
    truncatedColumns: Math.max(0, totalColumns - width),
  };
}

/** One table from comma- or tab-separated text; quoted fields may hold the separator, quotes and line breaks. */
function parseDelimited(text, delimiter, name = "Sheet") {
  const source = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  let total = 0;
  let widest = 0;
  const endRow = () => {
    row.push(field);
    field = "";
    total += 1;
    widest = Math.max(widest, row.length);
    if (rows.length < SHEET_ROWS_MAX) rows.push(row);
    row = [];
  };
  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];
    if (quoted) {
      if (character !== '"') field += character;
      else if (source[index + 1] === '"') { field += '"'; index += 1; } else quoted = false;
    } else if (character === '"' && field === "") quoted = true;
    else if (character === delimiter) { row.push(field); field = ""; }
    else if (character === "\n" || character === "\r") {
      if (character === "\r" && source[index + 1] === "\n") index += 1;
      endRow();
    } else field += character;
  }
  if (field !== "" || row.length > 0) endRow();
  return table(name, rows, total, widest);
}

function columnIndex(reference) {
  let index = 0;
  for (const letter of /^[A-Z]+/.exec(reference)?.[0] ?? "A") index = index * 26 + letter.charCodeAt(0) - 64;
  return index - 1;
}

function workbookTables(bytes) {
  const members = readZip(bytes, (name) => /^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|worksheets\/[^/]+\.xml)$/.test(name));
  const workbook = members.get("xl/workbook.xml")?.toString("utf8");
  if (!workbook) refuse("This file is not a readable workbook.");
  const targets = new Map([...(members.get("xl/_rels/workbook.xml.rels")?.toString("utf8") ?? "").matchAll(/<Relationship\b[^>]*>/g)]
    .map(([tag]) => [attribute(tag, "Id"), attribute(tag, "Target")]));
  const strings = [...(members.get("xl/sharedStrings.xml")?.toString("utf8") ?? "").matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)]
    .map(([, body]) => unescapeXml([...body.replace(/<rPh\b[\s\S]*?<\/rPh>/g, "").matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map(([, text]) => text).join("")));
  const sheets = [...workbook.matchAll(/<sheet\b[^>]*>/g)].map(([tag]) => ({ name: unescapeXml(attribute(tag, "name") ?? ""), target: targets.get(attribute(tag, "r:id")) }));
  const tables = [];
  for (const [position, sheet] of sheets.slice(0, SHEETS_MAX).entries()) {
    const file = sheet.target ? `xl/${sheet.target.replace(/^\/?(xl\/)?/, "")}` : `xl/worksheets/sheet${position + 1}.xml`;
    const xml = members.get(file)?.toString("utf8");
    if (!xml) continue;
    const rows = [];
    let total = 0;
    let widest = 0;
    for (const [, body] of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
      total += 1;
      const row = [];
      for (const [, tag, inner] of body.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const column = columnIndex(attribute(tag, "r") ?? "");
        const kind = attribute(tag, "t");
        const value = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(inner ?? "")?.[1] ?? "";
        const text = kind === "s" ? strings[Number(value)] ?? ""
          : kind === "inlineStr" ? unescapeXml([...(inner ?? "").matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map(([, part]) => part).join(""))
          : kind === "b" ? (value === "1" ? "TRUE" : "FALSE") : unescapeXml(value);
        if (column >= 0 && column < 16384) row[column] = text;
      }
      widest = Math.max(widest, row.length);
      if (rows.length < SHEET_ROWS_MAX) rows.push(row);
    }
    tables.push(table(sheet.name || `Sheet ${position + 1}`, rows, total, widest));
  }
  if (tables.length === 0) refuse("This workbook has no readable sheets.");
  return { tables, truncatedSheets: Math.max(0, sheets.length - SHEETS_MAX) };
}

/** A spreadsheet as tables, each with its first rows and how many rows and columns were left out. */
function sheetTables(bytes, mediaType, name) {
  const kind = sheetKind(effectiveType(mediaType, name), name);
  if (!kind) refuse("This file is not a spreadsheet.");
  if (bytes.length === 0) refuse("This file is empty.");
  if (kind === "workbook") return workbookTables(bytes);
  const tabbed = /tab-separated|tsv/.test(bare(mediaType)) || [".tsv", ".tab"].includes(extension(name));
  return { tables: [parseDelimited(bytes.toString("utf8"), tabbed ? "\t" : ",", name || "Sheet")], truncatedSheets: 0 };
}

function runsHtml(xml) {
  let html = "";
  for (const [, properties, body] of xml.matchAll(/<w:r\b[^>]*>(?:\s*<w:rPr>([\s\S]*?)<\/w:rPr>)?([\s\S]*?)<\/w:r>/g)) {
    let text = "";
    for (const [whole, inner] of body.matchAll(/<w:t\b[^>]*>([\s\S]*?)<\/w:t>|<w:tab\b[^>]*\/>|<w:br\b[^>]*\/>/g)) {
      text += whole.startsWith("<w:t") && inner !== undefined ? escapeHtml(unescapeXml(inner)) : whole.startsWith("<w:tab") ? "\t" : "<br>";
    }
    if (!text) continue;
    const on = (tag) => new RegExp(`<w:${tag}\\b(?![^>]*w:val="(?:false|0|none)")[^>]*/>`).test(properties ?? "");
    if (on("b")) text = `<strong>${text}</strong>`;
    if (on("i")) text = `<em>${text}</em>`;
    if (on("u")) text = `<u>${text}</u>`;
    html += text;
  }
  return html;
}

function paragraphHtml(xml) {
  const style = /<w:pStyle\b[^>]*w:val="([^"]*)"/.exec(xml)?.[1] ?? "";
  const heading = /^(?:Heading|heading)\s?([1-6])$/.exec(style)?.[1];
  const body = runsHtml(xml);
  if (style === "Title") return `<h1>${body}</h1>`;
  if (heading) return `<h${heading}>${body}</h${heading}>`;
  if (/<w:numPr\b/.test(xml)) return `<li>${body}</li>`;
  return body ? `<p>${body}</p>` : "";
}

/** A Word document's text as plain HTML: headings, paragraphs, lists, tables, bold, italic and underline. */
function docxHtml(bytes) {
  const xml = readZip(bytes, (name) => name === "word/document.xml").get("word/document.xml")?.toString("utf8");
  if (!xml) refuse("This Word document could not be read.");
  const body = /<w:body\b[^>]*>([\s\S]*)<\/w:body>/.exec(xml)?.[1] ?? "";
  const blocks = [];
  for (const [whole] of body.matchAll(/<w:tbl\b[^>]*>[\s\S]*?<\/w:tbl>|<w:p\b[^>]*>[\s\S]*?<\/w:p>|<w:p\b[^>]*\/>/g)) {
    if (!whole.startsWith("<w:tbl")) { blocks.push(paragraphHtml(whole)); continue; }
    const rows = [...whole.matchAll(/<w:tr\b[^>]*>([\s\S]*?)<\/w:tr>/g)].map(([, row]) =>
      `<tr>${[...row.matchAll(/<w:tc\b[^>]*>([\s\S]*?)<\/w:tc>/g)].map(([, cell]) => `<td>${[...cell.matchAll(/<w:p\b[^>]*>[\s\S]*?<\/w:p>/g)].map(([paragraph]) => runsHtml(paragraph)).filter(Boolean).join("<br>")}</td>`).join("")}</tr>`);
    blocks.push(`<table>${rows.join("")}</table>`);
  }
  return blocks.filter(Boolean).join("\n").replace(/(?:<li>[\s\S]*?<\/li>\n?)+/g, (items) => `<ul>${items}</ul>`);
}

const TYPE_EXTENSIONS = {
  "text/html": ".html", "text/markdown": ".md", "text/plain": ".txt", "text/csv": ".csv", "text/css": ".css", "text/javascript": ".js",
  "application/json": ".json", "application/xml": ".xml", "application/pdf": ".pdf", "application/zip": ".zip", "application/gzip": ".gz",
  [DOCX_TYPE]: ".docx", [XLSX_TYPE]: ".xlsx", [PPTX_TYPE]: ".pptx",
  "image/png": ".png", "image/jpeg": ".jpg", "image/gif": ".gif", "image/webp": ".webp", "image/svg+xml": ".svg", "image/avif": ".avif",
  "video/mp4": ".mp4", "video/webm": ".webm", "video/quicktime": ".mov", "audio/mpeg": ".mp3", "audio/wav": ".wav", "audio/mp4": ".m4a", "audio/ogg": ".ogg",
};
const GENERIC_NAMES = /^(?:download(?: (?:file|it|here))?|file|attachment|link|here|open|view|image|video|document)$/i;
const NAMED = /\.[A-Za-z0-9]{1,8}$/;

/** The file name a Content-Disposition header carries, or "". */
function dispositionName(header) {
  const value = String(header ?? "");
  const encoded = /filename\*\s*=\s*(?:UTF-8|utf-8)''([^;]+)/.exec(value)?.[1];
  if (encoded) {
    try { return decodeURIComponent(encoded.trim().replace(/^"|"$/g, "")); } catch {}
  }
  return /filename\s*=\s*"([^"]*)"/.exec(value)?.[1] ?? /filename\s*=\s*([^;\s]+)/.exec(value)?.[1] ?? "";
}

const cleanName = (name) => String(name ?? "").replace(/[\\/:\0]/g, "-").replace(/^\.+/, "").trim().slice(0, 120);

/**
 * The name a save dialog offers for a file: the first of the link's name, the
 * server's file name and the address's last segment that has an extension,
 * else the first meaningful one of them with an extension from the media type.
 */
function downloadName({ name, filename, mediaType, url } = {}) {
  let tail = "";
  try { tail = url ? decodeURIComponent(new URL(url).pathname.split("/").pop() ?? "") : ""; } catch {}
  const candidates = [name, filename, tail].map(cleanName).filter(Boolean);
  const named = candidates.find((candidate) => NAMED.test(candidate) && !GENERIC_NAMES.test(candidate.replace(NAMED, "")));
  if (named) return named;
  const base = candidates.find((candidate) => !GENERIC_NAMES.test(candidate)) ?? "file";
  return `${base}${TYPE_EXTENSIONS[bare(mediaType)] ?? ""}`;
}

module.exports = { DOCX_TYPE, XLSX_TYPE, PPTX_TYPE, contentTypeFor, effectiveType, isTextType, codeLanguage, textOf, sheetKind, previewKind, officeKind, unpackSite, siteFile, readZip, parseDelimited, sheetTables, docxHtml, downloadName, dispositionName };

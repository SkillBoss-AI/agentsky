import { createContext, html, useContext, useState } from "htm/preact/standalone";
import { Icon } from "./icons.mjs";
import { library as bridge } from "./bridge.mjs";
import { t } from "./i18n.mjs";
import { showMenu } from "./menu.mjs";
import { Button, timeLabel } from "./parts.mjs";

import { useLibrarySharing } from "./library-sharing.mjs";

const TYPE_PATHS = {
  image: "M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zM4 16l4.5-4.5 4 4 2.5-2.5L20 18M15.5 9.5a1.5 1.5 0 1 0 0-.01",
  video: "M4 6h11a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1zM16 10.5l5-3v9l-5-3",
  sheet: "M7 3h7l4 4v13a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM14 3v4h4M9 12h6M9 15.5h6M12 10v8",
};

/** The kind of picture the web's file list gives a media type: image, video, spreadsheet, web page or document. */
export function fileKind(mimeType) {
  const type = String(mimeType ?? "").toLowerCase();
  if (type.startsWith("image/")) return "image";
  if (type.startsWith("video/")) return "video";
  if (type.includes("spreadsheet") || type.includes("csv")) return "sheet";
  if (type.includes("html")) return "globe";
  return "file";
}

/** A file's type as a small picture, as the web's file list draws one. */
export function FileTypeIcon({ mimeType, size = 18 }) {
  const kind = fileKind(mimeType);
  if (!TYPE_PATHS[kind]) return html`<${Icon} name=${kind} size=${size} />`;
  return html`<svg class="icon" data-file-kind=${kind} width=${size} height=${size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d=${TYPE_PATHS[kind]} /></svg>`;
}

/** A date as the short local day. */
export const day = (at) => (at ? timeLabel(at) : "");

/** The heading row of a Library section: its title, a line about it, and its controls. A Type of
 *  the Files list is headed with its selected type from the persistent column. */
export function SectionHead({ title, subtitle, children, explicitTitle = false }) {
  const type = useContext(LibraryType);
  const heading = title ? html`<h2>${type && !explicitTitle ? type.types.find(({ id }) => id === type.value)?.label ?? title : title}</h2>` : null;
  return html`<div class="library-head"><div class="library-head-text">${heading}${subtitle ? html`<p>${subtitle}</p>` : null}</div><span class="toolbar-space"></span>${children}</div>`;
}

/** The Files list's open Type, `{ value, types, choose }`, given by the Library page to the Type it shows. */
export const LibraryType = createContext(null);

/** Name of the list that opened a document, rather than its file type. */
export function useLibraryReturn() {
  const type = useContext(LibraryType);
  return type ? { section: type.value, label: type.types.find(({ id }) => id === type.value)?.label ?? t("Files") } : null;
}

/** The one Upload button of a Files list, offering Files… or Folder…; `busy` shows that a batch is being saved. */
export function UploadButton({ onUpload, busy = false, tooltip }) {
  return html`<button type="button" class="ui-button" data-variant="default" data-size="sm" data-upload-menu disabled=${busy} aria-haspopup="menu" data-tooltip=${tooltip ?? t("Upload files or a folder")} onClick=${(event) => showMenu({
    anchor: event.currentTarget.getBoundingClientRect(), label: t("Upload"),
    rows: [{ label: t("Files…"), action: () => onUpload(false) }, { label: t("Folder…"), action: () => onUpload(true) }],
  })}><${Icon} name="upload" size=${13} /> ${busy ? t("Uploading…") : t("Upload")}</button>`;
}

/** The Library's one search box, at the top of its nav, as `[query, setQuery]` for the open folder. */
export const LibraryQuery = createContext(null);

/** The open folder's query from the Library's search box; a section shown outside the Library keeps its own. */
export function useLibraryQuery() {
  const local = useState("");
  return useContext(LibraryQuery) ?? local;
}

/** A search box in the app's own style: "Search" in the box, `label` (what it searches) for assistive tech. */
export function SearchBox({ value, onChange, label }) {
  return html`<label class="search library-search"><${Icon} name="search" size=${13} /><input type="search" value=${value} placeholder=${t("Search")} aria-label=${label} onInput=${(event) => onChange(event.target.value)} /></label>`;
}

/**
 * A row's one ⋯ menu, as the Mac's own menu: the same actions the web row's ⋯
 * offers. `items` are `{ id, label, run }`; empty or falsy entries are dropped. Delete always comes last, after a
 * separator, below the sharing actions.
 */
export function RowMenu({ label, items = [], source = null, disabled = false }) {
  const sharing = useLibrarySharing(source, source?.name ?? label.replace(/^More actions for /, ""));
  const kept = [...items.filter(Boolean), ...sharing.items];
  const destructive = kept.filter((item) => item.id === "delete");
  const live = [...kept.filter((item) => item.id !== "delete"), ...destructive];
  if (live.length === 0) return null;
  const open = async (event) => {
    event.stopPropagation();
    const rows = live.map(({ id, label: text, glyph, danger }) => ({ id, label: text, glyph, danger: danger ?? id === "delete" }));
    const chosen = await bridge.menu({ items: destructive.length && rows.length > destructive.length ? [...rows.slice(0, -destructive.length), null, ...rows.slice(-destructive.length)] : rows });
    live.find((item) => item.id === chosen)?.run();
  };
  return html`<button type="button" class="ui-button" data-variant="ghost" data-size="icon-sm" aria-label=${label} aria-haspopup="menu" data-tooltip=${t("More")} data-row-menu disabled=${disabled} onClick=${open}><${Icon} name="lucide-ellipsis" /></button>${sharing.dialog}`;
}

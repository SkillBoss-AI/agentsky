import { SettingsNav } from "./settings-frame.mjs";
import { ResourceItem } from "./resource-item.mjs";
import { LOCALE, t } from "./i18n.mjs";
import { showMenu } from "./menu.mjs";
import { html, useCallback, useEffect, useMemo, useRef, useState } from "htm/preact/standalone";
import { FileTypeIcon, LibraryQuery, LibraryType, RowMenu, SearchBox, SectionHead, UploadButton, day, useLibraryQuery, useLibraryReturn } from "./library-parts.mjs";
import { LIBRARY_LABELS, LIBRARY_SECTIONS, perFileLimitLabel, STORAGE_PRICE_COPY } from "./web-app-copy.mjs";
import { BackButton, Button, Notice, SkeletonRows, StatePanel, Tabs, useFileDrop, Progress } from "./parts.mjs";
import { RenameResult } from "./published-result-rename.mjs";
import { publishedResultSeed } from "./library-share-model.mjs";
import { designSystemFileSource, publishedDocumentSource, publishedDocumentType } from "./document-sources.mjs";
import { app, artifacts as reader, library as bridge, auth, meetingNotes, on, onRefreshed, pathOf } from "./bridge.mjs";
import { CloudGate, useMacOnlyMode } from "./cloud-state.mjs";
import { displayEntry } from "./web-display-map.mjs";
import { formatBytes, kindLabel, loadImage, onArtifactChange, openDocument, warmLibraryDocuments } from "./artifacts.mjs";
import { closeDockDocument, hideDockPanel, useShownDocument } from "./dock.mjs";
import { Icon, Spinner } from "./icons.mjs";
import { openPage, registerPage, usePageShown } from "./pages.mjs";
import { unchanged } from "./page-memory.mjs";
import { PlatformDiscussion } from "./library-discussion.mjs";
import { notify } from "./notices.mjs";
import { registerDocumentSource } from "./preview.mjs";
import { ArtifactUpgradeDialog, ArtifactUpgradesNotice, useArtifactUpgrades, UPGRADE_MENU_LABEL } from "./library-upgrade.mjs";
import { MeetingNotesSection } from "./library-meeting-notes.mjs";
import { TodosSection } from "./library-todos.mjs";
import { LibrarySearchResults, LIBRARY_SEARCH_SCOPES } from "./library-search.mjs";
import { currentWorkspace, onWorkspaceChanged } from "./thread-actions.mjs";
import { fileTypes, isFileType, librarySectionLabel } from "./library-navigation.mjs";
import { isSystemFile, meetingNoteName } from "./web-display-names.mjs";

const TYPES = fileTypes(LIBRARY_SECTIONS, t);
const VISIBILITY = [["all", "All"], ["only_me", "Only me"], ["public", "Public"]];
const THUMB_MAX = 2 * 1024 * 1024;
const LIBRARY_CHAT = { id: "library" };
// Keep the file type visible when the list shares space with an open preview.
function FileName({ name }) {
  const split = /^(.+)(\.[^.]+)$/.exec(name);
  return html`<strong class="library-file-name" title=${name}><span>${split ? split[1] : name}</span>${split ? html`<span class="library-file-extension">${split[2]}</span>` : null}</strong>`;
}

/** A row's click: the item opens in the window's panel, replacing what it showed; ⌘-click adds a tab; the open row closes it. */
function openFromList(event, source, label, chat = LIBRARY_CHAT, returnTo = null) {
  openDocument(source, { label, chat, returnTo, replace: !event.metaKey, toggle: !event.metaKey });
}

function Thumb({ load, icon, mimeType = null }) {
  const [url, setUrl] = useState(null);
  useEffect(() => {
    if (!load) return undefined;
    let live = true;
    load().then((found) => { if (live) setUrl(found); }, () => {});
    return () => { live = false; };
  }, []);
  return html`<span class="library-thumb">${url ? html`<img src=${url} alt="" />` : mimeType !== null ? html`<${FileTypeIcon} mimeType=${mimeType} />` : html`<${Icon} name=${icon} size=${18} />`}</span>`;
}

function accessLabel(artifact) {
  const visibility = artifact.visibility === "public" ? t("Public") : artifact.hasSharedAccess ? t("Shared") : t("Only me");
  if (artifact.owned === false) return [artifact.workspace?.name, artifact.ownerName ? t("from {name}", { name: artifact.ownerName }) : null].filter(Boolean).join(" · ") || t("Shared with you");
  if (!artifact.workspace) return visibility;
  return artifact.visibility === "public" ? `${artifact.workspace.name} · ${t("Public")}` : artifact.workspace.name;
}

function PlatformRow({ artifact: row, onConverted }) {
  const returnTo = useLibraryReturn();
  const [renaming, setRenaming] = useState(false);
  const [renamed, setRenamed] = useState(null);
  const artifact = renamed ? { ...row, name: renamed } : row;
  const [note, setNote] = useState(null);
  const [opening, setOpening] = useState(false);
  const [openFailed, setOpenFailed] = useState(false);
  const flight = useRef(false);
  const outside = async () => {
    if (flight.current) return;
    flight.current = true; setOpening(true); setOpenFailed(false);
    try { await (artifact.kind === "design_system" ? bridge.designSystemOpen({ id: artifact.id }) : bridge.platformOpen({ id: artifact.id, entry: artifact.entry })); }
    catch { setOpenFailed(true); }
    finally { flight.current = false; setOpening(false); }
  };
  const open = (event) => (artifact.kind === "design_system" ? outside() : openFromList(event, { platformArtifactId: artifact.id, name: artifact.name, entry: artifact.entry }, artifact.name, undefined, returnTo));
  const download = (format) => bridge.platformDownload({ id: artifact.id, name: artifact.name, ...(format ? { format: format.id, fileName: format.extension ? `${artifact.name.replace(/\.[^./]+$/, "")}.${format.extension}` : artifact.entry.split("/").pop() } : {}) }).then((answer) => { if (answer.saved) setNote(t("Saved {name}.", { name: artifact.name })); }, (cause) => setNote(cause.message));
  const convert = () => bridge.platformConvert({ id: artifact.id, baseVersion: artifact.version }).then((answer) => {
    if (answer.artifact) onConverted?.(answer.artifact);
    setNote(`${t("Made into a page. Restore the earlier version to undo it.")}${answer.loss ? ` ${t(answer.loss)}` : ""}`);
  }, () => setNote(t("This file could not be made into a page.")));
  const facts = note ?? `Version ${artifact.version} · ${artifact.fileCount} ${artifact.fileCount === 1 ? "file" : "files"} · ${artifact.imported ? t("Imported") : "Published by an agent"}`;
  return html`
    <${ResourceItem} class="library-row" role="group" aria-label=${artifact.name} data-platform-artifact=${artifact.id}>
      <button type="button" class="library-row-open" aria-label=${t("Open {name}", { name: artifact.name })} disabled=${opening} aria-busy=${opening} onClick=${open}>
        <${Thumb} key=${artifact.id} icon="file" load=${artifact.pictured ? () => bridge.platformThumbnail({ id: artifact.id, entry: artifact.entry }).then((answer) => answer.dataUrl) : null} />
        <span class="library-text"><strong>${artifact.name}</strong><span>${[artifact.shareUrl ? "Public link" : "Workspace", day(artifact.updatedAt)].filter(Boolean).join(" · ")}</span><span role=${openFailed ? "alert" : note ? "status" : undefined}>${openFailed ? t("Couldn't open the browser. Try again.") : facts}</span></span>
      </button>
      <span class="library-actions">
        <${PlatformDiscussion} key=${artifact.id} artifact=${artifact} />
        <${RowMenu} label=${t("More actions for {name}", { name: artifact.name })} source=${{ platformArtifactId: artifact.id, name: artifact.name }} items=${[
          ...(artifact.exportFormats?.length
            ? artifact.exportFormats.map((format) => ({ id: `export:${format.id}`, label: t("Export as {format}", { format: t(format.label) }), run: () => download(format) }))
            : [{ id: "download", label: t("Download"), run: () => download() }]),
          ...(artifact.pageConversion ? [{ id: "convert-page", label: t("Convert to page"), run: convert }] : []),
          ...(artifact.kind === "design_system" ? [] : [{ id: "open-browser", label: t("Open in browser"), run: outside }]),
          ...(artifact.kind === "design_system" ? [] : [
            { id: "rename", label: t("Rename…"), run: () => setRenaming(true) },
            { id: "copy", label: t("Make a copy"), run: () => bridge.platformCopy({ id: artifact.id, requestId: crypto.randomUUID() }).then((made) => setNote(t("Copied as {name}", { name: made.name })), (cause) => setNote(cause.code === "artifact_storage_limit" ? t("Artifact storage is full.") : t("The copy could not be made."))) },
            { id: "continue", label: t("Continue in a chat"), run: () => app.openWindow({ prefill: publishedResultSeed(artifact.name, artifact.id, artifact.version) }) },
          ]),
        ]} />
      </span>
      ${renaming ? html`<${RenameResult} artifact=${artifact} onClose=${() => setRenaming(false)} onRenamed=${(name) => { setRenamed(name); setRenaming(false); }} />` : null}
    </${ResourceItem}>
  `;
}

/**
 * A design system open as a folder: its text files (the brand book first)
 * listed, each opening in the window's panel like every other document, with
 * its editor, Ask agent and version history (the system's versions). The full
 * viewer with previews is the web page.
 */
const designSystemSaved = new Set();

function designSystemDocument(id, path) {
  return { designSystemFile: { id, path }, name: path, url: `agentsky:design-system/${encodeURIComponent(id)}/${path.split("/").map(encodeURIComponent).join("/")}` };
}

registerDocumentSource({
  match: (source) => Boolean(source.designSystemFile),
  open: async (source) => {
    const { id } = source.designSystemFile;
    const documentSource = designSystemFileSource(bridge, source.designSystemFile);
    const told = (work) => async (...args) => {
      const result = await work(...args);
      designSystemSaved.forEach((listener) => listener(id));
      return result;
    };
    documentSource.save = told(documentSource.save);
    documentSource.restore = told(documentSource.restore);
    const body = await documentSource.read();
    return { documentSource, kind: "markdown", title: source.name, text: body.text, plain: body.mediaType !== "text/markdown" };
  },
});

registerDocumentSource({
  match: (source) => Boolean(source.platformArtifactId && publishedDocumentType(source.entry)),
  open: async (source) => {
    const documentSource = publishedDocumentSource(bridge, { id: source.platformArtifactId });
    if (publishedDocumentType(source.entry) === "text/html") return { ...await reader.open({ platformArtifactId: source.platformArtifactId, name: source.name }), documentSource };
    const body = await documentSource.read();
    return { documentSource, kind: "markdown", title: source.name, text: body.text, plain: body.mediaType !== "text/markdown" };
  },
});

function DesignSystemDetail({ system, onClose, onSaved }) {
  const [files, setFiles] = useState(null);
  const [root, setRoot] = useState(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [opening, setOpening] = useState(false);
  const [openFailed, setOpenFailed] = useState(false);
  const flight = useRef(false);
  const shown = useShownDocument();
  const openPath = shown?.source.designSystemFile?.id === system.id ? shown.source.designSystemFile.path : null;
  const openFullView = async () => {
    if (flight.current) return;
    flight.current = true; setOpening(true); setOpenFailed(false);
    try { await bridge.designSystemOpen({ id: system.id }); }
    catch { setOpenFailed(true); }
    finally { flight.current = false; setOpening(false); }
  };
  useEffect(() => {
    let live = true;
    setFailed(false);
    bridge.designSystemFile({ id: system.id }).then((found) => {
      if (!live) return;
      setFiles(found.files);
      setRoot(found.root);
    }, () => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [system.id, attempt]);
  useEffect(() => {
    const listener = (id) => { if (id === system.id) { setAttempt((value) => value + 1); onSaved(); } };
    designSystemSaved.add(listener);
    return () => { designSystemSaved.delete(listener); };
  }, [system.id]);
  return html`
    <div class="library-folder" role="region" aria-label=${system.name} data-design-system-detail=${system.id}>
      <${SectionHead} title=${html`<span class="library-folder-title"><${BackButton} label=${t("Back to design systems")} onClick=${onClose} /><span>${system.name}</span></span>`}>
        <button type="button" class="ui-button" data-variant="secondary" data-size="sm" disabled=${opening} aria-busy=${opening} onClick=${openFullView}>${opening ? html`<${Spinner} label="" />` : null}${t("Open full view")}</button>
      <//>
      ${openFailed ? html`<${Notice} tone="danger">${t("Couldn't open the browser. Try again.")}<//>` : null}
      ${failed ? html`<${Notice} tone="danger">${t("Could not load this design system's files.")} <button type="button" class="ui-button" data-variant="secondary" data-size="sm" onClick=${() => setAttempt(attempt + 1)}>${t("Try again")}</button><//>` : null}
      ${!failed && files === null ? html`<${SkeletonRows} rows=${4} label=${t("Loading files…")} />` : null}
      ${files && files.length === 0 ? html`<p class="quiet">${t("This design system is read-only. Open the full view to read it.")}</p>` : null}
      ${files?.length ? html`
        <ul class="library-card" aria-label=${t("Design system files")}>
          ${files.map((file) => html`
            <${ResourceItem} key=${file} class=${`library-row ${openPath === file ? "is-open" : ""}`} data-design-system-file=${file}>
              <button type="button" class="library-row-open" aria-label=${t("Open {path}", { path: file })} aria-pressed=${openPath === file} onClick=${(event) => openDocument(designSystemDocument(system.id, file), { label: file, chat: LIBRARY_CHAT, replace: !event.metaKey })}>
                <span class="library-thumb"><${Icon} name="file" size=${16} /></span>
                <span class="library-text"><strong>${file.replace(/^project\//, "")}</strong></span>
              </button>
              ${typeof root === "string" ? html`<span class="library-actions"><${RowMenu} label=${t("More actions for {path}", { path: file })} source=${{ platformArtifactId: system.id, path: `${root}${file}`, name: file }} /></span>` : null}
            </${ResourceItem}>
          `)}
        </ul>
      ` : null}
    </div>
  `;
}

/** The workspace's design systems; each opens as a folder of editable files, with the web's viewer one click away.
 *  `initialOpen` is the id of one to open on arrival, chosen from the whole Files list. */
function DesignSystemsSection({ initialOpen = null } = {}) {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState(null);
  const [open, setOpen] = useState(initialOpen);
  const opener = useRef(null);
  const close = () => { setOpen(null); requestAnimationFrame(() => { if (document.activeElement === document.body) opener.current?.focus(); }); };
  const [opening, setOpening] = useState(false);
  const flight = useRef(false);
  const openFullView = async (id) => {
    if (flight.current) return;
    flight.current = true; setOpening(true); setError(null);
    try { await bridge.designSystemOpen({ id }); }
    catch { setError(t("Couldn't open the browser. Try again.")); }
    finally { flight.current = false; setOpening(false); }
  };
  const [search] = useLibraryQuery();
  const load = useCallback(() => bridge.designSystems().then((answer) => setRows(answer.artifacts), (cause) => setError(cause.message)), []);
  useEffect(() => { void load(); }, [load]);
  usePageShown(() => void load());
  useEffect(() => onRefreshed(["files"], () => void load()), [load]);
  const shown = rows?.filter((row) => !search || row.name.toLowerCase().includes(search.toLowerCase())) ?? null;
  const opened = rows?.find((row) => row.id === open) ?? null;
  if (opened) return html`<div class="library-body"><div class="library-main"><div class="library-main-inner"><${DesignSystemDetail} key=${opened.id} system=${opened} onClose=${close} onSaved=${() => { void load(); }} /></div></div></div>`;
  return html`
    <div class="library-body">
      <div class="library-main">
        <div class="library-main-inner">
          <${SectionHead} title=${t(LIBRARY_LABELS["design-systems"])} subtitle=${t("Brand books, tokens and components your agents design with.")} />
          ${error ? html`<${StatePanel} kind="error" inline>${t(error)}</${StatePanel}>` : null}
          ${shown === null && !error ? html`<${SkeletonRows} rows=${3} label=${t("Loading design systems…")} />` : null}
          ${shown?.length === 0 ? html`<${StatePanel} icon="file" title=${search ? t("No matching design systems") : t("No design systems yet")}>${t("Ask an agent to make one from your code or brand files. Agents use it for slides, designs and pages.")}<//>` : null}
          ${shown?.length ? html`<ul class="library-card" aria-label=${t("Design systems")}>${shown.map((row) => html`
            <${ResourceItem} key=${row.id} class=${`library-row ${open === row.id ? "is-open" : ""}`} data-design-system=${row.id}>
              <button type="button" class="library-row-open" aria-label=${t("Open {name}", { name: row.name })} onClick=${(event) => { opener.current = event.currentTarget; setOpen(row.id); }}>
                <${Thumb} icon="lucide-library" />
                <span class="library-text"><strong>${row.name}</strong><span>${[row.shareUrl ? t("Public link") : t("Workspace"), day(row.updatedAt)].join(" · ")}</span><span>${t("Version {version} · {fileCount}", { version: row.version, fileCount: row.fileCount === 1 ? t("{count} file", { count: 1 }) : t("{count} files", { count: row.fileCount }) })}</span></span>
              </button>
              ${html`<span class="library-actions"><${RowMenu} disabled=${opening} label=${t("More actions for {name}", { name: row.name })} source=${{ platformArtifactId: row.id, name: row.name }} items=${[{ id: "full", label: t("Open full view"), run: () => openFullView(row.id) }]} /></span>`}
            </${ResourceItem}>`)}</ul>` : null}
        </div>
      </div>
    </div>
  `;
}

/** The results the person's agents published through the platform: the Documents list under Show › Published by agents.
 *  `search` narrows them by name and `visibility` to those with (`public`) or without (`only_me`) a public link. */
function PlatformArtifacts({ search = "", visibility = "all", reloadKey = 0 }) {
  const [rows, setRows] = useState(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let epoch = 0, live = true, generation = null, observed = false;
    const load = () => {
      const request = ++epoch;
      setRows(null); setFailed(false);
      bridge.platformArtifacts().then(answer => { if (live && request === epoch) setRows(answer.artifacts); }, () => { if (live && request === epoch) setFailed(true); });
    };
    void auth.state().then(value => { if (live && !observed) generation = value.generation; }, () => {});
    const offAuth = on("auth:changed", value => {
      observed = true;
      if (generation === null || generation !== value.generation) load();
      generation = value.generation;
    });
    const offWorkspace = onWorkspaceChanged(load);
    const offShared = onArtifactChange(load);
    load();
    return () => { live = false; epoch++; offAuth(); offWorkspace(); offShared(); };
  }, [reloadKey]);
  if (failed) return html`<${StatePanel} kind="error" inline>${t("Published results could not be loaded.")}</${StatePanel}>`;
  if (rows === null) return html`<${SkeletonRows} rows=${3} label=${t("Loading published results…")} />`;
  const needle = search.trim().toLowerCase();
  const shown = rows.filter((row) => row.kind !== "design_system" && (!needle || row.name.toLowerCase().includes(needle))
    && (visibility === "all" || (visibility === "public") === Boolean(row.shareUrl)));
  if (shown.length === 0) return html`<${StatePanel} icon="file" title=${t(needle || visibility !== "all" ? "No matching results" : "Nothing published yet")}>${t("Results your agents publish appear here.")}<//>`;
  return html`
    <ul class="library-card" aria-label=${t("Published by agents")}>
      ${shown.map((artifact) => html`<${PlatformRow} key=${artifact.id} artifact=${artifact}
        onConverted=${(next) => setRows((current) => current?.map((row) => (row.id === artifact.id ? next : row)) ?? null)} />`)}
    </ul>
  `;
}

/** One saved document: open it in the panel, open its chat, download it, delete it, or share it. */
function ArtifactRow({ artifact, openChat, save, remove, upgrade = null, label = null, kind: listed = null, title = artifact.name }) {
  const returnTo = useLibraryReturn();
  const shown = useShownDocument();
  const kind = t(kindLabel({ format: artifact.site ? "site" : "file", mediaType: artifact.mediaType, name: artifact.name }));
  const access = accessLabel(artifact);
  const meta = [label && label !== t(KIND_WORDS.saved) ? label : kind, artifact.owned === false ? t("View only") : "", access === t("Only me") ? "" : access, artifact.available ? day(artifact.updatedAt) : t("Still saving")].filter(Boolean).join(" · ");
  const detail = [meta, artifact.available ? formatBytes(artifact.sizeBytes) : "", accessLabel(artifact)].filter(Boolean).join(" · ");
  const isOpen = shown?.source.artifactId === artifact.id;
  return html`
    <${ResourceItem} class=${`library-row ${isOpen ? "is-open" : ""}`} data-artifact-row=${artifact.id} data-library-document=${listed ?? undefined}>
      <button type="button" class="library-row-open" onPointerEnter=${() => warmLibraryDocuments([artifact])} aria-label=${isOpen ? t("Close {name}", { name: artifact.name }) : t("Open {name}", { name: artifact.name })} aria-pressed=${isOpen} disabled=${!artifact.available}
        onClick=${(event) => openFromList(event, { artifactId: artifact.id, name: artifact.name, mediaType: artifact.mediaType, listedVersion: artifact.currentVersion }, artifact.name, artifact.threadId ? { id: artifact.threadId } : LIBRARY_CHAT, returnTo)}>
        <${Thumb} key=${`${artifact.id}:${artifact.currentVersion}`} icon=${artifact.site ? "globe" : "file"} mimeType=${artifact.site ? null : artifact.mediaType ?? null} load=${artifact.thumbnailSrc ? () => bridge.thumbnail({ artifactId: artifact.id, version: artifact.currentVersion }).then((answer) => answer.dataUrl) : null} />
        <span class="library-text"><${FileName} name=${title} /><span title=${detail}>${meta}</span></span>
      </button>
      <span class="library-actions">
        <${RowMenu} label=${t("More actions for {name}", { name: artifact.name })} source=${{ artifactId: artifact.id, workspace: artifact.workspace, name: artifact.name }} items=${[
          artifact.threadId && { id: "chat", label: t("Open chat"), run: () => openChat(artifact.threadId) },
          artifact.available && { id: "download", label: t("Download"), run: () => save(artifact) },
          upgrade && artifact.canUpgrade && { id: "upgrade", label: UPGRADE_MENU_LABEL, run: () => upgrade(artifact) },
          artifact.owned !== false && { id: "delete", label: t("Delete…"), run: () => remove(artifact) },
        ]} />
      </span>
    </${ResourceItem}>
  `;
}

/** One original file in the Drive: open it in the panel, discuss it, download it, delete it, or share it. */
function FileRow({ file, busy = false, disabled = false, save, remove, isCurrent = () => true, label = null, kind = null, exactTime = false }) {
  const returnTo = useLibraryReturn();
  const shownDocument = useShownDocument();
  const isOpen = shownDocument?.source.fileId === file.id;
  return html`
    <${ResourceItem} class=${`library-row ${isOpen ? "is-open" : ""}`} data-file-row=${file.id} data-library-document=${kind ?? undefined}>
      <button type="button" class="library-row-open" aria-label=${isOpen ? t("Close {filename}", { filename: file.filename }) : t("Open {filename}", { filename: file.filename })} aria-pressed=${isOpen}
        onClick=${(event) => { if (isCurrent()) openFromList(event, { fileId: file.id, name: file.filename, mediaType: file.mime_type ?? "", unavailable: !file.downloadable }, file.filename, LIBRARY_CHAT, returnTo); }}>
        <${Thumb} key=${file.id} icon="file" mimeType=${file.mime_type ?? ""} load=${file.downloadable && String(file.mime_type).startsWith("image/") && file.size_bytes <= THUMB_MAX ? () => loadImage({ fileId: file.id, name: file.filename }) : null} />
        <span class="library-text"><${FileName} name=${file.filename} /><span>${[label, formatBytes(file.size_bytes), exactTime ? new Date(file.created_at).toLocaleString(LOCALE, { dateStyle: "medium", timeStyle: "short" }) : day(file.created_at)].filter(Boolean).join(" · ")}</span></span>
      </button>
      <span class="library-actions">
        ${busy ? html`<${Spinner} />` : null}
        ${file.canonical?.origin === "execution" && typeof file.canonical.artifact_id === "string" && /^[A-Za-z0-9_-]{1,200}$/.test(file.canonical.artifact_id) && Number.isSafeInteger(file.canonical.version) && file.canonical.version > 0
          ? html`<${PlatformDiscussion} key=${file.canonical.artifact_id} artifact=${{ id: file.canonical.artifact_id, name: file.filename }} isCurrent=${isCurrent} />` : null}
        <${RowMenu} label=${t("More actions for {filename}", { filename: file.filename })} source=${{ fileId: file.id, name: file.filename }} disabled=${disabled} items=${[
          file.downloadable && { id: "download", label: t("Download"), run: () => isCurrent() && save(file) },
          { id: "delete", label: t("Delete file"), run: () => isCurrent() && remove(file) },
        ]} />
      </span>
    </${ResourceItem}>
  `;
}

/** Artifacts saved by the person and their agents: search, filters, upload and each one opened in place. */
export function ArtifactsSection({ openChat }) {
  const [rows, setRows] = useState(null);
  const [total, setTotal] = useState(0);
  const [next, setNext] = useState(null);
  const [workspaces, setWorkspaces] = useState([]);
  const [missingShared, setMissingShared] = useState(false);
  const [search, setSearch] = useLibraryQuery();
  const [visibility, setVisibility] = useState("all");
  const [scope, setScope] = useState("all");
  const [error, setError] = useState(null);
  const [note, setNote] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [platformReload, setPlatformReload] = useState(0);
  const [failedUploads, setFailedUploads] = useState([]);
  const asked = useRef(0);
  const published = scope === "published";
  const upgrades = useArtifactUpgrades();
  const [upgrading, setUpgrading] = useState(null);

  const load = useCallback((cursor = null) => {
    const turn = ++asked.current;
    setError(null);
    if (scope === "published") return Promise.resolve();
    return bridge.artifacts({ q: search, visibility, scope, cursor }).then((page) => {
      if (turn !== asked.current) return;
      setRows((current) => (cursor && current ? [...current, ...page.artifacts] : page.artifacts));
      if (!cursor) warmLibraryDocuments(page.artifacts);
      setTotal(page.total);
      setNext(page.nextCursor ?? null);
      setWorkspaces(page.workspaces ?? []);
      setMissingShared(page.workspacesUnavailable === true);
    }, (cause) => { if (turn === asked.current) setError(cause.message); });
  }, [search, visibility, scope]);

  useEffect(() => {
    const timer = setTimeout(() => { void load(); }, search ? 250 : 0);
    const unsubscribe = onArtifactChange(() => { void load(); });
    return () => { clearTimeout(timer); unsubscribe(); asked.current++; };
  }, [load]);
  usePageShown(() => void load());
  useEffect(() => onRefreshed(["files"], () => void load()), [load]);

  const scopedWorkspace = scope.startsWith("workspace:") ? workspaces.find((workspace) => `workspace:${workspace.key}` === scope) ?? null : null;
  const upload = async (paths, folders = false) => {
    if (uploading || (paths && paths.length === 0)) return;
    setError(null);
    setNote(null);
    setFailedUploads([]);
    const workspace = scopedWorkspace?.key ?? null;
    try {
      setUploading(true);
      const answer = routedUpload(await bridge.uploadFiles({ paths: paths ?? undefined, folders, route: true, workspace }));
      setFailedUploads(answer.failed.filter((failure) => failure.path));
      if (answer.failed.length) setError(answer.failed.map((failure) => failure.message).join(" "));
      setNote(uploadNote(answer, { folders, place: workspace && scopedWorkspace ? scopedWorkspace.name : t("Files") }));
      if (answer.saved.length) {
        setSearch("");
        setVisibility("all");
        await load();
      }
    } catch (cause) {
      setError(cause.message);
    } finally {
      setUploading(false);
    }
  };
  const importPublished = async () => {
    if (uploading) return;
    setError(null);
    setNote(null);
    try {
      setUploading(true);
      const answer = await bridge.platformImport({});
      if (answer.failed.length) setError(answer.failed.map((failure) => `${failure.name}: ${failure.message}`).join(" "));
      if (answer.imported.length) setPlatformReload((value) => value + 1);
    } catch (cause) {
      setError(cause.message);
    } finally {
      setUploading(false);
    }
  };
  const drop = useFileDrop((transfer) => {
    if (uploading) return;
    const paths = droppedPaths(transfer);
    if (paths.length) void upload(paths);
  });

  const save = (artifact) => reader.save({ source: { artifactId: artifact.id } }).then((answer) => setNote(answer.saved ? t("Saved {name}.", { name: artifact.name }) : null), (cause) => setError(cause.message));
  const remove = async (artifact) => {
    try {
      const answer = await reader.remove({ artifactId: artifact.id, name: artifact.name });
      if (!answer.deleted) return;
      closeDockDocument({ artifactId: artifact.id });
      await load();
    } catch (cause) {
      setError(cause.message);
    }
  };

  const canStartUpgrade = (artifact) => upgrades.enabled && !upgrades.open.some((file) => file.id === artifact.id);
  const row = (artifact) => html`<${ArtifactRow} key=${artifact.id} artifact=${artifact} openChat=${openChat} save=${save} remove=${remove} upgrade=${canStartUpgrade(artifact) ? setUpgrading : null} />`;

  const filtered = Boolean(search) || visibility !== "all" || scope !== "all";
  return html`
    <div class="library-body" data-artifacts-drop ...${drop.handlers}>
      ${drop.active && !uploading ? html`<div class="library-drop"><span><${Icon} name="upload" /> ${scopedWorkspace ? t("Drop files to share them with {workspace}", { workspace: scopedWorkspace.name }) : t("Drop files to save them here")}</span></div>` : null}
      <div class="library-main">
        <div class="library-main-inner">
          <${SectionHead} title=${t("Documents")} subtitle=${t("Edit supported documents and keep versions. Files over 15 MiB and folders are kept in Uploads.")}>
            ${published
              ? html`<button type="button" class="ui-button" data-variant="primary" data-size="sm" disabled=${uploading} onClick=${importPublished}><${Icon} name="upload" /> ${uploading ? t("Uploading…") : t("Upload")}</button>`
              : html`<${UploadButton} busy=${uploading} onUpload=${(folders) => upload(null, folders)}
              tooltip=${scopedWorkspace ? t("Share files with {workspace}, or drop them on this page", { workspace: scopedWorkspace.name }) : undefined} />`}
          <//>
          <div class="library-filters" hidden=${shown?.length === 0 && !filtered && !loading}>
            <${FilterMenu} scope=${scope} visibility=${visibility} onScope=${setScope} onVisibility=${setVisibility}
              shows=${[["all", "Everything"], ["mine", "Made by me"], ["published", "Published by agents"], ...workspaces.map((workspace) => [`workspace:${workspace.key}`, workspace.name])]} />
            ${rows && !published ? html`<span class="library-count">${t(total === 1 ? "{count} file" : "{count} files", { count: total })}</span>` : null}
          </div>
          <${ArtifactUpgradesNotice} open=${upgrades.open} onContinue=${setUpgrading} />
          ${missingShared ? html`<p class="quiet">${t("Files shared with your workspaces could not be loaded.")}</p>` : null}
          ${note ? html`<p class="quiet" role="status">${note}</p>` : null}
          ${error ? html`<${StatePanel} kind="error" inline action=${failedUploads.length ? html`<button type="button" class="ui-button" data-variant="secondary" data-size="sm" data-retry-uploads disabled=${uploading} onClick=${() => upload(failedUploads.map((failure) => failure.path))}>${failedUploads.length === 1 ? t("Try again") : t("Try again")}</button>` : html`<button type="button" class="ui-button" data-variant="secondary" data-size="sm" onClick=${() => load()}>${t("Try again")}</button>`}>${error}</${StatePanel}>` : null}
          ${published ? html`<${PlatformArtifacts} search=${search} visibility=${visibility} reloadKey=${platformReload} />` : html`
            ${rows === null && !error ? html`<${SkeletonRows} rows=${4} label=${t("Loading files…")} />` : null}
            ${rows?.length === 0 ? html`<${StatePanel} icon="file" title=${t(filtered ? "No matching files" : "No saved files yet")}>${t("Files saved by you or your agents appear here.")}<//>` : null}
            ${rows?.length ? html`<ul class="library-card" aria-label=${t("Documents")}>${rows.map(row)}</ul>` : null}
            ${next ? html`<button type="button" class="ui-button library-more" data-variant="secondary" data-size="sm" onClick=${() => load(next)}>${t("Load more")}</button>` : null}
          `}
        </div>
      </div>
      ${upgrading ? html`<${ArtifactUpgradeDialog} key=${upgrading.id} artifact=${upgrading} onClose=${() => { setUpgrading(null); upgrades.refresh(); void load(); }} />` : null}
    </div>
  `;
}

/** The Show and Visibility filters of a Files list, in one Filters menu. `shows` are the Show values as `[value, label]`. */
export function FilterMenu({ scope, visibility, onScope, onVisibility, shows }) {
  const active = Number(scope !== "all") + Number(visibility !== "all");
  return html`<${Button} variant="ghost" size="sm" aria-haspopup="menu" data-library-filters onClick=${(event) => showMenu({
    anchor: event.currentTarget.getBoundingClientRect(), label: t("File filters"), rows: [
      { label: t("Show"), detail: shows.find(([value]) => value === scope)?.[1], submenu: shows.map(([value, label]) => ({ label, checked: scope === value, action: () => onScope(value) })) },
      { label: t("Visibility"), detail: t(VISIBILITY.find(([value]) => value === visibility)?.[1] ?? ""), submenu: VISIBILITY.map(([value, label]) => ({ label: t(label), checked: visibility === value, action: () => onVisibility(value) })) },
      ...(active ? [{ separator: true }, { label: t("Clear filters"), action: () => { onScope("all"); onVisibility("all"); } }] : []),
    ],
  })}><${Icon} name="lucide-list-filter" size=${14} />${active ? `${t("Filters")} (${active})` : t("Filters")}</${Button}>`;
}

/** One Upload's answer with every list present: a shell that predates routing answers with `queued` only, having queued it all to the Drive. */
export function routedUpload(answer) {
  return { queued: answer?.queued ?? 0, saved: answer?.saved ?? [], failed: answer?.failed ?? [], kept: answer?.kept ?? [] };
}

/** What one Upload did, in a line: what was saved where, what is over 15 MiB and kept in Uploads, and a folder's files queued there. */
export function uploadNote(answer, { folders = false, place }) {
  const lines = [];
  if (answer.saved?.length) lines.push(t("Saved {name} to {place}.", { name: answer.saved.length === 1 ? answer.saved[0].name : t("{count} files", { count: answer.saved.length }), place }));
  if (answer.kept?.length) lines.push(answer.kept.length === 1
    ? t("{name} is over 15 MiB, so it is kept in Uploads.", { name: answer.kept[0] })
    : t("{count} files are over 15 MiB, so they are kept in Uploads.", { count: answer.kept.length }));
  if (folders && answer.queued) lines.push(t("{count} files from the folder are uploading to Uploads.", { count: answer.queued }));
  return lines.join(" ") || null;
}

/** The paths on disk of files and folders dropped on the page. */
function droppedPaths(transfer) {
  const items = [...(transfer?.items ?? [])].filter((item) => item.kind === "file");
  const files = items.length ? items.map((item) => item.getAsFile()).filter(Boolean) : [...(transfer?.files ?? [])];
  return files.map((file) => pathOf(file)).filter(Boolean);
}

const UPLOAD_STATUS = {
  queued: (item) => `Waiting · ${formatBytes(item.size)}`,
  sending: (item) => `${uploadPercent(item)}% · ${formatBytes(item.sent)} of ${formatBytes(item.size)}`,
  reconnecting: (item) => `Connection lost, reconnecting · ${formatBytes(item.sent)} of ${formatBytes(item.size)}`,
  finishing: () => "Saving to the Drive…",
  failed: (item) => item.error ?? "The upload stopped.",
};

function uploadPercent(item) {
  return item.size ? Math.floor((item.sent / item.size) * 100) : 0;
}

const SHOWN_WAITING = 20;

/** Files, bytes and progress across every upload in the queue. */
export function uploadTotals(uploads) {
  const total = uploads.reduce((sum, item) => sum + item.size, 0);
  const sent = uploads.reduce((sum, item) => sum + (item.sent ?? 0), 0);
  return { files: uploads.length, failed: uploads.filter((item) => item.phase === "failed").length, total, sent, percent: total ? Math.floor((sent / total) * 100) : 0 };
}

/** The Drive's storage line: what is used, the limit, and the per-file limit, plainly. */
export function usageLine(usage) {
  const files = `${usage.file_count.toLocaleString()} ${usage.file_count === 1 ? "file" : "files"}`;
  const room = usage.storage_limit_bytes === null
    ? "No storage limit"
    : `${formatBytes(Math.max(0, usage.storage_limit_bytes - usage.size_bytes))} left of ${formatBytes(usage.storage_limit_bytes)}`;
  return `${files} · ${formatBytes(usage.size_bytes)} used · ${room} · ${perFileLimitLabel(usage.max_file_bytes, t)}`;
}

/** The Drive's uploads: a line for the whole queue, a row with progress for
 *  each running or stopped file and the first few waiting, above the file list. */
function DriveUploads({ uploads, onSelectAgain, onRefreshUploads }) {
  const [error, setError] = useState(null);
  useEffect(() => { setError(null); }, [uploads]);
  const renewAccess = () => openPage("settings", { section: "automation" });
  const accountSettings = () => openPage("settings", { section: "you" });
  const run = async (work, hostRetry = false) => {
    setError(null);
    try { await work(); }
    catch (cause) {
      setError({ message: cause.message ?? String(cause), needsAuthorization: hostRetry && cause.code === "required_action" });
      if (cause.code === "required_action" || cause.code === "required_owner") await onRefreshUploads?.();
    }
  };
  const needsOwnerAction = (item) => item.needsOwner === true && item.requiredAction !== "retry";
  const selectAgain = (item) => run(async () => {
    await bridge.cancelUpload({ key: item.key });
    await onSelectAgain();
  });
  if (!uploads.length) return null;
  const totals = uploadTotals(uploads);
  const needsAuthorization = uploads.some((item) => item.needsAuthorization === true) || error?.needsAuthorization === true;
  const ownerBlocked = uploads.some(needsOwnerAction);
  const blocked = needsAuthorization || ownerBlocked;
  const waiting = uploads.filter((item) => item.phase === "queued");
  const shown = [...uploads.filter((item) => item.phase !== "queued"), ...waiting.slice(0, SHOWN_WAITING)];
  const hidden = waiting.length - Math.min(waiting.length, SHOWN_WAITING);
  return html`
    <ul class="library-card drive-uploads" aria-label=${t("Uploads")}>
      ${uploads.length > 1 ? html`
        <li class="library-row drive-uploads-summary" data-drive-upload-summary>
          <span class="library-text">
            <strong role="status">${t("Uploading {value} files · {value2} of {value3}", { value: totals.files.toLocaleString(), value2: formatBytes(totals.sent), value3: formatBytes(totals.total) })}${totals.failed ? html`<span class="is-error"> ${t("· {value} stopped", { value: totals.failed.toLocaleString() })}</span>` : null}</strong>
            <${Progress} label=${t("All uploads progress")} value=${totals.percent} />
          </span>
          <span class="library-actions">
            ${needsAuthorization ? html`<button type="button" class="ui-button" data-variant="secondary" data-size="sm" onClick=${renewAccess}>${t("Renew access")}</button>`
              : !blocked && totals.failed ? html`<button type="button" class="ui-button" data-variant="secondary" data-size="sm" onClick=${() => run(() => bridge.retryUploads(), uploads.filter((item) => item.phase === "failed").every((item) => item.authorizationRequired === true))}>${t("Try again")}</button>` : null}
            <button type="button" class="ui-button" data-variant="secondary" data-size="sm" onClick=${() => run(() => bridge.cancelUploads())}>${t("Cancel All")}</button>
          </span>
        </li>
      ` : null}
      ${blocked && uploads.length > 1 ? html`<li class="library-row quiet" role="status">${t(ownerBlocked ? "Some uploads need the original account or a new file selection. Use the actions beside each file; retry other files individually." : "Some uploads need renewed access. Retry other files individually.")}</li>` : null}
      ${error ? html`<li class="library-row"><${StatePanel} kind="error" inline action=${error.needsAuthorization ? html`<button type="button" class="ui-button" data-variant="secondary" data-size="sm" onClick=${renewAccess}>${t("Renew access")}</button>` : null}>${t(error.message)}</${StatePanel}></li>` : null}
      ${shown.map((item) => html`
        <${ResourceItem} key=${item.key} class="library-row" data-drive-upload=${item.phase}>
          <span class="library-row-open">
            <span class="library-thumb"><${Icon} name="upload" /></span>
            <span class="library-text">
              <strong>${item.name}</strong>
              <${Progress} label=${t("{name} upload progress", { name: item.name })} value=${uploadPercent(item)} data-phase=${item.phase} />
              <span role=${item.phase === "failed" ? "alert" : undefined} class=${item.phase === "failed" ? "is-error" : ""}>${item.needsAuthorization === true ? t("Renew access in Settings, then resume this upload from the agent that started it.") : needsOwnerAction(item) ? t(item.requiredAction === "select_file" ? "This upload has no saved account. Cancel it and select the file again to upload to your current workspace." : "Switch back to the account and workspace that started this upload, then retry. Your workspace selector is in the sidebar.") : UPLOAD_STATUS[item.phase](item)}</span>
            </span>
          </span>
          <span class="library-actions">
            ${item.needsAuthorization === true ? html`<button type="button" class="ui-button" data-variant="secondary" data-size="sm" onClick=${renewAccess}>${t("Renew access")}</button>`
              : needsOwnerAction(item) ? item.requiredAction === "select_file"
                ? html`<button type="button" class="ui-button" data-variant="secondary" data-size="sm" onClick=${() => selectAgain(item)}>${t("Cancel and select again")}</button>`
                : html`<button type="button" class="ui-button" data-variant="secondary" data-size="sm" onClick=${accountSettings}>${t("Account settings")}</button>`
              : item.phase === "failed" ? html`<button type="button" class="ui-button" data-variant="ghost" data-size="icon-sm" aria-label=${t("Try {name} again", { name: item.name })} data-tooltip=${t("Try again")} onClick=${() => run(() => bridge.retryUpload({ key: item.key }), item.authorizationRequired === true)}><${Icon} name="lucide-refresh-cw" /></button>` : null}
            <button type="button" class="ui-button" data-variant="ghost" data-size="icon-sm" aria-label=${t("Cancel {name}", { name: item.name })} data-tooltip=${t("Cancel")} onClick=${() => run(() => bridge.cancelUpload({ key: item.key }))}><${Icon} name="lucide-x" /></button>
          </span>
        </${ResourceItem}>
      `)}
      ${hidden > 0 ? html`<li class="library-row quiet" data-drive-upload-waiting>${t("{value} more waiting", { value: hidden.toLocaleString() })}</li>` : null}
    </ul>
  `;
}

function FilesSection() {
  const [files, setFiles] = useState(null);
  const [next, setNext] = useState(null);
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const [note, setNote] = useState(null);
  const [search] = useLibraryQuery();
  const [uploads, setUploads] = useState([]);
  const [usage, setUsage] = useState(null);

  const lifetime = useRef({ active: true, scope: 0, request: 0, usageRequest: 0, uploadsRequest: 0 });
  const capture = () => {
    const epoch = lifetime.current.scope, workspace = currentWorkspace();
    return () => lifetime.current.active && lifetime.current.scope === epoch && currentWorkspace() === workspace;
  };
  const refreshUsage = useCallback(() => {
    const current = capture(), request = ++lifetime.current.usageRequest;
    return bridge.filesUsage().then(value => { if (current() && lifetime.current.usageRequest === request) setUsage(value); }, () => {});
  }, []);
  const load = useCallback((page = null) => {
    const current = capture(), request = ++lifetime.current.request;
    const latest = () => current() && lifetime.current.request === request;
    void refreshUsage();
    return bridge.files({ page }).then((body) => {
      if (!latest()) return;
      const visible = body.data.filter((file) => !isSystemFile(file.filename, file.expires_at));
      setFiles((rows) => (page && rows ? [...rows, ...visible] : visible));
      setNext(body.next_page ?? null);
      setError(null);
      // A page of system files says nothing about what comes after it.
      if (!visible.length && body.next_page) return load(body.next_page);
    }, (cause) => { if (latest()) setError(cause.message); });
  }, [refreshUsage]);
  const refreshUploads = useCallback(() => {
    const current = capture(), request = ++lifetime.current.uploadsRequest;
    return bridge.driveUploads().then(value => { if (current() && lifetime.current.uploadsRequest === request) setUploads(value); }, () => {});
  }, []);
  usePageShown(() => void load());
  useEffect(() => onRefreshed(["files"], () => void load()), [load]);
  useEffect(() => {
    lifetime.current.active = true;
    let generation = null, observed = false, refresh = null;
    const boundary = () => {
      lifetime.current.scope++; lifetime.current.request++;
      if (refresh) { clearTimeout(refresh); refresh = null; }
      setFiles(null); setNext(null); setUsage(null); setUploads([]); setError(null); setNote(null); setBusy(null);
      void load(); void refreshUploads();
    };
    void auth.state().then(value => { if (lifetime.current.active && !observed) generation = value.generation; }, () => {});
    const offAuth = on("auth:changed", value => {
      observed = true;
      if (generation === null || generation !== value.generation) boundary();
      generation = value.generation;
    });
    const offWorkspace = onWorkspaceChanged(boundary);
    const offUploads = on("drive:uploads", () => void refreshUploads());
    const offUploaded = on("drive:uploaded", () => {
      if (refresh) return;
      refresh = setTimeout(() => { refresh = null; void load(); }, 1500);
    });
    void load(); void refreshUploads();
    return () => {
      lifetime.current.active = false; lifetime.current.scope++; lifetime.current.request++;
      offAuth(); offWorkspace(); offUploads(); offUploaded(); if (refresh) clearTimeout(refresh);
    };
  }, [load, refreshUploads]);

  const upload = async (paths, folders = false) => {
    const current = capture();
    setError(null);
    setNote(null);
    try {
      await bridge.uploadFiles({ paths: paths ?? undefined, folders });
    } catch (cause) {
      if (current()) setError(cause.message);
    }
  };
  const drop = useFileDrop((transfer) => {
    const paths = droppedPaths(transfer);
    if (paths.length) void upload(paths);
  });

  const remove = async (file) => {
    const current = capture();
    setBusy(file.id);
    setError(null);
    try {
      await bridge.deleteFile({ id: file.id });
      if (!current()) return;
      setFiles((current) => current?.filter((entry) => entry.id !== file.id) ?? null);
      closeDockDocument({ fileId: file.id });
      void refreshUsage();
    } catch (cause) {
      if (current()) setError(cause.message);
    } finally {
      if (current()) setBusy(null);
    }
  };
  const save = (file) => {
    const current = capture();
    return bridge.downloadFile({ id: file.id, name: file.filename }).then((answer) => { if (current()) setNote(answer.saved ? t("Saved {filename}.", { filename: file.filename }) : null); }, (cause) => { if (current()) setError(cause.message); });
  };

  const currentRows = capture();
  const needle = search.trim().toLowerCase();
  const shown = files?.filter((file) => !needle || file.filename.toLowerCase().includes(needle)) ?? null;
  return html`
    <div class="library-body" ...${drop.handlers}>
      ${drop.active ? html`<div class="library-drop"><span><${Icon} name="upload" /> ${t("Drop files to upload")}</span></div>` : null}
      <div class="library-main">
        <div class="library-main-inner">
          <${SectionHead} title=${t("Uploads")} subtitle=${t("Original files for your current workspace. View or download.")}>
            <${UploadButton} onUpload=${(folders) => upload(null, folders)} />
          <//>
          ${note ? html`<p class="quiet" role="status">${note}</p>` : null}
          ${error ? html`<${StatePanel} kind="error" inline>${error}</${StatePanel}>` : null}
          ${usage && typeof usage.file_count === "number" ? html`<p class="quiet" data-drive-usage>${usageLine(usage)}</p><p class="quiet" data-storage-price>${t(STORAGE_PRICE_COPY.price)}</p>` : null}
          <${DriveUploads} uploads=${uploads} onSelectAgain=${() => upload(null)} onRefreshUploads=${refreshUploads} />
          ${files === null && !error ? html`<${SkeletonRows} rows=${4} label=${t("Loading files…")} />` : null}
          ${files === null && error ? html`<button type="button" class="ui-button library-more" data-variant="secondary" data-size="sm" onClick=${() => { setError(null); void load(); }}>${t("Try again")}</button>` : null}
          ${files?.length === 0 ? html`<${StatePanel} icon="file" title=${t("No files yet")}>${t("Drop files or folders here. Files attached in a chat appear here too.")}<//>` : null}
          ${files?.length && shown.length === 0 ? html`<p class="quiet">${t("No matching files")}</p>` : null}
          ${shown?.length ? html`
            <ul class="library-card" aria-label=${t("Files")}>
              ${shown.map((file) => html`<${FileRow} key=${file.id} file=${file} busy=${busy === file.id} disabled=${busy !== null} save=${save} remove=${remove} isCurrent=${currentRows} />`)}
            </ul>
          ` : null}
          ${next ? html`<button type="button" class="ui-button library-more" data-variant="secondary" data-size="sm" onClick=${() => load(next)}>${t("Load more files")}</button>` : null}
        </div>
      </div>
    </div>
  `;
}

const MEETING_NOTE_NAME = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}(?:-\d{3})?Z-.*\.md$/i;

/** Every saved file, meeting note, upload, design system and published result as one list, newest first, as the web's Files list reads them. A meeting note goes by its title: the one this Mac's `notes` hold, else the app and time its file name says. */
export function filesDocuments({ artifacts = [], files = [], designs = [], published = [], notes = [] }) {
  const at = (value) => Date.parse(value ?? "") || 0;
  const titles = new Map(notes.map((note) => [note.name, note.title]));
  return [
    ...artifacts.map((row) => {
      const meeting = MEETING_NOTE_NAME.test(row.name);
      return { kind: meeting ? "meeting" : "saved", id: row.id, name: meeting ? titles.get(row.name) ?? meetingNoteName(row.name) : row.name, updatedAt: row.updatedAt, owned: row.owned !== false, visibility: row.visibility === "public" ? "public" : "private", row };
    }),
    ...files.map((row) => ({ kind: "upload", id: row.id, name: row.filename, updatedAt: row.created_at, owned: true, visibility: "private", row })),
    ...designs.map((row) => ({ kind: "design", id: row.id, name: row.name, updatedAt: row.updatedAt, owned: true, visibility: row.shareUrl ? "public" : "private", row })),
    ...published.filter((row) => row.kind !== "design_system").map((row) => ({ kind: "published", id: row.id, name: row.name, updatedAt: row.updatedAt, owned: true, visibility: row.shareUrl ? "public" : "private", row })),
  ].sort((a, b) => at(b.updatedAt) - at(a.updatedAt) || a.name.localeCompare(b.name));
}

/** Whether a Files document passes the Show (Everything, Made by me, Published by agents) and Visibility filters. */
export function matchesFilters(document, { scope, visibility }) {
  if (scope === "mine" && (!document.owned || document.kind === "published")) return false;
  if (scope === "published" && document.kind !== "published") return false;
  if (visibility === "public" && document.visibility !== "public") return false;
  if (visibility === "only_me" && document.visibility !== "private") return false;
  return true;
}

/** Where a Files row came from, in the web's words. */
const KIND_WORDS = { saved: displayEntry("file.document").label, meeting: displayEntry("file.meeting").label, upload: displayEntry("file.upload").label };

/** The person's own uploads: the system's files can fill many pages before the first of theirs. */
async function personFiles() {
  const rows = [];
  let page = null;
  for (let read = 0; read < 12 && rows.length < 100; read += 1) {
    const body = await bridge.files({ page });
    rows.push(...body.data.filter((file) => !isSystemFile(file.filename, file.expires_at)));
    page = body.next_page ?? null;
    if (!page) break;
  }
  return rows;
}

/** Files' Type All: everything in one list with the Show and Visibility filters and one Upload; each row keeps its own Type's actions. */
function AllFilesSection({ openChat, chooseType }) {
  const upgrades = useArtifactUpgrades();
  const [upgrading, setUpgrading] = useState(null);
  const [lists, setLists] = useState(null);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [search] = useLibraryQuery();
  const [scope, setScope] = useState("all");
  const [visibility, setVisibility] = useState("all");
  const [error, setError] = useState(null);
  const [note, setNote] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(null);
  const asked = useRef(0);
  const load = useCallback(() => {
    const turn = ++asked.current;
    setLoading(true);
    setFailed(false);
    const fail = () => { if (turn === asked.current) setFailed(true); return null; };
    const read = (key, work) => work.then((value) => {
      if (!Array.isArray(value)) return fail();
      if (turn === asked.current) setLists((current) => turn !== asked.current || (current && unchanged(current[key], value) === current[key])
        ? current
        : { artifacts: [], files: [], designs: [], published: [], notes: [], ...current, [key]: value });
      return value;
    }, fail);
    return Promise.all([
      read("artifacts", bridge.artifacts({ q: "", visibility: "all", scope: "all" }).then((page) => { warmLibraryDocuments(page.artifacts); return page.artifacts; })),
      read("files", personFiles()),
      read("designs", bridge.designSystems().then((answer) => answer.artifacts)),
      read("published", bridge.platformArtifacts().then((answer) => answer.artifacts)),
      read("notes", meetingNotes.list().catch(() => [])),
    ]).then((sources) => {
      if (turn !== asked.current) return;
      setFailed(sources.some((list) => list === null));
      setLoading(false);
    });
  }, []);
  useEffect(() => {
    let refresh = null;
    void load();
    const offArtifacts = onArtifactChange(() => { void load(); });
    const offUploaded = on("drive:uploaded", () => {
      if (refresh) return;
      refresh = setTimeout(() => { refresh = null; void load(); }, 1500);
    });
    return () => { asked.current++; offArtifacts(); offUploaded(); if (refresh) clearTimeout(refresh); };
  }, [load]);
  usePageShown(() => void load());
  useEffect(() => onRefreshed(["files"], () => void load()), [load]);

  const importPublished = async () => {
    if (uploading) return;
    setError(null);
    setNote(null);
    try {
      setUploading(true);
      const answer = await bridge.platformImport({});
      if (answer.failed.length) setError(answer.failed.map((failure) => `${failure.name}: ${failure.message}`).join(" "));
      if (answer.imported.length) await load();
    } catch (cause) {
      setError(cause.message);
    } finally {
      setUploading(false);
    }
  };
  const upload = async (paths, folders = false) => {
    if (uploading || (paths && paths.length === 0)) return;
    setError(null);
    setNote(null);
    try {
      setUploading(true);
      const answer = routedUpload(await bridge.uploadFiles({ paths: paths ?? undefined, folders, route: true, workspace: null }));
      if (answer.failed.length) setError(answer.failed.map((failure) => failure.message).join(" "));
      if (answer.kept.length || answer.queued) setNote(uploadNote({ ...answer, saved: [] }, { folders, place: t("Files") }));
      if (answer.saved.length) notify(t("Saved {name}.", { name: answer.saved.length === 1 ? answer.saved[0].name : t("{count} files", { count: answer.saved.length }) }));
      if (answer.saved.length) await load();
    } catch (cause) {
      setError(cause.message);
    } finally {
      setUploading(false);
    }
  };
  const drop = useFileDrop((transfer) => {
    if (uploading) return;
    const paths = droppedPaths(transfer);
    if (paths.length) void upload(paths);
  });

  const saveArtifact = (artifact) => reader.save({ source: { artifactId: artifact.id } }).then((answer) => { if (answer.saved) notify(t("Saved {name}.", { name: artifact.name })); }, (cause) => setError(cause.message));
  const removeArtifact = async (artifact) => {
    try {
      const answer = await reader.remove({ artifactId: artifact.id, name: artifact.name });
      if (!answer.deleted) return;
      closeDockDocument({ artifactId: artifact.id });
      await load();
    } catch (cause) { setError(cause.message); }
  };
  const saveFile = (file) => bridge.downloadFile({ id: file.id, name: file.filename }).then((answer) => { if (answer.saved) notify(t("Saved {filename}.", { filename: file.filename })); }, (cause) => setError(cause.message));
  const removeFile = async (file) => {
    setBusy(file.id);
    setError(null);
    try {
      await bridge.deleteFile({ id: file.id });
      closeDockDocument({ fileId: file.id });
      await load();
    } catch (cause) { setError(cause.message); }
    finally { setBusy(null); }
  };

  const needle = search.trim().toLowerCase();
  const repeated = new Set((lists?.files ?? []).map((file) => file.filename).filter((name, index, names) => names.indexOf(name) !== index));
  const all = lists ? filesDocuments(lists).filter((document) => !isSystemFile(document.name, document.row?.expires_at)) : null;
  const shown = all?.filter((document) => matchesFilters(document, { scope, visibility }) && (!needle || document.name.toLowerCase().includes(needle))) ?? null;
  const filtered = Boolean(needle) || scope !== "all" || visibility !== "all";
  const row = (document) => {
    const label = t(KIND_WORDS[document.kind] ?? "");
    if (document.kind === "saved" || document.kind === "meeting") return html`<${ArtifactRow} key=${`${document.kind}:${document.id}`} kind=${document.kind} label=${label} title=${document.name} artifact=${document.row} upgrade=${upgrades.enabled && !upgrades.open.some((file) => file.id === document.id) ? setUpgrading : null} openChat=${openChat} save=${saveArtifact} remove=${removeArtifact} />`;
    if (document.kind === "upload") return html`<${FileRow} key=${`upload:${document.id}`} kind="upload" label=${label} file=${document.row} exactTime=${repeated.has(document.name)} busy=${busy === document.id} disabled=${busy !== null} save=${saveFile} remove=${removeFile} />`;
    if (document.kind === "published") return html`<${PlatformRow} key=${`published:${document.id}`} artifact=${document.row} />`;
    return html`
      <${ResourceItem} key=${`design:${document.id}`} class="library-row" data-design-system=${document.id} data-library-document="design">
        <button type="button" class="library-row-open" aria-label=${t("Open {name}", { name: document.name })} onClick=${() => chooseType("design-systems", { open: document.id })}>
          <${Thumb} icon="lucide-library" />
          <span class="library-text"><strong>${document.name}</strong><span>${[document.row.shareUrl ? "Public link" : "", day(document.updatedAt)].filter(Boolean).join(" · ")}</span></span>
        </button>
        <span class="library-actions"><${RowMenu} label=${t("More actions for {name}", { name: document.name })} source=${{ platformArtifactId: document.id, name: document.name }} items=${[{ id: "full", label: t("Open full view"), run: () => bridge.designSystemOpen({ id: document.id }).catch(() => setError(t("Couldn't open the browser. Try again."))) }]} /></span>
      </${ResourceItem}>`;
  };

  return html`
    <div class="library-body" data-all-files aria-busy=${loading} ...${drop.handlers}>
      ${drop.active && !uploading ? html`<div class="library-drop"><span><${Icon} name="upload" /> ${t("Drop files to save them here")}</span></div>` : null}
      <div class="library-main">
        <div class="library-main-inner">
          <${SectionHead} title=${t("Files")}>
            ${LIBRARY_SECTIONS.some(({ key }) => key === "todos") ? html`<button type="button" class="ui-button" data-variant="ghost" data-size="sm" data-document-tasks onClick=${() => chooseType("todos")}>${t(LIBRARY_LABELS.todos)}</button>` : null}
            ${scope === "published"
              ? html`<button type="button" class="ui-button" data-variant="primary" data-size="sm" disabled=${uploading} onClick=${importPublished}><${Icon} name="upload" /> ${uploading ? t("Uploading…") : t("Upload")}</button>`
              : html`<${UploadButton} busy=${uploading} onUpload=${(folders) => upload(null, folders)} />`}
          <//>
          <div class="library-filters" hidden=${shown?.length === 0 && !filtered && !loading}>
            <${FilterMenu} scope=${scope} visibility=${visibility} onScope=${setScope} onVisibility=${setVisibility}
              shows=${[["all", "Everything"], ["mine", "Made by me"], ["published", "Published by agents"]]} />
          </div>
          <${ArtifactUpgradesNotice} open=${upgrades.open} onContinue=${setUpgrading} />
          ${note ? html`<p class="quiet" role="status">${note}</p>` : null}
          ${error ? html`<${StatePanel} kind="error" inline>${error}</${StatePanel}>` : null}
          ${failed ? html`<${StatePanel} kind="error" inline action=${html`<button type="button" class="ui-button" data-variant="secondary" data-size="sm" onClick=${() => load()}>${t("Try again")}</button>`}>${t("Files could not be loaded.")}</${StatePanel}>` : null}
          ${loading && !shown?.length ? html`<${SkeletonRows} rows=${4} label=${t("Loading files…")} />` : null}
          ${shown?.length === 0 && !loading && !failed ? html`<${StatePanel} icon="file" title=${t(filtered ? "No matching files" : "Nothing in Files yet")}>${filtered ? null : t("Results your agents save and files you upload show up here.")}</${StatePanel}>` : null}
          ${shown?.length ? html`<ul class="library-card" aria-label=${t("All files")}>${shown.map(row)}</ul>` : null}
        </div>
      </div>
      ${upgrading ? html`<${ArtifactUpgradeDialog} key=${upgrading.id} artifact=${upgrading} onClose=${() => { setUpgrading(null); upgrades.refresh(); void load(); }} />` : null}
    </div>
  `;
}

function LibraryPage({ payload, openChat }) {
  const [workspace, setWorkspace] = useState(currentWorkspace);
  useEffect(() => {
    const asked = payload?.section ?? payload?.tab;
    if (asked === "agents") openPage("market", payload);
    if (asked === "skills") openPage("plugins", { tab: "skills", bring: payload?.bring === true });
    if (asked === "memory") openPage("settings", { section: "memory" });
  }, [payload]);
  useEffect(() => onWorkspaceChanged(setWorkspace), []);
  const cloudOff = useMacOnlyMode();
  const known = (id) => id === "all" || (id !== "agents" && id !== "skills" && LIBRARY_SECTIONS.some((entry) => entry.key === id));
  const asked = payload?.section ?? payload?.tab;
  const wanted = asked === "outputs" ? "artifacts" : asked;
  const [section, setSection] = useState(() => (known(wanted) ? wanted : null));
  const sectionRequest = useRef(0);
  useEffect(() => () => { sectionRequest.current++; }, []);
  const chooseSection = async (next) => {
    const request = ++sectionRequest.current;
    if (!await hideDockPanel(() => request === sectionRequest.current) || request !== sectionRequest.current) return false;
    setSection(next);
    return true;
  };
  useEffect(() => {
    if (known(wanted)) {
      if (payload?.file) setSection(wanted);
      else void chooseSection(wanted).then((chosen) => {
        if (chosen && payload?.resetQuery === true) setQueries((current) => ({ ...current, [wanted]: "" }));
      });
      return () => { sectionRequest.current++; };
    }
    if (cloudOff === null) return undefined;
    if (cloudOff) { setSection((current) => current ?? "meetings"); return undefined; }
    // The first section, picked while Files may not even be on screen: nothing of Files is open to close, and the
    // panel a chat has open is not Files' to hide.
    if (section === null) { setSection("all"); return undefined; }
    void chooseSection("all").then((chosen) => {
      if (!chosen) setSection((current) => current ?? "all");
    });
  }, [wanted, cloudOff, payload]);
  const [opening, setOpening] = useState(null);
  const chooseType = (id, { open = null } = {}) => { setOpening(open); return chooseSection(id); };
  const type = isFileType(section) ? { value: section, types: TYPES, choose: chooseType } : null;
  const [queries, setQueries] = useState({});
  const query = [queries[section] ?? "", (value) => setQueries((current) => ({ ...current, [section]: value }))];
  const searching = Boolean(query[0].trim() && LIBRARY_SEARCH_SCOPES[section]);
  const cloud = (feature, content) => html`<${CloudGate} feature=${feature}>${content}</${CloudGate}>`;
  const icons = { all: "lucide-folder", artifacts: "lucide-file-text", files: "lucide-upload", meetings: "lucide-mic", "design-systems": "lucide-layers" };
  const groups = [{ items: TYPES.map(({ id, label }) => ({ id, title: label, icon: icons[id] })) }];
  return html`
    <div class="library has-sections" data-library-section=${section}>
      <${SettingsNav} title=${t("Files")} groups=${groups} section=${section} onSection=${chooseType} />
      <div class="library-pane">
        <div class="library-topbar">${section ? html`<${SearchBox} value=${query[0]} onChange=${query[1]} label=${t("Search {section}", { section: t(librarySectionLabel(section, LIBRARY_LABELS)) })} />` : null}</div>
        <div class="library-pane" key=${workspace}><${LibraryType.Provider} value=${type}>
          ${searching ? cloud(section, html`<${LibrarySearchResults} key=${section} section=${section} query=${query[0]} />`) : null}
          <div class=${searching ? "library-browse is-hidden" : "library-browse"}><${LibraryQuery.Provider} value=${searching ? ["", query[1]] : query}>
            ${section === null ? html`<${SkeletonRows} class="library-landing" rows=${4} label=${t("Loading…")} />`
              : section === "all" ? cloud("files", html`<${AllFilesSection} openChat=${openChat} chooseType=${chooseType} />`)
              : section === "artifacts" ? cloud("artifacts", html`<${ArtifactsSection} openChat=${openChat} />`)
              : section === "meetings" ? html`<${MeetingNotesSection} file=${payload?.file} opened=${payload} />`
              : section === "design-systems" ? cloud("design systems", html`<${DesignSystemsSection} key=${opening ?? ""} initialOpen=${opening} />`)
              : section === "files" ? cloud("files", html`<${FilesSection} />`)
              : section === "todos" ? cloud("to-dos", html`<${TodosSection} key=${payload?.source ?? ""} source=${payload?.source ?? ""} onBack=${() => chooseType("all")} />`)
              : null}
          </${LibraryQuery.Provider}></div></${LibraryType.Provider}>
        </div>
      </div>
    </div>
  `;
}

registerPage({ id: "library", title: t("Files"), icon: "lucide-folder", order: 40, keep: true, render: (context) => html`<${LibraryPage} ...${context} />` });

import { html, useEffect, useRef, useState } from "htm/preact/standalone";
import { app, artifacts as bridge, auth, library, on } from "./bridge.mjs";
import { publishedResultSeed } from "./library-share-model.mjs";
import { initialArtifactRead } from "./document-sources.mjs";
import { currentWorkspace, onWorkspaceChanged } from "./thread-actions.mjs";
import { ExpandPanelButton, registerDocumentRenderer } from "./dock.mjs";
import { documentId } from "./dock-model.mjs";
import { Icon, Spinner } from "./icons.mjs";
import { showMenu } from "./menu.mjs";
import { BackButton, Button, IconButton, Notice, StatePanel } from "./parts.mjs";
import { FileReader } from "./file-readers.mjs";
import { refreshArtifacts, refreshAfterSave, useArtifactList } from "./artifacts.mjs";
import { ArtifactEditor, ArtifactVersions, DocumentVersions, artifactDownloadRows } from "./artifact-editor.mjs";
import { BINARY_KINDS, canEdit, isTableView, kindOf, opensDocumentEditor } from "./artifact-editor-model.mjs";
import { usePreviewAnnotation } from "./preview-annotate.mjs";

import { useLibrarySharing } from "./library-sharing.mjs";
import { AgentButton, ReaderNotice, useReaderActions } from "./reader-actions.mjs";
import { t } from "./i18n.mjs";
import { StatusBar } from "./status-bar.mjs";

const KIND_ICONS = { site: "lucide-globe", code: "lucide-file-code", sheet: "lucide-sheet", slides: "lucide-presentation", image: "lucide-image", video: "lucide-video", audio: "lucide-audio-lines" };
const FALLBACK_TITLES = { site: "Site", markdown: "Document", code: "Code", pdf: "Document", sheet: "Spreadsheet", slides: "Presentation", image: "Image", video: "Video", audio: "Audio", file: "File" };

/** Search hits and restored search tabs open through the original file owner. */
export function originalDocumentSource(source) {
  const ref = source?.contextRef;
  if (ref?.kind !== "artifact" && ref?.kind !== "file") return source;
  const { contextRef, url, ...rest } = source;
  const suffix = `:${source.sourceLine}`;
  if (Number.isSafeInteger(source.sourceLine) && source.sourceLine > 0 && rest.name?.endsWith(suffix)) rest.name = rest.name.slice(0, -suffix.length);
  return ref.kind === "artifact" ? { ...rest, artifactId: ref.artifactId, version: ref.version }
    : { ...rest, fileId: `file_${ref.fileId.replace(/^file_/, "")}` };
}

/** A shared note retains its local source writer, but downloads its published artifact revision. */
export function originalDownloadSource(source, view) {
  const artifactId = source?.artifactId ?? source?.shared?.artifactId;
  return artifactId && artifactId === view?.artifactId ? { ...source, artifactId, version: view.version } : source;
}

function sourceKey(source) {
  return source ? `${source.artifactId ?? source.fileId ?? source.platformArtifactId ?? source.noteFile ?? source.liveDraft ?? source.url ?? (source.data ? source.data.slice(0, 64) : "")}:${source.version ?? ""}` : "";
}

const sources = [];

/**
 * Lets a place hand the panel documents it reads itself (a meeting note on
 * this Mac). `match(source)` claims a source; `open(source)` resolves to the
 * view the readers take (`{ kind, title, text }` for markdown); `under`, when
 * given, renders under the header with `{ source, view, reopen }`; `lead`,
 * when given, renders above a document being read with `{ source, view }`.
 * `subscribe(source, refresh)` may return a cleanup function for live documents.
 * `actions(view, { source, run })` may give the reader `{ status, agent, menu,
 * notice }` (reader-actions-model.mjs); `run(work)` shows `work` as busy, reports
 * its failure and reopens the document. A source without it still gets Ask agent.
 */
export function registerDocumentSource(kind) {
  sources.push(kind);
}

function openView(source) {
  const kind = sources.find((entry) => entry.match(source));
  if (kind) return kind.open(source);
  if (source.unavailable) return Promise.resolve({ kind: "file", title: source.name, reason: t("Not available for preview") });
  return bridge.open({ source }).then(view => source.sourceLine ? { ...view, sourceLine: source.sourceLine } : view);
}

/**
 * One artifact tab: what a turn saved, or a file from a message, in the
 * reader for its kind. A tab that is not `active` keeps its state and lets go
 * of the native page, which the main process keeps loaded for its return.
 */
export function PreviewPanel({ chat, source: asked, active = true, close, onLabel = () => {}, panelControls = {} }) {
  const list = useArtifactList(chat.id);
  const [chosen, setChosen] = useState(null);
  const [view, setView] = useState(null);
  const [error, setError] = useState(null);
  const [actionError, setActionError] = useState(null);
  const [saved, setSaved] = useState(null);
  // Documents are their editable body. Pages retain their interactive preview.
  const [reading, setReading] = useState(false);
  const [editorMode, setEditorMode] = useState("visual");
  const [exportBusy, setExportBusy] = useState(false);
  const [openedDocument, setOpenedDocument] = useState(false);
  // A CSV or TSV keeps its table; More → Edit source opens its text.
  const [editingTable, setEditingTable] = useState(false);
  const [annotateNext, setAnnotateNext] = useState(false);
  const editing = Boolean(view && view.owned !== false && !reading && (opensDocumentEditor(view) || (openedDocument && (view.documentSource || canEdit(view)) && (!isTableView(view) || editingTable))));
  const sourceEditable = canEdit(view) && !BINARY_KINDS.has(kindOf(view ?? {}));
  const [versions, setVersions] = useState(false);
  const [round, setRound] = useState(0);
  const [agentBusy, setAgentBusy] = useState(false);
  const [reloads, setReloads] = useState(0);
  const annotation = usePreviewAnnotation({ view: editing ? null : view, chat, active });
  const annotatable = view?.kind === "site" && Boolean(chat.sessionId) && !chat.readOnly;
  useEffect(() => {
    if (!annotateNext || !annotation.available) return;
    setAnnotateNext(false);
    if (!annotation.active) annotation.toggle();
  }, [annotateNext, annotation.available]);
  useEffect(() => { setChosen(null); }, [sourceKey(asked)]);
  const source = originalDocumentSource(chosen ?? asked ?? null);
  const key = sourceKey(source);
  useEffect(() => { setOpenedDocument(false); }, [key]);
  const own = source ? sources.find((entry) => entry.match(source)) ?? null : null;
  const openedKey = useRef(null);
  useEffect(() => own?.subscribe?.(source, () => setRound((count) => count + 1)), [key, own]);
  // A new document is directly editable; historical views remain readers.
  useEffect(() => { setReading(false); setEditingTable(false); setAnnotateNext(false); }, [source?.artifactId ?? key]);

  useEffect(() => {
    if (openedKey.current !== key || !own) setView(null);
    openedKey.current = key;
    setError(null);
    setActionError(null);
    setSaved(null);
    if (!source) return undefined;
    let live = true;
    if (!source.artifactId || own) {
      openView(source).then(opened => { if (live) setView(opened); }, cause => { if (live) setError(cause.message); });
      return () => { live = false; };
    }
    let changed = false;
    const workspace = currentWorkspace();
    let account = null, latestAccount = null;
    const accountChanged = identity => account && (identity.generation !== account.generation || (identity.userId && account.userId && identity.userId !== account.userId));
    const stopWorkspace = onWorkspaceChanged(() => { changed = true; });
    const stopAccount = on("auth:changed", identity => { latestAccount = identity; if (accountChanged(identity)) changed = true; });
    const current = () => live && !changed && workspace === currentWorkspace();
    const open = async () => {
      account = await auth.state();
      if (latestAccount && accountChanged(latestAccount)) changed = true;
      if (!current()) { if (live) setError(t("The account or workspace changed. Open this document again.")); return; }
      const opened = await openView(source);
      if (!current()) { if (live) setError(t("The account or workspace changed. Open this document again.")); return; }
      const snapshot = opensDocumentEditor(opened) ? opened.initialSource : null;
      delete opened.initialSource;
      if (snapshot) opened.takeInitialSource = initialArtifactRead(snapshot, { artifactId: source.artifactId, account, isCurrent: current });
      setView(opened);
      if (opened.kept) bridge.confirm?.({ artifactId: source.artifactId, version: opened.version }).then((answer) => {
        if (answer.current || !current()) return;
        setReloads((count) => count + 1);
        setRound((count) => count + 1);
      }, () => {});
    };
    open().catch(cause => { if (live) setError(changed ? t("The account or workspace changed. Open this document again.") : cause.message); });
    return () => { live = false; stopWorkspace(); stopAccount(); };
  }, [key, round]);

  const save = () => { setActionError(null); return bridge.save({ source: originalDownloadSource(source, view) }).then((answer) => setSaved(answer.saved ? t("Saved.") : null), (cause) => setActionError(cause.message)); };
  const documentSaved = (version) => {
    const artifactId = source?.artifactId ?? source?.shared?.artifactId;
    if (artifactId && Number.isSafeInteger(version) && version > 0) setView(current => current?.artifactId === artifactId ? { ...current, version, currentVersion: version } : current);
    void refreshAfterSave(chat.id).catch(() => {});
  };
  const remove = async () => {
    try {
      const answer = await bridge.remove({ artifactId: view.artifactId, name: view.title });
      if (!answer.deleted) return;
      await refreshArtifacts(chat.id).catch(() => {});
      close();
    } catch (cause) {
      setError(cause.message);
    }
  };
  const show = (version) => {
    setChosen({ artifactId: view.artifactId, version, name: view.title });
  };
  const finishEditing = () => {
    if (view.documentSource) { setReading(false); setOpenedDocument(false); setRound(count => count + 1); return; }
    setReading(view.kind === "site");
    setChosen({ artifactId: view.artifactId, name: view.title });
    setRound((count) => count + 1);
    void refreshArtifacts(chat.id).catch(() => {});
  };
  const mine = source?.artifactId ? list.find((artifact) => artifact.artifactId === source.artifactId) : null;
  const librarySharing = useLibrarySharing(view?.artifactId && view.owned ? { ...source, artifactId: view.artifactId, libraryRef: { kind: "artifact", artifactId: view.artifactId } } : source, view?.title || source?.name || "File");
  const runAction = async (work) => {
    setAgentBusy(true); setActionError(null);
    try { await work(); setRound((count) => count + 1); }
    catch (cause) { setActionError(cause.message); }
    finally { setAgentBusy(false); }
  };
  const actions = useReaderActions({ own, source, view, chat, read: view?.artifactId ? { read: () => bridge.source({ artifactId: view.artifactId }) } : null, run: runAction });
  const publishedId = source?.platformArtifactId && !source.path ? source.platformArtifactId : null;
  const [published, setPublished] = useState(null);
  useEffect(() => {
    let live = true;
    setPublished(null);
    if (publishedId) library.platformDetails({ id: publishedId }).then((facts) => { if (live) setPublished(facts); }, () => {});
    return () => { live = false; };
  }, [publishedId]);
  const moreRows = [...actions.menu, ...librarySharing.items.filter(row => row.id === "share"), ...(published ? [
    ...(published.provenance ? [{ label: t("Open the conversation"), run: () => library.platformOpenConversation({ id: publishedId }).catch((cause) => setActionError(cause.message)) }] : []),
    { label: t("Continue in a chat"), run: () => app.openWindow({ prefill: publishedResultSeed(published.name, publishedId, published.version) }).catch((cause) => setActionError(cause.message)) },
  ] : []), ...(view?.artifactId ? [
    ...(view.history?.length ? [{ id: "versions", label: t("Version history"), glyph: html`<${Icon} name="lucide-history" size=${16} />`, detail: versions ? t("Open") : null, run: () => { setVersions(!versions); } }] : []),
    ...(view.kind !== "site" ? [{ label: t("Open in default app"), glyph: html`<${Icon} name="lucide-app-window" size=${16} />`, run: () => bridge.openInApp({ artifactId: view.artifactId }).catch((cause) => setError(cause.message)) }] : []),
    ...(view.kind === "site" ? [{ label: t("Reload"), glyph: html`<${Icon} name="lucide-refresh-cw" size=${16} />`, run: () => bridge.reload().catch(() => {}) }] : []),
    ...(view.owned ? [{ label: t("Delete file"), glyph: html`<${Icon} name="lucide-trash-2" size=${16} />`, danger: true, run: remove }] : []),
  ] : [])];
  const beginEditing = (mode = "visual") => {
    setVersions(false); setReading(false); setOpenedDocument(true); setEditingTable(true); setEditorMode(mode);
  };
  const more = async (event, toolbar = null) => {
    const formats = view?.artifactId ? artifactDownloadRows(view, { onOriginal: save, onNote: setSaved, onError: setActionError, onBusy: busy => { if (busy) setActionError(null); setExportBusy(busy); } }) : [];
    const downloadable = view?.artifactId || (view && !own && !source?.unavailable && !source?.contextRef);
    const rows = [
      ...(downloadable ? [{ label: t("Download"), glyph: html`<${Icon} name="lucide-download" size=${16} />`, disabled: exportBusy || Boolean(toolbar?.saving), ...(formats.length > 1 ? { submenu: formats } : { action: save }) }] : []),
      ...(!editing && view?.sourceLine && opensDocumentEditor({ ...view, sourceLine: null }) ? [{ label: t("Edit document"), action: () => beginEditing() }] : []),
      ...((toolbar?.canChooseSource || (toolbar?.loading && sourceEditable)) ? [{ label: toolbar.mode === "source" ? t("Edit document") : t("Edit source"), action: () => toolbar.setMode(toolbar.mode === "source" ? "visual" : "source") }]
        : !editing && sourceEditable && view.owned !== false ? [{ label: t("Edit source"), action: () => beginEditing("source") }] : []),
      ...(view?.kind === "site" && view.owned !== false && (canEdit(view) || view.documentSource) ? [{ label: editing ? t("Preview webpage") : t("Edit webpage"), action: editing ? toolbar.done : () => beginEditing() }] : []),
      ...(view?.documentSource && view.documentSource.versioned !== false && !moreRows.some((row) => row.id === "versions") ? [{ label: t("Version history"), action: () => setVersions(!versions) }] : []),
      ...moreRows.map(row => ({ ...row, action: row.run })),
      ...(view?.artifactId ? [{ label: t("Open in browser"), action: () => bridge.shareState({ artifactId: view.artifactId }).then(state => state.url, () => null).then(url => bridge.openOnWeb({ chatId: chat.id, url })) }] : []),
      ...(annotatable ? [{ label: t("Annotate preview"), action: () => { if (toolbar) { setAnnotateNext(true); void toolbar.done(); } else annotation.toggle(); } }] : []),
      ...(toolbar?.discard ? [{ label: t("Discard draft"), danger: true, action: toolbar.discard }] : []),
    ];
    await showMenu({ anchor: event.currentTarget.getBoundingClientRect(), rows, align: "end" });
  };
  const title = view?.title || mine?.name || source?.name || FALLBACK_TITLES[view?.kind] || "Preview";
  useEffect(() => { if (view || mine) onLabel(asked?.tabLabel ?? title); }, [title, asked?.tabLabel]);

  const header = (toolbar = null) => html`
    <header class="preview-head document-preview-head">
      ${panelControls.back && !panelControls.showTabs ? html`<${BackButton} ...${panelControls.back} />` : null}
      ${panelControls.showTabs ? null : html`<span class="preview-kind" aria-hidden="true"><${Icon} name=${KIND_ICONS[view?.kind] ?? "lucide-file-text"} size=${14} /></span><h2 class="preview-title" title=${title}>${title}</h2>`}
      <span class="toolbar-space"></span>
      ${actions.status ? html`<span class="preview-meta" role="status">${actions.status}</span>` : null}
      ${toolbar?.status ?? (exportBusy || saved ? html`<span class="preview-meta" role="status">${exportBusy ? t("Converting…") : saved}</span>` : null)}
      ${!toolbar && view?.owned === false ? html`<span class="preview-meta" role="status">${t("Read only")}</span>` : null}
      ${view ? html`<${AgentButton} agent=${actions.agent} busy=${agentBusy} />` : null}
      <${IconButton} icon="lucide-ellipsis" label=${t("More actions")} aria-haspopup="menu" onClick=${event => more(event, toolbar)} />
      ${panelControls.toggleFullscreen ? html`<${ExpandPanelButton} fullscreen=${panelControls.fullscreen} onToggle=${panelControls.toggleFullscreen} />` : null}
      ${panelControls.showTabs || panelControls.back ? null : html`<${IconButton} icon="lucide-x" label=${t("Close preview")} onClick=${close} />`}
    </header>
    <${ReaderNotice} notice=${actions.notice} slot=${key} />
    ${own?.under && view ? own.under({ source, view, reopen: () => setRound((count) => count + 1) }) : null}`;
  return html`
    <div class="preview" data-preview-kind=${view?.kind ?? ""}>
      ${editing ? null : header()}
      ${actionError ? html`<${Notice} tone="danger">${actionError} <${Button} variant="ghost" size="sm" onClick=${() => setActionError(null)}>${t("Dismiss")}</${Button}></${Notice}>` : null}
      ${librarySharing.dialog}
      ${versions && view?.documentSource ? html`<${DocumentVersions} title=${view.title} source=${view.documentSource} onClose=${() => setVersions(false)} onRestored=${(version) => { documentSaved(version); setVersions(false); setRound(count => count + 1); }} />` : versions && view?.artifactId ? html`<${ArtifactVersions} view=${view} onOpen=${show} onRestored=${(version) => { documentSaved(version); show(version); }} onClose=${() => setVersions(false)} />` : null}
      ${view?.artifactId && view.version !== view.currentVersion ? html`<${StatusBar} placement="composer" role="status" label=${t("You are reading version {version}. The latest is version {currentVersion}.", { version: view.version, currentVersion: view.currentVersion })}><button type="button" class="ui-button" data-variant="secondary" data-size="sm" onClick=${() => show(view.currentVersion)}>${t("Show latest")}</button></${StatusBar}>` : null}
      ${!editing && own?.lead && view ? own.lead({ source, view }) : null}
      ${editing && (view?.artifactId || view?.documentSource) ? html`<${ArtifactEditor} key=${view.documentSource ? `${view.documentSource.key}:${round}` : `${view.artifactId}:${reloads}`} closeKey=${documentId(asked)} source=${view.documentSource} artifactId=${view.artifactId} revision=${view.version} takeInitialSource=${view.takeInitialSource} title=${view.title} initialMode=${editorMode} renderToolbar=${header} baseUrl=${view.kind === "site" ? view.pageUrl ?? view.url : null} onSaved=${documentSaved} onClose=${finishEditing} />`
        : error ? html`<${StatePanel} kind="error" action=${html`<${Button} variant="ghost" size="sm" onClick=${() => setRound((count) => count + 1)}>${t("Try again")}</${Button}>`}>${error}</${StatePanel}>`
        : !source ? html`<${StatePanel} icon="file" title=${t("Nothing to preview yet")}>${t("Sites and files this agent saves appear here, and so do the files in its messages.")}</${StatePanel}>`
        : !view ? html`<${StatePanel} kind="loading">${t("Loading preview…")}</${StatePanel}>`
        : html`<${FileReader} view=${view} covered=${!active} onSave=${source.unavailable ? null : save} />${annotation.bar}`}
    </div>
  `;
}

registerDocumentRenderer((context) => html`<${PreviewPanel} key=${context.chat.id} ...${context} />`);

import { ResourceItem } from "./resource-item.mjs";
import { agentPromptTarget } from "./library-share-model.mjs";
import { t } from "./i18n.mjs";
import { LIBRARY_LABELS } from "./web-app-copy.mjs";
import { librarySectionLabel } from "./library-navigation.mjs";
import { html, useEffect, useState } from "htm/preact/standalone";
import { memoryNoteSource, skillFileSource, agentPromptSource } from "./document-sources.mjs";
import { agents, artifacts, library, threads } from "./bridge.mjs";
import { useEverythingSearch } from "./search.mjs";
import { currentWorkspace, onWorkspaceChanged } from "./thread-actions.mjs";
import { FileTypeIcon, RowMenu, SectionHead, useLibraryReturn } from "./library-parts.mjs";
import { Button, StatePanel } from "./parts.mjs";
import { Spinner } from "./icons.mjs";
import { openDocument } from "./artifacts.mjs";
import { originalDocumentSource, registerDocumentSource } from "./preview.mjs";

/** Cloud-backed Library folders; meetings keeps its Mac-local recording owner. */
export const LIBRARY_SEARCH_SCOPES = { memory: "memory/", skills: "skills/", agents: "agents/", artifacts: "artifacts/", files: "files/" };

registerDocumentSource({
  match: source => Boolean(source.contextRef),
  open: async source => {
    let offset = 0;
    let text = "";
    let binary = false;
    do {
      const page = await threads.contextRead({ ref: source.contextRef, offset });
      binary = page.text === null;
      text += page.text ?? "";
      const next = page.nextOffset ?? null;
      if (next !== null && next <= offset) throw new Error(t("This source could not be read completely."));
      offset = next;
    } while (offset !== null);
    if (binary && source.contextRef.kind === "file") return artifacts.open({ source: { fileId: `file_${source.contextRef.fileId.replace(/^file_/, "")}`, name: source.name } });
    if (binary && source.contextRef.kind === "artifact") return artifacts.open({ source: { artifactId: source.contextRef.artifactId, version: source.contextRef.version } });
    const ref = source.contextRef;
    const documentSource = ref.kind === "memory_note" ? memoryNoteSource(library, { workspace: source.workspace, storeId: `memstore_${ref.storeId.replace(/^memstore_/, "")}`, noteId: `mem_${ref.memoryId.replace(/^mem_/, "")}` })
      : ref.kind === "skill_file" ? skillFileSource(library, { skillId: `skill_${ref.skillId.replace(/^skill_/, "")}`, path: ref.path })
        : ref.kind === "agent" ? agentPromptSource(agents, { agentId: `agent_${ref.agentId.replace(/^agent_/, "")}` }) : null;
    return { documentSource, kind: "markdown", title: source.name, text: text || t("This source has no readable text."), plain: true, sourceLine: source.sourceLine };
  },
});

/** The search hits that are a document of their own: they open in the file pane's editor, not in a reader. */
export const ORIGINAL_KINDS = new Set(["agent", "memory_note", "skill_file", "file", "artifact"]);

/**
 * Opens a search hit's original in the file pane, the one way every search
 * opens a document: the same editor, saving and versions as opening it from
 * Files or a chat. ⌘-click adds a tab instead of replacing the shown one.
 */
export function openSearchHit(row, { metaKey = false, returnTo = null } = {}) {
  const ref = row.ref;
  const prompt = ref.kind === "agent" ? agentPromptTarget(ref.agentId, { name: row.location ?? row.title, workspace: currentWorkspace(), line: row.line }) : null;
  const libraryRef = prompt ? prompt.libraryRef
    : ref.kind === "memory_note" ? { kind: "memory_note", storeId: `memstore_${ref.storeId.replace(/^memstore_/, "")}`, memoryId: `mem_${ref.memoryId.replace(/^mem_/, "")}` }
    : ref.kind === "skill_file" ? { kind: "skill_file", skillId: `skill_${ref.skillId.replace(/^skill_/, "")}`, path: ref.path }
      : ref.kind === "file" ? { kind: "file", fileId: `file_${ref.fileId.replace(/^file_/, "")}` }
        : ref.kind === "artifact" ? { kind: "artifact", artifactId: ref.artifactId } : null;
  openDocument(originalDocumentSource({ contextRef: ref, libraryRef, workspace: currentWorkspace(), sourceLine: row.line, name: prompt?.name ?? row.location ?? row.title,
    url: `agentsky:context/${encodeURIComponent(JSON.stringify(ref))}#${row.line ?? 0}` }), { label: row.title, ...(returnTo ? { returnTo } : {}), chat: { id: "library" }, replace: !metaKey });
}

/** Searches the folder through the shared search owner and opens originals in the file pane. */
export function LibrarySearchResults({ section, query }) {
  const returnTo = useLibraryReturn();
  const sectionLabel = t(librarySectionLabel(section, LIBRARY_LABELS));
  const [workspace, setWorkspace] = useState(currentWorkspace);
  useEffect(() => onWorkspaceChanged(setWorkspace), []);
  const search = useEverythingSearch(query, true, workspace, LIBRARY_SEARCH_SCOPES[section]);
  const open = (event, row) => openSearchHit(row, { metaKey: event.metaKey, returnTo });
  return html`<div class="library-body"><div class="library-main"><div class="library-main-inner">
    <${SectionHead} title=${sectionLabel} />
    ${search.error || search.notice ? html`<${StatePanel} kind="error" inline action=${html`<${Button} variant="ghost" size="sm" onClick=${search.hasMore ? search.showMore : search.retry}>${t("Try again")}<//>`}>${t(search.error ?? search.notice)}</${StatePanel}>` : null}
    ${search.status === "searching" ? html`<p class="quiet" role="status"><${Spinner} /> ${t("Searching {section}…", { section: sectionLabel })}</p>` : null}
    ${search.status === "done" && !search.rows.length ? html`<${StatePanel} icon="file" title=${t("No matches")}>${search.notice ? t("No matches in the sources that could be searched.") : t('Try another search. Use "quotes" for exact text or /pattern/ for a regex.')}<//>` : null}
    <ul class="library-card" aria-label=${t("Search results")}>${search.rows.map(row => html`<${ResourceItem} class="library-row" key=${row.key}>
      <button type="button" class="library-row-open" aria-label=${t("Open {name}", { name: row.location ?? row.title })} onClick=${event => open(event, row)}>
        <span class="library-thumb"><${FileTypeIcon} mimeType="text/plain" /></span><span class="library-text"><strong>${row.title}</strong>${row.snippet && row.snippet !== row.title ? html`<span>${row.snippet}</span>` : null}<span>${row.location}</span></span>
      </button>${row.ref.kind === "agent" ? html`<${RowMenu} label=${t("More actions for {value}", { value: row.location ?? row.title })} source=${agentPromptTarget(row.ref.agentId, { name: row.location ?? row.title, workspace: currentWorkspace(), line: row.line })} />` : null}</${ResourceItem}>`)}</ul>
    ${search.hasMore ? html`<div><${Button} variant="secondary" size="sm" disabled=${search.loadingMore} onClick=${search.showMore}>${t(search.loadingMore ? "Loading…" : "Load more")}<//></div>` : null}
  </div></div></div>`;
}

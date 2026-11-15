import { mountMemoryDirectory } from "/editors/library.mjs";
import { t } from "./i18n.mjs";
import { html, render, useCallback, useEffect, useLayoutEffect, useRef, useState } from "htm/preact/standalone";
import { library as bridge, threads, onRefreshed } from "./bridge.mjs";
import { openDocument } from "./artifacts.mjs";
import { closeDockDocument, useShownDocument } from "./dock.mjs";
import { memoryNoteSource } from "./document-sources.mjs";
import { registerDocumentSource } from "./preview.mjs";
import { Icon, Spinner } from "./icons.mjs";
import { RowMenu, SearchBox, SectionHead, useLibraryQuery } from "./library-parts.mjs";
import { usePageShown } from "./pages.mjs";
import { ConfirmDialog, Dialog, Notice, Select } from "./parts.mjs";
import { currentWorkspace, onWorkspaceChanged } from "./thread-actions.mjs";

const ADDING = -1;
const ATTACH_OPTIONS = [["none", "Attach manually"], ["read_only", "Load in every new chat · read-only"], ["read_write", "Load in every new chat · agents can update"]];
const ATTACH_HINT = { none: "Attach this store to a chat when you need it.", read_only: "Every new chat in this workspace starts with these notes.", read_write: "Agents in new chats can create and update notes in this store." };

/** The first line of a note with text, cut to the length the web's list shows. */
export function notePreview(content) {
  if (!content) return "";
  return (String(content).split("\n").find((line) => line.trim()) ?? "").slice(0, 120);
}

/** The workspace whose memory the page shows: the one this Mac is working in, or the person's default one for "". */
export function selectedWorkspaces(read, selected) {
  const chosen = selected ? (read?.workspaces ?? []).filter(({ slug }) => slug === selected) : read?.own ? [read.own] : [];
  return chosen.map(({ slug, name }) => ({ slug, name }));
}

/**
 * One list of what the person's agents remember, as the web's Memory shows it:
 * personal entries first, then every note in every store of the selected
 * workspace, labelled with that workspace.
 */
export function memoryRows(personal, workspaces, loaded) {
  const own = (personal?.entries ?? []).map((entry) => ({ kind: "personal", index: entry.index, text: entry.text }));
  const shared = workspaces.flatMap((workspace) => {
    const state = loaded[workspace.slug];
    if (!state?.stores) return [];
    return state.stores.flatMap((store) => (state.notes[store.id] ?? []).map((note) => ({
      kind: "workspace", id: note.id, path: note.path, preview: notePreview(note.content), workspace, store,
    })));
  });
  return [...own, ...shared];
}

/** Whether a row matches the search, by the fields the web searches. */
export function rowMatches(row, needle) {
  if (!needle) return true;
  if (row.kind === "personal") return row.text.toLowerCase().includes(needle);
  return [row.path, row.preview, row.workspace.name].some((field) => field.toLowerCase().includes(needle));
}

const LIBRARY_CHAT = { id: "library" };
const savedListeners = new Set();

/** Where the window's panel finds a memory note: the same document source the Library search opens. */
function noteDocument({ workspace, storeId, noteId, path, readOnly = false }) {
  return { memoryNote: { workspace, storeId, noteId, readOnly }, name: path, url: `agentsky:memory/${encodeURIComponent(workspace)}/${encodeURIComponent(storeId)}/${encodeURIComponent(noteId)}` };
}

/**
 * A memory note opens in the window's panel, in the app's one document editor
 * with its autosave, conflict handling and version history, exactly where an
 * artifact opens. A save tells the Memory list, so its preview line follows.
 */
registerDocumentSource({
  match: (source) => Boolean(source.memoryNote),
  open: async (source) => {
    const { workspace, storeId, noteId, readOnly } = source.memoryNote;
    const documentSource = memoryNoteSource(bridge, { workspace, storeId, noteId, readOnly });
    const told = (work) => async (...args) => {
      const result = await work(...args);
      savedListeners.forEach((listener) => listener(workspace));
      return result;
    };
    documentSource.save = told(documentSource.save);
    documentSource.restore = told(documentSource.restore);
    const body = await documentSource.read();
    return { documentSource, kind: "markdown", title: source.name, text: body.text };
  },
});

/** The title a note's path reads as: its last part, without the extension or separators. */
export function noteTitle(path) {
  const base = String(path ?? "").split("/").filter(Boolean).at(-1) ?? "";
  return base.replace(/\.(md|markdown|txt)$/i, "").replace(/[-_]+/g, " ").trim() || String(path ?? "");
}

/** The path a note titled by a person is stored under. */
export function notePath(title) {
  const slug = title.trim().toLowerCase().replace(/[\s/\\]+/g, "-").replace(/^-+|-+$/g, "");
  return `/notes/${slug}.md`;
}

/** A new note is a title; its body is written in the note's editor, like every other document. */
function AddNoteSheet({ target, onClose, onCreated }) {
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const save = async (event) => {
    event.preventDefault();
    if (busy || !title.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const created = await bridge.saveNote({ workspace: target.workspace.slug, storeId: target.store.id, path: notePath(title), content: "" });
      await onCreated(created);
    } catch (cause) {
      setError(cause.message);
      setBusy(false);
    }
  };
  return html`
    <${Dialog} title=${t("New note in {name} · {name2}", { name: target.workspace.name, name2: target.store.name })} dismissible=${!busy} onClose=${onClose} data-add-note-dialog>
      <form class="form" onSubmit=${save}>
        ${error ? html`<${Notice} tone="danger">${error}<//>` : null}
        <label class="field"><span>${t("Title")}</span><input type="text" aria-label=${t("Note title")} maxlength="200" required autofocus value=${title} disabled=${busy} placeholder=${t("Project context")} onInput=${(event) => setTitle(event.target.value)} /></label>
        <div class="sheet-buttons">
          <button type="button" class="ui-button" data-variant="secondary" data-size="sm" onClick=${onClose}>${t("Cancel")}</button>
          <button type="submit" class="ui-button" data-variant="default" data-size="sm" disabled=${busy || !title.trim()}>${busy ? t("Creating…") : t("Create note")}</button>
        </div>
      </form>
    <//>
  `;
}

function StoreSheet({ workspace, store, onClose, onSaved, onDeleted }) {
  const [name, setName] = useState(store?.name ?? "");
  const [description, setDescription] = useState(store?.description ?? "");
  const [attach, setAttach] = useState(store?.attach_by_default ?? "none");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [confirming, setConfirming] = useState(false);
  const readOnly = Boolean(store?.archived_at);
  const unchanged = Boolean(store) && name === store.name && description === store.description && attach === store.attach_by_default;
  const run = async (work, done) => {
    setBusy(true);
    setError(null);
    try {
      done(await work());
    } catch (cause) {
      setError(cause.message);
      setBusy(false);
    }
  };
  const submit = (event) => {
    event.preventDefault();
    if (busy || readOnly || !name.trim()) return;
    void run(() => bridge.saveStore({ workspace: workspace.slug, id: store?.id, name, description, attach }), onSaved);
  };
  if (confirming) {
    return html`
      <${ConfirmDialog} title=${t("Delete {name}?", { name: store.name })} tone="danger" busy=${busy} error=${error} data-confirm-delete-dialog
        confirmLabel=${t("Delete store")} busyLabel=${t("Deleting…")} confirmProps=${{ "data-confirm-delete": true }}
        onClose=${() => setConfirming(false)} onConfirm=${() => run(() => bridge.deleteStore({ workspace: workspace.slug, id: store.id }), onDeleted)}>
        <p class="quiet">${t("The store and every note in it are deleted. Archive the store instead to keep its notes readable.")}</p>
      <//>
    `;
  }
  return html`
    <${Dialog} title=${store ? t("Store settings") : t("New store")} dismissible=${!busy} onClose=${onClose} data-store-dialog>
      <form class="form" onSubmit=${submit}>
        ${error ? html`<${Notice} tone="danger">${error}<//>` : null}
        ${store ? null : html`<p class="quiet">${t("In {name}", { name: workspace.name })}</p>`}
        <label class="field"><span>${t("Name")}</span><input type="text" aria-label=${t("Store name")} maxlength="255" required autofocus value=${name} disabled=${busy || readOnly} placeholder=${t("Project context")} onInput=${(event) => setName(event.target.value)} /></label>
        <label class="field"><span>${t("Description")}</span><textarea rows="2" aria-label=${t("Store description")} maxlength="4096" value=${description} disabled=${busy || readOnly} placeholder=${t("What agents should keep in here")} onInput=${(event) => setDescription(event.target.value)}></textarea></label>
        <label class="field"><span>${t("In new chats")}</span>
          <${Select} aria-label=${t("In new chats")} value=${attach} disabled=${busy || readOnly} onChange=${(event) => setAttach(event.target.value)}>
            ${ATTACH_OPTIONS.map(([value, label]) => html`<option key=${value} value=${value}>${label}</option>`)}
          </${Select}>
        </label>
        <p class="quiet">${ATTACH_HINT[attach]}</p>
        ${readOnly ? html`<p class="quiet">${t("Archived stores are read-only.")}</p>` : null}
        <div class="sheet-buttons">
          ${store && !readOnly ? html`
            <button type="button" class="ui-button" data-variant="secondary" data-size="sm" data-archive-store disabled=${busy} onClick=${() => run(() => bridge.archiveStore({ workspace: workspace.slug, id: store.id }), onSaved)}>${t("Archive store")}</button>
            <button type="button" class="ui-button" data-variant="destructive" data-size="sm" data-delete-store disabled=${busy} onClick=${() => setConfirming(true)}>${t("Delete store")}</button>
            <span class="toolbar-space"></span>
          ` : null}
          <button type="button" class="ui-button" data-variant="secondary" data-size="sm" onClick=${onClose}>${t("Cancel")}</button>
          ${readOnly ? null : html`<button type="submit" class="ui-button" data-variant="default" data-size="sm" disabled=${busy || !name.trim() || unchanged}>${busy ? t("Saving…") : store ? t("Save") : t("Create store")}</button>`}
        </div>
      </form>
    <//>
  `;
}

const mountSlot = (value, node) => render(value, node);
const clearSlot = (node) => render(null, node);
function MemoryDirectory(props) {
  const host = useRef(null);
  const mounted = useRef(null);
  const next = { ...props, render: mountSlot, clear: clearSlot };
  useLayoutEffect(() => {
    mounted.current = mountMemoryDirectory(host.current, next);
    return () => { mounted.current?.destroy(); mounted.current = null; };
  }, []);
  useEffect(() => { mounted.current?.update(next); });
  return html`<div class="memory-directory" ref=${host}></div>`;
}

/**
 * The Library's Memory section, as the web's: one list of the selected
 * workspace's saved memory, shared by everyone in it, and the notes of every store in each team workspace
 * they belong to. Add saves a memory for the workspace or a note into a
 * workspace store, or makes a new store; the store menu opens a store's
 * settings, where it is renamed, set to load in new chats, archived or
 * deleted. A note opens beside the list to edit, with its history to restore.
 */
export function MemorySection() {
  const [personal, setPersonal] = useState(null);
  const [personalBusy, setPersonalBusy] = useState(true);
  const [personalError, setPersonalError] = useState(null);
  const [status, setStatus] = useState("");
  const [workspaces, setWorkspaces] = useState([]);
  const [workspacesBusy, setWorkspacesBusy] = useState(true);
  const [workspacesError, setWorkspacesError] = useState(null);
  const [loaded, setLoaded] = useState({});
  const [search, setSearch] = useLibraryQuery();
  const [editing, setEditing] = useState(null);
  const [text, setText] = useState("");
  const shownDocument = useShownDocument();
  const openNoteId = shownDocument?.source.memoryNote?.noteId ?? null;
  const [addTarget, setAddTarget] = useState(null);
  const [storeSheet, setStoreSheet] = useState(null);
  const field = useRef(null);

  const loadPersonal = useCallback(() => {
    setPersonalBusy(true);
    setPersonalError(null);
    return bridge.memory().then(setPersonal, (cause) => setPersonalError(cause.message)).finally(() => setPersonalBusy(false));
  }, []);

  const loadWorkspace = useCallback(async (slug) => {
    setLoaded((current) => ({ ...current, [slug]: { stores: current[slug]?.stores ?? null, notes: current[slug]?.notes ?? {}, notesPending: current[slug]?.notesPending ?? 0, error: null } }));
    try {
      const page = await bridge.stores({ workspace: slug });
      const stores = page.memory_stores ?? [];
      setLoaded((current) => ({ ...current, [slug]: { ...current[slug], stores, notesPending: stores.length, error: null } }));
      await Promise.all(stores.map(async (store) => {
        const listed = await bridge.notes({ workspace: slug, storeId: store.id }).catch(() => null);
        const notes = (listed?.memories ?? []).filter((item) => item.type === "memory" && item.id);
        setLoaded((current) => ({ ...current, [slug]: { ...current[slug], notes: { ...current[slug].notes, [store.id]: notes }, notesPending: Math.max(0, current[slug].notesPending - 1) } }));
      }));
    } catch (cause) {
      setLoaded((current) => ({ ...current, [slug]: { stores: current[slug]?.stores ?? null, notes: current[slug]?.notes ?? {}, error: cause.message } }));
    }
  }, []);

  const known = useRef(new Set());
  const loadWorkspaces = useCallback(() => {
    setWorkspacesBusy(true);
    setWorkspacesError(null);
    const start = (slug) => {
      if (known.current.has(slug)) return;
      known.current.add(slug);
      void loadWorkspace(slug);
    };
    if (currentWorkspace()) start(currentWorkspace());
    return threads.workspaces().then((read) => {
      const teams = selectedWorkspaces(read, currentWorkspace());
      for (const team of teams) start(team.slug);
      setWorkspaces(teams);
    }, (cause) => setWorkspacesError(cause.message)).finally(() => setWorkspacesBusy(false));
  }, [loadWorkspace]);

  useEffect(() => { void loadPersonal(); void loadWorkspaces(); }, [loadPersonal, loadWorkspaces]);
  usePageShown(() => { void loadPersonal(); void loadWorkspaces(); });
  useEffect(() => onRefreshed(["memory"], () => void loadPersonal()), [loadPersonal]);
  useEffect(() => {
    const saved = (slug) => { void loadWorkspace(slug); };
    savedListeners.add(saved);
    return () => savedListeners.delete(saved);
  }, [loadWorkspace]);
  // Saved memory belongs to the selected workspace: switching workspace shows that one's.
  useEffect(() => onWorkspaceChanged(() => { void loadPersonal(); void loadWorkspaces(); }), [loadPersonal, loadWorkspaces]);
  useEffect(() => {
    const refresh = () => { void loadWorkspaces(); };
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [loadWorkspaces]);
  useEffect(() => { if (editing !== null) field.current?.focus(); }, [editing]);

  const writePersonal = async (operation) => {
    if (!personal || personalBusy) return;
    setPersonalBusy(true);
    setPersonalError(null);
    setStatus("");
    try {
      setPersonal(await bridge.writeMemory({ operation, expectedVersion: personal.version }));
      if (operation.op !== "remove" || operation.index === editing) {
        setText("");
        setEditing(null);
      }
      setStatus(operation.op === "remove" ? t("Memory deleted.") : t("Memory saved."));
    } catch (cause) {
      setPersonalError(cause.message);
    } finally {
      setPersonalBusy(false);
    }
  };
  const begin = (entry) => {
    setEditing(entry ? entry.index : ADDING);
    setText(entry?.text ?? "");
    setStatus("");
  };
  const submit = (event) => {
    event.preventDefault();
    if (!text.trim()) return;
    void writePersonal(editing === ADDING ? { op: "save", text } : { op: "update", index: editing, text });
  };

  const liveStores = workspaces.flatMap((workspace) => (loaded[workspace.slug]?.stores ?? []).filter((store) => !store.archived_at).map((store) => ({ workspace, store })));
  const add = async () => {
    const items = [
      { heading: t("Save for") },
      { id: "personal", label: t("Saved memory"), detail: t("Used in every chat in this workspace") },
      ...liveStores.map(({ workspace, store }) => ({ id: `store:${workspace.slug}:${store.id}`, label: `${workspace.name} · ${store.name}`, detail: t("Everyone in this workspace") })),
      ...(workspaces.length ? [null, ...workspaces.map((workspace) => ({ id: `new:${workspace.slug}`, label: workspaces.length === 1 ? t("New workspace store…") : t("New store in {name}…", { name: workspace.name }) }))] : []),
    ];
    const chosen = await bridge.menu({ items });
    if (chosen === "personal") begin(null);
    else if (chosen?.startsWith("store:")) {
      const [, slug, storeId] = chosen.split(":");
      const entry = liveStores.find(({ workspace, store }) => workspace.slug === slug && store.id === storeId);
      if (entry) setAddTarget(entry);
    } else if (chosen?.startsWith("new:")) {
      const workspace = workspaces.find((entry) => entry.slug === chosen.slice(4));
      if (workspace) setStoreSheet({ workspace, store: null });
    }
  };
  const manage = async () => {
    const items = workspaces.flatMap((workspace) => {
      const stores = (loaded[workspace.slug]?.stores ?? []).filter((store) => !store.archived_at);
      return stores.length ? [{ heading: workspace.name }, ...stores.map((store) => ({ id: `${workspace.slug}:${store.id}`, label: store.name }))] : [];
    });
    const chosen = await bridge.menu({ items });
    if (!chosen) return;
    const entry = liveStores.find(({ workspace, store }) => `${workspace.slug}:${store.id}` === chosen);
    if (entry) setStoreSheet(entry);
  };

  const deleteNote = async (row) => {
    setStatus("");
    try {
      await bridge.deleteNote({ workspace: row.workspaceSlug, storeId: row.storeId, noteId: row.id });
      const source = shownDocument?.source;
      if (source?.memoryNote?.storeId === row.storeId && source.memoryNote.noteId === row.id) closeDockDocument(source);
      await loadWorkspace(row.workspaceSlug);
    } catch (cause) {
      setStatus(cause?.message || t("Something went wrong. Try again."));
    }
  };

  const rows = memoryRows(personal, workspaces, loaded);
  const needle = search.trim().toLowerCase();
  const shown = rows.filter((row) => rowMatches(row, needle)).map((row) => row.kind === "personal" ? row : ({
    kind: "workspace", id: row.id, path: noteTitle(row.path), preview: row.preview, workspaceName: row.workspace.name, workspaceSlug: row.workspace.slug, storeId: row.store.id, storeName: row.store.name, attach: row.store.attach_by_default, archived: Boolean(row.store.archived_at), updatedAt: "", bytes: 0,
  }));
  const loadingTeams = workspaces.filter((workspace) => (!loaded[workspace.slug]?.stores && !loaded[workspace.slug]?.error) || loaded[workspace.slug]?.notesPending);
  const failedTeams = workspaces.filter((workspace) => loaded[workspace.slug]?.error);
  /** A row's click: the note opens in the window's panel, replacing what it showed; ⌘-click adds a tab; the open row closes it. */
  const open = (event, note) => openDocument(noteDocument(note), { label: note.path, chat: LIBRARY_CHAT, replace: !event?.metaKey, toggle: !event?.metaKey });
  return html`
    <div class="library-body">
      <div class="library-main">
        <div class="library-main-inner">
          <${SectionHead}>
            <${SearchBox} value=${search} onChange=${setSearch} label=${t("Search {section}", { section: t("Memory") })} />
            <button type="button" class="ui-button" data-variant="default" data-size="sm" data-add-menu disabled=${!personal && workspaces.length === 0} onClick=${add}><${Icon} name="plus" size=${13} /> ${t("Add")}</button>
            ${liveStores.length ? html`<button type="button" class="ui-button" data-variant="ghost" data-size="icon-sm" data-manage-stores aria-label=${t("Workspace store management")} data-tooltip=${t("Workspace stores")} onClick=${manage}><${Icon} name="settings" /></button>` : null}
          <//>
          ${editing !== null && personal ? html`
            <form class="library-editor" data-memory-form onSubmit=${submit}>
              <label class="field">
                <span>${editing === ADDING ? t("Add a memory") : t("Edit memory")}</span>
                <textarea ref=${field} rows="3" maxlength="2048" aria-label=${t("Memory text")} value=${text} disabled=${personalBusy} placeholder=${t("For example: I prefer concise answers with examples.")} onInput=${(event) => setText(event.target.value)}
                  onKeyDown=${(event) => { if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) submit(event); if (event.key === "Escape") setEditing(null); }}></textarea>
              </label>
              <div class="library-editor-buttons">
                <button type="button" class="ui-button" data-variant="secondary" data-size="sm" disabled=${personalBusy} onClick=${() => { setEditing(null); setText(""); }}>${t("Cancel")}</button>
                <button type="submit" class="ui-button" data-variant="default" data-size="sm" disabled=${personalBusy || !text.trim()}>${personalBusy ? t("Saving…") : t("Save memory")}</button>
              </div>
            </form>
          ` : null}
          <${MemoryDirectory} rows=${shown} totalCount=${rows.length} query=${needle}
            personalLoading=${!personal && personalBusy} personalBusy=${personalBusy} discoveryLoading=${workspacesBusy} workspaceLoading=${loadingTeams.length > 0}
            personalLabel="Saved memory" hasPersonalEntries=${Boolean(personal?.entries.length)} status=${status} selectedId=${openNoteId}
            errors=${[
              ...(personalError ? [{ key: "personal", kind: "personal", message: personalError, onRetry: loadPersonal, disabled: personalBusy }] : []),
              ...failedTeams.map((workspace) => ({ key: workspace.slug, kind: "workspace", message: "", workspaceName: workspace.name, onRetry: () => loadWorkspace(workspace.slug) })),
              ...(workspacesError ? [{ key: "discovery", kind: "discovery", message: "", onRetry: loadWorkspaces }] : []),
            ]}
            onOpen=${(row, event) => open(event, { workspace: row.workspaceSlug, storeId: row.storeId, noteId: row.id, path: row.path, readOnly: row.archived })}
            menu=${(row, label) => row.kind === "personal"
              ? html`<${RowMenu} label=${label} disabled=${personalBusy} items=${[
                { id: "edit", label: t("Edit"), glyph: "lucide-pencil", run: () => begin(row) },
                { id: "delete", label: t("Delete"), glyph: "lucide-trash-2", danger: true, run: () => writePersonal({ op: "remove", index: row.index }) },
              ]} />`
              : html`<${RowMenu} label=${label} source=${{ storeId: row.storeId, noteId: row.id, workspace: row.workspaceSlug, name: row.path }} items=${row.archived ? [] : [
                { id: "delete-note", label: t("Delete note"), glyph: "lucide-trash-2", danger: true, run: () => void deleteNote(row) },
              ]} />`} />
        </div>
      </div>
      ${addTarget ? html`<${AddNoteSheet} target=${addTarget} onClose=${() => setAddTarget(null)} onCreated=${async (created) => { await loadWorkspace(addTarget.workspace.slug); setAddTarget(null); open(null, { workspace: addTarget.workspace.slug, storeId: addTarget.store.id, noteId: created.id, path: created.path ?? "Note" }); }} />` : null}
      ${storeSheet ? html`<${StoreSheet} workspace=${storeSheet.workspace} store=${storeSheet.store} onClose=${() => setStoreSheet(null)}
        onSaved=${(saved) => { const slug = storeSheet.workspace.slug; if (storeSheet.store) setLoaded((current) => ({ ...current, [slug]: { ...current[slug], stores: (current[slug]?.stores ?? []).map((entry) => (entry.id === saved.id ? saved : entry)) } })); else void loadWorkspace(slug); setStoreSheet(null); }}
        onDeleted=${() => { const slug = storeSheet.workspace.slug; const id = storeSheet.store.id; setLoaded((current) => ({ ...current, [slug]: { ...current[slug], stores: (current[slug]?.stores ?? []).filter((entry) => entry.id !== id), notes: Object.fromEntries(Object.entries(current[slug]?.notes ?? {}).filter(([key]) => key !== id)) } })); if (shownDocument?.source.memoryNote?.storeId === id) closeDockDocument(shownDocument.source); setStoreSheet(null); }} />` : null}
    </div>
  `;
}

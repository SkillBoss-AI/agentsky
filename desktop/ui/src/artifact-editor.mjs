import { html, useEffect, useLayoutEffect, useMemo, useRef, useState } from "htm/preact/standalone";
import { artifacts as bridge, auth, on } from "./bridge.mjs";
import { Icon, Spinner } from "./icons.mjs";
import { useNativeStage } from "./native-stage.mjs";
import { Button, Dialog, Field, Input, Popover, StatePanel, Tabs, useFileDrop, Select } from "./parts.mjs";
import { Composer } from "./composer.mjs";
import { showMenu } from "./menu.mjs";
import { BINARY_KINDS, kindOf, typeOf } from "./artifact-editor-model.mjs";
import { artifactSource } from "./document-sources.mjs";
import { documentCloseGuard, documentDraft, documentDraftActivity, documentDraftKey, draftPrincipals, recoverDocumentDraft, sameDraftOwner } from "./drafts.mjs";
import { LOCALE, t } from "./i18n.mjs";
import { StatusBar } from "./status-bar.mjs";
import { composerVerbsIn } from "./web-composer-plan.mjs";

const AUTOSAVE_MS = 1200;
const BINARY_LABELS = { word: t("Word document"), sheet: t("Spreadsheet"), slides: t("Presentation") };
const TEXT_KINDS = new Set(["text", "code"]);
const ZOOM_STEPS = [0.25, 0.5, 1, 2, 4];
const STACK_BYTES = 8 * 1024 * 1024;
const DESIGN = [
  { prop: "color", label: t("Text color"), color: true },
  { prop: "background-color", label: t("Background color"), color: true },
  { prop: "border-color", label: t("Border color"), color: true },
  { prop: "font-family", label: t("Font") },
  { prop: "font-size", label: t("Font size") },
  { prop: "font-weight", label: t("Font weight") },
  { prop: "border-radius", label: t("Border radius") },
  { prop: "border-width", label: t("Border width") },
  { prop: "width", label: t("Width") },
  { prop: "height", label: t("Height") },
  { prop: "opacity", label: t("Opacity") },
  { prop: "padding", label: t("Padding") },
  { prop: "margin", label: t("Margin") },
  { prop: "flex-direction", label: t("Direction"), options: ["row", "column", "row-reverse", "column-reverse"] },
  { prop: "justify-content", label: t("Justify"), options: ["flex-start", "center", "flex-end", "space-between", "space-around", "space-evenly"] },
  { prop: "align-items", label: t("Align"), options: ["stretch", "flex-start", "center", "flex-end", "baseline"] },
  { prop: "gap", label: t("Gap") },
  { prop: "row-gap", label: t("Row gap") },
  { prop: "column-gap", label: t("Column gap") },
];

const moment = (iso) => new Date(iso).toLocaleString(LOCALE ?? [], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

let editorsModule = null;

function loadEditors() {
  if (!editorsModule) {
    const sheet = document.createElement("link");
    sheet.rel = "stylesheet";
    sheet.href = "/editors/editors.css";
    document.head.append(sheet);
    editorsModule = import("/editors/editors.mjs");
    editorsModule.catch(() => { editorsModule = null; });
  }
  return editorsModule;
}

/** Loads the document editors ahead of the first document, so opening one waits only for its content. */
export function warmEditors() {
  loadEditors().catch(() => {});
}

function useEditors() {
  const [module, setModule] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => {
    let live = true;
    loadEditors().then((loaded) => { if (live) setModule(loaded); }, () => { if (live) setError(t("The editor could not load. Close it and try again.")); });
    return () => { live = false; };
  }, []);
  return { module, error };
}

function sameDocumentAccount(left, right) {
  return left.generation === right.generation && !(left.userId && right.userId && !sameDraftOwner(left, right));
}

function useEditor(docSource, onSaved, currentRevision, takeInitialSource) {
  const [state, setState] = useState({ source: null, draft: "", pending: null, busy: false, error: null, conflict: false, recovered: false, denied: false, loading: true, preparing: false, loads: 0 });
  const live = useRef(state);
  const storageKey = useRef(null);
  const legacyKeys = useRef([]);
  const accountGeneration = useRef(undefined);
  const accountIdentity = useRef(null);
  const latestAccount = useRef(null);
  const retired = useRef(false);
  const readGeneration = useRef(0);
  const contentGeneration = useRef(0);
  const discarded = useRef(false);
  const draftOwner = useRef(crypto.randomUUID());
  const previousOwner = useRef(null);
  const writes = useRef(Promise.resolve());
  const pendingWrites = useRef(0);
  const preparationError = useRef(null);
  const localDraftError = useRef(null);
  const activity = useRef(documentDraftActivity());
  const reportActivity = () => activity.current(pendingWrites.current > 0 || live.current.preparing, preparationError.current || localDraftError.current, { key: storageKey.current, owner: draftOwner.current });
  const [draftError, setDraftError] = useState(null);
  const keep = (value, { clearFailure = false } = {}) => {
    if (!storageKey.current) return Promise.resolve(true);
    const key = storageKey.current;
    const aliases = legacyKeys.current.slice();
    const content = value !== null;
    if (content) pendingWrites.current += 1;
    reportActivity();
    const next = writes.current.catch(() => {}).then(async () => {
      await documentDraft(key, value, { owner: draftOwner.current, previous: previousOwner.current, clearFailure });
      for (const alias of aliases) await documentDraft(alias.key, null, { owner: draftOwner.current, previous: alias.owner, clearFailure });
      legacyKeys.current = legacyKeys.current.filter((alias) => !aliases.includes(alias));
    });
    writes.current = next;
    return next.then(() => { previousOwner.current = draftOwner.current; localDraftError.current = null; setDraftError(null); return true; }, () => { localDraftError.current = t("Your draft could not be kept on this Mac. Keep this editor open and copy or download your draft before leaving."); setDraftError(localDraftError.current); return false; }).finally(() => { if (content) pendingWrites.current -= 1; reportActivity(); });
  };
  const patch = (change, persist = true) => {
    live.current = { ...live.current, ...change };
    if (!retired.current) setState(live.current);
    const next = live.current;
    reportActivity();
    if (persist && next.source && !next.loading) void keep(next.draft === next.source.content && !next.preparing ? null : { source: next.source, draft: next.draft, pending: next.pending });
  };
  const retire = () => {
    retired.current = true;
    readGeneration.current += 1;
    setState({ source: null, draft: "", pending: null, busy: false, error: t("The account changed. Open this document again."), conflict: false, recovered: false, denied: true, loading: false, preparing: false, loads: 0 });
  };

  const load = async ({ discard = false, initial = false } = {}) => {
    if (retired.current) return;
    const generation = ++readGeneration.current;
    discarded.current = true;
    preparationError.current = null;
    const current = () => generation === readGeneration.current;
    patch({ loading: true, error: null, conflict: false, recovered: false, pending: null, preparing: false });
    try {
      if (discard && !(await keep(null, { clearFailure: true }))) { discarded.current = false; patch({ loading: false }); return; }
      const snapshot = await auth.state();
      const { generation: authGeneration } = snapshot;
      if (!current()) return;
      if (latestAccount.current && !sameDocumentAccount(latestAccount.current, snapshot)) { retire(); return; }
      const identity = { ...snapshot, ...Object.fromEntries(Object.entries(latestAccount.current ?? {}).filter(([, value]) => value !== null && value !== undefined)) };
      accountGeneration.current = authGeneration;
      accountIdentity.current = identity;
      const keys = draftPrincipals(identity).map((principal) => documentDraftKey(principal, docSource.key));
      const initialRead = initial ? takeInitialSource?.(identity, docSource.key, currentRevision) : null;
      const [read, initialKept] = await Promise.all([initialRead ?? docSource.read(), writes.current.catch(() => {}).then(() =>
        !discard ? Promise.all(keys.map(async (key) => ({ key, saved: await documentDraft(key) }))) : [])]);
      if (!current()) return;
      const currentKeys = draftPrincipals(accountIdentity.current).map((principal) => documentDraftKey(principal, docSource.key));
      const missing = currentKeys.filter((key) => !keys.includes(key));
      const additional = !discard && missing.length ? await Promise.all(missing.map(async (key) => ({ key, saved: await documentDraft(key) }))) : [];
      if (!current()) return;
      const kept = currentKeys.map((key) => [...initialKept, ...additional].find((entry) => entry.key === key)).filter(Boolean);
      const key = currentKeys[0] ?? null;
      const saved = kept.find((entry) => entry.saved)?.saved ?? null;
      const kind = kindOf(read);
      const content = (kind === "word" ? read.docx ?? read.office : kind === "sheet" || kind === "slides" ? read.office : TEXT_KINDS.has(kind) ? read.text : read.html) ?? "";
      storageKey.current = key;
      previousOwner.current = kept.find((entry) => entry.key === key)?.saved?.owner ?? null;
      legacyKeys.current = kept.filter((entry) => entry.key !== key && entry.saved).map((entry) => ({ key: entry.key, owner: entry.saved.owner ?? null }));
      const source = { revision: read.revision, content, kind, plain: typeOf(read.mediaType) === "text/plain", editable: read.editable === true, maxBytes: read.maxBytes };
      const recovered = recoverDocumentDraft(saved, source);
      if (saved) await keep(recovered ? { source: recovered.source, draft: recovered.draft, pending: recovered.pending } : null);
      if (current()) { discarded.current = false; patch({ loading: false, denied: false, draft: content, loads: ++contentGeneration.current, source, ...recovered }, false); }
    } catch (cause) {
      if (current()) patch({ loading: false, error: cause.message, denied: cause.code === "artifact_unavailable" });
    }
  };
  useEffect(() => {
    void load({ initial: true });
    const stop = on("auth:changed", (identity) => {
      latestAccount.current = identity;
      if (accountGeneration.current === undefined) return;
      if (sameDocumentAccount(identity, accountIdentity.current)) {
        accountIdentity.current = { ...accountIdentity.current, ...Object.fromEntries(Object.entries(identity).filter(([, value]) => value !== null && value !== undefined)) };
        const principal = draftPrincipals(accountIdentity.current)[0];
        const key = principal ? documentDraftKey(principal, docSource.key) : null;
        if (key && key !== storageKey.current) {
          if (storageKey.current) legacyKeys.current.push({ key: storageKey.current, owner: draftOwner.current });
          storageKey.current = key;
          previousOwner.current = null;
          const next = live.current;
          if (next.source && !next.loading) void keep(next.draft === next.source.content && !next.preparing ? null : { source: next.source, draft: next.draft, pending: next.pending });
        }
        return;
      }
      retire();
    });
    return () => { readGeneration.current += 1; stop(); };
  }, [docSource.key]);

  const observed = useRef(null);
  useEffect(() => {
    const previous = observed.current;
    if (!previous || previous.key !== docSource.key) {
      observed.current = { key: docSource.key, revision: currentRevision };
      return;
    }
    if (currentRevision === undefined || previous.revision === currentRevision) return;
    const current = live.current;
    if (current.busy || current.preparing) return;
    observed.current = { key: docSource.key, revision: currentRevision };
    if (!current.source) { void load(); return; }
    if (String(current.source.revision) === String(currentRevision)) return;
    if (current.pending || current.draft !== current.source.content) {
      patch({ conflict: true, error: t("This document changed elsewhere. Your draft is kept. Copy your draft before reloading the saved version.") });
    } else void load();
  }, [docSource.key, currentRevision, state.busy, state.preparing]);


  const size = BINARY_KINDS.has(state.source?.kind) ? Math.floor(state.draft.length * 3 / 4) : new TextEncoder().encode(state.draft).length;
  const oversize = Boolean(state.source) && size > state.source.maxBytes;
  const dirty = Boolean(state.source) && state.draft !== state.source.content;

  const save = async () => {
    const now = live.current;
    const generation = readGeneration.current;
    if (retired.current || !now.source || now.busy || now.denied || now.preparing || !now.source.editable) return false;
    const field = { word: "docx", sheet: "office", slides: "office", text: "text", code: "text", page: "html" }[now.source.kind];
    const request = now.pending ?? { requestId: crypto.randomUUID(), revision: now.source.revision, [field]: now.draft };
    patch({ pending: request, busy: true, error: null, conflict: false, recovered: false });
    try {
      const saved = await docSource.save(request, { isCurrent: () => !retired.current && generation === readGeneration.current });
      if (generation !== readGeneration.current) return true;
      patch({ pending: null, busy: false, source: { ...live.current.source, revision: saved.revision, content: request[field] } });
      onSaved(Number(saved.revision));
      return true;
    } catch (cause) {
      if (generation !== readGeneration.current) return false;
      const conflict = cause.code === "revision_conflict";
      const kind = now.source.kind;
      patch({
        busy: false,
        pending: cause.code === "save_unfinished" ? request : null,
        conflict,
        denied: cause.code === "artifact_unavailable",
        error: conflict
          ? (BINARY_KINDS.has(kind) ? t("This document changed elsewhere. Your draft is kept. Save a copy of your draft before reloading the saved version.")
            : TEXT_KINDS.has(kind) ? t("This document changed elsewhere. Your draft is kept. Copy your draft before reloading the saved version.")
            : t("This file changed elsewhere. Your edits are kept. Copy the HTML before reloading."))
          : cause.message || t("Changes could not be saved. Your edits are kept; try again."),
      });
      return false;
    }
  };

  const idle = dirty && !state.busy && !state.pending && !state.error && !state.recovered && !state.denied && !state.preparing && !oversize && state.source?.editable;
  useEffect(() => {
    if (!idle) return undefined;
    const timer = setTimeout(() => { void save(); }, AUTOSAVE_MS);
    return () => clearTimeout(timer);
  }, [idle, state.draft]);

  const flush = useRef(() => {});
  flush.current = () => (idle ? save() : Promise.resolve(!dirty && !state.preparing));
  useEffect(() => {
    const leave = () => { void flush.current(); };
    window.addEventListener("blur", leave);
    return () => {
      window.removeEventListener("blur", leave);
      leave();
    };
  }, []);

  return {
    state, dirty, oversize, size, save, load, draftError, discard: async () => { discarded.current = true; const cleared = await keep(null, { clearFailure: true }); if (!cleared) discarded.current = false; else { preparationError.current = null; live.current = { ...live.current, preparing: false }; reportActivity(); } return cleared; },
    flush: () => flush.current(),
    /** A file was added to the page: the next save is based on that version, and the draft is untouched. */
    rebase: (revision) => { if (live.current.source) patch({ source: { ...live.current.source, revision } }); },
    edit: (draft, generation) => { if (!discarded.current && !live.current.loading && generation === live.current.loads) patch({ draft }); },
    preparing: (preparing, generation, error = null) => { if (!discarded.current && !live.current.loading && generation === live.current.loads) { preparationError.current = error; patch({ preparing }); } },
  };
}

/** A spreadsheet or presentation shown read-only in its editor, for a version or file that cannot be changed here; `onUnopened` hears that a presentation could not be opened at all. */
export function OfficeReader({ view, onUnopened }) {
  const { module, error } = useEditors();
  if (error) return html`<${StatePanel} kind="error">${error}</${StatePanel}>`;
  if (!module) return html`<${StatePanel} kind="loading">${t("Loading the editor…")}</${StatePanel}>`;
  return html`<${Island} key=${`${view.artifactId ?? view.title}:${view.version ?? ""}`} module=${module} mount="mountOfficeEditor" props=${{ kind: view.kind, value: view.office, fileName: view.title, disabled: true, onChange: () => {}, onPendingChange: () => {}, onUnopened }} />`;
}

function Island({ module, mount, props }) {
  const host = useRef(null);
  const handle = useRef(null);
  useLayoutEffect(() => {
    handle.current = module[mount](host.current, props);
    return () => {
      handle.current?.destroy();
      handle.current = null;
    };
  }, [module, mount]);
  useEffect(() => { handle.current?.update(props); });
  return html`<div class="editor-island" ref=${host}></div>`;
}

const toHex = (value) => {
  const match = /^rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(String(value));
  return match ? `#${match.slice(1, 4).map((part) => Number(part).toString(16).padStart(2, "0")).join("")}` : /^#[0-9a-f]{6}$/i.test(value) ? value : "#000000";
};

const SIDES = ["top", "right", "bottom", "left"];
const CORNERS = ["top-left", "top-right", "bottom-right", "bottom-left"];
const compact = (parts) => parts.every((part) => part === parts[0]) ? parts[0] : parts.join(" ");
const sided = (computed, name) => {
  const parts = name.includes("{corner}") ? CORNERS.map((corner) => computed[name.replace("{corner}", corner)]) : SIDES.map((side) => computed[name.replace("{side}", side)]);
  return parts.every((part) => typeof part === "string" && part) ? compact(parts) : undefined;
};

function designValues(computed) {
  return {
    ...computed,
    padding: computed.padding || sided(computed, "padding-{side}"),
    margin: computed.margin || sided(computed, "margin-{side}"),
    "border-color": computed["border-color"] || sided(computed, "border-{side}-color"),
    "border-width": computed["border-width"] || sided(computed, "border-{side}-width"),
    "border-radius": computed["border-radius"] || sided(computed, "border-{corner}-radius"),
  };
}

function DesignPanel({ computed, onChange }) {
  const [values, setValues] = useState(() => designValues(computed));
  useEffect(() => setValues(designValues(computed)), [computed]);
  const set = (prop, value) => {
    setValues((current) => ({ ...current, [prop]: value }));
    onChange({ [prop]: value });
  };
  return html`
    <div class="design-grid">
      ${DESIGN.map(({ prop, label, color, options }) => html`
        <label key=${prop} class="design-field">
          <span>${label}</span>
          ${options ? html`
            <${Select} value=${values[prop] ?? ""} onChange=${(event) => set(prop, event.target.value)}>
              ${[values[prop] ?? "", ...options].filter((option, index, all) => all.indexOf(option) === index).map((option) => html`<option key=${option} value=${option}>${option || "—"}</option>`)}
            </${Select}>
          ` : html`
            <span class="design-input">
              ${color ? html`<input type="color" aria-label=${t("{label} swatch", { label })} value=${toHex(values[prop] ?? "")} onInput=${(event) => set(prop, event.target.value)} />` : null}
              <input type="text" aria-label=${label} value=${values[prop] ?? ""} spellcheck=${false} onChange=${(event) => set(prop, event.target.value)} />
            </span>
          `}
        </label>
      `)}
    </div>
  `;
}

const TURN_INTO = [
  { label: "Text", glyph: "lucide-type", kind: "text" },
  { label: "Heading 1", glyph: "lucide-heading-1", kind: "heading", level: 1 },
  { label: "Heading 2", glyph: "lucide-heading-2", kind: "heading", level: 2 },
  { label: "Heading 3", glyph: "lucide-heading-3", kind: "heading", level: 3 },
  { label: "Bulleted list", glyph: "lucide-list", kind: "list" },
  { label: "Numbered list", glyph: "lucide-list-ordered", kind: "numbered" },
  { label: "To-do list", glyph: "lucide-list-todo", kind: "checklist" },
  { label: "Quote", glyph: "lucide-quote", kind: "quote" },
  { label: "Callout", glyph: "lucide-lightbulb", kind: "callout" },
];
const BLOCK_GLYPHS = { text: "lucide-type", heading: "lucide-heading-2", list: "lucide-list", numbered: "lucide-list-ordered", checklist: "lucide-list-todo", quote: "lucide-quote", callout: "lucide-lightbulb", divider: "lucide-minus", image: "lucide-image", video: "lucide-video", audio: "lucide-audio-lines", table: "lucide-table", form: "lucide-text-cursor-input", embed: "lucide-globe" };
const FORMATS = [
  { command: "bold", state: "bold", label: "Bold", glyph: "lucide-bold" },
  { command: "italic", state: "italic", label: "Italic", glyph: "lucide-italic" },
  { command: "underline", state: "underline", label: "Underline", glyph: "lucide-underline" },
  { command: "strikeThrough", state: "strikethrough", label: "Strikethrough", glyph: "lucide-strikethrough" },
];
const MEDIA = {
  image: { title: "Add an image", hint: "An https address", accept: "image/*" },
  video: { title: "Add a video", hint: "An https address", accept: "video/*" },
  audio: { title: "Add audio", hint: "An https address", accept: "audio/*" },
  embed: { title: "Embed a page", hint: "An https address" },
};
const MAX_ASSET_BYTES = 30 * 1024 * 1024;
const keepFocus = (event) => event.preventDefault();
const fileBase64 = (file) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(file);
});

function styleName(selection) {
  if (selection?.blockKind === "heading") {
    const level = /^H([1-3])$/.exec(selection.tag)?.[1];
    return t(`Heading ${level ?? 2}`);
  }
  return t(TURN_INTO.find((entry) => entry.kind === selection?.blockKind)?.label ?? "Text");
}

function MediaDialog({ module, kind, canAddFile, addFile, onAdd, onClose }) {
  const [address, setAddress] = useState("");
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const picker = useRef(null);
  const words = MEDIA[kind];
  const usable = kind === "embed" ? module.usableEmbedAddress(address) : module.usableMediaSource(address);
  const https = Boolean(usable) && /^https:/i.test(usable);
  const upload = async (file) => {
    if (!file) return;
    if (file.size > MAX_ASSET_BYTES) { setError(t("This file is too large. A file can be up to 30 MB.")); return; }
    setBusy(true);
    setError(null);
    try { onAdd({ src: await addFile(file), alt: "" }); }
    catch (cause) { setError(cause.message || t("This file could not be added.")); setBusy(false); }
  };
  const { active, handlers } = useFileDrop((files) => void upload(files[0]));
  return html`<${Dialog} title=${t(words.title)} onClose=${busy ? null : onClose} dismissible=${!busy} footer=${html`
    <${Button} variant="ghost" disabled=${busy} onClick=${onClose}>${t("Cancel")}</${Button}>
    <${Button} disabled=${!https || busy} onClick=${() => onAdd({ src: usable, ...(kind === "image" ? { alt: "" } : kind === "embed" ? { openLabel: t("Open in a new tab"), title: t("Embedded page") } : {}) })}>${t("Add")}</${Button}>`}>
    ${canAddFile && words.accept ? html`<div class=${`page-media-drop ${active ? "is-active" : ""}`} ...${handlers}>
      <p class="quiet">${t("Drop a file here, up to 30 MB")}</p>
      <${Button} variant="secondary" size="sm" disabled=${busy} onClick=${() => picker.current?.click()}>${busy ? html`<${Spinner} />` : null}${t("Choose a file")}</${Button}>
      <input ref=${picker} type="file" hidden accept=${words.accept} onChange=${(event) => void upload(event.target.files?.[0])} />
    </div>` : null}
    <${Field} label=${t(words.hint)}><${Input} autofocus=${kind === "embed" || !canAddFile} placeholder="https://" value=${address} onInput=${(event) => setAddress(event.target.value)} /></${Field}>
    ${error ? html`<${StatePanel} kind="error" inline>${error}</${StatePanel}>` : null}
  </${Dialog}>`;
}

function PageEditor({ module, baseUrl, value, maxBytes, disabled, onChange, onError, docSource, revision, onRebase }) {
  const stage = useRef(null);
  const [token] = useState(() => crypto.randomUUID());
  const [url, setUrl] = useState(null);
  const [selection, setSelection] = useState(null);
  const [designOpen, setDesignOpen] = useState(false);
  const [stack, setStack] = useState({ past: [], future: [] });
  const [format, setFormat] = useState({ bold: false, italic: false, underline: false, strikethrough: false, link: false });
  const [media, setMedia] = useState(null);
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkAddress, setLinkAddress] = useState("");
  const [commenting, setCommenting] = useState(false);
  const [picked, setPicked] = useState(null);
  const [comment, setComment] = useState("");
  const [commentState, setCommentState] = useState("idle");
  const page = useRef(value);
  const locked = useRef(disabled);
  locked.current = disabled;
  const scroll = useRef(0);
  const insertAnchor = useRef(null);
  const canComment = Boolean(docSource?.addComment);
  const canAddFile = Boolean(docSource?.addAsset);

  const keep = (past, previous) => [...past.slice(-Math.max(1, Math.floor(STACK_BYTES / Math.max(previous.length * 2, 1)))), previous];
  const history = useRef({ undo: () => {}, redo: () => {} });
  const openInsert = useRef(() => {});
  const session = useMemo(() => module.createPageSession({
    token,
    post: (message) => { void bridge.editPost({ message }).catch(() => {}); },
    onChange: (next) => {
      const previous = page.current;
      if (locked.current || next === previous) return;
      page.current = next;
      setStack((old) => ({ past: keep(old.past, previous), future: [] }));
      onChange(next);
    },
    onSelection: setSelection,
    onFormatState: setFormat,
    onInsertRequest: () => openInsert.current(),
    onHistory: (direction) => history.current[direction](),
    onReady: () => {
      void bridge.editability({ token, enabled: !locked.current }).catch(() => {});
      if (scroll.current) void bridge.editPost({ message: { type: "artifact-scroll-to", token, y: scroll.current } }).catch(() => {});
    },
    newTodoId: module.newTodoId,
  }), [module, token]);
  const show = (markup) => {
    session.reset(markup);
    setSelection(null);
    return bridge.editPage({ baseUrl, document: module.artifactEditingDocument(markup, token, baseUrl, { comments: canComment, placeholders: { text: t("Type, or press / for blocks"), heading: t("Heading"), caption: t("Add a caption"), item: t("List item"), addBlock: t("Add a block"), selectBlock: t("Select this block") } }) })
      .then(setUrl, (cause) => onError(cause.message));
  };

  useEffect(() => { void show(page.current); }, [baseUrl]);

  useNativeStage(stage, {
    shown: Boolean(url),
    place: (bounds) => bridge.editPlace(bounds ? { url, bounds } : { url: null }),
    snapshot: () => bridge.snapshot({ url }),
  }, [url]);

  useEffect(() => { void bridge.editability({ token, enabled: !disabled }).catch(() => {}); }, [disabled, url]);

  useEffect(() => on("artifacts:edit-message", (message) => {
    if (message?.channel === "agentsky-preview-annotation") {
      if (message.type === "select" && message.selection) { setPicked(message.selection); setCommentState("idle"); }
      if (message.type === "exit") toggleComment(false);
      return;
    }
    if (message?.token !== token) return;
    if (message.type === "artifact-scrolled" && Number.isFinite(message.y)) { scroll.current = message.y; return; }
    session.receive(message);
  }), [token, session]);

  const restore = (markup) => {
    page.current = markup;
    onChange(markup);
    void show(markup);
  };
  const undo = () => {
    const previous = stack.past[stack.past.length - 1];
    if (previous === undefined) return;
    setStack({ past: stack.past.slice(0, -1), future: [page.current, ...stack.future] });
    restore(previous);
  };
  const redo = () => {
    const next = stack.future[0];
    if (next === undefined) return;
    setStack({ past: [...stack.past, page.current], future: stack.future.slice(1) });
    restore(next);
  };
  history.current = { undo, redo };
  const addFile = async (file) => {
    const content = await fileBase64(file);
    const added = await docSource.addAsset({ name: file.name, content, revision: revision() });
    await bridge.editAsset({ baseUrl, path: added.path, content });
    onRebase(added.revision);
    return added.path;
  };
  const replaceImage = (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || !selection) return;
    if (canAddFile) {
      void addFile(file).then((path) => session.update({ src: path }), (cause) => onError(cause.message));
      return;
    }
    if (file.size * 4 / 3 + new TextEncoder().encode(page.current).length > maxBytes) {
      onError(t("This image would make the page too large to save. Choose a smaller image."));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => session.update({ src: String(reader.result) });
    reader.readAsDataURL(file);
  };
  const insertMenu = (anchor) => {
    insertAnchor.current = anchor;
    void showMenu({
      anchor: anchor.getBoundingClientRect(), label: t("Insert"),
      rows: module.PAGE_BLOCKS.map((entry) => ({
        label: t(entry.label), glyph: html`<${Icon} name=${BLOCK_GLYPHS[entry.kind]} size=${16} />`,
        action: () => { if (entry.needs) setMedia(entry.needs); else session.insert(entry.kind, entry.kind === "heading" ? { level: 2 } : {}); },
      })),
    }).then((chosen) => { if (chosen === null) session.cancelInsert(); });
  };
  const insertButton = useRef(null);
  openInsert.current = () => { if (insertButton.current) insertMenu(insertButton.current); };
  const styleMenu = (event) => {
    void showMenu({
      anchor: event.currentTarget.getBoundingClientRect(), label: t("Text style"),
      rows: TURN_INTO.map((entry) => ({ label: t(entry.label), glyph: html`<${Icon} name=${entry.glyph} size=${16} />`, action: () => session.turnInto(entry.kind, entry.level ? { level: entry.level } : {}) })),
    });
  };
  const toggleComment = (next = !commenting) => {
    setCommenting(next);
    session.setCommenting(next);
    void bridge.editPost({ message: { channel: "agentsky-preview-annotation", type: next ? "enable" : "disable" } }).catch(() => {});
    if (!next) { if (picked) void bridge.editPost({ message: { channel: "agentsky-preview-annotation", type: "remove", id: picked.id } }).catch(() => {}); setPicked(null); setComment(""); setCommentState("idle"); }
  };
  const sendComment = async () => {
    if (!picked || !comment.trim()) return false;
    setCommentState("sending");
    try {
      await docSource.addComment({ text: comment.trim(), target: module.pageCommentTarget(picked), revision: revision() });
      void bridge.editPost({ message: { channel: "agentsky-preview-annotation", type: "remove", id: picked.id } }).catch(() => {});
      setPicked(null);
      setComment("");
      setCommentState("sent");
      return true;
    } catch { setCommentState("failed"); return false; }
  };
  const unpick = () => {
    if (picked) void bridge.editPost({ message: { channel: "agentsky-preview-annotation", type: "remove", id: picked.id } }).catch(() => {});
    setPicked(null);
  };
  const tool = (entry) => html`<button type="button" key=${entry.command} class=${`tool-button ${format[entry.state] ? "is-on" : ""}`} aria-label=${t(entry.label)} aria-pressed=${format[entry.state]} data-tooltip=${t(entry.label)} disabled=${disabled || commenting || !selection} onMouseDown=${keepFocus} onClick=${() => session.format(entry.command)}><${Icon} name=${entry.glyph} size=${14} /></button>`;

  return html`
    <div class="page-editor">
      <div class="doc-tools page-tools" role="toolbar" aria-label=${t("Page editing")}>
        <button type="button" class="ui-button" data-variant="ghost" data-size="icon-sm" aria-label=${t("Undo")} data-tooltip=${t("Undo")} disabled=${disabled || !stack.past.length} onClick=${undo}><${Icon} name="back" size=${14} /></button>
        <button type="button" class="ui-button" data-variant="ghost" data-size="icon-sm" aria-label=${t("Redo")} data-tooltip=${t("Redo")} disabled=${disabled || !stack.future.length} onClick=${redo}><${Icon} name="forward" size=${14} /></button>
        <span class="page-tools-divider" aria-hidden="true"></span>
        <button type="button" class="ui-button page-tools-style" data-variant="ghost" data-size="sm" aria-label=${t("Text style: {style}", { style: styleName(selection) })} disabled=${disabled || commenting || !selection?.turnable} onMouseDown=${keepFocus} onClick=${styleMenu}>${styleName(selection)}<${Icon} name="lucide-chevron-down" size=${12} /></button>
        ${FORMATS.map(tool)}
        <span class="page-tools-anchor">
          <button type="button" class=${`tool-button ${format.link ? "is-on" : ""}`} aria-label=${format.link ? t("Edit link") : t("Add link")} aria-pressed=${format.link} data-tooltip=${format.link ? t("Edit link") : t("Add link")} disabled=${disabled || commenting || !selection} onMouseDown=${keepFocus} onClick=${() => setLinkOpen(!linkOpen)}><${Icon} name="lucide-link-2" size=${14} /></button>
          ${linkOpen ? html`<${Popover} label=${t("Add link")} onClose=${() => setLinkOpen(false)}>
            <form class="page-link-form" onSubmit=${(event) => { event.preventDefault(); if (!/^(?:https?:\/\/|mailto:)\S+$/i.test(linkAddress.trim())) return; session.format("createLink", linkAddress.trim()); setLinkOpen(false); setLinkAddress(""); }}>
              <${Input} autofocus aria-label=${t("Link address")} placeholder="https://" value=${linkAddress} onInput=${(event) => setLinkAddress(event.target.value)} />
              <${Button} type="submit" variant="secondary" size="sm" disabled=${!/^(?:https?:\/\/|mailto:)\S+$/i.test(linkAddress.trim())}>${t("Add")}</${Button}>
            </form>
            ${format.link ? html`<${Button} variant="ghost" size="sm" onClick=${() => { session.format("unlink"); setLinkOpen(false); }}>${t("Remove link")}</${Button}>` : null}
          </${Popover}>` : null}
        </span>
        <span class="page-tools-divider" aria-hidden="true"></span>
        <button ref=${insertButton} type="button" class="ui-button" data-variant="ghost" data-size="sm" disabled=${disabled || commenting} onMouseDown=${keepFocus} onClick=${(event) => insertMenu(event.currentTarget)}><${Icon} name="plus" size=${14} />${t("Insert")}<${Icon} name="lucide-chevron-down" size=${12} /></button>
        ${selection?.blockIndex != null && !commenting ? html`
          <button type="button" class="ui-button" data-variant="ghost" data-size="icon-sm" aria-label=${t("Move block up")} data-tooltip=${t("Move block up")} disabled=${disabled || !session.canMove(-1)} onMouseDown=${keepFocus} onClick=${() => session.move(-1)}><${Icon} name="lucide-arrow-up" size=${14} /></button>
          <button type="button" class="ui-button" data-variant="ghost" data-size="icon-sm" aria-label=${t("Move block down")} data-tooltip=${t("Move block down")} disabled=${disabled || !session.canMove(1)} onMouseDown=${keepFocus} onClick=${() => session.move(1)}><${Icon} name="lucide-arrow-down" size=${14} /></button>
          <button type="button" class="ui-button" data-variant="ghost" data-size="icon-sm" aria-label=${t("Delete block")} data-tooltip=${t("Delete block")} disabled=${disabled} onMouseDown=${keepFocus} onClick=${() => session.remove()}><${Icon} name="trash" size=${14} /></button>
        ` : null}
        ${selection?.inTable && !commenting ? html`
          <span class="page-tools-divider" aria-hidden="true"></span>
          <button type="button" class="ui-button" data-variant="ghost" data-size="icon-sm" aria-label=${t("Add row")} data-tooltip=${t("Add row")} disabled=${disabled} onMouseDown=${keepFocus} onClick=${() => session.extendTable("row")}><${Icon} name="lucide-rows-3" size=${14} /></button>
          <button type="button" class="ui-button" data-variant="ghost" data-size="icon-sm" aria-label=${t("Add column")} data-tooltip=${t("Add column")} disabled=${disabled} onMouseDown=${keepFocus} onClick=${() => session.extendTable("column")}><${Icon} name="lucide-columns-3" size=${14} /></button>
        ` : null}
        <span class="toolbar-space"></span>
        ${canComment ? html`<button type="button" class="ui-button" data-variant=${commenting ? "secondary" : "ghost"} data-size="sm" aria-pressed=${commenting} disabled=${disabled} onClick=${() => toggleComment()}><${Icon} name="lucide-message-square-plus" size=${14} />${t("Comment")}</button>` : null}
      </div>
      ${commenting ? html`<div class="page-comment-row">
        ${picked ? html`
          <${Composer} compact value=${comment} onChange=${setComment} onSend=${sendComment} busy=${commentState === "sending"} placeholder=${t("Add a comment")} focusKey=${picked.id}
            target=${{ label: picked.label, excerpt: picked.nearbyText, onRemove: unpick }}
            verbs=${composerVerbsIn("page_comment", t)} />
        ` : html`<span class="quiet" role="status">${commentState === "sent" ? t("Comment added. Point at something else, or press Comment to finish.") : t("Point at what your comment is about")}</span>`}
        ${commentState === "failed" ? html`<${StatePanel} kind="error" inline>${t("This comment could not be added. Your words are kept.")}</${StatePanel}>` : null}
      </div>` : null}
      <div class="page-editor-stage" ref=${stage}>${url ? null : html`<${StatePanel} kind="loading">${t("Preparing the page…")}</${StatePanel}>`}</div>
      ${selection && !disabled && !commenting && (selection.tag === "IMG" || designOpen) ? html`
        <div class="page-inspector" aria-label=${t("Selected element")}>
          <div class="page-inspector-head">
            <strong>${selection.tag.toLowerCase()}</strong>
            <span class="toolbar-space"></span>
            <button type="button" class="ui-button" data-variant="ghost" data-size="icon-sm" aria-label=${t("Clear selection")} onClick=${() => { setSelection(null); setDesignOpen(false); }}><${Icon} name="close" size=${12} /></button>
          </div>
          ${selection.tag === "IMG" ? html`
            <label class="design-field"><span>${t("Image URL")}</span><input type="text" key=${`src-${selection.index}`} defaultValue=${selection.src} onChange=${(event) => session.update({ src: event.target.value })} /></label>
            <label class="design-field"><span>${t("Alt text")}</span><input type="text" key=${`alt-${selection.index}`} defaultValue=${selection.alt} onChange=${(event) => session.update({ alt: event.target.value })} /></label>
            <label class="design-field"><span>${t("Replace image")}</span><input type="file" accept="image/*" onChange=${replaceImage} /></label>
          ` : null}
          <button type="button" class="disclosure" aria-expanded=${designOpen} onClick=${() => setDesignOpen(!designOpen)}><${Icon} name="chevron" size=${12} /> ${t("Design")}</button>
          ${designOpen ? html`<${DesignPanel} key=${selection.index} computed=${selection.computed} onChange=${(styles) => {
            session.update({ styles });
            setSelection((old) => old && { ...old, computed: { ...old.computed, ...styles } });
          }} />` : null}
        </div>
      ` : null}
      ${media ? html`<${MediaDialog} module=${module} kind=${media} canAddFile=${canAddFile} addFile=${addFile} onClose=${() => { setMedia(null); session.cancelInsert(); }} onAdd=${(input) => { const kind = media; setMedia(null); session.insert(kind, input); }} />` : null}
    </div>
  `;
}

/**
 * The editor for a saved artifact's current version, the web's own editors
 * on this Mac: a Word document in the Word editor, Markdown as a formatted
 * document, plain text as text, code and data as monospace text, and a page
 * edited where it is shown. Text and pages also open as their source. It
 * saves by itself a moment after typing stops and when the window loses
 * focus, each save a new version based on the one it read, and keeps the
 * draft when a save is refused. `closeKey`, the panel's id for the document, holds its unsaved state in the
 * document close guard, so closing the document asks first.
 */
export function ArtifactEditor({ closeKey = null, artifactId, source: supplied, revision, takeInitialSource, baseUrl, title, onSaved, onClose, doneLabel = "Preview", initialMode = "visual", renderToolbar = null }) {
  const docSource = useMemo(() => supplied ?? artifactSource(bridge, artifactId), [supplied?.key ?? artifactId]);
  const { state, dirty, oversize, size, save, load, flush, edit, preparing, draftError, discard, rebase } = useEditor(docSource, onSaved, revision, takeInitialSource);
  const { module, error: loadError } = useEditors();
  const [mode, setMode] = useState(initialMode);
  const [copied, setCopied] = useState(false);
  const [note, setNote] = useState(null);
  const { source, draft, busy, pending, error, denied } = state;
  useEffect(() => {
    if (closeKey) documentCloseGuard.hold(closeKey, { dirty: dirty || state.preparing, saving: busy, discard });
  }, [closeKey, dirty, state.preparing, busy]);
  useEffect(() => (closeKey ? () => documentCloseGuard.release(closeKey) : undefined), [closeKey]);
  const changeDraft = (draft) => edit(draft, state.loads);
  const prepareDraft = (pending, error) => preparing(pending, state.loads, error);
  const locked = denied || !source?.editable || (Boolean(pending) && !busy);
  const pageWithoutView = source?.kind === "page" && !baseUrl;
  const sourceOnly = pageWithoutView || source?.kind === "code";
  const visual = mode === "visual" && !sourceOnly;
  const status = !source || !source.editable || denied ? null
    : oversize && dirty ? html`<span class="editor-status is-bad" role="status">${t("Too large to save")}</span>`
    : error || draftError ? html`<span class="editor-status is-bad" role="status">${error ? t("Couldn’t save") : t("Couldn’t keep draft")} ${!state.conflict && !denied ? html`<button type="button" class="ui-button" data-variant="secondary" data-size="sm" disabled=${busy} onClick=${() => save()}>${t("Try again")}</button>` : null}</span>`
    : state.recovered ? html`<span class="editor-status" role="status">${t("Recovered draft")} <button type="button" class="ui-button" data-variant="secondary" data-size="sm" disabled=${busy} onClick=${() => save()}>${t("Save")}</button></span>`
    : html`<span class="editor-status" role="status">${busy || pending || dirty || state.preparing ? t("Saving…") : t("Saved")}</span>`;
  const done = async () => {
    if ((error || state.recovered) && dirty) { if (await discard()) onClose(); }
    else if (await flush()) onClose();
  };
  const finish = async () => {
    if (await ((error || state.recovered) && dirty ? save() : flush())) onClose();
  };
  const binary = BINARY_KINDS.has(source?.kind);
  const copy = () => {
    const keep = source?.kind === "word" ? bridge.saveDraft({ docx: draft }) : binary ? bridge.saveDraft({ office: draft, kind: source.kind }) : bridge.copy({ text: draft });
    return keep.then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    }, () => {});
  };
  const views = source && !binary && !sourceOnly ? html`
    <${Tabs} size="sm" label=${t("Editor view")} value=${mode} onChange=${setMode}
      tabs=${[{ id: "visual", label: source.kind === "page" ? t("Page") : t("Document") }, { id: "source", label: source.kind === "page" ? "HTML" : t("Source") }]} />
  ` : html`<span class="preview-meta">${!source ? t("Editor") : BINARY_LABELS[source.kind] ?? (source.kind === "code" ? t("Code") : t("HTML source"))}</span>`;

  return html`
    <div class="artifact-editor" data-editor-kind=${source?.kind ?? ""}>
      ${renderToolbar ? renderToolbar({ status, loading: state.loading, done: finish, disabled: busy || state.preparing || oversize, saving: busy || pending || dirty || state.preparing || state.recovered, mode, setMode, canChooseSource: source && !binary && !sourceOnly, discard: (error || state.recovered) && dirty ? done : null }) : html`<div class="editor-bar">
        ${views}
        <span class="toolbar-space"></span>
        ${status}
        <button type="button" class="ui-button" data-variant="secondary" data-size="sm" disabled=${busy} data-tooltip=${(error || state.recovered) && dirty || doneLabel !== "Preview" ? null : t("Read it as a page, without editing")} onClick=${done}>${(error || state.recovered) && dirty ? t("Discard Draft") : t(doneLabel)}</button>
      </div>`}
      ${source && !source.editable ? html`<${StatusBar} placement="composer" role="status" label=${t("This file cannot be edited here. You can still view, download and restore saved versions.")} />` : null}
      ${oversize ? html`<${StatusBar} placement="composer" tone="danger" role="alert" label=${t("This is now {size} MB; remove content to get back under {limit} MB.", { size: Math.ceil(size / (1024 * 1024)), limit: source.maxBytes / (1024 * 1024) })} />` : null}
      ${note ? html`<${StatusBar} placement="composer" tone="danger" role="alert" label=${note}><button type="button" class="ui-button" data-variant="secondary" data-size="sm" onClick=${() => setNote(null)}>${t("Dismiss")}</button></${StatusBar}>` : null}
      ${draftError ? html`<${StatusBar} placement="composer" tone="danger" role="alert" label=${draftError} />` : null}
      ${error || loadError || state.recovered ? html`
        <${StatusBar} placement="composer" tone=${error || loadError ? "danger" : "default"} role=${error || loadError ? "alert" : "status"} label=${error || loadError || t("Unsaved edits were recovered on this Mac. Save when you’re ready.")}>
          ${source && (error || state.recovered) ? html` <button type="button" class="ui-button" data-variant="ghost" data-size="sm" onClick=${copy}>${binary ? (copied ? t("Saved") : t("Save Draft…")) : copied ? t("Copied") : t("Copy Draft")}</button>` : null}
          ${" "}<button type="button" class="ui-button" data-variant="secondary" data-size="sm" disabled=${busy || Boolean(pending)} onClick=${() => load({ discard: true })}>${t("Reload")}</button>
          ${!source ? html` <button type="button" class="ui-button" data-variant="secondary" data-size="sm" onClick=${onClose}>${t("Close")}</button>` : null}
        </${StatusBar}>
      ` : null}
      ${(state.loading && !source) || (source && visual && !module && !loadError) ? html`<${StatePanel} kind="loading">${source ? t("Loading the editor…") : t("Loading file…")}</${StatePanel}>` : null}
      ${source && visual && module && source.kind === "text" ? html`<${Island} key=${`text-${state.loads}`} module=${module} mount="mountMarkdownEditor" props=${{ value: draft, onChange: changeDraft, disabled: locked, plainText: source.plain }} />` : null}
      ${source && visual && module && source.kind === "word" ? html`<${Island} key=${`word-${state.loads}`} module=${module} mount="mountDocxEditor" props=${{ value: draft, onChange: changeDraft, onPendingChange: prepareDraft, disabled: locked }} />` : null}
      ${source && visual && module && (source.kind === "sheet" || source.kind === "slides") ? html`<${Island} key=${`office-${state.loads}`} module=${module} mount="mountOfficeEditor" props=${{ kind: source.kind, value: draft, fileName: title, onChange: changeDraft, onPendingChange: prepareDraft, disabled: locked }} />` : null}
      ${source && visual && module && source.kind === "page" ? html`<${PageEditor} key=${`page-${state.loads}`} module=${module} baseUrl=${baseUrl} value=${draft} maxBytes=${source.maxBytes} disabled=${locked} onChange=${changeDraft} onError=${setNote} docSource=${docSource} revision=${() => state.source?.revision} onRebase=${(next) => { rebase(next); onSaved(Number(next)); }} />` : null}
      ${source && !visual && !binary ? html`
        <textarea class=${`editor-text ${source.kind === "text" && !source.plain ? "" : "is-code"}`} aria-label=${source.kind === "page" ? t("HTML source") : source.kind === "code" ? t("Code") : t("Document source")} spellcheck=${source.kind === "text"} wrap=${source.kind === "code" ? "off" : undefined} value=${draft}
          readOnly=${!source.editable} disabled=${denied || (Boolean(pending) && !busy)} onInput=${(event) => changeDraft(event.target.value)}></textarea>
      ` : null}
    </div>
  `;
}

/**
 * Saved versions of any Library document, newest first: when each was saved
 * and what happened, with Open (where the document can show an old version)
 * and Restore, which saves that version again as a new one.
 * `entries`: [{ id, title, detail, current, restorable }].
 */
export function VersionHistory({ title, entries, shown, busy, error, onOpen, onRestore, onClose }) {
  return html`
    <div class="preview-share artifact-history" role="dialog" aria-label=${t("Versions of “{title}”", { title })}>
      <div class="preview-share-head"><strong>${t("Version history")}</strong><button type="button" class="ui-button" data-variant="ghost" data-size="icon-sm" aria-label=${t("Close version history")} onClick=${onClose}><${Icon} name="close" size=${14} /></button></div>
      <p class="quiet">${t("Latest saved versions. Restoring creates a new version.")}</p>
      ${entries === null ? html`<p class="quiet" role="status"><${Spinner} /> ${t("Loading versions…")}</p>` : html`
        <ul class="history-list" aria-label=${t("Versions")}>
          ${entries.map((entry) => html`
            <li key=${entry.id} class=${entry.id === shown ? "is-shown" : ""} data-version=${entry.id}>
              <span class="history-text">
                <strong>${entry.title}${entry.current ? t(" · Current") : ""}</strong>
                <span>${entry.detail}</span>
              </span>
              ${onOpen ? html`<button type="button" class="ui-button" data-variant="secondary" data-size="sm" disabled=${entry.id === shown} aria-label=${t("Open {name}", { name: entry.title })} onClick=${() => onOpen(entry.id)}>${entry.id === shown ? t("Shown") : t("Open")}</button>` : null}
              <button type="button" class="ui-button" data-variant="secondary" data-size="sm" disabled=${entry.current || entry.restorable === false || busy !== null} aria-label=${t("Restore {name}", { name: entry.title })} onClick=${() => onRestore(entry.id)}>${busy === entry.id ? t("Restoring…") : t("Restore")}</button>
            </li>
          `)}
        </ul>
      `}
      ${error ? html`<${StatePanel} kind="error" inline>${error}</${StatePanel}>` : null}
    </div>
  `;
}

/** An artifact's versions in the one VersionHistory. */
export function ArtifactVersions({ view, onOpen, onRestored, onClose }) {
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const [snapshot, setSnapshot] = useState(null);
  const active = useRef(null);
  const scope = useRef(null);
  const key = `${view.artifactId}:${view.currentVersion}`;
  scope.current = key;
  const current = (request) => request?.live && active.current === request && scope.current === request.key;
  useEffect(() => {
    const request = { key, live: true, identity: null };
    active.current = request;
    setBusy(null);
    setSnapshot(null);
    setError(null);
    let latest = null;
    const retire = () => {
      request.live = false;
      setSnapshot(null);
      setError(t("The account changed. Open this document again."));
    };
    const stop = on("auth:changed", (next) => {
      latest = next;
      if (current(request) && request.identity && !sameDocumentAccount(request.identity, next)) retire();
    });
    void (async () => {
      try {
        request.identity = await auth.state();
        if (!current(request)) return;
        if (latest && !sameDocumentAccount(request.identity, latest)) { retire(); return; }
        const facts = await bridge.open({ source: { artifactId: view.artifactId } });
        if (current(request)) setSnapshot({ key, facts });
      } catch (cause) {
        if (current(request)) setError(cause.message);
      }
    })();
    return () => { request.live = false; stop(); };
  }, [key]);
  const facts = snapshot?.key === key && current(active.current) ? snapshot.facts : null;
  const restore = async (version) => {
    const request = active.current;
    if (!facts || !current(request)) return;
    setBusy(version);
    setError(null);
    try {
      const identity = await auth.state();
      if (!current(request)) return;
      if (!sameDocumentAccount(request.identity, identity)) {
        request.live = false;
        setSnapshot(null);
        setError(t("The account changed. Open this document again."));
        return;
      }
      const saved = await bridge.saveSource({ artifactId: view.artifactId, revision: facts.currentVersion, requestId: crypto.randomUUID(), restoreRevision: version });
      if (current(request)) onRestored(Number(saved.revision));
    } catch (cause) {
      if (current(request)) setError(cause.code === "revision_conflict" ? t("This file changed elsewhere. Open its latest version before restoring.") : cause.message);
    } finally {
      if (current(request)) setBusy(null);
    }
  };
  const entries = facts ? facts.history.map((entry) => ({
    id: entry.version,
    title: t("Version {version}", { version: entry.version }),
    detail: [moment(entry.publishedAt), entry.restoredFrom ? t("Restored from version {version}", { version: entry.restoredFrom }) : null].filter(Boolean).join(" · "),
    current: entry.version === facts.currentVersion,
  })) : error ? [] : null;
  return html`<${VersionHistory} title=${view.title} entries=${entries} shown=${view.version} busy=${busy} error=${error} onOpen=${onOpen} onRestore=${restore} onClose=${onClose} />`;
}

/** A document source's versions (a memory note's) in the one VersionHistory; `onRestored` after a restore saved. */
export function DocumentVersions({ title, source, onRestored, onClose }) {
  const [entries, setEntries] = useState(null);
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const scope = useRef(source.key);
  const mounted = useRef(true);
  scope.current = source.key;
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const load = () => source.history().then((list) => setEntries(list.map((entry, index) => ({
    id: entry.id, title: entry.label, detail: moment(entry.at), current: index === 0, restorable: entry.restorable,
  }))), (cause) => { setEntries([]); setError(cause.message); });
  useEffect(() => { void load(); }, [source.key]);
  const restore = async (id) => {
    const key = source.key;
    let identity = null;
    let latest = null;
    let changed = false;
    const current = () => mounted.current && scope.current === key && !changed;
    const stop = on("auth:changed", (next) => {
      latest = next;
      if (identity && !sameDocumentAccount(identity, next)) changed = true;
    });
    setBusy(id);
    setError(null);
    try {
      identity = await auth.state();
      if (latest && !sameDocumentAccount(identity, latest)) changed = true;
      if (!current()) return;
      await source.restore(id, { isCurrent: current });
      if (current()) onRestored();
    } catch (cause) {
      if (current()) setError(cause.code === "revision_conflict" ? t("This file changed elsewhere. Close and reopen it before restoring.") : cause.message);
    } finally {
      stop();
      if (current()) setBusy(null);
    }
  };
  return html`<${VersionHistory} title=${title} entries=${entries} busy=${busy} error=${error} onRestore=${restore} onClose=${onClose} />`;
}

/** The existing download formats, shared by a Download button and More. */
export function artifactDownloadRows(view, { onOriginal, onNote, onError, onBusy = () => {} }) {
  const latest = view.version === view.currentVersion;
  return (view.exportFormats ?? []).filter(format => format.original || latest).map(format => ({
    label: format.label, detail: format.original ? t("Original") : null,
    action: format.original ? onOriginal : async () => {
      onBusy(true);
      try {
        const answer = await bridge.exportAs({ artifactId: view.artifactId, format: format.id });
        onNote(answer.saved ? t("Saved as {format}.", { format: format.label }) : null);
      } catch (cause) { onError(cause.message); }
      finally { onBusy(false); }
    },
  }));
}

/** A picture with zoom steps: fit to the panel, or a fixed scale from a quarter to four times its size. */
export function ZoomableImage({ view }) {
  const [zoom, setZoom] = useState(null);
  const [natural, setNatural] = useState(null);
  const step = (direction) => {
    const index = ZOOM_STEPS.indexOf(zoom ?? 1) + direction;
    setZoom(ZOOM_STEPS[Math.max(0, Math.min(ZOOM_STEPS.length - 1, index))]);
  };
  const style = zoom !== null && natural ? { width: `${Math.round(natural * zoom)}px`, maxWidth: "none", maxHeight: "none" } : null;
  return html`
    <div class="preview-zoom">
      <div class=${`preview-image ${zoom !== null ? "is-actual" : ""}`}>
        <img src=${view.dataUrl} alt=${view.title} style=${style} data-tooltip=${zoom === null ? t("Show at full size") : t("Fit to the panel")} onLoad=${(event) => setNatural(event.target.naturalWidth)} onClick=${() => setZoom(zoom === null ? 1 : null)} />
      </div>
      <div class="zoom-bar" role="group" aria-label=${t("Zoom")}>
        <button type="button" class="ui-button" data-variant="ghost" data-size="icon-sm" aria-label=${t("Zoom Out")} disabled=${zoom === ZOOM_STEPS[0]} onClick=${() => step(-1)}>−</button>
        <button type="button" class="ui-button" data-variant="secondary" data-size="sm" aria-label=${t("Zoom level")} onClick=${() => setZoom(null)}>${zoom === null ? t("Fit") : `${Math.round(zoom * 100)}%`}</button>
        <button type="button" class="ui-button" data-variant="ghost" data-size="icon-sm" aria-label=${t("Zoom In")} disabled=${zoom === ZOOM_STEPS[ZOOM_STEPS.length - 1]} onClick=${() => step(1)}>+</button>
      </div>
    </div>
  `;
}

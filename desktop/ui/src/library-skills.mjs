import { ResourceItem } from "./resource-item.mjs";
import { t } from "./i18n.mjs";
import { html, render, useCallback, useEffect, useLayoutEffect, useRef, useState } from "htm/preact/standalone";
import { library as bridge, onRefreshed } from "./bridge.mjs";
import { formatBytes, openDocument } from "./artifacts.mjs";
import { closeDockDocument, useShownDocument } from "./dock.mjs";
import { skillFileSource } from "./document-sources.mjs";
import { registerDocumentSource } from "./preview.mjs";
import { Icon, Spinner } from "./icons.mjs";
import { mountSkillsDirectory } from "/editors/library.mjs";
import { RowMenu, SectionHead, useLibraryQuery } from "./library-parts.mjs";
import { usePageShown } from "./pages.mjs";
import { BackButton, Dialog, Notice, SkeletonRows, StatePanel, useFileDrop, ageLabel } from "./parts.mjs";
import { PersonalSkills } from "./personal-skills.mjs";
import { ImportSetupDialog } from "./setup.mjs";
import { SkillPacks } from "./skill-packs.mjs";
import { readableSlug } from "./web-display-names.mjs";

const MAX_FILES = 200;
const MAX_DEPTH = 6;

/** A skill's files with SKILL.md first, then by path. */
export function sortSkillFiles(files) {
  const rank = (file) => (/(^|\/)SKILL\.md$/i.test(file.path) ? 0 : 1);
  return [...files].sort((a, b) => rank(a) - rank(b) || a.path.localeCompare(b.path));
}

async function droppedSkill(transfer) {
  const roots = [...(transfer?.items ?? [])].map((item) => item.webkitGetAsEntry?.()).filter(Boolean);
  const found = [];
  const walk = async (entry, depth) => {
    if (depth > MAX_DEPTH || found.length >= MAX_FILES || entry.name === ".DS_Store") return;
    if (entry.isFile) {
      const file = await new Promise((resolve) => entry.file(resolve, () => resolve(null)));
      if (file) found.push({ path: entry.fullPath.replace(/^\//, ""), bytes: new Uint8Array(await file.arrayBuffer()) });
      return;
    }
    const reader = entry.createReader();
    for (;;) {
      const batch = await new Promise((resolve) => reader.readEntries(resolve, () => resolve([])));
      if (batch.length === 0) break;
      for (const child of batch) await walk(child, depth + 1);
    }
  };
  for (const root of roots) await walk(root, 0);
  return found;
}

const LIBRARY_CHAT = { id: "library" };
const savedListeners = new Set();

/** Where the window's panel finds one file of a skill: the same document source the Library search opens. */
function skillDocument(skillId, path) {
  return { skillFile: { skillId, path }, name: path, url: `agentsky:skill/${encodeURIComponent(skillId)}/${path.split("/").map(encodeURIComponent).join("/")}` };
}

/**
 * A skill's file opens in the window's panel, in the app's one document editor
 * with its autosave, conflict handling and version history (the skill's
 * revisions), exactly where an artifact opens. A save tells the Skills list.
 */
registerDocumentSource({
  match: (source) => Boolean(source.skillFile),
  open: async (source) => {
    const { skillId, path } = source.skillFile;
    const documentSource = skillFileSource(bridge, { skillId, path });
    const told = (work) => async (...args) => {
      const result = await work(...args);
      savedListeners.forEach((listener) => listener(skillId));
      return result;
    };
    documentSource.save = told(documentSource.save);
    documentSource.restore = told(documentSource.restore);
    const body = await documentSource.read();
    return { documentSource, kind: "markdown", title: source.name, text: body.text, plain: body.mediaType !== "text/markdown" };
  },
});

/** Opens one file of a skill in the window's panel, replacing what it showed; ⌘-click adds a tab. */
function openSkillFile(event, skillId, path) {
  openDocument(skillDocument(skillId, path), { label: path, chat: LIBRARY_CHAT, replace: !event?.metaKey });
}

/**
 * A skill open as a folder, as the web's: its files listed in place of the
 * skills, SKILL.md opening in the panel where every other document opens.
 */
function SkillFolder({ skill, busy, onUpload, onRemove, onClose, attempt }) {
  const [files, setFiles] = useState(null);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const shown = useShownDocument();
  const openPath = shown?.source.skillFile?.skillId === skill.id ? shown.source.skillFile.path : null;

  useEffect(() => {
    let live = true;
    setFailed(false);
    bridge.skill({ id: skill.id }).then((found) => {
      if (!live) return;
      const sorted = sortSkillFiles(found.files);
      setFiles(sorted);
    }, () => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [skill.id, attempt, retry]);

  return html`
    <div class="library-folder" role="region" aria-label=${skill.displayName} data-skill-detail=${skill.id}>
      <${SectionHead} title=${html`<span class="library-folder-title"><${BackButton} label=${t("Back to skills")} onClick=${onClose} /><span>${skill.displayName}</span></span>`} subtitle=${files?.length ? `${skill.fileCount} ${skill.fileCount === 1 ? "file" : "files"} · ${formatBytes(skill.sizeBytes)}` : null}>
        <button type="button" class="ui-button" data-variant="default" data-size="sm" disabled=${busy} onClick=${onUpload}>${t("Upload new version")}</button>
        <${RowMenu} label=${t("More actions for {displayName}", { displayName: skill.displayName })} source=${{ skillId: skill.id, name: skill.displayName }} disabled=${busy} items=${[{ id: "delete", label: t("Delete skill"), glyph: "lucide-trash-2", danger: true, run: onRemove }]} />
      <//>
      ${failed ? html`<${Notice} tone="danger">${t("Could not load file list.")} <button type="button" class="ui-button" data-variant="secondary" data-size="sm" onClick=${() => setRetry(retry + 1)}>${t("Try again")}</button><//>` : null}
      ${!failed && files === null ? html`<${SkeletonRows} rows=${4} label=${t("Loading files…")} />` : null}
      ${files && files.length === 0 ? html`<${StatePanel} kind="empty" inline title=${t("No files in this skill.")} />` : null}
      ${files?.length ? html`
        <ul class="library-card" aria-label=${t("{displayName} files", { displayName: skill.displayName })}>
          ${files.map((file) => html`
            <${ResourceItem} key=${file.path} class=${`library-row ${openPath === file.path ? "is-open" : ""}`} data-skill-file=${file.path}>
              <button type="button" class="library-row-open" aria-label=${t("Open {path}", { path: file.path })} aria-pressed=${openPath === file.path} onClick=${(event) => openSkillFile(event, skill.id, file.path)}>
                <span class="library-thumb"><${Icon} name="file" size=${16} /></span>
                <span class="library-text"><strong>${file.path}</strong>${file.size !== undefined ? html`<span>${formatBytes(file.size)}</span>` : null}</span>
              </button>
              <span class="library-actions"><${RowMenu} label=${t("More actions for {path}", { path: file.path })} source=${{ skillId: skill.id, path: file.path, name: file.path }} /></span>
            </${ResourceItem}>
          `)}
        </ul>
      ` : null}
    </div>
  `;
}


const mountSlot = (value, node) => render(value, node);
const clearSlot = (node) => render(null, node);
const AUDIENCE_NOTES = { you: "Only you", member: "Only its author", nobody: "Not in new conversations" };
/** What a row says first: its lifecycle, else who gets a skill that is not in everyone's new conversations. */
export function skillNote(entry) {
  if (entry.status === "retired" || entry.status === "draft") return t(entry.status === "retired" ? "Retired" : "Draft");
  return AUDIENCE_NOTES[entry.audience] ? t(AUDIENCE_NOTES[entry.audience]) : null;
}
function SkillsDirectory({ skills, shown, busy, error, onOpen, onRemove, onRestore, onAddForEveryone, onRetry }) {
  const host = useRef(null);
  const mounted = useRef(null);
  const props = {
    entries: (shown ?? []).map((entry) => { const note = skillNote(entry); return note ? { ...entry, description: entry.description ? `${note} · ${entry.description}` : note } : entry; }), totalCount: skills?.length ?? 0, loading: skills === null, error, busyId: busy, disabled: busy !== null,
    onOpen, onRetry, relativeAge: ageLabel, render: mountSlot, clear: clearSlot,
    menu: (entry, labels, disabled) => busy === entry.id ? html`<${Spinner} />` : html`<${RowMenu} label=${labels.menu} source=${{ skillId: entry.id, name: entry.displayName }} disabled=${disabled} items=${[...(entry.status === "retired" ? [{ id: "restore", label: t("Restore"), run: () => onRestore(entry.id) }] : []), ...(entry.canAddForEveryone ? [{ id: "everyone", label: t("Add for everyone"), run: () => onAddForEveryone(entry.id) }] : []), { id: "delete", label: labels.remove, run: () => onRemove(entry.id) }]} />`,
    copy: { loading: "Loading skills…", empty: t("No skills yet"), emptyHelp: "Upload a skill folder, or drop one anywhere on this page, to give every agent reusable instructions and tools.", noMatch: "No matching skills", retry: "Try again", missingDescription: "No description in SKILL.md.", removing: "Removing…", open: (name) => `Open ${name}`, menu: (name) => `More actions for ${name}`, remove: "Delete skill", footnote: "" },
  };
  useLayoutEffect(() => {
    mounted.current = mountSkillsDirectory(host.current, props);
    return () => { mounted.current?.destroy(); mounted.current = null; };
  }, []);
  useEffect(() => { mounted.current?.update(props); });
  return html`<div class="skills-directory" ref=${host}></div>`;
}

/** The Plugins page's Skills tab: the person's skills, adding one from a folder or from files, bringing this Mac's own, reading one, and removing one; then the skill packs to add and remove. */
export function SkillsSection({ bring = false, onBringHandled = null }) {
  const [skills, setSkills] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(null);
  const [open, setOpen] = useState(null);
  const [search] = useLibraryQuery();
  const [cloning, setCloning] = useState(false);
  useEffect(() => {
    if (!bring) return;
    setCloning(true);
    onBringHandled?.();
  }, [bring, onBringHandled]);
  const [attempt, setAttempt] = useState(0);
  const shownDocument = useShownDocument();

  const load = useCallback(() => bridge.skills().then((list) => { setSkills(list.map((skill) => ({ ...skill, displayName: readableSlug(skill.displayName) }))); setError(null); }, (cause) => setError(cause.message)), []);
  useEffect(() => { void load(); }, [load]);
  usePageShown(() => void load());
  useEffect(() => onRefreshed(["skills"], () => void load()), [load]);
  useEffect(() => {
    const saved = () => { void load(); setAttempt((value) => value + 1); };
    savedListeners.add(saved);
    return () => savedListeners.delete(saved);
  }, [load]);

  const upload = async (files = null, from = "folder", id = null) => {
    setBusy("upload");
    setError(null);
    try {
      const { skill, revision } = await bridge.uploadSkill({ files, from, ...(id ? { id } : {}) });
      if (id && revision) {
        if (shownDocument?.source.skillFile?.skillId === id) closeDockDocument(shownDocument.source);
        await load();
        setAttempt((value) => value + 1);
        return;
      }
      if (!skill) return;
      setSkills((current) => [skill, ...(current ?? []).filter((entry) => entry.id !== skill.id)]);
      setOpen(skill.id);
    } catch (cause) {
      setError(cause.message);
    } finally {
      setBusy(null);
    }
  };
  const drop = useFileDrop((transfer) => { void droppedSkill(transfer).then((files) => (files.length ? upload(files) : null), (cause) => setError(cause.message)); });

  const remove = async (skill) => {
    setBusy(skill.id);
    setError(null);
    try {
      await bridge.deleteSkill({ id: skill.id });
      setSkills((current) => current?.filter((entry) => entry.id !== skill.id) ?? null);
      if (open === skill.id) setOpen(null);
      if (shownDocument?.source.skillFile?.skillId === skill.id) closeDockDocument(shownDocument.source);
    } catch (cause) {
      setError(cause.message);
    } finally {
      setBusy(null);
    }
  };

  const restore = async (id) => {
    setBusy(id);
    setError(null);
    try {
      await bridge.restoreSkill({ id });
      setSkills((current) => current?.map((entry) => entry.id === id ? { ...entry, status: "active" } : entry) ?? null);
    } catch (cause) {
      setError(cause.message);
    } finally {
      setBusy(null);
    }
  };

  const addForEveryone = async (id) => {
    setBusy(id);
    setError(null);
    try {
      await bridge.addSkillForEveryone({ id });
      setSkills((current) => current?.map((entry) => entry.id === id ? { ...entry, audience: "everyone", canAddForEveryone: false } : entry) ?? null);
    } catch (cause) {
      setError(cause.message);
    } finally {
      setBusy(null);
    }
  };

  const opened = open ? skills?.find((skill) => skill.id === open) ?? null : null;
  const needle = search.trim().toLowerCase();
  const shown = skills?.filter((skill) => !needle || skill.displayName.toLowerCase().includes(needle)) ?? null;
  const chooseUpload = async (id = null) => {
    const chosen = await bridge.menu({ items: [{ id: "folder", label: t("Choose a folder…"), glyph: "lucide-folder" }, { id: "files", label: t("Choose files…"), glyph: "lucide-file-text" }] });
    if (chosen) void upload(null, chosen, id);
  };
  const uploadButton = html`
    ${html`<button type="button" class="ui-button" data-variant="secondary" data-size="sm" data-clone-local onClick=${() => setCloning(true)}><${Icon} name="download" size=${13} /> ${t("Clone from local")}</button>`}
    <button type="button" class="ui-button" data-variant="secondary" data-size="sm" data-upload-skill disabled=${busy !== null} onClick=${() => chooseUpload()}><${Icon} name="upload" size=${13} /> ${t(busy === "upload" ? "Uploading…" : "Upload skill")} <${Icon} name="chevron" size=${11} /></button>
  `;

  return html`
    <div class="plugins-skills" ...${drop.handlers} data-plugins-skills>
      ${drop.active ? html`<div class="library-drop"><span><${Icon} name="upload" /> ${t("Drop a skill folder here")}</span></div>` : null}
      ${opened ? html`
        ${error ? html`<${Notice} tone="danger">${error}<//>` : null}
        <${SkillFolder} key=${opened.id} skill=${opened} busy=${busy !== null} attempt=${attempt} onUpload=${() => chooseUpload(opened.id)} onRemove=${() => remove(opened)} onClose=${() => setOpen(null)} />
      ` : html`
      <section class="plugin-section" aria-labelledby="skills-yours" data-skills-yours>
        <div class="plugin-section-head"><h3 id="skills-yours">${t("Yours")}</h3><span class="toolbar-space"></span>${uploadButton}</div>
        <${SkillsDirectory} skills=${skills} shown=${shown} busy=${busy} error=${error} onOpen=${setOpen}
          onRemove=${(id) => { const skill = skills?.find((entry) => entry.id === id); if (skill) void remove(skill); }}
          onRestore=${(id) => void restore(id)}
          onAddForEveryone=${(id) => void addForEveryone(id)}
          onRetry=${() => { setError(null); void load(); }} />
      </section>
      <${PersonalSkills} />
      <${SkillPacks} />
      `}
      ${cloning ? html`<${ImportSetupDialog} onClose=${() => { setCloning(false); void load(); }} />` : null}
    </div>
  `;
}

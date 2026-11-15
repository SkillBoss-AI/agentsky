import { html, useCallback, useEffect, useMemo, useRef, useState } from "htm/preact/standalone";
import * as bridge from "./bridge.mjs";
import { sameDraftOwner } from "./drafts.mjs";
import { Icon } from "./icons.mjs";
import { attachmentRejection, filesFromTransfer, mediaTypeFor } from "./composer-state.mjs";
import { formatFileSize } from "./web-file-readers.mjs";
import { t } from "./i18n.mjs";
import { attachmentTileState } from "./web-composer-plan.mjs";
import { failureCopy } from "./web-failure-copy.mjs";

const MAX_FILES = 20;
const PREVIEW_MAX_BYTES = 6 * 1024 * 1024;

/** A failed upload in a person's words: never the exception's own message. */
const uploadFailure = (cause) => t(failureCopy(cause, "attach"));

const draftAttachments = [];

/** Retires pending file handles from other accounts when the app replaces its credential context. */
export function retireDraftAttachments(auth) {
  const owner = auth?.signedIn ? auth : null;
  for (let index = draftAttachments.length - 1; index >= 0; index--) {
    if (!owner || !sameDraftOwner(draftAttachments[index].owner, owner)) {
      draftAttachments[index].retired = true;
      draftAttachments[index].items = [];
      draftAttachments.splice(index, 1);
    }
  }
}

const platformStore = (payload) => bridge.composer.upload(payload);
const platformDiscard = (stored) => bridge.library.deleteFile({ id: stored.id });

/**
 * `store` keeps one staged file where the send can name it and answers with its reference (an `id`, and
 * whatever the send needs). It defaults to the platform's file store; a chat on this Mac stores files on the Mac.
 * A file starts storing as soon as it is picked, so a send only waits for what is still on its way. `discard` takes
 * back a stored file the person removed before sending; the platform's store deletes it, a custom store keeps it
 * unless it passes its own.
 */
export function useAttachments(enabled = true, scope = null, { multiple = true, store: custom, discard: customDiscard } = {}) {
  const store = custom ?? platformStore;
  const discard = customDiscard !== undefined ? customDiscard : custom ? null : platformDiscard;
  const local = useRef({ items: [] });
  let entry = local.current;
  if (scope?.owner) {
    entry = draftAttachments.find((candidate) => candidate.key === scope.key && candidate.workspace === scope.workspace && sameDraftOwner(candidate.owner, scope.owner));
    if (!entry) {
      entry = { key: scope.key, workspace: scope.workspace, owner: scope.owner, items: [] };
      draftAttachments.push(entry);
    } else entry.owner = scope.owner;
  }
  const [, setStagedState] = useState([]);
  const staged = entry.items;
  const held = useRef(entry.items);
  held.current = entry.items;
  const setStaged = useCallback((update) => {
    entry.items = update(entry.items);
    held.current = entry.items;
    setStagedState(entry.items);
  }, [entry]);
  const [error, setError] = useState(null);
  const [dropActive, setDropActive] = useState(false);
  const depth = useRef(0);
  const mark = useCallback((id, change) => setStaged((current) => current.map((entry) => (entry.id === id ? { ...entry, ...change } : entry))), [setStaged]);
  useEffect(() => bridge.on("composer:upload-progress", ({ uploadId, percent }) => {
    if (held.current.some((entry) => entry.id === uploadId && entry.uploading)) mark(uploadId, { percent });
  }), [mark]);

  entry.uploads ??= new Map();
  const takeBack = useCallback((stored) => { if (discard) Promise.resolve().then(() => discard(stored)).catch(() => {}); }, [discard]);
  const upload = useCallback((id) => {
    const running = entry.uploads.get(id);
    if (running) return running;
    const queued = held.current.find((candidate) => candidate.id === id);
    if (!queued) return Promise.resolve(null);
    if (queued.uploaded) return Promise.resolve(queued.uploaded);
    mark(id, { uploading: true, percent: queued.percent ?? 0, failed: false });
    const work = (async () => {
      try {
        const payload = queued.path ? { uploadId: id, path: queued.path }
          : { uploadId: id, name: queued.name, mediaType: queued.mediaType, bytes: await queued.file.arrayBuffer() };
        if (entry.retired) return null;
        const stored = await store(payload);
        if (entry.retired) return null;
        if (!held.current.some((candidate) => candidate.id === id)) {
          if (discard && stored) takeBack(stored);
          return null;
        }
        mark(id, { uploading: false, percent: null, uploaded: stored });
        return stored;
      } catch (cause) {
        mark(id, { uploading: false, percent: null, failed: true });
        throw Object.assign(new Error(cause?.message || `Could not attach ${queued.name}`), { cause });
      } finally {
        entry.uploads.delete(id);
      }
    })();
    entry.uploads.set(id, work);
    return work;
  }, [entry, mark, store, takeBack]);

  const acceptFiles = useCallback((files, { retain = false } = {}) => {
    if ((!enabled && !retain) || files.length === 0) return;
    setError(null);
    const accepted = [];
    const candidates = multiple ? files : Array.from(files).slice(0, 1);
    for (const file of candidates) {
      let path = null;
      try {
        const nativePath = bridge.pathOf?.(file);
        if (typeof nativePath === "string" && nativePath.trim()) path = nativePath;
      } catch { /* Pasted and synthetic files may have no native path. */ }
      const rejection = path && file.size > 0 ? null : attachmentRejection(file);
      if (rejection) {
        setError(rejection);
        continue;
      }
      if (multiple && held.current.length + accepted.length >= MAX_FILES) {
        setError(t("A message carries at most {MAX_FILES} files.", { MAX_FILES }));
        break;
      }
      const entry = { id: crypto.randomUUID(), name: file.name || "file", mediaType: mediaTypeFor(file.name, file.type), sizeBytes: file.size, file, path, preview: null, previewing: false, uploading: false, percent: null, uploaded: null, failed: false };
      accepted.push(entry);
      if (entry.mediaType.startsWith("image/") && file.size <= PREVIEW_MAX_BYTES) {
        entry.previewing = true;
        const reader = new FileReader();
        reader.onload = () => mark(entry.id, { preview: String(reader.result), previewing: false });
        reader.onerror = () => mark(entry.id, { previewing: false });
        reader.readAsDataURL(file);
      }
    }
    if (accepted.length === 0) return;
    if (!multiple) for (const replaced of held.current) if (replaced.uploaded) takeBack(replaced.uploaded);
    setStaged((current) => multiple ? [...current, ...accepted] : accepted);
    if (!enabled) return;
    for (const { id } of accepted) upload(id).catch((cause) => setError(uploadFailure(cause)));
  }, [enabled, mark, setStaged, multiple, upload, takeBack]);

  const deliver = useCallback(async () => {
    if (!enabled && held.current.length) return { ok: false, error: "This experience accepts text. Your attachments are kept for another agent." };
    if (entry.retired) return { ok: false };
    const uploaded = [];
    setError(null);
    for (const { id } of held.current) {
      if (entry.retired) return { ok: false };
      const queued = held.current.find((candidate) => candidate.id === id);
      if (!queued) continue;
      if (queued.uploaded) {
        uploaded.push(queued.uploaded);
        continue;
      }
      try {
        const stored = await upload(id);
        if (entry.retired) return { ok: false };
        if (stored) uploaded.push(stored);
      } catch (cause) {
        const words = uploadFailure(cause);
        setError(words);
        return { ok: false, error: words };
      }
    }
    return { ok: true, files: uploaded };
  }, [enabled, entry, upload]);

  const commit = useCallback((files) => {
    const sent = new Set(files.map((file) => file.id));
    setStaged((current) => current.filter((entry) => !entry.uploaded || !sent.has(entry.uploaded.id)));
  }, [setStaged]);

  const drop = useMemo(() => ({
    enter(event) {
      if (!enabled || !Array.from(event.dataTransfer?.types ?? []).includes("Files")) return;
      depth.current += 1;
      setDropActive(true);
    },
    over(event) {
      if (enabled) event.preventDefault();
    },
    leave() {
      depth.current = Math.max(0, depth.current - 1);
      if (depth.current === 0) setDropActive(false);
    },
    drop(event) {
      event.preventDefault();
      depth.current = 0;
      setDropActive(false);
      if (enabled) acceptFiles(filesFromTransfer(event.dataTransfer));
    },
  }), [enabled, acceptFiles]);

  return {
    canAdd: enabled,
    staged,
    error,
    dropActive,
    acceptFiles,
    acceptPaste(event) {
      if (!enabled) return;
      const files = filesFromTransfer(event.clipboardData);
      if (files.length === 0) return;
      event.preventDefault();
      acceptFiles(files);
    },
    remove: (id) => {
      const removed = held.current.find((candidate) => candidate.id === id);
      setStaged((current) => current.filter((candidate) => candidate.id !== id));
      if (removed?.uploaded) takeBack(removed.uploaded);
    },
    retry: (id) => {
      if (!enabled || entry.uploads.has(id)) return;
      setError(null);
      upload(id).catch((cause) => setError(uploadFailure(cause)));
    },
    deliver,
    commit,
    dismissError: () => setError(null),
    drop,
  };
}

/**
 * One staged file, the same tile as the web's: its picture, or its icon, name and size. A file uploads from the moment
 * it is picked; `attachmentTileState` (shared with the web) says what the tile shows. While it uploads the tile is
 * dimmed under a bar along its bottom edge; when it lands the bar fills and the dimming fades out; when it fails the
 * tile is outlined and carries Retry. A picture whose preview is still being read stays empty rather than naming
 * itself first. Remove stays on the corner in every state.
 */
export function AttachmentTile({ file, onRemove, onRetry = null }) {
  const tile = attachmentTileState({ uploading: file.uploading, percent: file.percent, failed: file.failed, uploaded: Boolean(file.uploaded), picture: Boolean(file.preview), previewing: Boolean(file.previewing) });
  const { phase, percent } = tile;
  return html`
    <span class="attachment" data-attachment=${file.name} data-attachment-tile=${file.preview ? "image" : "file"} data-upload-phase=${phase === "staged" ? undefined : phase} data-upload-failed=${phase === "failed" ? "" : undefined} title=${`${file.name} · ${formatFileSize(file.sizeBytes)}`}>
      ${tile.face === "picture"
        ? html`<img class="attachment-picture" src=${file.preview} alt=${file.name} />`
        : tile.face === "blank" ? null
        : html`<span class="attachment-file"><${Icon} name="lucide-file-text" size=${20} /><span>${file.name}</span><small>${formatFileSize(file.sizeBytes)}</small></span>`}
      ${phase !== "staged" ? html`
        <span class="attachment-progress" aria-hidden="true" data-upload-percent=${phase === "uploading" ? percent : undefined}>
          ${percent !== null ? html`<span class="attachment-bar"><span class=${percent > 0 ? undefined : "is-waiting"} style=${percent > 0 ? `width:${percent}%` : undefined}></span></span>` : null}
        </span>
      ` : null}
      ${phase === "uploading" ? html`<span role="status" class="visually-hidden">${t("Uploading {name}, {percent} percent complete", { name: file.name, percent })}</span>` : null}
      ${phase === "failed" ? html`
        <span class="attachment-failed">
          ${onRetry ? html`<button type="button" class="ui-button" data-variant="outline" data-size="icon-sm" aria-label=${t("Try {name} again", { name: file.name })} data-tooltip=${t("Try again")} onClick=${onRetry}><${Icon} name="lucide-rotate-cw" size=${12} /></button>` : null}
          <span role="status">${t("Not uploaded.")}</span>
        </span>
      ` : null}
      ${onRemove ? html`<button type="button" class="attachment-remove" aria-label=${t("Remove {name}", { name: file.name })} data-tooltip=${t("Remove")} onClick=${onRemove}><${Icon} name="lucide-x" size=${12} /></button>` : null}
    </span>
  `;
}

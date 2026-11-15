import { formatResultBytes as formatBytes, resultCardMeta, resultKindLabel as kindLabel } from "./web-chat-artifacts.mjs";
import { html, useEffect, useRef, useState } from "htm/preact/standalone";
import { app, artifacts as bridge, auth, on } from "./bridge.mjs";
import { openDockDocument } from "./dock.mjs";
import { Icon, Spinner } from "./icons.mjs";
import { toolFamily } from "./thread.mjs";
import { t } from "./i18n.mjs";
import { StatePanel } from "./parts.mjs";

const images = new Map();
const lists = new Map();
const listeners = new Set();
const NONE = [];
let accountEpoch = 0;
let accountGeneration;
void auth.state().then(({ generation }) => { accountGeneration ??= generation; }, () => {});
on("auth:changed", ({ generation }) => {
  if (generation === accountGeneration && generation !== undefined) return;
  accountGeneration = generation;
  accountEpoch += 1;
  images.clear();
  lists.clear();
  listeners.forEach((listener) => listener());
});

const CHAT_DOCUMENTS_WARMED = 4;

/** A size in the units a person reads, and what kind of thing an artifact is: the rules the web shares. */
export { formatBytes, kindLabel };

/** A picture as something an `img` can show. Loaded once per file and kept for the life of the window. */
export function loadImage(source) {
  if (source.data && /^image\/[a-z0-9.+-]+$/i.test(source.mediaType ?? "")) return Promise.resolve(`data:${source.mediaType};base64,${source.data}`);
  const key = source.fileId ?? source.url ?? source.data;
  if (!images.has(key)) {
    const epoch = accountEpoch;
    const loading = bridge.image({ source }).then((answer) => {
      if (epoch !== accountEpoch) throw new Error("The account changed. Open this image again.");
      return answer.dataUrl;
    });
    loading.catch(() => { if (images.get(key) === loading) images.delete(key); });
    images.set(key, loading);
  }
  return images.get(key);
}

/**
 * The one way anything is opened to read: a chat's artifact or file, a
 * Library artifact, a Drive file, a meeting note. It shows in the window's
 * panel, in the reader for its kind. `label` names the tab until the document
 * names itself; `chat`, `replace` and `toggle` are `openDockDocument`'s.
 */
export function openDocument(source, { label = "", ...options } = {}) {
  const known = source.artifactId ? [...lists.values()].flat().find((artifact) => artifact.artifactId === source.artifactId) : null;
  const listed = source.listedVersion ?? known?.version;
  openDockDocument(listed && source.version === undefined ? { ...source, listedVersion: listed } : source, label || known?.name || source.name || "", options);
}

/** Starts reading these listed documents, so opening one shows it at once. */
export function warmDocuments(documents) {
  bridge.warm?.({ documents })?.catch(() => {});
}

/** The same for rows of the Library's own list. */
export function warmLibraryDocuments(rows) {
  warmDocuments(rows.filter((row) => row.available).map(({ id, currentVersion, name, mediaType, sizeBytes }) => ({ artifactId: id, version: currentVersion, name, mediaType, sizeBytes })));
}

/** Observes existing artifact refreshes and successful document saves. */
export function onArtifactChange(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** A committed save refreshes document consumers even when there is no chat. */
export function refreshAfterSave(chatId) {
  listeners.forEach((listener) => listener());
  // Library is a document context, not a real thread with an artifact list.
  return chatId === "library" ? Promise.resolve() : refreshArtifacts(chatId);
}

/** The artifacts last read for a chat, oldest first. */
export function chatArtifacts(chatId) {
  return lists.get(chatId) ?? NONE;
}

/** Reads a chat's artifacts again and tells everything showing them. */
export async function refreshArtifacts(chatId) {
  const epoch = accountEpoch;
  const list = await bridge.list({ chatId });
  if (epoch !== accountEpoch) return NONE;
  lists.set(chatId, list);
  listeners.forEach((listener) => listener());
  warmDocuments(list.slice(-CHAT_DOCUMENTS_WARMED).map(({ artifactId, version, name, mediaType, sizeBytes }) => ({ artifactId, version, name, mediaType, sizeBytes })));
  return list;
}

export function useArtifactList(chatId) {
  const [, redraw] = useState(0);
  useEffect(() => {
    const listener = () => redraw((count) => count + 1);
    return onArtifactChange(listener);
  }, []);
  return chatArtifacts(chatId);
}

const SAVING_FAMILIES = new Set(["write", "edit"]);

/** How many finished tool calls in a thread could have saved an artifact: the event a running turn gives us. */
export function artifactSaves(items) {
  return items.filter((item) => item.kind === "tool" && item.outcome !== undefined && (SAVING_FAMILIES.has(toolFamily(item.name, item.args)) || /artifact|publish/i.test(item.name ?? ""))).length;
}

/** What in `next` is new or changed since `before` (id to version), oldest first, so the newest ends up on screen. */
export function freshArtifacts(before, next) {
  return next.filter((artifact) => before.get(artifact.artifactId) !== artifact.version).sort((a, b) => a.publishedAt.localeCompare(b.publishedAt));
}

/**
 * A chat's artifacts, read when the chat opens, each time a call in the running turn may have saved one, when the
 * turn ends, and when this Mac saved what a turn of one of its own chats delivered. What is new opens in the panel as
 * it appears, each in a tab, the newest on screen.
 */
export function useChatArtifacts(chat, thread) {
  const list = useArtifactList(chat.id);
  const running = thread.status === "running" || thread.status === "provisioning";
  const saves = artifactSaves(thread.items);
  const was = useRef(null);
  const [delivered, setDelivered] = useState(0);
  useEffect(() => on("artifacts:saved", (event) => { if (event?.chatId === chat.id) setDelivered((count) => count + 1); }), [chat.id]);
  useEffect(() => {
    if (!chat.sessionId && !chat.local) return undefined;
    const first = was.current === null;
    const ended = !first && was.current.running && !running;
    const saved = !first && was.current.saves !== saves;
    const arrived = !first && was.current.delivered !== delivered;
    was.current = { running, saves, delivered };
    if (!first && !ended && !saved && !arrived) return undefined;
    let live = true;
    const before = new Map(chatArtifacts(chat.id).map((artifact) => [artifact.artifactId, artifact.version]));
    refreshArtifacts(chat.id).then((next) => {
      if (!live || first || chat.readOnly) return;
      for (const artifact of freshArtifacts(before, next)) openDocument({ artifactId: artifact.artifactId, version: artifact.version }, { agent: true, chat });
    }, () => {});
    return () => { live = false; };
  }, [chat.id, chat.sessionId, chat.local, running, saves, delivered]);
  return list;
}

function ChipThumb({ artifact }) {
  const [url, setUrl] = useState(null);
  useEffect(() => {
    let live = true;
    setUrl(null);
    loadImage({ artifactId: artifact.artifactId, version: artifact.version, mediaType: artifact.mediaType, name: artifact.name }).then((data) => { if (live) setUrl(data); }, () => {});
    return () => { live = false; };
  }, [artifact.artifactId, artifact.version]);
  return url ? html`<img class="artifact-card-thumb" src=${url} alt="" />` : html`<${Icon} name="lucide-image" size=${16} />`;
}

let appBaseRead = null;

/** The app's web address, for the Library results links name (`<appBase>/library/results/<id>`); null until known. */
export function useAppBase() {
  const [appBase, setAppBase] = useState(null);
  useEffect(() => {
    let live = true;
    appBaseRead ??= app.info?.().then((info) => info?.appBase ?? null, () => null) ?? Promise.resolve(null);
    appBaseRead.then((base) => { if (live) setAppBase(base); });
    return () => { live = false; };
  }, []);
  return appBase;
}

function stripOpen(item) {
  if (item.source === "saved") openDocument({ artifactId: item.artifactId, version: item.version });
  else openDocument({ platformArtifactId: item.resultId, name: item.name ?? "" }, { label: item.name ?? t("Result") });
}

/**
 * The results under a turn that saved or linked them: one Result card each, the full width of the reading column with
 * one hairline, a picture's thumbnail or its kind's glyph, the name in the ink and its kind and size muted under it. A
 * card opens its result in Preview.
 */
export function ArtifactStrip({ items }) {
  return html`
    <div class="line">
      <div class="artifact-strip" data-artifact-strip role="list" aria-label=${t("Files")}>
        ${items.map((item) => {
          const name = item.name ?? t("Result");
          const id = item.source === "saved" ? item.artifactId : item.resultId;
          const meta = resultCardMeta(item, t);
          return html`<button key=${id} type="button" role="listitem" class="artifact-card" data-artifact=${id} aria-label=${t("Open {name} in Preview", { name })} onClick=${() => stripOpen(item)}>
            <span class="artifact-card-mark">${item.thumbnail ? html`<${ChipThumb} artifact=${item.artifact} />` : html`<${Icon} name=${item.icon} size=${16} />`}</span>
            <span class="artifact-card-text">
              <span class="artifact-card-name">${name}</span>
              ${meta ? html`<span class="artifact-card-meta">${meta}</span>` : null}
            </span>
            <span class="artifact-card-open"><${Icon} name="lucide-panel-right" size=${14} /></span>
          </button>`;
        })}
      </div>
    </div>
  `;
}

const NAMED = /\.[A-Za-z0-9]{1,8}$/;

/** A file chip's label: its own name when that names a file, else the platform's name for it once known. */
function useFileName(item) {
  const fileId = item.source?.fileId;
  const [known, setKnown] = useState(null);
  useEffect(() => {
    if (!fileId || NAMED.test(item.name ?? "")) return undefined;
    let live = true;
    bridge.fileName({ fileId }).then((found) => { if (live && found?.name) setKnown(found.name); }, () => {});
    return () => { live = false; };
  }, [fileId, item.name]);
  return known ?? item.name;
}

function FileChip({ item: given }) {
  const name = useFileName(given);
  const item = name === given.name ? given : { ...given, name, source: { ...given.source, name } };
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const save = (event) => {
    event.stopPropagation();
    setSaving(true);
    setError(null);
    bridge.save({ source: item.source }).catch((cause) => setError(cause.message || t("This file could not be downloaded. Try again."))).finally(() => setSaving(false));
  };
  return html`
    <span class="file-chip" data-media=${item.type}>
      <button type="button" class="file-open" aria-label=${t("Open {name}", { name: item.name })} onClick=${() => openDocument(item.source)}>
        <${Icon} name="file" size=${15} />
        <span class="file-name">${item.name}</span>
        ${item.sizeBytes ? html`<span class="file-size">${formatBytes(item.sizeBytes)}</span>` : null}
      </button>
      <button type="button" class="file-save" aria-label=${t("Download {name}", { name: item.name })} data-tooltip=${t("Download")} disabled=${saving} onClick=${save}>${saving ? html`<${Spinner} />` : "↓"}</button>
      ${error ? html`<${StatePanel} kind="error" inline>${error}</${StatePanel}>` : null}
    </span>
  `;
}

function Thumb({ item }) {
  const [state, setState] = useState({ url: null, failed: false });
  const key = item.source.fileId ?? item.source.url ?? item.source.data;
  useEffect(() => {
    let live = true;
    setState({ url: null, failed: false });
    loadImage(item.source).then((url) => { if (live) setState({ url, failed: false }); }, () => { if (live) setState({ url: null, failed: true }); });
    return () => { live = false; };
  }, [key]);
  if (state.failed) return html`<${FileChip} item=${item} />`;
  return html`
    <button type="button" class="thumb" aria-label=${t("Open image preview")} onClick=${() => openDocument(item.source)}>
      ${state.url ? html`<img src=${state.url} alt=${item.name} />` : html`<span class="thumb-wait"><${Spinner} /></span>`}
    </button>
  `;
}

/** The pictures and files a message carries: pictures as thumbnails, everything else as a chip that opens or downloads. */
export function MediaTiles({ media, mine = false }) {
  if (!media?.length) return null;
  return html`
    <div class=${`media-tiles ${mine ? "media-mine" : ""}`}>
      ${media.map((item, index) => (item.type === "image" ? html`<${Thumb} key=${index} item=${item} />` : html`<${FileChip} key=${index} item=${item} />`))}
    </div>
  `;
}

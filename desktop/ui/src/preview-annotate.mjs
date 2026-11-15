import { html, useCallback, useEffect, useRef, useState } from "htm/preact/standalone";
import { artifacts as bridge, on } from "./bridge.mjs";
import { Icon, Spinner } from "./icons.mjs";
import { Button, IconButton } from "./parts.mjs";
import { Composer } from "./composer.mjs";
import { afterSelect, hasContent, renumber, targetLabel } from "./annotation-model.mjs";
import { t } from "./i18n.mjs";
import { composerVerbsIn } from "./web-composer-plan.mjs";

const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);

function pageName(view) {
  try {
    return decodeURIComponent(new URL(view.url).pathname.replace(/^\/+/, "")) || view.title || "Preview";
  } catch {
    return view.title || "Preview";
  }
}

/**
 * Annotation of a page in the Preview, as the web preview does it: the web's
 * picker inside the page outlines and numbers what the person points at, and
 * this keeps the comments and sends them to the agent with a marked-up picture.
 */
export function usePreviewAnnotation({ view, chat, active: shown = true }) {
  const [active, setActive] = useState(false);
  const [annotations, setAnnotations] = useState([]);
  const [openId, setOpenId] = useState(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState(null);
  const [captured, setCaptured] = useState(null);
  const [capturing, setCapturing] = useState(false);
  const [sent, setSent] = useState(null);
  const state = useRef({ annotations, openId, active, artifact: null, doc: null, pageKey: null });
  const sendingRef = useRef(false);
  sendingRef.current = sending;
  const artifact = view?.artifactId && Number.isSafeInteger(view.version) ? { id: view.artifactId, revision: view.version } : null;
  const pageKey = view?.kind === "site" && Boolean(chat.sessionId) && !chat.readOnly ? view.url : null;
  const available = Boolean(pageKey) && shown;
  state.current = { ...state.current, annotations, openId, active, artifact, pageKey };

  useEffect(() => {
    setActive(false);
    setAnnotations([]);
    setOpenId(null);
    setError(null);
    setCaptured(null);
    state.current.doc = null;
  }, [pageKey]);

  const post = useCallback((message) => (pageKey ? bridge.annotatePost({ url: pageKey, message }).catch(() => false) : Promise.resolve(false)), [pageKey]);

  useEffect(() => {
    if (pageKey) void post({ type: active && shown ? "enable" : "disable" });
  }, [active, shown, pageKey]);

  const settle = useCallback((list, id) => {
    const open = id ? list.find((entry) => entry.id === id) : null;
    if (!open) return list;
    if (!hasContent(open)) {
      for (const selection of open.selections) void post({ type: "remove", id: selection.id });
      return renumber(list.filter((entry) => entry.id !== open.id));
    }
    return list.map((entry) => (entry.id === open.id ? { ...entry, committed: true } : entry));
  }, [post]);

  const closeCard = useCallback(() => {
    setAnnotations((list) => settle(list, state.current.openId));
    setOpenId(null);
  }, [settle]);

  useEffect(() => on("artifacts:annotation", (message) => {
    const now = state.current;
    if (message.page !== now.pageKey) return;
    if (message.type === "ready") {
      if (now.active) {
        if (message.doc && now.doc && message.doc !== now.doc && now.annotations.length) void post({ type: "adopt", selections: now.annotations.flatMap((entry) => entry.selections) });
        if (message.doc) state.current.doc = message.doc;
      }
      return;
    }
    if (!now.active || sendingRef.current) return;
    if (message.type === "select") {
      const next = afterSelect(now.annotations, now.openId, message.selection, message.additive, now.artifact);
      for (const id of next.dropped) void post({ type: "remove", id });
      setAnnotations(renumber(next.list));
      setOpenId(next.openId);
      setCaptured(null);
    } else if (message.type === "reopen") {
      const owner = now.annotations.find((entry) => entry.selections.some((selection) => selection.id === message.id));
      if (!owner) return;
      if (now.openId && now.openId !== owner.id) setAnnotations((list) => settle(list, now.openId));
      setOpenId(owner.id);
    } else if (message.type === "exit") {
      if (now.openId) closeCard();
      else setActive(false);
    }
  }), [settle, closeCard, post]);

  useEffect(() => {
    if (!pageKey) return;
    for (const entry of annotations) {
      for (const selection of entry.selections) void post({ type: "number", id: selection.id, number: hasContent(entry) ? entry.number : null });
    }
    const open = annotations.find((entry) => entry.id === openId);
    void post({ type: "active-selections", ids: open ? open.selections.map((selection) => selection.id) : [] });
  }, [annotations, openId, pageKey]);

  useEffect(() => {
    if (!available) return undefined;
    const onKey = (event) => {
      if ((event.metaKey || event.ctrlKey) && event.key === "." && !sendingRef.current) {
        event.preventDefault();
        setActive((on) => !on);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [available]);

  const update = (id, change) => setAnnotations((list) => list.map((entry) => (entry.id === id ? { ...entry, ...change(entry) } : entry)));

  const remove = (id) => {
    const entry = state.current.annotations.find((item) => item.id === id);
    for (const selection of entry?.selections ?? []) void post({ type: "remove", id: selection.id });
    setAnnotations((list) => renumber(list.filter((item) => item.id !== id)));
    if (state.current.openId === id) setOpenId(null);
    setCaptured(null);
  };

  const discard = () => {
    void post({ type: "clear" });
    setAnnotations([]);
    setOpenId(null);
    setCaptured(null);
    setError(null);
  };

  const capture = async () => {
    setCapturing(true);
    setError(null);
    const open = state.current.openId;
    if (open) closeCard();
    try {
      await post({ type: "freeze", frozen: true });
      await new Promise((resolve) => setTimeout(resolve, 80));
      setCaptured((await bridge.annotateCapture({ url: pageKey })).dataUrl);
    } catch (cause) {
      setError(cause.message || t("The page could not be captured."));
    } finally {
      await post({ type: "freeze", frozen: false });
      setCapturing(false);
    }
  };

  const send = async () => {
    const list = settle(state.current.annotations, state.current.openId);
    setAnnotations(list);
    setOpenId(null);
    if (list.length === 0 || !list.every(hasContent)) return;
    setSending(true);
    setError(null);
    try {
      await post({ type: "freeze", frozen: true });
      await new Promise((resolve) => setTimeout(resolve, 80));
      const screenshot = captured ?? await bridge.annotateCapture({ url: pageKey }).then((shot) => shot.dataUrl, () => null);
      await bridge.annotateSend({
        sessionId: chat.sessionId,
        annotations: list.map((entry) => ({ text: entry.text, selections: entry.selections, ...(entry.artifact ? { artifact: entry.artifact } : {}), images: entry.images.map(({ name, mediaType, bytes }) => ({ name, mediaType, bytes })) })),
        request: "",
        screenshot,
      });
      void post({ type: "clear" });
      setAnnotations([]);
      setCaptured(null);
      setActive(false);
      setSent(list.length);
      setTimeout(() => setSent(null), 3000);
    } catch (cause) {
      setError(cause.message || t("The review couldn't be sent."));
    } finally {
      await post({ type: "freeze", frozen: false });
      setSending(false);
    }
  };

  return {
    available, active, sending, count: annotations.length, sent,
    toggle: () => { if (!sending) setActive((on) => !on); },
    bar: available && active ? html`<${AnnotationBar}
      url=${pageName(view)} annotations=${annotations} openId=${openId} sending=${sending} capturing=${capturing} captured=${captured} error=${error}
      onOpen=${(id) => { if (state.current.openId && state.current.openId !== id) setAnnotations((list) => settle(list, state.current.openId)); setOpenId(id); }}
      onText=${(id, text) => update(id, () => ({ text }))}
      onImages=${(id, images) => update(id, (entry) => ({ images: [...entry.images, ...images] }))}
      onRemoveImage=${(id, index) => update(id, (entry) => ({ images: entry.images.filter((_, at) => at !== index) }))}
      onCommit=${closeCard} onRemove=${remove} onDiscard=${discard} onExit=${() => { closeCard(); setActive(false); }}
      onCapture=${capture} onSend=${send} onOriginal=${(enabled) => post({ type: "original-view", enabled })}
    />` : null,
  };
}

async function readImages(files) {
  const images = [];
  for (const file of files) {
    if (!IMAGE_TYPES.has(file.type)) continue;
    images.push({ name: file.name || "image.png", mediaType: file.type, bytes: new Uint8Array(await file.arrayBuffer()), url: URL.createObjectURL(file) });
  }
  return images;
}

function CommentCard({ annotation, sending, onText, onImages, onRemoveImage, onCommit, onRemove, onSendNow }) {
  const editing = annotation.committed;
  const pictures = annotation.images.length > 0;
  const addImages = async (files) => {
    const images = await readImages(files);
    if (images.length) onImages(annotation.id, images);
  };
  return html`
    <div class="annotation-card" role="group" aria-label=${t("Comment on {value}", { value: annotation.selections.map(targetLabel).join(", ") })} data-annotation-card
      onDragOver=${(event) => { if (event.dataTransfer.types.includes("Files")) event.preventDefault(); }}
      onDrop=${(event) => { if (event.dataTransfer.files.length) { event.preventDefault(); void addImages([...event.dataTransfer.files]); } }}
      onPasteCapture=${(event) => { const files = [...event.clipboardData.files].filter((file) => IMAGE_TYPES.has(file.type)); if (files.length) { event.preventDefault(); event.stopPropagation(); void addImages(files); } }}>
      ${pictures ? html`<div class="annotation-images">${annotation.images.map((image, index) => html`
        <span key=${index} class="annotation-image"><img src=${image.url} alt=${image.name} /><${IconButton} icon="lucide-x" size="icon-sm" variant="secondary" label=${t("Remove {name}", { name: image.name })} onClick=${() => onRemoveImage(annotation.id, index)} /></span>
      `)}</div>` : null}
      <${Composer} compact value=${annotation.text} onChange=${(text) => onText(annotation.id, text)} busy=${sending} placeholder=${t("Add a comment…")}
        focusKey=${`${annotation.id}:${annotation.selections.length}`}
        onSend=${(text, files, mode, secrets, verb) => { if (verb === "send") onSendNow(); else onCommit(); }}
        target=${{ label: `${annotation.number} · ${annotation.selections.map(targetLabel).join(", ")}`, onRemove: editing && !sending ? () => onRemove(annotation.id) : null }}
        verbs=${editing ? composerVerbsIn("annotation", t, { editing: true, content: pictures }) : composerVerbsIn("annotation", t, { content: pictures })} />
    </div>
  `;
}

function AnnotationBar({ url, annotations, openId, sending, capturing, captured, error, onOpen, onText, onImages, onRemoveImage, onCommit, onRemove, onDiscard, onExit, onCapture, onSend, onOriginal }) {
  const [original, setOriginal] = useState(false);
  const open = annotations.find((entry) => entry.id === openId) ?? null;
  const complete = annotations.length > 0 && annotations.every(hasContent);
  const hold = (enabled) => { setOriginal(enabled); onOriginal(enabled); };
  return html`
    <div class="annotation-bar" data-annotation-bar>
      ${open ? html`<${CommentCard} key=${open.id} annotation=${open} sending=${sending} onText=${onText} onImages=${onImages} onRemoveImage=${onRemoveImage} onCommit=${onCommit} onRemove=${onRemove} onSendNow=${onSend} />`
        : annotations.length === 0 ? html`<p class="annotation-hint" role="status">${t("Click an element to comment on it. Shift-click to add more, drag over an area, or select text.")}</p>` : null}
      ${annotations.length > 0 && !open ? html`
        <ol class="annotation-list" aria-label=${t("Comments")}>
          ${annotations.map((entry) => html`
            <li key=${entry.id}>
              <button type="button" class="annotation-list-item" onClick=${() => onOpen(entry.id)}>
                <span class="annotation-number">${entry.number}</span>
                <span class="annotation-list-target">${entry.selections.map(targetLabel).join(", ")}</span>
                <span class="annotation-list-text">${entry.text || (entry.images.length ? t(entry.images.length === 1 ? "{count} picture" : "{count} pictures", { count: entry.images.length }) : "")}</span>
              </button>
            </li>
          `)}
        </ol>
      ` : null}
      ${error ? html`<p class="annotation-error" role="alert">${error} <${Button} variant="secondary" size="sm" onClick=${onSend}>${t("Try again")}</${Button}></p>` : null}
      <div class="annotation-toolbar" data-annotation-toolbar>
        <span class="annotation-tools">
          <${IconButton} icon="lucide-log-out" size="icon-sm" label=${t("Exit annotation mode")} disabled=${sending} onClick=${onExit} />
          <${IconButton} icon="lucide-trash-2" size="icon-sm" label=${t("Discard annotations")} disabled=${sending || annotations.length === 0} onClick=${onDiscard} />
        </span>
        <span class="annotation-status">${original ? t("Original") : t("Annotating")} • ${url}</span>
        <span class="annotation-tools">
          ${captured ? html`<img class="annotation-thumb" src=${captured} alt=${t("Captured page with comment marks")} />` : null}
          ${capturing ? html`<${Spinner} />` : html`<${IconButton} icon="lucide-camera" size="icon-sm" label=${t("Capture marker diagram")} disabled=${sending || annotations.length === 0} onClick=${onCapture} />`}
          <${IconButton} icon="lucide-eye" size="icon-sm" label=${t("Hold to view original")} aria-pressed=${original} disabled=${sending}
            onPointerDown=${(event) => { event.currentTarget.setPointerCapture(event.pointerId); hold(true); }} onPointerUp=${() => hold(false)} onPointerCancel=${() => hold(false)} onBlur=${() => hold(false)} />
          <${Button} size="sm" class="annotation-send" disabled=${!complete || sending} onClick=${onSend} data-annotation-send>
            <${Icon} name="lucide-send" size=${13} />${sending ? t("Sending…") : annotations.length ? t("Send {count}", { count: annotations.length }) : t("Send")}
          </${Button}>
        </span>
      </div>
    </div>
  `;
}

import { html, useEffect, useRef, useState } from "htm/preact/standalone";
import { createViewBridge, pluginScriptViewDocument, pluginViewDocument, PLUGIN_VIEW_ACTION_COPY as copy, pluginViewActionError } from "./web-plugins.mjs";
import { Button, Field, StatePanel, Textarea } from "./parts.mjs";
import { Spinner } from "./icons.mjs";
import { t } from "./i18n.mjs";

const randomToken = (bytes) => [...crypto.getRandomValues(new Uint8Array(bytes))].map((value) => value.toString(16).padStart(2, "0")).join("");

/**
 * A scripted plugin view (F65), as the web's PluginScriptFrame: `sandbox="allow-scripts"` without same-origin (an
 * opaque origin, none of this window's storage, no network by its policy), talking only to this host through
 * `createViewBridge`, which answers only this frame's own messages and only granted reads, each authorized again by
 * the platform through `read`.
 */
function PluginScriptFrame({ view, appearance, read }) {
  const frame = useRef(null);
  const keys = useRef(null);
  const identity = `${view.plugin_id}:${view.revision_id}:${view.id}`;
  if (!keys.current || keys.current.identity !== identity) keys.current = { identity, channel: `v${randomToken(12)}`, nonce: randomToken(16) };
  const readRef = useRef(read);
  readRef.current = read;
  const { channel, nonce } = keys.current;
  useEffect(() => {
    const bridge = createViewBridge({ channel, view, read: (capability) => readRef.current(capability) });
    const listen = (event) => {
      const target = frame.current?.contentWindow ?? null;
      void bridge.handle({ source: event.source, origin: event.origin, data: event.data }, target).then((reply) => { if (reply && target) target.postMessage(reply, "*"); });
    };
    window.addEventListener("message", listen);
    return () => window.removeEventListener("message", listen);
  }, [channel, identity]);
  const srcdoc = pluginScriptViewDocument(view, { channel, nonce, appearance });
  return html`<iframe ref=${frame} key=${identity} title=${view.title} srcdoc=${srcdoc} sandbox="allow-scripts" referrerpolicy="no-referrer" data-plugin-view-scripted style="width:100%;border:0;min-height:0;flex:1" />`;
}

export function PluginViewFrame({ view, active = true, onAction, read }) {
  const [appearance, setAppearance] = useState({});
  useEffect(() => {
    const read = () => {
      const style = getComputedStyle(document.documentElement);
      setAppearance({ ink: style.getPropertyValue("--ast-ink"), canvas: style.getPropertyValue("--ast-canvas"), line: style.getPropertyValue("--ast-line"), font: getComputedStyle(document.body ?? document.documentElement).fontFamily || style.fontFamily });
    };
    read();
    const observer = new MutationObserver(read);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "style", "data-theme"] });
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    media.addEventListener("change", read);
    return () => { observer.disconnect(); media.removeEventListener("change", read); };
  }, []);
  if (!active) return null;
  if (view.script) {
    if (typeof view.read_only !== "boolean" || view.origin !== "third_party") return html`<${StatePanel} kind="error">${t("This plugin view could not be displayed.")}</${StatePanel}>`;
    if (typeof read !== "function") return html`<${StatePanel} kind="empty" inline>${t(copy.unavailable)}</${StatePanel}>`;
    try { pluginScriptViewDocument(view, { channel: "vcheck0000", nonce: "0".repeat(32) }); }
    catch { return html`<${StatePanel} kind="error">${t("This plugin view could not be displayed.")}</${StatePanel}>`; }
    return html`<div style="display:flex;flex-direction:column;height:100%;width:100%;min-height:0"><${PluginScriptFrame} view=${view} appearance=${appearance} read=${read} /></div>`;
  }
  let srcdoc;
  try {
    if (typeof view.read_only !== "boolean" || view.origin !== "third_party") throw new Error("Unsupported view protocol");
    srcdoc = pluginViewDocument(view, view.values, appearance);
  } catch {
    return html`<${StatePanel} kind="error">${t("This plugin view could not be displayed.")}</${StatePanel}>`;
  }
  return html`<div style="display:flex;flex-direction:column;height:100%;width:100%;min-height:0">
    <iframe key=${`${view.plugin_id}:${view.revision_id}:${view.id}`} title=${view.title} srcdoc=${srcdoc} sandbox="" referrerpolicy="no-referrer" style="width:100%;border:0;min-height:0;flex:1" />
    ${!view.read_only && view.actions?.length ? html`<div class="plugin-flat-section" style="padding:var(--pad-lg);max-height:50%;overflow:auto;flex-shrink:0">
      ${onAction ? view.actions.map(action => html`<${PluginViewActionForm} key=${`${view.revision_id}:${action.id}`} action=${action} invoke=${onAction} />`)
        : html`<${StatePanel} kind="empty" inline>${t(copy.unavailable)}</${StatePanel}>`}
    </div>` : null}
  </div>`;
}

function PluginViewActionForm({ action, invoke }) {
  const [input, setInput] = useState(action.input);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState(null);
  const generation = useRef(0);
  const attempt = useRef(null);
  useEffect(() => () => { generation.current++; }, []);
  const submit = async () => {
    if (busy) return;
    const current = generation.current;
    const fingerprint = JSON.stringify(input);
    if (attempt.current?.input !== fingerprint) attempt.current = { input: fingerprint, id: crypto.randomUUID() };
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      await invoke(action, input, attempt.current.id);
      if (current === generation.current) { attempt.current = null; setSaved(true); }
    } catch (cause) {
      if (current === generation.current) setError(pluginViewActionError(cause?.code));
    } finally {
      if (current === generation.current) setBusy(false);
    }
  };
  return html`<form style="display:flex;flex-direction:column;gap:var(--gap-md)" onSubmit=${event => { event.preventDefault(); void submit(); }}>
    ${action.editable.map(field => html`<${Field} key=${field} label=${field.replaceAll("_", " ")}>
      <${Textarea} value=${input[field]} maxLength=${4000} required disabled=${busy} rows=${3}
        onInput=${event => { setInput({ ...input, [field]: event.target.value }); setError(null); setSaved(false); }} />
    </${Field}>`)}
    <${Button} type="submit" variant="secondary" size="sm" disabled=${busy}>${busy ? html`<${Spinner} />${t(copy.working)}` : action.label}</${Button}>
    ${error ? html`<${StatePanel} kind="error" inline>${t(error)}</${StatePanel}>` : saved ? html`<p role="status" class="quiet">${t(copy.saved)}</p>` : null}
  </form>`;
}

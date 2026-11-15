"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createViewBridge, pluginScriptViewDocument, pluginViewDocument, type PluginViewCapability, type ResolvedPluginView } from "@agent/spec/plugin-view";
import { StatePanel } from "@uikit/components/ds";
import { PLUGIN_VIEW_ACTION_COPY } from "@uikit/components/plugins";
import { PluginViewActionForm, type PluginViewActionHandler } from "./plugin-view-actions";

/** A read a scripted view's bridge forwards to the platform, which authorizes it again. */
export type PluginViewRead = (capability: PluginViewCapability) => Promise<unknown>;

function randomToken(bytes: number): string {
  const values = new Uint8Array(bytes);
  crypto.getRandomValues(values);
  return [...values].map((value) => value.toString(16).padStart(2, "0")).join("");
}

/**
 * A scripted plugin view (F65): its document runs in `sandbox="allow-scripts"` without same-origin, so it has an
 * opaque origin, none of this page's cookies or storage, and (by its policy) no network. It talks only to this host,
 * through `createViewBridge`: a message from another window, origin or channel is ignored, and only the capabilities
 * the view declared and was granted are read, each through `read`, which the platform authorizes again.
 */
function PluginScriptFrame({ view, appearance, read }: { view: ResolvedPluginView; appearance: Record<string, string>; read: PluginViewRead }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const keys = useMemo(() => ({ channel: `v${randomToken(12)}`, nonce: randomToken(16) }), [view.plugin_id, view.revision_id, view.id]);
  const readRef = useRef(read);
  readRef.current = read;
  const srcDoc = useMemo(() => pluginScriptViewDocument(view, { ...keys, appearance }), [view, keys, appearance]);
  useEffect(() => {
    const bridge = createViewBridge({ channel: keys.channel, view, read: (capability) => readRef.current(capability) });
    const listen = (event: MessageEvent) => {
      const target = frame.current?.contentWindow ?? null;
      void bridge.handle({ source: event.source, origin: event.origin, data: event.data }, target).then((reply) => { if (reply && target) target.postMessage(reply, "*"); });
    };
    window.addEventListener("message", listen);
    return () => window.removeEventListener("message", listen);
  }, [keys, view]);
  return <iframe ref={frame} key={`${view.plugin_id}:${view.revision_id}:${view.id}`} title={view.title} srcDoc={srcDoc} sandbox="allow-scripts" referrerPolicy="no-referrer" data-plugin-view-scripted className="min-h-0 w-full flex-1 border-0" />;
}

/** A declarative view renders script-free (`sandbox=""`, no messages). A scripted one runs in the script host above.
 * Closing the view removes its document. Interactive controls belong to the host. */
export function PluginViewFrame({ view, active = true, onAction, read }: { view: ResolvedPluginView; active?: boolean; onAction?: PluginViewActionHandler; read?: PluginViewRead }) {
  const [appearance, setAppearance] = useState<Record<string, string>>({});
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
    if (typeof view.read_only !== "boolean" || view.origin !== "third_party") return <StatePanel kind="error">This plugin view could not be displayed.</StatePanel>;
    if (!read) return <StatePanel kind="empty" inline>{PLUGIN_VIEW_ACTION_COPY.unavailable}</StatePanel>;
    try { pluginScriptViewDocument(view, { channel: "vcheck0000", nonce: "0".repeat(32) }); }
    catch { return <StatePanel kind="error">This plugin view could not be displayed.</StatePanel>; }
    return <div className="flex h-full min-h-0 w-full flex-col"><PluginScriptFrame view={view} appearance={appearance} read={read} /></div>;
  }
  let srcDoc: string;
  try {
    if (typeof view.read_only !== "boolean" || view.origin !== "third_party") throw new Error("Unsupported view protocol");
    srcDoc = pluginViewDocument(view, view.values, appearance);
  } catch {
    return <StatePanel kind="error">This plugin view could not be displayed.</StatePanel>;
  }
  return <div className="flex h-full min-h-0 w-full flex-col">
    <iframe key={`${view.plugin_id}:${view.revision_id}:${view.id}`} title={view.title} srcDoc={srcDoc} sandbox="" referrerPolicy="no-referrer" className="min-h-0 w-full flex-1 border-0" />
    {!view.read_only && view.actions?.length ? <div className="flex max-h-64 shrink-0 flex-col gap-4 overflow-y-auto border-t border-line p-4">
      {onAction ? view.actions.map((action) => <PluginViewActionForm key={`${view.revision_id}:${action.id}`} action={action} invoke={onAction} />)
        : <StatePanel kind="empty" inline>{PLUGIN_VIEW_ACTION_COPY.unavailable}</StatePanel>}
    </div> : null}
  </div>;
}

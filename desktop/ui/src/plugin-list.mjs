import { html, useCallback, useEffect, useRef, useState } from "htm/preact/standalone";
import * as bridge from "./bridge.mjs";
import { Spinner } from "./icons.mjs";
import { PluginCard } from "./plugin-card.mjs";
import { Button, Switch } from "./parts.mjs";
import { CONNECT_COPY, PREINSTALLED_COPY, isPreinstalled, listedAsPlugin, pluginIcon, needsYouFirst, parsePluginId, pluginControl, pluginOffLabel, pluginVerb, priceLine, listPrice, catalogText, pluginInitial } from "./web-plugins.mjs";
import { t } from "./i18n.mjs";
import { currentWorkspace, onWorkspaceChanged } from "./thread-actions.mjs";
import { AGENT_LOGOS, CONNECTOR_MARKS } from "./web-logos.mjs";

/** Where a plugin's mark comes from: a harness's own engine mark (Hermes, pi, Codex), the app's own mark when the app
 *  ships one (Gmail, GitHub, Notion), a bundled plugin icon, else the provider's logo; null when there is none. */
export function pluginMarkSrc(plugin) {
  const parsed = parsePluginId(plugin.id);
  if (parsed?.source === "harness" && Object.hasOwn(AGENT_LOGOS, parsed.key)) return AGENT_LOGOS[parsed.key].src;
  const own = parsed ? CONNECTOR_MARKS.find((mark) => mark.name.toLowerCase() === parsed.key)?.src : null;
  const bundled = pluginIcon(plugin.id);
  return own ?? (bundled ? `/assets/web/${bundled.split("/").pop()}` : null) ?? plugin.provider?.logo ?? null;
}

/** A plugin's mark (`pluginMarkSrc`) on its tile, or its initial when there is none or it fails to load. */
export function PluginMark({ plugin, large = false }) {
  const [broken, setBroken] = useState(false);
  const logo = pluginMarkSrc(plugin);
  return html`<span class=${`plugin-mark ${large ? "is-large" : ""} ${logo && !broken ? "has-mark" : ""}`} aria-hidden="true">${logo && !broken
    ? html`<img src=${logo} alt="" onError=${() => setBroken(true)} />`
    : html`<span class="plugin-initial">${pluginInitial(t(plugin.name))}</span>`}</span>`;
}

/** A sign-in's status in place, with Cancel while it waits and Try again once it ended without connecting. */
export function ConnectStatusLine({ status, onCancel, onRetry }) {
  const waiting = status.phase === "connecting";
  return html`<div class=${`plugin-connect-status is-${status.phase}`} role="status" aria-live="polite" data-connect-status=${status.phase}>
    ${waiting ? html`<${Spinner} />` : null}<span>${connectStatusText(status, CONNECT_COPY.finishInBrowser)}</span>
    <${Button} variant="ghost" size="sm" onClick=${waiting ? onCancel : onRetry}>${t(waiting ? CONNECT_COPY.cancel : CONNECT_COPY.tryAgain)}</${Button}>
  </div>`;
}

/** A sign-in's status as one line. `finish` says where to finish it once it has taken a while. */
export function connectStatusText(status, finish) {
  if (status.phase === "cancelled") return t(CONNECT_COPY.cancelled);
  if (status.phase === "failed") return status.message;
  return status.slow ? t(finish) : t(CONNECT_COPY.connecting);
}

/**
 * The one list of plugin cards, in every place a plugin is switched: the Plugins page (`layer` "workspace": Connect
 * or Add, More actions once added), an agent's details ("agent") and a chat's plugins ("session"), where the corner is the
 * plugin's switch and a plugin switched off says so. `readOnly` draws the cards without switches (a chat that has not
 * started yet). `busy` is the id of the plugin being changed. `lines` (a Map by plugin id) replaces a card's own line:
 * on the Plugins page's Needs you, the one thing still to do.
 */
export function PluginList({ plugins, lines = null, layer = "workspace", layers, busy = null, connect = null, readOnly = false, compact = false, label = null, onAdd, onOpen, onSwitch }) {
  return html`
    <ul class=${`market-grid plugin-grid ${compact ? "is-compact" : ""}`} aria-label=${label} data-plugin-layer=${layer}>
      ${needsYouFirst(plugins).map((plugin) => {
        const control = pluginControl(plugin, layer, layers);
        const off = layer === "workspace" ? null : pluginOffLabel(plugin, layer, layers);
        const price = busy === plugin.id && layer === "workspace" && parsePluginId(plugin.id)?.source === "app" ? t("Connecting…") : connect?.id === plugin.id ? connectStatusText(connect, CONNECT_COPY.finishInBrowser) : off ? [priceLine(plugin, t), t(off)].filter(Boolean).join(" · ") : priceText(plugin);
        const on = layer === "workspace" ? control.kind !== "add" : control.kind !== "switch" || control.on;
        // On the Plugins page only a pre-installed view's (or harness's) workspace switch takes the corner.
        const action = layer === "workspace" && control.kind !== "switch" ? undefined
          : readOnly || control.kind !== "switch" ? null
          : busy === plugin.id ? html`<${Spinner} />`
          : html`<${Switch} size="sm" label=${`${t(control.label)}: ${plugin.name}`} data-tooltip=${t(control.label)} checked=${control.on} disabled=${busy !== null} onChange=${(next) => onSwitch?.(plugin, next)} />`;
        return html`<${PluginCard} key=${plugin.id} data-plugin=${plugin.id} mark=${html`<${PluginMark} plugin=${plugin} />`} name=${t(plugin.name)}
          line=${lines?.has(plugin.id) ? catalogText(lines.get(plugin.id), t, t) : catalogText(plugin.description, t, t)} price=${price} on=${on} verb=${pluginVerb(plugin).add === "Connect" ? "connect" : "add"}
          needsYou=${plugin.status === "needs_you"} busy=${busy === plugin.id || (connect?.id === plugin.id && connect.phase === "connecting")} disabled=${busy !== null} action=${action}
          onAdd=${() => onAdd?.(plugin)} onOpen=${() => onOpen?.(plugin)} />`;
      })}
    </ul>
  `;
}

/**
 * Everything added, as one agent (`agentId`) or one chat (`sessionId`) sees it, read from `GET /v1/plugins?view=yours`
 * with that id, and its "Off for this agent / chat" switch (`PUT /v1/plugins/{id}/off`). With neither id it reads the
 * workspace's list, for a chat that has not started.
 */
export function usePluginLayer({ agentId = null, sessionId = null, enabled = true } = {}) {
  const [workspace, setWorkspace] = useState(currentWorkspace());
  const scope = `${workspace}:${agentId ?? ""}:${sessionId ?? ""}`;
  const [state, setState] = useState({ scope, plugins: null, layers: undefined, error: null, loadingMore: false });
  const [busy, setBusy] = useState(null);
  const [failure, setFailure] = useState(null);
  const request = useRef(0);
  const read = useCallback(async (publish) => {
    const plugins = [];
    let layers;
    let cursor = null;
    do {
      const answer = await bridge.plugins.catalog({ view: "yours", agentId, sessionId, cursor });
      plugins.push(...(answer.data ?? []).filter(listedAsPlugin));
      layers = answer.layers ?? layers;
      cursor = answer.next_cursor ?? null;
      if (publish({ plugins: [...plugins], layers, loadingMore: Boolean(cursor) }) === false) return;
    } while (cursor);
    return { plugins, layers };
  }, [workspace, agentId, sessionId]);
  const reload = useCallback(() => {
    if (!enabled) return () => {};
    let live = true;
    const attempt = ++request.current;
    setBusy(null);
    setFailure(null);
    setState((current) => ({ ...current, error: null }));
    read(next => { if (!live || attempt !== request.current) return false; setState({ ...next, scope, error: null }); return true; }).then(() => {}, (cause) => { if (live && attempt === request.current) setState((current) => ({ ...current, scope, plugins: current.scope === scope ? current.plugins ?? [] : [], loadingMore: false, error: cause.message || t("Plugins could not be loaded.") })); });
    return () => { live = false; };
  }, [read, enabled, scope]);
  useEffect(() => {
    let live = true;
    let stopRead = reload();
    const stopWatching = bridge.onRefreshed(["plugins"], () => {
      if (!live) return;
      stopRead();
      stopRead = reload();
    });
    return () => { live = false; stopWatching(); stopRead(); };
  }, [reload]);
  useEffect(() => onWorkspaceChanged(next => {
    request.current++;
    setWorkspace(next);
    setBusy(null);
    setFailure(null);
  }), []);
  useEffect(() => bridge.on("auth:changed", () => {
    request.current++;
    setBusy(null);
    setFailure(null);
    setState({ scope, plugins: null, layers: undefined, error: null, loadingMore: false });
    reload();
  }), [reload]);
  const toggle = async (plugin, on) => {
    if (busy || (!agentId && !sessionId)) return;
    const attempt = ++request.current;
    setBusy(plugin.id);
    setFailure(null);
    try {
      const answer = await bridge.plugins.off({ id: plugin.id, ...(sessionId ? { sessionId } : { agentId }), off: !on });
      if (request.current !== attempt) return;
      setState((current) => {
        const layers = { ...(current.layers ?? {}) };
        if (sessionId) layers.session = { id: sessionId, agent_id: null, agent_plugins_off: [], ...(layers.session ?? {}), plugins_off: answer.plugins_off ?? [], plugins_on: answer.plugins_on ?? layers.session?.plugins_on ?? [] };
        else layers.agent = { id: agentId, ...(layers.agent ?? {}), plugins_off: answer.plugins_off ?? [] };
        return { ...current, layers };
      });
    } catch (cause) {
      if (request.current === attempt) setFailure(cause.message || t("This plugin could not be saved. Try again."));
    } finally {
      if (request.current === attempt) {
        setBusy(null);
        reload();
      }
    }
  };
  const visible = state.scope === scope ? state : { plugins: null, layers: undefined, error: null, loadingMore: false };
  return { ...visible, busy, failure, toggle, reload };
}

/** The price line, with a discounted price's list price struck through after it. */
export function priceText(plugin) {
  const list = listPrice(plugin);
  const tag = isPreinstalled(plugin) ? html`<span data-plugin-preinstalled>${` · ${t(PREINSTALLED_COPY.label)}`}</span>` : null;
  return list ? html`${priceLine(plugin, t)} <s data-plugin-list-price>${list}</s>${tag}` : tag ? html`${priceLine(plugin, t)}${tag}` : priceLine(plugin, t);
}

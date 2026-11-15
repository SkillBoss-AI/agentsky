import { html, useEffect, useLayoutEffect, useRef, useState } from "htm/preact/standalone";
import { Spinner } from "./icons.mjs";
import { openPage } from "./pages.mjs";
import { Popover, Select } from "./parts.mjs";
import { PluginList, usePluginLayer } from "./plugin-list.mjs";
import { PLUGINS_COPY, PLUGIN_USES, matchesPlugin, byUse } from "./web-plugins.mjs";
import { t } from "./i18n.mjs";
import { SearchBox } from "./library-parts.mjs";

/**
 * A chat's plugins, opened from the composer's + › Plugins: every plugin added to the workspace as the one
 * PluginList, each with its "Off for this chat" switch (`sessionId`). Before the chat exists (no `sessionId`) the
 * same list is shown without switches: a new chat starts with everything added. "All plugins" opens the
 * Plugins page.
 */
export function ChatPlugins({ sessionId = null, openRequest = 0, disabled = false }) {
  const [open, setOpen] = useState(false);
  const layer = usePluginLayer({ sessionId, enabled: open });
  const anchor = useRef(null);
  const returnFocus = useRef(null);
  useEffect(() => {
    if (openRequest > 0 && !disabled) {
      returnFocus.current = document.activeElement;
      setOpen(true);
    }
  }, [openRequest]);
  useLayoutEffect(() => {
    if (open) anchor.current?.querySelector("[role=dialog] input")?.focus();
  }, [open]);
  const close = () => {
    setOpen(false);
    if (returnFocus.current?.isConnected) returnFocus.current.focus();
  };
  return html`
    <span class="composer-anchor" ref=${anchor} data-chat-plugins>
      ${open ? html`<${ChatPluginsPanel} sessionId=${sessionId} layer=${layer} onClose=${close} />` : null}
    </span>
  `;
}

function ChatPluginsPanel({ sessionId, layer, onClose }) {
  const [query, setQuery] = useState("");
  const [use, setUse] = useState("");
  const shown = byUse(layer.plugins ?? [], use || null).filter(plugin => matchesPlugin(plugin, query));
  const browse = () => { onClose(); openPage("plugins"); };
  return html`
    <${Popover} label=${t("Plugins")} onClose=${onClose}>
      <div class="popover-head"><strong>${t("Plugins")}</strong></div>
      <div class="chat-plugins-toolbar">
        <${SearchBox} value=${query} onChange=${setQuery} label=${t("Search plugins")} />
        <${Select} class="share-select" aria-label=${t("Filter plugins")} value=${use} onChange=${event => setUse(event.target.value)}>
          ${PLUGIN_USES.map(item => html`<option value=${item.use ?? ""}>${t(item.label)}</option>`)}
        </${Select}>
      </div>
      <div class="popover-body chat-plugins-body">
        ${layer.plugins === null ? html`<p class="quiet pad" role="status"><${Spinner} /> ${t("Loading plugins…")}</p>` : null}
        ${layer.error ? html`<p class="quiet pad" role="status">${layer.error} <button type="button" class="ui-button" data-variant="secondary" data-size="sm" onClick=${layer.reload}>${t("Try again")}</button></p>` : null}
        ${layer.failure ? html`<p class="popover-status alert" role="status">${layer.failure}</p>` : null}
        ${shown.length ? html`<${PluginList} plugins=${shown} layer="session" layers=${layer.layers} busy=${layer.busy} readOnly=${!sessionId} compact
          label=${t("Plugins")} onOpen=${browse} onSwitch=${layer.toggle} />` : null}
        ${layer.loadingMore ? html`<p class="quiet pad" role="status"><${Spinner} /> ${t("Loading plugins…")}</p>` : null}
        ${layer.plugins && !shown.length && !layer.error ? html`<p class="quiet pad">${t(query || use ? "No matching plugins" : PLUGINS_COPY.empty)}</p>` : null}
      </div>
      <p class="popover-foot"><button type="button" class="link" data-browse-plugins onClick=${browse}>${t("All plugins")}</button></p>
    <//>
  `;
}

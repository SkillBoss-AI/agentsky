import { html, useEffect, useMemo, useState } from "htm/preact/standalone";
import * as bridge from "./bridge.mjs";
import { Icon } from "./icons.mjs";
import { showMenu } from "./menu.mjs";
import { Button, IconButton } from "./parts.mjs";
import { ResourceItem } from "./resource-item.mjs";
import { t } from "./i18n.mjs";
import { BROWSER_COPY, browserStartRows } from "./web-browser-start.mjs";

/**
 * The browser's one toolbar row, the panel's header while the browser is on screen (the web's `BrowserToolbar`):
 * back to the overview, back and forward, the address field filling the row (with the tabs, when there is more than
 * one place to be, as a compact menu at its start, and reload and the field's own controls at its end), Take over or
 * Hand back, the rest behind one menu, expand and the panel's one close. `controls` are the panel's (dock.mjs
 * `panelControls`): no `back` when the panel has no overview, no `close` when another row of the panel already has it.
 */
export function BrowserToolbar({ controls = null, history = null, address, tabs = [], reload = null, field = null, takeOver = null, more = [] }) {
  const openMenu = (event, rows, label) => void showMenu({ anchor: event.currentTarget.getBoundingClientRect(), label, rows });
  const tabRows = tabs.map((tab) => tab.separator ? { separator: true } : { label: tab.label, checked: tab.selected, glyph: tab.icon ? html`<${Icon} name=${tab.icon} size=${16} />` : undefined, action: tab.onSelect })
    .filter((row, index, all) => !row.separator || (index < all.length - 1 && !all[index + 1].separator));
  const places = tabs.filter((tab) => !tab.separator && !tab.action);
  // One place and nothing to do with it is no menu; a lone tab still carries New tab and Close.
  const menu = places.length > 1 || (places.length > 0 && tabs.some((tab) => tab.action));
  return html`
    <form class="browser-bar browser-toolbar" data-browser-toolbar onSubmit=${(event) => { event.preventDefault(); address.onSubmit?.(); }}>
      ${controls?.back ? html`<${IconButton} icon="lucide-chevron-left" label=${controls.back.label} data-back onClick=${controls.back.onClick} />` : null}
      <${IconButton} icon="back" label=${t(BROWSER_COPY.backPage)} disabled=${!history?.canBack} onClick=${() => history?.back()} />
      <${IconButton} icon="forward" label=${t(BROWSER_COPY.forward)} disabled=${!history?.canForward} onClick=${() => history?.forward()} />
      <div class="browser-field" data-invalid=${address.invalid ? "true" : undefined}>
        ${menu ? html`<button type="button" class="browser-field-tabs" data-browser-tabs aria-haspopup="menu" aria-label=${t("{count} tabs", { count: places.length })} data-tooltip=${t(BROWSER_COPY.tabs)}
          onClick=${(event) => openMenu(event, tabRows, t(BROWSER_COPY.tabs))}>${places.length}<${Icon} name="lucide-chevron-down" size=${12} /></button>` : null}
        <input ref=${address.inputRef} class="browser-address" value=${address.value} placeholder=${address.placeholder ?? t(BROWSER_COPY.address)} aria-label=${t("Address")}
          aria-invalid=${address.invalid ? "true" : undefined} readonly=${address.readOnly || undefined} autocapitalize="off" autocorrect="off" spellcheck=${false} list=${address.list}
          onInput=${(event) => address.onInput?.(event.target.value)} onFocus=${(event) => event.target.select()} />
        ${address.datalist ?? null}
        ${reload ? html`<${IconButton} icon=${reload.busy ? "lucide-x" : "reload"} label=${reload.busy ? t("Stop") : t(BROWSER_COPY.reload)} disabled=${reload.disabled} onClick=${reload.onClick} />` : null}
        ${field}
      </div>
      ${takeOver ? html`<${Button} variant=${takeOver.held ? "default" : "secondary"} size="sm" data-take-over disabled=${takeOver.disabled} onClick=${takeOver.onClick}>${takeOver.held ? t(BROWSER_COPY.handBack) : t(BROWSER_COPY.takeOver)}</${Button}>` : null}
      ${more.length ? html`<${IconButton} icon="lucide-ellipsis" label=${t(BROWSER_COPY.more)} aria-haspopup="menu" data-browser-more
        onClick=${(event) => openMenu(event, more.map((item) => ({ label: item.label, checked: item.pressed, disabled: item.disabled, glyph: html`<${Icon} name=${item.icon} size=${16} />`, action: item.onSelect })), t(BROWSER_COPY.more))} />` : null}
      ${controls ? html`<${IconButton} icon=${controls.fullscreen ? "lucide-minimize-2" : "lucide-maximize-2"} label=${controls.fullscreen ? t("Exit full-screen panel") : t("Expand panel to full screen")} aria-pressed=${controls.fullscreen} class=${controls.fullscreen ? "is-on" : ""} onClick=${controls.toggleFullscreen} />` : null}
      ${controls?.close ? html`<${IconButton} icon="close" label=${t("Close panel")} data-panel-close onClick=${controls.close} />` : null}
    </form>
  `;
}

/** The sites a person's own browser holds a working sign-in for, read once per mount; empty where the logins are not reachable. */
export function useSignedInSites() {
  const [sites, setSites] = useState([]);
  useEffect(() => {
    let live = true;
    void bridge.browserLogins.list().then((profiles) => {
      if (!live || !Array.isArray(profiles)) return;
      setSites(profiles.filter((profile) => profile.scope === "mine").flatMap((profile) => (profile.sites ?? []).filter((site) => site.status === "ready").map((site) => site.site)));
    }, () => {});
    return () => { live = false; };
  }, []);
  return sites;
}

/**
 * An empty browser, opened by a person with nothing loaded: one list in the overview's row style, signed-in sites,
 * then this session's, then recent, at most six and never a test domain unless it is being typed (the shared
 * `browserStartRows`), or one line of hint when there is nothing to list. The address field above holds the caret.
 * `children` follow the list in the same scroll: the New tab puts the views this chat can open there.
 */
export function BrowserStart({ signedIn = [], session = [], recent = [], query = "", onOpen, children = null }) {
  const rows = useMemo(() => browserStartRows({ signedIn, session, recent, query }), [signedIn, session, recent, query]);
  if (rows.length === 0) return html`<div class="browser-start"><p class="browser-start-hint" data-browser-hint>${t(BROWSER_COPY.hint)}</p>${children}</div>`;
  return html`<div class="browser-start">
    <ul class="overview-rows" aria-label=${t(BROWSER_COPY.sites)} data-browser-start>
      ${rows.map((row) => html`<${ResourceItem} key=${row.id} class="overview-row" data-browser-site=${row.kind}>
        <button type="button" class="row" data-tooltip-overflow=${row.url} onClick=${() => onOpen(row.url)}>
          <${Icon} name=${row.icon} size=${16} />
          <span class="overview-text"><strong>${row.title}</strong></span>
          ${row.mark ? html`<span class="overview-mark" data-browser-mark>${t(row.mark)}</span>` : null}
        </button>
      </${ResourceItem}>`)}
    </ul>
    ${children}
  </div>`;
}

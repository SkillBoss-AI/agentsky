import { html, useEffect, useRef, useState } from "htm/preact/standalone";
import { connectors } from "./bridge.mjs";
import { EngineMark } from "./engine-mark.mjs";
import { Icon } from "./icons.mjs";
import { t } from "./i18n.mjs";
import { Tabs } from "./parts.mjs";

const logos = new Map();

function logoOf(src) {
  if (!logos.has(src)) logos.set(src, connectors.logo({ src }).then((answer) => answer.dataUrl, () => null));
  return logos.get(src);
}

/** A Market entry's mark as the web draws it: a hosted product's own logo (fetched by the main process), else its engine's mark; a hosted product without a logo shows its initial. */
export function MarketMark({ agent, size = 32 }) {
  const [url, setUrl] = useState(null);
  useEffect(() => {
    setUrl(null);
    if (!agent.logo) return undefined;
    let live = true;
    logoOf(agent.logo).then((found) => { if (live) setUrl(found); });
    return () => { live = false; };
  }, [agent.logo]);
  const style = `width:${size}px;height:${size}px`;
  if (agent.logo && url) return html`<span class="market-mark has-logo" style=${style}><img src=${url} alt="" onError=${() => setUrl(null)} /></span>`;
  if (agent.logo || agent.experience || !agent.engineType) return html`<span class="market-mark is-initial" style=${style} aria-hidden="true">${String(agent.name ?? "?").charAt(0).toUpperCase()}</span>`;
  return html`<span class="market-mark" style=${style}><${EngineMark} agentType=${agent.engineType} name=${agent.name} size=${Math.round(size * 0.625)} /></span>`;
}

/** A magnifier that opens into a search field, which stays open while it holds a query; Escape clears and closes it. */
export function SearchToggle({ query, onQuery, placeholder }) {
  const [open, setOpen] = useState(false);
  const input = useRef(null);
  const opener = useRef(null);
  useEffect(() => { if (open) input.current?.focus(); }, [open]);
  if (!open && !query) {
    return html`<button type="button" ref=${opener} class="ui-button market-find-open" data-variant="ghost" data-size="icon-sm" aria-label=${placeholder} data-tooltip=${placeholder} data-search-open onClick=${() => setOpen(true)}><${Icon} name="lucide-search" size=${14} /></button>`;
  }
  return html`
    <label class="market-find" data-market-search>
      <${Icon} name="lucide-search" size=${14} />
      <input type="search" ref=${input} value=${query} placeholder=${placeholder} aria-label=${placeholder}
        onInput=${(event) => onQuery(event.target.value)}
        onBlur=${(event) => { if (!event.target.value) setOpen(false); }}
        onKeyDown=${(event) => { if (event.key === "Escape") { onQuery(""); setOpen(false); requestAnimationFrame(() => opener.current?.focus()); } }} />
    </label>
  `;
}

/** The row above every Market list, as the web lays it out: underlined tabs on the left, a magnifier on the right
 *  that opens into a search field, which stays open while it holds a query. */
export function MarketToolbar({ tabs, value, onChange, query, onQuery, placeholder, label }) {
  return html`
    <div class="market-toolbar">
      <${Tabs} class="market-tabs" label=${label} value=${value} onChange=${onChange} tabs=${tabs.map((tab) => ({ id: tab.id, label: tab.label, attrs: { "data-market-category": tab.id } }))} />
      <${SearchToggle} query=${query} onQuery=${onQuery} placeholder=${placeholder} />
    </div>
  `;
}


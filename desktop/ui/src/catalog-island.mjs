import { html, render, useLayoutEffect, useRef } from "htm/preact/standalone";

/** Renders native mark and action content inside a shared catalog slot. */
export const renderCatalogSlot = (value, node) => render(value, node);

/** Clears native slot content when its React owner is removed. */
export const clearCatalogSlot = (node) => render(null, node);

/** Keeps a local React catalog view current for a native page and destroys it on exit. */
export function CatalogIsland({ mount, props }) {
  const host = useRef(null);
  const mounted = useRef(null);
  useLayoutEffect(() => {
    mounted.current = mount(host.current, props);
    return () => { mounted.current?.destroy(); mounted.current = null; };
  }, [mount]);
  useLayoutEffect(() => { mounted.current?.update(props); });
  return html`<div class="market-catalog-island" ref=${host}></div>`;
}

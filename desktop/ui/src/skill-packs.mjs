import { html, useCallback, useEffect, useState } from "htm/preact/standalone";
import * as bridge from "./bridge.mjs";
import { Spinner } from "./icons.mjs";
import { t } from "./i18n.mjs";
import { connectApp } from "./connect-app.mjs";
import { notify } from "./notices.mjs";
import { PluginList } from "./plugin-list.mjs";
import { PluginDetails } from "./plugins.mjs";
import { SearchBox } from "./library-parts.mjs";
import { usePageShown } from "./pages.mjs";
import { SKILL_PACKS_COPY } from "./web-plugins.mjs";
import { moreSkillPacks, readSkillPacks, skillPackPage } from "./skill-packs-model.mjs";
import { StatePanel } from "./parts.mjs";

const NO_ACCOUNTS = { connections: [] };

/**
 * Plugins › Skills' skill packs, as the web's: the packs the workspace added (each opens its details, where it is
 * removed), then Discover, searched by the server and shown a page at a time. Adding goes through `connectApp`
 * (`POST /v1/plugins/{id}/add`) and removing through `DELETE /v1/plugins/{id}`, as on the Plugins page.
 */
export function SkillPacks() {
  const [query, setQuery] = useState("");
  const [shelf, setShelf] = useState(null);
  const [error, setError] = useState(null);
  const [shown, setShown] = useState(SKILL_PACKS_COPY.page);
  const [loadingMore, setLoadingMore] = useState(false);
  const [busy, setBusy] = useState(null);
  const [open, setOpen] = useState(null);
  const [round, setRound] = useState(0);
  const reload = useCallback(() => setRound((count) => count + 1), []);

  useEffect(() => {
    let live = true;
    const wait = setTimeout(() => {
      readSkillPacks(bridge.plugins.catalog, query).then((next) => { if (live) { setShelf(next); setError(null); } }, (cause) => { if (live) { setShelf((current) => current ?? { added: [], discover: [], next: null }); setError(cause.message); } });
    }, query.trim() ? 200 : 0);
    return () => { live = false; clearTimeout(wait); };
  }, [query, round]);
  useEffect(() => { setShown(SKILL_PACKS_COPY.page); }, [query]);
  usePageShown(reload);

  const page = shelf ? skillPackPage(shelf, shown) : null;
  const showMore = async () => {
    if (!shelf || !page) return;
    if (page.loaded || !shelf.next) { setShown((count) => count + SKILL_PACKS_COPY.page); return; }
    setLoadingMore(true);
    try {
      setShelf(await moreSkillPacks(bridge.plugins.catalog, shelf, query));
      setShown((count) => count + SKILL_PACKS_COPY.page);
    } catch (cause) {
      setError(cause.message);
    } finally {
      setLoadingMore(false);
    }
  };
  const add = async (pack) => {
    setBusy(pack.id);
    setError(null);
    const result = await connectApp(pack, { plugins: bridge.plugins, openExternal: (url) => bridge.app.openExternal({ url }), notify, t });
    setBusy(null);
    if (result.kind === "needs_you") setOpen(pack);
    if (result.kind === "failed") setError(result.message);
    reload();
  };
  const remove = async (pack) => {
    setBusy(pack.id);
    setError(null);
    try {
      await bridge.plugins.remove({ id: pack.id });
      reload();
      return true;
    } catch (cause) {
      setError(cause.message || t("This skill could not be removed. Try again."));
      return false;
    } finally {
      setBusy(null);
    }
  };

  return html`
    <section class="plugin-section" aria-label=${t(SKILL_PACKS_COPY.title)} data-skill-packs>
      ${error ? html`<${StatePanel} kind="error" inline action=${html`<button type="button" class="ui-button" data-variant="secondary" data-size="sm" onClick=${reload}>${t("Try again")}</button>`}>${error}</${StatePanel}>` : null}
      ${shelf === null && !error ? html`<p class="quiet"><${Spinner} /> ${t("Loading skill packs")}</p>` : null}
      ${shelf ? html`
        <section class="plugin-section" aria-label=${t(SKILL_PACKS_COPY.added)} data-skill-packs-added>
          <div class="plugin-section-head"><h3>${t(SKILL_PACKS_COPY.title)}</h3></div>
          ${shelf.added.length ? html`<${PluginList} plugins=${shelf.added} layer="workspace" busy=${busy} onAdd=${add} onOpen=${setOpen} />` : html`<p class="quiet">${t(SKILL_PACKS_COPY.empty)}</p>`}
        </section>
        ${!query && !page.rows.length ? null : html`<section class="plugin-section" aria-label=${t(SKILL_PACKS_COPY.discover)} data-skill-packs-discover>
          <div class="plugin-section-head"><h3>${t(SKILL_PACKS_COPY.discover)}</h3><span class="toolbar-space"></span><${SearchBox} value=${query} onChange=${setQuery} label=${t(SKILL_PACKS_COPY.search)} /></div>
          ${page.rows.length ? html`<${PluginList} plugins=${page.rows} layer="workspace" busy=${busy} onAdd=${add} onOpen=${setOpen} />` : html`<p class="quiet">${t(SKILL_PACKS_COPY.noMatch)}</p>`}
          ${page.more ? html`<button type="button" class="ui-button plugin-show-all" data-variant="secondary" data-size="sm" data-skill-packs-more disabled=${loadingMore} onClick=${showMore}>${loadingMore ? html`<${Spinner} />` : t("Show more")}</button>` : null}
        </section>`}
      ` : null}
      ${open ? html`<${PluginDetails} plugin=${open} apps=${NO_ACCOUNTS} busy=${busy} onAdd=${add} onRemove=${remove} onOpenMac=${() => {}} onClose=${() => { setOpen(null); reload(); }} />` : null}
    </section>
  `;
}

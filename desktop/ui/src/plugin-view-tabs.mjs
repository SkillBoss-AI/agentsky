import { html, useEffect, useMemo, useState } from "htm/preact/standalone";
import * as bridge from "./bridge.mjs";
import { currentWorkspace, onWorkspaceChanged } from "./thread-actions.mjs";
import { isBlindChat } from "./comparison-result-model.mjs";
import { PluginViewFrame } from "./plugin-view-frame.mjs";
import { BUILT_IN_VIEWS_CHANGED, BUILT_IN_VIEWS_KEY, chooseBuiltIn, readBuiltInChoice, replacementState, resolveViewCatalog } from "./web-plugins.mjs";
import { t } from "./i18n.mjs";
import { firstPartyViews } from "./web-display-map.mjs";
import { shownOnHost } from "./web-view-contract.mjs";

const readKept = () => { try { return readBuiltInChoice(localStorage.getItem(BUILT_IN_VIEWS_KEY)); } catch { return []; } };

/** The built-in views this person keeps over the plugin views that replace them, on this Mac (as on the web). */
function useKeptBuiltIns() {
  const [kept, setKept] = useState(readKept);
  useEffect(() => {
    const reread = () => setKept(readKept());
    window.addEventListener(BUILT_IN_VIEWS_CHANGED, reread);
    return () => window.removeEventListener(BUILT_IN_VIEWS_CHANGED, reread);
  }, []);
  const choose = (id, keep) => {
    const next = chooseBuiltIn(readKept(), id, keep);
    try { localStorage.setItem(BUILT_IN_VIEWS_KEY, JSON.stringify(next)); } catch { /* lasts this window only */ }
    setKept(next);
    window.dispatchEvent(new Event(BUILT_IN_VIEWS_CHANGED));
  };
  return [kept, choose];
}

/** The bar over a plugin view made to replace a built-in one: switch to the built-in, or back to this view. */
export function ReplacementBar({ replacing, choose }) {
  if (!replacing) return null;
  const view = t(replacing.builtIn.title);
  return html`<div class="plugin-view-replacement" data-view-replacement=${replacing.kept ? "built-in" : "plugin"} style="display:flex;align-items:center;justify-content:space-between;gap:var(--pad-md, 12px);padding:8px 16px;border-bottom:1px solid var(--line);flex-shrink:0">
    <span class="quiet">${replacing.kept ? t("The built-in {view} is in use", { view }) : t("Stands in for {view}", { view })}</span>
    <button type="button" class="ui-button" data-variant="outline" data-size="sm" onClick=${() => choose(replacing.builtIn.id, !replacing.kept)}>${replacing.kept ? t("Use this instead") : t("Use the built-in {view}", { view })}</button>
  </div>`;
}

export function usePluginViewTabs(chat) {
  const [kept, choose] = useKeptBuiltIns();
  const [epoch, setEpoch] = useState(0);
  const [loaded, setLoaded] = useState(null);
  const [round, setRound] = useState(0);
  const sessionId = !isBlindChat(chat) ? chat?.sessionId : null;
  const key = `${currentWorkspace()}:${sessionId}:${epoch}`;
  useEffect(() => {
    const changed = () => { setLoaded(null); setEpoch(value => value + 1); };
    const stopWorkspace = onWorkspaceChanged(changed);
    const stopAuth = bridge.on("auth:changed", changed);
    window.addEventListener("agentsky:plugins-changed", changed);
    return () => { stopWorkspace(); stopAuth(); window.removeEventListener("agentsky:plugins-changed", changed); };
  }, []);
  useEffect(() => {
    if (!sessionId || typeof bridge.plugins.catalog !== "function") return;
    let generation = 0;
    let stopped = false;
    let pending = false;
    let refreshAgain = false;
    const refresh = () => {
      if (pending || stopped) return;
      pending = true;
      const current = ++generation;
      bridge.plugins.catalog({ view: "yours", sessionId }).then(answer => {
        if (stopped || current !== generation) return;
        setLoaded({ key, views: answer.data.flatMap(plugin => plugin.status === "added" ? plugin.contributions ?? [] : []) });
      }).catch(() => { if (!stopped && current === generation) setLoaded({ key, views: [] }); }).finally(() => {
        pending = false;
        if (refreshAgain && !stopped) { refreshAgain = false; refresh(); }
      });
    };
    // Regaining focus only revalidates: the views stay until the server
    // answers, so an unsent action draft survives switching windows, while a
    // refused or unreadable answer still removes them. Each poll renders the
    // same PluginViewFrame in the same dock slot, so the form keeps its state;
    // a new Plugin revision resets it, because the form is keyed by revision.
    const focus = () => {
      generation++;
      if (pending) refreshAgain = true;
      else refresh();
    };
    refresh();
    const timer = setInterval(refresh, 30_000);
    window.addEventListener("focus", focus);
    return () => { stopped = true; generation++; clearInterval(timer); window.removeEventListener("focus", focus); };
  }, [key, sessionId, round]);
  return useMemo(() => {
    // While this chat's plugin views are still on their way the list says so, so a tab asked for meanwhile (a
    // notification opening Story) waits for the view that may stand in for it.
    if (sessionId && loaded?.key !== key && typeof bridge.plugins.catalog === "function") return Object.assign([], { loading: true });
    if (!sessionId || loaded?.key !== key) return [];
    const views = loaded.views.filter((view) => shownOnHost(view, "mac"));
    // One catalog for built-in and plugin views (F27): only the winning stand-in for a built-in view replaces it.
    const builtIns = firstPartyViews();
    const standIns = new Map(resolveViewCatalog(builtIns, views, { builtIn: kept }).flatMap((entry) => entry.replaces && !entry.replace_refused ? [[entry.key, entry.replaces]] : []));
    return views.map(view => ({
    id: `plugin:${view.plugin_id}:${view.id}`,
    ...(view.hosts ? { hosts: view.hosts } : {}),
    ...(standIns.get(`${view.plugin_id}/${view.id}`) ? { replaces: standIns.get(`${view.plugin_id}/${view.id}`) } : {}),
    title: view.title,
    icon: "lucide-file-text",
    flush: true,
    relevant: () => true,
    render: ({ active }) => html`<div style="display:flex;flex-direction:column;height:100%;width:100%;min-height:0">
      ${active ? html`<${ReplacementBar} replacing=${replacementState(view, builtIns, kept, standIns.has(`${view.plugin_id}/${view.id}`))} choose=${choose} />` : null}
      <div style="flex:1;min-height:0"><${PluginViewFrame} view=${chat.readOnly ? { ...view, read_only: true } : view} active=${active}
      read=${typeof bridge.plugins.viewRead !== "function" ? undefined : (capability) => bridge.plugins.viewRead({ id: view.plugin_id, viewId: view.id, sessionId, capability })}
      onAction=${typeof bridge.plugins.call !== "function" ? undefined : async (action, input, requestId) => {
        const result = await bridge.plugins.call({ id: view.plugin_id, requestId, body: {
          operation_id: action.operation_id, revision_id: view.revision_id, view_id: view.id,
          action_id: action.id, session_id: sessionId, input,
        } });
        setRound(value => value + 1);
        return result;
      }} /></div></div>`,
  }));
  }, [key, sessionId, loaded, chat?.readOnly, kept]);
}

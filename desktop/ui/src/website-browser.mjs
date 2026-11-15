import { html, useEffect, useRef, useState } from "htm/preact/standalone";
import * as bridge from "./bridge.mjs";
import { Button, StatePanel } from "./parts.mjs";
import { BrowserToolbar } from "./browser-toolbar.mjs";
import { BROWSER_COPY } from "./web-browser-start.mjs";
import { BrowserImportBanner } from "./browser-import.mjs";
import { useNativeStage } from "./native-stage.mjs";
import { resolveAddress } from "./web-browser-address.mjs";
import { popupSite } from "./panel-model.mjs";
import { StatusBar } from "./status-bar.mjs";
import { t } from "./i18n.mjs";

/** The person's public websites stay in the chat's right panel, with their imported sign-ins, under the browser's one toolbar row; New tab goes back to the empty browser (`onNewTab`). */
export function WebsiteBrowser({ chat, url, active = true, panelControls = null, onNewTab = null }) {
  const [tabId] = useState(() => `website_${crypto.randomUUID()}`);
  const [state, setState] = useState({ ready: false, loading: true });
  const [address, setAddress] = useState(url);
  const stage = useRef(null);
  const open = async (target) => {
    setState(current => ({ ...current, loading: true, problem: null }));
    try { await bridge.browser.open({ tabId, sessionId: chat.sessionId || chat.id, url: target }); }
    catch (error) { setState(current => ({ ...current, ready: false, loading: false, problem: { message: error.message } })); }
  };
  useEffect(() => bridge.on("browser:state", next => {
    if (next.tabId !== tabId) return;
    setState(next);
    if (next.url) setAddress(next.url);
  }), [tabId]);
  useEffect(() => { setAddress(url); void open(url); }, [url, chat.sessionId, chat.id]);
  useEffect(() => () => { void bridge.browser.close({ tabId }); }, [tabId]);
  useNativeStage(stage, {
    shown: active && state.ready && !state.problem,
    place: bounds => bridge.browser.place({ tabId: bounds ? tabId : null, bounds }),
    snapshot: () => bridge.browser.snapshot({ tabId }),
  }, [tabId, state.ready, state.problem]);
  const command = command => void bridge.browser.command({ tabId, command });
  const submit = () => {
    const target = resolveAddress(address);
    if (target?.kind === "page" || target?.kind === "search") void open(target.url);
    else if (address.trim()) setState(current => ({ ...current, problem: { message: t("Enter a public website address.") } }));
  };
  return html`<div class="browser">
    <${BrowserToolbar} controls=${panelControls}
      history=${{ canBack: state.canGoBack, canForward: state.canGoForward, back: () => command("back"), forward: () => command("forward") }}
      address=${{ value: address, onInput: setAddress, onSubmit: submit }}
      reload=${{ busy: state.loading, onClick: () => command(state.loading ? "stop" : "reload") }}
      tabs=${onNewTab ? [{ id: "site", label: state.title || address, icon: "lucide-globe", selected: true, onSelect() {} }, { separator: true }, { id: "new", label: t(BROWSER_COPY.newTab), icon: "plus", action: true, onSelect: onNewTab }] : []} />
    <div class="browser-content">
    <${BrowserImportBanner} />
    ${state.popup ? html`<${StatusBar} placement="composer" role="status" label=${t("Pop-up from this page: {site}", { site: popupSite(state.popup.url) })}><${Button} variant="ghost" size="sm" onClick=${() => void bridge.browser.closePopup({ tabId }).catch(() => {})}>${t("Close")}<//><//>` : null}
    ${state.problem ? html`<${StatePanel} kind="error">${t(state.problem.message)}<//>` : null}
    <div class="browser-body browser-stage" ref=${stage}></div>
    </div>
  </div>`;
}

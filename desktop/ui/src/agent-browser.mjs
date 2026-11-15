import { html, useEffect, useRef, useState } from "htm/preact/standalone";
import * as bridge from "./bridge.mjs";
import { useNativeStage } from "./native-stage.mjs";
import { agentBrowserFor, popupSite } from "./panel-model.mjs";
import { Button } from "./parts.mjs";
import { StatusBar } from "./status-bar.mjs";
import { t } from "./i18n.mjs";
import { browserControl } from "./web-browser-start.mjs";

const CONTROLLER = { live: "agent", paused: "person", ended: "ended" };

let known = [];
const readers = new Set();
const publish = (browsers) => {
  known = Array.isArray(browsers) ? browsers : [];
  for (const read of readers) read(known);
};
bridge.on("agentBrowser:state", (state) => publish(state?.browsers));

/** Whether this chat's Browser tab has an agent's browser to show, so the tab belongs on the strip. */
export function hasAgentBrowser(chatId) {
  return agentBrowserFor(known, chatId) !== null;
}

/** The agent's browser that belongs in this chat's Browser tab, or null; it follows the Mac as browsers open and end. */
export function useAgentBrowser(chatId) {
  const [browsers, setBrowsers] = useState(known);
  useEffect(() => {
    readers.add(setBrowsers);
    void bridge.agentBrowser.list().then(publish, () => {});
    return () => { readers.delete(setBrowsers); };
  }, []);
  return agentBrowserFor(browsers, chatId);
}

/**
 * What the agent's browser puts in the browser's one toolbar row: the address of its tab in front (read while the
 * agent drives), its tabs for the address field's menu, and Take over, or Hand back while the person holds it.
 */
export function agentBrowserBar(browser) {
  const act = (action) => void bridge.agentBrowser.act({ id: browser.id, action }).catch(() => {});
  const current = browser.tabs.find((tab) => tab.active) ?? null;
  const { takeOver } = browserControl(CONTROLLER[browser.state] ?? "agent", null);
  return {
    url: !current?.url || current.url === "about:blank" ? "" : current.url,
    tabs: browser.tabs.map((tab) => ({ id: `agent:${tab.id}`, label: tab.title || tab.url, icon: "lucide-globe", selected: tab.active, onSelect: () => act(`tab:${tab.id}`) })),
    takeOver: takeOver ? { held: takeOver.held, onClick: () => act(takeOver.action) } : null,
  };
}

/** The agent's own browser on this Mac, in the panel: its page, framed while the agent drives, above one line saying who is in control. Take over and Hand back are in the toolbar (`agentBrowserBar`). */
export function AgentBrowser({ browser, active = true }) {
  const stage = useRef(null);
  const { id, state, tabs, action } = browser;
  useNativeStage(stage, {
    shown: active,
    place: (bounds) => bridge.agentBrowser.place({ id, bounds }),
    snapshot: () => bridge.agentBrowser.snapshot({ id }),
  }, [id]);
  const act = (action) => void bridge.agentBrowser.act({ id, action }).catch(() => {});
  const current = tabs.find((tab) => tab.active) ?? null;
  const live = state === "live";
  const site = !current?.url || current.url === "about:blank" ? "" : popupSite(current.url);
  const control = browserControl(CONTROLLER[state] ?? "agent", site || null);
  const label = t(control.line, control.values);
  const did = live && action?.name ? (action.kind === "type" ? t("Typing in {name}", { name: action.name }) : t("Clicked {name}", { name: action.name })) : null;
  return html`
    <div class="agent-browser-frame" data-live=${live ? "" : undefined}>
      <div class="browser-body browser-stage" ref=${stage} data-agent-browser=${id}></div>
    </div>
    <div class="agent-browser-control">
      <${StatusBar} placement="composer" role="status" mark="dot" pulse=${live} label=${label} detail=${did} tooltip=${current?.url || undefined}>
        <${Button} variant="ghost" size="sm" onClick=${() => act(control.end.action)}>${t(control.end.label)}<//>
      <//>
    </div>
  `;
}

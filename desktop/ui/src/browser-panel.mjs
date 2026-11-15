import { html, useEffect, useLayoutEffect, useMemo, useRef, useState } from "htm/preact/standalone";
import * as bridge from "./bridge.mjs";
import { Icon, Spinner } from "./icons.mjs";
import { useNativeStage } from "./native-stage.mjs";
import { ConfirmDialog, StatePanel, Button } from "./parts.mjs";
import { AgentBrowser, agentBrowserBar, useAgentBrowser } from "./agent-browser.mjs";
import { CloudBrowserTakeover, useCloudTakeOver } from "./cloud-browser-takeover.mjs";
import { BrowserStart, BrowserToolbar, useSignedInSites } from "./browser-toolbar.mjs";
import { readRecentPages, rememberPage, resolveAddress } from "./web-browser-address.mjs";
import { BROWSER_COPY } from "./web-browser-start.mjs";
import { BrowserLoginsButton } from "./browser-logins.mjs";
import { LiveBrowserShare } from "./live-browser-share.mjs";
import { browserActivity, popupSite, createTabsStore, formatBrowserAddress, mentionedPorts, parseBrowserAddress } from "./panel-model.mjs";
import { LOCALE, t } from "./i18n.mjs";
import { StatusBar } from "./status-bar.mjs";
import { WebsiteBrowser } from "./website-browser.mjs";
import { BrowserImportBanner } from "./browser-import.mjs";

const ADDRESS_HINT = "localhost:5173";
const COMMENT_LIMIT = 20;
const stores = new Map();

function storage() {
  try {
    return localStorage;
  } catch {
    return null;
  }
}

function tabsStore(sessionId) {
  let store = stores.get(sessionId);
  if (!store) {
    store = createTabsStore(sessionId, storage(), bridge.browser);
    stores.set(sessionId, store);
  }
  return store;
}

/**
 * The pages open in a cloud session's browser, for the panel to draw one tab each: `snapshot()` (`{ tabs, activeId }`),
 * `subscribe(listener)`, `select(id)`, `close(id)` and `label(tab)`, the page's address while it has no title.
 */
export function browserPages(sessionId) {
  const store = tabsStore(sessionId);
  return { snapshot: () => store.snapshot(), subscribe: (listener) => store.subscribe(listener), select: (id) => store.select(id), close: (id) => store.close(id), label: (tab) => formatBrowserAddress(tab) };
}

bridge.on("browser:state", (state) => stores.get(state.sessionId)?.reported(state));
bridge.on("browser:request", ({ sessionId, tabId, port, path, newTab }) => {
  const store = stores.get(sessionId);
  if (!store) return;
  if (newTab) store.open({ port, path });
  else store.navigate(tabId, { port, path });
});

function useStore(store) {
  const [snapshot, setSnapshot] = useState(store.snapshot());
  useEffect(() => {
    setSnapshot(store.snapshot());
    return store.subscribe(() => setSnapshot(store.snapshot()));
  }, [store]);
  return snapshot;
}

function State({ icon = "globe", title, children, action }) {
  return html`
    <${StatePanel} icon=${icon} title=${title} action=${action}>${children}</${StatePanel}>
  `;
}

const PROBLEM_TITLES = {
  waking: t("Starting the chat's computer"),
  paused: t("The chat's computer is asleep"),
  "not-answering": t("The page is not answering"),
  closed: t("This page is closed"),
  "signed-out": t("This page keeps signing you out"),
  "rate-limited": t("Slow down"),
  forbidden: t("Not allowed"),
};

function clock(at) {
  const when = new Date(at);
  return Number.isNaN(when.getTime()) ? "" : when.toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

function Screenshot({ frame }) {
  const [failed, setFailed] = useState(null);
  if (failed === frame.src) return html`<div class="shot empty">${t("Screenshot unavailable")}</div>`;
  return html`<div class="shot"><img src=${frame.src} alt=${t("Screenshot of {page}", { page: frame.url || t("the agent's browser") })} draggable=${false} onError=${() => setFailed(frame.src)} /></div>`;
}

/** What the agent did in its own browser: its screenshots, one at a time, and every step it took. */
export function AgentActivity({ thread }) {
  const { frames, actions } = useMemo(() => browserActivity(thread.items), [thread.items]);
  const [index, setIndex] = useState(frames.length - 1);
  const newest = frames.at(-1)?.id ?? null;
  useEffect(() => { setIndex(frames.length - 1); }, [newest]);
  if (actions.length === 0) return html`<${State} icon="history" title=${t("No browser activity yet")}>${t("When the agent uses a browser of its own, its steps appear here.")}<//>`;
  const frame = frames[index];
  return html`
    <div class="activity">
      <div class="activity-view">
        ${frame ? html`
          <div class="activity-url"><span>${frame.url || t("(no address)")}</span>${frame.at ? html`<time>${clock(frame.at)}</time>` : null}</div>
          <${Screenshot} frame=${frame} />
        ` : html`<div class="shot empty">${t("No screenshots captured")}</div>`}
        ${frames.length > 1 ? html`
          <div class="scrubber" role="group" aria-label=${t("Screenshot timeline")}>
            ${frames.map((entry, at) => html`<button type="button" key=${entry.id} class=${at === index ? "is-on" : ""} aria-label=${t("Go to screenshot {value}", { value: at + 1 })} aria-pressed=${at === index} data-tooltip=${entry.url || t("Screenshot")} onClick=${() => setIndex(at)}></button>`)}
          </div>
        ` : null}
      </div>
      <h2 class="panel-heading">${t("Steps")}</h2>
      <ol class="activity-steps">
        ${actions.map((action) => {
          const body = html`
            <span class=${`step-mark ${action.status === "error" ? "is-error" : ""}`}>${action.status === "executing" ? html`<${Spinner} />` : action.status === "error" ? "✗" : action.status === "cancelled" ? "⊘" : "✓"}</span>
            <span class="activity-step-text"><strong>${action.verb}</strong>${action.detail ? html`<code>${action.detail}</code>` : null}</span>
            ${action.at ? html`<time>${clock(action.at)}</time>` : null}
          `;
          return html`<li key=${action.id}>${action.frameIndex >= 0 ? html`<button type="button" onClick=${() => setIndex(action.frameIndex)}>${body}</button>` : html`<div>${body}</div>`}</li>`;
        })}
      </ol>
    </div>
  `;
}

function ShareSheet({ port, busy, onCancel, onShare }) {
  return html`
    <${ConfirmDialog} title=${t("Let the agent browse this page?")} busy=${busy} confirmLabel=${t("Share and Ask the Agent")} busyLabel=${t("Sharing…")} onClose=${onCancel} onConfirm=${onShare}>
      <p class="sheet-text">${t("The agent loads pages in a browser that runs outside the chat's computer, so localhost:{port} will be open to anyone who has its address until you stop sharing. The address is long and random, but it is not a sign-in. The agent is then asked to load the page; that load is billed like any other use of its tools.", { port })}</p>
    <//>
  `;
}

/**
 * The session's browser: the person's own tabs on pages the chat's sandbox
 * serves, an address bar that speaks the loopback addresses the agent
 * reports, and the agent's own browsing as a view beside them. `payload`
 * may name a page to open: `{ port, path }`, `{ url }` for a public site, or
 * `{ view: "activity" }`. While the tab is not on screen (`active` false) its
 * page is put away. The view draws the panel's one header row, its toolbar,
 * with the panel's own controls (`panelControls`) in it.
 */
export function BrowserPanel(props) {
  const agent = useAgentBrowser(props.chat.id);
  if (props.payload?.url) return html`<${WebsiteBrowser} chat=${props.chat} url=${props.payload.url} active=${props.active} panelControls=${props.panelControls} onNewTab=${() => props.openTool?.("browser", null)} />`;
  return props.chat.local ? html`<${LocalSessionBrowser} ...${props} agent=${agent} />` : html`<${CloudBrowserPanel} ...${props} agent=${agent} />`;
}

/** Opens what a person typed or chose in an empty browser: a public site or a search, in this panel, remembered for next time. */
function openPublic(text, openTool) {
  const target = resolveAddress(text);
  if (!target || target.kind === "session") return false;
  if (target.kind === "page") rememberPage({ url: target.url, title: target.title, openedAt: Date.now() }, storage());
  openTool?.("browser", { url: target.url });
  return true;
}

function LocalSessionBrowser({ chat, active = true, agent = null, panelControls = null, openTool }) {
  const [binding, setBinding] = useState(null);
  const [liveCovers, setLiveCovers] = useState(false);
  const [draft, setDraft] = useState("");
  const addressInput = useRef(null);
  const signedIn = useSignedInSites();
  const sessionId = binding?.chatId === chat.id ? binding.sessionId : null;
  useEffect(() => {
    let live = true;
    const refresh = () => bridge.localSync.thread({ chatId: chat.id }).then(value => { if (live) setBinding({ chatId: chat.id, sessionId: value?.sessionId ?? null }); }, () => { if (live) setBinding(null); });
    void refresh();
    const off = bridge.on("localSync:changed", refresh);
    return () => { live = false; off(); };
  }, [chat.id]);
  useEffect(() => { if (active && !agent) addressInput.current?.focus({ preventScroll: true }); }, [active, agent?.id]);
  const bar = agent ? agentBrowserBar(agent) : null;
  const toolbar = html`<${BrowserToolbar} controls=${panelControls}
    address=${bar ? { value: bar.url, readOnly: true } : { value: draft, inputRef: addressInput, onInput: setDraft, onSubmit: () => { if (openPublic(draft, openTool)) setDraft(""); } }}
    tabs=${bar?.tabs ?? []} takeOver=${bar?.takeOver ?? null} />`;
  return html`<div class="browser">${toolbar}<div class="browser-content"><${BrowserImportBanner} />${sessionId ? html`<${LiveBrowserShare} key=${sessionId} sessionId=${sessionId} active=${active} onCover=${setLiveCovers} />` : null}${agent ? html`<${AgentBrowser} browser=${agent} active=${active && !liveCovers} />` : html`<${BrowserStart} signedIn=${signedIn} recent=${readRecentPages(storage())} query=${draft} onOpen=${(url) => openPublic(url, openTool)} />`}</div></div>`;
}

function CloudBrowserPanel({ chat, thread, payload, active: onScreen = true, agent = null, panelControls = null, openTool }) {
  const sessionId = chat.sessionId;
  const store = useMemo(() => tabsStore(sessionId), [sessionId]);
  const { tabs, activeId } = useStore(store);
  const active = tabs.find((tab) => tab.id === activeId) ?? null;
  const activity = useMemo(() => browserActivity(thread.items), [thread.items]);
  const hasActivity = activity.actions.length > 0;
  const signedIn = useSignedInSites();
  const mentioned = useMemo(() => mentionedPorts(thread.items), [thread.items]);
  const [exposed, setExposed] = useState([]);
  const [shared, setShared] = useState(() => new Set());
  const [agentBrowses, setAgentBrowses] = useState(false);
  const [view, setView] = useState(payload?.view === "activity" ? "activity" : agent ? "agent" : active ? "page" : "start");
  const [draft, setDraft] = useState(active ? formatBrowserAddress(active) : "");
  const [notice, setNotice] = useState(null);
  const [offering, setOffering] = useState(null);
  const [sharing, setSharing] = useState(false);
  const [picking, setPicking] = useState(false);
  const [picked, setPicked] = useState(null);
  const [note, setNote] = useState("");
  const [comments, setComments] = useState([]);
  const [request, setRequest] = useState("");
  const [sendingComments, setSendingComments] = useState(false);
  const [liveCovers, setLiveCovers] = useState(false);
  const [takeoverError, setTakeoverError] = useState(null);
  const cloud = useCloudTakeOver(sessionId, onScreen, setTakeoverError);
  const covered = liveCovers || cloud.held;
  const sending = useRef(false);
  const requestRevision = useRef(0);
  const pickEpoch = useRef(0);
  const addressInput = useRef(null);
  const stage = useRef(null);
  const working = thread.status === "running" || thread.status === "provisioning";

  useEffect(() => {
    let current = true;
    bridge.browser.ports({ sessionId }).then((answer) => {
      if (!current) return;
      setExposed(answer.ports.map((entry) => entry.port));
      setShared(new Set(answer.ports.filter((entry) => entry.shared).map((entry) => entry.port)));
      setAgentBrowses(answer.agentBrowses === true);
    }, () => {});
    return () => { current = false; };
  }, [sessionId]);

  useEffect(() => {
    if (payload?.view === "activity") setView("activity");
    else if (Number.isInteger(payload?.port)) {
      store.open({ port: payload.port, path: typeof payload.path === "string" ? payload.path : "/" });
      setView("page");
    }
  }, [payload, store]);

  useEffect(() => {
    if (agent) setView("agent");
    else setView((now) => (now === "agent" ? (activeId ? "page" : "start") : now));
  }, [agent?.id]);

  const shownAddress = active ? formatBrowserAddress(active) : "";
  useEffect(() => {
    if (!activeId) {
      setView((now) => (now === "page" ? "start" : now));
      return;
    }
    if (document.activeElement !== addressInput.current) setDraft(shownAddress);
  }, [activeId, shownAddress]);

  const onPage = view === "page" && active !== null;
  const onTools = view === "page" || view === "start";
  const showing = onPage && active.live && active.ready && !active.problem;
  const pinned = showing && onScreen && !covered ? active.id : null;
  useNativeStage(stage, {
    shown: pinned !== null,
    place: (bounds) => bridge.browser.place({ tabId: bounds ? pinned : null, bounds }),
    snapshot: () => bridge.browser.snapshot({ tabId: pinned }),
  }, [pinned]);

  useLayoutEffect(() => () => {
    pickEpoch.current++;
    setPicking(false);
    if (activeId) void bridge.browser.cancelPick({ tabId: activeId }).catch(() => {});
  }, [activeId, view, onScreen]);

  const go = (target) => {
    setNotice(null);
    if (onPage) store.navigate(active.id, target);
    else store.open(target);
    setView("page");
  };

  // A page the chat's computer serves opens in a tab here; a public site or a search opens in this panel too, with
  // the person's sign-ins (website-browser.mjs).
  const openAddress = (text) => {
    const address = parseBrowserAddress(text);
    if (address.kind === "port") go({ port: address.port, path: address.path });
    else if (address.kind === "path" && onPage) go({ port: active.port, path: address.path });
    else if (!openPublic(text, openTool)) setNotice({ kind: "error", text: t("Enter an address on this chat's computer, like {hint}.", { hint: ADDRESS_HINT }) });
    addressInput.current?.blur();
  };

  const openOutside = () => bridge.browser.openOutside({ sessionId, port: active.port, path: active.path }).catch((cause) => setNotice({ kind: "error", text: cause.message }));

  const handOff = async (target) => {
    setSharing(true);
    try {
      const { address } = await bridge.browser.share({ sessionId, port: target.port, shared: true });
      if (!address) throw new Error(t("The port could not be shared."));
      setShared((ports) => new Set([...ports, target.port]));
      await bridge.sessions.send({ chatId: chat.id, text: [
        `Load the page you serve at http://${formatBrowserAddress(target)} in a real browser and tell me what it shows.`,
        `I opened that port to the outside for this; its public address is ${address}${target.path}.`,
        `Run: actl capability web.fetch url="${address}${target.path}" --vendor tinyfish`,
      ].join(" ") });
    } catch (cause) {
      setNotice({ kind: "error", text: cause.message });
    } finally {
      setSharing(false);
      setOffering(null);
    }
  };

  const stopSharing = async (port) => {
    setSharing(true);
    try {
      await bridge.browser.share({ sessionId, port, shared: false });
      setShared((ports) => new Set([...ports].filter((entry) => entry !== port)));
    } catch (cause) {
      setNotice({ kind: "error", text: cause.message });
    } finally {
      setSharing(false);
    }
  };

  const pick = async () => {
    if (picking) {
      pickEpoch.current++;
      setPicking(false);
      void bridge.browser.cancelPick({ tabId: active.id }).catch(() => {});
      return;
    }
    setNotice(null);
    setPicking(true);
    const epoch = ++pickEpoch.current;
    try {
      const selection = await bridge.browser.pick({ tabId: active.id });
      if (pickEpoch.current === epoch && selection) { setPicked(selection); setNote(""); }
    } catch (cause) {
      if (pickEpoch.current === epoch) setNotice({ kind: "error", text: cause.message });
    } finally {
      if (pickEpoch.current === epoch) setPicking(false);
    }
  };

  const addComment = (event) => {
    event.preventDefault();
    if (!picked || !note.trim() || comments.length >= COMMENT_LIMIT) return;
    setComments((list) => list.length < COMMENT_LIMIT ? [...list, { text: note.trim(), selections: [picked] }] : list);
    setPicked(null);
    setNote("");
  };

  const sendComments = async () => {
    if (sending.current || comments.length === 0) return;
    sending.current = true;
    const sent = comments;
    const revision = requestRevision.current;
    setSendingComments(true);
    setNotice(null);
    try {
      await bridge.sessions.watch({ id: sessionId }).catch(() => {});
      await bridge.browser.annotate({ sessionId, annotations: comments, request });
      setComments((current) => current.filter((comment) => !sent.includes(comment)));
      if (requestRevision.current === revision) setRequest("");
    } catch (cause) {
      setNotice({ kind: "error", text: cause.message });
    } finally {
      sending.current = false;
      setSendingComments(false);
    }
  };

  const startNewTab = () => {
    setView("start");
    setDraft("");
    setNotice(null);
  };

  useEffect(() => { if (onScreen && view === "start" && !covered) addressInput.current?.focus({ preventScroll: true }); }, [onScreen, view, covered]);

  const onShortcut = (event) => {
    if (event.metaKey && event.key.toLowerCase() === "l") {
      event.preventDefault();
      addressInput.current?.focus();
    } else if (event.metaKey && event.key.toLowerCase() === "r" && onPage) {
      event.preventDefault();
      store.command(active.id, "reload");
    } else if ((event.altKey || event.metaKey) && (event.key === "ArrowLeft" || event.key === "ArrowRight") && onPage && event.target !== addressInput.current) {
      event.preventDefault();
      store.command(active.id, event.key === "ArrowLeft" ? "back" : "forward");
    }
  };

  const suggestions = [...new Set([...mentioned, ...exposed])];
  const isShared = onPage && shared.has(active.port);
  const bar = view === "agent" && agent ? agentBrowserBar(agent) : null;
  // The places this browser can show, in one compact menu at the start of the address field instead of a row of tabs.
  const places = [
    ...(bar ? bar.tabs : []),
    ...(agent && view !== "agent" ? [{ id: "agent", label: t(BROWSER_COPY.agentBrowser), icon: "lucide-bot", onSelect: () => setView("agent") }] : []),
    ...(hasActivity ? [{ id: "activity", label: t(BROWSER_COPY.activity), icon: "lucide-history", selected: view === "activity", onSelect: () => setView("activity") }] : []),
    ...tabs.map((tab) => ({ id: tab.id, label: tab.title || formatBrowserAddress(tab), icon: "lucide-globe", selected: onPage && tab.id === activeId, onSelect: () => { store.select(tab.id); setView("page"); setDraft(formatBrowserAddress(tab)); setNotice(null); } })),
  ];
  // An empty browser is a place of its own in the menu, so the count says how many there are to move between.
  const menu = places.length === 0 ? [] : [...places, ...(view === "start" ? [{ id: "new", label: t(BROWSER_COPY.newTab), icon: "plus", selected: true, onSelect() {} }] : []), { separator: true },
    ...(view === "start" ? [] : [{ id: "new", label: t(BROWSER_COPY.newTab), icon: "plus", action: true, onSelect: startNewTab }]),
    ...(onPage ? [{ id: "close", label: t("Close {name}", { name: active.title || shownAddress }), icon: "close", action: true, onSelect: () => store.close(active.id) }] : []),
  ];
  const sessionSites = [
    ...(agent?.tabs ?? []).map((tab) => ({ url: tab.url, title: tab.title })),
    ...activity.actions.map((action) => ({ url: action.url })).reverse(),
    ...tabs.map((tab) => ({ url: `http://${formatBrowserAddress(tab)}`, title: tab.title })),
    ...suggestions.map((port) => ({ url: `http://localhost:${port}/` })),
  ].filter((site) => site.url);
  const toolbar = html`<${BrowserToolbar} controls=${panelControls}
    history=${onPage ? { canBack: showing && active.canGoBack, canForward: showing && active.canGoForward, back: () => store.command(active.id, "back"), forward: () => store.command(active.id, "forward") } : null}
    address=${bar ? { value: bar.url, readOnly: true } : view === "activity" ? { value: t(BROWSER_COPY.activity), readOnly: true }
      : { value: draft, inputRef: addressInput, invalid: notice?.kind === "error", list: "browser-suggestions", onInput: (value) => { setDraft(value); setNotice(null); }, onSubmit: () => openAddress(draft),
        datalist: html`<datalist id="browser-suggestions">${suggestions.map((port) => html`<option key=${port} value=${`localhost:${port}`}></option>`)}</datalist>` }}
    tabs=${menu}
    reload=${onPage ? { busy: active.loading, onClick: () => store.command(active.id, "reload") } : null}
    field=${onTools ? html`<${BrowserLoginsButton} sessionId=${sessionId} />` : null}
    takeOver=${bar?.takeOver ?? ((hasActivity && ["running", "provisioning"].includes(thread.status)) || cloud.held ? cloud.takeOver : null)}
    more=${onPage ? [
      { label: t("Comment on this page for the agent"), icon: "pencil", pressed: picking, disabled: !showing, onSelect: pick },
      ...(agentBrowses ? [{ label: isShared ? t("Stop sharing this port with the agent") : t("Let the agent browse this page"), icon: "agent", pressed: isShared, disabled: sharing || !showing || (!isShared && working), onSelect: () => (isShared ? stopSharing(active.port) : setOffering({ port: active.port, path: active.path })) }] : []),
      { label: t("Open in my browser"), icon: "external", onSelect: openOutside },
    ] : []} />`;

  return html`
    <div class="browser" onKeyDown=${onShortcut}>
      ${toolbar}
      <div class="browser-content">
      <${BrowserImportBanner} />
      <${LiveBrowserShare} sessionId=${sessionId} active=${onScreen} onCover=${setLiveCovers} />
      ${cloud.held ? html`<${CloudBrowserTakeover} sessionId=${sessionId} active=${onScreen} />` : null}
      ${takeoverError ? html`<${StatusBar} placement="composer" tone="danger" role="alert" data-takeover-error label=${takeoverError} />` : null}
      ${onTools && notice?.kind === "error" ? html`<${StatusBar} placement="composer" tone="danger" role="alert" label=${notice.text} />` : null}
      ${isShared && view === "page" ? html`<${StatusBar} placement="composer" role="status" label=${t("localhost:{port} is open to anyone who has its address.", { port: active.port })}><button type="button" class="ui-button" data-variant="secondary" data-size="sm" disabled=${sharing} onClick=${() => stopSharing(active.port)}>${t("Stop sharing")}</button></${StatusBar}>` : null}

      ${onPage && active.popup ? html`<${StatusBar} placement="composer" role="status" data-browser-popup label=${t("Pop-up from this page: {site}", { site: popupSite(active.popup.url) })}><${Button} variant="ghost" size="sm" onClick=${() => void bridge.browser.closePopup({ tabId: active.id }).catch(() => {})}>${t("Close")}<//><//>` : null}
      ${view === "page" && picking ? html`<${StatusBar} placement="composer" role="status" data-picking label=${t("Click an element in the page, or drag over an area.")}><button type="button" class="ui-button" data-variant="secondary" data-size="sm" onClick=${pick}>${t("Cancel")}</button></${StatusBar}>` : null}
      ${onTools && (picked || comments.length > 0 || request.length > 0) ? html`
        <div class="page-comments" data-page-comments>
          ${comments.length > 0 ? html`
            <ol>
              ${comments.map((comment, at) => html`<li key=${at}><span class="page-comment-target">${comment.selections[0].label}</span><span class="page-comment-text">${comment.text}</span><button type="button" class="ui-button" data-variant="ghost" data-size="icon-sm" aria-label=${t("Remove comment {number}", { number: at + 1 })} data-tooltip=${t("Remove")} onClick=${() => setComments((list) => list.filter((_, index) => index !== at))}><${Icon} name="close" size=${11} /></button></li>`)}
            </ol>
          ` : null}
          ${comments.length >= COMMENT_LIMIT ? html`<${StatusBar} placement="composer" role="status" label=${t("Send up to 20 comments at a time. Send or remove a comment before adding another.")} />` : null}
          ${comments.length === 0 && request ? html`<${StatusBar} placement="composer" role="status" label=${t("Add a page comment to send this message.")} />` : null}
          ${picked ? html`
            <form class="page-comment-form" data-page-comment-form onSubmit=${addComment}>
              <span class="page-comment-target" data-picked-label>${picked.label}</span>
              <input class="browser-address" value=${note} aria-label=${t("Comment for the agent")} placeholder=${t("What should change here?")} onInput=${(event) => setNote(event.target.value)} />
              <button type="button" class="ui-button" data-variant="secondary" data-size="sm" onClick=${() => setPicked(null)}>${t("Cancel")}</button>
              <button type="submit" class="ui-button" data-variant="default" data-size="sm" disabled=${!note.trim() || comments.length >= COMMENT_LIMIT}>${t("Add Comment")}</button>
            </form>
          ` : html`
            <div class="page-comment-form">
              <input class="browser-address" value=${request} aria-label=${t("Message to send with the comments")} placeholder=${t("Add a message (optional)")} onInput=${(event) => { requestRevision.current++; setRequest(event.target.value); }} />
              <button type="button" class="ui-button" data-variant="default" data-size="sm" data-send-comments disabled=${sendingComments || working || comments.length === 0} data-tooltip=${working ? t("The agent is working") : ""} onClick=${sendComments}>${sendingComments ? html`<${Spinner} />` : comments.length ? t("Send {count} to the Agent", { count: comments.length }) : t("Send to the Agent")}</button>
            </div>
          `}
        </div>
      ` : null}

      ${offering ? html`<${ShareSheet} port=${offering.port} busy=${sharing} onCancel=${() => setOffering(null)} onShare=${() => handOff(offering)} />` : null}

      ${view === "agent" && agent ? html`<${AgentBrowser} browser=${agent} active=${onScreen && !covered} />` : null}
      ${view === "activity" ? html`<div class="browser-body"><${AgentActivity} thread=${thread} /></div>` : null}
      ${view === "start" ? html`<${BrowserStart} signedIn=${signedIn} session=${sessionSites} recent=${readRecentPages(storage())} query=${draft} onOpen=${openAddress} />` : null}
      ${onPage ? html`
        <div class="browser-body browser-stage" ref=${stage} data-tab=${active.id} data-showing=${showing ? "true" : "false"}>
          ${!active.live ? html`
            <${State} title=${shownAddress} action=${html`<button type="button" class="ui-button" data-variant="default" data-size="sm" onClick=${() => store.reconnect(active.id)}>${t("Load Page")}</button>`}>
              ${t("This tab is from an earlier visit. Loading it wakes the chat's computer.")}
            <//>
          ` : active.problem ? html`
            <${State} icon=${active.problem.kind === "waking" ? "cloud" : "warning"} title=${PROBLEM_TITLES[active.problem.kind] ?? t("Could not open {address}", { address: shownAddress })}
              action=${active.problem.kind === "waking" ? html`<${Spinner} />` : html`<button type="button" class="ui-button" data-variant="secondary" data-size="sm" onClick=${() => store.reconnect(active.id)}>${active.problem.kind === "signed-out" ? t("Reconnect") : t("Try Again")}</button>`}>
              ${active.problem.message}
            <//>
          ` : !active.ready ? html`<${StatePanel} kind="loading">${t("Opening")} ${shownAddress}…</${StatePanel}>` : null}
        </div>
      ` : null}
      </div>
    </div>
  `;
}

import { html, useCallback, useEffect, useMemo, useRef, useState } from "htm/preact/standalone";
import { renderSVG } from "uqr";
import { channels as bridge, plugins } from "./bridge.mjs";
import { Icon, Spinner } from "./icons.mjs";
import { Button, Dialog, Notice, StatePanel } from "./parts.mjs";
import { registerPage, usePageShown } from "./pages.mjs";
import { copyText } from "./notices.mjs";
import { CONNECT_COPY } from "./web-logos.mjs";
import { landedChat, opensElsewhere } from "./channels-model.mjs";
import { currentWorkspace, onWorkspaceChanged } from "./thread-actions.mjs";
import { CONNECTED_CHATS_TITLE, chatRowCopy, listedChats } from "./web-plugins.mjs";
import { t } from "./i18n.mjs";

const POLL_MS = 4000;

/** The workspace's chat connections and the person's identities in other people's chats, kept fresh while shown. */
export function useChannels() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const latest = useRef(0);
  const refresh = useCallback(() => {
    const request = ++latest.current;
    return bridge.list({}).then(next => { if (request === latest.current) { setData(next); setError(null); } }, cause => { if (request === latest.current) setError(cause.message); });
  }, []);
  useEffect(() => {
    void refresh();
    window.addEventListener("focus", refresh);
    const stop = onWorkspaceChanged(() => { latest.current++; setData(null); void refresh(); });
    return () => { latest.current++; window.removeEventListener("focus", refresh); stop(); };
  }, [refresh]);
  usePageShown(refresh);
  return { data, error, refresh };
}

/**
 * Connecting one chat app, the same way on every Mac surface (Channels, the
 * composer's nudge, the rail's chat-apps menu): iMessage, Telegram and Lark
 * return a code and link (`steps`) that stay up until the chat shows up; every
 * other app opens its own setup in the browser, and `steps` (with no
 * connection id) waits for a new chat of that app to appear. Once it does,
 * `landed` is that chat until `dismiss`, and `onConnected` runs.
 */
export function useChatAppConnect(app, { onConnected } = {}) {
  const [steps, setSteps] = useState(null);
  const [landed, setLanded] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const active = useRef(null), flight = useRef(false), generation = useRef(0), mounted = useRef(true);
  const queued = useRef([]), cleaning = useRef(null), known = useRef(new Set());
  const identity = useRef(app.id);
  const connected = useRef(onConnected);
  connected.current = onConnected;
  const enqueue = (pending, manual = false) => {
    if (!pending.connectionId) return;
    if (!queued.current.some(entry => entry.steps.connectionId === pending.connectionId)) queued.current.push({ steps: pending, manual });
  };
  const drain = useCallback(async function flush() {
    if (cleaning.current) {
      const done = await cleaning.current;
      return done && (queued.current.length ? flush() : true);
    }
    if (!queued.current.length) return true;
    const task = (async () => {
      while (queued.current.length) {
        const entry = queued.current[0];
        try {
          if (typeof bridge.cancelPending !== "function") throw new Error("Update AgentSky for Mac to cancel this setup. The setup is still active.");
          await bridge.cancelPending({ connectionId: entry.steps.connectionId, workspace: entry.steps.workspace });
          queued.current.shift();
        } catch (cause) {
          if (cause.code === "connection_not_pending") queued.current.shift();
          if (cause.code !== "connection_not_pending" || entry.manual) {
            if (mounted.current) setError(cause.message || t("The setup could not be canceled. Try again."));
            return false;
          }
        }
      }
      return true;
    })();
    cleaning.current = task;
    try { return await task; } finally { cleaning.current = null; }
  }, []);
  useEffect(() => {
    mounted.current = true;
    const invalidate = () => {
      generation.current++;
      if (active.current) enqueue(active.current);
      active.current = null; flight.current = false;
      if (mounted.current) { setSteps(null); setLanded(null); setBusy(false); setError(null); }
      void drain();
    };
    if (identity.current !== app.id) { identity.current = app.id; invalidate(); }
    const stop = onWorkspaceChanged(invalidate);
    return () => {
      mounted.current = false; stop();
      queueMicrotask(() => { if (!mounted.current) invalidate(); });
    };
  }, [app.id, drain]);
  useEffect(() => {
    if (!steps) return undefined;
    const epoch = generation.current;
    const timer = setInterval(() => {
      bridge.list({}).then(next => {
        if (!mounted.current || generation.current !== epoch || flight.current || active.current !== steps) return;
        const chat = landedChat(app, steps, next.chats, known.current);
        if (!chat) return;
        active.current = null; setSteps(null); setError(null); setLanded(chat); connected.current?.();
      }, () => {});
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [steps, app]);
  const connect = async () => {
    if (flight.current || active.current) return;
    flight.current = true;
    const epoch = ++generation.current;
    setBusy(true); setError(null); setLanded(null);
    try {
      if (!await drain() || !mounted.current || epoch !== generation.current) return;
      if (opensElsewhere(app)) {
        const before = await bridge.list({}).then(next => new Set(next.chats.filter(chat => chat.platform === app.id).map(chat => chat.id)), () => null);
        await bridge.openElsewhere({ platform: app.id });
        if (!before || !mounted.current || epoch !== generation.current) return;
        const waiting = { connectionId: null, url: null, code: null };
        known.current = before; active.current = waiting; setSteps(waiting);
      } else {
        const pending = await bridge.connect({ platform: app.id, workspace: currentWorkspace() });
        if (!mounted.current || epoch !== generation.current) { enqueue(pending); await drain(); return; }
        active.current = pending; setSteps(pending);
      }
    } catch (cause) {
      if (mounted.current && epoch === generation.current) setError(cause.message || t("The chat could not be connected. Try again."));
    } finally { if (mounted.current && epoch === generation.current) { flight.current = false; setBusy(false); } }
  };
  const cancel = async () => {
    const target = active.current;
    if (flight.current || !target) return;
    if (!target.connectionId) { active.current = null; setSteps(null); setError(null); return; }
    const epoch = generation.current;
    flight.current = true; setBusy(true); setError(null); enqueue(target, true);
    try {
      if (await drain() && mounted.current && epoch === generation.current && active.current?.connectionId === target.connectionId) {
        active.current = null; setSteps(null); setError(null); connected.current?.();
      }
    } finally { if (mounted.current && epoch === generation.current) { flight.current = false; setBusy(false); } }
  };
  const reopen = () => { setError(null); bridge.openElsewhere({ platform: app.id }).catch(cause => { if (mounted.current) setError(cause.message || t("The chat app could not be opened. Try again.")); }); };
  const dismiss = () => setLanded(null);
  return { busy, steps, landed, error, connect, cancel, reopen, dismiss };
}

/**
 * What it takes to finish connecting a chat, as the web's ChatConnectSteps: a
 * QR code and link to open it, and the code to send. `numbered` lays them out
 * as the popup's steps: open the app, then send the message.
 */
export function ConnectSteps({ app, steps, numbered = false }) {
  const copy = () => { if (steps.code) void copyText(steps.code, { done: "Code copied" }); };
  const qr = useMemo(() => (steps.url ? renderSVG(steps.url, { border: 1 }) : ""), [steps.url]);
  const open = html`
    ${qr ? html`<div class="channel-connect-qr" dangerouslySetInnerHTML=${{ __html: qr }} data-connect-qr></div>` : null}
    ${steps.url ? html`<a class="ui-button" data-variant="secondary" data-size="sm" href=${steps.url} target="_blank" rel="noreferrer" data-connect-url>${t("Open {name}", { name: app.name })}</a>` : null}
  `;
  const code = steps.code ? html`
    <button type="button" class="channel-connect-code" onClick=${copy} aria-label=${t("Copy code")} data-connect-code>
      <span class="channel-connect-code-text">${steps.code}</span>
      ${numbered ? html`<${Icon} name="lucide-copy" size=${13} />` : null}
    </button>
  ` : null;
  if (numbered) {
    return html`
      <ol class="channel-connect-list" data-connect-steps>
        <li>
          <span class="channel-connect-number" aria-hidden="true">1</span>
          <div class="channel-connect-step">
            <strong>${t("Open {name}", { name: app.name })}</strong>
            <span>${t("Scan the code with your phone, or open it on this Mac.")}</span>
            ${open}
          </div>
        </li>
        ${code ? html`
          <li>
            <span class="channel-connect-number" aria-hidden="true">2</span>
            <div class="channel-connect-step">
              <strong>${t("Send this message")}</strong>
              <span>${t("It is usually filled in for you. Click to copy it if not.")}</span>
              ${code}
            </div>
          </li>
        ` : null}
      </ol>
    `;
  }
  return html`
    <div class="channel-connect-steps" data-connect-steps>
      ${open}
      ${code}
      <p class="channel-waiting">${t("Waiting for {name}…", { name: app.name })}</p>
    </div>
  `;
}

function ConnectDialog({ app, connecting }) {
  const { steps, landed, busy, error } = connecting;
  if (landed) {
    return html`
      <${Dialog} title=${t("{name} connected", { name: app.name })} onClose=${connecting.dismiss} data-connect-done=${app.id}
        footer=${html`<${Button} autofocus onClick=${connecting.dismiss}>${t("Done")}</${Button}>`}>
        <div class="channel-connect-done">
          <span class="channel-connect-done-mark" aria-hidden="true"><${Icon} name="check" size=${18} /></span>
          <p>${t("Connected as")} <strong>${landed.label}</strong>${t(". Messages you send there now reach your agents.")}</p>
        </div>
      </${Dialog}>
    `;
  }
  if (!steps) return null;
  const elsewhere = !steps.connectionId;
  const footer = html`
    ${elsewhere ? html`<${Button} variant="secondary" onClick=${connecting.reopen} data-connect-reopen=${app.id}><${Icon} name="external" size=${14} />${t("Open again")}</${Button}>` : null}
    <${Button} variant="secondary" data-connect-cancel=${app.id} disabled=${busy} onClick=${connecting.cancel}>${t(CONNECT_COPY.cancel)}</${Button}>
  `;
  return html`
    <${Dialog} title=${t("Connect {name}", { name: app.name })} dismissible=${!busy} onClose=${connecting.cancel} footer=${footer} data-connect-dialog=${app.id}
      description=${elsewhere ? t("Finish in your browser. This updates by itself when you're done.") : t("Send one message from {name}. This updates by itself when it arrives.", { name: app.name })}>
      ${elsewhere ? null : html`<${ConnectSteps} app=${app} steps=${steps} numbered />`}
      <p class="channel-waiting" role="status"><${Spinner} label=${null} /> ${t("Waiting for {name}…", { name: app.name })}</p>
      ${error ? html`<${Notice} tone="danger">${t(error)}</${Notice}>` : null}
    </${Dialog}>
  `;
}

/** The Connect button for one chat app, with its steps dialog: what a plugin's details show for a chat app. */
export function ChatAppConnect({ app, label = "Connect", onConnected = null }) {
  const connecting = useChatAppConnect(app, { onConnected });
  return html`
    <${Button} disabled=${connecting.busy || Boolean(connecting.steps)} data-connect-platform=${app.id} onClick=${connecting.connect}>${t(label)}</${Button}>
    ${connecting.error && !connecting.steps ? html`<${StatePanel} kind="error" inline>${t(connecting.error)}</${StatePanel}>` : null}
    <${ConnectDialog} app=${app} connecting=${connecting} />
  `;
}

/**
 * A chat app's part of its plugin's details: its chats, named as the plugin's `parts` name them, each with Disconnect
 * (`DELETE /v1/plugins/chat:<app>` for that connection) or for a pairing nobody finished Cancel, which refuses and keeps
 * the chat if it has connected since this was read, and you in other people's chats on it, each with Unlink. Only `parts`
 * knows a chat that is not connected: `channels:list` lists connected chats, which is what a connect dialog waits for.
 */
export function ChatAppDetails({ app, parts = [], onChanged = null }) {
  const { data, error, refresh } = useChannels();
  const [failure, setFailure] = useState(null);
  const [busy, setBusy] = useState(false);
  const [gone, setGone] = useState([]);
  const run = async (work, refused) => {
    setFailure(null);
    setBusy(true);
    try {
      await work(); await refresh(); onChanged?.();
    } catch (cause) {
      setFailure(cause.message || refused);
      if (cause.code === "connection_not_pending") { await refresh(); onChanged?.(); }
    } finally { setBusy(false); }
  };
  const listed = listedChats(parts);
  const connected = data
    ? data.chats.filter((chat) => chat.platform === app.id && !chat.local).map((chat) => ({ ref: chat.id, name: parts.find((part) => part.ref === chat.id)?.name ?? chat.label, status: "added" }))
    : listed.filter((part) => part.status === "added");
  const chats = [...listed.filter((part) => part.status !== "added" && !connected.some((chat) => chat.ref === part.ref)), ...connected].filter((chat) => !gone.includes(chat.ref));
  const identities = (data?.identities ?? []).filter((identity) => identity.platform === app.id);
  if (error) return html`<${StatePanel} kind="error" inline action=${html`<button type="button" class="ui-button" data-variant="secondary" data-size="sm" onClick=${refresh}>${t("Try again")}</button>`}>${t("Your chats could not be loaded.")}</${StatePanel}>`;
  if (!chats.length && !identities.length) return null;
  return html`
    <div class="plugin-chat-app" data-chat-app-details=${app.id}>
      ${failure ? html`<${StatePanel} kind="error" inline>${failure}</${StatePanel}>` : null}
      ${chats.length ? html`
        <section class="plugin-flat-section" data-chat-app-chats>
          <h3>${t(CONNECTED_CHATS_TITLE)}</h3>
          <ul class="plugin-accounts">
            ${chats.map((chat) => { const { state, action } = chatRowCopy(chat); return html`<li key=${chat.ref} data-channel-connection=${chat.ref} data-part-status=${chat.status}><span>${chat.name}${state ? html` <span class="quiet" data-chat-state>${chat.pending ? t(state) : html`<span class="plugin-needs-you">${t(state)}</span>`}</span>` : null}</span>
              <${Button} variant="ghost" size="sm" disabled=${busy} onClick=${() => run(async () => { await (chat.pending ? bridge.cancelPending({ connectionId: chat.ref, workspace: currentWorkspace() }) : plugins.remove({ id: `chat:${app.id}`, connectionId: chat.ref })); setGone((rows) => [...rows, chat.ref]); }, t("The chat could not be disconnected. Try again."))}>${t(action)}</${Button}></li>`; })}
          </ul>
        </section>` : null}
      ${identities.length ? html`
        <div class="plugin-gives" data-chat-identities>
          <h4>${t("You in other people's chats")}</h4>
          <ul class="plugin-accounts">
            ${identities.map((identity) => html`<li key=${identity.id} data-chat-identity=${identity.id}><span>${identity.displayName ?? identity.externalUserId}</span>
              <${Button} variant="ghost" size="sm" disabled=${busy} onClick=${() => run(() => bridge.unlink({ identityId: identity.id }), t("The identity could not be unlinked. Try again."))}>${t("Disconnect")}</${Button}></li>`)}
          </ul>
        </div>` : null}
    </div>
  `;
}

/** Chat apps are plugins now; this page only takes old links to the Plugins page. */
function ChannelsPage({ context }) {
  useEffect(() => { context.openPage("plugins"); }, []);
  return null;
}

registerPage({ id: "channels", title: t("Message your agents"), icon: "chat", nav: false, render: (context) => html`<${ChannelsPage} context=${context} />` });

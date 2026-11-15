import { html, useCallback, useEffect, useRef, useState } from "htm/preact/standalone";
import * as bridge from "./bridge.mjs";
import { BROWSER_LOGINS_COPY } from "./browser-logins-model.mjs";
import { Icon } from "./icons.mjs";
import { ShellChannel } from "./live-browser-model.mjs";
import { Badge, Button, StatePanel } from "./parts.mjs";
import { StatusBar } from "./status-bar.mjs";
import { t } from "./i18n.mjs";

const COPY = BROWSER_LOGINS_COPY.live;
const POLL_MS = 3000;
const RENEW_MS = 10_000;
const RECONNECT_MS = 3000;
const channels = new Map();

bridge.on("liveBrowser:stream", ({ streamId, ...event }) => channels.get(streamId)?.deliver(event));

/** Opens a stream through the shell and answers its channel and password; rejects with the platform's refusal. */
async function openStream(sessionId) {
  const streamId = crypto.randomUUID();
  const channel = new ShellChannel({
    write: (bytes) => void bridge.liveBrowser.send({ streamId, bytes }).catch(() => {}),
    end: () => { channels.delete(streamId); void bridge.liveBrowser.close({ streamId }).catch(() => {}); },
  });
  channels.set(streamId, channel);
  try {
    const { password } = await bridge.liveBrowser.open({ sessionId, streamId });
    return { channel, password };
  } catch (cause) {
    channels.delete(streamId);
    throw cause;
  }
}

/**
 * The chat's browser, shared live with everyone who may use the chat: the web's
 * view (`LiveBrowserShare.tsx`), on the same routes and the same relay. All of
 * them see one screen; one person at a time has control, and the server, not
 * this view, keeps everyone else's input out. Renders nothing unless the owner
 * is sharing. `onCover` says when it covers the panel, so the native page steps
 * aside; `active` is false while the Browser tab is not on screen.
 */
export function LiveBrowserShare({ sessionId, active = true, onCover }) {
  const [share, setShare] = useState(null);
  const [observation, setObservation] = useState(null);
  const [link, setLink] = useState("connecting");
  const [hidden, setHidden] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const screen = useRef(null);
  const rfb = useRef(null);
  const shareId = share?.status === "live" ? share.id : null;
  const controlling = share?.you.controlling ?? false;
  const covers = observation !== null || share !== null && !hidden;

  const control = useCallback(async (body) => {
    const next = await bridge.liveBrowser.control({ sessionId, ...body });
    setShare(next.share);
  }, [sessionId]);

  useEffect(() => {
    onCover?.(covers);
    return () => onCover?.(false);
  }, [covers, onCover]);

  useEffect(() => {
    setObservation(null);
    setShare(null);
    if (!active) return;
    let stopped = false;
    let timer;
    const refresh = async () => {
      const next = await bridge.liveBrowser.state({ sessionId, observe: true }).catch(() => undefined);
      if (stopped) return;
      setObservation(next?.observation ?? null);
      if (next) {
        setShare(next.share);
        if (next.share?.you.requested && !next.share.controller) void control({ action: "request" }).catch(() => {});
      }
      if (!next?.unavailable) timer = setTimeout(() => void refresh(), POLL_MS);
    };
    void refresh();
    return () => { stopped = true; clearTimeout(timer); };
  }, [sessionId, control, active]);

  useEffect(() => {
    if (!controlling) return undefined;
    const timer = setInterval(() => void control({ action: "renew" }).catch(() => {}), RENEW_MS);
    return () => clearInterval(timer);
  }, [controlling, control]);

  useEffect(() => {
    if (!shareId || hidden || !active) return undefined;
    let stopped = false;
    let retry;
    const reconnect = (state) => {
      if (stopped) return;
      setLink(state);
      retry = setTimeout(() => void connect(), RECONNECT_MS);
    };
    const connect = async () => {
      // Loaded before the stream opens: the server speaks first, and noVNC must be there to hear it.
      const { default: RFB } = await import("@novnc/novnc");
      if (stopped) return;
      let stream;
      try {
        stream = await openStream(sessionId);
      } catch (cause) {
        reconnect(cause.code === "browser_asleep" ? "asleep" : "lost");
        return;
      }
      if (stopped || !screen.current) { stream.channel.close(); return; }
      const credentials = { password: stream.password };
      const client = new RFB(screen.current, stream.channel, { shared: true, credentials });
      client.addEventListener("credentialsrequired", () => client.sendCredentials(credentials));
      client.scaleViewport = true;
      client.resizeSession = false;
      client.focusOnClick = true;
      client.background = "transparent";
      client.viewOnly = true;
      client.addEventListener("connect", () => { if (!stopped) setLink("live"); });
      client.addEventListener("disconnect", () => {
        rfb.current = null;
        reconnect("lost");
      });
      rfb.current = client;
    };
    setLink("connecting");
    void connect().catch(() => reconnect("lost"));
    return () => {
      stopped = true;
      clearTimeout(retry);
      rfb.current?.disconnect();
      rfb.current = null;
    };
  }, [shareId, hidden, active, sessionId]);

  useEffect(() => {
    const client = rfb.current;
    if (!client) return;
    client.viewOnly = !controlling;
    if (controlling) client.focus();
  }, [controlling, link]);

  if (observation) return html`
    <section class="live-browser" aria-label=${t(COPY.title)}>
      <header class="live-browser-head">
        <${Icon} name="lucide-monitor-play" size=${14} />
        <div class="live-browser-title"><h2>${t(COPY.title)}</h2>${observation.open ? html`<p>${observation.title || observation.url}</p>` : null}</div>
        <${Badge}>${t(COPY.viewOnly)}<//>
      </header>
      <div class="live-browser-stage">
        ${observation.open ? html`<img class="live-browser-screen" src=${`data:image/jpeg;base64,${observation.jpeg}`} alt=${observation.title || t(COPY.title)} draggable=${false} />`
          : html`<${StatePanel} kind="empty">${t(COPY.observationWaiting)}<//>`}
      </div>
    </section>`;
  if (!share) return null;

  const run = async (work) => {
    setBusy(true);
    setError(null);
    try { await work(); } catch (cause) { setError(cause.message); } finally { setBusy(false); }
  };
  const act = (body) => run(() => control(body));
  const stop = () => run(async () => { await bridge.liveBrowser.stop({ sessionId }); setShare(null); });

  if (hidden) {
    return html`
      <div class="live-browser-bar">
        <${Icon} name="lucide-users" size=${14} />
        <span>${t(COPY.sharing, { name: share.owner.name })}</span>
        <${Button} size="xs" variant="ghost" onClick=${() => setHidden(false)}>${t(COPY.open)}<//>
      </div>
    `;
  }

  const waiting = share.requests[0];
  const mayPass = waiting && (share.you.owner || controlling);
  const holder = share.controller;
  const line = share.status !== "live" ? t(COPY.ready)
    : controlling ? t(COPY.controlling)
      : holder ? t(COPY.held, { name: holder.name })
        : t(COPY.free);
  const notice = link === "asleep" ? t(COPY.asleep)
    : link === "lost" ? t(COPY.lost)
      : t(COPY.opening);

  return html`
    <section class="live-browser" aria-label=${t(COPY.title)}>
      <header class="live-browser-head">
        <${Icon} name="lucide-monitor-play" size=${14} />
        <div class="live-browser-title">
          <div><h2>${t(COPY.title)}</h2>${controlling ? null : html`<${Badge}>${t(COPY.viewOnly)}<//>`}</div>
          <p role="status">${line}</p>
        </div>
        <div class="live-browser-actions">
          ${share.you.owner ? html`<${Button} variant="ghost" size="xs" disabled=${busy} onClick=${stop}>${t(COPY.stop)}<//>` : null}
          ${mayPass ? html`<${Button} variant="secondary" size="xs" disabled=${busy} onClick=${() => act({ action: "grant", userId: waiting.id })}>${t(COPY.give, { name: waiting.name })}<//>` : null}
          ${controlling
            ? html`<${Button} size="xs" disabled=${busy} onClick=${() => act({ action: "release" })}>${t(COPY.handBack)}<//>`
            : share.you.requested
              ? html`<${Button} variant="secondary" size="xs" disabled=${busy} onClick=${() => act({ action: "cancel" })}>${t(COPY.cancel)}<//>`
              : share.you.owner
                ? html`<${Button} size="xs" disabled=${busy || share.status !== "live"} onClick=${() => act({ action: "take" })}>${t(COPY.take)}<//>`
                : html`<${Button} size="xs" disabled=${busy || share.status !== "live"} onClick=${() => act({ action: "request" })}>${t(COPY.request)}<//>`}
          <${Button} size="xs" variant="ghost" onClick=${() => setHidden(true)}>${t(COPY.hide)}<//>
        </div>
      </header>
      <div class="live-browser-stage">
        <div class="live-browser-screen" ref=${screen}></div>
        ${share.status !== "live" || link !== "live" ? html`
          <div class="live-browser-wait">
            <${StatePanel} kind=${link === "asleep" && share.status === "live" ? "empty" : "loading"}>${share.status !== "live" ? t(COPY.ready) : notice}<//>
          </div>
        ` : null}
      </div>
      ${error ? html`<${StatusBar} placement="composer" tone="danger" role="alert" label=${error} />` : null}
      <p class="live-browser-note">
        ${share.you.owner
          ? t(COPY.ownerNote)
          : t(COPY.teammateNote, { name: share.owner.name })}
      </p>
    </section>
  `;
}

/** The owner's switch for sharing the chat's browser, in the Browser logins panel. Renders nothing where sharing is unavailable. */
export function LiveBrowserShareOption({ sessionId }) {
  const [state, setState] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    let stopped = false;
    void bridge.liveBrowser.state({ sessionId }).then((next) => { if (!stopped) setState(next); }, () => {});
    return () => { stopped = true; };
  }, [sessionId]);

  const owner = state?.share?.you.owner ?? false;
  if (!state?.can_start && !owner) return null;

  const toggle = async () => {
    setBusy(true);
    setError(null);
    try {
      if (owner) {
        await bridge.liveBrowser.stop({ sessionId });
        setState({ share: null, can_start: true });
      } else setState(await bridge.liveBrowser.start({ sessionId }));
    } catch (cause) {
      setError(cause.message);
    } finally {
      setBusy(false);
    }
  };

  return html`
    <div class="live-browser-option">
      <p>${owner ? t(COPY.optionOn) : t(COPY.optionOff)}</p>
      <${Button} size="xs" variant="secondary" disabled=${busy} onClick=${toggle}>${busy ? t(COPY.working) : owner ? t(COPY.stop) : t(COPY.share)}<//>
    </div>
    ${error ? html`<${StatusBar} placement="composer" tone="danger" role="alert" label=${error} />` : null}
  `;
}

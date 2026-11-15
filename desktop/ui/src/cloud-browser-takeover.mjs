import { html, useCallback, useEffect, useRef, useState } from "htm/preact/standalone";
import * as bridge from "./bridge.mjs";
import { BROWSER_LOGINS_COPY } from "./browser-logins-model.mjs";
import { Icon } from "./icons.mjs";
import { ShellChannel } from "./live-browser-model.mjs";
import { StatePanel } from "./parts.mjs";
import { t } from "./i18n.mjs";
import { BROWSER_CONTROL_COPY, BROWSER_COPY, browserControl } from "./web-browser-start.mjs";

const POLL_MS = 10_000;
const RECONNECT_MS = 3000;
const channels = new Map();

bridge.on("liveBrowser:stream", ({ streamId, ...event }) => channels.get(streamId)?.deliver(event));

/**
 * Who holds a cloud chat's browser and the toolbar's Take over or Hand back for it, through the shared
 * `browserControl` rule the web reads too. Whether the person holds it is read from the platform while the panel is
 * on screen; Take over and Hand back call the session's operations and move it at once.
 */
export function useCloudTakeOver(sessionId, active, onError) {
  const [held, setHeld] = useState(false);
  const [busy, setBusy] = useState(false);
  const acting = useRef(false);

  useEffect(() => {
    setHeld(false);
    if (!active || !sessionId) return undefined;
    let stopped = false;
    const refresh = () => bridge.liveBrowser.takeoverHeld({ sessionId }).then((answer) => {
      if (!stopped && !acting.current) setHeld(answer?.held === true);
    }, () => {});
    void refresh();
    const timer = setInterval(() => void refresh(), POLL_MS);
    return () => { stopped = true; clearInterval(timer); };
  }, [sessionId, active]);

  const act = useCallback(async (action) => {
    acting.current = true;
    setBusy(true);
    onError?.(null);
    try {
      if (action === "take-over") setHeld((await bridge.liveBrowser.takeOver({ sessionId }))?.held === true);
      else {
        await bridge.liveBrowser.handBack({ sessionId });
        setHeld(false);
      }
    } catch (cause) {
      onError?.(cause.message);
    } finally {
      acting.current = false;
      setBusy(false);
    }
  }, [sessionId, onError]);

  const rule = browserControl(held ? "person" : "agent", null).takeOver;
  return { held, takeOver: rule ? { held: rule.held, disabled: busy, onClick: () => void act(rule.action) } : null };
}

async function openStream(sessionId) {
  const streamId = crypto.randomUUID();
  const channel = new ShellChannel({
    write: (bytes) => void bridge.liveBrowser.send({ streamId, bytes }).catch(() => {}),
    end: () => { channels.delete(streamId); void bridge.liveBrowser.close({ streamId }).catch(() => {}); },
  });
  channels.set(streamId, channel);
  try {
    const { password } = await bridge.liveBrowser.openTakeover({ sessionId, streamId });
    return { channel, password };
  } catch (cause) {
    channels.delete(streamId);
    throw cause;
  }
}

/**
 * The cloud chat's browser live, for the person who took it over: the same stream the web shows, opened through the
 * shell as the shared browser's is, and theirs to drive until they hand it back from the toolbar.
 */
export function CloudBrowserTakeover({ sessionId, active = true }) {
  const [link, setLink] = useState("connecting");
  const screen = useRef(null);
  const rfb = useRef(null);

  useEffect(() => {
    if (!active) return undefined;
    let stopped = false;
    let retry;
    const reconnect = () => {
      if (stopped) return;
      setLink("lost");
      retry = setTimeout(() => void connect().catch(reconnect), RECONNECT_MS);
    };
    const connect = async () => {
      const { default: RFB } = await import("@novnc/novnc");
      if (stopped) return;
      const stream = await openStream(sessionId);
      if (stopped || !screen.current) { stream.channel.close(); return; }
      const credentials = { password: stream.password };
      const client = new RFB(screen.current, stream.channel, { shared: false, credentials });
      client.addEventListener("credentialsrequired", () => client.sendCredentials(credentials));
      client.scaleViewport = true;
      client.resizeSession = false;
      client.focusOnClick = true;
      client.background = "transparent";
      client.addEventListener("connect", () => { if (!stopped) { setLink("live"); client.focus(); } });
      client.addEventListener("disconnect", () => { rfb.current = null; reconnect(); });
      rfb.current = client;
    };
    setLink("connecting");
    void connect().catch(reconnect);
    return () => {
      stopped = true;
      clearTimeout(retry);
      rfb.current?.disconnect();
      rfb.current = null;
    };
  }, [sessionId, active]);

  return html`
    <section class="live-browser" data-cloud-takeover aria-label=${t(BROWSER_COPY.agentBrowser)}>
      <header class="live-browser-head">
        <${Icon} name="lucide-monitor-play" size=${14} />
        <div class="live-browser-title">
          <div><h2>${t(BROWSER_COPY.agentBrowser)}</h2></div>
          <p role="status">${t(BROWSER_CONTROL_COPY.person)}</p>
        </div>
      </header>
      <div class="live-browser-stage">
        <div class="live-browser-screen" ref=${screen}></div>
        ${link !== "live" ? html`<div class="live-browser-wait"><${StatePanel} kind="loading">${link === "lost" ? t(BROWSER_LOGINS_COPY.live.lost) : t(BROWSER_LOGINS_COPY.live.opening)}<//></div>` : null}
      </div>
    </section>
  `;
}

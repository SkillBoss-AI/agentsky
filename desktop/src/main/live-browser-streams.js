"use strict";

const STREAM_ID = /^[A-Za-z0-9_-]{1,64}$/;
const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);
const MAX_STREAMS = 4;

function refuse(code, message) {
  return Object.assign(new Error(message), { code });
}

/** A stream address the shell will open: encrypted, or plain only to this machine, as a local development server is. */
function streamUrl(value) {
  let url;
  try {
    url = new URL(String(value));
  } catch {
    throw refuse("invalid_stream", "The shared browser could not be reached.");
  }
  const local = LOOPBACK.has(url.hostname) || url.hostname.endsWith(".localhost");
  if (url.protocol !== "wss:" && !(url.protocol === "ws:" && local)) throw refuse("invalid_stream", "The shared browser could not be reached.");
  return url.href;
}

/**
 * The sockets behind the Mac's view of a shared browser. The interface may not
 * connect anywhere itself (`connect-src 'self'`), so the shell opens the stream
 * and passes its bytes both ways as `liveBrowser:stream` events and `send`
 * calls, to the one page that asked. What may be typed into the browser is
 * decided by the relay, not here.
 */
class LiveBrowserStreams {
  constructor({ connect = (url) => new WebSocket(url) } = {}) {
    this.connect = connect;
    this.streams = new Map();
  }

  /** Opens `streamId` on `url` for the page `sender`; progress arrives as `liveBrowser:stream` events. */
  open(streamId, url, sender) {
    if (!STREAM_ID.test(String(streamId))) throw refuse("invalid_stream", "The shared browser could not be reached.");
    if (this.streams.has(streamId) || this.streams.size >= MAX_STREAMS) throw refuse("too_many_streams", "The shared browser could not be reached.");
    const socket = this.connect(streamUrl(url));
    socket.binaryType = "arraybuffer";
    const emit = (event) => {
      if (this.streams.get(streamId)?.socket === socket && !sender.isDestroyed()) sender.send("liveBrowser:stream", { streamId, ...event });
    };
    const left = (details) => {
      if (details?.isMainFrame !== false && !details?.isSameDocument) this.close(streamId);
    };
    const gone = () => this.close(streamId);
    this.streams.set(streamId, {
      socket,
      release() {
        sender.removeListener("did-start-navigation", left);
        sender.removeListener("destroyed", gone);
      },
    });
    socket.onopen = () => emit({ type: "open" });
    socket.onmessage = (event) => emit({ type: "data", bytes: new Uint8Array(event.data) });
    socket.onerror = () => emit({ type: "error" });
    socket.onclose = (event) => {
      emit({ type: "close", code: event.code, reason: event.reason });
      this.forget(streamId, socket);
    };
    sender.on("did-start-navigation", left);
    sender.once("destroyed", gone);
  }

  /** One message from the page. A stream that has ended takes nothing. */
  write(streamId, bytes) {
    const stream = this.streams.get(streamId);
    if (stream?.socket.readyState === 1) stream.socket.send(bytes);
  }

  close(streamId) {
    const stream = this.streams.get(streamId);
    if (!stream) return;
    this.forget(streamId, stream.socket);
    stream.socket.close();
  }

  forget(streamId, socket) {
    const stream = this.streams.get(streamId);
    if (stream?.socket !== socket) return;
    this.streams.delete(streamId);
    stream.release();
  }
}

module.exports = { LiveBrowserStreams };

const CONNECTING = 0;
const OPEN = 1;
const CLOSED = 3;

/**
 * What noVNC takes in place of a WebSocket, for a stream the shell holds: the
 * interface may not connect anywhere itself. `write` and `end` go to the shell;
 * `deliver` takes the shell's `liveBrowser:stream` events.
 */
export class ShellChannel {
  binaryType = "arraybuffer";
  protocol = "";
  readyState = CONNECTING;
  onopen = null;
  onmessage = null;
  onerror = null;
  onclose = null;

  constructor({ write, end }) {
    this.write = write;
    this.end = end;
  }

  send(data) {
    if (this.readyState === OPEN) this.write(data.slice());
  }

  close() {
    if (this.readyState === CLOSED) return;
    this.end();
    this.finish({ code: 1000, reason: "", wasClean: true });
  }

  finish(event) {
    if (this.readyState === CLOSED) return;
    this.readyState = CLOSED;
    this.onclose?.(event);
  }

  deliver(event) {
    if (event.type === "open") {
      this.readyState = OPEN;
      this.onopen?.({});
    } else if (event.type === "data") {
      const { buffer, byteOffset, byteLength } = event.bytes;
      this.onmessage?.({ data: buffer.slice(byteOffset, byteOffset + byteLength) });
    } else if (event.type === "error") {
      this.onerror?.({});
    } else if (event.type === "close") {
      this.finish({ code: event.code ?? 1006, reason: event.reason ?? "", wasClean: false });
    }
  }
}

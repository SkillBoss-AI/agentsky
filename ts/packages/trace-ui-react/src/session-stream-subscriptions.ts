import type {SessionStreamEvent, TransportAdapter} from '@agent/trace-store';

type Listener = (event: SessionStreamEvent & {column?: string}) => void;

/** Own the existing stream connections for one authenticated browser scope.
 * View listeners may leave while observation continues; a scope change closes
 * every transport before accepting another account's connections.
 */
export function createSessionStreamSubscriptions(onError: (error: unknown) => void) {
  let subject: string | null = null;
  const streams = new Map<string, {
    transport: TransportAdapter;
    listener: Listener | null;
    observe: Listener;
    disposed: boolean;
  }>();

  const clear = () => {
    for (const stream of streams.values()) {
      stream.disposed = true;
      stream.listener = null;
      stream.transport.close();
    }
    streams.clear();
  };

  return {
    bind(nextSubject: string | null) {
      if (nextSubject === subject) return;
      clear();
      subject = nextSubject;
    },
    attach(
      owner: string,
      key: string,
      connect: () => TransportAdapter,
      observe: Listener,
      listener: Listener,
    ) {
      if (!owner || owner !== subject) throw new Error('Stream owner is not the current viewer');
      const previous = streams.get(key);
      if (previous) {
        previous.disposed = true;
        previous.listener = null;
        previous.transport.close();
      }
      const stream = {transport: connect(), listener: listener as Listener | null, observe, disposed: false};
      streams.set(key, stream);
      void (async () => {
        try {
          for await (const event of stream.transport.events()) {
            if (stream.disposed || subject !== owner) break;
            stream.observe(event);
            stream.listener?.(event);
          }
        } catch (error) {
          if (!stream.disposed) onError(error);
        } finally {
          stream.transport.close();
          if (streams.get(key) === stream) streams.delete(key);
        }
      })();
      return (keepAlive = true) => {
        stream.listener = null;
        if (!keepAlive) {
          stream.disposed = true;
          stream.transport.close();
          if (streams.get(key) === stream) streams.delete(key);
        }
      };
    },
    releaseDetached(key: string) {
      const stream = streams.get(key);
      if (!stream || stream.listener) return false;
      stream.disposed = true;
      stream.transport.close();
      streams.delete(key);
      return true;
    },
    closeDetached() {
      const released: string[] = [];
      for (const [key, stream] of streams) {
        if (stream.listener) continue;
        stream.disposed = true;
        stream.transport.close();
        streams.delete(key);
        released.push(key);
      }
      return released;
    },
    dispose() {
      clear();
      subject = null;
    },
  };
}

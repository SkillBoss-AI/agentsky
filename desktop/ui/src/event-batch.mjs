const FRAME_FALLBACK_MS = 50;

function nextFrame(run) {
  let done = false;
  const once = () => {
    if (done) return;
    done = true;
    cancelAnimationFrame(frame);
    clearTimeout(timer);
    run();
  };
  const frame = requestAnimationFrame(once);
  const timer = setTimeout(once, FRAME_FALLBACK_MS);
}

/**
 * Holds what an agent streams until the next frame, so a burst of events costs
 * one state update and one layout instead of one each. `apply` receives a
 * `Map` of each thread's key to its events, in order. An event that is not the
 * agent's own output (a status change, a person's message) applies at once,
 * after anything held. `flush` applies what is held now; call it before any
 * other change to a thread, so nothing overtakes an event already received.
 */
export function createEventBatch(apply, schedule = nextFrame) {
  let held = new Map();
  let waiting = false;
  const flush = () => {
    if (held.size === 0) return;
    const batch = held;
    held = new Map();
    apply(batch);
  };
  return {
    add(key, event) {
      if (held.has(key)) held.get(key).push(event);
      else held.set(key, [event]);
      if (!/^agent\./.test(event.type ?? "")) return flush();
      if (waiting) return undefined;
      waiting = true;
      schedule(() => {
        waiting = false;
        flush();
      });
      return undefined;
    },
    flush,
  };
}

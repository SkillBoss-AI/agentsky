/**
 * The request id of the request this code runs for, held across awaits, so a call to the pod made deep inside a turn
 * carries the id of the request that started it. Server only (Node's AsyncLocalStorage); importing it publishes the
 * reader `requestIdHeaders()` in `./request-correlation` uses.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { publishCurrentRequestId } from "./request-correlation";

const current = new AsyncLocalStorage<string>();
publishCurrentRequestId(() => current.getStore());

export { requestIdHeaders } from "./request-correlation";

/** Runs work as part of the request `id`. */
export function withRequestId<T>(id: string, work: () => T): T {
  return current.run(id, work);
}

/** The id of the surrounding request, or undefined outside one (a background sweep, a timer). */
export function currentRequestId(): string | undefined {
  return current.getStore();
}

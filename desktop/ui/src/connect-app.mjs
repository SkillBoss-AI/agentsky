import { parsePluginId } from "./web-plugins.mjs";

/** How often the Mac reads an app's accounts again while its sign-in is open in the browser. */
export const CONNECT_POLL_MS = 3000;
/** How long a sign-in that was left still counts when it finishes. */
export const CONNECT_LATE_MS = 10 * 60_000;

const plain = (english, values) => english.replace(/\{(\w+)\}/g, (match, key) => (values && key in values ? String(values[key]) : match));
const accounts = (detail) => (detail?.parts ?? []).filter((part) => part.type === "connection");
const pendingConnections = new WeakMap();

/**
 * Add a plugin, or connect it when it signs in (an app): the Mac's one Connect, the web's connectApp in the Mac's
 * terms. An app's sign-in opens in the person's browser, where their passwords and provider sessions are (a provider
 * such as Google refuses sign-in inside an app window); the Mac then reads that app's accounts every few seconds and
 * answers `opened` as soon as the browser accepts the URL. The card is then usable even if the browser is closed
 * or the Mac is controlled in the background. A new account produces one notice "{App} connected" and calls
 * `onLateConnect` to refresh the card, without depending on window focus. `onSettled` hears how the wait ended
 * ("connected", "cancelled", "failed", or "expired" when the time for a late sign-in ran out). The browser's return
 * page opens `agentsky://connected`, which `onResult` delivers: it reads the accounts at once, and only a new account
 * counts as connected. The answer's `stop` ends the wait. Anything that needs the person other
 * than a sign-in answers `needs_you` with its steps, for the
 * details to show; adding without a sign-in answers `added`. A refusal answers `failed` in the platform's words.
 *
 * `deps` are the Mac's own: `plugins` (the plugins bridge: `add`, `detail`), `openExternal(url)`, `notify(text)`,
 * `t`, `events` (the window, to check immediately on focus as well as polling), and `onResult(listener)`, which
 * subscribes to return links and answers the stop.
 */
export async function connectApp(plugin, { plugins, openExternal, notify = () => {}, t = plain, events = globalThis.window, connectionId = null, onLateConnect = () => {}, onSettled = () => {}, onResult = () => () => {}, pollMs = CONNECT_POLL_MS, lateMs = CONNECT_LATE_MS } = {}) {
  const parsed = parsePluginId(plugin.id);
  const signsIn = parsed?.source === "app";
  let answer;
  let before = null;
  try {
    const [added, detail] = await Promise.all([plugins.add({ id: plugin.id, ...(signsIn ? { body: { return_to: "mac", ...(connectionId ? { connection_id: connectionId } : {}) } } : {}) }), signsIn ? plugins.detail({ id: plugin.id }).catch(() => null) : null]);
    answer = added;
    before = detail ? new Set([...accounts(plugin), ...accounts(detail)].map(part => part.ref)) : null;
  } catch (cause) {
    return { kind: "failed", message: cause?.message || t("This app could not be added. Try again.") };
  }
  const address = answer?.next?.url;
  if (!signsIn || !address) {
    if (answer?.status === "needs_you") return { kind: "needs_you", steps: answer.next?.steps ?? [], ...(address ? { url: address } : {}) };
    return { kind: "added" };
  }
  try {
    await openExternal(address);
  } catch (cause) {
    return { kind: "failed", message: cause?.message || t("Couldn't start connecting {name}. Try again.", { name: plugin.name }) };
  }

  let pending = pendingConnections.get(plugins);
  if (!pending) { pending = new Map(); pendingConnections.set(plugins, pending); }
  pending.get(plugin.id)?.();
  let stop;
  {
    let active = true;
    let reading = false;
    let stopResults = () => {};
    stop = () => {
      active = false;
      clearInterval(timer);
      clearTimeout(expiry);
      stopResults();
      events?.removeEventListener?.("focus", check);
      if (pending.get(plugin.id) === stop) pending.delete(plugin.id);
    };
    const check = async () => {
      if (!active || reading) return;
      reading = true;
      try {
        const detail = await plugins.detail({ id: plugin.id }).catch(() => null);
        if (!active || !detail) return;
        if (!connectionId && before === null) { before = new Set(accounts(detail).map(part => part.ref)); return; }
        const repaired = connectionId && accounts(detail).some(part => part.ref === connectionId && part.status === "added" && (part.healthy === true || part.dead === false));
        const added = before && accounts(detail).some(part => part.status === "added" && !before.has(part.ref));
        if (connectionId ? repaired : added) {
          stop();
          notify(t("{name} connected", { name: plugin.name }));
          onLateConnect();
          onSettled({ kind: "connected" });
        }
      } finally {
        reading = false;
      }
    };
    const timer = setInterval(check, pollMs);
    const expiry = setTimeout(() => { stop(); onSettled({ kind: "expired" }); }, lateMs);
    timer.unref?.();
    expiry.unref?.();
    pending.set(plugin.id, stop);
    events?.addEventListener?.("focus", check);
    stopResults = onResult(({ app, status }) => {
      if (app !== parsed.key) return;
      if (status === "connected") { check(); return; }
      stop();
      onSettled({ kind: status === "failed" ? "failed" : "cancelled" });
    });
  }
  return { kind: "opened", stop };
}

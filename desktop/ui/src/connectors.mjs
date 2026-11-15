import { html, useCallback, useEffect, useRef, useState } from "htm/preact/standalone";
import { connectors as bridge, plugins } from "./bridge.mjs";
import { Icon, Spinner } from "./icons.mjs";
import { Button, Card, Select } from "./parts.mjs";
import { usePageShown } from "./pages.mjs";
import { notify } from "./notices.mjs";
import { CONNECTORS_COPY as COPY, fillCopy } from "./web-app-copy.mjs";
import { PLUGIN_SHARE_COPY, accountLabel, pluginAccountShare, pluginAccountShareWrites, withPluginShare } from "./web-plugins.mjs";
import { t } from "./i18n.mjs";

const WAIT_POLL_MS = 3000;
const WAIT_SLOW_MS = 45000;

/** What the waiting card says: opening the consent page, waiting on it, or a hint once the wait runs long. */
export function waitingCopy(waiting, slow) {
  const many = waiting.slug === "social_publishing";
  if (!waiting.opened) return { title: t("Opening {name} in your browser…", { name: waiting.name }), detail: t("Sign in there to connect it.") };
  if (slow) return { title: t("Still waiting for {name}", { name: waiting.name }), detail: t("Finish in the browser tab that opened. That browser has to be signed in to agentsky.dev — if the tab is gone, open it again.") };
  return {
    title: t("Finish connecting {name} in your browser", { name: waiting.name }),
    detail: many ? t("Connect as many accounts as you like. This page updates by itself as each one lands.") : t("This page updates by itself when you're done."),
  };
}

/** The card shown while an app's consent page is open in the browser. */
export function Waiting({ waiting, onReopen, onCancel }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    setSlow(false);
    if (!waiting.opened) return undefined;
    const timer = setTimeout(() => setSlow(true), WAIT_SLOW_MS);
    return () => clearTimeout(timer);
  }, [waiting.slug, waiting.since, waiting.opened]);
  const copy = waitingCopy(waiting, slow);
  return html`
    <${Card} tone="quiet" class="connector-waiting" role="status" aria-live="polite" data-connector-waiting=${waiting.slug} data-phase=${waiting.opened ? (slow ? "slow" : "waiting") : "opening"}>
      <span class="connector-waiting-mark">
        <${Logo} name=${waiting.name} slug=${waiting.slug} src=${waiting.imgSrc ?? null} />
        <span class="connector-waiting-spin"><${Spinner} label=${null} /></span>
      </span>
      <div class="connector-waiting-text">
        <strong>${copy.title}</strong>
        <span>${copy.detail}</span>
      </div>
      <div class="connector-waiting-actions">
        ${waiting.opened ? html`<${Button} variant="secondary" size="sm" onClick=${onReopen}><${Icon} name="lucide-external-link" size=${14} />${t("Open again")}</${Button}>` : null}
        <${Button} variant="ghost" size="sm" onClick=${onCancel}>${t("Cancel")}</${Button}>
      </div>
    </${Card}>
  `;
}

/** The person's connections grouped by app, one group per app in first-seen order. */
export function groupConnections(connections) {
  const groups = new Map();
  for (const row of connections ?? []) {
    if (!groups.has(row.appSlug)) groups.set(row.appSlug, { appSlug: row.appSlug, appName: row.appName, accounts: [] });
    groups.get(row.appSlug).accounts.push(row);
  }
  const connected = (account, at) => Number.isFinite(Date.parse(account.createdAt ?? "")) ? t("Connected {when}", { when: new Date(account.createdAt).toLocaleString() }) : t("Account {number}", { number: at + 1 });
  return [...groups.values()].map((group) => ({ ...group, accounts: group.accounts.map((account, at) => ({ ...account,
    displayLabel: group.accounts.filter((entry) => entry.label === account.label).length > 1
      ? `${account.label} · ${connected(account, at)}` : account.label,
  })) }));
}

const marks = new Map();
const INVERTED_IN_DARK = new Set(["github", "notion"]);

function markOf(src, slug) {
  const key = `${slug ?? ""}|${src ?? ""}`;
  if (!marks.has(key)) marks.set(key, bridge.logo({ src, slug }).then((answer) => answer.dataUrl, () => null));
  return marks.get(key);
}

/** An app's mark, fetched as soon as it is shown, or its first letters while it loads. */
export function Logo({ name, src = null, slug = null }) {
  const [url, setUrl] = useState(null);
  useEffect(() => {
    setUrl(null);
    if (!src && !slug) return undefined;
    let live = true;
    markOf(src, slug).then((found) => { if (live) setUrl(found); });
    return () => { live = false; };
  }, [src, slug]);
  const letters = String(name ?? "?").slice(0, 2).toUpperCase();
  if (url) return html`<span class=${`connector-logo has-mark ${INVERTED_IN_DARK.has(slug) ? "is-mono" : ""}`} aria-hidden="true" data-logo=${slug ?? ""}><img src=${url} alt="" onError=${() => setUrl(null)} /></span>`;
  return html`<span class="connector-logo" aria-hidden="true">${letters}</span>`;
}

const ownedConnections = (identity) => identity.accounts.filter((account) => account.owned).map((account) => account.ref);

/**
 * Who can use each of the person's accounts of an app in the workspace they are in (`workspace`, its slug): the share
 * state behind every account's "Only me / <workspace>" choice, and the writes behind a choice, through `POST` and
 * `DELETE /v1/plugins/{pluginId}/share` for every connection of that account. A refused write puts the choice back
 * and says why.
 */
export function useAccountSharing({ pluginId, workspace, enabled }) {
  const [state, setState] = useState(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const load = useCallback(() => { setFailed(false); return bridge.sharing().then((answer) => setState(answer.sharing ?? null), () => setFailed(true)); }, []);
  useEffect(() => { if (enabled) void load(); }, [enabled, load]);
  usePageShown(() => { if (enabled) void load(); });
  const choose = async (identity, on) => {
    const connections = ownedConnections(identity);
    const share = pluginAccountShare(state, workspace, connections);
    if (!state || !share) return;
    const writes = pluginAccountShareWrites(share, on, connections);
    let saved = state;
    setState(withPluginShare(state, share.workspace.slug, writes, on));
    setBusy(true);
    try {
      for (const connectionId of writes) {
        const id = identity.accounts.find((account) => account.ref === connectionId)?.plugin_id ?? pluginId;
        await (on ? plugins.share : plugins.unshare)({ id, workspace: share.workspace.slug, connectionId });
        saved = withPluginShare(saved, share.workspace.slug, [connectionId], on);
      }
      notify(t(on ? PLUGIN_SHARE_COPY.on : PLUGIN_SHARE_COPY.off, { workspace: share.workspace.name, name: identity.name }));
    } catch (cause) {
      const actual = await bridge.sharing().catch(() => null);
      setState(actual ? actual.sharing ?? null : saved);
      notify(cause?.message || t("This could not be shared. Try again."), { tone: "danger" });
    } finally {
      setBusy(false);
    }
  };
  return { state, workspace, busy, failed, retry: () => void load(), choose: (identity, on) => void choose(identity, on) };
}

/** One account's "Only me / <workspace>" choice on its row; nothing when the person cannot share in this workspace. */
export function AccountShareChoice({ identity, sharing, disabled = false }) {
  const share = pluginAccountShare(sharing.state, sharing.workspace, ownedConnections(identity));
  if (!share) return null;
  const value = share.on ? "workspace" : "me";
  return html`<${Select} class="share-select share-select-small" aria-label=${t(PLUGIN_SHARE_COPY.label, { name: identity.name })} value=${value} disabled=${disabled || sharing.busy}
    onChange=${(event) => sharing.choose(identity, event.target.value === "workspace")} data-plugin-share-choice=${value}>
    <option value="me">${t(PLUGIN_SHARE_COPY.mine)}</option><option value="workspace">${share.workspace.name}</option>
  </${Select}>`;
}

/**
 * The account's app connections and the app catalog, paged and searchable:
 * `connect(app)` opens the app's consent page in the browser and waits for
 * the connection to land; `disconnect(account)` ends one account.
 */
export function useConnectors() {
  const [apps, setApps] = useState(null);
  const [cursor, setCursor] = useState(null);
  const [connections, setConnections] = useState([]);
  const [catalogDown, setCatalogDown] = useState(false);
  const [query, setQuery] = useState("");
  const [found, setFound] = useState(null);
  const [searchError, setSearchError] = useState(false);
  const [error, setError] = useState(null);
  const [waiting, setWaiting] = useState(null);
  const [ending, setEnding] = useState(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [pageError, setPageError] = useState(null);
  const known = useRef(new Set());
  const sentinel = useRef(null);

  const load = useCallback(() => bridge.list({}).then((projection) => {
    setApps(projection.apps ?? []);
    setCursor(projection.nextCursor ?? null);
    setConnections((projection.connections ?? []).map((row) => ({ ...row, label: accountLabel(row.label ?? "") })));
    setCatalogDown(Boolean(projection.catalogError));
    setError(null);
    return projection.connections ?? [];
  }, (cause) => { setError(cause.message); return null; }), []);

  useEffect(() => { void load().then((rows) => { known.current = new Set((rows ?? []).map((row) => row.id)); }); }, [load]);

  const settle = useCallback((rows) => {
    if (!rows) return;
    const fresh = rows.find((row) => !known.current.has(row.id));
    known.current = new Set(rows.map((row) => row.id));
    if (fresh) {
      const label = fresh.appSlug === "social_publishing" ? `${fresh.appName}: ${fresh.label}` : fresh.appName;
      notify(`${label} connected`);
      setWaiting(null);
    }
  }, []);

  useEffect(() => {
    const refresh = () => { void load().then(settle); };
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [load, settle]);
  usePageShown(() => void load().then(settle));

  useEffect(() => {
    if (!waiting) return undefined;
    const timer = setInterval(() => { void load().then(settle); }, WAIT_POLL_MS);
    return () => clearInterval(timer);
  }, [waiting, load, settle]);

  useEffect(() => {
    const needle = query.trim();
    setSearchError(false);
    if (!needle) {
      setFound(null);
      return undefined;
    }
    let live = true;
    const timer = setTimeout(() => {
      bridge.list({ q: needle }).then((projection) => { if (live) setFound(projection.apps ?? []); }, () => { if (live) setSearchError(true); });
    }, 250);
    return () => { live = false; clearTimeout(timer); };
  }, [query]);

  const connect = async (app) => {
    setError(null);
    const since = Date.now();
    setWaiting({ slug: app.slug, name: app.name, imgSrc: app.imgSrc ?? null, since, opened: false });
    try {
      await bridge.connect({ app: app.slug });
      setWaiting((current) => current?.since === since ? { ...current, opened: true } : current);
    } catch (cause) {
      setWaiting((current) => current?.since === since ? null : current);
      setError(cause.code === "unknown_app" ? COPY.notConnectable : cause.message || COPY.startFailed);
    }
  };
  const disconnect = async (account) => {
    setEnding(account.id);
    setError(null);
    try {
      await bridge.disconnect({ id: account.id });
      notify(fillCopy(COPY.disconnected, { name: account.displayLabel ?? account.label }));
      settle(await load());
    } catch (cause) {
      setError(cause.message);
    } finally {
      setEnding(null);
    }
  };
  const more = useCallback(async () => {
    if (loadingMore || !cursor) return;
    const after = cursor;
    setLoadingMore(true);
    setPageError(null);
    try {
      const projection = await bridge.list({ after });
      setApps((current) => [...(current ?? []), ...(projection.apps ?? []).filter((app) => !(current ?? []).some((had) => had.slug === app.slug))]);
      setCursor(projection.nextCursor ?? null);
    } catch {
      setCursor(null);
      setPageError(after);
    } finally {
      setLoadingMore(false);
    }
  }, [cursor, loadingMore]);

  useEffect(() => {
    const element = sentinel.current;
    if (!element || !cursor || query.trim() || typeof IntersectionObserver === "undefined") return undefined;
    const watcher = new IntersectionObserver((entries) => { if (entries.some((entry) => entry.isIntersecting)) void more(); });
    watcher.observe(element);
    return () => watcher.disconnect();
  }, [cursor, query, more, apps]);

  const needle = query.trim().toLowerCase();
  const listed = found ?? (needle ? (apps ?? []).filter((app) => app.name.toLowerCase().includes(needle) || app.slug.toLowerCase().includes(needle)) : apps ?? []);
  return { more, apps, connections, catalogDown, query, setQuery, found, searchError, error, setError, waiting, setWaiting, ending, loadingMore, pageError, setPageError, cursor, setCursor, sentinel, load, connect, disconnect, needle, listed };
}

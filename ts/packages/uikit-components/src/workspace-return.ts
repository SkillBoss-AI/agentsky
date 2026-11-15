/** One visit/return owner shared by service-specific UI adapters. A same-tab
 * service handoff carries the existing note, then removes it from the URL. */
export function createWorkspaceReturn({ storageKey, defaultHref, origins }: {
  storageKey: string;
  defaultHref: string;
  origins: () => readonly string[];
}) {
  const transferKey = "workspace_return";
  const safeQuery = new Set(["threads", "session", "universe", "scope", "agent", "model", "task", "workspace", "tab", "subtab", "q", "category", "sort", "filter", "draft", "fork", "from"]);
  let visit: string | null = null;
  const hub = (pathname: string) => {
    if (pathname === "/setup") return "/settings";
    if (pathname === "/my-agents" || pathname.startsWith("/my-agents/")) return "/library";
    return ["/settings", "/developer", "/library", "/skills"].find((path) => pathname === path || pathname.startsWith(`${path}/`)) ?? null;
  };
  const safe = (value: string) => {
    try {
      const url = new URL(value, window.location.origin);
      if (!origins().includes(url.origin) || !["http:", "https:"].includes(url.protocol)) return null;
      if (/^\/(?:auth|api|admin)(?:\/|$)/.test(url.pathname)) return null;
      if (url.username || url.password) return null;
      for (const key of [...url.searchParams.keys()]) if (!safeQuery.has(key)) url.searchParams.delete(key);
      url.hash = "";
      return url.origin === window.location.origin ? `${url.pathname}${url.search}` : url.href;
    } catch { return null; }
  };
  const normal = (event?: { defaultPrevented: boolean; button: number; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean }) => !event || !(event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey);
  const mark = (target = "/settings") => {
    try {
      const destination = new URL(target, window.location.origin);
      if (hub(window.location.pathname) === hub(destination.pathname)) return;
      const source = safe(window.location.href);
      if (source) { visit = null; window.sessionStorage.setItem(storageKey, source); }
    } catch { /* A storage refusal keeps the ordinary return fallback. */ }
  };
  const take = () => {
    try {
      const url = new URL(window.location.href);
      const transferred = url.searchParams.get(transferKey);
      const stored = window.sessionStorage.getItem(storageKey);
      window.sessionStorage.removeItem(storageKey);
      const source = transferred ? safe(transferred) : stored ? safe(stored) : null;
      if (source) {
        const sourceHub = hub(new URL(source, window.location.origin).pathname);
        const currentHub = hub(window.location.pathname);
        if (!currentHub || sourceHub !== currentHub) visit = source;
      }
      if (transferred) {
        url.searchParams.delete(transferKey);
        window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
      }
    } catch { /* Remounted rails keep the visit even when storage refuses. */ }
    return visit ?? defaultHref;
  };
  const preserve = () => {
    if (!visit) return;
    try { window.sessionStorage.setItem(storageKey, visit); } catch { /* No storage. */ }
  };
  const forward = (event: MouseEvent) => {
    if (!normal(event)) return;
    const link = event.target instanceof Element ? event.target.closest("a[href]") : null;
    if (!(link instanceof HTMLAnchorElement) || link.hasAttribute("download") || (link.target && link.target !== "_self")) return;
    const destination = new URL(link.href);
    if (destination.origin === window.location.origin || !origins().includes(destination.origin) || !hub(destination.pathname)) return;
    if (hub(window.location.pathname) !== hub(destination.pathname)) mark(destination.href);
    let source = visit;
    try { source = source ?? window.sessionStorage.getItem(storageKey); } catch { /* No storage. */ }
    if (!source) return;
    const valid = safe(source);
    if (!valid) return;
    destination.searchParams.set(transferKey, new URL(valid, window.location.origin).href);
    event.preventDefault();
    preserve();
    window.location.assign(destination.href);
  };
  return {
    isHubPath: (pathname: string) => hub(pathname) !== null,
    mark,
    markOnClick: (event?: Parameters<typeof normal>[0] & { currentTarget?: EventTarget }) => { if (normal(event)) mark(event?.currentTarget instanceof HTMLAnchorElement ? event.currentTarget.href : undefined); },
    take,
    preserve,
    forward,
    end: () => { visit = null; try { window.sessionStorage.removeItem(storageKey); } catch { /* No storage. */ } },
  };
}

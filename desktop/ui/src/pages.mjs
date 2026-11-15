import { Component, createContext, html, useContext, useEffect, useRef } from "htm/preact/standalone";

const pages = [];
let opener = null;

/**
 * Adds a full-pane place beside the chats (Library, Connectors, …). `render` receives
 * `{ payload, options, openChat(id), newChat(text?), openPage(id, payload), close() }`;
 * `icon` names an icon in icons.mjs; `nav: false` keeps it out of the sidebar (reached only
 * through `openPage`); `order` sorts the sidebar rows, lowest first. `keep: true` keeps the
 * page mounted, hidden, once it has been shown, so going back to it is instant: only for a
 * page that reaches nothing outside itself while mounted, and that refreshes what it shows
 * with `usePageShown`.
 */
export function registerPage(page) {
  if (pages.some((existing) => existing.id === page.id)) return;
  pages.push(page);
  pages.sort((a, b) => (a.order ?? 100) - (b.order ?? 100));
}

/** The pages listed in the sidebar, in order. */
export const navPages = () => pages.filter((page) => page.nav !== false);

/** The ids of the pages registered with `keep`, in sidebar order. */
export const keptPageIds = () => pages.filter((page) => page.keep === true).map((page) => page.id);

/** The registered page with this id, or null. */
export const findPage = (id) => pages.find((page) => page.id === id) ?? null;

/** Shows a page in the main pane, handing `payload` to its `render`. */
export function openPage(id, payload = null) {
  opener?.({ id, payload });
}

/** The app binds itself here so pages can be opened from anywhere; returns the unbind. */
export function bindPages(open) {
  opener = open;
  return () => { if (opener === open) opener = null; };
}

const Shown = createContext(0);

/**
 * A kept page: it renders only while shown, so a hidden one costs nothing while chats stream,
 * and it counts each time it comes back into view for `usePageShown`.
 */
export class KeptPage extends Component {
  constructor() {
    super();
    this.shown = 0;
    this.active = false;
  }

  shouldComponentUpdate(next) {
    return next.active || this.props.active;
  }

  render({ active, children }) {
    if (active && !this.active) this.shown += 1;
    this.active = active;
    return html`<${Shown.Provider} value=${this.shown}>${children}<//>`;
  }
}

/** Runs `refresh` each time a kept page comes back into view (not when it first mounts). */
export function usePageShown(refresh) {
  const shown = useContext(Shown);
  const mounted = useRef(shown);
  const latest = useRef(refresh);
  latest.current = refresh;
  useEffect(() => {
    if (shown !== mounted.current) latest.current();
  }, [shown]);
}

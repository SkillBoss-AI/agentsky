/**
 * The browser tool contract: what an agent can ask a browser to do, and what each of the five back ends answers.
 * Back ends stay separate; each declares `supports` here and renders `browserUnsupported()` in its own transport.
 * Import-free: `desktop/scripts/sync-browser-contract.js` generates the Mac's copy from this file.
 */
export const BROWSER_ACTIONS = [
  "list_tabs",
  "open_tab",
  "switch_tab",
  "close_tab",
  "navigate",
  "read_page",
  "screenshot",
  "wait_for",
  "click",
  "type",
  "press_key",
  "scroll",
  "select_option",
  "upload_file",
  "handle_dialog",
  "download",
  "downloads",
  "download_status",
  "cancel_download",
  "console_messages",
  "network_requests",
] as const;

export type BrowserAction = (typeof BROWSER_ACTIONS)[number];

export const BROWSER_BACKENDS = ["pod_chromium", "session_browser", "mac_window", "chrome_tab", "tinyfish"] as const;

export type BrowserBackend = (typeof BROWSER_BACKENDS)[number];

export type BrowserBackendContract = {
  label: string;
  /** How an agent reaches it. */
  reach: string;
  /** The repo mediates its verbs, so refusing what it lacks is ours to do. Otherwise upstream answers; `supports` only documents it. */
  mediated: boolean;
  /** Actions it can do; a string means it can with this limit. Anything absent, it cannot. */
  supports: Partial<Record<BrowserAction, true | string>>;
  /** Why it cannot, for actions where a specific reason beats the generic one. */
  refusals?: Partial<Record<BrowserAction, string>>;
};

const EVERY_ACTION: Record<BrowserAction, true> = Object.fromEntries(BROWSER_ACTIONS.map((action) => [action, true])) as Record<BrowserAction, true>;

const ONE_CHROME_TAB = "You act only in the one Chrome tab the person picked. Use navigate to go somewhere else in it; it may also use popups opened by that tab, but cannot open or access unrelated tabs.";

export const BROWSER_BACKEND_CONTRACT: Record<BrowserBackend, BrowserBackendContract> = {
  pod_chromium: {
    label: "The session's Chromium",
    reach: "agent-browser CLI, Playwright over CDP, or Hermes's browser tool",
    mediated: false,
    supports: { navigate: "agent-browser open <url>; the rest of the CLI, Playwright and browser-use are upstream's" },
  },
  session_browser: {
    label: "The session browser",
    reach: "POST /api/v1/agent/browser through the session-browser skill's CLI (observe, act, scroll, finish)",
    mediated: true,
    supports: {
      read_page: "observe, which also returns the actionable elements",
      click: "act <index> on an observed element",
      type: "act <index> --text on an observed field",
      select_option: "act <index> --value on an observed select",
      scroll: "scroll <pixels>, within 1200",
    },
  },
  mac_window: {
    label: "This Mac's browser window",
    reach: "The mac-browser MCP server, or agentsky-browser for a local agent",
    mediated: true,
    supports: EVERY_ACTION,
  },
  chrome_tab: {
    label: "The person's Chrome tab",
    reach: "The mac-chrome MCP server",
    mediated: true,
    supports: (() => {
      const { open_tab: _open, close_tab: _close, ...rest } = EVERY_ACTION;
      return { ...rest, switch_tab: "only among the tab and popups it opened" };
    })(),
    refusals: { open_tab: ONE_CHROME_TAB, close_tab: ONE_CHROME_TAB },
  },
  tinyfish: {
    label: "A TinyFish browser",
    reach: "The web.browser capability, which returns a CDP URL",
    mediated: false,
    supports: {},
  },
};

export function browserActionSupported(backend: BrowserBackend, action: BrowserAction): boolean {
  return BROWSER_BACKEND_CONTRACT[backend].supports[action] !== undefined;
}

export type BrowserUnsupported = {
  code: "browser_action_unsupported";
  backend: BrowserBackend;
  action: BrowserAction;
  message: string;
};

/** The one answer for an action a back end cannot do. Each back end renders it in its own transport. */
export function browserUnsupported(backend: BrowserBackend, action: BrowserAction): BrowserUnsupported {
  const contract = BROWSER_BACKEND_CONTRACT[backend];
  return {
    code: "browser_action_unsupported",
    backend,
    action,
    message: contract.refusals?.[action] ?? `${contract.label} cannot ${action.replace(/_/g, " ")}. Nothing was done.`,
  };
}

export type ReachSentence = { text: string; values?: Record<string, string> };

type Input = Record<string, unknown>;

const BROWSER_TOOLS = /^(?:mcp__(?:Claude_Browser|claude-in-chrome|plugin_browser_agentsky-browser|agentsky[_-]browser)__|browser[_-])(.+)$/i;
const MAC_TOOLS = /^mcp__computer-use__(.+)$/i;
// The Mac app's own screen tools (its `-mac` server, plain tool names without the app_ prefix).
const OWN_MAC_TOOLS = /^mcp__(?:agentsky[_-]mac|plugin_browser_agentsky-browser)__(.+)$/i;

const PAGE_ACTIONS: Record<string, string> = {
  screenshot: "Took a screenshot",
  left_click: "Clicked on the page",
  right_click: "Clicked on the page",
  double_click: "Clicked on the page",
  triple_click: "Clicked on the page",
  left_click_drag: "Dragged on the page",
  scroll: "Scrolled the page",
  scroll_to: "Scrolled the page",
  type: "Typed on the page",
  wait: "Waited for the page",
  zoom: "Zoomed in on the page",
  hover: "Moved the pointer on the page",
};

const PAGE_TOOLS: Record<string, string> = {
  javascript_tool: "Ran a script on the page",
  read_page: "Read the page",
  get_page_text: "Read the page",
  form_input: "Filled in a form field",
  resize_window: "Resized the browser",
  read_console_messages: "Read the page's console",
  read_network_requests: "Read the page's network requests",
  preview_start: "Opened a preview",
  preview_stop: "Closed a preview",
  preview_logs: "Read the preview's logs",
  preview_list: "Listed previews",
  tabs_context: "Listed the browser's tabs",
  tabs_context_mcp: "Listed the browser's tabs",
  tabs_create: "Opened a tab",
  tabs_create_mcp: "Opened a tab",
  tabs_select: "Switched tabs",
  tabs_close: "Closed a tab",
  tabs_close_mcp: "Closed a tab",
  // The Mac app's own browser (its `-browser` server).
  list_tabs: "Checked the browser's tabs",
  open_tab: "Opened a tab",
  switch_tab: "Switched tabs",
  close_tab: "Closed a tab",
  click: "Clicked on the page",
  type: "Typed on the page",
  scroll: "Scrolled the page",
  select_option: "Chose an option on the page",
  upload_file: "Attached a file on the page",
  download: "Downloaded a file",
  downloads: "Checked the downloads",
  download_status: "Checked a download",
  cancel_download: "Cancelled a download",
  handle_dialog: "Answered a dialog on the page",
  console_messages: "Read the page's console",
  network_requests: "Read the page's network requests",
  screenshot: "Took a screenshot",
};

const MAC_ACTIONS: Record<string, [string, string]> = {
  app_screenshot: ["Took a screenshot of {app}", "Took a screenshot"],
  app_click: ["Clicked in {app}", "Clicked in an app"],
  app_drag: ["Dragged in {app}", "Dragged in an app"],
  app_scroll: ["Scrolled in {app}", "Scrolled in an app"],
  app_zoom: ["Zoomed in on {app}", "Zoomed in on an app"],
  app_type: ["Typed in {app}", "Typed in an app"],
  app_menu: ["Used the menu in {app}", "Used an app's menu"],
  app_ax_find: ["Looked for a control in {app}", "Looked for a control"],
  app_focus: ["Brought {app} forward", "Brought an app forward"],
  app_release: ["Let go of {app}", "Let go of an app"],
  app_list_windows: ["Listed the windows of {app}", "Listed windows"],
  open_application: ["Opened {app}", "Opened an app"],
};

const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

function clamp(value: string, limit = 80): string {
  return value.length > limit ? `${value.slice(0, limit - 1)}…` : value;
}

function place(url: string): string {
  const shown = url.replace(/^https?:\/\//, "").replace(/[?#].*$/, "").replace(/\/$/, "");
  return clamp(shown);
}

function steps(input: Input): number {
  return Array.isArray(input.actions) ? input.actions.length : 0;
}

function browserSentence(tool: string, input: Input): ReachSentence | null {
  if (tool === "navigate") {
    const url = text(input.url);
    if (url === "back" || url === "forward") return { text: url === "back" ? "Went back a page" : "Went forward a page" };
    return url ? { text: "Opened {place}", values: { place: place(url) } } : { text: "Opened a page" };
  }
  if (tool === "computer") {
    const action = text(input.action);
    if (action === "key") return text(input.text) ? { text: "Pressed {key}", values: { key: clamp(text(input.text), 24) } } : { text: "Pressed a key" };
    return { text: PAGE_ACTIONS[action] ?? "Used the browser" };
  }
  if (tool === "find") {
    const query = text(input.query);
    return query ? { text: "Looked for {what} on the page", values: { what: clamp(query, 60) } } : { text: "Looked for something on the page" };
  }
  if (tool === "wait_for") {
    const what = text(input.text) || text(input.selector);
    return what ? { text: "Waited for \"{what}\" on the page", values: { what: clamp(what, 60) } } : { text: "Waited for the page" };
  }
  if (tool === "press_key") return text(input.key) ? { text: "Pressed {key}", values: { key: clamp(text(input.key), 24) } } : { text: "Pressed a key" };
  if (tool === "browser_batch") {
    const count = steps(input);
    return count === 1 ? { text: "Did 1 step in the browser" } : { text: "Did {count} steps in the browser", values: { count: String(count) } };
  }
  return PAGE_TOOLS[tool] ? { text: PAGE_TOOLS[tool] } : null;
}

function appName(value: string): string {
  return /^[a-z0-9-]+(?:\.[A-Za-z0-9-]+){2,}$/.test(value) ? value.split(".").pop() ?? value : value;
}

function macSentence(tool: string, input: Input): ReachSentence | null {
  const app = clamp(appName(text(input.app) || text(input.application) || text(input.name)), 40);
  if (tool === "app_key") return text(input.key) ? { text: "Pressed {key}", values: { key: clamp(text(input.key), 24) } } : { text: "Pressed a key" };
  if (tool === "app_batch" || tool === "computer_batch") {
    const count = steps(input);
    return count === 1 ? { text: "Did 1 step on this Mac" } : { text: "Did {count} steps on this Mac", values: { count: String(count) } };
  }
  if (tool === "request_access") return { text: "Asked to use an app" };
  if (tool === "list_granted_applications" || tool === "list_apps") return { text: "Listed apps" };
  const words = MAC_ACTIONS[tool];
  if (!words) return null;
  return app ? { text: words[0], values: { app } } : { text: words[1] };
}

const OWN_MAC_ACTIONS: Record<string, [string, string]> = {
  get_app_state: ["Looked at {app}", "Looked at an app"],
  get_screen_state: ["Looked at the screen", "Looked at the screen"],
  click: ["Clicked in {app}", "Clicked in an app"],
  perform_secondary_action: ["Used a control in {app}", "Used a control in an app"],
  scroll: ["Scrolled in {app}", "Scrolled in an app"],
  drag: ["Dragged in {app}", "Dragged in an app"],
  type_text: ["Typed in {app}", "Typed in an app"],
  set_value: ["Filled in a field in {app}", "Filled in a field"],
  select_text: ["Selected text in {app}", "Selected text"],
  menu: ["Used the menu in {app}", "Used an app's menu"],
  zoom: ["Zoomed in on {app}", "Zoomed in on an app"],
  clipboard_read: ["Read the clipboard", "Read the clipboard"],
  clipboard_write: ["Copied to the clipboard", "Copied to the clipboard"],
};

function ownMacSentence(tool: string, input: Input): ReachSentence | null {
  if (tool === "list_apps") return { text: "Listed apps" };
  if (tool === "press_key") return text(input.key) ? { text: "Pressed {key}", values: { key: clamp(text(input.key), 24) } } : { text: "Pressed a key" };
  const words = OWN_MAC_ACTIONS[tool];
  if (!words) return null;
  const app = clamp(appName(text(input.app) || text(input.application)), 40);
  return app ? { text: words[0], values: { app } } : { text: words[1] };
}

/**
 * One plain sentence for what an agent did in a browser or in an app on this
 * Mac, or null for any other tool. `text` is a template and `values` fill it,
 * so each surface can translate the template. What was typed is never quoted:
 * it may be a password.
 */
export function reachToolSentence(name: string | undefined, input: Input | null | undefined): ReachSentence | null {
  const tool = String(name ?? "");
  const args = input ?? {};
  const own = OWN_MAC_TOOLS.exec(tool);
  const ownMac = own ? ownMacSentence(own[1].toLowerCase(), args) : null;
  if (ownMac) return ownMac;
  const browser = BROWSER_TOOLS.exec(tool);
  if (browser) return browserSentence(browser[1].toLowerCase(), args);
  const mac = MAC_TOOLS.exec(tool);
  return mac ? macSentence(mac[1].toLowerCase(), args) : null;
}

/** `reachToolSentence` with its values filled in, for a surface that does not translate the template. */
export function reachToolLine(name: string | undefined, input: Input | null | undefined): string | null {
  const sentence = reachToolSentence(name, input);
  if (!sentence) return null;
  return Object.entries(sentence.values ?? {}).reduce((line, [key, value]) => line.replace(`{${key}}`, value), sentence.text);
}

const SERVER_NAMES: Record<string, string> = {
  Claude_Browser: "Browser",
  "claude-in-chrome": "Chrome",
  "computer-use": "This Mac",
  "plugin_browser_agentsky-browser": "Browser",
  agentsky_browser: "Browser",
  "agentsky-browser": "Browser",
  agentsky_mac: "This Mac",
  "agentsky-mac": "This Mac",
  crm: "CRM",
};

function words(name: string): string {
  const spaced = name.replace(/^plugin_[^_]+_/, "").split(/[_-]+/).filter(Boolean).join(" ");
  return spaced ? `${spaced[0].toUpperCase()}${spaced.slice(1)}` : name;
}

/** A tool's name as a person reads it: an MCP tool as its server and action, any other name as it is. */
export function readableToolName(name: string): string {
  const mcp = /^mcp__(.+?)__(.+)$/.exec(name);
  if (!mcp) return name;
  const server = mcp[1].startsWith("ccd_") ? "Claude Code" : SERVER_NAMES[mcp[1]] ?? words(mcp[1]);
  return `${server} · ${words(mcp[2])}`;
}

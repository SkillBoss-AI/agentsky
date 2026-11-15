"use strict";

const { ReachError } = require("../browser-shell");

const MAX_RESULT_BYTES = 950_000;
const ENDED = "The person ended this browser reach on their Mac (Stop, or they closed its last tab). It cannot be used again in this task.";

const target = {
  ref: { type: "string", description: "A ref from read_page's elements list, such as 123." },
  selector: { type: "string", description: "A CSS selector, used when there is no ref." },
};

function tool(description, properties = {}, required = []) {
  return { description, inputSchema: { type: "object", properties, required } };
}

const TOOLS = {
  list_tabs: tool("List this task's tabs and windows, including pop-ups."),
  open_tab: tool("Open a new tab or window in this task's browser. New addresses use the same consent as navigate.", { url: { type: "string" }, new_window: { type: "boolean" } }),
  switch_tab: tool("Switch to a tab returned by list_tabs.", { tab_id: { type: "string" } }, ["tab_id"]),
  close_tab: tool("Close a tab returned by list_tabs. Closing the last tab ends browser access.", { tab_id: { type: "string" } }, ["tab_id"]),
  navigate: tool("Open an address in the browser on the person's Mac, shown in the Browser tab of this chat's right panel, where their own sign-ins apply. To sign in, carry on through a provider button such as Continue with Google and the account the person named. If a passkey step does not respond, choose Try another way. A password, code, passkey, CAPTCHA or new consent is the person's: leave the page open, tell them what to do in the Browser tab of this chat's right panel, and end your turn; this chat's next turn continues in the same tabs. Another site than the one shown, an address on their Mac or private network, or a local file waits for the person to allow it.", {
    url: { type: "string", description: "The address to open (https://…)." },
  }, ["url"]),
  read_page: tool("Read the page shown: its address, title, visible text and a list of the elements you can click or type into, each with a ref. Long pages are cut.", {
    max_bytes: { type: "number", description: "Return at most this many bytes of page (default and max: 400000)." },
  }),
  click: tool("Click an element, named by a ref from read_page or a CSS selector.", target),
  type: tool("Type text into an element (named by ref or selector), or into whatever has focus.", {
    text: { type: "string", description: "The text to type." },
    ...target,
    clear: { type: "boolean", description: "Empty the field first." },
  }, ["text"]),
  press_key: tool("Press one key, with modifiers joined by + (Enter, Tab, Escape, ArrowDown, Shift+Tab, Meta+A).", {
    key: { type: "string", description: "The key to press." },
  }, ["key"]),
  scroll: tool("Scroll the page, or bring an element named by ref or selector into view.", {
    direction: { type: "string", enum: ["up", "down", "left", "right"], description: "Which way (default down)." },
    amount: { type: "number", description: "Pixels to scroll (default 600, max 5000)." },
    ...target,
  }),
  select_option: tool("Choose an option of a <select> element (named by ref or selector) by its value or its visible text.", {
    ...target,
    value: { type: "string", description: "The option's value attribute." },
    label: { type: "string", description: "The option's visible text, used when value is not given." },
  }),
  upload_file: tool("Put files from the person's Mac into a file input (an <input type=file>, named by ref or selector). An already allowed site plus current workspace authorization for the source folders runs without prompting. Otherwise each upload names its files and destination for approval; automation refuses unapproved files.", {
    ...target,
    paths: { type: "array", items: { type: "string" }, description: "Absolute paths of the files on the Mac (at most 10)." },
  }, ["paths"]),
  download: tool("Save the current document's <a download> link from read_page to an explicitly authorized absolute path. No URL argument is accepted. Uses the real browser DownloadItem and returns a download_id; poll download_status for final bytes and SHA-256.", {
    ref: target.ref, file_path: { type: "string", description: "Normalized absolute output path beneath a currently authorized folder." }, replace_existing: { type: "boolean", description: "Explicitly replace an existing file (default false)." },
  }, ["ref", "file_path"]),
  downloads: tool("List downloads in this browser reach. Human downloads are observable but cannot be cancelled or taken over."),
  download_status: tool("Read one download in this browser reach, including final output size and SHA-256 when completed.", { download_id: { type: "string" } }, ["download_id"]),
  cancel_download: tool("Cancel only an agent download started by download in this browser reach. Human downloads are never cancelled. If native commit is admitted but its receipt is pending, returns saving; poll download_status for the final receipt.", { download_id: { type: "string" } }, ["download_id"]),
  handle_dialog: tool("Accept or dismiss the alert, confirm or prompt dialog the page is showing. Other calls are refused while one is open.", {
    accept: { type: "boolean", description: "true for OK, false for Cancel (default true)." },
    prompt_text: { type: "string", description: "The text to answer a prompt dialog with." },
  }),
  wait_for: tool("Wait until the page shows some text or an element matching a CSS selector (or, with gone, until it no longer does). At most 30 s.", {
    text: { type: "string", description: "Text the page should show." },
    selector: { type: "string", description: "A CSS selector that should match." },
    gone: { type: "boolean", description: "Wait for it to disappear instead." },
    timeout_ms: { type: "number", description: "How long to wait (default 10000, max 30000)." },
  }),
  console_messages: tool("Read the shown tab's console messages and uncaught errors since you started using it, oldest first.", {
    level: { type: "string", enum: ["error", "warning", "all"], description: "error, warning (errors and warnings) or all (default)." },
    pattern: { type: "string", description: "Only messages whose text or source contains this." },
    limit: { type: "number", description: "At most this many, the newest (default 100, max 500)." },
    clear: { type: "boolean", description: "Empty the list after reading, to see only what comes next." },
  }),
  network_requests: tool("Read the shown tab's network requests since you started using it: method, address, status, type and any failure, without headers or bodies.", {
    failed_only: { type: "boolean", description: "Only failed requests and answers with status 400 or above." },
    pattern: { type: "string", description: "Only requests whose address contains this." },
    limit: { type: "number", description: "At most this many, the newest (default 100, max 500)." },
    clear: { type: "boolean", description: "Empty the list after reading, to see only what comes next." },
  }),
  screenshot: tool("See the visible part of the page as a JPEG image. The person sees the same image in the chat, under this step, so point them to it there instead of to another panel."),
};

function toolList() {
  return Object.entries(TOOLS).map(([name, entry]) => ({ name, description: entry.description, inputSchema: entry.inputSchema }));
}

function failure(text, answer) {
  return { isError: true, content: [{ type: "text", text }], ...(answer ? { structuredContent: answer } : {}) };
}

async function run(name, args, { reach, confirm, deadlineAt = null, uploadCurrent, uploadLifetimeCurrent, beforeUpload, downloadOptions }) {
  switch (name) {
    case "list_tabs": return reach.listTabs();
    case "open_tab": return reach.openTab(args.url, { confirm, deadlineAt, newWindow: args.new_window });
    case "switch_tab": return reach.switchTab(args.tab_id);
    case "close_tab": return reach.closeTab(args.tab_id);
    case "navigate": return reach.navigate(args.url, { confirm, deadlineAt });
    case "read_page": return reach.readPage({ maxBytes: args.max_bytes });
    case "click": return reach.click({ ref: args.ref, selector: args.selector });
    case "type": return reach.type({ text: args.text, ref: args.ref, selector: args.selector, clear: args.clear === true });
    case "press_key": return reach.pressKey(args.key);
    case "scroll": return reach.scroll({ direction: args.direction, amount: args.amount, ref: args.ref, selector: args.selector });
    case "select_option": return reach.selectOption({ ref: args.ref, selector: args.selector, value: args.value, label: args.label });
    case "upload_file": return reach.uploadFiles({ ref: args.ref, selector: args.selector, paths: args.paths, confirm, isCurrent: uploadCurrent, lifetimeCurrent: uploadLifetimeCurrent, beforeUpload });
    case "download": return reach.downloads.start({ ref: args.ref, filePath: args.file_path, replaceExisting: args.replace_existing === true }, await downloadOptions?.(args.file_path));
    case "downloads": return reach.downloads.list();
    case "download_status": return reach.downloads.status(reach.downloads.get(args.download_id));
    case "cancel_download": return reach.downloads.cancel(args.download_id);
    case "handle_dialog": return reach.handleDialog({ accept: args.accept, promptText: args.prompt_text });
    case "wait_for": return reach.waitFor({ text: args.text, selector: args.selector, gone: args.gone === true, timeoutMs: args.timeout_ms, deadlineAt });
    case "console_messages": return reach.consoleMessages({ level: args.level, pattern: args.pattern, limit: args.limit, clear: args.clear === true });
    case "network_requests": return reach.networkRequests({ failedOnly: args.failed_only === true, pattern: args.pattern, limit: args.limit, clear: args.clear === true });
    default: return null;
  }
}

/**
 * Runs one browser tool against the reach, after the reach's own
 * `beforeUse` check when it has one (a lent Chrome tab asks for its site). A
 * reach that has ended (or is missing, after the app restarted) refuses every
 * call with the same plain sentence; an answer too large for the relay is refused rather than cut.
 */
async function callTool(name, args, ctx) {
  const work = () => callToolGuarded(name, args, ctx);
  return ctx.reach?.withRequestGuard ? ctx.reach.withRequestGuard(ctx.requestCurrent, work, ["read_page", "screenshot", "download"].includes(name)) : work();
}

async function callToolGuarded(name, args, ctx) {
  if (!TOOLS[name]) return failure(`Unknown tool: ${name}.`);
  if (!ctx.reach) return failure(ENDED);
  try {
    await ctx.reach.checkRequest?.();
    await ctx.reach.beforeUse?.({ tool: name, confirm: ctx.confirm, deadlineAt: ctx.deadlineAt });
    ctx.reach.bindRequestDocument?.();
    if (name === "screenshot") {
      const shot = await ctx.reach.screenshot();
      await ctx.reach.checkRequest?.();
      await ctx.reach.beforeUse?.({ tool: name, confirm: ctx.confirm, deadlineAt: ctx.deadlineAt });
      return { content: [{ type: "image", data: shot.data, mimeType: shot.mimeType }, { type: "text", text: JSON.stringify({ url: ctx.reach.currentUrl(), width: shot.width, height: shot.height }) }] };
    }
    const value = await run(name, args ?? {}, ctx);
    const terminalClose = name === "close_tab" && ctx.reach.state === "ended" && Array.isArray(value) && value.length === 0;
    if (!terminalClose) {
      await ctx.reach.checkRequest?.();
      await ctx.reach.beforeUse?.({ tool: name, confirm: ctx.confirm, deadlineAt: ctx.deadlineAt });
    }
    const result = { content: [{ type: "text", text: JSON.stringify(value) }] };
    if (Buffer.byteLength(JSON.stringify(result), "utf8") > MAX_RESULT_BYTES) return failure("That answer is too large to send. Ask for less (read_page with a smaller max_bytes).");
    return result;
  } catch (error) {
    if (error instanceof ReachError) return failure(error.message, error.answer);
    return failure(`The browser could not do that: ${error?.message ?? error}`);
  }
}

module.exports = { toolList, callTool, TOOLS, MAX_RESULT_BYTES, ENDED };

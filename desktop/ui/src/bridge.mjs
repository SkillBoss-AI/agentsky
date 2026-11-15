import { failureCopy, keptWords, looksWorded } from "./web-failure-copy.mjs";

const bridge = window.agentsky;
export const bootstrap = bridge.bootstrap?.() ?? null;

/**
 * A call the shell refused or that failed. Its `message` is always words for a person: the shell's own sentence or an
 * allowed refusal's, kept as it is (`worded`), or else one plain line from `failureCopy`. What the shell actually said
 * stays on `cause` for `failureCopy` to tell a timeout or a lost connection, and is never drawn.
 */
export class BridgeError extends Error {
  constructor({ code, message, playgroundId, sessionId } = {}) {
    const said = { code, message };
    const words = keptWords(said) ?? (looksWorded(message) ? message : null);
    super(words ?? failureCopy(said), { cause: said });
    this.name = "BridgeError";
    this.code = code;
    if (words) this.worded = true;
    if (typeof playgroundId === "string" && playgroundId.length <= 100) this.playgroundId = playgroundId;
    if (typeof sessionId === "string" && sessionId.length <= 100) this.sessionId = sessionId;
  }
}

const unwrap = (invoke) => async (payload) => {
  const answer = await invoke(payload);
  if (!answer.ok) throw new BridgeError(answer.error);
  return answer.value;
};

const group = (calls) => Object.fromEntries(Object.entries(calls).map(([name, invoke]) => [name, unwrap(invoke)]));

export const on = bridge.on;

/** Calls `listener(family)` when the shell's kept answers for one of `families` change behind a page that drew them; returns the stop. */
export const onRefreshed = (families, listener) => on("data:refreshed", ({ family } = {}) => { if (families.includes(family)) listener(family); });
export const menu = group(bridge.menu);
export const app = group(bridge.app);
export const auth = group(bridge.auth);
export const catalog = group(bridge.catalog);
export const bots = group(bridge.bots);
export const plans = group(bridge.plans);
export const chats = group(bridge.chats);
export const threads = group(bridge.threads);
export const agents = group(bridge.agents);
export const sky = group(bridge.sky);
export const market = group(bridge.market);
export const arena = group(bridge.arena);
export const developer = group(bridge.developer);
export const composer = group(bridge.composer);
export const artifacts = group(bridge.artifacts);
export const sessions = group(bridge.sessions);
export const browser = group(bridge.browser);
export const agentBrowser = group(bridge.agentBrowser);
export const share = group(bridge.share);
export const people = group(bridge.people);
export const workspace = group(bridge.workspace);
export const vaults = group(bridge.vaults);
export const browserData = bridge.browserData ? group(bridge.browserData) : null;
export const browserLogins = group(bridge.browserLogins);
export const liveBrowser = group(bridge.liveBrowser);
export const usage = group(bridge.usage);
export const listing = group(bridge.listing);
export const library = group(bridge.library);
export const pathOf = bridge.paths.of;
export const connectors = group(bridge.connectors);
export const permissions = group(bridge.permissions);
export const reminders = group(bridge.reminders);
export const setup = group(bridge.setup);
export const billing = group(bridge.billing);
export const imports = group(bridge.imports);
export const policies = group(bridge.policies);
export const fees = group(bridge.fees);
export const vendors = group(bridge.vendors);
export const signIns = group(bridge.signIns);
export const apiKeys = group(bridge.apiKeys);
export const settings = group(bridge.settings);
export const routines = group(bridge.routines);
export const rules = group(bridge.rules);
export const members = group(bridge.members);
export const transcript = group(bridge.transcript);
export const repos = group(bridge.repos);
export const dictation = bridge.dictation;
export const local = group(bridge.local);
export const thisMac = group(bridge.thisMac);
export const devicePlugins = group(bridge.devicePlugins ?? {});
export const remoteControl = group(bridge.remoteControl ?? {});
export const meetingNotes = group(bridge.meetingNotes);
export const computerHistory = group(bridge.computerHistory ?? {});
export const plugins = group(bridge.plugins);
export const meetingAutoJoin = group(bridge.meetingAutoJoin);
export const localSync = group(bridge.localSync);
export const traceLibrary = group(bridge.traceLibrary ?? {});
export const wechat = group(bridge.wechat);
export const channels = group(bridge.channels);

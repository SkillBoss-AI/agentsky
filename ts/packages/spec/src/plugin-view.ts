/** Declarative view contributions. The host supplies scoped values and renders
 * semantic elements. Plugin-authored scripts, URLs and attributes are absent. */
export const PLUGIN_VIEW_TAGS = ["section", "h2", "h3", "p", "span", "strong", "em", "ul", "ol", "li", "table", "thead", "tbody", "tr", "th", "td", "pre", "code"] as const;
export const PLUGIN_VIEW_RESOURCES = ["plugin.name", "plugin.version", "session.name", "session.lifecycle", "session.goal.objective"] as const;
export type PluginViewResource = typeof PLUGIN_VIEW_RESOURCES[number];
export type PluginViewValues = Partial<Record<PluginViewResource, string>>;
export type PluginViewNode = {
  tag: typeof PLUGIN_VIEW_TAGS[number];
  text?: string;
  resource?: PluginViewResource;
  children?: PluginViewNode[];
};
/** The areas of the right panel a view may live in (the host's `PANEL_PLACES`); a contribution's `place` names one. */
export const PLUGIN_VIEW_PLACES = ["preview", "activity", "code", "screen", "notes"] as const;
export type PluginViewPlace = typeof PLUGIN_VIEW_PLACES[number];
/** The apps a view can be shown in. A contribution's `hosts` names some of them; naming none, it is shown in all. */
export const PLUGIN_VIEW_HOSTS = ["web", "mac"] as const;
export type PluginViewHost = typeof PLUGIN_VIEW_HOSTS[number];
/** The place of the interface every plugin view is shown in (`DISPLAY_PLACES` in display-places.ts): a plugin's view
 *  appears nowhere else, whichever area of it the view names. */
export const PLUGIN_VIEW_DISPLAY_PLACE = "right-panel";
/** What a scripted view may ask the host for, each read through the host's bridge and authorized by the platform on
 *  every read: the Session's record and its recent events, as the person viewing may see them. */
export const PLUGIN_VIEW_CAPABILITIES = ["session.read", "session.events.read"] as const;
export type PluginViewCapability = typeof PLUGIN_VIEW_CAPABILITIES[number];
/** The view SDK major this host speaks. A view built for another major is refused at the handshake. */
export const PLUGIN_VIEW_SDK = 1;
/** The most a scripted view's script may be, and the most one bridge answer may carry. */
export const PLUGIN_VIEW_SCRIPT_BYTES = 64_000;
export const PLUGIN_VIEW_ANSWER_BYTES = 64_000;

export type PluginViewContribution = {
  kind: "view";
  id: string;
  title: string;
  resources: PluginViewResource[];
  content: PluginViewNode[];
  actions?: PluginViewAction[];
  /** Where it lives; a view that replaces a built-in one takes that one's place. Default activity. */
  place?: PluginViewPlace;
  /** The built-in view (a panel view id such as `task-story`) this one stands in for, same contract (F27). */
  replaces?: string;
  /** The apps that list it; absent, every app does. */
  hosts?: PluginViewHost[];
  /** A scripted view: its script runs in an opaque-origin sandbox with no network, and reads only through the
   *  host's bridge, only the capabilities it declares and is granted. */
  script?: string;
  capabilities?: PluginViewCapability[];
};
export type PluginViewAction = {
  id: string;
  label: string;
  operation_id: string;
  input: Record<string, string>;
  editable: string[];
};
export type PluginViewActionRequest = {
  operation_id: string;
  revision_id: string;
  view_id: string;
  action_id: string;
  session_id: string;
  input: Record<string, string>;
};
export type ResolvedPluginView = PluginViewContribution & {
  plugin_id: string;
  revision_id: string;
  read_only: boolean;
  origin: "first_party" | "third_party";
  values: PluginViewValues;
};

/** Normalize untrusted source data before storing it or rendering a response. */
export function parsePluginView(value: unknown): PluginViewContribution {
  const record = (value: unknown): Record<string, unknown> => {
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("A view must contain objects.");
    return value as Record<string, unknown>;
  };
  const view = record(value);
  if (view.kind !== "view" || typeof view.id !== "string" || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(view.id)) {
    throw new Error("A view needs a lowercase id.");
  }
  if (typeof view.title !== "string" || !view.title.trim() || view.title.length > 64) {
    throw new Error("A view title must contain 1–64 characters.");
  }
  if (!Array.isArray(view.resources) || view.resources.length > PLUGIN_VIEW_RESOURCES.length
    || !view.resources.every((resource) => PLUGIN_VIEW_RESOURCES.includes(resource as PluginViewResource))) {
    throw new Error("A view requests an unsupported resource.");
  }
  const resources = [...new Set(view.resources)] as PluginViewResource[];
  let count = 0;
  let textLength = 0;
  const nodes = (value: unknown, depth: number): PluginViewNode[] => {
    if (!Array.isArray(value) || depth > 8) throw new Error("A view must have bounded content.");
    return value.map((entry) => {
      if (++count > 200) throw new Error("A view may contain at most 200 elements.");
      const node = record(entry);
      if (!PLUGIN_VIEW_TAGS.includes(node.tag as PluginViewNode["tag"])
        || Object.keys(node).some((key) => !["tag", "text", "resource", "children"].includes(key))) {
        throw new Error("A view contains an unsupported element or attribute.");
      }
      if (node.text !== undefined && (typeof node.text !== "string" || node.text.length > 10_000)) {
        throw new Error("A view text element must contain at most 10000 characters.");
      }
      textLength += typeof node.text === "string" ? node.text.length : 0;
      if (textLength > 32_000) throw new Error("A view may contain at most 32000 text characters.");
      if (node.resource !== undefined && !resources.includes(node.resource as PluginViewResource)) throw new Error("A view uses an undeclared resource.");
      return {
        tag: node.tag as PluginViewNode["tag"],
        ...(node.text !== undefined ? { text: node.text as string } : {}),
        ...(node.resource !== undefined ? { resource: node.resource as PluginViewResource } : {}),
        ...(node.children !== undefined ? { children: nodes(node.children, depth + 1) } : {}),
      };
    });
  };
  const content = nodes(view.content, 0);
  const actions: PluginViewAction[] = [];
  if (view.actions !== undefined) {
    if (!Array.isArray(view.actions) || view.actions.length > 8) throw new Error("A view may contain at most eight actions.");
    for (const value of view.actions) {
      const action = record(value);
      if (typeof action.id !== "string" || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(action.id)
        || actions.some((existing) => existing.id === action.id)) throw new Error("View actions need unique lowercase ids.");
      if (typeof action.label !== "string" || !action.label.trim() || action.label.length > 80) throw new Error("View actions need a short label.");
      if (typeof action.operation_id !== "string" || !/^[a-z][a-z0-9.-]{0,119}$/.test(action.operation_id)) throw new Error("A view action must name a public operation.");
      const input = record(action.input);
      const entries = Object.entries(input);
      if (entries.length > 16 || entries.some(([key, value]) => !/^[a-z][a-z0-9_]{0,63}$/.test(key) || typeof value !== "string" || value.length > 4000)) {
        throw new Error("View action inputs must be bounded text fields.");
      }
      const editable = action.editable ?? [];
      if (!Array.isArray(editable) || editable.length > entries.length || editable.some((key) => typeof key !== "string" || !Object.hasOwn(input, key))) {
        throw new Error("Editable fields must be declared in the action input.");
      }
      actions.push({ id: action.id, label: action.label.trim(), operation_id: action.operation_id, input: Object.fromEntries(entries) as Record<string, string>, editable: [...new Set(editable)] as string[] });
    }
  }
  if (view.place !== undefined && !PLUGIN_VIEW_PLACES.includes(view.place as PluginViewPlace)) throw new Error(`A view's place is one of ${PLUGIN_VIEW_PLACES.join(", ")}.`);
  if (view.replaces !== undefined && (typeof view.replaces !== "string" || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(view.replaces))) throw new Error("replaces names a built-in view id.");
  let hosts: PluginViewHost[] | undefined;
  if (view.hosts !== undefined) {
    if (!Array.isArray(view.hosts) || !view.hosts.length || !view.hosts.every((host) => PLUGIN_VIEW_HOSTS.includes(host as PluginViewHost))) {
      throw new Error(`A view's hosts are one or more of ${PLUGIN_VIEW_HOSTS.join(", ")}.`);
    }
    hosts = [...new Set(view.hosts)] as PluginViewHost[];
  }
  let script: string | undefined;
  if (view.script !== undefined) {
    if (typeof view.script !== "string" || !view.script.trim()) throw new Error("A view script is text.");
    if (new TextEncoder().encode(view.script).length > PLUGIN_VIEW_SCRIPT_BYTES) throw new Error(`A view script may be at most ${PLUGIN_VIEW_SCRIPT_BYTES} bytes.`);
    if (/<\/script/i.test(view.script) || /<!--/.test(view.script)) throw new Error("A view script may not contain a closing script tag or an HTML comment.");
    script = view.script;
  }
  let capabilities: PluginViewCapability[] | undefined;
  if (view.capabilities !== undefined) {
    if (!Array.isArray(view.capabilities) || !view.capabilities.every((entry) => PLUGIN_VIEW_CAPABILITIES.includes(entry as PluginViewCapability))) throw new Error("A view asks for an unsupported capability.");
    if (!script && view.capabilities.length) throw new Error("Only a scripted view asks for capabilities.");
    capabilities = [...new Set(view.capabilities)] as PluginViewCapability[];
  }
  if (script && actions.length) throw new Error("A scripted view has no declared actions; it reads through the bridge.");
  return {
    kind: "view", id: view.id, title: view.title.trim(), resources, content, ...(actions.length ? { actions } : {}),
    ...(view.place !== undefined ? { place: view.place as PluginViewPlace } : {}),
    ...(view.replaces !== undefined ? { replaces: view.replaces as string } : {}),
    ...(hosts ? { hosts } : {}),
    ...(script ? { script } : {}), ...(capabilities?.length ? { capabilities } : {}),
  };
}

const escapeViewText = (value: string) => value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);

/** A complete script-free srcdoc. Values never become markup or URLs. This
 * function takes only explicitly authorized values, never a session object. */
export function pluginViewDocument(input: PluginViewContribution, values: PluginViewValues, appearance: { ink?: string; canvas?: string; line?: string; font?: string } = {}): string {
  const view = parsePluginView(input);
  if (view.script) throw new Error("A scripted view renders only in the script host.");
  const render = (nodes: PluginViewNode[]): string => nodes.map((node) => {
    const value = node.resource && view.resources.includes(node.resource) ? values[node.resource] ?? "" : "";
    return `<${node.tag}>${escapeViewText(node.text ?? "")}${escapeViewText(value)}${render(node.children ?? [])}</${node.tag}>`;
  }).join("");
  const css = (value: string | undefined, fallback: string) => value?.trim() && !/[;{}<>\\@]/.test(value) ? value : fallback;
  return `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="referrer" content="no-referrer"><style>
:root { color-scheme: light dark; }
body { margin: 0; padding: 16px; font: 14px/1.5 ${css(appearance.font, "system-ui")}; color: ${css(appearance.ink, "CanvasText")}; background-color: ${css(appearance.canvas, "Canvas")}; overflow-wrap: anywhere; }
h2, h3 { font-size: 14px; margin: 0 0 12px; }
p, section, ul, ol, pre, table { margin: 0 0 12px; }
table { border-collapse: collapse; width: 100%; }
th, td { text-align: left; border-bottom: 1px solid ${css(appearance.line, "GrayText")}; padding: 8px; }
pre { white-space: pre-wrap; }
code { font: 13px/1.5 ui-monospace, monospace; }
</style></head><body>${render(view.content)}</body></html>`;
}

/** A built-in panel view as the catalog lists it (from the host's display map). */
export type FirstPartyView = { id: string; title: string; place: PluginViewPlace };

/** One entry of the view catalog: a built-in view or a plugin's, under one contract (F27). */
export type CatalogView = {
  /** `builtin:<id>` or `<plugin_id>/<view id>`. */
  key: string;
  id: string;
  title: string;
  place: PluginViewPlace;
  origin: "first_party" | "third_party";
  plugin_id: string;
  /** For a built-in view another one stands in for: that view's key; the built-in is kept and can be chosen back. */
  replaced_by?: string;
  /** For a plugin view that stands in for a built-in one: that view's id. */
  replaces?: string;
  /** A plugin view that asked to replace a built-in view another plugin already replaced, or that does not exist. */
  replace_refused?: "taken" | "unknown";
  view?: ResolvedPluginView;
};

/**
 * The views a panel offers, built-in and plugin, in one list (F27). Built-in views come first in their places, in
 * the display map's order. A plugin view that `replaces` a built-in one takes its slot and the built-in is marked
 * `replaced_by` (hidden, and offered back); `builtIn` lists built-in ids the person chose to keep, which no plugin
 * replaces for them. Two plugins replacing one view: the first by plugin and view id wins, the other is listed
 * beside it with `replace_refused: "taken"`. Other plugin views follow in their place.
 */
export function resolveViewCatalog(firstParty: readonly FirstPartyView[], contributions: readonly ResolvedPluginView[], options: { builtIn?: readonly string[] } = {}): CatalogView[] {
  const keep = new Set(options.builtIn ?? []);
  const known = new Map(firstParty.map((view) => [view.id, view]));
  const ordered = [...contributions].sort((a, b) => `${a.plugin_id}/${a.id}`.localeCompare(`${b.plugin_id}/${b.id}`));
  const standIn = new Map<string, CatalogView>();
  const extra: CatalogView[] = [];
  for (const view of ordered) {
    const base = { key: `${view.plugin_id}/${view.id}`, id: view.id, title: view.title, origin: "third_party" as const, plugin_id: view.plugin_id, view };
    if (view.replaces !== undefined) {
      const target = known.get(view.replaces);
      if (!target) { extra.push({ ...base, place: view.place ?? "activity", replaces: view.replaces, replace_refused: "unknown" }); continue; }
      if (keep.has(target.id)) { extra.push({ ...base, place: target.place, replaces: target.id }); continue; }
      if (standIn.has(target.id)) { extra.push({ ...base, place: target.place, replaces: target.id, replace_refused: "taken" }); continue; }
      standIn.set(target.id, { ...base, place: target.place, replaces: target.id });
      continue;
    }
    extra.push({ ...base, place: view.place ?? "activity" });
  }
  const out: CatalogView[] = [];
  for (const place of PLUGIN_VIEW_PLACES) {
    for (const builtIn of firstParty.filter((view) => view.place === place)) {
      const replacement = standIn.get(builtIn.id);
      if (replacement) out.push(replacement);
      out.push({ key: `builtin:${builtIn.id}`, id: builtIn.id, title: builtIn.title, place, origin: "first_party", plugin_id: "agentsky", ...(replacement ? { replaced_by: replacement.key } : {}) });
    }
    out.push(...extra.filter((view) => view.place === place));
  }
  return out;
}

/** The views a panel draws: the catalog without the built-in views another one stands in for. */
export function shownViews(catalog: readonly CatalogView[]): CatalogView[] {
  return catalog.filter((view) => !view.replaced_by);
}

/** The message a scripted view and its host exchange. Every one names the frame's channel. */
export type PluginViewMessage =
  | { channel: string; type: "hello"; sdk: number; wants: string[] }
  | { channel: string; type: "read"; id: number; capability: string }
  | { channel: string; type: "welcome"; sdk: number; granted: PluginViewCapability[] }
  | { channel: string; type: "refused"; reason: "sdk_unsupported" }
  | { channel: string; type: "answer"; id: number; ok: true; value: unknown }
  | { channel: string; type: "answer"; id: number; ok: false; error: "not_granted" | "unavailable" | "too_large" | "invalid" };

/** What a host grants a view that says hello: what it asks for, that it declared, and that the host offers. */
export function negotiateViewCapabilities(view: Pick<PluginViewContribution, "capabilities">, hello: { sdk: unknown; wants: unknown }, offered: readonly PluginViewCapability[] = PLUGIN_VIEW_CAPABILITIES): { ok: true; granted: PluginViewCapability[] } | { ok: false; reason: "sdk_unsupported" } {
  if (hello.sdk !== PLUGIN_VIEW_SDK) return { ok: false, reason: "sdk_unsupported" };
  const wants = Array.isArray(hello.wants) ? hello.wants.filter((entry): entry is string => typeof entry === "string") : [];
  const declared = new Set(view.capabilities ?? []);
  return { ok: true, granted: PLUGIN_VIEW_CAPABILITIES.filter((capability) => wants.includes(capability) && declared.has(capability) && offered.includes(capability)) };
}

/**
 * The host side of a scripted view's bridge. `handle` takes a window `message` event and answers it, or ignores it:
 * only a message from this frame's own window, from its opaque origin (`"null"`, the sandbox has no same-origin), on
 * this frame's channel, of a known shape, is answered. A read is answered only for a capability granted at the
 * handshake, through `read` (which the platform authorizes again), and only up to `PLUGIN_VIEW_ANSWER_BYTES`.
 */
export function createViewBridge(input: { channel: string; view: Pick<PluginViewContribution, "capabilities">; offered?: readonly PluginViewCapability[]; read: (capability: PluginViewCapability) => Promise<unknown> }) {
  let granted: PluginViewCapability[] | null = null;
  return {
    get granted() { return granted; },
    async handle(event: { source: unknown; origin: string; data: unknown }, frame: unknown): Promise<PluginViewMessage | null> {
      if (!frame || event.source !== frame || event.origin !== "null") return null;
      const data = event.data as Record<string, unknown> | null;
      if (!data || typeof data !== "object" || data.channel !== input.channel) return null;
      if (data.type === "hello") {
        const decided = negotiateViewCapabilities(input.view, { sdk: data.sdk, wants: data.wants }, input.offered);
        if (!decided.ok) return { channel: input.channel, type: "refused", reason: decided.reason };
        granted = decided.granted;
        return { channel: input.channel, type: "welcome", sdk: PLUGIN_VIEW_SDK, granted };
      }
      if (data.type !== "read" || typeof data.id !== "number" || !Number.isInteger(data.id)) return null;
      const id = data.id;
      const capability = data.capability as PluginViewCapability;
      if (!granted || !granted.includes(capability)) return { channel: input.channel, type: "answer", id, ok: false, error: "not_granted" };
      let value: unknown;
      try { value = await input.read(capability); } catch { return { channel: input.channel, type: "answer", id, ok: false, error: "unavailable" }; }
      const size = new TextEncoder().encode(JSON.stringify(value ?? null)).length;
      if (size > PLUGIN_VIEW_ANSWER_BYTES) return { channel: input.channel, type: "answer", id, ok: false, error: "too_large" };
      return { channel: input.channel, type: "answer", id, ok: true, value };
    },
  };
}

/** The view SDK a scripted view's script finds as `agentsky`: `ready` (the granted capabilities), and `read`. */
function viewSdkSource(channel: string): string {
  return `(()=>{const channel=${JSON.stringify(channel)};let next=0;const waiting=new Map();let welcome;
const ready=new Promise((resolve,reject)=>{welcome={resolve,reject};});
addEventListener("message",(event)=>{if(event.source!==parent)return;const m=event.data;if(!m||m.channel!==channel)return;
if(m.type==="welcome")welcome.resolve(m.granted);else if(m.type==="refused")welcome.reject(new Error(m.reason));
else if(m.type==="answer"&&waiting.has(m.id)){const w=waiting.get(m.id);waiting.delete(m.id);m.ok?w.resolve(m.value):w.reject(new Error(m.error));}});
const capabilities=(document.currentScript&&document.currentScript.dataset.wants||"").split(",").filter(Boolean);
parent.postMessage({channel,type:"hello",sdk:${PLUGIN_VIEW_SDK},wants:capabilities},"*");
Object.defineProperty(window,"agentsky",{value:Object.freeze({sdk:${PLUGIN_VIEW_SDK},ready,read(capability){return ready.then(()=>new Promise((resolve,reject)=>{const id=++next;waiting.set(id,{resolve,reject});parent.postMessage({channel,type:"read",id,capability},"*");}));}})});})();`;
}

/**
 * The document a scripted view runs in. The host frames it with `sandbox="allow-scripts"` and never same-origin, so it
 * has an opaque origin and no cookies or storage of the host. Its policy allows only the two nonced scripts (the SDK,
 * then the view's), inline styles and data images: no network (`connect-src 'none'`), no frames, no forms, no base.
 */
export function pluginScriptViewDocument(input: PluginViewContribution, options: { channel: string; nonce: string; appearance?: { ink?: string; canvas?: string; line?: string; font?: string } }): string {
  const view = parsePluginView(input);
  if (!view.script) throw new Error("Not a scripted view.");
  if (!/^[A-Za-z0-9+/=_-]{16,}$/.test(options.nonce) || !/^[A-Za-z0-9_-]{8,64}$/.test(options.channel)) throw new Error("A scripted view needs a fresh nonce and channel.");
  const appearance = options.appearance ?? {};
  const css = (value: string | undefined, fallback: string) => value?.trim() && !/[;{}<>\\@]/.test(value) ? value : fallback;
  return `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${options.nonce}'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'">
<meta name="referrer" content="no-referrer"><style>
:root { color-scheme: light dark; }
body { margin: 0; padding: 16px; font: 14px/1.5 ${css(appearance.font, "system-ui")}; color: ${css(appearance.ink, "CanvasText")}; background-color: ${css(appearance.canvas, "Canvas")}; overflow-wrap: anywhere; }
</style>
<script nonce="${options.nonce}" data-wants="${(view.capabilities ?? []).join(",")}">${viewSdkSource(options.channel)}</script>
</head><body><div id="view"></div>
<script nonce="${options.nonce}">${view.script}</script></body></html>`;
}

/** Where a person's choice to keep built-in views over the plugin views that replace them is remembered, per device
 *  (both apps keep it in their own storage under this key). */
export const BUILT_IN_VIEWS_KEY = "agentsky.views.builtIn";
/** The event both apps send when that choice changes, so every open dock re-reads it. */
export const BUILT_IN_VIEWS_CHANGED = "agentsky:views-changed";

/** The built-in view ids kept, from a stored value; anything unreadable is none. */
export function readBuiltInChoice(stored: string | null | undefined): string[] {
  try {
    const value = JSON.parse(stored ?? "[]");
    return Array.isArray(value) ? value.filter((id): id is string => typeof id === "string" && /^[a-z0-9][a-z0-9-]{0,63}$/.test(id)).slice(0, 64) : [];
  } catch {
    return [];
  }
}

/** The kept ids with one built-in view kept (`keep`) or handed back to the plugin view that replaces it. */
export function chooseBuiltIn(kept: readonly string[], id: string, keep: boolean): string[] {
  const rest = kept.filter((entry) => entry !== id);
  return keep ? [...rest, id] : rest;
}

/** What a plugin view's bar says about the built-in view it is made to replace: standing in for it, or the built-in kept. */
export function replacementState(view: Pick<PluginViewContribution, "replaces">, firstParty: readonly FirstPartyView[], kept: readonly string[], standingIn: boolean): { builtIn: FirstPartyView; kept: boolean } | null {
  const builtIn = view.replaces ? firstParty.find((entry) => entry.id === view.replaces) : undefined;
  if (!builtIn) return null;
  if (kept.includes(builtIn.id)) return { builtIn, kept: true };
  return standingIn ? { builtIn, kept: false } : null;
}

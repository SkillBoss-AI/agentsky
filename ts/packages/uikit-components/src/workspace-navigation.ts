/** Shared destinations for the workspace UI. Apps resolve service addresses;
 * labels, hierarchy and canonical ownership have one definition. */
export type NavigationSurface = "consumer" | "console" | "docs";
export type WorkspaceNavigationItem = {
  key: string;
  label: string;
  href: string;
  description: string;
  groupStart?: boolean;
  newWindow?: boolean;
  /** The row that opens this destination. A destination with a parent has no
   *  row of its own: it is a tab of the parent's page (Connections) or a row
   *  on it (Advanced), and the parent's row is lit while it is open. */
  parent?: string;
  /** The parent's own tab label, when its page shows its children as tabs. */
  tabLabel?: string;
  /** The lucide glyph every app draws for this destination, by its kebab-case name. */
  icon?: string;
};
export type WorkspaceNavigationGroup = {
  label: string | null;
  items: readonly WorkspaceNavigationItem[];
};
export type NavigationResolver = Record<NavigationSurface, (path: string) => string>;
type Destination = Omit<WorkspaceNavigationItem, "href" | "groupStart"> & {
  path: string;
  surface: NavigationSurface;
};
type Group = { label: string | null; items: readonly Destination[] };

export type PrimaryNavigationKey = "chats" | "market" | "plugins" | "library" | "developer" | "intern";
export function primaryNavigation(resolver: NavigationResolver): Array<{
  key: PrimaryNavigationKey; label: string; href: string; iconKey: string;
  /** The lucide glyph every app draws for this row, by its kebab-case name. */
  icon: string;
  description: string; placement?: "top" | "bottom"; developerOnly?: boolean; prefetch?: boolean;
}> {
  return [
    { key: "chats", label: "Chats", href: resolver.consumer("/chats"), iconKey: "chats", icon: "messages-square", placement: "top", description: "Every chat and where it stands" },
    { key: "market", label: "Agents", href: resolver.consumer("/market"), iconKey: "market", icon: "store", placement: "top", description: "Your agents and agents to discover" },
    { key: "plugins", label: "Plugins", href: resolver.consumer("/plugins"), iconKey: "plugins", icon: "puzzle", placement: "top", description: "Apps and tools every agent can use" },
    { key: "library", label: "Files", href: resolver.consumer("/library"), iconKey: "library", icon: "folder", placement: "top", description: "Saved files, uploads and meeting notes" },
    { key: "intern", label: "Ops", href: resolver.console("/intern"), iconKey: "intern", icon: "gauge", placement: "top", developerOnly: true, prefetch: false, description: "Operations console" },
  ];
}

const SETTINGS: readonly Group[] = [
  { label: null, items: [
    { key: "account", label: "You", icon: "user", path: "/settings", surface: "consumer", description: "Profile, appearance, notifications and privacy." },
  ] },
  { label: null, items: [
    { key: "plans", label: "Subscriptions", icon: "key-round", path: "/settings?tab=plans", surface: "consumer", description: "Claude, ChatGPT and other plans you already pay for." },
  ] },
  { label: null, items: [
    { key: "members", label: "Members", icon: "users", path: "/settings/members", surface: "consumer", description: "People in your workspace." },
    { key: "billing", label: "Billing", icon: "gauge", path: "/settings?tab=billing", surface: "console", description: "Balance, usage and payment method." },
    { key: "api", label: "API keys", icon: "code-xml", path: "/developer/api-keys", surface: "console", description: "Keys, usage and the developer console." },
  ] },
  { label: null, items: [
    { key: "automations", label: "Automations", icon: "clock", path: "/settings/automations", surface: "consumer", description: "Schedules and triggers for your agents." },
    { key: "rules", label: "Rules", icon: "shield-check", path: "/settings/rules", surface: "consumer", description: "Block, ask first or get notified when an agent acts." },
    { key: "memory", label: "Memory", icon: "brain", path: "/settings/memory", surface: "consumer", description: "What your agents remember in this workspace." },
  ] },
  { label: null, items: [
    { key: "advanced", label: "Advanced", icon: "sliders-horizontal", path: "/settings/advanced", surface: "consumer", description: "Workspace secrets." },
    { key: "vaults", label: "Secrets", icon: "lock", parent: "advanced", path: "/settings/vaults", surface: "console", description: "Save and manage workspace credentials." },
    { key: "import", label: "Import", icon: "import", path: "/settings/import", surface: "consumer", description: "Bring local chats in and set up local agents." },
  ] },
];

const DEVELOPER: readonly Group[] = [
  { label: null, items: [
    { key: "docs", label: "API docs", path: "/docs", surface: "docs", description: "The full API reference, in a new tab.", newWindow: true },
    { key: "api-keys", label: "API keys", path: "/developer/api-keys", surface: "console", description: "Create keys and run your first call." },
  ] },
  { label: null, items: [
    { key: "agents", label: "Agents", path: "/developer/agents", surface: "console", description: "Create and manage agents through the platform API." },
    { key: "sessions", label: "Sessions", path: "/developer/sessions", surface: "console", description: "The long-lived runtimes behind your agents." },
  ] },
  { label: null, items: [
    { key: "apps", label: "Channel apps", tabLabel: "Apps", path: "/developer/apps", surface: "console", description: "Your own bots and numbers on messaging channels." },
    { key: "webhooks", label: "Webhooks", parent: "apps", path: "/developer/webhooks", surface: "console", description: "Signed deliveries of channel events to your endpoints." },
    { key: "events", label: "Events", parent: "apps", path: "/developer/events", surface: "console", description: "Live webhook events for debugging." },
  ] },
  { label: null, items: [
    { key: "branding", label: "Branding", tabLabel: "Shared pages", path: "/developer/branding", surface: "console", description: "Customize shared session pages." },
    { key: "white-label", label: "White label", parent: "branding", path: "/developer/white-label", surface: "console", description: "Run the platform under your own name and domain." },
  ] },
];

function resolve(groups: readonly Group[], resolver: NavigationResolver): WorkspaceNavigationGroup[] {
  return groups.map((group, groupIndex) => ({
    label: group.label,
    items: group.items.map(({ path, surface, ...item }, itemIndex) => ({
      ...item,
      href: resolver[surface](path),
      groupStart: groupIndex > 0 && itemIndex === 0,
    })),
  }));
}

export function settingsNavigation(resolver: NavigationResolver): WorkspaceNavigationGroup[] {
  return resolve(SETTINGS, resolver);
}
export function developerNavigation(resolver: NavigationResolver): WorkspaceNavigationGroup[] {
  return resolve(DEVELOPER, resolver);
}
/** The rows a menu draws: destinations without a parent. */
export function navigationRows(items: readonly WorkspaceNavigationItem[]): WorkspaceNavigationItem[] {
  return items.filter((item) => !item.parent);
}
/** The destinations a parent row opens, in order. */
export function navigationChildren(items: readonly WorkspaceNavigationItem[], parent: string): WorkspaceNavigationItem[] {
  return items.filter((item) => item.parent === parent);
}
export function customerDiscountNavigation(resolver: NavigationResolver): WorkspaceNavigationItem {
  return { key: "gateway-pricing", label: "Customer API discounts", parent: "billing", href: resolver.console("/settings/gateway-pricing"), description: "Create registration links and review referral bonus credits." };
}

/** Query-specific matches win, then the longest section path; a destination
 * with a parent lights its parent's row. External help links never become
 * active. The service hostname does not change hierarchy. */
export function activeNavigationKey(pathname: string, search: string, items: readonly WorkspaceNavigationItem[]): string | null {
  const query = new URLSearchParams(search);
  let best: { key: string; rank: number } | null = null;
  for (const item of items) {
    if (item.newWindow) continue;
    const target = new URL(item.href, "https://workspace.invalid");
    if (pathname !== target.pathname && !pathname.startsWith(`${target.pathname}/`)) continue;
    if ([...target.searchParams].some(([key, value]) => query.get(key) !== value)) continue;
    if (target.pathname === "/settings" && target.searchParams.size === 0 && query.has("tab") && !["account", "archived"].includes(query.get("tab")!)) continue;
    const rank = target.pathname.length + target.searchParams.size * 100;
    if (!best || rank > best.rank) best = { key: item.parent ?? item.key, rank };
  }
  return best?.key ?? null;
}

// The Library's sections (stable keys, routes and human-readable labels) and the Files list's Types.
// The Mac app gets them from this file through desktop/ui/scripts/sync-web-app-copy.js.
//
// artifacts/ and todos/ (the checklist items of Markdown artifacts) are gated
// by artifact storage: a deployment with no object-store configuration 404s
// them, so callers filter them with `librarySections(artifactPublishingEnabled())`.

export type LibrarySection = { key: string; label: string; href: string };

const LIBRARY_SECTIONS: readonly LibrarySection[] = [
  { key: "skills", label: "Skills", href: "/plugins?use=skills" },
  { key: "artifacts", label: "Documents", href: "/library/artifacts" },
  { key: "design-systems", label: "Design systems", href: "/library/design-systems" },
  { key: "files", label: "Uploads", href: "/library/files" },
  { key: "meetings", label: "Meeting notes", href: "/library/meetings" },
  { key: "todos", label: "Document tasks", href: "/library/todos" },
];

/** The one Files entry: every saved file, upload, meeting note and design system in one list. */
export const FILES_ENTRY: LibrarySection = { key: "all", label: "Files", href: "/library" };

/** The Files list's Types, in column and narrow-menu order. Each value keeps the address it always had. */
export const FILE_TYPE_KEYS: readonly string[] = ["all", "artifacts", "files", "meetings", "design-systems"];

/** Whether a section key is one of the Files list's Type values rather than a page of its own. */
export function isFileType(key: string): boolean {
  return FILE_TYPE_KEYS.includes(key);
}

/** The Type destinations this deployment serves, with the address each opens. */
export function fileTypes(sections: readonly LibrarySection[]): LibrarySection[] {
  return FILE_TYPE_KEYS.flatMap((key) => {
    if (key === "all") return [{ ...FILES_ENTRY, label: "All" }];
    const section = sections.find((entry) => entry.key === key);
    return section ? [section] : [];
  });
}

/** The Library's ordered sections, with stable navigation keys.
 *
 * @param artifacts - Pass `artifactPublishingEnabled()` to include artifacts/
 *   and todos/; omit or pass `false` to hide them.
 */
export function librarySections(artifacts?: boolean): readonly LibrarySection[] {
  return artifacts ? LIBRARY_SECTIONS : LIBRARY_SECTIONS.filter((section) => section.key !== "artifacts" && section.key !== "todos");
}

/** A section's name, the words its Type value or entry shows: "Documents" for `artifacts`,
 *  "Uploads" for `files`, "All" for the whole Files list. */
export function libraryLabel(key: string): string {
  if (key === "all") return "All";
  return LIBRARY_SECTIONS.find((section) => section.key === key)?.label ?? key;
}

/** One agent as `GET /catalog/agents` returns it; only the fields the catalog file shows. */
export type CatalogEntry = {
  handle: string;
  kind: "engine" | "agent";
  engine_type: string | null;
  visibility: string;
  name: string;
  tagline: string;
  does: string[];
  does_not: string[];
  categories: string[];
  requirements: Record<string, unknown>;
  pricing: Record<string, unknown>;
};

/** File name of the catalog written next to the skill. */
export const CATALOG_FILE = "catalog.md";

const CATEGORY_ORDER = ["websites", "content", "video", "code", "research", "general"];

function categoryOf(agent: CatalogEntry): string {
  return CATEGORY_ORDER.find((category) => agent.categories.includes(category)) ?? agent.categories[0] ?? "general";
}

function describe(value: Record<string, unknown>): string | null {
  const parts = Object.entries(value)
    .filter(([, item]) => item !== null && item !== undefined && item !== false && item !== "")
    .map(([key, item]) => (item === true ? key : `${key}: ${typeof item === "string" ? item : JSON.stringify(item)}`));
  return parts.length ? parts.join(", ") : null;
}

function entry(agent: CatalogEntry): string {
  const engine = agent.engine_type ? ` · engine ${agent.engine_type}` : "";
  const lines = [`### @${agent.handle} — ${agent.name}${engine}`, "", agent.tagline];
  if (agent.does.length) lines.push("", `Does: ${agent.does.join("; ")}`);
  if (agent.does_not.length) lines.push(`Does not: ${agent.does_not.join("; ")}`);
  const { mcp_servers: mcpServers, ...rest } = agent.requirements;
  if (typeof mcpServers === "boolean") lines.push(mcpServers ? "Can use MCP servers." : "Cannot use MCP servers.");
  const details = describe(rest);
  if (details) lines.push(`Details: ${details}`);
  const pricing = describe(agent.pricing);
  if (pricing) lines.push(`Pricing: ${pricing}`);
  return lines.join("\n");
}

/** The agent catalog as a Markdown file for the skill: the person's own
 *  workspace agents first, then every public agent grouped by category. */
export function renderCatalog(agents: CatalogEntry[], generatedAt: Date): string {
  const header = [
    "# AgentSky agent catalog",
    "",
    `Every agent you can hire, as of ${generatedAt.toISOString()}. Start one with \`start_session\` and its handle, written with the @.`,
    "Run `npx @xiaoyinqu/sky setup` again to refresh this file; `search_catalog` always has the current list.",
  ];
  if (!agents.length) return [...header, "", "The catalog was empty when this file was written. Use `search_catalog`.", ""].join("\n");
  const own = agents.filter((agent) => agent.visibility === "workspace");
  const shared = agents.filter((agent) => agent.visibility !== "workspace");
  const sections: string[] = [];
  if (own.length) sections.push(["## Your workspace's agents", ...own.map(entry)].join("\n\n"));
  const groups = new Map<string, CatalogEntry[]>();
  for (const agent of shared) groups.set(categoryOf(agent), [...(groups.get(categoryOf(agent)) ?? []), agent]);
  const ordered = [...groups.keys()].sort((a, b) => {
    const rank = (category: string) => (CATEGORY_ORDER.includes(category) ? CATEGORY_ORDER.indexOf(category) : CATEGORY_ORDER.length);
    return rank(a) - rank(b) || a.localeCompare(b);
  });
  for (const category of ordered) {
    const title = category.charAt(0).toUpperCase() + category.slice(1);
    sections.push([`## ${title}`, ...groups.get(category)!.map(entry)].join("\n\n"));
  }
  return [...header, "", sections.join("\n\n"), ""].join("\n");
}

// The catalog of hireable agents: reading needs no login, and a logged-in
// reader also sees the listings of their own workspace.
import { api } from "./api.js";
import { apiToken } from "./config.js";

export type CatalogAgent = {
  handle: string;
  kind: "engine" | "agent";
  agent_id: string | null;
  visibility: string;
  name: string;
  tagline: string;
  description: string;
  does: string[];
  does_not: string[];
  categories: string[];
  examples: string[];
  stats: { uses: number };
};

export type CatalogFilter = { text?: string; category?: string };

export type ListingOptions = {
  handle: string;
  tagline: string;
  description?: string;
  category?: string[];
  does?: string[];
  doesNot?: string[];
  example?: string[];
};

const bare = (handle: string) => handle.replace(/^@/, "");
const optionalAuth = () => ({ auth: Boolean(apiToken()) });

/** The query string of a catalog listing request; empty when nothing narrows it. */
export function catalogQuery(filter: CatalogFilter): string {
  const params = new URLSearchParams();
  if (filter.text?.trim()) params.set("q", filter.text.trim());
  if (filter.category) params.set("category", filter.category);
  const query = params.toString();
  return query ? `?${query}` : "";
}

/** The body that lists one of the workspace's own agents under a handle. */
export function listingBody(agentId: string, options: ListingOptions): Record<string, unknown> {
  return {
    agent_id: agentId,
    handle: bare(options.handle),
    tagline: options.tagline,
    ...(options.description ? { description: options.description } : {}),
    ...(options.category?.length ? { categories: options.category } : {}),
    ...(options.does?.length ? { does: options.does } : {}),
    ...(options.doesNot?.length ? { does_not: options.doesNot } : {}),
    ...(options.example?.length ? { examples: options.example } : {}),
  };
}

export async function listCatalog(filter: CatalogFilter = {}): Promise<CatalogAgent[]> {
  return (await api<{ agents: CatalogAgent[] }>("GET", `/catalog/agents${catalogQuery(filter)}`, undefined, optionalAuth())).agents;
}

export async function showCatalogAgent(handle: string): Promise<CatalogAgent> {
  return (await api<{ agent: CatalogAgent }>("GET", `/catalog/agents/${encodeURIComponent(bare(handle))}`, undefined, optionalAuth())).agent;
}

export async function listCategories(): Promise<{ id: string; label: string }[]> {
  return (await api<{ categories: { id: string; label: string }[] }>("GET", "/catalog/categories", undefined, { auth: false })).categories;
}

export async function publishListing(agentId: string, options: ListingOptions): Promise<CatalogAgent> {
  return (await api<{ agent: CatalogAgent }>("POST", "/catalog/listings", listingBody(agentId, options))).agent;
}

export async function removeListing(handle: string): Promise<void> {
  await api("DELETE", `/catalog/listings/${encodeURIComponent(bare(handle))}`);
}

/** Change global engine availability, then verify the uncached public projection. Operators only. */
export async function setEngineStatus(engine: string, status: "listed" | "delisted", reason: string): Promise<void> {
  await api("PATCH", `/catalog/engines/${encodeURIComponent(engine)}`, { status, reason });
  const state = await api<{ delisted: string[] }>("GET", "/catalog/engines", undefined, { auth: false });
  if (state.delisted.includes(engine) !== (status === "delisted")) {
    throw new Error("The catalog does not show the requested state; check whether another operator changed it.");
  }
}

const uses = (agent: CatalogAgent) => `${agent.stats.uses} ${agent.stats.uses === 1 ? "use" : "uses"}`;
const mine = (agent: CatalogAgent) => (agent.visibility === "workspace" ? "  (yours)" : "");


/** Everything a person needs to decide whether to hire one agent, ending with how to. */
export function renderCatalogAgent(agent: CatalogAgent): string {
  const section = (title: string, lines: string[]) => (lines.length ? [`${title}:`, ...lines.map((line) => `  - ${line}`)] : []);
  return [
    `@${agent.handle}  ${agent.name}${mine(agent)}`,
    agent.tagline,
    ...(agent.description && agent.description !== agent.tagline ? ["", agent.description] : []),
    "",
    `Categories: ${agent.categories.join(", ") || "none"}`,
    `Used: ${uses(agent)}`,
    ...section("Does", agent.does),
    ...section("Does not", agent.does_not),
    ...section("Examples", agent.examples),
    "",
    `Hire it: sky session create @${agent.handle} --message "…"`,
  ].join("\n");
}
